/** Applying a draft with Deprecated marks: the decisions and checklist items it makes, who may, and what undo and redo do with them. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { answerNotes, checklistPath, ChecklistStore, RETIRE_SECTION, typedAnswers } from "../../src/core/checklist.js";
import { NOT_MARKED, PARTIAL_FOLLOW_UPS, Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { importToDraft } from "../../src/import/importer.js";
import { readReview, setDecision } from "../../src/import/review.js";
import { PROJECT_PERMISSIONS, type ProjectPermission, type RoleDef } from "../../src/shared/permissions.js";
import type { ApplyResponse, ChecklistItem, DecisionSummary, UndoResponse } from "../../src/shared/types.js";
import { filesIn, git, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { Client, client, demoDir, ok } from "./helpers.js";
import { sampleImport, SAMPLE_NOTES, typeIntake } from "./importFixture.js";
import { shop } from "./visibleFixture.js";

ownGitWorld();
afterEach(() => vi.restoreAllMocks());

const role = (id: string, permissions: readonly ProjectPermission[], ...cannotSee: string[]): RoleDef => ({ id, name: id, permissions: [...permissions], defaultLens: "architect", cannotSee });
const without = (...p: ProjectPermission[]) => PROJECT_PERMISSIONS.filter((x) => !p.includes(x));
const ROLES = [
  ...presetRoles(),
  role("guest", PROJECT_PERMISSIONS, "Access: Secret"),
  role("unlisted", without("checklist")),
  role("noedit", without("edit", "decision.propose")),
  role("proposer", without("edit")),
];
const USERS = ["architect", "guest", "unlisted", "noedit", "proposer"].map((r) => ({ name: `${r}-person`, role: r }));

const items = async (c: Client): Promise<ChecklistItem[]> => (await ok(c.get("/api/checklist"))).items;
const decisions = async (c: Client): Promise<DecisionSummary[]> => (await ok(c.get("/api/state"))).decisions;
const retiring = async (c: Client) => (await decisions(c)).filter((d) => d.title.startsWith("Retire "));
const apply = async (c: Client, id: string, followUps?: object[], more: object = {}): Promise<ApplyResponse> => ok(c.post(`/api/drafts/${id}/apply`, { ...(followUps ? { followUps } : {}), ...more }));
const undo = async (c: Client): Promise<UndoResponse> => ok(c.post("/api/undo"));
const redo = async (c: Client): Promise<UndoResponse> => ok(c.post("/api/redo"));

async function marked(c: Client, ...ids: string[]): Promise<string> {
  const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
  for (const element of ids) await ok(c.patch(`/api/drafts/${id}`, { deprecated: { id: element, on: true } }));
  return id;
}
const both = [
  { id: "orders", as: "checklist" },
  { id: "payments", as: "decision" },
];

function place() {
  const dir = shop().root;
  return { dir, c: client(dir) };
}
async function signedIn() {
  const dir = shop().root;
  saveRoles(dir, ROLES, null);
  const open = client(dir, { users: USERS });
  const as = (r: string) => open.as(`${r}-person`);
  return { dir, as, ada: await as("architect") };
}
const modelFiles = (dir: string): string[] =>
  fs
    .readdirSync(path.join(dir, "architecture"), { recursive: true })
    .map(String)
    .sort()
    .map((f) => `${f}:${fs.statSync(path.join(dir, "architecture", f)).isFile() ? fs.readFileSync(path.join(dir, "architecture", f), "utf-8") : ""}`);

describe("applying with follow-ups", () => {
  it("makes a proposed decision and a checklist item, and reports both in the order asked", async () => {
    const { dir, c } = place();
    const id = await marked(c, "orders", "payments");
    const r = await apply(c, id, both);
    expect(r.followUps).toEqual([
      { id: "orders", name: "The orders", as: "checklist", made: expect.any(String) },
      { id: "payments", name: "The payments", as: "decision", made: "0006" },
    ]);
    expect(await items(c)).toEqual([
      expect.objectContaining({ kind: "task", section: RETIRE_SECTION, text: "Retire The orders", status: "open", source: "starter", target: { type: "element", id: "orders" } }),
    ]);
    const [made] = await retiring(c);
    expect(made).toMatchObject({ id: "0006", status: "proposed", title: "Retire The payments", affects: ["payments"] });
    const text = (await c.get("/api/decisions/0006/markdown")).text;
    expect(text).toContain("A draft that was applied to the main model marked The payments as Deprecated.");
    expect(text).toContain("proposed-by:");
    expect(typedAnswers(dir)).toEqual([]);
    expect(answerNotes(dir).notes).toEqual([]);
    expect(fs.existsSync(path.join(dir, "architecture", "drafts", id))).toBe(false);
  });

  it("the decision does not hold the draft's title, which can name what a reader's role hides", async () => {
    const { as, ada } = await signedIn();
    const { id } = await ok(ada.post("/api/drafts", { title: "Move away from the Quiet Cellar" }));
    await ok(ada.at(`draft:${id}`).patch("/api/elements/vault", { description: "Goes away with it" }));
    await ok(ada.patch(`/api/drafts/${id}`, { deprecated: { id: "payments", on: true } }));
    const guest = await as("guest");
    expect(JSON.stringify((await ok(guest.get("/api/state"))).drafts)).not.toContain("Cellar");
    await apply(ada, id, [{ id: "payments", as: "decision" }]);
    const text = await guest.get("/api/decisions/0006/markdown");
    expect(text.status).toBe(200);
    expect(text.text).toContain("Retire The payments");
    expect(text.text).not.toContain("Cellar");
    expect(JSON.stringify(await ok(guest.get("/api/state")))).not.toContain("Cellar");
  });

  it("numbers two decisions above main, the other drafts and the draft's own", async () => {
    const { c } = place();
    const other = await marked(c);
    await ok(c.post("/api/drafts", { title: "Second" }));
    await ok(c.at(`draft:${other}`).post("/api/decisions", { title: "Elsewhere" }));
    const { id } = await ok(c.post("/api/drafts", { title: "Third" }));
    await ok(c.at(`draft:${id}`).post("/api/decisions", { title: "Mine" }));
    for (const element of ["orders", "payments"]) await ok(c.patch(`/api/drafts/${id}`, { deprecated: { id: element, on: true } }));
    const r = await apply(c, id, [
      { id: "orders", as: "decision" },
      { id: "payments", as: "decision" },
    ]);
    expect(r.followUps!.map((f) => ("made" in f ? f.made : ""))).toEqual(["0008", "0009"]);
  });

  it("offers nothing for an element that main removed, and refuses it like any other that is not marked", async () => {
    const { dir, c } = place();
    const id = await marked(c, "bank", "orders");
    await ok(c.delete("/api/elements/bank"));
    const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(preview.deprecated.map((d: { id: string }) => d.id)).toEqual(["orders"]);
    const before = modelFiles(dir);
    for (const element of ["bank", "api", "nothing"]) {
      const r = await c.post(`/api/drafts/${id}/apply`, { followUps: [{ id: element, as: "checklist" }] });
      expect([r.status, r.json().detail]).toEqual([422, NOT_MARKED]);
    }
    expect(modelFiles(dir)).toEqual(before);
  });

  it("reads followUps strictly", async () => {
    const { c } = place();
    const id = await marked(c, "orders");
    const one = { id: "orders", as: "checklist" };
    for (const followUps of [
      null,
      {},
      "orders",
      [null],
      [{ id: "orders" }],
      [{ id: "orders", as: "nothing" }],
      [{ ...one, author: "eve" }],
      [one, one],
      Array.from({ length: 2001 }, (_, i) => ({ id: `e${i}`, as: "checklist" })),
    ]) {
      expect((await c.post(`/api/drafts/${id}/apply`, { followUps })).status).toBe(422);
    }
    expect((await ok(c.get("/api/state"))).drafts).toHaveLength(1);
  });

  it("stands when an item cannot be written, and names the element", async () => {
    const { dir, c } = place();
    const id = await marked(c, "orders", "payments");
    fs.writeFileSync(path.join(dir, "architecture", "checklist.json"), "not JSON");
    const r = await apply(c, id, both);
    expect(r.followUps).toEqual([
      expect.objectContaining({ id: "orders", as: "checklist", error: expect.stringContaining("checklist.json") }),
      expect.objectContaining({ id: "payments", made: "0006" }),
    ]);
    expect(await retiring(c)).toHaveLength(1);
    expect((await undo(c)).applied).toMatchObject({ draft: "restored" });
  });

  it("takes the items back when a later part of the apply fails", async () => {
    const { dir, c } = place();
    const id = await marked(c, "orders", "payments");
    const folder = path.join(dir, "architecture", "drafts", id);
    const rename = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (from === folder || from === fs.realpathSync(folder)) throw Object.assign(new Error("no"), { code: "EPERM" });
      rename(from, to);
    });
    expect((await c.post(`/api/drafts/${id}/apply`, { followUps: both })).status).toBeGreaterThanOrEqual(400);
    vi.restoreAllMocks();
    expect(await items(c)).toEqual([]);
    expect(await retiring(c)).toEqual([]);
    expect(fs.existsSync(folder)).toBe(true);
  });
});

describe("undo and redo of the follow-ups", () => {
  async function applied() {
    const s = place();
    const id = await marked(s.c, "orders", "payments", "web");
    await apply(s.c, id, [...both, { id: "web", as: "checklist" }]);
    return { ...s, id };
  }

  it("takes them away with the draft back and its marks, and makes the same ones again", async () => {
    const { c, id } = await applied();
    const first = await items(c);
    expect((await undo(c)).applied).toMatchObject({ draft: "restored", itemsRemoved: 2 });
    expect(await items(c)).toEqual([]);
    expect(await retiring(c)).toEqual([]);
    expect((await ok(c.at(`draft:${id}`).get("/api/state"))).deprecated).toHaveLength(3);
    expect((await redo(c)).applied).toMatchObject({ draft: "removed" });
    expect(await items(c)).toEqual(first);
    expect(await retiring(c)).toHaveLength(1);
    expect((await undo(c)).applied).toMatchObject({ itemsRemoved: 2 });
    await redo(c);
    expect(await items(c)).toEqual(first);
  });

  it("leaves an item that somebody changed, and does not bring back one that somebody deleted", async () => {
    const { c } = await applied();
    const [one, two] = await items(c);
    await ok(c.patch(`/api/checklist/${one!.id}`, { status: "done" }));
    await ok(c.delete(`/api/checklist/${two!.id}`));
    const r = (await undo(c)).applied!;
    expect(r.itemsLeft).toBe(1);
    expect(r.itemsRemoved).toBeUndefined();
    await redo(c);
    expect((await items(c)).map((i) => [i.id, i.status])).toEqual([[one!.id, "done"]]);
  });

  it("still takes unchanged items away, and makes them again, when the copy of the draft is gone", async () => {
    const { dir, c } = await applied();
    const first = await items(c);
    fs.rmSync(path.join(dir, ".dp", "trash"), { recursive: true });
    expect((await undo(c)).applied).toMatchObject({ draft: "missing", itemsRemoved: 2 });
    await redo(c);
    expect(await items(c)).toEqual(first);
  });

  it("refuses the redo once a mark was changed after the undo", async () => {
    const { c, id } = await applied();
    await undo(c);
    await ok(c.patch(`/api/drafts/${id}`, { deprecated: { id: "web", on: false } }));
    const r = await c.post("/api/redo");
    expect(r.status).toBe(422);
    expect(await items(c)).toEqual([]);
  });
});

describe("who may make a follow-up", () => {
  it("applies nothing without the permission for one of them", async () => {
    const { dir, as, ada } = await signedIn();
    const id = await marked(ada, "orders", "payments");
    const before = modelFiles(dir);
    for (const [who, followUp, permission] of [
      ["unlisted", both[0], "checklist"],
      ["noedit", both[1], "edit"],
    ] as const) {
      const c = await as(who);
      const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
      expect(preview.mayFollowUp).toEqual({ checklist: who !== "unlisted", decision: who !== "noedit" });
      const r = await c.post(`/api/drafts/${id}/apply`, { followUps: [followUp] });
      expect(r.status).toBe(403);
      expect(r.json().detail).toMatch(new RegExp(`^Nothing was applied\\. You need \`${permission}\``));
    }
    expect(modelFiles(dir)).toEqual(before);
  });

  it("lets a person who may only propose decisions file one as their own", async () => {
    const { as, ada } = await signedIn();
    const id = await marked(ada, "payments");
    const c = await as("proposer");
    await apply(c, id, [both[1]!]);
    expect((await c.get("/api/decisions/0006/markdown")).text).toContain("proposed-by: proposer-person");
    await ok(c.delete("/api/decisions/0006"));
  });

  it("lets a person with a list make one for what they see", async () => {
    const { as, ada } = await signedIn();
    const id = await marked(ada, "orders");
    const gina = await as("guest");
    await apply(gina, id, [both[0]!]);
    expect((await items(gina)).map((i) => i.text)).toEqual(["Retire The orders"]);
    expect((await undo(gina)).applied).toMatchObject({ itemsRemoved: 1 });
  });

  it.each([[[{ id: "vault", as: "checklist" }]], [[]]])("refuses undo and redo to a person who cannot see an element that was marked (%j)", async (followUps) => {
    const { as, ada } = await signedIn();
    const id = await marked(ada, "vault");
    await apply(ada, id, followUps);
    const gina = await as("guest");
    const refused = async (way: string) => {
      expect((await ok(gina.get("/api/state")))[way === "undo" ? "canUndo" : "canRedo"]).toBe(false);
      const r = await gina.post(`/api/${way}`);
      expect(r.status).toBe(422);
      expect(r.text).not.toContain("vault");
    };
    await refused("undo");
    expect(await items(ada)).toHaveLength(followUps.length);
    await undo(ada);
    await refused("redo");
  });
});

describe("an import that is applied in part", () => {
  it("keeps its marks, offers nothing and refuses follow-ups", async () => {
    const dir = demoDir();
    typeIntake(dir, ...SAMPLE_NOTES);
    const drafts = new Drafts(new Project(dir));
    const id = importToDraft(drafts, sampleImport(), { title: "Import C2", author: "Importer", date: "2026-11-16", evidence: null }).draftId;
    for (const key of ["object:ledger-events", "relationship:ledger-events--database"]) setDecision(drafts, id, key, "accepted", "Ann");
    const c = client(dir);
    await ok(c.patch(`/api/drafts/${id}`, { deprecated: { id: "internet-banking-system", on: true } }));
    const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(preview.held).toBeTruthy();
    expect(preview.deprecated).toBeUndefined();
    const r = await c.post(`/api/drafts/${id}/apply`, { followUps: [{ id: "internet-banking-system", as: "checklist" }] });
    expect([r.status, r.json().detail]).toEqual([422, PARTIAL_FOLLOW_UPS]);
    expect((await apply(c, id)).kept).toBe(true);
    expect(Object.keys(readReview(drafts.main.dir, id)!.items).length).toBeGreaterThan(0);
    const marks = async () => (await ok(c.at(`draft:${id}`).get("/api/state"))).deprecated.map((m: { id: string }) => m.id);
    expect(await marks()).toEqual(["internet-banking-system"]);
    await ok(c.patch(`/api/drafts/${id}`, { deprecated: { id: "internet-banking-system", on: false } }));
    await undo(c);
    expect((await ok(c.at(`draft:${id}`).get("/api/state"))).deprecated).toBeUndefined();
  });
});

describe("commit on apply", () => {
  it("holds the decision and the items, also when an old checklist.json is split by them", async () => {
    const dir = shopRepo();
    put(dir, ".gitignore", ".dp/\n");
    const c = client(dir, { localAdmin: true }).from("127.0.0.1");
    await ok(c.post("/api/elements", { kind: "softwareSystem", name: "Old" }));
    put(dir, "architecture/checklist.json", JSON.stringify({ items: [{ id: "k-0123456789", text: "Earlier", at: "2026-01-01T00:00:00.000Z" }] }));
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "by git");
    await ok(c.put("/api/commit/on-apply", { on: true }));
    const id = await marked(c, "old");
    const r = await apply(c, id, [{ id: "old", as: "checklist" }]);
    const made = (r.followUps![0] as { made: string }).made;
    expect(r.commit).toMatchObject({ ok: true });
    expect(filesIn(dir)).toEqual(expect.arrayContaining([`architecture/checklist/${made}.json`, "architecture/checklist/k-0123456789.json"]));
    expect(git(dir, "status", "--porcelain", "architecture")).toBe("");
    const second = await marked(c, "old");
    await apply(c, second, [{ id: "old", as: "decision" }]);
    expect(filesIn(dir).some((f) => f.startsWith("architecture/decisions/"))).toBe(true);
    expect(new ChecklistStore(checklistPath(dir), { readOnly: true }).list()).toHaveLength(2);
  });
});
