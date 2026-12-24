/** Findings through the server and the command line (Wave 6): acknowledgements across a renumbered decision, renames and undo, permissions for clearing, damaged `dp.acks` values, no path of this computer in any answer, and `dp check` with `--strict`, `--json` and `--hub`. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { exportHtml } from "../../src/export/exportHtml.js";
import { readAnswers } from "../../src/export/exportReport.js";
import { copyDemoHub } from "../../src/server/hub.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import type { Finding, FindingsResponse } from "../../src/shared/types.js";
import { acknowledgedShop, brokenShop, byHand, check, wsFile } from "./findingsFixture.js";
import { client, Client, demoDir, ok, tmpDir, type TestUser } from "./helpers.js";

const get = (c: Client): Promise<FindingsResponse> => ok(c.get("/api/findings"));
const ack = (c: Client, f: { id: string }, reason = "Known.") => c.post("/api/findings/acknowledge", { finding: f.id, reason });
const clear = (c: Client, f: { id: string }) => c.post("/api/findings/clear", { finding: f.id });
const one = (r: FindingsResponse, rule: string, text = ""): Finding => r.findings.find((f) => f.rule === rule && f.title.includes(text))!;
const stored = (dir: string): string => fs.readFileSync(wsFile(dir), "utf-8");
const newDraft = async (c: Client, title = "Plan"): Promise<string> => (await ok(c.post("/api/drafts", { title }))).id;

describe("acknowledgements through changes of the model", () => {
  it("a decision renumbered when its draft is applied keeps its acknowledgement", async () => {
    const dir = demoDir();
    const c = client(dir);
    const id = await newDraft(c);
    const draft = c.at(`draft:${id}`);
    const { id: inDraft } = await ok(draft.post("/api/decisions", { title: "About a ghost", affects: ["no-such-element"] }));
    const f = one(await get(draft), "decision/about-gone");
    await ok(ack(draft, f, "The ghost is planned."));
    // The draft's number reaches main another way (a git pull), so the apply gives the draft's decision another one.
    fs.writeFileSync(path.join(dir, "architecture", "decisions", `${inDraft}-pulled-from-git.md`), "---\nstatus: proposed\nkind: choice\ndate: 2026-01-01\n---\n\n# Pulled from git\n");
    const applied = await ok(c.post(`/api/drafts/${id}/apply`, {}));
    expect(applied.renumbered).toMatchObject([{ from: inDraft }]);
    expect(applied.renumbered[0].to).not.toBe(inDraft);
    const after = await get(c);
    expect(one(after, "decision/about-gone")).toMatchObject({ id: f.id, acknowledged: { reason: "The ghost is planned." } });
    expect(one(after, "decision/about-gone").title).toContain(applied.renumbered[0].to);
    expect(after.stale).toEqual([]);
  });

  it("acknowledged on main and renamed in a draft: applied with no conflict, and both are there", async () => {
    const dir = brokenShop();
    const c = client(dir);
    const id = await newDraft(c);
    await ok(c.at(`draft:${id}`).patch("/api/elements/api", { name: "Shop API" }));
    const f = one(await get(c), "code/path-missing", "src/none");
    await ok(ack(c, f, "Comes later."));
    expect((await ok(c.get(`/api/drafts/${id}/apply-preview`))).conflicts).toEqual([]);
    await ok(c.post(`/api/drafts/${id}/apply`, {}));
    const after = await get(c);
    expect(after.findings.find((x) => x.id === f.id)).toMatchObject({ title: expect.stringContaining('"Shop API"'), acknowledged: { reason: "Comes later." } });
    expect(after.stale).toEqual([]);
  });

  it("the first rename of a new element gives it a new ID and keeps what was acknowledged about it", async () => {
    const c = client(brokenShop());
    const { id } = await ok(c.post("/api/elements", { kind: "component", parentId: "api", name: "New component" }));
    await ok(c.patch(`/api/elements/${id}`, { codePaths: ["src/later"] }));
    const before = one(await get(c), "code/path-missing", "src/later");
    await ok(ack(c, before, "Being written."));
    const renamed = await ok(c.patch(`/api/elements/${id}`, { name: "Checkout", reslug: true }));
    expect(renamed.id).toBe("checkout");
    const after = await get(c);
    const f = one(after, "code/path-missing", "src/later");
    expect(f.target).toEqual({ type: "element", id: "checkout" });
    expect(f.id).not.toBe(before.id);
    expect(f.acknowledged?.reason).toBe("Being written.");
    expect(after.stale).toEqual([]);
  });

  it("every ID stays when every element is renamed", () => {
    const dir = acknowledgedShop();
    const before = check(dir).findings.map((f) => f.id);
    new Project(dir).edit((ws, sc) => {
      for (const id of ["ana", "shop", "api", "cart", "cards"]) updateElement(ws, sc, id, { name: `Renamed ${id}` });
    });
    const after = check(dir);
    expect(after.findings.map((f) => f.id)).toEqual(before);
    expect(after).toMatchObject({ warnings: [], stale: [] });
  });

  it("undo and redo of a Clear give back the same bytes, with the same name and date", async () => {
    const dir = brokenShop();
    const c = client(dir);
    const f = one(await get(c), "code/path-hidden");
    await ok(ack(c, f));
    const acked = stored(dir);
    await ok(clear(c, f));
    const cleared = stored(dir);
    await ok(c.post("/api/undo"));
    expect(stored(dir)).toBe(acked);
    await ok(c.post("/api/redo"));
    expect(stored(dir)).toBe(cleared);
  });
});

describe("who may clear", () => {
  it("a viewer may clear nowhere, and a role with draft.edit only in a draft", async () => {
    const role = (id: string, permissions: ProjectPermission[]): RoleDef => ({ id, name: id, permissions, defaultLens: "architect", cannotSee: [] });
    const dir = brokenShop();
    saveRoles(dir, [...presetRoles(), role("drafter", ["open", "draft.create", "draft.edit"])], null);
    const open = client(dir);
    const f = one(await get(open), "code/path-hidden");
    await ok(ack(open, f));
    const users: TestUser[] = [
      { name: "dee", role: "drafter" },
      { name: "vic", role: "viewer" },
    ];
    const base = client(dir, { users });
    const [dee, vic] = [await base.as("dee"), await base.as("vic")];
    const before = stored(dir);
    expect((await clear(vic, f)).status).toBe(403);
    expect((await clear(dee, f)).status).toBe(403);
    const id = await newDraft(dee);
    expect((await clear(vic.at(`draft:${id}`), f)).status).toBe(403);
    const r: FindingsResponse = await ok(clear(dee.at(`draft:${id}`), f));
    expect(r.findings.find((x) => x.id === f.id)!.acknowledged).toBeUndefined();
    expect(stored(dir)).toBe(before);
  });
});

describe("a damaged dp.acks value", () => {
  const many = JSON.stringify(Array.from({ length: 10_000 }, (_, n) => ({ finding: `code/path-missing:0000000000-${String(n).padStart(10, "0")}`, reason: "x", date: "2026-01-01" })));
  const odd = ["__proto__", "constructor", "toString"].map((rule) => findingId(rule, { type: "project" }, []));
  const proto = JSON.stringify(odd.map((finding) => ({ finding, reason: "x", date: "2026-01-01" })));
  const damaged: [string, unknown][] = [
    ["is not JSON", "{nope"],
    ["is not a list", '{"finding":"x"}'],
    ["is the text of a number", "5"],
    ["is a number in the file", 5],
    ["holds 10,000 entries", many],
  ];

  it.each(damaged)("that %s: the findings are listed, nothing writes over it, and dp check says so", async (_, value) => {
    const dir = brokenShop();
    byHand(dir, (_ws, idx) => {
      const el = idx.el("api");
      el.properties = { ...el.properties, "dp.acks": value as string };
    });
    const c = client(dir);
    const before = stored(dir);
    const r = await get(c);
    const f = one(r, "code/path-missing", "src/none");
    expect(f.acknowledged).toBeUndefined();
    const acked = await ack(c, f);
    expect(acked.status, acked.text).toBe(422);
    expect(stored(dir)).toBe(before);
    expect(check(dir).errors.join("\n")).toMatch(/acknowledg/i);
  });

  it("that names rules called like an object's own properties: kept, never called stale, and another finding can be acknowledged beside it", async () => {
    const dir = brokenShop();
    byHand(dir, (ws) => (ws.properties = { ...ws.properties, "dp.acks": proto }));
    const c = client(dir);
    const r = await get(c);
    expect(r.stale).toEqual([]);
    const after = await ack(c, one(r, "decision/about-gone"));
    // Either dp takes these as acknowledgements of rules it does not know and keeps them, or it refuses to write over the value.
    expect([200, 422], after.text).toContain(after.status);
    for (const id of odd) expect(stored(dir)).toContain(id);
    expect(({} as Record<string, unknown>).reason).toBeUndefined();
  });
});

describe("no answer holds a path of this computer", () => {
  const paths = (...roots: string[]): string[] => [...new Set([os.homedir(), ...roots.flatMap((r) => [r, fs.realpathSync(r)])])];
  const holdsNone = (text: string, not: string[]): void => {
    for (const p of not) expect(text).not.toContain(p);
  };

  it("with the code folder somewhere else: the findings on main and in a draft, the answer to an edit and the home page", async () => {
    const dir = brokenShop();
    const codeRoot = tmpDir();
    fs.cpSync(path.join(dir, "src"), path.join(codeRoot, "src"), { recursive: true });
    const c = client(dir, { codeRoot });
    const not = paths(dir, codeRoot);
    const main = await c.get("/api/findings");
    holdsNone(main.text, not);
    const f = one(main.json(), "code/path-missing", "src/none");
    holdsNone((await ack(c, f)).text, not);
    holdsNone((await clear(c, f)).text, not);
    const id = await newDraft(c);
    holdsNone((await c.at(`draft:${id}`).get("/api/findings")).text, not);
    const home = await ok(c.get("/api/home"));
    holdsNone(JSON.stringify(home.attention), not);
  });

  it("nor the findings an export holds", async () => {
    const dir = brokenShop();
    const out = path.join(tmpDir(), "site");
    const run = await exportHtml({ root: dir, out, date: "2026-12-01" });
    const answer = readAnswers(run.files).answers.get("/findings") as FindingsResponse;
    expect(answer.findings.length).toBeGreaterThan(0);
    holdsNone(JSON.stringify(answer), paths(dir));
  });
});

describe("dp check", () => {
  const tsx = path.resolve("node_modules", ".bin", "tsx");
  const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });

  it("--json has the findings' keys after the ones it had", () => {
    const json = JSON.parse(dp("check", brokenShop(), "--json").stdout);
    expect(Object.keys(json)).toEqual(["errors", "warnings", "infos", "comments", "findings", "acknowledged", "stale", "notChecked"]);
    expect(json.acknowledged).toBe(0);
    expect(json.findings.length).toBeGreaterThan(5);
  });

  it("--hub fails --strict on an open warning of one project, and passes once it is acknowledged there, with each list by project", async () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    const clean = dp("check", hub, "--hub", "--strict", "--json");
    expect(clean.status, clean.stdout + clean.stderr).toBe(0);
    const base = JSON.parse(clean.stdout);
    const ids = Object.keys(base.findings);
    expect(ids.length).toBeGreaterThan(1);
    const project = ids.find((i) => base.findings[i].length > 0) ?? ids[0]!;
    const { projects } = JSON.parse(fs.readFileSync(path.join(hub, "hub.json"), "utf-8")) as { projects: { id: string; path: string }[] };
    const dir = path.join(hub, projects.find((p) => p.id === project)!.path);
    const c = client(dir);
    const element = (await ok(c.get("/api/state"))).elements.find((e: { kind: string }) => e.kind === "softwareSystem").id;
    await ok(c.patch(`/api/elements/${element}`, { codePaths: ["nowhere/at-all"] }));
    const open = dp("check", hub, "--hub", "--strict");
    expect(open.status).toBe(1);
    expect(open.stdout).toContain("nowhere/at-all");
    await ok(ack(c, one(await get(c), "code/path-missing", "nowhere/at-all")));
    const done = dp("check", hub, "--hub", "--strict");
    expect(done.status, done.stdout).toBe(0);
    expect(done.stdout.trim().split("\n").at(-1)).toBe(`OK (${base.acknowledged + 1} acknowledged)`);
    const json = JSON.parse(dp("check", hub, "--hub", "--json").stdout);
    expect(json.acknowledged).toBe(base.acknowledged + 1);
    for (const key of ["findings", "stale", "notChecked"]) expect(Object.keys(json[key]), key).toEqual(ids);
    expect(json.findings[project].some((f: Finding) => f.acknowledged?.reason === "Known.")).toBe(true);
  });
});
