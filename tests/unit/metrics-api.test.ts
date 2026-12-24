/** `GET /api/metrics` and `GET /api/metrics/scan` (Wave 7): the version shown and compared, permissions, and the scan figures behind the intake's closed folders. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { initProject } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { buildApp } from "../../src/server/app.js";
import type { MetricsResponse, RoleDef, ScanMetricsResponse } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, tmpDir, type TestUser } from "./helpers.js";
import { gitCommit, smallProject, snapshotOfFolder } from "./exportFixture.js";

const metrics = (c: Client): Promise<MetricsResponse> => ok(c.get("/api/metrics"));
const scanOf = (c: Client): Promise<ScanMetricsResponse> => ok(c.get("/api/metrics/scan"));
const row = (r: MetricsResponse, level: "system" | "container" | "component", id: string) => r.levels[level].rows.find((x) => x.id === id)!;
const hasGit = spawnSync("git", ["--version"]).status === 0;

/** The small project (Ana -> Web -> Api -> Db) with a line back from Db to Web, so the three containers are a cycle. */
async function looped() {
  const p = await smallProject();
  const back = await ok(p.c.post("/api/relationships", { sourceId: p.ids.db, destinationId: p.ids.web, description: "Notifies" }));
  return { ...p, back: typeof back === "string" ? back : (back.id ?? back.relationshipId) };
}

describe("GET /api/metrics", () => {
  it("gives the figures of main", async () => {
    const { c, ids } = await looped();
    const r = await metrics(c);
    expect(row(r, "container", ids.api!)).toMatchObject({ ca: 1, ce: 1, instability: 0.5, cycle: `containers-${ids.shop}:${ids.api}` });
    expect(r.levels.container.cycles.map((x) => x.members)).toEqual([[ids.api, ids.db, ids.web].sort()]);
    expect(r.before).toBeNull();
    expect(r.problem).toBeUndefined();
  });

  it("gives a draft's own figures, and main's beside them when compared", async () => {
    const { c, ids, back } = await looped();
    const { id } = await ok(c.post("/api/drafts", { title: "Break the cycle" }));
    await ok(c.at(`draft:${id}`).delete(`/api/relationships/${back}`));
    const draft = await metrics(c.at(`draft:${id}`));
    expect(draft.levels.container.cycles).toEqual([]);
    expect(row(draft, "container", ids.web!)).toMatchObject({ ca: 1, ce: 1, cycle: null });
    expect(draft.before).toBeNull();
    expect((await metrics(c)).levels.container.cycles).toHaveLength(1);

    const compared = await metrics(c.at(`draft:${id}`, "main"));
    expect(compared.levels).toEqual(draft.levels);
    const changed = new Map(compared.before!.changed.map((x) => [x.id, x.was]));
    expect(changed.get(ids.db!)).toEqual({ ca: 1, ce: 1, instability: 0.5, cycle: 3 });
    expect(changed.get(ids.api!)).toEqual({ ca: 1, ce: 1, instability: 0.5, cycle: 3 });
    expect(changed.has(ids.shop!)).toBe(false);
    expect(compared.before!.title).not.toBe("");
  });

  it.skipIf(!hasGit)("gives the figures of a git ref, and compares with one", async () => {
    const { dir, c, ids, back } = await looped();
    const sha = gitCommit(dir, "With the cycle", "2025-03-14T10:00:00Z");
    await ok(c.delete(`/api/relationships/${back}`));
    const then = await metrics(c.at(`ref:${sha}`));
    expect(then.levels.container.cycles).toHaveLength(1);
    const now = await metrics(c.at("main", `ref:${sha}`));
    expect(now.levels.container.cycles).toEqual([]);
    expect(now.before!.changed.find((x) => x.id === ids.web)!.was).toEqual({ ca: 2, ce: 1, instability: 1 / 3, cycle: 3 });
  });

  it("answers on a read-only server and writes nothing", async () => {
    const { dir } = await looped();
    const before = snapshotOfFolder(dir);
    const ro = client(dir, { readOnly: true });
    expect((await metrics(ro)).levels.container.cycles).toHaveLength(1);
    await scanOf(ro);
    await metrics(client(dir));
    expect(snapshotOfFolder(dir)).toEqual(before);
  });

  it("needs `open`: a role with only that gets both answers, a person with no role and nobody do not", async () => {
    const dir = demoDir();
    const only: RoleDef = { id: "looker", name: "Looker", permissions: ["open"], defaultLens: "architect", cannotSee: [] };
    saveRoles(dir, [...presetRoles(), only], null);
    const users: TestUser[] = [
      { name: "lou", role: "looker" },
      { name: "nia", role: "no-such-role" },
    ];
    const base = client(dir, { users });
    const lou = await base.as("lou");
    expect((await metrics(lou)).levels.system.rows.length).toBeGreaterThan(0);
    expect((await scanOf(lou)).scan).toBeNull();
    const nia = await base.as("nia");
    for (const url of ["/api/metrics", "/api/metrics/scan"]) {
      expect((await nia.get(url)).status, url).toBe(403);
      expect((await base.get(url)).status, url).toBe(401);
    }
  });
});

// ---------------------------------------------------------------- the scan

/** Two containers, `open` and `vault`, each with two component folders that import each other, and the containers import each other too. */
function codeTree(): string {
  const dir = tmpDir();
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  for (const [root, other] of [
    ["open", "vault"],
    ["vault", "open"],
  ]) {
    put(`${root}/package.json`, `{"name":"${root}-pkg","main":"index.js"}`);
    for (const n of [1, 2]) put(`${root}/a/f${n}.ts`, `import { b } from "../b/f1.js";\nimport { c } from "../../${other}/a/f1.js";\nexport const a = b + c;\n`);
    for (const n of [1, 2]) put(`${root}/b/f${n}.ts`, "export const b = 1;\n");
  }
  return dir;
}

/** A scanned project: the code tree as the code folder of a new project. */
async function scanned() {
  const dir = tmpDir();
  initProject(dir);
  const code = codeTree();
  const c = client(dir, { codeRoot: code });
  await ok(c.post("/api/import/scan"));
  const importFile = (name: string) => path.join(dir, "architecture", "import", name);
  return { dir, code, c, importFile };
}

const noFigures = (r: ScanMetricsResponse) => {
  expect(r.containers).toEqual([]);
  expect(r.withoutCode).toEqual([]);
  expect(JSON.stringify(r)).not.toContain("vault");
  expect(JSON.stringify(r)).not.toContain("open-pkg");
};

describe("GET /api/metrics/scan", () => {
  it("answers 200 with scan: null before the first scan", async () => {
    const r = await scanOf(client(demoDir()));
    expect(r).toEqual({ scan: null, containers: [], outside: { files: 0, bytes: 0 }, withoutCode: [], ambiguousImports: 0, importsNotRead: {} });
  });

  it("gives the figures of a real scan, dated, with no absolute path", async () => {
    const { dir, code, c } = await scanned();
    const r = await scanOf(c);
    expect(r.scan).toEqual({ date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), stale: false, cut: [] });
    expect(r.containers.map((x) => [x.root, x.ca, x.ce, x.cycle])).toEqual([
      ["open", 1, 1, ["open", "vault"]],
      ["vault", 1, 1, ["open", "vault"]],
    ]);
    const text = JSON.stringify(r);
    for (const d of [dir, code, fs.realpathSync(dir), fs.realpathSync(code)]) expect(text).not.toContain(d);
    expect(text).not.toMatch(/"\//);
  });

  it("says that the scan stopped at a limit, so that the figures are not taken for whole", async () => {
    const { c, importFile } = await scanned();
    fs.writeFileSync(importFile("intake.json"), JSON.stringify({ schemaVersion: 1, settings: { maxFiles: 2 } }));
    await ok(c.post("/api/import/scan"));
    expect((await scanOf(c)).scan).toMatchObject({ stale: false, cut: ["max-files"] });
    fs.writeFileSync(importFile("intake.json"), JSON.stringify({ schemaVersion: 1, settings: { maxDepth: 1 } }));
    await ok(c.post("/api/import/scan"));
    expect((await scanOf(c)).scan).toMatchObject({ stale: false, cut: ["max-depth"] });
  });

  it("drops a path closed after the scan from everything, names included", async () => {
    const { c, importFile } = await scanned();
    fs.writeFileSync(importFile("intake.json"), JSON.stringify({ schemaVersion: 1, mustNotOpen: ["vault"] }));
    const r = await scanOf(c);
    expect(r.containers.map((x) => [x.root, x.ca, x.ce, x.cycle])).toEqual([["open", 0, 0, []]]);
    expect(JSON.stringify(r)).not.toContain("vault");
  });

  it.each([
    ["not JSON", "{ no", "not valid JSON"],
    ["with errors", '{"schemaVersion":1,"nothingLikeThis":true}', "The intake has problems"],
  ])("gives no figures and no names when the intake is %s", async (_name, text, said) => {
    const { c, importFile } = await scanned();
    fs.writeFileSync(importFile("intake.json"), text);
    const r = await scanOf(c);
    expect(r.scan).not.toBeNull();
    expect(r.problem).toContain(said);
    noFigures(r);
  });

  it("gives no figures when the intake is there and cannot be read", async () => {
    const { c, importFile } = await scanned();
    fs.mkdirSync(importFile("intake.json"), { recursive: true });
    const r = await scanOf(c);
    expect(r.problem).toContain("cannot be read");
    noFigures(r);
  });

  it("says a scan without the later lists is stale, and does not fail", async () => {
    const { c, importFile } = await scanned();
    const evidence = JSON.parse(fs.readFileSync(importFile("evidence.json"), "utf-8"));
    delete evidence.inputs;
    delete evidence.composeParts;
    fs.writeFileSync(importFile("evidence.json"), JSON.stringify(evidence));
    const r = await scanOf(c);
    expect(r.scan!.stale).toBe(true);
    expect(r.containers).toEqual([]);
  });

  it("gives a sentence and no figures for a scan file made to stall dp", async () => {
    const { c, importFile } = await scanned();
    const evidence = JSON.parse(fs.readFileSync(importFile("evidence.json"), "utf-8"));
    const like = evidence.facts.find((f: { kind: string }) => f.kind === "source-file");
    for (let i = 0; i < 1_000; i++) evidence.facts.push({ ...like, id: `source-file:${i}`, path: `${i}/${"a/".repeat(2_000)}x.ts` });
    fs.writeFileSync(importFile("evidence.json"), JSON.stringify(evidence));
    const r = await scanOf(c);
    expect(r.problem).toContain("more folders than dp works through");
    noFigures(r);
  });

  it("says the scan is stale once the intake changed, and not after a new scan", async () => {
    const { c, importFile } = await scanned();
    fs.writeFileSync(importFile("intake.json"), JSON.stringify({ schemaVersion: 1, settings: { secondsPerItem: 99 } }));
    expect((await scanOf(c)).scan!.stale).toBe(false);
    fs.writeFileSync(importFile("intake.json"), JSON.stringify({ schemaVersion: 1, mustNotOpen: ["vault"] }));
    expect((await scanOf(c)).scan!.stale).toBe(true);
    await ok(c.post("/api/import/scan"));
    const again = await scanOf(c);
    expect(again.scan!.stale).toBe(false);
    expect(again.containers.map((x) => x.root)).toEqual(["open"]);
  });

  it("is the same in a draft", async () => {
    const { c } = await scanned();
    const main = await scanOf(c);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    expect(await scanOf(c.at(`draft:${id}`))).toEqual(main);
    expect(main.containers).toHaveLength(2);
  });

  it("is as if there were no scan in an app that reads no code", async () => {
    const { dir } = await scanned();
    const c = new Client("", {}, buildApp(dir, { readOnly: true, noCode: true }).app);
    const r = await scanOf(c);
    expect(r.scan).toBeNull();
    noFigures(r);
  });
});
