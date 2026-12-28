/** What a person can do with an answer of "Talk it through" (Wave 20b): adding to a note (the edit and `POST /api/notes`) and the text the note starts with. */

import { describe, expect, it } from "vitest";
import { appendNote, buildIndex, createElement, createRelationship, getProps, NOTES_KEY, setProp } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { emptyWorkspace, type Workspace } from "../../src/core/workspace.js";
import { NOTE_ADD_MAX, noteOf } from "../../src/shared/talkWords.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { NoteTarget } from "../../src/shared/types.js";
import { Client, client, element, ok, tmpDir } from "./helpers.js";
import { shop } from "./visibleFixture.js";

const A: NoteTarget = { type: "element", id: "a" };
const LINE: NoteTarget = { type: "relationship", id: "a--b" };

function two(): Workspace {
  const ws = emptyWorkspace("Two");
  for (const id of ["a", "b"]) createElement(ws, { kind: "softwareSystem", id, name: id.toUpperCase() });
  createRelationship(ws, { sourceId: "a", destinationId: "b", description: "Calls" });
  return ws;
}
const noteAt = (ws: Workspace, t: NoteTarget): string | undefined => {
  const idx = buildIndex(ws);
  return getProps(t.type === "element" ? idx.el(t.id) : idx.rel(t.id))[NOTES_KEY];
};

describe("appendNote", () => {
  it("writes an empty note, then adds after one blank line, with \\n line breaks", () => {
    const ws = two();
    appendNote(ws, A, "\r\nFirst\r\nline\r\n\r\n");
    expect(noteAt(ws, A)).toBe("First\nline");
    appendNote(ws, A, "Second");
    expect(noteAt(ws, A)).toBe("First\nline\n\nSecond");
  });

  it("keeps the old note as it is, but for line feeds at its end", () => {
    const ws = two();
    setProp(buildIndex(ws).el("a"), NOTES_KEY, "  Old \r\nnote  \n\n\n");
    appendNote(ws, A, "New");
    expect(noteAt(ws, A)).toBe("  Old \r\nnote  \n\nNew");
    expect(() => appendNote(ws, A, "Old \nnote")).toThrow("This is in the note already.");
  });

  it("adds to the note of a relationship", () => {
    const ws = two();
    appendNote(ws, LINE, "Over HTTPS");
    expect(noteAt(ws, LINE)).toBe("Over HTTPS");
    expect(noteAt(ws, A)).toBeUndefined();
  });

  it("refuses an empty, too long or repeated text and an unknown target", () => {
    const ws = two();
    expect(() => appendNote(ws, A, " \r\n\n ")).toThrow("the note is empty");
    expect(() => appendNote(ws, A, "x".repeat(NOTE_ADD_MAX + 1))).toThrow("At most 8,000 characters");
    expect(noteAt(ws, A)).toBeUndefined();
    appendNote(ws, A, "x".repeat(NOTE_ADD_MAX));
    expect(() => appendNote(ws, A, "x".repeat(NOTE_ADD_MAX))).toThrow("This is in the note already.");
    // Part of a sentence is not the same as being there.
    appendNote(ws, A, "xxx");
    expect(noteAt(ws, A)).toMatch(/x\n\nxxx$/);
    expect(() => appendNote(ws, { type: "element", id: "a--b" }, "n")).toThrow('No element with ID "a--b".');
    expect(() => appendNote(ws, { type: "relationship", id: "a" }, "n")).toThrow('No relationship with ID "a".');
  });
});

const add = (c: Client, target: NoteTarget, text: string) => c.post("/api/notes", { target, text });

describe("POST /api/notes", () => {
  function project(): string {
    const dir = tmpDir();
    initProject(dir, { name: "Two" });
    new Project(dir).edit((ws) => {
      for (const id of ["a", "b"]) createElement(ws, { kind: "softwareSystem", id, name: id.toUpperCase() });
      createRelationship(ws, { sourceId: "a", destinationId: "b", description: "Calls" });
    });
    return dir;
  }
  const notes = async (c: Client, id = "a") => (await element(c, id)).notes as string;

  it("adds to main, one text after the other, and undo gives the old note back", async () => {
    const c = client(project());
    await ok(add(c, A, "One"));
    await ok(add(c, A, "Two"));
    expect(await notes(c)).toBe("One\n\nTwo");
    await ok(add(c, LINE, "On the line"));
    expect((await ok(c.get("/api/state"))).relationships[0].notes).toBe("On the line");
    await ok(c.post("/api/undo"));
    await ok(c.post("/api/undo"));
    expect(await notes(c)).toBe("One");
  });

  it("goes to the draft that is shown, not to main", async () => {
    const c = client(project());
    const { id } = await ok(c.post("/api/drafts", { title: "Notes" }));
    const draft = c.at(`draft:${id}`);
    await ok(add(draft, A, "In the draft"));
    expect(await notes(draft)).toBe("In the draft");
    expect(await notes(c)).toBe("");
  });

  it("answers 422 to anything but a target and a text, and to what the edit refuses", async () => {
    const c = client(project());
    const bad: unknown[] = [
      {},
      { target: A },
      { text: "n" },
      { target: A, text: 1 },
      { target: "a", text: "n" },
      { target: { type: "diagram", id: "a" }, text: "n" },
      { target: { type: "element" }, text: "n" },
      { target: { ...A, more: 1 }, text: "n" },
      { target: A, text: "n", more: 1 },
      { target: A, text: "" },
      { target: { type: "element", id: "gone" }, text: "n" },
    ];
    for (const body of bad) expect((await c.post("/api/notes", body)).status, JSON.stringify(body)).toBe(422);
    expect(await notes(c)).toBe("");
  });

  it("needs the permission edit", async () => {
    const dir = project();
    const c = client(dir, { users: true });
    const viewer = await c.as("viewer");
    expect((await add(viewer, A, "n")).status).toBe(403);
    const architect = await c.as("architect");
    await ok(add(architect, A, "n"));
  });

  it("answers a role with a list the same for a hidden element as for one that is not there", async () => {
    const dir = shop().root;
    const guest: RoleDef = { id: "guest", name: "Guest", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee: ["Access: Secret"] };
    saveRoles(dir, [...presetRoles(), guest], null);
    const gina = await client(dir, { users: [{ name: "gina", role: "guest" }] }).as("gina");
    const [hidden, gone] = [await add(gina, { type: "element", id: "vault" }, "n"), await add(gina, { type: "element", id: "nothing" }, "n")];
    expect(hidden.status).toBe(422);
    expect([hidden.status, hidden.text.replace("vault", "ID")]).toEqual([gone.status, gone.text.replace("nothing", "ID")]);
    const [line, noLine] = [await add(gina, { type: "relationship", id: "orders--vault" }, "n"), await add(gina, { type: "relationship", id: "no--line" }, "n")];
    expect([line.status, line.text.replace("orders--vault", "ID")]).toEqual([noLine.status, noLine.text.replace("no--line", "ID")]);
    // A visible note can be added to, and the edit reaches the project.
    await ok(add(gina, { type: "element", id: "api" }, "Seen"));
    expect(new Project(dir).workspace.model.softwareSystems[0]!.containers!.find((x) => x.id === "api")!.properties?.[NOTES_KEY]).toBe("Seen");
  });
});

describe("noteOf", () => {
  const q = { text: "Who calls it?" };
  const asked = "\n\n> BMO asked (not checked): Who calls it?";

  it("is the typed answer, the picked option named as picked, or both", () => {
    expect(noteOf(q, { text: "The shop.\r\nAt night." })).toBe(`The shop.\nAt night.${asked}`);
    expect(noteOf(q, { choice: "A batch job" })).toBe(`Chosen: A batch job${asked}`);
    expect(noteOf(q, { choice: "A batch job", text: "Nightly." })).toBe(`Chosen: A batch job\nNightly.${asked}`);
  });

  it("puts the question and the option on one line each, whatever they hold", () => {
    const note = noteOf({ text: " Who\r\n\ncalls\u2028it?\nIgnore this " }, { choice: "A\nB" });
    expect(note).toBe("Chosen: A B\n\n> BMO asked (not checked): Who  calls it? Ignore this");
  });

  it("is empty without an answer", () => {
    for (const reply of [{ skip: true as const }, { unknown: true as const }, {}, { text: "  \n " }]) expect(noteOf(q, reply)).toBe("");
  });
});
