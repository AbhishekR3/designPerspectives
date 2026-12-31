/** What a person whose role has a "Cannot see" list gets of what is kept beside the model (Wave 19): comments, the checklist, design reviews, notices, stored files, the home page and the shared catalog. */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createDecision } from "../../src/core/decisions.js";
import { createFlow, updateFlow } from "../../src/core/flows.js";
import { createElement, createRelationship, ModelError, updateElement } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { presetRoles, projectScopes, saveRoles } from "../../src/core/roles.js";
import { standIn } from "../../src/core/seenDrafts.js";
import { setRole, usersPath } from "../../src/core/users.js";
import { createHubApp, initHub, servedProjects } from "../../src/server/hub.js";
import { CANNOT_FILTER, HIDDEN_COMMIT, HIDDEN_DRAFT, HIDDEN_NOT_CHECKED, HIDDEN_TARGET, PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import { inTheNumber } from "../../src/shared/rules.js";
import { ageStoredFiles, JPEG, PDF, PNG } from "./attachmentFiles.js";
import { git, initRepo, ownGitWorld } from "./commitFixture.js";
import { Client, client, ok, tmpDir, writeTestUsers, type Res } from "./helpers.js";
import { editOf, EDITS, random, shop } from "./visibleFixture.js";

ownGitWorld();

/** A role with every permission: what it lacks comes from its list alone. */
const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: id[0]!.toUpperCase() + id.slice(1), permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
const ROLES = [...presetRoles(), role("guest", "Access: Secret"), role("full")];
const USERS = [
  { name: "ada", role: "architect" },
  { name: "gina", role: "guest" },
  { name: "fred", role: "full" },
];

interface Place {
  dir: string;
  project: Project;
  ada: Client;
  gina: Client;
  fred: Client;
}

/** The shop of visibleFixture.ts with sign-in on: ada and fred see everything, gina does not see the vault. */
async function place(change?: Parameters<typeof shop>[0], opts = {}): Promise<Place> {
  const project = shop(change);
  const dir = project.root;
  saveRoles(dir, ROLES, null);
  const c = client(dir, { users: USERS, ...opts });
  return { dir, project, ada: await c.as("ada"), gina: await c.as("gina"), fred: await c.as("fred") };
}

/** No word of the vault, its parts, its lines, its flow and what is decided about it. */
function saysNothing(text: string, what = ""): void {
  expect(text, what).not.toMatch(/vault|The keys|--keys|keys--|"keys"|Unlock|Lose the/i);
}
const said = (r: Res): [number, string] => [r.status, r.text];

/** Every file under architecture/ with its bytes, to tell that a refused request wrote nothing. */
function files(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const at = path.join(d, e.name);
      if (e.isDirectory()) walk(at);
      else out[path.relative(dir, at)] = fs.readFileSync(at).toString("base64");
    }
  };
  walk(path.join(dir, "architecture"));
  return out;
}

/** The same request about something hidden and about something made up: the same answer but for the ID that was sent, and nothing written. */
async function sameAsInvented(dir: string, hidden: string, send: (id: string) => Promise<Res>, what = hidden): Promise<Res> {
  const was = files(dir);
  const invented = "zz-nowhere";
  const [a, b] = [await send(hidden), await send(invented)];
  expect([a.status, a.text.replaceAll(hidden, invented)], what).toEqual(said(b));
  expect(a.status, `${what}: ${a.text}`).toBeGreaterThanOrEqual(400);
  expect(files(dir), what).toEqual(was);
  return a;
}

const el = (id: string) => ({ type: "element", id });
const rel = (id: string) => ({ type: "relationship", id });
const dia = (id: string) => ({ type: "diagram", id });

// ------------------------------------------------------------------ comments

describe("comments", () => {
  const talk = (who: Client, target: object, more: object = {}): Promise<any> => ok(who.post("/api/comments", { kind: "comment", target, text: "Look here", ...more }));

  it("every thread is there, and one about something that is not in what they see says only that, whether it is hidden, deleted or only in a draft", async () => {
    const { ada, gina } = await place();
    const { id: draft } = await ok(ada.post("/api/drafts", { title: "Next" }));
    await ok(ada.at(`draft:${draft}`).post("/api/elements", { kind: "softwareSystem", name: "Soon" }));
    const seen = [await talk(ada, el("api")), await talk(ada, rel("page--orders")), await talk(ada, dia("containers-shop"), { position: { x: 5, y: 6 } })];
    const { id: gone } = await ok(ada.post("/api/elements", { kind: "softwareSystem", name: "Old" }));
    const apart = [
      await talk(ada, el("vault")),
      await talk(ada, el("keys"), { diagram: "components-vault" }),
      await talk(ada, rel("payments--keys")),
      await talk(ada, dia("components-vault"), { position: { x: 1, y: 2 } }),
      await talk(ada, dia("flow-unlock")),
      await talk(ada, el(gone)),
      await talk(ada.at(`draft:${draft}`), el("soon")),
    ];
    await ok(ada.delete(`/api/elements/${gone}`));

    const r = await gina.get("/api/comments");
    saysNothing(r.text);
    const byId = new Map<string, any>(r.json().threads.map((t: any) => [t.id, t]));
    expect(byId.size).toBe(seen.length + apart.length);
    for (const t of seen) expect(byId.get(t.id)).toEqual(t);
    const shape = (t: any) => ({ ...t, id: "", at: "" });
    for (const t of apart) {
      expect(byId.get(t.id)).toMatchObject({ text: "Look here", author: "ada", target: { type: "hidden" }, diagram: null });
      expect(shape(byId.get(t.id)), t.target.id).toEqual(shape(byId.get(apart[0]!.id)));
    }
    // For everybody else as before: what is missing is said.
    const all = (await ok(ada.get("/api/comments"))).threads as any[];
    expect(all.find((t) => t.target.id === gone)).toMatchObject({ missing: true, missingIn: "deleted" });
    expect(all.find((t) => t.target.id === "soon")).toMatchObject({ missing: true, missingIn: "draft" });
  });

  it("what a visible thread was written beside, or is stuck to, is left out when it is hidden", async () => {
    const { ada, gina } = await place();
    const beside = await talk(ada, el("bank"), { diagram: "components-vault" });
    const stuck = await talk(ada, dia("containers-shop"), { position: { x: 5, y: 6 }, anchor: { id: "vault", dx: 1, dy: 2 } });
    const fine = await talk(ada, dia("containers-shop"), { position: { x: 5, y: 6 }, anchor: { id: "api", dx: 1, dy: 2 } });
    const r = await gina.get("/api/comments");
    saysNothing(r.text);
    const of = (id: string) => r.json().threads.find((t: any) => t.id === id);
    expect(of(beside.id)).toMatchObject({ target: el("bank"), diagram: null });
    expect(of(stuck.id)).toMatchObject({ target: dia("containers-shop"), position: { x: 5, y: 6 } });
    expect(of(stuck.id)).not.toHaveProperty("anchor");
    expect(of(fine.id).anchor).toEqual({ id: "api", dx: 1, dy: 2 });
  });

  const note = (id: string, anchor?: string) => ({ target: dia(id), position: { x: 1, y: 2 }, ...(anchor ? { anchor: { id: anchor, dx: 0, dy: 0 } } : {}) });
  const NEW: [string, string, (id: string) => object][] = [
    ["a container", "vault", (id) => ({ target: el(id) })],
    ["a component", "keys", (id) => ({ target: el(id) })],
    ["a line", "payments--keys", (id) => ({ target: rel(id) })],
    ["the ID of one kind as another", "vault", (id) => ({ target: rel(id) })],
    ["a diagram", "components-vault", (id) => note(id)],
    ["a flow", "flow-unlock", (id) => note(id)],
    ["a diagram without a place", "components-vault", (id) => ({ target: dia(id) })],
    ["beside a diagram", "components-vault", (id) => ({ target: el("api"), diagram: id })],
    ["stuck to a box", "vault", (id) => note("containers-shop", id)],
    ["stuck to a line", "orders--vault", (id) => note("components-api", id)],
  ];
  it.each(NEW)("a new comment on %s that is hidden is refused as one on something made up", async (_what, hidden, body) => {
    const { dir, gina } = await place();
    const r = await sameAsInvented(dir, hidden, (id) => gina.post("/api/comments", { kind: "comment", text: "Look", ...body(id) }));
    saysNothing(r.text);
  });

  it("a comment on something hidden can be answered, resolved, changed by who wrote it and deleted, and no answer says what it is about", async () => {
    const { ada, gina } = await place();
    const { id } = await talk(ada, el("vault"));
    const answers = [
      await gina.post(`/api/comments/${id}/replies`, { text: "Why?" }),
      await gina.patch(`/api/comments/${id}`, { status: "resolved" }),
      await gina.patch(`/api/comments/${id}`, { text: "Other words" }),
    ];
    for (const r of answers) {
      expect(r.status, r.text).toBe(200);
      saysNothing(r.text);
      expect(r.json().target).toEqual({ type: "hidden" });
    }
    const reply = answers[0]!.json().replies[0].id as string;
    const less = await gina.delete(`/api/comments/${id}/replies/${reply}`);
    expect([less.status, less.json().replies]).toEqual([200, []]);
    saysNothing(less.text);
    await ok(gina.delete(`/api/comments/${id}`));
    expect((await ok(ada.get("/api/comments"))).threads).toEqual([]);
  });

  it("a note is not moved on a hidden diagram, and not stuck to a hidden box", async () => {
    const { dir, ada, gina } = await place();
    const away = await talk(ada, dia("components-vault"), { position: { x: 1, y: 2 } });
    const here = await talk(ada, dia("containers-shop"), { position: { x: 1, y: 2 } });
    const was = files(dir);
    const moved = await gina.patch(`/api/comments/${away.id}`, { position: { x: 9, y: 9 } });
    expect(moved.status).toBe(422);
    saysNothing(moved.text);
    expect(files(dir)).toEqual(was);
    await sameAsInvented(dir, "vault", (id) => gina.patch(`/api/comments/${here.id}`, { anchor: { id, dx: 0, dy: 0 } }));
    await ok(gina.patch(`/api/comments/${here.id}`, { anchor: { id: "api", dx: 0, dy: 0 } }));
  });

  it("a person with no list gets the first thing that is wrong with a comment, as before", async () => {
    const { ada } = await place();
    const about = async (kind: string, target: object) => JSON.parse((await ada.post("/api/comments", { kind, target, text: "Look" })).text).detail;
    const [kind, target, both] = [await about("shout", { type: "element", id: "vault" }), await about("comment", { type: "cloud", id: "x" }), await about("shout", { type: "cloud", id: "x" })];
    expect(kind).toBeTruthy();
    expect(target).toBeTruthy();
    expect(target).not.toBe(kind);
    expect(both).toBe(kind);
  });

  const HIDDEN_ONES = { count: 0 };
  afterAll(() => expect(HIDDEN_ONES.count).toBeGreaterThan(20)); // an edit can take the vault's tag away
  // The oracle is what other routes answer the same person: what the state and the diagrams have, a comment may be about.
  it.each([1, 2, 3, 4, 5, 6, 7, 8])("after random edits a target is told exactly when the version has it, and the card of the home page counts just that (%i)", async (seed) => {
    const { project, ada, gina } = await place();
    const next = random(seed);
    const kinds = Object.keys(EDITS).filter((kind) => kind !== "delete an element"); // the vault stays
    for (let i = 0; i < 12; i++) {
      try {
        project.edit(editOf(kinds[Math.floor(next() * kinds.length)]!, seed * 100 + i));
      } catch (e) {
        if (!(e instanceof ModelError)) throw e;
      }
    }
    const [all, part] = [await ok(ada.get("/api/state")), await ok(gina.get("/api/state"))];
    const ids = (s: any): Record<string, string[]> => ({
      element: s.elements.map((e: any) => e.id),
      relationship: s.relationships.map((r: any) => r.id),
      diagram: s.flows.map((f: any) => f.key),
    });
    const [targets, seen] = [ids(all), ids(part)];
    for (const [type, list] of Object.entries(targets)) for (const id of list) await talk(ada, { type, id });
    const shown = (await ok(gina.get("/api/comments"))).threads.map((t: any) => t.target).filter((t: any) => t.type !== "hidden");
    const want = Object.entries(targets).flatMap(([type, list]) => list.filter((id) => seen[type]!.includes(id)).map((id) => ({ type, id })));
    for (const [who, state] of [
      [ada, all],
      [gina, part],
    ]) {
      const { counts } = (await ok(who.get("/api/home"))).projects[0];
      const elements = counts.people + counts.systems + counts.containers + counts.components;
      expect([elements, counts.relationships, counts.flows, counts.decisions]).toEqual([state.elements, state.relationships, state.flows, state.decisions].map((list) => list.length));
    }
    HIDDEN_ONES.count += Object.values(targets).flat().length - want.length;
    const byText = (list: object[]) => list.map((t) => JSON.stringify(t)).sort();
    expect(byText(shown)).toEqual(byText(want));
  });
});

// ------------------------------------------------------------------ the checklist and design reviews

describe("the checklist", () => {
  const add = (who: Client, text: string, target?: object, more: object = {}): Promise<any> =>
    ok(who.post("/api/checklist", { text, kind: "task", section: "General", ...(target ? { target } : {}), ...more }));

  it("an item about something hidden is in no list and no count, and every request about it answers as for one that is not there", async () => {
    const { dir, ada, gina } = await place();
    await add(ada, "Name an owner");
    await add(ada, "Split the api", el("api"));
    const hidden = [await add(ada, "Turn the lock", el("vault")), await add(ada, "Turn the lock twice", rel("payments--keys")), await add(ada, "Draw the lock", dia("components-vault"))];
    const [all, part] = [await ok(ada.get("/api/checklist")), await ok(gina.get("/api/checklist"))];
    expect(all.items).toHaveLength(5);
    expect(part.items.map((i: any) => i.text)).toEqual(["Name an owner", "Split the api"]);
    // The counts are those of a list with two items.
    const alone = await place();
    await add(alone.ada, "Name an owner");
    await add(alone.ada, "Split the api", el("api"));
    expect(part.summary).toEqual((await ok(alone.ada.get("/api/checklist"))).summary);
    for (const { id } of hidden) {
      for (const [what, send] of Object.entries({
        change: (i: string) => gina.patch(`/api/checklist/${i}`, { status: "done" }),
        delete: (i: string) => gina.delete(`/api/checklist/${i}`),
        comment: (i: string) => gina.post(`/api/checklist/${i}/comment`, { kind: "comment", text: "Look" }),
        "follow up": (i: string) => gina.post(`/api/checklist/${i}/follow-up`, { text: "Then" }),
      })) {
        const r = await sameAsInvented(dir, id, send, what);
        expect(r.status, what).toBe(404);
      }
    }
  });

  it.each([
    ["vault", el],
    ["keys", el],
    ["payments--keys", rel],
    ["components-vault", dia],
  ])("an item is not put on %s, in the words for something made up", async (hidden, target) => {
    const { dir, ada, gina } = await place();
    await sameAsInvented(dir, hidden, (id) => gina.post("/api/checklist", { text: "Do it", kind: "task", section: "General", target: target(id) }));
    const { id: mine } = await add(ada, "Look");
    await sameAsInvented(dir, hidden, (id) => gina.patch(`/api/checklist/${mine}`, { target: target(id) }));
  });

  it("Clear removes the done items they see, and leaves the others where they are", async () => {
    const { ada, gina } = await place();
    for (const { id } of [await add(ada, "Name an owner"), await add(ada, "Turn the lock", el("vault"))]) await ok(ada.patch(`/api/checklist/${id}`, { status: "done" }));
    expect((await ok(gina.post("/api/checklist/clear", { status: "done" }))).items).toEqual([]);
    expect((await ok(ada.get("/api/checklist"))).items.map((i: any) => i.text)).toEqual(["Turn the lock"]);
  });
});

describe("what dP checks for an item", () => {
  type Change = NonNullable<Parameters<typeof shop>[0]>;
  const secret = { tags: { Access: "Secret" } };
  /** The shop with no person, flow, decision or container at all, with hidden ones only, or with one of each that everybody sees. */
  const SHOPS: Record<string, Change> = {
    none: () => {},
    hidden: (ws, sc, decisions) => {
      createElement(ws, { kind: "person", name: "Locksmith", id: "smith" });
      updateElement(ws, sc, "smith", secret);
      createElement(ws, { kind: "container", name: "Safe", id: "safe", parentId: "shop" });
      updateElement(ws, sc, "safe", secret);
      const line = createRelationship(ws, { sourceId: "smith", destinationId: "safe", description: "Opens" });
      updateFlow(ws, createFlow(ws, "Open the safe"), { steps: [{ relationshipId: line, description: "Turn" }] });
      createDecision(decisions, { title: "Buy a safe", affects: ["safe"], status: "accepted" });
    },
    shown: (ws, _sc, decisions) => {
      createElement(ws, { kind: "person", name: "Customer", id: "customer" });
      createElement(ws, { kind: "container", name: "Web", id: "web", parentId: "shop" });
      const line = createRelationship(ws, { sourceId: "customer", destinationId: "web", description: "Opens" });
      updateFlow(ws, createFlow(ws, "Buy"), { steps: [{ relationshipId: line, description: "Click" }] });
      createDecision(decisions, { title: "Sell online", affects: ["web"], status: "accepted" });
    },
  };

  it("whether there is any person, flow, decision or container: somebody with a rule who sees none reads the same whether or not there is a hidden one, as a finding too", async () => {
    const RULES = ["people", "flows", "decisions", "containers"];
    const said = async (kind: string): Promise<{ ada: [string, boolean][]; gina: [string, boolean][]; findings: { ada: unknown; gina: unknown } }> => {
      const dir = tmpDir();
      initProject(dir, { name: "Shop" });
      new Project(dir).edit((ws, sc, decisions) => {
        sc.tagGroups.push({ name: "Access", values: [{ name: "Secret", color: "#aabbcc" }] });
        createElement(ws, { kind: "softwareSystem", name: "Shop", id: "shop" });
        SHOPS[kind]!(ws, sc, decisions);
      });
      saveRoles(dir, ROLES, null);
      const c = client(dir, { users: USERS });
      const [ada, gina] = [await c.as("ada"), await c.as("gina")];
      await ok(ada.post("/api/checklist/starters/start"));
      const of = async (who: Client) => (await ok(who.get("/api/checklist"))).items.flatMap((i: any) => (RULES.includes(i.rule) ? [[`${i.rule}: ${i.check.detail}`, i.check.passing]] : []));
      await ok(ada.patch("/api/rules-settings", { overrides: Object.fromEntries(RULES.map((r) => [r, { off: false }])) }));
      const found = async (who: Client) => {
        const { findings, notChecked } = await ok(who.get("/api/findings"));
        const why = notChecked.filter((n: any) => n.rules.some((r: string) => RULES.includes(r))).map((n: any) => [n.reason, n.rules.filter((r: string) => RULES.includes(r)).sort()]);
        return [findings.filter((f: any) => RULES.includes(f.rule)).map((f: any) => f.title), why];
      };
      return { ada: await of(ada), gina: await of(gina), findings: { ada: await found(ada), gina: await found(gina) } };
    };
    const [none, hidden, shown] = [await said("none"), await said("hidden"), await said("shown")];
    expect(none.gina).toHaveLength(4);
    expect(hidden.gina).toEqual(none.gina);
    expect(none.gina.every(([text, passing]) => !passing && text.endsWith(HIDDEN_NOT_CHECKED))).toBe(true);
    expect(hidden.ada).not.toEqual(none.ada);
    expect(shown.gina).toEqual(shown.ada);
    expect([none, hidden].map((x) => x.findings.gina)).toEqual(Array(2).fill([[], [[HIDDEN_NOT_CHECKED, [...RULES].sort()]]]));
    expect([none, hidden, shown].map((x) => (x.findings.ada as unknown[][])[0]!.length)).toEqual([4, 0, 0]);
    expect(shown.findings.gina).toEqual([[], []]);
  });
});

describe("design reviews", () => {
  const start = (who: Client, picks: object): Promise<any> => ok(who.post("/api/reviews", { scope: { type: "project" }, ...picks }));

  it("the rows about hidden decisions are left out with their count, and such a review is not theirs to delete", async () => {
    const { dir, ada, gina } = await place();
    const { review } = await start(ada, { list: true, decisions: ["0002", "0003"] });
    const [all, part] = [await ok(ada.get(`/api/reviews/${review.id}`)), await gina.get(`/api/reviews/${review.id}`)];
    expect(part.status, part.text).toBe(200);
    saysNothing(part.text);
    expect(part.json().rows).toHaveLength(all.rows.length - 1);
    expect(part.json().review.total).toBe(all.review.total - 1);
    expect((await ok(gina.get("/api/checklist"))).reviews[0].total).toBe(all.review.total - 1);
    const hiddenRow = all.rows.find((r: any) => r.item.review.from.id === "0002").item.id as string;
    await sameAsInvented(dir, hiddenRow, (id) => gina.patch(`/api/checklist/${id}`, { verdict: "present" }));
    const was = files(dir);
    const refused = await gina.delete(`/api/reviews/${review.id}`);
    expect(said(refused)).toEqual([422, JSON.stringify({ detail: PARTS_HIDDEN })]);
    expect(files(dir)).toEqual(was);
    await ok(ada.delete(`/api/reviews/${review.id}`));
  });

  it("a row is turned into a comment or a follow-up as before, but not into a comment on something hidden, and a follow-up of a hidden row is not told", async () => {
    const { dir, ada, gina } = await place();
    const { rows } = await start(ada, { decisions: ["0002", "0003"] });
    const [theirs, hers] = ["0003", "0002"].map((id) => rows.find((r: any) => r.item.review.from.id === id).item.id as string);
    for (const id of [theirs, hers]) await ok(ada.patch(`/api/checklist/${id}`, { verdict: "present" }));
    await ok(ada.post(`/api/checklist/${hers}/follow-up`, { text: "Turn the lock" }));
    const list = await ok(gina.get("/api/checklist"));
    expect(list.items.map((i: any) => i.id)).toEqual([theirs]);
    await sameAsInvented(dir, "vault", (id) => gina.post(`/api/checklist/${theirs}/comment`, { kind: "comment", text: "Look", target: el(id) }));
    const made = await gina.post(`/api/checklist/${theirs}/comment`, { kind: "comment", text: "Look" });
    expect(made.status, made.text).toBe(200);
    saysNothing(made.text);
    const next = await gina.post(`/api/checklist/${theirs}/follow-up`, { text: "Then" });
    expect(next.status, next.text).toBe(200);
    // Ada puts it on a hidden part; gina cannot know of it, and is not told its words by a second one.
    await ok(ada.patch(`/api/checklist/${next.json().id}`, { target: el("vault"), text: "Turn it again" }));
    const second = await gina.post(`/api/checklist/${theirs}/follow-up`, { text: "Then" });
    expect(said(second)).toEqual([422, JSON.stringify({ detail: PARTS_HIDDEN })]);
  });

  it("a row of a decision that somebody made one about a hidden part since is left out with it", async () => {
    const { ada, gina } = await place();
    const { review } = await start(ada, { decisions: ["0003", "0004"] });
    const rowsOf = async (who: Client) => (await ok(who.get(`/api/reviews/${review.id}`))).rows.map((r: any) => r.item.review.from.id);
    expect(await rowsOf(gina)).toEqual(["0003", "0004"]);
    await ok(ada.put("/api/decisions/0004", { affects: ["vault"] }));
    expect([await rowsOf(ada), await rowsOf(gina)]).toEqual([["0003", "0004"], ["0003"]]);
  });

  it("a review of a hidden part is not there, and none is started on one", async () => {
    const { dir, ada, gina } = await place();
    const { review } = await start(ada, { scope: el("vault"), list: true });
    await sameAsInvented(dir, review.id, (id) => gina.get(`/api/reviews/${id}`));
    await sameAsInvented(dir, review.id, (id) => gina.delete(`/api/reviews/${id}`));
    const list = await gina.get("/api/checklist");
    saysNothing(list.text);
    expect(list.json()).toMatchObject({ items: [], reviews: [] });
    await sameAsInvented(dir, "vault", (id) => gina.post("/api/reviews", { scope: el(id), list: true }));
    await sameAsInvented(dir, "vault", (id) => gina.get(`/api/reviews/choices?scope=${id}`));
    await sameAsInvented(dir, "0002", (id) => gina.post("/api/reviews", { scope: { type: "project" }, decisions: [id] }));
  });

  it("the choices and a review of their own name nothing hidden, and what dP cannot tell reads the same for hidden and gone", async () => {
    // A loop through the vault: a finding that names it, beside one that does not.
    const { ada, gina } = await place((ws) => createRelationship(ws, { sourceId: "vault", destinationId: "api", description: "asks" }));
    for (const scope of ["", "?scope=shop", "?scope=api"]) {
      const r = await gina.get(`/api/reviews/choices${scope}`);
      expect(r.status, r.text).toBe(200);
      saysNothing(r.text, scope);
    }
    const choices = await ok(gina.get("/api/reviews/choices"));
    const whole = await ok(ada.get("/api/reviews/choices"));
    expect(choices.decisions.map((d: any) => d.id)).toEqual(whole.decisions.map((d: any) => d.id).filter((id: string) => id !== "0002" && id !== "0005"));
    const { review } = await start(gina, {
      list: true,
      decisions: choices.decisions.map((d: any) => d.id),
      findings: choices.findings.map((f: any) => f.id).slice(0, 20),
      rules: ["structure/loop-containers"].filter((id) => choices.rules.some((r: any) => r.id === id)),
    });
    const mine = await gina.get(`/api/reviews/${review.id}`);
    expect(mine.status, mine.text).toBe(200);
    saysNothing(mine.text);
    // Of a finding of a loop with the vault in it, which ada put on a list, they get no row.
    const loop = whole.findings.find((f: any) => /vault/i.test(f.title));
    if (loop) {
      const { review: hers } = await start(ada, { list: true, findings: [loop.id] });
      const seen = await gina.get(`/api/reviews/${hers.id}`);
      saysNothing(seen.text);
      expect(seen.json().rows).toHaveLength(12);
    }
  });

  it("what a row for them would be left out of is not offered, and is refused before anything is stored", async () => {
    const { dir, project, ada, gina } = await place();
    // Two files with one number, as after a merge in git: one about nothing that is hidden, one about the vault.
    const folder = path.join(project.dir, "decisions");
    const about = fs.readdirSync(folder).find((f) => f.startsWith("0004"))!;
    fs.copyFileSync(path.join(folder, about), path.join(folder, "0002-another.md"));
    const [whole, choices] = [await ok(ada.get("/api/reviews/choices")), await ok(gina.get("/api/reviews/choices"))];
    expect(whole.decisions.map((d: any) => d.id)).toContain("0002");
    expect((await ok(gina.get("/api/state"))).decisions.map((d: any) => d.id)).toContain("0002");
    expect(choices.decisions.map((d: any) => d.id)).not.toContain("0002");
    const was = files(dir);
    const r = await gina.post("/api/reviews", { scope: { type: "project" }, decisions: ["0002"] });
    expect(said(r)).toEqual([422, JSON.stringify({ detail: PARTS_HIDDEN })]);
    expect(files(dir)).toEqual(was);
    // Of everything that is offered they get a row.
    const picks = { decisions: choices.decisions.map((d: any) => d.id), findings: choices.findings.map((f: any) => f.id).slice(0, 80) };
    const { rows } = await start(gina, picks);
    expect(rows).toHaveLength(picks.decisions.length + picks.findings.length);
  });

  it("a finding of a row that is gone is not called gone", async () => {
    const { ada, gina } = await place((ws, sc) => updateElement(ws, sc, "bank", { codePaths: ["nowhere"] }));
    const { findings } = await ok(ada.get("/api/reviews/choices"));
    const about = findings.find((f: any) => f.rule === "code/path-missing" && f.title.includes("The bank"));
    expect(about).toBeDefined();
    const { review } = await start(ada, { findings: [about.id] });
    await ok(ada.patch("/api/elements/bank", { codePaths: [] }));
    const saidTo = async (who: Client) => (await ok(who.get(`/api/reviews/${review.id}`))).rows[0].dp;
    expect(JSON.stringify(await saidTo(ada))).not.toContain(HIDDEN_NOT_CHECKED);
    expect(JSON.stringify(await saidTo(gina))).toContain(HIDDEN_NOT_CHECKED);
  });
});

// ------------------------------------------------------------------ notices

describe("notices", () => {
  it("they are of what the person sees: a hidden decision has none, a comment on something hidden says only that, and a draft of their own keeps the name they gave it", async () => {
    const { ada, gina } = await place((_ws, _sc, decisions) => {
      for (const d of decisions) if (d.error === undefined) d.status = "proposed";
    });
    // Two threads that gina took part in, each with a new answer.
    for (const id of ["vault", "api"]) {
      const { id: thread } = await ok(ada.post("/api/comments", { kind: "question", target: el(id), text: "Ready?" }));
      await ok(gina.post(`/api/comments/${thread}/replies`, { text: "Not yet" }));
      await ok(ada.post(`/api/comments/${thread}/replies`, { text: "And now?" }));
    }
    await ok(ada.post("/api/checklist", { text: "Is it locked?", kind: "question", section: "General", target: el("vault") }));
    // Her own draft, in which ada changed the vault; main moved by one part that she sees and one that she does not.
    const { id: draft } = await ok(gina.post("/api/drafts", { title: "Phase two" }));
    await ok(ada.at(`draft:${draft}`).patch("/api/elements/vault", { description: "Open" }));
    await ok(ada.patch("/api/elements/api", { description: "Changed on main" }));
    await ok(ada.patch("/api/elements/keys", { description: "Changed on main" }));

    const [all, part] = [await ok(ada.get("/api/notices")), await gina.get("/api/notices")];
    saysNothing(part.text);
    const mine = part.json();
    const about = (n: any[], kind: string) => n.filter((x) => x.kind === kind);
    const answers = about(mine.notices, "comment").map((n) => n.text);
    expect(answers.filter((t) => t.includes(HIDDEN_TARGET))).toHaveLength(1);
    expect(answers.filter((t) => t.includes("The api"))).toHaveLength(1);
    expect([...about(mine.notices, "draft-behind"), ...about(mine.notices, "draft-changed")].map((n) => n.text)).toEqual([
      `Your draft "Phase two" is 1 change behind the main model.`,
      `ada changed your draft "Phase two".`,
    ]);
    const decided = (n: any[]) => n.filter((x) => x.subject.startsWith("decision:")).length;
    expect([decided(all.notices), decided(mine.notices)]).toEqual([5, 3]);
    // The home page has the same ones.
    const home = (await ok(gina.get("/api/home/notices"))).projects[0];
    expect([home.total, home.notices.map((n: any) => n.subject)]).toEqual([mine.total, mine.notices.map((n: any) => n.subject)]);
    saysNothing(JSON.stringify(home));
  });
});

// ------------------------------------------------------------------ stored files

describe("stored files", () => {
  const INVENTED = "f".repeat(64);
  const store = async (who: Client, bytes: Uint8Array, name: string): Promise<string> => (await ok(who.upload(bytes, name))).hash;
  const attach = (who: Client, url: string, hash: string, name: string): Promise<any> => ok(who.post(`${url}/attachments`, { add: [{ hash, name }] }));
  const hashes = async (who: Client): Promise<string[]> => (await ok(who.get("/api/attachments"))).files.map((f: any) => f.hash).sort();

  /** A picture on the api, a PDF on the vault. */
  async function stored(): Promise<Place & { open: string; closed: string }> {
    const p = await place();
    const open = await store(p.ada, PNG, "plan.png");
    const closed = await store(p.ada, PDF, "vault.pdf");
    await attach(p.ada, "/api/elements/api", open, "plan.png");
    await attach(p.ada, "/api/elements/vault", closed, "vault.pdf");
    return { ...p, open, closed };
  }

  it("a file that only something hidden refers to is not there, before the ETag is looked at", async () => {
    const { dir, ada, gina, open, closed } = await stored();
    expect(await hashes(ada)).toEqual([open, closed].sort());
    const usage = await ok(gina.get("/api/attachments"));
    expect(usage).toMatchObject({ files: [{ hash: open }], totalBytes: PNG.length, partial: true, unused: [], missing: [] });
    expect((await gina.get(`/api/attachments/${open}`)).status).toBe(200);
    expect((await ada.get(`/api/attachments/${closed}`)).status).toBe(200);
    for (const who of [gina, gina.header("If-None-Match", `"${closed}"`), gina.header("If-None-Match", "*")]) {
      const [a, b] = [await who.get(`/api/attachments/${closed}`), await who.get(`/api/attachments/${INVENTED}`)];
      expect(said(a)).toEqual(said(b));
      expect(a.status).toBe(404);
      expect([...a.headers]).toEqual([...b.headers]);
    }
    const was = files(dir);
    expect(said(await gina.delete(`/api/attachments/${closed}`))).toEqual(said(await gina.delete(`/api/attachments/${INVENTED}`)));
    expect(files(dir)).toEqual(was);
  });

  it.each([
    ["an element", "/api/elements/api/attachments", (hash: string) => ({ add: [{ hash, name: "a.pdf" }] })],
    ["a line", "/api/relationships/page--orders/attachments", (hash: string) => ({ add: [{ hash, name: "a.pdf" }] })],
    ["a diagram", "/api/diagrams/containers-shop/attachments", (hash: string) => ({ add: [{ hash, name: "a.pdf" }] })],
    ["a comment", "/api/comments", (hash: string) => ({ kind: "comment", target: el("api"), text: "See", attachments: { add: [{ hash, name: "a.pdf" }] } })],
  ])("a file they may not know of is not attached to %s by its hash", async (_what, url, body) => {
    const { dir, gina, closed } = await stored();
    const was = files(dir);
    const [a, b] = [await gina.post(url, body(closed)), await gina.post(url, body(INVENTED))];
    expect(said(a)).toEqual(said(b));
    expect(a.status).toBe(422);
    expect(files(dir)).toEqual(was);
  });

  it("an upload does not say that the file was there, and what somebody uploads is theirs to look at and to attach", async () => {
    const { ada, gina, open, closed } = await stored();
    expect(await ok(ada.upload(PDF, "again.pdf"))).toMatchObject({ hash: closed, existed: true });
    const other = await ok(gina.upload(JPEG, "new.jpg"));
    expect(other).toMatchObject({ existed: false, projectBytes: PNG.length + JPEG.length });
    const same = await ok(gina.upload(PDF, "mine.pdf"));
    expect(same).toMatchObject({ hash: closed, existed: false });
    expect((await gina.get(`/api/attachments/${closed}`)).status).toBe(200);
    await attach(gina, "/api/elements/api", closed, "mine.pdf");
    expect(await hashes(gina)).toEqual([open, closed, other.hash].sort());
  });

  it("a file is there when a comment, a reference note or a draft of theirs refers to it", async () => {
    const { ada, gina, closed } = await stored();
    const seen = async () => (await gina.get(`/api/attachments/${closed}`)).status;
    expect(await seen()).toBe(404);
    const { id } = await ok(ada.post("/api/comments", { kind: "comment", target: el("vault"), text: "See", attachments: { add: [{ hash: closed, name: "a.pdf" }] } }));
    expect(await seen()).toBe(200);
    await ok(ada.delete(`/api/comments/${id}`));
    expect(await seen()).toBe(404);
    const { id: draft } = await ok(ada.post("/api/drafts", { title: "Next" }));
    expect(await seen()).toBe(404);
    await attach(ada.at(`draft:${draft}`), "/api/elements/orders", closed, "a.pdf");
    expect(await seen()).toBe(200);
  });

  it("they remove no file that something hidden uses, and are not told of one that nothing uses and they never saw", async () => {
    const { dir, ada, gina, open, closed } = await stored();
    const loose = await store(ada, JPEG, "loose.jpg");
    ageStoredFiles(dir);
    expect((await ok(ada.get("/api/attachments"))).unused).toEqual([loose]);
    expect((await ok(gina.get("/api/attachments"))).unused).toEqual([]);
    expect(await ok(gina.post("/api/attachments/remove-unused"))).toEqual({ removed: [] });
    // One they know of, which something hidden uses too: kept, and the refusal names nothing.
    await ok(ada.post("/api/elements/api/attachments", { remove: [open] }));
    await attach(ada, "/api/elements/vault", open, "plan.png");
    await ok(ada.post("/api/comments", { kind: "comment", target: el("api"), text: "See", attachments: { add: [{ hash: open, name: "a.png" }] } }));
    const r = await gina.delete(`/api/attachments/${open}`);
    expect(r.status).toBe(422);
    saysNothing(r.text);
    expect(await hashes(ada)).toEqual([open, closed, loose].sort());
  });

  it("a file that is gone from the store is told of where they see what has it, and nowhere when something hidden has it too", async () => {
    const { dir, ada, gina } = await place();
    const lose = async (name: string, ...places: ((hash: string) => Promise<any>)[]): Promise<string> => {
      const hash = await store(ada, new TextEncoder().encode(`${name}\n`), `${name}.txt`);
      for (const put of places) await put(hash);
      fs.rmSync(path.join(dir, "architecture", "attachments", `${hash}.txt`));
      return hash;
    };
    const add = (hash: string) => ({ add: [{ hash, name: "words.txt" }] });
    const toApi = (hash: string) => attach(ada, "/api/elements/api", hash, "words.txt");
    const toFlow = (hash: string) => attach(ada, "/api/diagrams/flow-unlock", hash, "words.txt");
    const toDecision = (hash: string) => ok(ada.put("/api/decisions/0002", { attachments: add(hash) }));
    const toThread = (hash: string) => ok(ada.post("/api/comments", { kind: "comment", target: dia("flow-unlock"), text: "See", attachments: add(hash) }));
    const open = await lose("one", toApi);
    const closed = [await lose("two", toFlow), await lose("three", toDecision), await lose("four", toThread), await lose("five", toApi, toFlow), await lose("six", toApi, toDecision)];
    // A sticky note on a hidden box of a diagram they see, and a comment on a line that is gone by now, whose ID names its ends.
    closed.push(await lose("seven", (hash) => ok(ada.post("/api/diagrams/containers-shop/stickies", { text: `See ![it](attachment:${hash})`, x: 1, y: 1, on: "vault" }))));
    const line = (await ok(ada.post("/api/relationships", { sourceId: "web", destinationId: "vault", description: "Asks" }))).id as string;
    closed.push(await lose("eight", (hash) => ok(ada.post("/api/comments", { kind: "comment", target: rel(line), text: "See", attachments: add(hash) }))));
    await ok(ada.delete(`/api/relationships/${line}`));
    const told = async (who: Client, url: string): Promise<string[]> => {
      const { text } = await who.get(url);
      if (who === gina) saysNothing(text, url);
      return [open, ...closed].filter((hash) => text.includes(hash));
    };
    expect(await told(ada, "/api/findings")).toEqual([open, ...closed]);
    expect(await told(gina, "/api/findings")).toEqual([open]);
    // A line that main hides stays hidden in a draft that puts it between two parts they see.
    const { id: draft } = await ok(ada.post("/api/drafts", { title: "Next" }));
    const there = ada.at(`draft:${draft}`);
    await ok(there.patch("/api/relationships/orders--vault", { destinationId: "bank" }));
    const moved = await lose("nine", (hash) => attach(there, "/api/relationships/orders--vault", hash, "words.txt"));
    const [all, part] = [await there.get("/api/findings"), await gina.at(`draft:${standIn(path.join(dir, "architecture"), draft)}`).get("/api/findings")];
    expect([all.text.includes(moved), part.status, part.text.includes(moved)]).toEqual([true, 200, false]);
    // The number of the home page is that of the findings, and a review of theirs has no more either.
    const number = async (who: Client): Promise<number> => (await ok(who.get("/api/findings"))).findings.filter((f: any) => !f.acknowledged && inTheNumber(f)).length;
    for (const who of [ada, gina]) expect((await ok(who.get("/api/home"))).projects[0].problems.warnings).toBe(await number(who));
    const { review } = await ok(gina.post("/api/reviews", { scope: { type: "project" }, list: true }));
    expect(await told(gina, `/api/reviews/${review.id}`)).toEqual([]);
    for (const url of ["/api/reviews/choices", "/api/checklist"])
      expect(
        (await told(gina, url)).filter((hash) => hash !== open),
        url,
      ).toEqual([]);
  });

  it.each(["with DELETE", "with the unused ones"])("a file they upload and take away again %s reads the same whether something hidden has it or not", async (how) => {
    const { dir, ada, gina, open, closed } = await stored();
    const takeAway = async (bytes: Uint8Array, name: string) => {
      const { hash, name: _name, ...answer } = await ok(gina.upload(bytes, name));
      ageStoredFiles(dir);
      const listed = await ok(gina.get("/api/attachments"));
      const r = how === "with DELETE" ? await gina.delete(`/api/attachments/${hash}`) : await gina.post("/api/attachments/remove-unused");
      const after = await ok(gina.get("/api/attachments"));
      const text = JSON.stringify([answer, listed.unused, r.status, r.json(), (await gina.get(`/api/attachments/${hash}`)).status, after.files.length, after.unused]);
      return text
        .replaceAll(hash, "hash")
        .replace(/"(size|projectBytes)":\d+/g, "")
        .replace(/"type":"\w+"/, "");
    };
    const [held, own] = [await takeAway(PDF, "a.pdf"), await takeAway(JPEG, "a.jpg")];
    expect(held).toBe(own);
    expect(held).toContain("404");
    // The store still has the one that the vault holds, and only that one.
    expect(await hashes(ada)).toEqual([open, closed].sort());
    expect((await ada.get(`/api/attachments/${closed}`)).status).toBe(200);
  });
});

// ------------------------------------------------------------------ the home page and the shared catalog

interface HubPlace {
  dir: string;
  /** gina is a guest in the shop, and in the catalog when `catalog` says so; elsewhere she sees everything. */
  ada: Client;
  gina: Client;
  on: (who: Client, id: string) => Client;
}

/** A hub with the shop, another project and a catalog with a mail service and a vault service, which the shop and the other project have copies of. */
async function hub(guestIn: readonly string[], before?: (dir: string) => void): Promise<HubPlace> {
  const dir = tmpDir();
  initHub(dir, { name: "Hub" });
  fs.cpSync(shop().root, path.join(dir, "shop"), { recursive: true });
  initProject(path.join(dir, "other"), { name: "Other" });
  const file = path.join(dir, "hub.json");
  const listed = JSON.parse(fs.readFileSync(file, "utf-8")) as { projects: unknown[] };
  listed.projects = ["shop", "other"].map((id) => ({ id, path: id }));
  fs.writeFileSync(file, JSON.stringify(listed));
  new Project(path.join(dir, "catalog")).edit((ws, sc) => {
    sc.tagGroups.push({ name: "Access", values: [{ name: "Secret", color: "#aabbcc" }] });
    createElement(ws, { kind: "softwareSystem", id: "mail", name: "Mail" });
    createElement(ws, { kind: "softwareSystem", id: "vault-service", name: "Vault service" });
    createElement(ws, { kind: "container", id: "vault-db", name: "Vault store", parentId: "vault-service" });
    updateElement(ws, sc, "vault-service", { tags: { Access: "Secret" } });
    updateElement(ws, sc, "vault-db", { data: [{ name: "secrets", kind: "table" }] });
  });
  for (const id of ["shop", "catalog"]) saveRoles(path.join(dir, id), ROLES, null);
  before?.(dir);
  writeTestUsers(dir, [
    { name: "ada", role: "architect" },
    { name: "gina", role: "architect" },
  ]);
  for (const id of guestIn) setRole(usersPath(dir), "gina", "guest", id, projectScopes(servedProjects(dir)));
  const c = new Client("", {}, createHubApp(dir).app);
  return { dir, ada: await c.as("ada"), gina: await c.as("gina"), on: (who, id) => who.header("X-DP-Project", id) };
}
const card = (home: any, id: string): any => home.projects.find((p: any) => p.id === id);

describe("the home page", () => {
  it("the card of a project is of what the person sees there, and nobody gets the card of another person", async () => {
    const { ada, gina, on } = await hub(["shop"]);
    const { id: draft } = await ok(on(ada, "shop").post("/api/drafts", { title: "Phase two" }));
    await ok(on(ada, "shop").header("X-DP-Model", `draft:${draft}`).patch("/api/elements/vault", { description: "Open" }));
    // Twice around: neither is kept for the other.
    const homes = [await ada.get("/api/home"), await gina.get("/api/home"), await ada.get("/api/home"), await gina.get("/api/home")];
    for (const r of homes) expect(r.status, r.text).toBe(200);
    expect([homes[2]!.text, homes[3]!.text]).toEqual([homes[0]!.text, homes[1]!.text]);
    saysNothing(homes[1]!.text);
    const [all, part] = [homes[0]!.json(), homes[1]!.json()];
    const state = await ok(on(gina, "shop").get("/api/state"));
    expect(card(part, "shop")).toMatchObject({
      partial: true,
      counts: { people: 1, systems: 2, containers: 2, components: 3, relationships: state.relationships.length, flows: state.flows.length, decisions: state.decisions.length },
      drafts: { open: 1, behind: 0 },
    });
    expect(card(all, "shop").counts).toMatchObject({ containers: 3, components: 4, decisions: 5 });
    expect(card(all, "shop")).not.toHaveProperty("partial");
    expect(card(part, "other")).toEqual(card(all, "other"));
    expect(part.decisions.map((d: any) => d.title)).toEqual(expect.arrayContaining(["Use an API", "Order first", "Keep it small"]));
    expect(part.decisions).toHaveLength(3);
    // The number of the card is the one of the Findings page.
    const number = async (who: Client) => (await ok(on(who, "shop").get("/api/findings"))).findings.filter((f: any) => !f.acknowledged && inTheNumber(f)).length as number;
    const [more, fewer] = [await number(ada), await number(gina)];
    expect([card(all, "shop").problems, card(part, "shop").problems]).toEqual([more, fewer].map((warnings) => ({ errors: 0, warnings })));
    expect(fewer).toBeLessThan(more);
  });

  it("the same from a server of one project", async () => {
    const { ada, gina } = await place();
    const [all, part] = [await ok(ada.get("/api/home")), await gina.get("/api/home")];
    saysNothing(part.text);
    expect(part.json().projects[0]).toMatchObject({ partial: true, counts: { containers: 2, decisions: 3 } });
    expect(all.projects[0]).toMatchObject({ counts: { containers: 3, decisions: 5 } });
    const usage = await gina.get("/api/catalog/usage");
    expect(usage.status).toBe(200);
    saysNothing(usage.text);
    expect(usage.json().partial).toBe(true);
    expect(await ok(ada.get("/api/catalog/usage"))).not.toHaveProperty("partial");
  });

  it("the last commit of a card has a fixed text when it touches a part hidden from them in any project, also on the card of another project", async () => {
    const { dir, ada, gina } = await hub(["shop"]);
    initRepo(dir);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "All of it, the vault too");
    const subject = async (who: Client, id: string) => card(await ok(who.get("/api/home")), id).lastCommit?.subject;
    expect(await subject(ada, "shop")).toBe("All of it, the vault too");
    expect(await subject(gina, "shop")).toBe(HIDDEN_COMMIT);
    expect(await subject(gina, "other")).toBe(HIDDEN_COMMIT);
    expect(await subject(ada, "other")).toBe("All of it, the vault too");
  });

  it("a project that cannot be loaded is not explained to a person with a rule there", async () => {
    const { dir, ada, gina } = await hub(["shop"]);
    fs.writeFileSync(path.join(dir, "shop", "architecture", "workspace.json"), '{"model": "the vault');
    const [all, part] = [await ok(ada.get("/api/home")), await gina.get("/api/home")];
    saysNothing(part.text);
    expect(card(part.json(), "shop").error).toBe(CANNOT_FILTER);
    expect(card(all, "shop").error).not.toBe(CANNOT_FILTER);
  });

  it("a draft with a hidden part has no title in what needs a look", async () => {
    const { ada, gina, on } = await hub(["shop"]);
    const shopOf = (who: Client) => on(who, "shop");
    const { id } = await ok(shopOf(ada).post("/api/drafts", { title: "Phase two" }));
    await ok(shopOf(ada).header("X-DP-Model", `draft:${id}`).patch("/api/elements/vault", { description: "Open" }));
    await ok(shopOf(ada).patch("/api/elements/api", { description: "Changed" }));
    expect((await ada.get("/api/home")).text).toContain('Draft \\"Phase two\\" is 1 change behind main');
    const r = await gina.get("/api/home");
    saysNothing(r.text);
    expect(r.text).not.toContain("Phase two");
    expect(
      r
        .json()
        .attention.filter((a: any) => a.kind === "draft-behind")
        .map((a: any) => a.text),
    ).toEqual([`Draft "${HIDDEN_DRAFT}" is 1 change behind main`]);
  });
});

describe("the shared catalog", () => {
  const linkAll = async ({ ada, on }: HubPlace) => {
    for (const id of ["shop", "other"]) for (const catalogId of ["mail", "vault-db"]) await ok(on(ada, id).post("/api/elements/from-catalog", { catalogId }));
  };

  it("someone who sees a part of it gets that part: the entries, who uses them, and what changed in them", async () => {
    const p = await hub(["catalog"]);
    const { ada, gina, on } = p;
    await linkAll(p);
    expect((await ok(ada.get("/api/catalog"))).map((e: any) => e.id)).toEqual(["mail", "vault-service", "vault-db"]);
    const list = await gina.get("/api/catalog");
    expect(list.json().map((e: any) => e.id)).toEqual(["mail"]);
    // The copies of the vault service are ordinary parts of projects that gina sees whole; what is not told is the entry, and that a copy lacks one.
    const usage = await ok(gina.get("/api/catalog/usage"));
    expect(usage.elements.map((e: any) => [e.catalogId, e.usedBy.length])).toEqual([["mail", 2]]);
    expect([usage.missing, usage.drift]).toEqual([[], []]);
    await ok(on(ada, "catalog").patch("/api/elements/vault-service", { description: "Changed" }));
    await ok(on(ada, "catalog").patch("/api/elements/mail", { description: "Changed" }));
    const updates = async (who: Client) => (await ok(who.get("/api/home"))).catalogUpdates.map((u: any) => u.catalogId).sort();
    expect(await updates(ada)).toEqual(["mail", "vault-service"]);
    expect(await updates(gina)).toEqual(["mail"]);
  });

  it("a hidden entry cannot be added, linked or taken again: the words are those for one that is not there", async () => {
    const p = await hub(["catalog"]);
    const { dir, ada, gina, on } = p;
    const other = on(gina, "other");
    const at = path.join(dir, "other");
    for (const id of ["vault-service", "vault-db"]) await sameAsInvented(at, id, (catalogId) => other.post("/api/elements/from-catalog", { catalogId }));
    const { id: mine } = await ok(other.post("/api/elements", { kind: "softwareSystem", name: "Mine" }));
    await sameAsInvented(at, "vault-service", (catalogId) => other.post(`/api/elements/${mine}/catalog`, { catalogId }));
    await ok(other.post("/api/elements/from-catalog", { catalogId: "mail" }));
    const { id: copy } = await ok(on(ada, "other").post("/api/elements/from-catalog", { catalogId: "vault-service" }));
    const again = await other.post(`/api/elements/${copy}/catalog/sync`);
    expect(again.status).toBe(422);
    expect(again.json().detail).toBe('The shared catalog has no element "vault-service".');
  });

  it("the uses, the drift and the changes are without the copies in a part of a project that they do not see", async () => {
    const p = await hub(["shop"]);
    const { ada, gina, on } = p;
    await linkAll(p);
    // The shop's copy of the vault service gets the tag that hides it from gina there.
    await ok(on(ada, "shop").patch("/api/elements/vault-service", { tags: { Access: "Secret" } }));
    const uses = async (who: Client, id: string) => (await ok(who.get("/api/catalog/usage"))).elements.find((e: any) => e.catalogId === id).usedBy.map((u: any) => u.project);
    expect(await uses(ada, "vault-db")).toEqual(["shop", "other"]);
    expect(await uses(gina, "vault-db")).toEqual(["other"]);
    expect(await uses(gina, "mail")).toEqual(["shop", "other"]);
    await ok(on(ada, "catalog").patch("/api/elements/vault-service", { description: "Changed" }));
    const updated = async (who: Client) => (await ok(who.get("/api/home"))).catalogUpdates.flatMap((u: any) => u.projects.map((x: any) => x.project)).sort();
    expect(await updated(ada)).toEqual(["other", "shop"]);
    expect(await updated(gina)).toEqual(["other"]);
  });

  it("says that it is of the visible parts, and so do its totals on the home page, whether or not anything is left out", async () => {
    const said = async (who: Client) => [(await ok(who.get("/api/catalog/usage"))).partial, (await ok(who.get("/api/home"))).shared.partial];
    for (const at of ["shop", "catalog"]) {
      const p = await hub([at]);
      const { dir, ada, gina, on } = p;
      expect([await said(ada), await said(gina)], at).toEqual([
        [undefined, undefined],
        [true, true],
      ]);
      await linkAll(p);
      await ok(on(ada, "shop").patch("/api/elements/vault-service", { tags: { Access: "Secret" } }));
      expect([await said(ada), await said(gina)], at).toEqual([
        [undefined, undefined],
        [true, true],
      ]);
      // A project that they may not open says nothing of them.
      setRole(usersPath(dir), "gina", "none", at, projectScopes(servedProjects(dir)));
      expect(await said(await new Client("", {}, createHubApp(dir).app).as("gina")), at).toEqual([undefined, undefined]);
    }
  });

  it("nothing is said of data that only a hidden entry lists; of data that nobody lists it is", async () => {
    const p = await hub(["catalog"]);
    const { ada, gina, on } = p;
    await linkAll(p);
    const other = on(ada, "other");
    const { id: reader } = await ok(other.post("/api/elements", { kind: "softwareSystem", name: "Reader" }));
    for (const [to, asset] of [
      ["vault-store", "secrets"],
      ["mail", "letters"],
    ]) {
      const { id } = await ok(other.post("/api/relationships", { sourceId: reader, destinationId: to, description: "reads" }));
      await ok(other.patch(`/api/relationships/${id}`, { dataAccess: [{ asset, ops: "R" }] }));
    }
    const unknown = async (who: Client) => (await ok(who.get("/api/catalog/usage"))).unknown.map((x: any) => x.asset);
    expect([await unknown(ada), await unknown(gina)]).toEqual([["letters"], ["letters"]]);
    saysNothing(JSON.stringify((await ok(gina.get("/api/home"))).attention.filter((a: any) => a.kind !== "finding")));
  });

  it("while its roles cannot be read nobody can tell what is hidden from whom: a signed-in person gets no entry", async () => {
    const { dir, gina, on } = await hub(["catalog"]);
    fs.writeFileSync(path.join(dir, "catalog", ".dp", "roles-accepted.json"), "{");
    const r = await gina.get("/api/catalog");
    expect(r.status).toBe(403);
    const usage = await ok(gina.get("/api/catalog/usage"));
    expect(usage).toMatchObject({ elements: [], missing: [], unknown: [] });
    expect(usage).not.toHaveProperty("partial"); // whether this person has a rule there is what nobody can tell
    expect((await on(gina, "other").post("/api/elements/from-catalog", { catalogId: "vault-service" })).status).toBe(422);
  });

  it("someone with no access to the catalog itself gets its definitions, as before", async () => {
    const { dir } = await hub(["catalog"]);
    setRole(usersPath(dir), "gina", "none", "catalog", projectScopes(servedProjects(dir)));
    const gina = await new Client("", {}, createHubApp(dir).app).as("gina");
    expect((await ok(gina.get("/api/catalog"))).map((e: any) => e.id)).toEqual(["mail", "vault-service", "vault-db"]);
  });
});

// ------------------------------------------------------------------ everybody else

describe("a person whose role has no list", () => {
  it("gets byte for byte what a server without sign-in answers (but for the notices, which are of one person)", async () => {
    const now = () => Date.parse("2026-12-26T09:00:00.000Z");
    const { dir, ada } = await place(undefined, { now });
    await ok(ada.post("/api/comments", { kind: "question", target: el("vault"), text: "Open?" }));
    await ok(ada.post("/api/checklist", { text: "Turn the lock", kind: "task", section: "General", target: el("vault") }));
    const { review } = await ok(ada.post("/api/reviews", { scope: { type: "project" }, list: true, decisions: ["0002"] }));
    const hash = (await ok(ada.upload(PNG, "a.png"))).hash as string;
    await ok(ada.post("/api/elements/vault/attachments", { add: [{ hash, name: "a.png" }] }));
    const urls = ["comments", "checklist", `reviews/${review.id}`, "reviews/choices", "reviews/choices?scope=vault", "attachments", `attachments/${hash}`, "home", "catalog", "catalog/usage"];
    const fred = await client(dir, { users: USERS, now }).as("fred"); // both servers read what is stored
    const his = new Map<string, Res>();
    for (const url of urls) his.set(url, await fred.get(`/api/${url}`));
    // The same folder, since the key of the notices is made of its path.
    fs.rmSync(usersPath(dir));
    const plain = client(dir, { now });
    for (const url of urls) {
      const [a, b] = [his.get(url)!, await plain.get(`/api/${url}`)];
      expect(said(a), url).toEqual(said(b));
      expect(a.status, url).toBe(200);
      expect(a.text, url).not.toContain('"partial"');
    }
    expect(createHash("sha256").update(PNG).digest("hex")).toBe(hash);
  });
});
