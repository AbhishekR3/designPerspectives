/** `GET /api/characteristics` (MOD-14, Wave 9): inherited needed stars and gaps, the order of rows, what decisions expect, comparing two versions, damaged models, and who may read it. */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { initProject } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { buildIndex, CHARS_KEY } from "../../src/core/modelEdits.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import { createHubApp, initHub } from "../../src/server/hub.js";
import type { CharacteristicRow, CharacteristicsResponse, RoleDef } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, tmpDir, type TestUser } from "./helpers.js";
import { snapshotOfFolder } from "./exportFixture.js";

const hasGit = spawnSync("git", ["--version"]).status === 0;
const table = (c: Client): Promise<CharacteristicsResponse> => ok(c.get("/api/characteristics"));
const rowsOf = (t: CharacteristicsResponse, id: string): CharacteristicRow[] => t.parts.find((p) => p.id === id)?.rows ?? [];
const rowOf = (t: CharacteristicsResponse, id: string, name: string): CharacteristicRow | undefined => rowsOf(t, id).find((r) => r.name === name);

/** A new project: Ana uses the system Shop (containers Web and Api, a component Orders in Api); Web calls Api. Nothing is rated. */
async function shop() {
  const dir = tmpDir();
  initProject(dir, { name: "Shop" });
  const c = client(dir);
  const make = async (body: object): Promise<string> => (await ok(c.post("/api/elements", body))).id;
  const ana = await make({ kind: "person", name: "Ana" });
  const sys = await make({ kind: "softwareSystem", name: "Shop" });
  const web = await make({ kind: "container", parentId: sys, name: "Web" });
  const api = await make({ kind: "container", parentId: sys, name: "Api" });
  const orders = await make({ kind: "component", parentId: api, name: "Orders" });
  const made = await ok(c.post("/api/relationships", { sourceId: web, destinationId: api, description: "Calls" }));
  const line: string = typeof made === "string" ? made : (made.id ?? made.relationshipId);
  const set = (id: string, name: string, change: object, as: Client = c) => ok(as.patch(`/api/elements/${id}`, { characteristic: { name, ...change } }));
  const decide = async (title: string, more: object, as: Client = c): Promise<string> => (await ok(as.post("/api/decisions", { title, ...more }))).id;
  const draft = async (title: string): Promise<{ id: string; d: Client }> => {
    const { id } = await ok(c.post("/api/drafts", { title }));
    return { id, d: c.at(`draft:${id}`) };
  };
  return { dir, c, ana, sys, web, api, orders, line, set, decide, draft };
}

const wsFile = (dir: string) => path.join(dir, "architecture", "workspace.json");

/** Set the rating property of elements to this exact text, as a damaged or hand-written file has it. */
function store(dir: string, values: Record<string, string>): void {
  const ws = readWorkspace(wsFile(dir));
  const idx = buildIndex(ws);
  for (const [id, raw] of Object.entries(values)) {
    const el = idx.el(id);
    el.properties = { ...el.properties, [CHARS_KEY]: raw };
  }
  fs.writeFileSync(wsFile(dir), dumpWorkspace(ws));
}

describe("needed stars and the gap", () => {
  it("shows a container without its own needed stars its system's, and says so", async () => {
    const { c, sys, web, api, set } = await shop();
    await set(sys, "Security", { target: 4 });
    await set(web, "Security", { rating: 2.25 });
    await set(api, "Security", { rating: 2, target: 3 });
    const t = await table(c);
    expect(rowOf(t, web, "Security")).toMatchObject({ rating: 2.25, target: 4, targetFrom: sys, gap: 1.75 });
    expect(rowOf(t, api, "Security")).toMatchObject({ rating: 2, target: 3, gap: 1 });
    expect(rowOf(t, api, "Security")).not.toHaveProperty("targetFrom");
    expect(rowOf(t, sys, "Security")).not.toHaveProperty("targetFrom");
  });

  it("gives a container with no row of its own its system's needed stars, with no gap while it is not rated", async () => {
    const { c, sys, web, set } = await shop();
    await set(sys, "Security", { target: 4, rating: 1, note: "theirs", driving: true });
    const row = rowOf(await table(c), web, "Security")!;
    expect(row).toMatchObject({ target: 4, targetFrom: sys, gap: null, decisions: [] });
    // Only the needed stars come from the system.
    for (const key of ["rating", "note", "driving", "by", "date"]) expect(row, key).not.toHaveProperty(key);
  });

  it("lets no component and no system inherit, and gives people no rows", async () => {
    const { dir, c, ana, sys, api, orders, set } = await shop();
    await set(sys, "Security", { target: 4 });
    await set(api, "Scalability", { target: 5 });
    await set(orders, "Testability", { rating: 3 });
    store(dir, { [ana]: JSON.stringify([{ name: "Security", rating: 2, target: 3 }]) });
    const t = await table(c);
    expect(rowsOf(t, orders).map((r) => r.name)).toEqual(["Testability"]);
    expect(rowOf(t, orders, "Testability")).toMatchObject({ rating: 3, gap: null });
    expect(rowsOf(t, sys).map((r) => r.name)).toEqual(["Security"]);
    expect(t.parts.map((p) => p.id)).not.toContain(ana);
  });

  it("has two decimals in the gap, below 0 when the part has more than it needs", async () => {
    const { c, sys, set } = await shop();
    await set(sys, "Security", { rating: 1.25, target: 4 });
    await set(sys, "Scalability", { rating: 4.75, target: 1.5 });
    await set(sys, "Testability", { rating: 3, target: 3 });
    await set(sys, "Simplicity", { rating: 3 });
    const t = await table(c);
    expect(["Security", "Scalability", "Testability", "Simplicity"].map((n) => rowOf(t, sys, n)!.gap)).toEqual([2.75, -3.25, 0, null]);
  });

  it("orders rows driving first, then as the list is, then names not in it, with the qualities last", async () => {
    const { dir, c, sys } = await shop();
    const rows = [
      { name: "Unlisted", rating: 1 },
      { name: "Extensibility", rating: 1, driving: true },
      { name: "Testability", rating: 1 },
      { name: "Scalability", rating: 1 },
      { name: "Simplicity", rating: 1, driving: true },
    ];
    store(dir, { [sys]: JSON.stringify(rows) });
    expect(rowsOf(await table(c), sys).map((r) => r.name)).toEqual(["Simplicity", "Scalability", "Testability", "Unlisted", "Extensibility"]);
  });

  it("is empty for a model with nothing rated, and says who set a row and when", async () => {
    const { dir, c, sys } = await shop();
    expect(await table(c)).toEqual({ parts: [], decisions: [], before: null });
    store(dir, { [sys]: JSON.stringify([{ name: "Security", rating: 2, by: "ana", date: "2026-01-02" }]) });
    expect(rowOf(await table(c), sys, "Security")).toMatchObject({ by: "ana", date: "2026-01-02" });
  });
});

describe("what decisions expect", () => {
  it("lists only proposed and accepted decisions", async () => {
    const { c, sys, decide } = await shop();
    const on = (status: string) => decide(`D ${status}`, { status, affects: [sys], impacts: ["Security:+1"] });
    const proposed = await on("proposed");
    const accepted = await on("accepted");
    for (const status of ["rejected", "deprecated", "superseded"]) await on(status);
    const t = await table(c);
    expect(t.decisions.map((d) => d.id).sort()).toEqual([proposed, accepted].sort());
    expect(
      rowOf(t, sys, "Security")!
        .decisions.map((d) => d.id)
        .sort(),
    ).toEqual([proposed, accepted].sort());
  });

  it("is about the parts it names, what they are inside of, and both ends of a line it names", async () => {
    const { c, sys, web, api, orders, line, decide } = await shop();
    const inside = await decide("Inside", { status: "accepted", affects: [orders], impacts: ["Security:+1"] });
    const onLine = await decide("On a line", { status: "accepted", affects: [line], impacts: ["Testability:-0.5"] });
    const t = await table(c);
    const ids = (part: string, name: string) => (rowOf(t, part, name)?.decisions ?? []).map((d) => [d.id, d.change]);
    for (const part of [orders, api, sys]) expect(ids(part, "Security"), part).toEqual([[inside, 1]]);
    expect(rowOf(t, web, "Security")).toBeUndefined();
    for (const part of [web, api, sys]) expect(ids(part, "Testability"), part).toEqual([[onLine, -0.5]]);
    expect(rowOf(t, orders, "Testability")).toBeUndefined();
    // A row that only a decision makes has no stars.
    expect(rowOf(t, api, "Security")).toEqual({ name: "Security", gap: null, decisions: rowOf(t, api, "Security")!.decisions });
  });

  it("adds up items on one characteristic, matches a name without case, and leaves out what cannot be read or is not listed", async () => {
    const { dir, c, sys } = await shop();
    fs.mkdirSync(path.join(dir, "architecture", "decisions"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "architecture", "decisions", "0001-hand.md"),
      `---\nstatus: accepted\ndate: 2026-01-01\naffects: [${sys}]\nimpacts: [security:+1, Security:+0.5, Nothing:+1, Testability:lots]\n---\n\n# Hand\n`,
    );
    const t = await table(c);
    expect(rowsOf(t, sys).map((r) => [r.name, r.decisions.map((d) => d.change)])).toEqual([["Security", [1.5]]]);
  });

  it("tells two files with one number apart by their file", async () => {
    const { dir, c, sys } = await shop();
    fs.mkdirSync(path.join(dir, "architecture", "decisions"), { recursive: true });
    const write = (file: string, title: string, impact: string) =>
      fs.writeFileSync(path.join(dir, "architecture", "decisions", file), `---\nstatus: accepted\ndate: 2026-01-01\naffects: [${sys}]\nimpacts: [${impact}]\n---\n\n# ${title}\n`);
    write("0001-one.md", "One", "Security:+1");
    write("0001-two.md", "Two", "Security:-2");
    const t = await table(c);
    expect(t.decisions.map((d) => [d.id, d.file, d.title]).sort()).toEqual([
      ["0001", "0001-one.md", "One"],
      ["0001", "0001-two.md", "Two"],
    ]);
    expect(
      rowOf(t, sys, "Security")!
        .decisions.map((d) => [d.file, d.change])
        .sort(),
    ).toEqual([
      ["0001-one.md", 1],
      ["0001-two.md", -2],
    ]);
  });

  it("marks as expected what is proposed, and what is new or changed against the compared version", async () => {
    const { c, sys, decide, draft } = await shop();
    const same = await decide("Same", { status: "accepted", affects: [sys], impacts: ["Security:+1"] });
    const changed = await decide("Changed", { status: "accepted", affects: [sys], impacts: ["Security:+1"] });
    const open = await decide("Open", { status: "proposed", affects: [sys], impacts: ["Security:+1"] });
    const expected = (t: CharacteristicsResponse) => Object.fromEntries(t.decisions.map((d) => [d.id, d.expected]));
    expect(expected(await table(c))).toEqual({ [same]: false, [changed]: false, [open]: true });

    const { id, d } = await draft("Plan");
    await ok(d.put(`/api/decisions/${changed}`, { impacts: ["Security:+2"] }));
    const added = await decide("Added", { status: "accepted", affects: [sys], impacts: ["Security:+1"] }, d);
    expect(expected(await table(c.at(`draft:${id}`, "main")))).toEqual({ [same]: false, [changed]: true, [open]: true, [added]: true });
    expect(expected(await table(d))).toEqual({ [same]: false, [changed]: false, [open]: true, [added]: false });
  });

  it("does not mark as expected an accepted decision that expects the same: other words, or a characteristic that is renamed", async () => {
    const { c, sys, web, decide, draft } = await shop();
    const worded = await decide("Worded", { status: "accepted", affects: [sys], impacts: ["Security:+1"] });
    const renamed = await decide("Renamed", { status: "accepted", affects: [sys], impacts: ["Simplicity:+1", "Security:-1"] });
    const moved = await decide("Moved", { status: "accepted", affects: [sys], impacts: ["Security:+1"] });
    const { id, d } = await draft("Plan");
    await ok(d.put(`/api/decisions/${worded}`, { title: "In other words", context: "More." }));
    await ok(d.put(`/api/decisions/${moved}`, { affects: [web] }));
    const defs = (await ok(d.get("/api/state"))).characteristics as { name: string }[];
    await ok(
      d.put(
        "/api/characteristics",
        defs.map((x) => (x.name === "Simplicity" ? { ...x, name: "Plainness", previousName: "Simplicity" } : x)),
      ),
    );
    const t = await table(c.at(`draft:${id}`, "main"));
    expect(Object.fromEntries(t.decisions.map((x) => [x.id, x.expected]))).toEqual({ [worded]: false, [renamed]: false, [moved]: true });
  });
});

describe("comparing two versions", () => {
  /** Main: Web is rated, the system needs stars. */
  async function rated() {
    const p = await shop();
    await p.set(p.sys, "Security", { target: 3 });
    await p.set(p.web, "Security", { rating: 2 });
    await p.set(p.web, "Testability", { rating: 4, note: "covered" });
    return p;
  }

  it("has nothing to say without a comparison, and nothing changed against the same stars", async () => {
    const { c, web, draft, set } = await rated();
    expect((await table(c)).before).toBeNull();
    const { id, d } = await draft("Same");
    await set(web, "Security", { rating: 3 }, d);
    await set(web, "Security", { rating: 2 }, d);
    const t = await table(c.at(`draft:${id}`, "main"));
    expect(t.before).toMatchObject({ gone: [] });
    expect(t.before!.title).not.toBe("");
    for (const part of t.parts) for (const row of part.rows) expect(row, row.name).not.toHaveProperty("was");
  });

  it("gives a draft against main what each changed row was, null for a new one, and the rows only main has", async () => {
    const { c, sys, web, api, draft, set } = await rated();
    const { id, d } = await draft("Plan");
    await set(web, "Security", { rating: 4 }, d);
    await set(web, "Testability", { rating: null, note: null }, d);
    await set(api, "Scalability", { rating: 3 }, d);
    const t = await table(c.at(`draft:${id}`, "main"));
    expect(rowOf(t, web, "Security")).toMatchObject({ rating: 4, was: { rating: 2, target: 3 } });
    expect(rowOf(t, web, "Testability")).toEqual({ name: "Testability", gap: null, decisions: [], was: { rating: 4, note: "covered" } });
    expect(rowOf(t, api, "Scalability")).toMatchObject({ rating: 3, was: null });
    expect(rowOf(t, sys, "Security")).not.toHaveProperty("was");

    // The other way round: main shown, the draft compared.
    const back = await table(c.at("main", `draft:${id}`));
    expect(rowOf(back, web, "Security")).toMatchObject({ rating: 2, was: { rating: 4, target: 3 } });
    expect(rowOf(back, web, "Testability")).toMatchObject({ rating: 4, was: null });
    expect(rowOf(back, api, "Scalability")).toEqual({ name: "Scalability", gap: null, decisions: [], was: { rating: 3 } });
    expect(back.before!.title).toContain("Plan");
  });

  it("counts a change of driving or of the reason, and a container changes with its system's needed stars", async () => {
    const { c, sys, web, api, draft, set } = await rated();
    const { id, d } = await draft("Plan");
    await set(web, "Testability", { driving: true }, d);
    await set(sys, "Security", { target: 5 }, d);
    const t = await table(c.at(`draft:${id}`, "main"));
    expect(rowOf(t, web, "Testability")!.was).toEqual({ rating: 4, note: "covered" });
    expect(rowOf(t, web, "Security")!.was).toEqual({ rating: 2, target: 3 });
    expect(rowOf(t, api, "Security")!.was).toEqual({ target: 3 });
  });

  it("compares two drafts with each other", async () => {
    const { c, web, draft, set } = await rated();
    const a = await draft("A");
    const b = await draft("B");
    await set(web, "Security", { rating: 4 }, a.d);
    await set(web, "Security", { rating: 5 }, b.d);
    const t = await table(c.at(`draft:${a.id}`, `draft:${b.id}`));
    expect(rowOf(t, web, "Security")).toMatchObject({ rating: 4, was: { rating: 5, target: 3 } });
    expect(t.before!.title).toContain("B");
  });

  it.skipIf(!hasGit)("compares a draft with a git ref", async () => {
    const { dir, c, web, draft, set } = await rated();
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "first");
    await set(web, "Security", { rating: 3 });
    const { id, d } = await draft("Plan");
    await set(web, "Security", { rating: 5 }, d);
    const t = await table(c.at(`draft:${id}`, "ref:HEAD"));
    expect(rowOf(t, web, "Security")).toMatchObject({ rating: 5, was: { rating: 2, target: 3 } });
  });

  it("names the parts that have rows only in the compared version as gone", async () => {
    const { c, web, draft, set, api } = await rated();
    const { id, d } = await draft("Drop");
    await ok(d.delete(`/api/elements/${web}`));
    await ok(d.delete(`/api/elements/${api}`));
    await set((await ok(d.post("/api/elements", { kind: "softwareSystem", name: "Other" }))).id, "Security", { rating: 1 }, d);
    const t = await table(c.at(`draft:${id}`, "main"));
    expect(t.parts.map((p) => p.id)).not.toContain(web);
    expect(t.before!.gone.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      // Api had no row of its own, only its system's needed stars: still a part with rows.
      { id: api, name: "Api" },
      { id: web, name: "Web" },
    ]);
  });

  it("shows no change when a draft renames a characteristic that nothing is rated on", async () => {
    const { c, draft } = await rated();
    const { id, d } = await draft("Rename");
    const defs = (await ok(d.get("/api/state"))).characteristics as { name: string }[];
    await ok(
      d.put(
        "/api/characteristics",
        defs.map((x) => (x.name === "Simplicity" ? { ...x, name: "Plainness", previousName: "Simplicity" } : x)),
      ),
    );
    const t = await table(c.at(`draft:${id}`, "main"));
    expect(t.parts.length).toBeGreaterThan(0);
    for (const part of t.parts) for (const row of part.rows) expect(row, row.name).not.toHaveProperty("was");
  });

  it("answers for a compared draft that is gone as the other compared views do", async () => {
    const { c } = await rated();
    const gone = c.at("main", "draft:no-such-draft");
    const state = await gone.get("/api/state");
    expect(state.status).toBe(404);
    for (const url of ["/api/characteristics", "/api/metrics"]) {
      const r = await gone.get(url);
      expect([r.status, r.json()], url).toEqual([state.status, state.json()]);
    }
  });
});

describe("a model with a problem", () => {
  it("says why there is no table when two objects share an ID, and does not fail", async () => {
    const { dir, c, sys, web, api, set } = await shop();
    await set(sys, "Security", { target: 3 });
    const ws = readWorkspace(wsFile(dir));
    buildIndex(ws).el(api).id = web;
    fs.writeFileSync(wsFile(dir), dumpWorkspace(ws));
    const t = await table(c);
    expect(t.parts).toEqual([]);
    expect(t.decisions).toEqual([]);
    expect(t.problem).toContain(web);
  });

  it("never fails on a damaged value of the ratings", async () => {
    const { dir, c, sys, web, api, orders } = await shop();
    store(dir, {
      [sys]: "not JSON {",
      [web]: '{"name":"Security","rating":3}',
      [api]: JSON.stringify([1, null, "x", [], { name: 5, rating: 3 }, { rating: 2 }, { name: "Security", rating: "abc", target: {}, driving: "yes", note: 7, by: [], date: 3 }]),
      [orders]: JSON.stringify([
        { name: "Testability", rating: 3 },
        { name: "Testability", rating: 5 },
      ]),
    });
    const t = await table(c);
    expect(t.parts.map((p) => p.id)).not.toContain(sys);
    expect(t.parts.map((p) => p.id)).not.toContain(web);
    expect(rowsOf(t, api)).toEqual([{ name: "Security", gap: null, driving: true, decisions: [] }]);
    // Two rows of one name: the first counts.
    expect(rowsOf(t, orders)).toEqual([{ name: "Testability", rating: 3, gap: null, decisions: [] }]);
  });
});

describe("who may read it", () => {
  it("answers on a read-only server and writes nothing", async () => {
    const { dir, sys, set } = await shop();
    await set(sys, "Security", { target: 3 });
    const before = snapshotOfFolder(dir);
    expect((await table(client(dir, { readOnly: true }))).parts.length).toBeGreaterThan(0);
    await table(client(dir));
    expect(snapshotOfFolder(dir)).toEqual(before);
  });

  it("needs `open`: a person with no access to the project and nobody are refused, as for GET /api/metrics", async () => {
    const dir = demoDir();
    const only: RoleDef = { id: "looker", name: "Looker", permissions: ["open"], defaultLens: "architect", cannotSee: [] };
    saveRoles(dir, [...presetRoles(), only], null);
    const users: TestUser[] = [
      { name: "lou", role: "looker" },
      { name: "nia", role: "no-such-role" },
    ];
    const base = client(dir, { users });
    await table(await base.as("lou"));
    const nia = await base.as("nia");
    for (const url of ["/api/characteristics", "/api/metrics"]) {
      expect((await nia.get(url)).status, url).toBe(403);
      expect((await base.get(url)).status, url).toBe(401);
    }
  });

  it("answers in a hub for the project of X-DP-Project", async () => {
    const dir = path.join(tmpDir(), "hub");
    initHub(dir, { name: "Test hub" });
    const { app } = createHubApp(dir);
    const none = new Client("", {}, app);
    await ok(none.post("/api/hub/projects", { id: "fresh", name: "Fresh" }));
    const fresh = new Client("", {}, app, { "X-DP-Project": "fresh" });
    const demo = new Client("", {}, app, { "X-DP-Project": "demo" });
    const { id } = await ok(fresh.post("/api/elements", { kind: "softwareSystem", name: "Only here" }));
    await ok(fresh.patch(`/api/elements/${id}`, { characteristic: { name: "Security", target: 3 } }));
    expect((await table(fresh)).parts.map((p) => p.id)).toEqual([id]);
    expect((await table(demo)).parts.map((p) => p.id)).not.toContain(id);
  });
});
