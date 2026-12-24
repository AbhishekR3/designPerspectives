/** Sticky notes (Wave 2a, REC-02): the routes, rules and caps, undo, drafts, merge, freeing, diff output, permissions, GET /api/notes, the static export and the stored form. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { diffMarkdown } from "../../src/core/cliReports.js";
import { syncViews } from "../../src/core/diagrams.js";
import { syncFlows } from "../../src/core/flows.js";
import { parseSidecar } from "../../src/core/designPerspectivesFile.js";
import { flatten, unflatten } from "../../src/core/modelUnits.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { addSticky } from "../../src/core/stickies.js";
import { anchorOn, readStickies, STICKIES_KEY, STICKIES_PER_DIAGRAM, STICKY_TEXT_MAX } from "../../src/core/stickyData.js";
import { errors } from "../../src/core/validate.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import { readAnswers } from "../../src/export/exportReport.js";
import { client, Client, demoDir, demoWs, ok, type TestUser } from "./helpers.js";
import { filesWith, runExport, smallProject } from "./exportFixture.js";

const CONT = "containers-internet-banking-system";
const REL = "personal-banking-customer--web-application";
const DERIVED = "derived:single-page-application->api-application";
const wsFile = (dir: string) => path.join(dir, "architecture", "workspace.json");
const stickiesOn = async (c: Client, key = CONT): Promise<any[]> => (await ok(c.get(`/api/diagrams/${key}`))).stickies ?? [];
const add = (c: Client, key: string, body: object) => c.post(`/api/diagrams/${key}/stickies`, body);
const addOk = async (c: Client, key: string, body: object): Promise<string> => (await ok(add(c, key, body))).id;
const snap = (dir: string): Snapshot => ({ workspace: readWorkspace(wsFile(dir)), sidecar: parseSidecar(fs.readFileSync(path.join(dir, "architecture", "designperspectives.json"), "utf-8")) });
const note = (text = "a note", x = 10, y = 20, extra: object = {}) => ({ text, x, y, ...extra });

describe("adding a sticky note", () => {
  it("makes a stored view on a computed diagram, and the note comes back in the diagram", async () => {
    const dir = demoDir();
    const c = client(dir);
    // a diagram that has no stored view yet
    const before = demoWs(dir);
    const key = "context-atm";
    expect(before.views.systemContextViews.some((v) => v.key === key) || before.views.containerViews.some((v) => v.key === key)).toBe(false);
    const id = await addOk(c, key, note("  free note  ", 12.4, 30.6));
    expect(id).toMatch(/^st-[0-9a-f]{10}$/);
    expect(await stickiesOn(c, key)).toEqual([{ id, text: "free note", x: 12, y: 31 }]);
    const view = demoWs(dir).views.systemContextViews.find((v) => v.key === key)!;
    expect(view).toBeTruthy();
    expect(readStickies(view)).toHaveLength(1);
  });

  it("can be stuck to a box, to an explicit line, or left free", async () => {
    const c = client(demoDir());
    const a = await addOk(c, CONT, note("box", 5, 6, { on: "database" }));
    const b = await addOk(c, CONT, note("line", 7, 8, { on: REL }));
    const f = await addOk(c, CONT, note("free", 9, 10));
    expect(await stickiesOn(c)).toEqual([
      { id: a, text: "box", x: 5, y: 6, on: "database" },
      { id: b, text: "line", x: 7, y: 8, on: REL },
      { id: f, text: "free", x: 9, y: 10 },
    ]);
  });

  it("is refused for a derived line, a connector or code diagram, an element not on the diagram, a missing id and bad text or numbers", async () => {
    const c = client(demoDir());
    const refused: [string, object, RegExp?][] = [
      [CONT, note("x", 1, 1, { on: DERIVED }), /not drawn on this diagram as a line of its own|No element or relationship/],
      [CONT, note("x", 1, 1, { on: "atm" }), /not shown on this diagram/],
      [CONT, note("x", 1, 1, { on: "no-such-thing" }), /No element or relationship/],
      [CONT, note("x", 1, 1, { on: 5 })],
      [CONT, note("", 1, 1), /needs text/],
      [CONT, note("   \n ", 1, 1), /needs text/],
      [CONT, { x: 1, y: 1 }, /needs text/],
      [CONT, note("x".repeat(STICKY_TEXT_MAX + 1), 1, 1), /at most 6000/],
      [CONT, { text: "x", x: "1", y: 1 }, /must be a number/],
      [CONT, { text: "x", x: 1 }, /must be a number/],
      [CONT, { text: "x", x: null, y: 1 }, /must be a number/],
      [CONT, { text: "x", x: 1e7, y: 1 }, /within/],
      [CONT, { text: "x", x: 1, y: -1e7 }, /within/],
      ["connector-mainframe-banking-system--statement-store", note()],
      ["code-sign-in-controller", note()],
    ];
    for (const [key, body, msg] of refused) {
      const r = await add(c, key, body);
      expect(r.status, `${key} ${JSON.stringify(body).slice(0, 80)}`).toBe(422);
      if (msg) expect(r.json().detail).toMatch(msg);
    }
    expect((await add(c, "no-such-diagram", note())).status).toBeGreaterThanOrEqual(400);
    expect(await stickiesOn(c)).toEqual([]);
    // the longest allowed text is accepted
    await ok(add(c, CONT, note("y".repeat(STICKY_TEXT_MAX))));
  });

  it("refuses an id in the body, and unknown fields, on add and change", async () => {
    const c = client(demoDir());
    const r = await add(c, CONT, { ...note(), id: "st-mine" });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain('"id"');
    expect((await add(c, CONT, { ...note(), colour: "red" })).status).toBe(422);
    const id = await addOk(c, CONT, note());
    expect((await c.patch(`/api/diagrams/${CONT}/stickies/${id}`, { id: "st-other" })).status).toBe(422);
    expect((await stickiesOn(c))[0].id).toBe(id);
  });

  it("holds at most 100 notes on a diagram; the 101st is refused and other diagrams are not affected", async () => {
    expect(STICKIES_PER_DIAGRAM).toBe(100);
    const c = client(demoDir());
    for (let i = 0; i < 100; i++) await addOk(c, "landscape", note(`n${i}`, i, i));
    const r = await add(c, "landscape", note("one too many"));
    expect(r.status).toBe(422);
    expect(r.json().detail).toMatch(/at most 100/);
    expect(await stickiesOn(c, "landscape")).toHaveLength(100);
    await ok(add(c, CONT, note()));
  });

  it("also works on a flow, where it may be stuck to a step's end but not to a line", async () => {
    const c = client(demoDir());
    const flow = await ok(c.get("/api/diagrams/flow-sign-in"));
    const edge = flow.edges[0];
    const id = await addOk(c, "flow-sign-in", note("on a flow", 1, 2, { on: edge.source }));
    expect((await stickiesOn(c, "flow-sign-in")).map((s: any) => s.id)).toEqual([id]);
    expect((await add(c, "flow-sign-in", note("x", 1, 1, { on: "atm" }))).status).toBe(422);
    const onLine = await add(c, "flow-sign-in", note("on a step", 1, 1, { on: edge.id }));
    expect(onLine.status).toBe(422);
    expect(onLine.json().detail).toBe("On a flow a sticky note can be stuck to a box, not to a line.");
    const moved = await c.patch(`/api/diagrams/flow-sign-in/stickies/${id}`, {
      on: edge.id,
      x: 0,
      y: 0,
    });
    expect(moved.status).toBe(422);
    expect(await stickiesOn(c, "flow-sign-in")).toEqual([{ id, text: "on a flow", x: 1, y: 2, on: edge.source }]);
  });

  it("a note stuck to a line on a flow by hand is freed by the next edit, at the offset where it was drawn", async () => {
    const dir = demoDir();
    const c = client(dir);
    const flow = await ok(c.get("/api/diagrams/flow-sign-in"));
    const ws = demoWs(dir);
    const view = ws.views.dynamicViews.find((v) => v.key === "flow-sign-in")!;
    view.properties = {
      ...view.properties,
      [STICKIES_KEY]: JSON.stringify([
        {
          id: "st-0000000001",
          text: "by hand",
          x: 40,
          y: 50,
          on: flow.edges[0].id,
        },
      ]),
    };
    syncFlows(ws);
    expect(readStickies(view)).toEqual([{ id: "st-0000000001", text: "by hand", x: 40, y: 50 }]);
  });
});

describe("changing and deleting", () => {
  it("changes text, place and what it is stuck to; null or empty on makes it a note of the diagram", async () => {
    const c = client(demoDir());
    const id = await addOk(c, CONT, note("first", 1, 2));
    const url = `/api/diagrams/${CONT}/stickies/${id}`;
    expect(await ok(c.patch(url, { text: " second " }))).toEqual({ id, text: "second", x: 1, y: 2 });
    expect(await ok(c.patch(url, { x: 3.5, y: 4, on: "database" }))).toEqual({ id, text: "second", x: 4, y: 4, on: "database" });
    expect(await ok(c.patch(url, { on: REL }))).toMatchObject({ on: REL });
    expect((await ok(c.patch(url, { on: null }))).on).toBeUndefined();
    expect(await ok(c.patch(url, { on: "database" }))).toMatchObject({ on: "database" });
    expect((await ok(c.patch(url, { on: "" }))).on).toBeUndefined();
    for (const bad of [{ text: "" }, { x: "a" }, { on: "atm" }, { on: DERIVED }]) expect((await c.patch(url, bad)).status, JSON.stringify(bad)).toBe(422);
    expect((await ok(c.get(`/api/diagrams/${CONT}`))).stickies).toEqual([{ id, text: "second", x: 4, y: 4 }]);
    expect((await c.patch(`/api/diagrams/${CONT}/stickies/st-nope`, { text: "x" })).status).toBe(422);
    await ok(c.delete(url));
    expect(await stickiesOn(c)).toEqual([]);
    expect((await c.delete(url)).status).toBe(422);
  });

  it("deleting the last note takes the property off the view", async () => {
    const dir = demoDir();
    const c = client(dir);
    const id = await addOk(c, "context-atm", note());
    expect(fs.readFileSync(wsFile(dir), "utf-8")).toContain(STICKIES_KEY);
    await ok(c.delete(`/api/diagrams/context-atm/stickies/${id}`));
    expect(fs.readFileSync(wsFile(dir), "utf-8")).not.toContain(STICKIES_KEY);
  });

  it("each add, change and delete is one undo step, and redo brings it back", async () => {
    const dir = demoDir();
    const c = client(dir);
    const original = fs.readFileSync(wsFile(dir), "utf-8");
    const id = await addOk(c, CONT, note("one", 1, 1));
    const afterAdd = fs.readFileSync(wsFile(dir), "utf-8");
    await ok(c.patch(`/api/diagrams/${CONT}/stickies/${id}`, { text: "two" }));
    const afterChange = fs.readFileSync(wsFile(dir), "utf-8");
    await ok(c.delete(`/api/diagrams/${CONT}/stickies/${id}`));
    const afterDelete = fs.readFileSync(wsFile(dir), "utf-8");

    await ok(c.post("/api/undo")); // the delete
    expect(fs.readFileSync(wsFile(dir), "utf-8")).toBe(afterChange);
    expect((await stickiesOn(c))[0].text).toBe("two");
    await ok(c.post("/api/undo")); // the change
    expect(fs.readFileSync(wsFile(dir), "utf-8")).toBe(afterAdd);
    expect((await stickiesOn(c))[0].text).toBe("one");
    await ok(c.post("/api/undo")); // the add
    expect(fs.readFileSync(wsFile(dir), "utf-8")).toBe(original);
    expect((await ok(c.get("/api/state"))).canUndo).toBe(false);
    for (const want of [afterAdd, afterChange, afterDelete]) {
      await ok(c.post("/api/redo"));
      expect(fs.readFileSync(wsFile(dir), "utf-8")).toBe(want);
    }
    expect((await ok(c.get("/api/state"))).canRedo).toBe(false);
  });

  it("a refused edit leaves no undo step and no change on disk", async () => {
    const dir = demoDir();
    const c = client(dir);
    const before = fs.readFileSync(wsFile(dir), "utf-8");
    expect((await add(c, CONT, note("", 1, 1))).status).toBe(422);
    expect(fs.readFileSync(wsFile(dir), "utf-8")).toBe(before);
    expect((await ok(c.get("/api/state"))).canUndo).toBe(false);
  });
});

describe("drafts", () => {
  it("a note added in a draft leaves main alone, shows in the change list, and apply brings it to main", async () => {
    const dir = demoDir();
    const c = client(dir);
    const before = fs.readFileSync(wsFile(dir), "utf-8");
    const { id } = await ok(c.post("/api/drafts", { title: "Notes" }));
    const d = c.at(`draft:${id}`);
    const sid = await addOk(d, CONT, note("remember the cache", 40, 50, { on: "database" }));
    expect(fs.readFileSync(wsFile(dir), "utf-8")).toBe(before);
    expect(await stickiesOn(c)).toEqual([]);
    expect((await stickiesOn(d)).map((s: any) => s.id)).toEqual([sid]);

    const changes = await ok(c.at(`draft:${id}`, "base").get("/api/changes"));
    expect(changes.stickies).toHaveLength(1);
    expect(changes.stickies[0]).toMatchObject({ id: sid, type: "sticky", change: "added", homeKey: CONT });
    expect(changes.stickies[0].name).toContain("remember the cache");
    expect(changes.summary.added).toBeGreaterThanOrEqual(1);
    const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(preview.conflicts).toEqual([]);
    expect(preview.changes.stickies.map((s: any) => s.id)).toEqual([sid]);

    await ok(c.post(`/api/drafts/${id}/apply`));
    expect(await stickiesOn(c)).toEqual([{ id: sid, text: "remember the cache", x: 40, y: 50, on: "database" }]);
    await ok(c.post("/api/undo"));
    expect(await stickiesOn(c)).toEqual([]);
  });

  it("a changed and a deleted note show as changed and removed in the change list", async () => {
    const c = client(demoDir());
    const keep = await addOk(c, CONT, note("keep", 1, 1));
    const gone = await addOk(c, CONT, note("gone", 2, 2));
    const { id } = await ok(c.post("/api/drafts", { title: "Edit notes" }));
    const d = c.at(`draft:${id}`);
    await ok(d.patch(`/api/diagrams/${CONT}/stickies/${keep}`, { text: "kept, reworded", x: 9 }));
    await ok(d.delete(`/api/diagrams/${CONT}/stickies/${gone}`));
    const changes = await ok(c.at(`draft:${id}`, "base").get("/api/changes"));
    const by = Object.fromEntries(changes.stickies.map((s: any) => [s.id, s]));
    expect(by[keep].change).toBe("changed");
    expect(by[keep].fields.map((f: any) => f.field).sort()).toEqual(["position", "text"]);
    expect(by[gone].change).toBe("removed");
    await ok(c.post(`/api/drafts/${id}/apply`));
    expect(await stickiesOn(c)).toEqual([{ id: keep, text: "kept, reworded", x: 9, y: 1 }]);
  });

  it("a three-way merge keeps the note added on main and the one added in the draft", async () => {
    const c = client(demoDir());
    const { id } = await ok(c.post("/api/drafts", { title: "Both" }));
    const mainId = await addOk(c, CONT, note("from main", 1, 1));
    const draftId = await addOk(c.at(`draft:${id}`), CONT, note("from the draft", 2, 2));
    const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(preview.conflicts).toEqual([]);
    await ok(c.post(`/api/drafts/${id}/apply`));
    expect((await stickiesOn(c)).map((s: any) => s.id).sort()).toEqual([mainId, draftId].sort());
  });

  it("a note added on main and another in the draft for a diagram with no stored view yet are both kept", async () => {
    const c = client(demoDir());
    const { id } = await ok(c.post("/api/drafts", { title: "Both, new view" }));
    const mainId = await addOk(c, "context-atm", note("from main", 1, 1));
    const draftId = await addOk(c.at(`draft:${id}`), "context-atm", note("from the draft", 2, 2));
    expect((await ok(c.get(`/api/drafts/${id}/apply-preview`))).conflicts).toEqual([]);
    await ok(c.post(`/api/drafts/${id}/apply`));
    expect((await stickiesOn(c, "context-atm")).map((s: any) => s.id).sort()).toEqual([mainId, draftId].sort());
  });

  it("text changed differently on both sides is a conflict, and applying is refused", async () => {
    const c = client(demoDir());
    const sid = await addOk(c, CONT, note("original", 1, 1));
    const { id } = await ok(c.post("/api/drafts", { title: "Clash" }));
    await ok(c.at(`draft:${id}`).patch(`/api/diagrams/${CONT}/stickies/${sid}`, { text: "draft wording" }));
    await ok(c.patch(`/api/diagrams/${CONT}/stickies/${sid}`, { text: "main wording" }));
    const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(preview.conflicts).toHaveLength(1);
    expect(preview.conflicts[0].reason).toMatch(/both/i);
    const r = await c.post(`/api/drafts/${id}/apply`);
    expect(r.status).toBe(409);
    expect((await stickiesOn(c))[0].text).toBe("main wording");
  });

  it("the same text on both sides is no conflict, and text changed on one side with the place changed on the other keeps both", async () => {
    const c = client(demoDir());
    const sid = await addOk(c, CONT, note("original", 1, 1));
    const { id } = await ok(c.post("/api/drafts", { title: "Fields" }));
    await ok(c.at(`draft:${id}`).patch(`/api/diagrams/${CONT}/stickies/${sid}`, { text: "draft wording" }));
    await ok(c.patch(`/api/diagrams/${CONT}/stickies/${sid}`, { x: 70, y: 80 }));
    expect((await ok(c.get(`/api/drafts/${id}/apply-preview`))).conflicts).toEqual([]);
    await ok(c.post(`/api/drafts/${id}/apply`));
    expect(await stickiesOn(c)).toEqual([{ id: sid, text: "draft wording", x: 70, y: 80 }]);
  });

  it("moved on both sides: the draft's place wins, with no conflict", async () => {
    const c = client(demoDir());
    const sid = await addOk(c, CONT, note("moving", 1, 1));
    const { id } = await ok(c.post("/api/drafts", { title: "Move" }));
    await ok(c.at(`draft:${id}`).patch(`/api/diagrams/${CONT}/stickies/${sid}`, { x: 100, y: 110 }));
    await ok(c.patch(`/api/diagrams/${CONT}/stickies/${sid}`, { x: 200, y: 210 }));
    expect((await ok(c.get(`/api/drafts/${id}/apply-preview`))).conflicts).toEqual([]);
    await ok(c.post(`/api/drafts/${id}/apply`));
    expect(await stickiesOn(c)).toEqual([{ id: sid, text: "moving", x: 100, y: 110 }]);
  });

  it("a note freed in the draft (its box deleted) and deleted on main is deleted, with no conflict", async () => {
    const c = client(demoDir());
    const sid = await addOk(c, CONT, note("on the db", 5, 5, { on: "database" }));
    const { id } = await ok(c.post("/api/drafts", { title: "Drop the db" }));
    await ok(c.at(`draft:${id}`).delete("/api/elements/database"));
    expect((await stickiesOn(c.at(`draft:${id}`))).find((s: any) => s.id === sid).on).toBeUndefined();
    await ok(c.delete(`/api/diagrams/${CONT}/stickies/${sid}`));
    expect((await ok(c.get(`/api/drafts/${id}/apply-preview`))).conflicts).toEqual([]);
    await ok(c.post(`/api/drafts/${id}/apply`));
    expect(await stickiesOn(c)).toEqual([]);
  });

  it("a note only moved on main and deleted in the draft is deleted, with no conflict", async () => {
    const c = client(demoDir());
    const sid = await addOk(c, CONT, note("short-lived", 1, 1, { on: "database" }));
    const { id } = await ok(c.post("/api/drafts", { title: "Delete note" }));
    await ok(c.at(`draft:${id}`).delete(`/api/diagrams/${CONT}/stickies/${sid}`));
    await ok(
      c.patch(`/api/diagrams/${CONT}/stickies/${sid}`, {
        x: 300,
        y: 310,
        on: null,
      }),
    );
    expect((await ok(c.get(`/api/drafts/${id}/apply-preview`))).conflicts).toEqual([]);
    await ok(c.post(`/api/drafts/${id}/apply`));
    expect(await stickiesOn(c)).toEqual([]);
  });

  it("a note whose text changed on one side and that was deleted on the other is still a conflict", async () => {
    const c = client(demoDir());
    const sid = await addOk(c, CONT, note("disputed", 1, 1));
    const { id } = await ok(c.post("/api/drafts", { title: "Reword" }));
    await ok(
      c.at(`draft:${id}`).patch(`/api/diagrams/${CONT}/stickies/${sid}`, {
        text: "reworded in the draft",
      }),
    );
    await ok(c.delete(`/api/diagrams/${CONT}/stickies/${sid}`));
    const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(preview.conflicts).toHaveLength(1);
    expect(preview.conflicts[0].reason).toMatch(/removed in main/i);
  });
});

describe("when the object it is stuck to leaves the diagram", () => {
  const place = async (c: Client, id: string, x: number, y: number) => ok(c.put(`/api/diagrams/${CONT}/positions`, { positions: { [id]: { x, y } } }));

  it("deleting the box frees its note at the box's place plus the offset; it is never deleted", async () => {
    const c = client(demoDir());
    await place(c, "database", 300, 400);
    const sid = await addOk(c, CONT, note("about the db", 10, 20, { on: "database" }));
    await ok(c.delete("/api/elements/database"));
    expect(await stickiesOn(c)).toEqual([{ id: sid, text: "about the db", x: 310, y: 420 }]);
  });

  it("deleting the box in a draft shows 'Stuck to: <box> → the diagram' in the change list and in dp diff", async () => {
    const dir = demoDir();
    const c = client(dir);
    await place(c, "database", 300, 400);
    const sid = await addOk(c, CONT, note("about the db", 10, 20, { on: "database" }));
    const { id } = await ok(c.post("/api/drafts", { title: "Drop the db" }));
    await ok(c.at(`draft:${id}`).delete("/api/elements/database"));
    const changes = await ok(c.at(`draft:${id}`, "base").get("/api/changes"));
    const s = changes.stickies.find((x: any) => x.id === sid);
    expect(s.change).toBe("changed");
    expect(s.fields.find((f: any) => f.field === "on")).toMatchObject({ label: "Stuck to", before: "Database", after: "the diagram" });
    expect(s.fields.find((f: any) => f.field === "position")).toMatchObject({ after: { x: 310, y: 420 } });
    expect(changes.stickies.every((x: any) => x.change !== "removed")).toBe(true);
    // apply: the note is still there, free
    await ok(c.post(`/api/drafts/${id}/apply`));
    expect(await stickiesOn(c)).toEqual([{ id: sid, text: "about the db", x: 310, y: 420 }]);
  });

  it("a view with no notes is not read for positions when the model is synced (the anchor map is built only when needed)", () => {
    let reads = 0;
    const view = {
      get elements() {
        reads++;
        return [{ id: "a", x: 20, y: 40 }];
      },
    };
    const at = anchorOn(view, () => null);
    expect(reads).toBe(0);
    expect(at("a")).toEqual({ x: 10, y: 20 });
    expect(at("b")).toBeNull();
    expect(reads).toBe(1);
  });

  it("deleting a line frees a note stuck to it at the middle of its two ends plus the offset", async () => {
    const c = client(demoDir());
    await place(c, "personal-banking-customer", 100, 100);
    await place(c, "web-application", 500, 300);
    const sid = await addOk(c, CONT, note("on the line", 4, 6, { on: REL }));
    await ok(c.delete(`/api/relationships/${REL}`));
    const [s] = await stickiesOn(c);
    expect(s.id).toBe(sid);
    expect(s.on).toBeUndefined();
    // midpoint of the two box centres (default box 225 x 120) plus the offset
    // 300 + 112.5 + 4 = 416.5, rounded half to even
    expect(s).toMatchObject({ x: 416, y: (100 + 300) / 2 + 60 + 6 });
  });

  it("moving the element so the diagram no longer shows it frees the note", async () => {
    const c = client(demoDir());
    await place(c, "mobile-app", 120, 130);
    const sid = await addOk(c, CONT, note("mobile", 3, 4, { on: "mobile-app" }));
    // move it into another system: it is no longer a container of this one
    await ok(c.post("/api/elements/mobile-app/move", { parentId: "analytics-platform" }));
    expect(await stickiesOn(c)).toEqual([{ id: sid, text: "mobile", x: 123, y: 134 }]);
  });

  it("a note on a box that stays drawn is left stuck to it", async () => {
    const c = client(demoDir());
    const sid = await addOk(c, CONT, note("stay", 3, 4, { on: "web-application" }));
    await ok(c.patch("/api/elements/web-application", { description: "changed" }));
    await ok(c.delete("/api/elements/database"));
    expect(await stickiesOn(c)).toEqual([{ id: sid, text: "stay", x: 3, y: 4, on: "web-application" }]);
  });

  it("deleting the element a diagram belongs to takes the diagram's own notes with it (documented in dropFromViews)", async () => {
    const c = client(demoDir());
    await addOk(c, "components-api-application", note("on the component diagram", 3, 4));
    expect((await ok(c.get("/api/notes"))).stickies).toHaveLength(1);
    await ok(c.delete("/api/elements/api-application"));
    expect((await ok(c.get("/api/notes"))).stickies).toEqual([]);
  });

  it("deleting a box frees its notes on every diagram, and notes on other diagrams that were not stuck to it stay", async () => {
    const c = client(demoDir());
    const landscape = await addOk(c, "landscape", note("keep me", 1, 1, { on: "atm" }));
    await ok(c.delete("/api/elements/atm"));
    expect(await stickiesOn(c, "landscape")).toEqual([{ id: landscape, text: "keep me", x: 1, y: 1 }]);
  });
});

describe("the stored form", () => {
  it("same edits twice give the same workspace.json bytes (with the fixed-id option)", () => {
    const run = () => {
      const ws = demoWs(demoDir());
      addSticky(ws, CONT, note("one", 1, 2, { on: "database" }), { id: "st-a1" });
      addSticky(ws, CONT, note("two", 3, 4), { id: "st-a2" });
      addSticky(ws, "flow-sign-in", note("flow", 5, 6), { id: "st-a3" });
      syncViews(ws);
      return dumpWorkspace(ws);
    };
    expect(run()).toBe(run());
    // dp.stickies is the last property of its view, and is one line of JSON
    expect(run()).toContain('"dp.stickies": "[{\\"id\\"');
  });

  it("through the routes, the files differ only in the random ids", async () => {
    const files: string[] = [];
    for (let i = 0; i < 2; i++) {
      const dir = demoDir();
      const c = client(dir);
      const a = await addOk(c, CONT, note("one", 1, 2, { on: "database" }));
      const b = await addOk(c, CONT, note("two", 3, 4));
      await ok(c.patch(`/api/diagrams/${CONT}/stickies/${b}`, { x: 9 }));
      files.push(fs.readFileSync(wsFile(dir), "utf-8").replaceAll(a, "st-A").replaceAll(b, "st-B"));
    }
    expect(files[0]).toBe(files[1]);
  });

  it("flatten then unflatten gives the same file, byte for byte", () => {
    const dir = demoDir();
    const ws = demoWs(dir);
    addSticky(ws, CONT, note("one", 1, 2, { on: "database" }), { id: "st-r1" });
    addSticky(ws, CONT, note('two "quoted" | pipe\nnew line', 3, 4), { id: "st-r2" });
    addSticky(ws, "flow-sign-in", note("flow", 5, 6), { id: "st-r3" });
    addSticky(ws, "landscape", note("land", 7, 8), { id: "st-r4" });
    syncViews(ws);
    const sc = snap(dir).sidecar;
    const units = flatten(ws, sc);
    expect([...units.keys()].filter((k) => k.startsWith("stk:")).sort()).toEqual([`stk:${CONT}:st-r1`, `stk:${CONT}:st-r2`, "stk:flow-sign-in:st-r3", "stk:landscape:st-r4"].sort());
    const again = unflatten(units);
    syncViews(again.ws);
    syncFlows(again.ws);
    expect(dumpWorkspace(again.ws)).toBe(dumpWorkspace(ws));
  });

  it("an unreadable dp.stickies is reported by the checks, refused for new notes, and never written over", async () => {
    const dir = demoDir();
    const c = client(dir);
    await addOk(c, CONT, note("fine", 1, 1));
    const raw = JSON.parse(fs.readFileSync(wsFile(dir), "utf-8"));
    const view = raw.views.containerViews.find((v: any) => v.key === CONT);
    view.properties[STICKIES_KEY] = "{not json";
    fs.writeFileSync(wsFile(dir), JSON.stringify(raw, null, 2));
    const problems = errors(readWorkspace(wsFile(dir)), snap(dir).sidecar);
    expect(problems.join("\n")).toMatch(new RegExp(`${CONT}.*cannot be read`));

    const c2 = client(dir);
    const r = await add(c2, CONT, note("new", 1, 1));
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("cannot be used");
    // another edit (which syncs views and frees notes) leaves the bad value as it was
    await ok(c2.patch("/api/elements/database", { description: "other change" }));
    await ok(c2.delete("/api/elements/mobile-app"));
    const after = JSON.parse(fs.readFileSync(wsFile(dir), "utf-8")).views.containerViews.find((v: any) => v.key === CONT);
    expect(after.properties[STICKIES_KEY]).toBe("{not json");
    expect((await c2.patch(`/api/diagrams/${CONT}/stickies/st-x`, { text: "x" })).status).toBe(422);
    expect((await c2.delete(`/api/diagrams/${CONT}/stickies/st-x`)).status).toBe(422);
  });

  it("the checks report a repeated id across diagrams, too many notes and a note without text", () => {
    const ws = demoWs(demoDir());
    addSticky(ws, CONT, note("a"), { id: "st-same" });
    addSticky(ws, "landscape", note("b"), { id: "st-other" });
    const land = ws.views.systemLandscapeViews.find((v) => v.key === "landscape")!;
    land.properties = { ...land.properties, [STICKIES_KEY]: JSON.stringify([{ id: "st-same", text: "", x: 1, y: 1 }]) };
    const sc = parseSidecar(fs.readFileSync(path.join(demoDir(), "architecture", "designperspectives.json"), "utf-8"));
    const text = errors(ws, sc).join("\n");
    expect(text).toContain("share the ID");
    expect(text).toContain("has no text");
  });
});

describe("dp diff", () => {
  it("has a Sticky notes table", () => {
    const dir = demoDir();
    const before = snap(dir);
    const ws = structuredClone(before.workspace);
    addSticky(ws, CONT, note("a | pipe note", 1, 2, { on: "database" }), { id: "st-d1" });
    syncViews(ws);
    const after: Snapshot = { workspace: ws, sidecar: before.sidecar };
    const md = diffMarkdown(diffModels(before, after, "main"), before, after, "main", "work");
    expect(md).toContain("### Sticky notes");
    expect(md).toContain("| Change | Sticky note | What changed |");
    expect(md).toMatch(/\| Added \| Sticky note "a \\\| pipe note" on /);
    // removing the note's view property removes the note
    const removed = structuredClone(ws);
    removed.views.containerViews.find((v) => v.key === CONT)!.properties = null;
    const md2 = diffMarkdown(diffModels(after, { workspace: removed, sidecar: before.sidecar }, "main"), after, { workspace: removed, sidecar: before.sidecar }, "a", "b");
    expect(md2).toMatch(/\| Removed \| Sticky note /);
  });

  it("a changed note is named by its words, without the Markdown marks; its text stays exact, so a change of the marks alone still shows", () => {
    const base = snap(demoDir());
    const withText = (text: string): Snapshot => {
      const workspace = structuredClone(base.workspace);
      addSticky(workspace, CONT, note(text), { id: "st-d2" });
      return { workspace, sidecar: base.sidecar };
    };
    const added = (text: string) => diffModels(base, withText(text), "main").stickies.map((c) => c.name.replace(/ on [^"]*$/, ""));
    expect(added("**Rate limits** live at the gateway.")).toEqual(['Sticky note "Rate limits live at the gateway."']);
    expect(added("# Open points\n\n- `retry` *twice*\n- see [the runbook](https://example.com/a-long-address)")).toEqual(['Sticky note "Open points retry twice see the runbook"']);
    // The marks go before the cut: none is left open at its end.
    expect(added("This note has a long start, **and bold words** after it")).toEqual(['Sticky note "This note has a long start, and bold wo…"']);
    expect(added("2 * 3 is not 2_3")).toEqual(['Sticky note "2 * 3 is not 2_3"']);
    expect(added(`![](attachment:${"a".repeat(64)})`)).toEqual(['Sticky note "(no text)"']);

    const [change] = diffModels(withText("Rate limits"), withText("**Rate limits**"), "main").stickies;
    expect(change).toMatchObject({ change: "changed", fields: [{ field: "text", label: "Text", before: "Rate limits", after: "**Rate limits**" }] });
    expect(diffModels(withText("**Rate limits**"), withText("**Rate limits**"), "main").stickies).toEqual([]);
  });

  it("shows 'Stuck to: Database → the diagram' for a note freed by deleting its box", async () => {
    const dir = demoDir();
    const c = client(dir);
    await addOk(c, CONT, note("db note", 10, 20, { on: "database" }));
    const before = snap(dir);
    await ok(c.delete("/api/elements/database"));
    const after = snap(dir);
    const md = diffMarkdown(diffModels(before, after, "main"), before, after, "a", "b");
    expect(md).toContain("Stuck to: Database → the diagram");
  });

  it("has no Sticky notes heading when none changed", () => {
    const before = snap(demoDir());
    const ws = structuredClone(before.workspace);
    ws.name = "Renamed";
    const after: Snapshot = { workspace: ws, sidecar: before.sidecar };
    expect(diffMarkdown(diffModels(before, after, "main"), before, after, "a", "b")).not.toContain("Sticky notes");
  });
});

describe("who may write notes", () => {
  const role = (id: string, permissions: ProjectPermission[]): RoleDef => ({ id, name: id, permissions, defaultLens: "architect", cannotSee: [] });
  const project = (opts: { readOnly?: boolean } = {}) => {
    const dir = demoDir();
    saveRoles(dir, [...presetRoles(), role("reader", ["open"]), role("editor", ["open", "edit"]), role("drafter", ["open", "draft.create", "draft.edit"])], null);
    const users: TestUser[] = [
      { name: "admin", role: "architect" },
      { name: "rita", role: "reader" },
      { name: "ed", role: "editor" },
      { name: "dave", role: "drafter" },
    ];
    return client(dir, { users, ...opts });
  };

  it("a person without `edit` is refused on main (add, change, delete); a person with `edit` writes", async () => {
    const c = project();
    const ed = await c.as("ed");
    const id = await addOk(ed, CONT, note());
    for (const who of ["rita", "dave"]) {
      const p = await c.as(who);
      const r = await add(p, CONT, note());
      expect(r.status, who).toBe(403);
      expect(r.json().detail).toContain("`edit`");
      expect((await p.patch(`/api/diagrams/${CONT}/stickies/${id}`, { text: "x" })).status).toBe(403);
      expect((await p.delete(`/api/diagrams/${CONT}/stickies/${id}`)).status).toBe(403);
    }
    expect((await ok(ed.patch(`/api/diagrams/${CONT}/stickies/${id}`, { text: "changed" }))).text).toBe("changed");
    await ok(ed.delete(`/api/diagrams/${CONT}/stickies/${id}`));
  });

  it("a person with `draft.edit` writes in their draft, and cannot write in main or in another's draft", async () => {
    const c = project();
    const dave = await c.as("dave");
    const { id } = await ok(dave.post("/api/drafts", { title: "Mine" }));
    const d = dave.at(`draft:${id}`);
    const sid = await addOk(d, CONT, note("in my draft"));
    await ok(d.patch(`/api/diagrams/${CONT}/stickies/${sid}`, { text: "edited" }));
    await ok(d.delete(`/api/diagrams/${CONT}/stickies/${sid}`));
    expect((await add(dave, CONT, note())).status).toBe(403);
    // a person with only `edit` cannot write in the draft; one without anything cannot either
    expect((await add((await c.as("ed")).at(`draft:${id}`), CONT, note())).status).toBe(403);
    expect((await add((await c.as("rita")).at(`draft:${id}`), CONT, note())).status).toBe(403);
  });

  it("--read-only refuses every change, and notes can still be read", async () => {
    const c = client(demoDir(), { readOnly: true });
    expect((await add(c, CONT, note())).status).toBe(403);
    expect((await c.patch(`/api/diagrams/${CONT}/stickies/st-x`, { text: "x" })).status).toBe(403);
    expect((await c.delete(`/api/diagrams/${CONT}/stickies/st-x`)).status).toBe(403);
    expect((await c.get("/api/notes")).status).toBe(200);
    // and with sign-in too
    const p = project({ readOnly: true });
    expect((await add(await p.as("admin"), CONT, note())).status).toBe(403);
  });
});

describe("GET /api/notes", () => {
  it("lists object notes and stickies of the version shown, in model order, the same twice", async () => {
    const c = client(demoDir());
    const base = await ok(c.get("/api/notes"));
    expect(base.stickies).toEqual([]);
    expect(base.objects.length).toBeGreaterThan(0); // the demo has notes of its own
    await ok(c.patch("/api/elements/database", { notes: "db note" }));
    await ok(c.patch("/api/elements/atm", { notes: "atm note" }));
    await ok(c.patch(`/api/relationships/${REL}`, { notes: "line note" }));
    const s1 = await addOk(c, CONT, note("first", 1, 2, { on: "database" }));
    const s2 = await addOk(c, "landscape", note("second", 3, 4));
    const s3 = await addOk(c, "flow-sign-in", note("third", 5, 6));
    const a = await ok(c.get("/api/notes"));
    expect(a.objects.length).toBe(base.objects.length + 2); // atm and the line are new; the database had a note
    expect(
      a.objects
        .filter((o: any) => ["atm note", "db note", "line note"].includes(o.text))
        .map((o: any) => o.id)
        .sort(),
    ).toEqual(["atm", "database", REL].sort());
    expect(a.objects.map((o: any) => o.id)).not.toContain(undefined);
    const db = a.objects.find((o: any) => o.id === "database");
    expect(db).toMatchObject({ name: "Database", kind: "container", level: "container", parent: "internet-banking-system" });
    expect(a.objects.find((o: any) => o.id === "atm").level).toBe("landscape");
    expect(a.objects.find((o: any) => o.id === REL)).toMatchObject({ kind: "relationship", level: "relationship", parent: "personal-banking-customer" });
    expect(a.stickies.map((s: any) => s.sticky.id).sort()).toEqual([s1, s2, s3].sort());
    const one = a.stickies.find((s: any) => s.sticky.id === s1);
    expect(one).toMatchObject({ diagram: CONT, level: "container", onName: "Database", sticky: { text: "first", on: "database" } });
    expect(a.stickies.find((s: any) => s.sticky.id === s3)).toMatchObject({ diagram: "flow-sign-in", level: "flow" });
    expect(await ok(c.get("/api/notes"))).toEqual(a);
  });

  it("follows X-DP-Model: a draft's notes are not main's, and main's are not the draft's until applied", async () => {
    const c = client(demoDir());
    const baseObjects = (await ok(c.get("/api/notes"))).objects;
    const mainSticky = await addOk(c, CONT, note("on main", 1, 1));
    const { id } = await ok(c.post("/api/drafts", { title: "Notes view" }));
    const d = c.at(`draft:${id}`);
    const draftSticky = await addOk(d, "landscape", note("in draft", 2, 2));
    await ok(d.patch("/api/elements/atm", { notes: "draft only note" }));
    expect((await ok(c.get("/api/notes"))).stickies.map((s: any) => s.sticky.id)).toEqual([mainSticky]);
    expect((await ok(c.get("/api/notes"))).objects).toEqual(baseObjects);
    const inDraft = await ok(d.get("/api/notes"));
    expect(inDraft.stickies.map((s: any) => s.sticky.id).sort()).toEqual([mainSticky, draftSticky].sort());
    expect(inDraft.objects.find((o: any) => o.id === "atm").text).toBe("draft only note");
    expect(inDraft.objects).toHaveLength(baseObjects.length + 1);
    expect((await ok(c.at("main").get("/api/notes"))).stickies).toHaveLength(1);
  });

  it("is open to a person who can only read", async () => {
    const c = client(demoDir(), { users: true });
    expect((await (await c.as("viewer")).get("/api/notes")).status).toBe(200);
  });
});

describe("the static export", () => {
  const PLANTED = "Plantedsticky-gamma unique text";

  async function withSticky() {
    const p = await smallProject();
    await ok(p.c.patch(`/api/elements/${p.ids.web}`, { notes: "Plantednote-alpha web note" }));
    await addOk(p.c, `containers-${p.ids.shop}`, note(PLANTED, 1, 2, { on: p.ids.web }));
    return p;
  }

  it("keeps stickies and object notes by default, and the snapshot holds /notes", async () => {
    const { dir } = await withSticky();
    const r = await runExport(dir);
    expect(filesWith(r.files, PLANTED)).not.toEqual([]);
    const notes = readAnswers(r.files).answers.get("/notes") as any;
    expect(notes.stickies.map((s: any) => s.sticky.text)).toEqual([PLANTED]);
    expect(notes.objects.map((o: any) => o.text)).toEqual(["Plantednote-alpha web note"]);
  });

  it("--without notes leaves out the stickies as well as the object notes, from every file", async () => {
    const { dir } = await withSticky();
    const r = await runExport(dir, { without: ["notes"] });
    expect(filesWith(r.files, PLANTED)).toEqual([]);
    expect(filesWith(r.files, "Plantednote-alpha")).toEqual([]);
    const notes = readAnswers(r.files).answers.get("/notes") as any;
    expect(notes).toEqual({ objects: [], stickies: [] });
    // the project itself is untouched
    expect(fs.readFileSync(wsFile(dir), "utf-8")).toContain(PLANTED);
  });

  it("--without comments leaves the stickies alone", async () => {
    const { dir } = await withSticky();
    expect(filesWith((await runExport(dir, { without: ["comments"] })).files, PLANTED)).not.toEqual([]);
  });
});

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.runIf(hasGit)("history", () => {
  it("a commit that only adds a sticky note lists it among the commit's items", async () => {
    const dir = demoDir();
    const c = client(dir);
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=Ana", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: dir, stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "Start");
    await addOk(c, CONT, note("in the history", 1, 1));
    git("add", "-A");
    git("commit", "-q", "-m", "A note");
    const h = await ok(c.get("/api/history"));
    const latest = h.commits[0].changes[0];
    expect(latest.summary.added).toBe(1);
    expect(latest.items).toEqual([expect.objectContaining({ type: "sticky", change: "added" })]);
    expect(latest.items[0].name).toContain("in the history");
  });
});
