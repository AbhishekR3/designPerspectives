/** Ratings in drafts (MOD-14, Wave 9): how the same and different stars merge and apply, and what a comparison, History, dp diff and dp plan say of them, never naming who set them. */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { merge3 } from "../../src/core/merge.js";
import * as ops from "../../src/core/modelEdits.js";
import { parseSidecar, type Sidecar } from "../../src/core/designPerspectivesFile.js";
import { flatten, unflatten } from "../../src/core/modelUnits.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import type { Workspace } from "../../src/core/workspace.js";
import type { Rating, RoleDef } from "../../src/shared/types.js";
import { Client, client, demoDir, demoWs, element, ok, type TestUser } from "./helpers.js";

const EL = "web-application";
const hasGit = spawnSync("git", ["--version"]).status === 0;

// ---------------------------------------------------------------- the three-way merge

function demo(): Snapshot {
  const dir = demoDir();
  const ws = demoWs(dir);
  for (const el of ops.buildIndex(ws).elements.values()) if (el.properties) delete el.properties[ops.CHARS_KEY];
  return { workspace: ws, sidecar: parseSidecar(fs.readFileSync(path.join(dir, "architecture", "designperspectives.json"), "utf-8")) };
}

type Change = (ws: Workspace, sc: Sidecar) => void;

function changed(s: Snapshot, ...fns: Change[]): Snapshot {
  const ws = structuredClone(s.workspace);
  const sc = structuredClone(s.sidecar);
  for (const fn of fns) fn(ws, sc);
  return { workspace: ws, sidecar: sc };
}

const DAYS: Record<string, string> = { ana: "2026-01-01", ben: "2026-02-02", cleo: "2026-03-03" };

/** `who` changes one row of the element, as the server does it. */
const rate =
  (who: string, name: string, change: object, id = EL): Change =>
  (ws, sc) =>
    void ops.updateElement(ws, sc, id, { characteristic: { name, ...change } }, { stamp: { by: who, date: DAYS[who]! } });

const describeIt =
  (description: string): Change =>
  (ws, sc) =>
    void ops.updateElement(ws, sc, EL, { description });

function merged(base: Snapshot, main: Snapshot, draft: Snapshot) {
  const r = merge3(flatten(base.workspace, base.sidecar), flatten(main.workspace, main.sidecar), flatten(draft.workspace, draft.sidecar));
  const ws = r.conflicts.length ? null : unflatten(r.units).ws;
  const el = ws && ops.buildIndex(ws).el(EL);
  return { conflicts: r.conflicts, rows: ops.storedRatings(el), description: el?.description };
}

const who = (rows: Rating[]) => rows.map((r) => [r.name, r.rating, r.target, r.by]);

describe("merging ratings", () => {
  /** A model where ana rated Security (3 of 4) and Scalability (2). */
  const rated = () => changed(demo(), rate("ana", "Security", { rating: 3, target: 4 }), rate("ana", "Scalability", { rating: 2 }));

  it("takes main's row when two people set the same stars", () => {
    const base = demo();
    const r = merged(base, changed(base, rate("ana", "Security", { target: 4 })), changed(base, rate("ben", "Security", { target: 4 })));
    expect(r.conflicts).toEqual([]);
    expect(who(r.rows)).toEqual([["Security", undefined, 4, "ana"]]);
  });

  it("is no conflict when two people set the same stars of two rows in another order", () => {
    const base = demo();
    const main = changed(base, rate("ana", "Security", { target: 4 }), rate("ana", "Testability", { target: 3 }));
    const draft = changed(base, rate("ben", "Testability", { target: 3 }), rate("ben", "Security", { target: 4 }));
    expect(merged(base, main, draft).conflicts).toEqual([]);
  });

  it("is a conflict when the stars differ, the needed ones or the current ones", () => {
    const base = rated();
    for (const [a, b] of [
      [{ target: 5 }, { target: 2 }],
      [{ rating: 4 }, { rating: 5 }],
    ]) {
      const r = merged(base, changed(base, rate("ben", "Security", a!)), changed(base, rate("cleo", "Security", b!)));
      expect(r.conflicts, JSON.stringify(a)).toHaveLength(1);
      expect(r.conflicts[0]!.reason).toMatch(/both main and the draft/i);
    }
  });

  /** ana's stars set again by another person: changed and changed back, so only who and when differ from the base. */
  const setAgain = (person: string): Change[] => [rate(person, "Security", { rating: 5 }), rate(person, "Security", { rating: 3 })];

  it("takes the draft's change, with main's names, when main only set the stars again", () => {
    const base = rated();
    const r = merged(base, changed(base, ...setAgain("ben")), changed(base, describeIt("Planned"), rate("cleo", "Scalability", { rating: 4 })));
    expect(r.conflicts).toEqual([]);
    expect(r.description).toBe("Planned");
    expect(who(r.rows)).toEqual([
      ["Security", 3, 4, "ben"],
      ["Scalability", 4, undefined, "cleo"],
    ]);
  });

  it("takes main's change when the draft only set the stars again", () => {
    const base = rated();
    const r = merged(base, changed(base, describeIt("Now"), rate("ben", "Scalability", { rating: 4 })), changed(base, ...setAgain("cleo")));
    expect(r.conflicts).toEqual([]);
    expect(r.description).toBe("Now");
    expect(who(r.rows)).toEqual([
      ["Security", 3, 4, "ana"],
      ["Scalability", 4, undefined, "ben"],
    ]);
  });

  it("is a conflict as before when both set the same stars and one side changed something else", () => {
    const base = demo();
    const r = merged(base, changed(base, rate("ana", "Security", { target: 4 }), describeIt("Now")), changed(base, rate("ben", "Security", { target: 4 })));
    expect(r.conflicts).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- through the API

const RATERS = ["zelda.quorn", "yorick.vane", "xavier.mole"] as const;
const [ZELDA, YORICK, XAVIER] = RATERS;
const role = (id: string, permissions: RoleDef["permissions"]): RoleDef => ({ id, name: id, permissions, defaultLens: "architect", cannotSee: [] });

/** The demo without ratings, with three people who may do everything an edit and an apply need. */
async function team() {
  const dir = demoDir();
  const file = path.join(dir, "architecture", "workspace.json");
  const ws = JSON.parse(fs.readFileSync(file, "utf-8")) as { model: unknown };
  const strip = (v: unknown): void => {
    if (!v || typeof v !== "object") return;
    delete (v as Record<string, unknown>)[ops.CHARS_KEY];
    Object.values(v).forEach(strip);
  };
  strip(ws.model);
  fs.writeFileSync(file, JSON.stringify(ws, null, 2) + "\n");
  saveRoles(dir, [...presetRoles(), role("all", ["open", "edit", "draft.create", "draft.edit", "draft.edit.any", "draft.discard", "draft.apply"])], null);
  const users: TestUser[] = RATERS.map((name) => ({ name, role: "all" }));
  const base = client(dir, { users });
  const [zelda, yorick, xavier] = [await base.as(ZELDA), await base.as(YORICK), await base.as(XAVIER)];
  return { dir, file, zelda, yorick, xavier };
}

const set = (c: Client, change: object, id = EL) => ok(c.patch(`/api/elements/${id}`, { characteristic: change }));
const draftOf = async (c: Client, title: string): Promise<string> => (await ok(c.post("/api/drafts", { title }))).id;
const rowsOf = async (c: Client): Promise<Rating[]> => (await element(c, EL)).characteristics;

describe("applying drafts that rate one element", () => {
  it("applies two drafts that set the same stars, keeps main's name and is undone byte for byte", async () => {
    const { zelda, yorick, xavier, file } = await team();
    const first = await draftOf(yorick, "First");
    const second = await draftOf(xavier, "Second");
    await set(yorick.at(`draft:${first}`), { name: "Security", target: 4 });
    await set(xavier.at(`draft:${second}`), { name: "Security", target: 4 });
    await ok(zelda.post(`/api/drafts/${first}/apply`));
    const before = fs.readFileSync(file, "utf-8");
    expect((await ok(zelda.get(`/api/drafts/${second}/apply-preview`))).conflicts).toEqual([]);
    await ok(zelda.post(`/api/drafts/${second}/apply`));
    expect((await rowsOf(zelda)).map((r) => [r.target, r.by])).toEqual([[4, YORICK]]);
    await ok(zelda.post("/api/undo"));
    expect(fs.readFileSync(file, "utf-8")).toBe(before);
  });

  it("refuses the second of two drafts that rate one element differently, and names no rater", async () => {
    const { zelda, yorick, xavier } = await team();
    const first = await draftOf(yorick, "First");
    const second = await draftOf(xavier, "Second");
    await set(yorick.at(`draft:${first}`), { name: "Security", target: 4 });
    await set(xavier.at(`draft:${second}`), { name: "Security", target: 5 });
    await ok(zelda.post(`/api/drafts/${first}/apply`));
    const r = await zelda.post(`/api/drafts/${second}/apply`);
    expect(r.status).toBe(409);
    expect(r.json().conflicts).toHaveLength(1);
    expect((await rowsOf(zelda)).map((x) => x.target)).toEqual([4]);
    expect((await zelda.get(`/api/drafts/${second}/apply-preview`)).text).not.toContain(XAVIER);
  });

  it("applies a draft beside a main model where the stars were only set again, and undoes it byte for byte", async () => {
    const { zelda, yorick, xavier, file } = await team();
    await set(zelda, { name: "Security", rating: 3 });
    const id = await draftOf(yorick, "Plan");
    await ok(yorick.at(`draft:${id}`).patch(`/api/elements/${EL}`, { description: "Planned" }));
    await set(xavier, { name: "Security", rating: 5 });
    await set(xavier, { name: "Security", rating: 3 });
    const before = fs.readFileSync(file, "utf-8");
    await ok(zelda.post(`/api/drafts/${id}/apply`));
    expect((await element(zelda, EL)).description).toBe("Planned");
    expect((await rowsOf(zelda)).map((r) => r.by)).toEqual([XAVIER]);
    await ok(zelda.post("/api/undo"));
    expect(fs.readFileSync(file, "utf-8")).toBe(before);
  });
});

/** No name of anyone who rated, and no `by` or `date` of a rating, in what was sent. */
function namesNobody(text: string, what: string, raters: readonly string[] = RATERS): void {
  for (const name of raters) expect(text, `${name} in ${what}`).not.toContain(name);
  expect(text, what).not.toMatch(/\\?"by\\?"\s*:/);
}

describe("what a comparison says of ratings", () => {
  /** Main is rated by Zelda; a draft of Yorick's raises what is needed. */
  async function planned() {
    const t = await team();
    await set(t.zelda, { name: "Security", rating: 2, target: 3 });
    const id = await draftOf(t.yorick, "Plan");
    const draft = t.yorick.at(`draft:${id}`);
    await set(draft, { name: "Security", target: 4.5 });
    return { ...t, id, draft, compared: t.yorick.at(`draft:${id}`, "base") };
  }

  it("lists needed stars as a change of Characteristics, without names or days", async () => {
    const { compared, yorick, id } = await planned();
    const changes = await ok(compared.get("/api/changes"));
    const el = changes.elements.find((e: { id: string }) => e.id === EL);
    expect(el.fields).toEqual([{ field: "characteristics", label: "Characteristics", before: [{ name: "Security", rating: 2, target: 3 }], after: [{ name: "Security", rating: 2, target: 4.5 }] }]);
    namesNobody(JSON.stringify(changes), "/api/changes");
    namesNobody((await yorick.get(`/api/drafts/${id}/apply-preview`)).text, "apply-preview");
  });

  it("says the same stars were set again, not Other data, when only who and when changed", async () => {
    const { zelda, yorick } = await team();
    await set(zelda, { name: "Security", rating: 2 });
    const id = await draftOf(yorick, "Again");
    await set(yorick.at(`draft:${id}`), { name: "Security", rating: 5 });
    await set(yorick.at(`draft:${id}`), { name: "Security", rating: 2 });
    const changes = await ok(yorick.at(`draft:${id}`, "base").get("/api/changes"));
    expect(changes.elements).toEqual([expect.objectContaining({ id: EL, change: "changed" })]);
    expect(changes.elements[0].fields).toEqual([{ field: "ratingsSetAgain", label: "Characteristics", before: null, after: "the same stars, set again" }]);
    namesNobody(JSON.stringify(changes), "/api/changes");
  });

  it("does not list rows that are the same in another order as a change of the stars", async () => {
    const { zelda, yorick } = await team();
    await set(zelda, { name: "Security", rating: 2 });
    await set(zelda, { name: "Testability", rating: 3 });
    const id = await draftOf(yorick, "Order");
    const draft = yorick.at(`draft:${id}`);
    await set(draft, { name: "Security", rating: null });
    await set(draft, { name: "Security", rating: 2 });
    expect((await rowsOf(draft)).map((r) => r.name)).toEqual(["Testability", "Security"]);
    const changes = await ok(yorick.at(`draft:${id}`, "base").get("/api/changes"));
    expect(changes.elements[0].fields.map((f: { field: string }) => f.field)).toEqual(["ratingsSetAgain"]);
  });

  it("does not call an element changed in its stars when something else changed and they were set again", async () => {
    const { zelda, yorick } = await team();
    await set(zelda, { name: "Security", rating: 2 });
    const id = await draftOf(yorick, "Again");
    const draft = yorick.at(`draft:${id}`);
    await set(draft, { name: "Security", rating: 5 });
    await set(draft, { name: "Security", rating: 2 });
    await ok(draft.patch(`/api/elements/${EL}`, { description: "New words" }));
    const changes = await ok(yorick.at(`draft:${id}`, "base").get("/api/changes"));
    expect(changes.elements[0].fields.map((f: { field: string }) => f.field)).toEqual(["description"]);
  });

  it("has no names on the ghosts of a removed box or of a removed diagram", async () => {
    const t = await team();
    await set(t.zelda, { name: "Security", rating: 2 });
    const id = await draftOf(t.yorick, "Drop");
    await ok(t.yorick.at(`draft:${id}`).delete(`/api/elements/${EL}`));
    const compared = t.yorick.at(`draft:${id}`, "base");
    const diagram = await ok(compared.get("/api/diagrams/containers-internet-banking-system"));
    const ghost = diagram.nodes.find((n: { id: string }) => n.id === EL);
    expect(ghost).toMatchObject({ ghost: true, characteristics: [{ name: "Security", rating: 2 }] });
    namesNobody(JSON.stringify(diagram), "a diagram with a ghost");

    await ok(t.yorick.at(`draft:${id}`).delete("/api/elements/internet-banking-system"));
    // A diagram that is only in the compared version is all ghosts.
    await set(t.zelda, { name: "Security", rating: 2 }, "api-application");
    const other = await draftOf(t.zelda, "Drop all");
    await ok(t.zelda.at(`draft:${other}`).delete("/api/elements/internet-banking-system"));
    const removed = await ok(t.zelda.at(`draft:${other}`, "main").get("/api/diagrams/containers-internet-banking-system"));
    expect(removed.compare.removed).toBe(true);
    expect(removed.nodes.find((n: { id: string }) => n.id === "api-application").characteristics).toEqual([{ name: "Security", rating: 2 }]);
    namesNobody(JSON.stringify(removed), "a removed diagram");
  });

  it("has no rater in the coding plan, which words the stars", async () => {
    const { zelda, yorick, xavier } = await team();
    await set(zelda, { name: "Security", rating: 2, target: 3 });
    // The plan names the draft's author, so somebody else rates in it.
    const id = await draftOf(yorick, "Plan");
    await set(xavier.at(`draft:${id}`), { name: "Security", target: 4.5 });
    const r = await yorick.get(`/api/drafts/${id}/plan`);
    expect(r.status, r.text).toBe(200);
    expect(r.text).toContain("Security 2, needs 3 → Security 2, needs 4.5");
    namesNobody(r.text, "the plan", [ZELDA, XAVIER]);
  });
});

describe.skipIf(!hasGit)("History, dp diff and dp plan", () => {
  const tsx = path.resolve("node_modules", ".bin", "tsx");
  const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });
  const git = (dir: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "ignore" });
  const commit = (dir: string, message: string) => {
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", message);
  };

  /** Two commits: Zelda's stars, then what `then` changes. */
  async function history(then: (t: Awaited<ReturnType<typeof team>>) => Promise<unknown>) {
    const t = await team();
    await set(t.zelda, { name: "Security", rating: 2, target: 3 });
    git(t.dir, "init", "-q", "-b", "main");
    commit(t.dir, "rated");
    await then(t);
    commit(t.dir, "changed");
    return t;
  }

  it("say needed stars in words, and name nobody", async () => {
    const t = await history((x) => set(x.yorick, { name: "Security", target: 4.5 }));
    const md = dp("diff", t.dir, "--base", "HEAD~1");
    expect(md.status, md.stderr).toBe(0);
    expect(md.stdout).toContain("| Web Application | Characteristics | Security 2, needs 3 | Security 2, needs 4.5 |");
    namesNobody(md.stdout, "dp diff");
    const json = dp("diff", t.dir, "--base", "HEAD~1", "--format", "json");
    expect(json.status, json.stderr).toBe(0);
    expect(json.stdout).toContain('"target": 4.5');
    namesNobody(json.stdout, "dp diff --format json");
    const h = await t.zelda.get("/api/history");
    expect(h.json().commits[0].changes[0].items.map((i: { name: string }) => i.name)).toContain("Web Application");
    // The commit's own author is git's, which is not a rater.
    namesNobody(h.text, "History");

    const id = await draftOf(t.yorick, "Plan");
    await set(t.xavier.at(`draft:${id}`), { name: "Security", target: 5 });
    for (const format of ["md", "json"]) {
      const plan = dp("plan", id, t.dir, "--format", format);
      expect(plan.status, plan.stderr).toBe(0);
      if (format === "json") expect(plan.stdout).toContain("needs 5");
      // The draft's author is named; nobody who rated is.
      namesNobody(plan.stdout, `dp plan ${format}`, [ZELDA, XAVIER]);
    }
  });

  it("say the same stars were set again, never Other data", async () => {
    const t = await history(async (x) => {
      await set(x.yorick, { name: "Security", rating: 5 });
      await set(x.yorick, { name: "Security", rating: 2 });
    });
    const md = dp("diff", t.dir, "--base", "HEAD~1");
    expect(md.status, md.stderr).toBe(0);
    expect(md.stdout).toContain("the same stars, set again");
    expect(md.stdout).not.toContain("Other data");
    namesNobody(md.stdout, "dp diff");
    const json = dp("diff", t.dir, "--base", "HEAD~1", "--format", "json");
    expect(json.stdout).toContain("the same stars, set again");
    expect(json.stdout).not.toContain("Other data");
    namesNobody(json.stdout, "dp diff --format json");
  });

  it("report nothing for ratings that are the same stars by the same people", () => {
    const base = changed(demo(), rate("ana", "Security", { rating: 2 }));
    expect(diffModels(base, changed(base, rate("ben", "Security", { rating: 2 })), "main").summary).toMatchObject({ added: 0, changed: 0, removed: 0 });
  });
});
