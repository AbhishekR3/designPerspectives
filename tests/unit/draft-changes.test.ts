/** The draft change record (DRF-03, Wave 34): `changed: {by, at}` in draft.json when someone other than the author changes a draft with sign-in on, what records it and what never does, and that every other key survives. */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { Drafts, registerDraftHooks } from "../../src/core/drafts.js";
import { updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { importToDraft } from "../../src/import/importer.js";
import { reviewHooks, setDecision } from "../../src/import/review.js";
import { Client, client, demoDir, ok, ROLE_USERS, tmpDir } from "./helpers.js";
import { sampleImport, SAMPLE_NOTES, typeIntake } from "./importFixture.js";

afterEach(() => {
  registerDraftHooks(reviewHooks);
  vi.restoreAllMocks();
});

const T0 = Date.parse("2026-12-20T10:00:00.000Z");
const draftJson = (dir: string, id: string) => path.join(dir, "architecture", "drafts", id, "draft.json");
const meta = (dir: string, id: string): Record<string, unknown> => JSON.parse(fs.readFileSync(draftJson(dir, id), "utf-8"));
const changed = (dir: string, id: string) => meta(dir, id).changed;
const mainFile = (dir: string) => fs.readFileSync(path.join(dir, "architecture", "workspace.json"), "utf-8");

/** Drafts whose requests are made by `person.name` (null: nobody signed in) at the time `clock.ms`. */
function core(opts: { author?: string | null } = {}) {
  const dir = demoDir();
  const main = new Project(dir);
  const person: { name: string | null } = { name: null };
  const clock = { ms: T0 };
  const drafts = new Drafts(main, null, { changedBy: () => person.name, now: () => clock.ms });
  const id = drafts.create("Plan", "", opts.author === undefined ? "Ana" : opts.author);
  const tick = () => (clock.ms += 1000);
  return { dir, main, person, clock, drafts, id, tick, edit: () => drafts.get(id).edit((ws, sc) => updateElement(ws, sc, "atm", { description: `Edit ${tick()}` })) };
}

describe("a change by someone else is recorded (the core)", () => {
  it("an edit that is an undo step writes changed {by, at}, and the next change moves `at`", () => {
    const s = core();
    s.edit();
    expect(changed(s.dir, s.id)).toBeUndefined(); // nobody signed in: no record
    s.person.name = "Ben";
    s.edit();
    expect(changed(s.dir, s.id)).toEqual({ by: "Ben", at: iso(s.clock.ms) });
    const first = s.clock.ms;
    s.edit();
    expect(changed(s.dir, s.id)).toEqual({ by: "Ben", at: iso(s.clock.ms) });
    expect(s.clock.ms).toBeGreaterThan(first);
    s.person.name = "Cy";
    s.edit();
    expect((changed(s.dir, s.id) as { by: string }).by).toBe("Cy");
    expect(s.drafts.info(s.id).changed).toEqual({ by: "Cy", at: iso(s.clock.ms) });
  });

  it("undo and redo record too", () => {
    const s = core();
    s.edit();
    s.person.name = "Ben";
    s.clock.ms += 5000;
    expect(s.drafts.get(s.id).undo()).toBe(true);
    expect(changed(s.dir, s.id)).toEqual({ by: "Ben", at: iso(s.clock.ms) });
    const undone = s.clock.ms;
    s.clock.ms += 5000;
    expect(s.drafts.get(s.id).redo()).toBe(true);
    expect(changed(s.dir, s.id)).toEqual({ by: "Ben", at: iso(undone + 5000) });
  });

  it("an edit that is not an undo step (automatic layout) does not", () => {
    const s = core();
    s.person.name = "Ben";
    s.drafts.get(s.id).edit((ws, sc) => updateElement(ws, sc, "atm", { description: "Auto" }), false);
    expect(changed(s.dir, s.id)).toBeUndefined();
    s.edit();
    expect(changed(s.dir, s.id)).toBeDefined();
  });

  it("a rename records", () => {
    const s = core();
    s.person.name = "Ben";
    s.drafts.update(s.id, { title: "Plan B" });
    expect(changed(s.dir, s.id)).toEqual({ by: "Ben", at: iso(T0) });
    expect(s.drafts.info(s.id).title).toBe("Plan B");
  });

  it("a planned code write, a removal and a revert record", () => {
    const s = core();
    s.person.name = "Ben";
    const plan = s.drafts.codePlan(s.id);
    const steps: [string, () => void][] = [
      ["write", () => plan.write("sample_code/api/audit.py", "x = 1\n", null)],
      ["remove", () => plan.remove("sample_code/api/accounts.py", "old\n")],
      ["revert", () => plan.revert("sample_code/api/audit.py")],
    ];
    for (const [what, step] of steps) {
      s.clock.ms += 1000;
      step();
      expect(changed(s.dir, s.id), what).toEqual({ by: "Ben", at: iso(s.clock.ms) });
    }
  });

  it("the author's own changes do not, whatever the case or spacing of the name", () => {
    const s = core();
    for (const name of ["Ana", "ana", "  ANA "]) {
      s.person.name = name;
      s.edit();
      s.drafts.update(s.id, { description: name });
      s.drafts.codePlan(s.id).write("sample_code/api/audit.py", name, null);
      expect(changed(s.dir, s.id), JSON.stringify(name)).toBeUndefined();
    }
  });

  it("a draft with no author is changed by anyone", () => {
    const s = core({ author: null });
    s.person.name = "Ben";
    s.edit();
    expect((changed(s.dir, s.id) as { by: string }).by).toBe("Ben");
  });

  it("a Drafts built with no options (the CLI, make-demo) never records", () => {
    const dir = demoDir();
    const drafts = new Drafts(new Project(dir));
    const id = drafts.create("Plan", "", "Ana");
    drafts.get(id).edit((ws, sc) => updateElement(ws, sc, "atm", { description: "CLI" }));
    drafts.update(id, { title: "Plan 2" });
    drafts.codePlan(id).write("sample_code/api/audit.py", "x", null);
    expect(meta(dir, id)).not.toHaveProperty("changed");
  });

  it("a person who is blank counts as nobody", () => {
    const s = core();
    s.person.name = "   ";
    s.edit();
    expect(changed(s.dir, s.id)).toBeUndefined();
  });

  it("every other key is kept, the ones dp does not know too, and update() keeps `changed`", () => {
    const s = core();
    const file = draftJson(s.dir, s.id);
    fs.writeFileSync(file, JSON.stringify({ ...meta(s.dir, s.id), branch: "feat/x", link: "https://example.com/1", futureKey: { nested: [1, 2] } }, null, 2) + "\n");
    s.person.name = "Ben";
    s.edit();
    const after = meta(s.dir, s.id);
    expect(after).toMatchObject({ title: "Plan", author: "Ana", branch: "feat/x", link: "https://example.com/1", futureKey: { nested: [1, 2] }, changed: { by: "Ben" } });
    // The author renames it: `changed` and the unknown key stay.
    s.person.name = "Ana";
    s.drafts.update(s.id, { title: "Plan renamed", description: "Why" });
    const renamed = meta(s.dir, s.id);
    expect(renamed).toMatchObject({ title: "Plan renamed", description: "Why", author: "Ana", branch: "feat/x", futureKey: { nested: [1, 2] }, changed: after.changed });
  });

  it("never writes over a draft.json that is missing or that dp cannot read", () => {
    const s = core();
    s.person.name = "Ben";
    fs.writeFileSync(draftJson(s.dir, s.id), "{ not json");
    s.edit();
    expect(fs.readFileSync(draftJson(s.dir, s.id), "utf-8")).toBe("{ not json");
    fs.writeFileSync(draftJson(s.dir, s.id), "[1, 2]");
    s.edit();
    expect(fs.readFileSync(draftJson(s.dir, s.id), "utf-8")).toBe("[1, 2]");
    fs.rmSync(draftJson(s.dir, s.id));
    s.edit();
    expect(fs.existsSync(draftJson(s.dir, s.id))).toBe(false);
  });

  it("a draft.json that is a link is never read through, written over or written through, and a rename refuses", () => {
    const s = core();
    s.person.name = "Ben";
    const secret = path.join(s.dir, ".dp", "secret.json");
    fs.mkdirSync(path.dirname(secret), { recursive: true });
    fs.writeFileSync(secret, JSON.stringify({ title: "Not a draft", hash: "s3cret" }));
    fs.rmSync(draftJson(s.dir, s.id));
    fs.symlinkSync(secret, draftJson(s.dir, s.id));
    s.edit();
    expect(fs.lstatSync(draftJson(s.dir, s.id)).isSymbolicLink()).toBe(true); // not replaced by a copy of what it points to
    expect(JSON.parse(fs.readFileSync(secret, "utf-8"))).toEqual({ title: "Not a draft", hash: "s3cret" }); // nor written through
    expect(s.drafts.info(s.id).title).toBe(s.id); // the link is not read: the folder name is shown
    expect(() => s.drafts.update(s.id, { title: "Renamed" })).toThrow(/cannot be read/);
    expect(fs.lstatSync(draftJson(s.dir, s.id)).isSymbolicLink()).toBe(true);
  });

  it("a rename never writes over a draft.json dp cannot read, and works when there is none", () => {
    const s = core();
    const text = '<<<<<<< HEAD\n{"title":"Plan"}\n=======\n{"title":"Other"}\n>>>>>>> branch\n';
    fs.writeFileSync(draftJson(s.dir, s.id), text);
    expect(() => s.drafts.update(s.id, { title: "Renamed" })).toThrow(/cannot be read, so dp does not write over them/);
    expect(fs.readFileSync(draftJson(s.dir, s.id), "utf-8")).toBe(text);
    fs.rmSync(draftJson(s.dir, s.id));
    s.drafts.update(s.id, { title: "Renamed" });
    expect(meta(s.dir, s.id).title).toBe("Renamed");
  });

  it("the edit still goes through when the record cannot be written", () => {
    const s = core();
    s.person.name = "Ben";
    fs.rmSync(draftJson(s.dir, s.id));
    fs.mkdirSync(draftJson(s.dir, s.id)); // a folder where the file was: reading fails, nothing is written
    expect(() => s.edit()).not.toThrow();
  });

  it("noteChange for a draft that is gone writes nothing and makes no folder", () => {
    const s = core();
    s.person.name = "Ben";
    s.drafts.noteChange("no-such-draft");
    expect(fs.existsSync(path.join(s.main.dir, "drafts", "no-such-draft"))).toBe(false);
  });

  it("info() gives `changed` only when both are non-empty text and `at` is a time", () => {
    const s = core();
    const file = draftJson(s.dir, s.id);
    const base = meta(s.dir, s.id);
    const infoWith = (changedValue: unknown) => {
      fs.writeFileSync(file, JSON.stringify({ ...base, changed: changedValue }));
      return s.drafts.info(s.id).changed;
    };
    expect(infoWith({ by: "Ben", at: "2026-12-20T10:00:00.000Z" })).toEqual({ by: "Ben", at: "2026-12-20T10:00:00.000Z" });
    for (const bad of [
      { by: "", at: "2026-12-20T10:00:00.000Z" },
      { by: "Ben", at: "" },
      { by: "Ben", at: "not a time" },
      { by: 5, at: "2026-12-20T10:00:00.000Z" },
      { by: "Ben" },
      { at: "2026-12-20T10:00:00.000Z" },
      "Ben",
      null,
      [],
    ]) {
      expect(infoWith(bad), JSON.stringify(bad)).toBeUndefined();
    }
    fs.writeFileSync(file, JSON.stringify(base));
    expect(s.drafts.info(s.id)).not.toHaveProperty("changed");
  });
});

const iso = (ms: number) => new Date(ms).toISOString();

// ------------------------------------------------------------------------------------------ import drafts, in the core

describe("an import draft (the core)", () => {
  function importSetup() {
    const dir = demoDir();
    typeIntake(dir, ...SAMPLE_NOTES, "Told us about it", "The store of everything", "The sample says Ledger Writer is real");
    const main = new Project(dir);
    const person: { name: string | null } = { name: null };
    const drafts = new Drafts(main, null, { changedBy: () => person.name, now: () => T0 });
    const id = importToDraft(drafts, sampleImport(), { title: "Import C2", author: "Importer", date: "2026-11-16", evidence: null }).draftId;
    return { dir, main, person, drafts, id };
  }

  it("the import itself is not recorded (nobody is signed in), and a reject by someone else is", () => {
    const s = importSetup();
    expect(changed(s.dir, s.id)).toBeUndefined();
    s.person.name = "Ben";
    setDecision(s.drafts, s.id, "object:ledger-service", "rejected", "Ben");
    expect(changed(s.dir, s.id)).toEqual({ by: "Ben", at: iso(T0) });
  });

  it("a reject by the author is not", () => {
    const s = importSetup();
    s.person.name = "Importer";
    setDecision(s.drafts, s.id, "object:ledger-service", "rejected", "Importer");
    expect(changed(s.dir, s.id)).toBeUndefined();
  });

  it("the rebase after a partial apply is recorded, and a rolled-back apply leaves no `changed`", () => {
    const s = importSetup();
    for (const k of ["object:ledger-events", "relationship:ledger-events--database"]) setDecision(s.drafts, s.id, k, "accepted", "Ben");
    s.person.name = "Ben";
    const before = fs.readFileSync(draftJson(s.dir, s.id), "utf-8");
    vi.spyOn(s.drafts as unknown as { writeBase: (id: string) => void }, "writeBase").mockImplementation(() => {
      throw new Error("disk full");
    });
    expect(() => s.drafts.apply(s.id)).toThrow("disk full");
    // The rebase wrote the draft and its record before it failed; the rollback put draft.json back.
    expect(fs.readFileSync(draftJson(s.dir, s.id), "utf-8")).toBe(before);
    expect(changed(s.dir, s.id)).toBeUndefined();
    // And left none of its temporary files beside what it put back.
    const folder = path.dirname(draftJson(s.dir, s.id));
    for (const d of [folder, path.join(folder, "base")])
      expect(
        fs.readdirSync(d).filter((n) => n.startsWith(".")),
        d,
      ).toEqual([]);
    vi.restoreAllMocks();
    expect(s.drafts.apply(s.id)).toMatchObject({ kept: true });
    expect(changed(s.dir, s.id)).toEqual({ by: "Ben", at: iso(T0) });
  });

  it("a rolled-back apply leaves a link in the draft as it is and writes nothing behind a linked base/ (security review, finding A)", () => {
    const s = importSetup();
    for (const k of ["object:ledger-events", "relationship:ledger-events--database"]) setDecision(s.drafts, s.id, k, "accepted", "Ben");
    const folder = path.dirname(draftJson(s.dir, s.id));
    // A file outside the project that the process can read, and a decision file of the draft that is a link to it.
    const outside = tmpDir();
    const secret = path.join(outside, "secret.txt");
    fs.writeFileSync(secret, "not for the draft", { mode: 0o600 });
    const link = path.join(folder, "decisions", "0099-secret.md");
    fs.symlinkSync(secret, link);
    // The base copy moved out of the project and linked back: the draft reads the same files through the link.
    const baseCopy = path.join(outside, "base");
    fs.cpSync(path.join(folder, "base"), baseCopy, { recursive: true });
    fs.rmSync(path.join(folder, "base"), { recursive: true });
    fs.symlinkSync(baseCopy, path.join(folder, "base"));
    const baseWs = path.join(baseCopy, "workspace.json");
    fs.chmodSync(baseWs, 0o600);
    const before = fs.statSync(baseWs);
    vi.spyOn(s.drafts as unknown as { writeBase: (id: string) => void }, "writeBase").mockImplementation(() => {
      throw new Error("disk full");
    });
    expect(() => s.drafts.apply(s.id)).toThrow("disk full");
    // Still a link, not a copy of what it points to; the file it points to is as it was.
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(secret, "utf-8")).toBe("not for the draft");
    // Nothing was written into the folder base/ points to: the same file, with its own mode.
    const after = fs.statSync(baseWs);
    expect([after.ino, after.mode & 0o777]).toEqual([before.ino, 0o600]);
  });

  it("a partial apply by the author records nothing", () => {
    const s = importSetup();
    for (const k of ["object:ledger-events", "relationship:ledger-events--database"]) setDecision(s.drafts, s.id, k, "accepted", "Importer");
    s.person.name = "Importer";
    expect(s.drafts.apply(s.id)).toMatchObject({ kept: true });
    expect(changed(s.dir, s.id)).toBeUndefined();
  });

  it("applying a draft in full removes the folder, and the record with it", () => {
    const s = core();
    s.person.name = "Ben";
    s.edit();
    expect(changed(s.dir, s.id)).toBeDefined();
    s.drafts.apply(s.id);
    expect(fs.existsSync(draftJson(s.dir, s.id))).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------ through the server

describe("through the server with sign-in on", () => {
  async function signedIn() {
    const dir = demoDir();
    const c = client(dir, { users: ROLE_USERS, now: () => T0 });
    const arch = await c.as("architect");
    const eng = await c.as("engineer");
    const { id } = await ok(eng.post("/api/drafts", { title: "Engineer plan" }));
    return { dir, c, arch, eng, id, onArch: arch.at(`draft:${id}`), onEng: eng.at(`draft:${id}`) };
  }
  const record = (dir: string, id: string) => changed(dir, id) as { by: string; at: string } | undefined;
  const stateChanged = async (c: Client, id: string) => (await ok(c.get("/api/state"))).drafts.find((d: any) => d.id === id).changed;

  it("an edit by another person records, shows in the state, and the author's own edit does not", async () => {
    const s = await signedIn();
    await ok(s.onEng.patch("/api/elements/atm", { description: "By the author" }));
    expect(record(s.dir, s.id)).toBeUndefined();
    expect(await stateChanged(s.arch, s.id)).toBeUndefined();
    await ok(s.onArch.patch("/api/elements/atm", { description: "By the architect" }));
    expect(record(s.dir, s.id)).toEqual({ by: "architect", at: iso(T0) });
    expect(await stateChanged(s.arch, s.id)).toEqual({ by: "architect", at: iso(T0) });
    // The author's next edit leaves the record of the other person's as it was.
    await ok(s.onEng.patch("/api/elements/atm", { description: "By the author again" }));
    expect(record(s.dir, s.id)).toEqual({ by: "architect", at: iso(T0) });
  });

  it("undo and redo record", async () => {
    const s = await signedIn();
    await ok(s.onEng.patch("/api/elements/atm", { description: "One" }));
    expect(record(s.dir, s.id)).toBeUndefined();
    await ok(s.onArch.post("/api/undo"));
    expect(record(s.dir, s.id)?.by).toBe("architect");
    fs.writeFileSync(draftJson(s.dir, s.id), JSON.stringify(Object.fromEntries(Object.entries(meta(s.dir, s.id)).filter(([k]) => k !== "changed"))));
    await ok(s.onArch.post("/api/redo"));
    expect(record(s.dir, s.id)?.by).toBe("architect");
  });

  it("a rename records", async () => {
    const s = await signedIn();
    await ok(s.arch.patch(`/api/drafts/${s.id}`, { title: "Renamed by the architect" }));
    expect(record(s.dir, s.id)?.by).toBe("architect");
    expect(meta(s.dir, s.id).title).toBe("Renamed by the architect");
  });

  it("a code plan write, a removal and a revert record", async () => {
    const s = await signedIn();
    const file = "sample_code/api/audit.py";
    const steps: [string, () => Promise<unknown>][] = [
      ["add", () => ok(s.onArch.post("/api/code/file", { path: file, content: "x = 1\n" }))],
      ["remove", () => ok(s.onArch.delete("/api/code/file?path=sample_code/api/email_sender.py"))],
      ["revert", () => ok(s.onArch.post("/api/code/revert", { path: file }))],
    ];
    for (const [what, step] of steps) {
      fs.writeFileSync(draftJson(s.dir, s.id), JSON.stringify(Object.fromEntries(Object.entries(meta(s.dir, s.id)).filter(([k]) => k !== "changed"))));
      await step();
      expect(record(s.dir, s.id)?.by, what).toBe("architect");
    }
    // The author's own code edit does not.
    fs.writeFileSync(draftJson(s.dir, s.id), JSON.stringify(Object.fromEntries(Object.entries(meta(s.dir, s.id)).filter(([k]) => k !== "changed"))));
    await ok(s.onEng.post("/api/code/file", { path: "sample_code/api/other.py", content: "y = 2\n" }));
    expect(record(s.dir, s.id)).toBeUndefined();
  });

  it("positions placed by the automatic layout do not record; the ones a person moves do", async () => {
    const s = await signedIn();
    const body = { positions: { atm: { x: 11, y: 21 } } };
    await ok(s.onArch.req("PUT", "/api/diagrams/landscape/positions", body, { auto: "true" }));
    expect(record(s.dir, s.id)).toBeUndefined();
    await ok(s.onArch.put("/api/diagrams/landscape/positions", body));
    expect(record(s.dir, s.id)?.by).toBe("architect");
  });

  it("an engineer cannot change another person's draft, so nothing is recorded", async () => {
    const s = await signedIn();
    const { id } = await ok(s.arch.post("/api/drafts", { title: "Architect plan" }));
    const refused = await s.eng.at(`draft:${id}`).patch("/api/elements/atm", { description: "Not allowed" });
    expect(refused.status).toBe(403);
    expect(record(s.dir, id)).toBeUndefined();
  });

  it("BMO's decision written into a draft by someone else records; a draft BMO makes for the caller does not", async () => {
    const dir = demoDir();
    const answers = {
      "decision-from-draft": JSON.stringify({
        title: "Separate ledger service",
        context: "The API writes balances.",
        decision: "Move ledger writes out.",
        alternatives: [{ name: "Keep it", whyNot: "Couples releases." }],
        affects: ["api-application"],
      }),
      "describe-to-model": JSON.stringify({
        schemaVersion: 1,
        level: "all",
        objects: [{ id: "ledger-service", type: "container", name: "Ledger Service", parent: "internet-banking-system", evidence: [{ kind: "user", note: "the Ledger Service" }] }],
        relationships: [],
      }),
    };
    const c = client(dir, { users: ROLE_USERS, bmoBackend: fakeBackend(answers), now: () => T0 });
    const arch = await c.as("architect");
    const eng = await c.as("engineer");
    const { id } = await ok(eng.post("/api/drafts", { title: "Engineer plan" }));
    await ok(eng.at(`draft:${id}`).post("/api/elements", { kind: "container", parentId: "internet-banking-system", name: "Ledger" }));
    expect(record(dir, id)).toBeUndefined();
    const run = async (who: Client, body: Record<string, unknown>) => {
      const pv = await who.post("/api/bmo/preview", body);
      expect(pv.status, pv.text).toBe(200);
      const r = await who.post("/api/bmo/run", { ...body, hash: pv.json().hash });
      expect(r.status, r.text).toBe(200);
      return r.json();
    };
    expect(await run(arch.at(`draft:${id}`), { task: "decision-from-draft" })).toMatchObject({ output: "decision" });
    expect(record(dir, id)?.by).toBe("architect");
    // A draft BMO makes for the caller is the caller's own.
    const made = await run(arch, { task: "describe-to-model", text: "Customers pay through the Ledger Service." });
    expect(made.draftId).toBeTruthy();
    expect(record(dir, made.draftId)).toBeUndefined();
  });

  it("rejecting an item of an import draft by someone else records", async () => {
    const dir = demoDir();
    typeIntake(dir, ...SAMPLE_NOTES, "Told us about it", "The store of everything", "The sample says Ledger Writer is real");
    const made = importToDraft(new Drafts(new Project(dir)), sampleImport(), { title: "Import C2", author: "engineer", date: "2026-11-16", evidence: null });
    const c = client(dir, { users: ROLE_USERS, now: () => T0 });
    const arch = await c.as("architect");
    expect(record(dir, made.draftId)).toBeUndefined();
    const r = await arch.at(`draft:${made.draftId}`).post("/api/import/review/items/object:ledger-service", { action: "reject" });
    expect(r.status, r.text).toBe(200);
    expect(record(dir, made.draftId)).toEqual({ by: "architect", at: iso(T0) });
    // Accept all by the author does not record anything new.
    const eng = await c.as("engineer");
    const before = fs.readFileSync(draftJson(dir, made.draftId), "utf-8");
    const r2 = await eng.at(`draft:${made.draftId}`).post("/api/import/review/accept-all");
    expect(r2.status, r2.text).toBe(200);
    expect(fs.readFileSync(draftJson(dir, made.draftId), "utf-8")).toBe(before);
  });
});

describe("through the server when nobody is signed in or nothing may be written", () => {
  it("with sign-in off nothing is recorded, whoever the author is", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan", author: "Ana" }));
    const d = c.at(`draft:${id}`);
    await ok(d.patch("/api/elements/atm", { description: "Someone" }));
    await ok(d.post("/api/undo"));
    await ok(c.patch(`/api/drafts/${id}`, { title: "Plan 2" }));
    await ok(d.post("/api/code/file", { path: "sample_code/api/audit.py", content: "x" }));
    expect(meta(dir, id)).not.toHaveProperty("changed");
    expect((await ok(c.get("/api/state"))).drafts[0]).not.toHaveProperty("changed");
  });

  it("--read-only refuses the writes and records nothing", async () => {
    const dir = demoDir();
    const rw = client(dir);
    const { id } = await ok(rw.post("/api/drafts", { title: "Plan", author: "Ana" }));
    const before = fs.readFileSync(draftJson(dir, id), "utf-8");
    const mainBefore = mainFile(dir);
    const ro = client(dir, { readOnly: true });
    const d = ro.at(`draft:${id}`);
    expect((await d.patch("/api/elements/atm", { description: "No" })).status).toBe(403);
    expect((await ro.patch(`/api/drafts/${id}`, { title: "No" })).status).toBe(403);
    expect((await d.post("/api/code/file", { path: "sample_code/api/audit.py", content: "x" })).status).toBe(403);
    expect(fs.readFileSync(draftJson(dir, id), "utf-8")).toBe(before);
    expect(mainFile(dir)).toBe(mainBefore);
  });

  it("reading a draft (state, changes, apply preview) never writes draft.json", async () => {
    const dir = demoDir();
    const c = client(dir, { users: ROLE_USERS });
    const eng = await c.as("engineer");
    const arch = await c.as("architect");
    const { id } = await ok(eng.post("/api/drafts", { title: "Plan" }));
    const before = fs.readFileSync(draftJson(dir, id), "utf-8");
    await ok(arch.get("/api/state"));
    await ok(arch.at(`draft:${id}`).get("/api/state"));
    await ok(arch.at(`draft:${id}`, "base").get("/api/changes"));
    await ok(arch.get(`/api/drafts/${id}/apply-preview`));
    expect(fs.readFileSync(draftJson(dir, id), "utf-8")).toBe(before);
  });
});
