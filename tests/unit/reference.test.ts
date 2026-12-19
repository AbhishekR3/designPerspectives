/** Reference notes (Wave 3): the store (byte-stable round trip, unreadable files, links), project over hub, starters, and the routes with their permission. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mergedList, parseReference, ReferenceStore, referencePath, serializeReference } from "../../src/core/reference.js";
import { REFERENCE_STARTERS } from "../../src/core/referenceStarters.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, tmpDir, writeTestUsers } from "./helpers.js";

const ENTRY = `---
kind: anti-pattern
tags: [data, modularity]
# a note about the next key
characteristics: [maintainability]
colour: blue
rules: []
sources: ["Fundamentals of Software Architecture, p. 145"]
check: true
---

# Entity Trap

Some words before the first heading.

## Summary
Services that mirror database tables.

## Signs to look for
- one service per table

## Why it hurts
Every change touches many services.

## My thoughts
An unknown section, kept.

## What to do instead
Model by behaviour.

## Example
\`\`\`sh
# not a heading
\`\`\`

## My notes
`;

const folder = () => {
  const dir = tmpDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

describe("the store", () => {
  it("reads and writes an untouched file byte for byte, keeping unknown keys, sections, notes and text before the first heading", () => {
    const e = parseReference("entity-trap", ENTRY);
    expect(e).toMatchObject({ title: "Entity Trap", kind: "anti-pattern", tags: ["data", "modularity"], check: true, whyHeading: "Why it hurts" });
    expect(e.extraMeta).toEqual([["colour", "blue"]]);
    expect(e.extra.map((x) => x.heading)).toEqual(["My thoughts"]);
    expect(e.intro).toBe("Some words before the first heading.");
    expect(e.example).toContain("# not a heading");
    expect(serializeReference(e)).toBe(ENTRY);
    // and through the store: a change keeps what it does not know
    const dir = folder();
    fs.writeFileSync(path.join(dir, "entity-trap.md"), ENTRY);
    const store = new ReferenceStore(dir, "project");
    store.update("entity-trap", { summary: "New summary." });
    const text = fs.readFileSync(path.join(dir, "entity-trap.md"), "utf-8");
    expect(text).toBe(ENTRY.replace("Services that mirror database tables.", "New summary."));
  });

  it("lists a malformed file with the reason, never writes over it, and ignores files that are not <slug>.md", () => {
    const dir = folder();
    fs.writeFileSync(path.join(dir, "broken.md"), "---\nkind: nonsense\n---\n\n# X\n");
    fs.writeFileSync(path.join(dir, "README.md"), "not an entry");
    fs.writeFileSync(path.join(dir, "good.md"), ENTRY);
    const store = new ReferenceStore(dir, "project");
    expect(store.list().map((e) => e.slug)).toEqual(["good"]);
    const p = store.problems();
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ file: "architecture/reference/broken.md" });
    expect(p[0]!.reason).toMatch(/not a kind/);
    expect(() => store.update("broken", { title: "Fixed" })).toThrow(/architecture\/reference\/broken\.md could not be read, so dp will not write over it/);
    expect(() => store.add({ title: "Broken" })).toThrow(/could not be read/);
    expect(() => store.remove("broken")).toThrow(/could not be read/);
    expect(fs.readFileSync(path.join(dir, "broken.md"), "utf-8")).toContain("nonsense");
  });

  it("two updates in a row keep both changes, even when the file's time and size do not change", () => {
    const dir = folder();
    const store = new ReferenceStore(dir, "project");
    store.add({ title: "Twin", slug: "twin", summary: "aaaa" });
    const file = path.join(dir, "twin.md");
    const old = new Date("2020-01-01T00:00:00Z");
    fs.utimesSync(file, old, old);
    store.update("twin", { summary: "bbbb" });
    fs.utimesSync(file, old, old);
    store.update("twin", { signs: "cccc" });
    fs.utimesSync(file, old, old);
    const e = store.get("twin")!;
    expect([e.summary, e.signs]).toEqual(["bbbb", "cccc"]);
    expect(new ReferenceStore(dir, "project").get("twin")!.summary).toBe("bbbb");
  });

  it("a section that starts with a blank line holding spaces saves", () => {
    const store = new ReferenceStore(folder(), "project");
    store.add({ title: "Blank", slug: "blank" });
    expect(store.update("blank", { summary: "  \n  \nText here" }).summary).toBe("Text here");
  });

  it("checks input, slugs and duplicates", () => {
    const store = new ReferenceStore(folder(), "project");
    const e = store.add({ title: "Big Ball of Mud", kind: "anti-pattern", tags: ["structure"] });
    expect(e.slug).toBe("big-ball-of-mud");
    expect(() => store.add({ title: "Big Ball of Mud" })).toThrow(/There is already an entry called "big-ball-of-mud"/);
    expect(() => store.add({ title: "x", slug: "Bad Slug" })).toThrow(/slug/);
    expect(() => store.add({ title: "" })).toThrow(/title/);
    expect(() => store.add({ title: "x", kind: "bogus" as never })).toThrow(/not a kind/);
    expect(() => store.add({ title: "x", tags: "a" as never })).toThrow(/list of text/);
    expect(() => store.add({ title: "x", summary: "ok\n## Sneaky" })).toThrow(/heading/);
    expect(() => store.add({ title: "x", summary: "x".repeat(100_001) })).toThrow(/at most/);
    expect(() => store.update("big-ball-of-mud", { slug: "other" })).toThrow(/cannot be changed/);
  });

  it("a read-only store refuses every write", () => {
    const dir = folder();
    fs.writeFileSync(path.join(dir, "good.md"), ENTRY);
    const store = new ReferenceStore(dir, "project", { readOnly: true });
    expect(store.list()).toHaveLength(1);
    for (const f of [() => store.add({ title: "New" }), () => store.update("good", { title: "T" }), () => store.remove("good"), () => store.addStarters(REFERENCE_STARTERS)]) {
      expect(f).toThrow("This server is read-only: the reference notes cannot be changed.");
    }
  });

  it("refuses a file that is a link and a folder that is a link", () => {
    const dir = folder();
    const outside = path.join(folder(), "secret.md");
    fs.writeFileSync(outside, ENTRY);
    fs.symlinkSync(outside, path.join(dir, "linked.md"));
    const store = new ReferenceStore(dir, "project");
    expect(store.list()).toEqual([]);
    expect(store.problems()[0]!.reason).toMatch(/link/);
    expect(() => store.update("linked", { title: "T" })).toThrow(/will not write over/);
    expect(() => store.add({ title: "Linked" })).toThrow(/already an entry|could not be read/);
    expect(fs.readFileSync(outside, "utf-8")).toBe(ENTRY);
    const real = folder();
    fs.writeFileSync(path.join(real, "good.md"), ENTRY);
    const root = folder();
    fs.symlinkSync(real, path.join(root, "reference"));
    const viaLink = new ReferenceStore(path.join(root, "reference"), "project");
    expect(viaLink.list()).toEqual([]);
    expect(() => viaLink.add({ title: "New" })).toThrow(/link/);
    expect(fs.readdirSync(real)).toEqual(["good.md"]);
  });

  it("adds starters once, by slug", () => {
    const dir = folder();
    const store = new ReferenceStore(dir, "project");
    store.add({ title: "Mine", slug: REFERENCE_STARTERS[0]?.slug ?? "mine" });
    const fresh = REFERENCE_STARTERS.filter((s) => s.slug).length;
    const added = store.addStarters(REFERENCE_STARTERS);
    expect(added).toBe(Math.max(0, fresh - 1));
    expect(store.addStarters(REFERENCE_STARTERS)).toBe(0);
    if (REFERENCE_STARTERS[0]) expect(store.get(REFERENCE_STARTERS[0].slug!)!.title).toBe("Mine");
  });

  it("a project entry wins over a hub entry with the same slug, and the hub's is kept, flagged", () => {
    const p = new ReferenceStore(folder(), "project");
    const h = new ReferenceStore(folder(), "hub");
    h.add({ title: "Shared", slug: "same" });
    h.add({ title: "Only hub", slug: "only-hub" });
    p.add({ title: "Mine", slug: "same" });
    const list = mergedList(p, h);
    expect(list.map((e) => [e.slug, e.scope, !!e.overridesHub, !!e.overridden])).toEqual([
      ["same", "project", true, false],
      ["only-hub", "hub", false, false],
      ["same", "hub", false, true],
    ]);
  });
});

describe("the project routes", () => {
  it("make, read, change and delete an entry; the list shows no body", async () => {
    const dir = demoDir();
    const c = client(dir);
    const made = await ok(c.post("/api/reference", { title: "Entity Trap", kind: "anti-pattern", summary: "Tables as services." }));
    expect(made.slug).toBe("entity-trap");
    expect(fs.existsSync(path.join(referencePath(dir), "entity-trap.md"))).toBe(true);
    const list = await ok(c.get("/api/reference"));
    expect(list).toMatchObject({ canEdit: true, canEditHub: false, inHub: false });
    expect(list.entries[0]).toMatchObject({ slug: "entity-trap", summary: "Tables as services.", scope: "project" });
    expect(list.entries[0].signs).toBeUndefined();
    await ok(c.put("/api/reference/entity-trap", { signs: "One service per table." }));
    expect((await ok(c.get("/api/reference/entity-trap"))).signs).toBe("One service per table.");
    expect((await c.post("/api/reference", { title: "Entity Trap" })).status).toBe(422);
    expect((await c.put("/api/reference/nope", { title: "x" })).status).toBe(404);
    expect((await c.get("/api/reference/nope")).status).toBe(404);
    await ok(c.delete("/api/reference/entity-trap"));
    expect((await ok(c.get("/api/reference"))).entries).toEqual([]);
    const s = await ok(c.post("/api/reference/starters"));
    expect(s.starters.added).toBe(s.starters.total);
  });

  it("a read-only server refuses edits", async () => {
    const c = client(demoDir(), { readOnly: true });
    const r = await c.post("/api/reference", { title: "X" });
    expect(r.status).toBe(403);
    expect(r.text).toMatch(/read-only/);
    expect((await ok(c.get("/api/reference"))).canEdit).toBe(false);
  });

  it("a person without `reference` reads but is refused edits; an architect edits", async () => {
    const c = client(demoDir(), { users: true });
    const arch = await c.as("architect");
    await ok(arch.post("/api/reference", { title: "Entity Trap" }));
    for (const name of ["engineer", "viewer"]) {
      const p = await c.as(name);
      const list = await ok(p.get("/api/reference"));
      expect(list.entries).toHaveLength(1);
      expect(list.canEdit).toBe(false);
      expect((await p.post("/api/reference", { title: "Other" })).status).toBe(403);
      expect((await p.put("/api/reference/entity-trap", { summary: "x" })).status).toBe(403);
      expect((await p.delete("/api/reference/entity-trap")).status).toBe(403);
      expect((await p.post("/api/reference/starters")).status).toBe(403);
    }
    expect((await c.get("/api/reference")).status).toBe(401);
  });
});

describe("a hub", () => {
  const hub = (users = false) => {
    const dir = tmpDir();
    copyDemoHub(dir);
    if (users) writeTestUsers(dir);
    return { dir, c: new Client("", {}, createHubApp(dir).app) };
  };

  it("a project shows the hub's notes with its own over them; hub routes edit the hub folder", async () => {
    const { dir, c } = hub();
    await ok(c.post("/api/hub/reference", { title: "Shared", slug: "same", summary: "from the hub" }));
    await ok(c.post("/api/hub/reference", { title: "Hub only", slug: "hub-only" }));
    expect(fs.existsSync(path.join(dir, "reference", "same.md"))).toBe(true);
    const proj = new Client("", {}, (c as Client).app, { "X-DP-Project": "payments" });
    await ok(proj.post("/api/reference", { title: "Mine", slug: "same" }));
    const list = await ok(proj.get("/api/reference"));
    expect(list.inHub).toBe(true);
    expect(list.entries.map((e: any) => [e.slug, e.scope, !!e.overridesHub, !!e.overridden])).toEqual([
      ["same", "project", true, false],
      ["hub-only", "hub", false, false],
      ["same", "hub", false, true],
    ]);
    expect((await ok(proj.get("/api/reference/same"))).title).toBe("Mine");
    expect((await ok(proj.get("/api/reference/hub-only"))).scope).toBe("hub");
    // the project cannot change the hub's entry
    expect((await proj.delete("/api/reference/hub-only")).status).toBe(404);
    const hubList = await ok(c.get("/api/hub/reference"));
    expect(hubList.entries.map((e: any) => e.slug).sort()).toEqual(["hub-only", "same"]);
    await ok(c.delete("/api/hub/reference/hub-only"));
    expect((await c.get("/api/hub/reference/hub-only")).status).toBe(404);
  });

  it("find (GET /api/find, /find) searches the project's notes and the hub's, the project's entry over the hub's of the same slug", async () => {
    const { c } = hub();
    await ok(c.post("/api/hub/reference", { title: "Big Ball of Mud", slug: "mud", summary: "Zebrafish everywhere, from the hub." }));
    await ok(c.post("/api/hub/reference", { title: "Hub mud", slug: "same", summary: "zebrafish hub version" }));
    const proj = new Client("", {}, (c as Client).app, { "X-DP-Project": "payments" });
    await ok(proj.post("/api/reference", { title: "Project mud", slug: "same", summary: "zebrafish project version" }));
    const hits = (await ok(proj.get("/api/find?q=zebrafish"))).hits.filter((h: any) => h.kind === "reference");
    expect(hits.map((h: any) => [h.id, h.title]).sort()).toEqual([
      ["mud", "Big Ball of Mud"],
      ["same", "Project mud"],
    ]);
    expect(hits.every((h: any) => h.target === undefined)).toBe(true);
    const cmd = await ok(proj.get(`/api/bmo/command?line=${encodeURIComponent("/find zebrafish")}`));
    expect(cmd.class).toBe("computed");
    expect(cmd.lines.map((l: any) => l.text)).toContainEqual(expect.stringMatching(/^reference mud: Big Ball of Mud/));
  });

  it("anyone who can open a project reads; changes need hub.admin", async () => {
    const { c } = hub(true);
    const arch = await c.as("architect");
    await ok(arch.post("/api/hub/reference", { title: "Shared" }));
    const eng = await c.as("engineer");
    const list = await ok(eng.get("/api/hub/reference"));
    expect(list.entries).toHaveLength(1);
    expect(list.canEdit).toBe(false);
    expect((await eng.post("/api/hub/reference", { title: "Other" })).status).toBe(403);
    expect((await eng.put("/api/hub/reference/shared", { summary: "x" })).status).toBe(403);
    expect((await eng.delete("/api/hub/reference/shared")).status).toBe(403);
    expect((await eng.post("/api/hub/reference/starters")).status).toBe(403);
    expect((await c.get("/api/hub/reference")).status).toBe(401);
  });

  it("the project route reads the hub's entry of the same slug with ?scope=hub; copy-from-hub keeps the file as it is", async () => {
    const { dir, c } = hub();
    const text = "---\nkind: pattern\ntags: [x]\nmystery: kept\n---\n\n# Shared\n\nBefore.\n\n## Summary\nFrom the hub.\n\n## My thoughts\nUnknown section.\n";
    fs.mkdirSync(path.join(dir, "reference"), { recursive: true });
    fs.writeFileSync(path.join(dir, "reference", "same.md"), text);
    const proj = new Client("", {}, (c as Client).app, { "X-DP-Project": "payments" });
    expect((await proj.post("/api/reference/same/copy-from-hub", {})).status).toBe(200);
    expect(fs.readFileSync(path.join(referencePath(path.join(dir, "payments")), "same.md"), "utf-8")).toBe(text);
    await ok(proj.put("/api/reference/same", { summary: "Mine." }));
    expect((await ok(proj.get("/api/reference/same"))).summary).toBe("Mine.");
    expect((await ok(proj.get("/api/reference/same?scope=hub"))).summary).toBe("From the hub.");
    expect((await ok(proj.get("/api/reference/same?scope=project"))).scope).toBe("project");
    expect((await proj.get("/api/reference/nope?scope=hub")).status).toBe(404);
    expect((await proj.get("/api/reference/same?scope=x")).status).toBe(422);
    // already there, or no such hub entry
    expect((await proj.post("/api/reference/same/copy-from-hub", {})).status).toBe(422);
    expect((await proj.post("/api/reference/nope/copy-from-hub", {})).status).toBe(404);
  });

  it("copy-from-hub is refused outside a hub", async () => {
    const c = client(demoDir());
    expect((await c.post("/api/reference/x/copy-from-hub", {})).status).toBe(409);
  });

  it("the hub routes do not exist in a single project", async () => {
    const c = client(demoDir());
    expect((await c.get("/api/hub/reference")).status).toBe(404);
  });

  it("a read-only hub refuses hub-wide edits", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const c = new Client("", {}, createHubApp(dir, { readOnly: true }).app);
    const r = await c.post("/api/hub/reference", { title: "X" });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(fs.existsSync(path.join(dir, "reference"))).toBe(false);
  });
});
