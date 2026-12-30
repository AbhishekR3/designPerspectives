/** The Deprecated marks of a draft (core/draftStatus.ts): stored in draft.json only, shown with the draft, kept through its changes, and hidden with what they are about. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { liveMarks, readMarks, withMark } from "../../src/core/draftStatus.js";
import { NOT_MARKABLE } from "../../src/core/drafts.js";
import { GitModels } from "../../src/core/git.js";
import { commitForRole } from "../../src/core/history.js";
import { updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { standIn } from "../../src/core/seenDrafts.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { createApp } from "../../src/server/app.js";
import { HIDDEN_DRAFT, PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { AppState, DraftInfo } from "../../src/shared/types.js";
import { change, newDraft, place as agentPlace, send, versionOf } from "./agentDraftFixture.js";
import { Client, client, ok } from "./helpers.js";
import { ruleOf, shop } from "./visibleFixture.js";

const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: id, permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
const USERS = [
  { name: "ada", role: "architect" },
  { name: "abe", role: "architect" },
  { name: "gina", role: "guest" },
];

async function place(opts: { signIn?: boolean } = {}) {
  const project = shop();
  const dir = project.root;
  saveRoles(dir, [...presetRoles(), role("guest", "Access: Secret")], null);
  const open = client(dir, opts.signIn ? { users: USERS } : {});
  const ada = opts.signIn ? await open.as("ada") : open;
  const { id } = await ok(ada.post("/api/drafts", { title: "Plan" }));
  const folder = path.join(dir, "architecture", "drafts", id);
  const meta = (): Record<string, unknown> => JSON.parse(fs.readFileSync(path.join(folder, "draft.json"), "utf-8"));
  const state = async (who: Client = ada, ref = `draft:${id}`): Promise<AppState> => ok(who.at(ref).get("/api/state"));
  const marked = async (who: Client = ada): Promise<string[]> => ((await state(who)).deprecated ?? []).map((m) => m.id).sort();
  const mark = (element: string, on = true, who: Client = ada) => who.patch(`/api/drafts/${id}`, { deprecated: { id: element, on } });
  return { dir, open, ada, id, folder, meta, state, marked, mark, draft: ada.at(`draft:${id}`) };
}

describe("the stored marks", () => {
  const at = "2026-12-29T10:00:00.000Z";

  it("reads what it can, the first of two, and never throws", () => {
    expect(readMarks(null)).toEqual([]);
    expect(readMarks({ deprecated: "api" })).toEqual([]);
    const list = [null, 3, { id: "" }, { id: "x" }, { id: "api", at, by: "ada" }, { id: "api", at: "later" }, { id: "web", at, by: 4 }, { id: "y".repeat(3000), at }];
    expect(readMarks({ deprecated: list })).toEqual([
      { id: "api", by: "ada", at },
      { id: "web", at },
    ]);
  });

  it("changes one entry and keeps every other entry and key", () => {
    const meta = { title: "Plan", odd: 1, deprecated: [{ id: "web" }, { new: true }] };
    const on = withMark(meta, { id: "api", on: true, at })!;
    expect(on).toEqual({ ...meta, deprecated: [...meta.deprecated, { id: "api", at }] });
    expect(withMark(on, { id: "api", on: true, by: "abe", at: "2027-01-01" })).toEqual(on);
    expect(withMark(on, { id: "api", on: false, at })).toEqual(meta);
    expect(withMark({ title: "Plan", deprecated: [{ id: "api", at }] }, { id: "api", on: false, at })).toEqual({ title: "Plan" });
    expect(withMark({ deprecated: {} }, { id: "api", on: true, at })).toBeNull();
  });

  it("counts only the marks on elements that the draft and its copy of main have", () => {
    const marks = ["a", "b", "c"].map((id) => ({ id, at }));
    expect(liveMarks(marks, new Set(["a", "b"]), new Set(["b", "c"])).map((m) => m.id)).toEqual(["b"]);
  });
});

describe("marking through the draft", () => {
  it("sets and clears a mark in draft.json, without a change to any model file", async () => {
    const s = await place({ signIn: true });
    const models = () => [s.folder, path.join(s.folder, "base"), path.join(s.dir, "architecture")].map((d) => fs.readFileSync(path.join(d, "workspace.json"), "utf-8"));
    const [before, version] = [models(), (await s.state()).version];
    await ok(s.mark("api"));
    await ok(s.mark("orders", true, await s.open.as("abe")));
    expect((await s.state()).deprecated).toEqual([
      { id: "api", by: "ada", at: expect.any(String) },
      { id: "orders", by: "abe", at: expect.any(String) },
    ]);
    expect((await s.state()).version).toBe(version);
    expect((await s.state(s.ada, "main")).deprecated).toBeUndefined();
    expect(models()).toEqual(before);
    await ok(s.mark("api", false));
    await ok(s.mark("api", false));
    await ok(s.mark("orders", false));
    expect((await s.state()).deprecated).toBeUndefined();
    expect(s.meta().deprecated).toBeUndefined();
  });

  it("names nobody with sign-in off, and keeps the marks of each draft apart", async () => {
    const s = await place();
    await ok(s.mark("api"));
    const other = (await ok(s.ada.post("/api/drafts", { title: "Other" }))).id;
    expect((await s.state()).deprecated).toEqual([{ id: "api", at: expect.any(String) }]);
    expect((await s.state(s.ada, `draft:${other}`)).deprecated).toBeUndefined();
  });

  it("refuses, with one text, an element that the draft added, an unknown ID and a line", async () => {
    const s = await place();
    await ok(s.draft.post("/api/elements", { kind: "softwareSystem", name: "Fresh" }));
    for (const id of ["fresh", "nothing", "customer--page"]) {
      const r = await s.mark(id);
      expect([r.status, r.json().detail]).toEqual([422, NOT_MARKABLE]);
    }
    expect(s.meta().deprecated).toBeUndefined();
  });

  it("takes only {id, on}", async () => {
    const s = await place();
    for (const deprecated of [null, "api", [], { id: "api" }, { id: "", on: true }, { id: "api", on: "yes" }, { id: "api", on: true, by: "eve" }]) {
      expect((await s.ada.patch(`/api/drafts/${s.id}`, { deprecated })).status).toBe(422);
    }
  });

  it("does not write over marks it cannot read, nor over a draft.json it cannot read", async () => {
    const s = await place();
    const file = path.join(s.folder, "draft.json");
    fs.writeFileSync(file, JSON.stringify({ ...s.meta(), deprecated: { api: true } }));
    const r = await s.mark("api");
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain('"deprecated") are not a list');
    expect(s.meta().deprecated).toEqual({ api: true });
    await ok(s.ada.patch(`/api/drafts/${s.id}`, { title: "Renamed" }));
    expect(s.meta().deprecated).toEqual({ api: true });
    fs.writeFileSync(file, "<<<<<<< ours\n");
    expect((await s.mark("api")).status).toBe(422);
    expect(fs.readFileSync(file, "utf-8")).toBe("<<<<<<< ours\n");
    expect((await s.state()).deprecated).toBeUndefined();
  });

  it("shows nothing and marks nothing for a draft without its copy of main", async () => {
    const s = await place();
    await ok(s.mark("api"));
    fs.rmSync(path.join(s.folder, "base"), { recursive: true });
    expect((await s.state()).deprecated).toBeUndefined();
    expect((await s.mark("orders")).status).toBeGreaterThanOrEqual(400);
  });

  it("keeps a mark over a delete and its undo, a rename and an update from main", async () => {
    const s = await place();
    await ok(s.mark("orders"));
    await ok(s.draft.delete("/api/elements/orders"));
    expect(await s.marked()).toEqual([]);
    await ok(s.draft.post("/api/undo"));
    expect(await s.marked()).toEqual(["orders"]);
    await ok(s.ada.patch(`/api/drafts/${s.id}`, { title: "Renamed" }));
    await ok(s.ada.patch("/api/elements/api", { description: "Changed on main" }));
    await ok(s.ada.post(`/api/drafts/${s.id}/rebase`));
    expect(await s.marked()).toEqual(["orders"]);
  });

  it("drops out of sight with an element that main removed, once the draft is updated", async () => {
    const s = await place();
    await ok(s.mark("bank"));
    await ok(s.ada.delete("/api/elements/bank"));
    expect(await s.marked()).toEqual(["bank"]);
    await ok(s.ada.post(`/api/drafts/${s.id}/rebase`));
    expect(await s.marked()).toEqual([]);
    expect(readMarks(s.meta()).map((m) => m.id)).toEqual(["bank"]);
    await ok(s.draft.post("/api/undo"));
    expect(await s.marked()).toEqual(["bank"]);
  });

  it("is in the preview, and a mark set or cleared since makes the preview old", async () => {
    const s = await place();
    const preview = () => ok(s.ada.get(`/api/drafts/${s.id}/apply-preview`));
    const first = await preview();
    expect(first.deprecated).toBeUndefined();
    expect(first.mayFollowUp).toBeUndefined();
    await ok(s.mark("api"));
    const second = await preview();
    expect(second.deprecated).toEqual([{ id: "api", name: "The api", kind: "container" }]);
    expect(second.mayFollowUp).toEqual({ checklist: true, decision: true });
    expect(second.of).not.toBe(first.of);
    expect((await s.ada.post(`/api/drafts/${s.id}/apply`, { of: first.of })).json().stale).toBe(true);
    await ok(s.mark("api", false));
    expect((await preview()).of).toBe(first.of);
    expect((await s.ada.post(`/api/drafts/${s.id}/apply`, { of: second.of })).json().stale).toBe(true);
  });

  it("is not told to a coding agent, which has no way to set one", async () => {
    const s = await place();
    await ok(s.mark("api"));
    const agent = new Client("", {}, createApp(s.dir, { agent: { as: "architect" } }));
    const state = await ok(agent.at(`draft:${s.id}`).get("/api/state"));
    expect(state.model.ref).toBe(`draft:${s.id}`);
    expect(state.deprecated).toBeUndefined();
    expect((await agent.patch(`/api/drafts/${s.id}`, { deprecated: { id: "api", on: false } })).status).toBe(403);
  });
});

describe("a mark on a part that a role cannot see", () => {
  async function hidden() {
    const s = await place({ signIn: true });
    const gina = await s.open.as("gina");
    const listed = async (): Promise<DraftInfo> => (await ok(gina.get("/api/state"))).drafts[0];
    return { ...s, gina, listed };
  }

  it("makes the draft one that touches it, at the next look", async () => {
    const s = await hidden();
    expect((await s.listed()).title).toBe("Plan");
    await ok(s.mark("vault"));
    const now = await s.listed();
    expect(now).toMatchObject({ title: HIDDEN_DRAFT, partial: true, id: standIn(path.join(s.dir, "architecture"), s.id) });
    for (const r of [
      await s.gina.patch(`/api/drafts/${now.id}`, { title: "Mine" }),
      await s.gina.patch(`/api/drafts/${now.id}`, { deprecated: { id: "api", on: true } }),
      await s.gina.delete(`/api/drafts/${now.id}`),
      await s.gina.post(`/api/drafts/${now.id}/apply`),
    ]) {
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(r.text).not.toContain("vault");
    }
    const preview = await ok(s.gina.get(`/api/drafts/${now.id}/apply-preview`));
    expect(preview.conflicts).toEqual([{ label: "Draft", reason: PARTS_HIDDEN }]);
    expect(preview.deprecated).toBeUndefined();
    expect((await ok(s.gina.at(`draft:${now.id}`).get("/api/state"))).deprecated).toBeUndefined();
  });

  it("counts also when main hides the element only later", async () => {
    const s = await hidden();
    await ok(s.mark("orders"));
    expect((await s.listed()).partial).toBeUndefined();
    const main = new Project(s.dir);
    main.edit((ws, sc) => void updateElement(ws, sc, "orders", { tags: { Access: "Secret" } }));
    expect((await s.listed()).partial).toBe(true);
    expect((await ok(s.gina.at(`draft:${(await s.listed()).id}`).get("/api/state"))).deprecated).toBeUndefined();
  });

  it("answers the same for a hidden element and for one that is not there", async () => {
    const s = await hidden();
    const asked = async (id: string) => {
      const r = await s.mark(id, true, s.gina);
      return [r.status, r.json()];
    };
    expect(await asked("vault")).toEqual(await asked("nothing"));
    expect((await asked("vault"))[1].detail).toBe(NOT_MARKABLE);
    expect(s.meta().deprecated).toBeUndefined();
  });
});

describe("what else changes a draft, or tells of it", () => {
  it("an agent's changes are taken out and put back with the marks as they are", async () => {
    const at = agentPlace();
    const id = await newDraft(at.person);
    await send(at.agent(), id, [change("web", { description: "By the agent" })]);
    await ok(at.person.patch(`/api/drafts/${id}`, { deprecated: { id: "api", on: true } }));
    await send(at.agent(), id, [change("bank", { description: "Still the same run" })]);
    const marks = async () => ((await ok(at.person.at(`draft:${id}`).get("/api/state"))).deprecated ?? []).map((m: { id: string }) => m.id);
    const version = async () => versionOf(at.person, id);
    expect((await ok(at.person.get(`/api/drafts/${id}/agent-changes`))).runs).toHaveLength(1);
    await ok(at.person.post(`/api/drafts/${id}/take-out`, { run: 1, keys: ["el:web"], version: await version() }));
    expect(await marks()).toEqual(["api"]);
    await ok(at.person.post(`/api/drafts/${id}/put-back`, { run: 1, version: await version() }));
    expect(await marks()).toEqual(["api"]);
  });

  it("a commit that holds a mark on a hidden part counts as one that touches it", async () => {
    const s = await place();
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: s.dir, encoding: "utf-8" });
    const commit = (subject: string): string => {
      git("add", "-A");
      git("commit", "-q", "-m", subject);
      return git("rev-parse", "HEAD").trim();
    };
    git("init", "-q", "-b", "main");
    commit("Everything");
    const project = new Project(s.dir);
    const partial = (sha: string) => commitForRole(new GitModels(project.dir), sha, sightOf(project, ruleOf("Access: Secret"))).partial;
    await ok(s.mark("api"));
    expect(partial(commit("Retire the api"))).toBe(false);
    await ok(s.mark("vault"));
    expect(partial(commit("Retire it"))).toBe(true);
  });
});
