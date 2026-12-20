/** Wave 16a attachment references as model data: the change list and `dp diff` say "Attachments", a three-way merge and undo carry them, a decision's Attachments section round trips byte for byte, drafts never copy the store, discarding a draft leaves files `dp check` reports as unused, files only a draft or an undo step uses are kept, and the check's warnings and info. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { acceptRoles, presetRoles, rolesPath, serializeRoles } from "../../src/core/roles.js";
import { attachmentsPath, MAX_PROJECT_BYTES } from "../../src/core/attachments.js";
import { checkProject, diffMarkdown } from "../../src/core/cliReports.js";
import { parseDecision, serializeDecision } from "../../src/core/decisions.js";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { Project } from "../../src/core/project.js";
import { client, demoDir, element, ok, type Client } from "./helpers.js";
import { ageStoredFiles, PNG } from "./attachmentFiles.js";

const H = "ab".repeat(32);
const TEXT = "Notes from the workshop.\n";
const snap = (dir: string): Snapshot => {
  const p = new Project(dir);
  return { workspace: structuredClone(p.workspace), sidecar: structuredClone(p.sidecar), decisions: structuredClone(p.decisions) };
};
const md = (before: Snapshot, after: Snapshot) => diffMarkdown(diffModels(before, after, "main"), before, after, "before", "after");
async function stored(c: Client, bytes: Buffer | string, name: string): Promise<string> {
  return (await ok(c.upload(bytes, name))).hash;
}

describe("the change list and dp diff", () => {
  it("name the field `Attachments` for an element, a relationship, a decision and a diagram", async () => {
    const dir = demoDir();
    const c = client(dir);
    const hash = await stored(c, PNG, "board.png");
    const before = snap(dir);
    const rel = (await ok(c.get("/api/state"))).relationships[0].id;
    await ok(c.post("/api/elements/atm/attachments", { add: [{ hash, name: "board.png" }] }));
    await ok(c.post(`/api/relationships/${rel}/attachments`, { add: [{ local: "~/a/spec.pdf" }] }));
    await ok(c.post("/api/diagrams/landscape/attachments", { add: [{ hash, name: "view.png" }] }));
    await ok(c.put("/api/decisions/0001", { attachments: { add: [{ hash, name: "d.png" }] } }));
    const cs = diffModels(before, snap(dir), "main");
    expect(cs.elements.find((e) => e.id === "atm")!.fields.map((f) => f.label)).toEqual(["Attachments"]);
    expect(cs.relationships.find((r) => r.id === rel)!.fields.map((f) => f.label)).toEqual(["Attachments"]);
    expect(cs.decisions.find((d) => d.id.includes("0001"))!.fields.map((f) => f.label)).toContain("Attachments");
    const diagram = cs.settings.find((s) => s.kind === "diagram");
    expect(diagram?.fields.map((f) => f.label)).toEqual(["Attachments"]);
    const text = md(before, snap(dir));
    expect(text).toMatch(/\| Changed \| .*\| ATM \| .*\| Attachments \|/);
    expect(text).toMatch(/### Relationships[^#]*Attachments/);
    expect(text).toMatch(/### Decisions[^#]*Attachments/);
    expect(text).toMatch(/### Diagrams[^#]*Attachments/);
    // Before and after: the names, not the raw entries (no local path, no by, no hash).
    expect(text).toContain("| ATM | Attachments | none | board.png |");
    expect(text).not.toContain("by");
  });

  it("show in the draft change list too, and removing a file is a change", async () => {
    const dir = demoDir();
    const c = client(dir);
    const hash = await stored(c, PNG, "board.png");
    await ok(c.post("/api/elements/atm/attachments", { add: [{ hash, name: "board.png" }] }));
    const { id } = await ok(c.post("/api/drafts", { title: "Photos" }));
    const d = c.at(`draft:${id}`, "base");
    await ok(d.post("/api/elements/atm/attachments", { remove: [hash] }));
    const changes = await ok(d.get("/api/changes"));
    expect(changes.elements.find((e: { id: string }) => e.id === "atm").fields.map((f: { label: string }) => f.label)).toEqual(["Attachments"]);
    expect(changes.summary.changed).toBeGreaterThan(0);
  });
});

describe("merge and undo", () => {
  it("one side adding an attachment applies cleanly, and the model has it afterwards; undo takes it off, redo puts it back", async () => {
    const dir = demoDir();
    const c = client(dir);
    const hash = await stored(c, PNG, "board.png");
    const { id } = await ok(c.post("/api/drafts", { title: "Photos" }));
    await ok(c.at(`draft:${id}`).post("/api/elements/atm/attachments", { add: [{ hash, name: "board.png" }] }));
    // Main changes something else meanwhile: still clean.
    await ok(c.patch("/api/elements/database", { owner: "Data team" }));
    const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(preview.conflicts).toEqual([]);
    await ok(c.post(`/api/drafts/${id}/apply`));
    expect((await element(c, "atm")).attachments).toEqual([expect.objectContaining({ hash, name: "board.png" })]);
    await ok(c.post("/api/undo"));
    expect((await element(c, "atm")).attachments ?? []).toEqual([]);
    await ok(c.post("/api/redo"));
    expect((await element(c, "atm")).attachments).toHaveLength(1);
  });

  it("both sides changing the attachments of the same object conflict, and applying is refused", async () => {
    const dir = demoDir();
    const c = client(dir);
    const a = await stored(c, PNG, "a.png");
    const b = await stored(c, TEXT, "b.txt");
    const { id } = await ok(c.post("/api/drafts", { title: "Both" }));
    await ok(c.at(`draft:${id}`).post("/api/elements/atm/attachments", { add: [{ hash: a, name: "a.png" }] }));
    await ok(c.post("/api/elements/atm/attachments", { add: [{ hash: b, name: "b.txt" }] }));
    const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(preview.conflicts.length).toBeGreaterThan(0);
    expect((await c.post(`/api/drafts/${id}/apply`)).status).toBe(409);
  });

  it("an attachment change of a diagram and a decision undoes one step at a time", async () => {
    const dir = demoDir();
    const c = client(dir);
    const hash = await stored(c, PNG, "board.png");
    await ok(c.post("/api/diagrams/landscape/attachments", { add: [{ hash, name: "v.png" }] }));
    await ok(c.put("/api/decisions/0001", { attachments: { add: [{ hash, name: "d.png" }] } }));
    expect((await ok(c.get("/api/diagrams/landscape"))).attachments).toHaveLength(1);
    await ok(c.post("/api/undo"));
    const decs = path.join(dir, "architecture", "decisions");
    const f = fs.readdirSync(decs).find((n) => n.startsWith("0001-"))!;
    expect(fs.readFileSync(path.join(decs, f), "utf-8")).not.toContain("## Attachments");
    await ok(c.post("/api/undo"));
    expect((await ok(c.get("/api/diagrams/landscape"))).attachments ?? []).toEqual([]);
  });
});

describe("a decision's Attachments section", () => {
  const head = ["---", "status: accepted", "kind: choice", "date: 2026-12-19", "---", "", "# Use a queue", "", "## Context", "", "Why.", "", "## Decision", "", "Use a queue.", ""];
  const file = (lines: string[]) => [...head, "## Attachments", "", ...lines, ""].join("\n");

  it("round trips byte for byte with awkward names (], [, parentheses, commas in by)", () => {
    const lines = [
      `- [a \\] b.png](attachment:${H}) — png, 10 bytes, Smith, J., 2026-12-19T10:00:00.000Z`,
      `- [(paren) [x\\].pdf](attachment:${"cd".repeat(32)}) — pdf, 2048 bytes, Lee (QA), Kim, 2026-12-19T10:00:00.000Z`,
      "- [plan (v2) [final\\].pdf](local:~/Documents/plan (v2) [final].pdf) — Alice, Bob, 2026-12-19T10:00:00.000Z",
      "- [x](local:/srv/a b/c.pdf) — A, 2026-12-19T10:00:00.000Z",
    ];
    const text = file(lines);
    const d = parseDecision("0009-use-a-queue.md", text);
    expect(d.error).toBeUndefined();
    expect(d.attachments).toHaveLength(4);
    expect(d.attachments![0]).toMatchObject({ name: "a ] b.png", by: "Smith, J." });
    expect(d.attachments![1]).toMatchObject({ name: "(paren) [x].pdf", by: "Lee (QA), Kim" });
    expect(d.attachments![2]).toMatchObject({ local: "~/Documents/plan (v2) [final].pdf", by: "Alice, Bob" });
    expect(d.attachments![2]).toMatchObject({ name: "plan (v2) [final].pdf" });
    expect(serializeDecision(d)).toBe(text);
    // A backslash in a name is never written (a name holds no path); written by hand, the section stays as text.
    const byHand = file([`- [a\\\\b.png](attachment:${H}) — png, 10 bytes, Smith, 2026-12-19T10:00:00.000Z`]);
    expect(parseDecision("0009-use-a-queue.md", byHand).attachments).toBeUndefined();
    expect(serializeDecision(parseDecision("0009-use-a-queue.md", byHand))).toBe(byHand);
  });

  it("a section that does not parse stays as text, byte for byte, and refuses a change", async () => {
    const dir = demoDir();
    const c = client(dir);
    const dec = fs.readdirSync(path.join(dir, "architecture", "decisions")).find((f) => f.startsWith("0001-"))!;
    const fp = path.join(dir, "architecture", "decisions", dec);
    const original = fs.readFileSync(fp, "utf-8");
    const odd = `${original.trimEnd()}\n\n## Attachments\n\nSee the board, it is on the wall.\n- [x](attachment:${H}) — png, 1 bytes, me, nowhen\n`;
    fs.writeFileSync(fp, odd);
    const parsed = parseDecision(dec, odd);
    expect(parsed.attachments).toBeUndefined();
    expect(serializeDecision(parsed)).toBe(odd);
    const hash = await stored(c, PNG, "a.png");
    const r = await c.put("/api/decisions/0001", { attachments: { add: [{ hash, name: "a.png" }] } });
    expect(r.status).toBe(422);
    expect(r.json().detail).toMatch(/cannot read/);
    expect(fs.readFileSync(fp, "utf-8")).toBe(odd);
    // An unrelated edit keeps the section as it was.
    await ok(c.put("/api/decisions/0001", { context: "A new context." }));
    expect(fs.readFileSync(fp, "utf-8")).toContain("See the board, it is on the wall.");
  });

  it("old decisions and models without attachments are written back byte for byte", async () => {
    const dir = demoDir();
    const decs = path.join(dir, "architecture", "decisions");
    for (const f of fs.readdirSync(decs)) {
      const text = fs.readFileSync(path.join(decs, f), "utf-8");
      expect(serializeDecision(parseDecision(f, text)), f).toBe(text);
    }
    const c = client(dir);
    await ok(c.patch("/api/elements/database", { owner: "Data team" }));
    for (const f of ["workspace.json", "designperspectives.json"]) expect(fs.readFileSync(path.join(dir, "architecture", f), "utf-8"), f).not.toMatch(/attachments/i);
    for (const f of fs.readdirSync(decs)) expect(fs.readFileSync(path.join(decs, f), "utf-8"), f).not.toMatch(/## Attachments/);
    expect(fs.existsSync(attachmentsPath(dir))).toBe(false);
  });
});

describe("drafts and the store", () => {
  it("creating a draft does not copy the store, and discarding one leaves the files, which dp check reports as unused", async () => {
    const dir = demoDir();
    const c = client(dir);
    const hash = await stored(c, PNG, "board.png");
    ageStoredFiles(dir); // past the day of grace a file just uploaded has: only then can it count as unused
    const { id } = await ok(c.post("/api/drafts", { title: "Photos" }));
    const folder = path.join(dir, "architecture", "drafts", id);
    expect(
      fs
        .readdirSync(folder, { recursive: true })
        .map(String)
        .filter((f) => /attachments|\.png/.test(f)),
    ).toEqual([]);
    await ok(c.at(`draft:${id}`).post("/api/elements/atm/attachments", { add: [{ hash, name: "board.png" }] }));
    expect(
      fs
        .readdirSync(folder, { recursive: true })
        .map(String)
        .filter((f) => /\.png$/.test(f)),
    ).toEqual([]);
    expect((await ok(c.get("/api/attachments"))).unused).toEqual([]);

    await ok(c.delete(`/api/drafts/${id}`));
    expect(fs.existsSync(path.join(attachmentsPath(dir), `${hash}.png`))).toBe(true);
    expect((await ok(c.get("/api/attachments"))).unused).toEqual([hash]);
    const warn = checkProject(new Project(dir)).warnings.find((w) => w.includes("is not used by anything"));
    expect(warn).toContain(hash);
  });

  it("remove-unused keeps a file only a draft uses, a file only an undo step holds, and a file only a comment or a note uses", async () => {
    const dir = demoDir();
    const c = client(dir);
    const inDraft = await stored(c, PNG, "d.png");
    const inUndo = await stored(c, TEXT, "u.txt");
    const inComment = await stored(c, "a comment's file", "c.txt");
    const inNote = await stored(c, "a note's file", "n.txt");
    const loose = await stored(c, "nobody's file", "x.txt");
    const { id } = await ok(c.post("/api/drafts", { title: "D" }));
    await ok(c.at(`draft:${id}`).post("/api/elements/atm/attachments", { add: [{ hash: inDraft, name: "d.png" }] }));
    await ok(c.post("/api/elements/atm/attachments", { add: [{ hash: inUndo, name: "u.txt" }] }));
    await ok(c.post("/api/elements/atm/attachments", { remove: [inUndo] }));
    await ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: "atm" }, text: "x", attachments: { add: [{ hash: inComment, name: "c.txt" }] } }));
    await ok(c.patch("/api/elements/database", { notes: `see [the file](attachment:${inNote})` }));
    ageStoredFiles(dir); // past the day of grace a file just uploaded has
    // The undo step still holds `inUndo`, so it is not unused.
    expect((await ok(c.get("/api/attachments"))).unused).toEqual([loose]);
    const removed = (await ok(c.post("/api/attachments/remove-unused"))).removed as string[];
    // The undo step still holds `inUndo`: an undo must never bring back a reference to a removed file.
    expect(removed).toEqual([loose]);
    await ok(c.post("/api/undo")); // the note
    await ok(c.post("/api/undo")); // the removal of inUndo from the ATM
    expect((await element(c, "atm")).attachments).toEqual([expect.objectContaining({ hash: inUndo })]);
    for (const h of [inDraft, inComment]) expect(fs.existsSync(path.join(attachmentsPath(dir), `${h}.${h === inDraft ? "png" : "txt"}`))).toBe(true);
    expect(fs.existsSync(path.join(attachmentsPath(dir), `${inUndo}.txt`))).toBe(true);
  });
});

describe("dp check", () => {
  it("warns about a store near its cap, with the size", () => {
    const dir = demoDir();
    const folder = attachmentsPath(dir);
    fs.mkdirSync(folder, { recursive: true });
    const f = path.join(folder, `${"ef".repeat(32)}.pdf`);
    fs.writeFileSync(f, "");
    fs.truncateSync(f, Math.ceil(0.8 * MAX_PROJECT_BYTES));
    ageStoredFiles(dir); // a file put there today is not called unused yet
    const w = checkProject(new Project(dir)).warnings;
    expect(w.some((x) => /at or above 80% of the 500\.0 MB/.test(x))).toBe(true);
    expect(w.some((x) => x.includes("is not used by anything"))).toBe(true);
    fs.truncateSync(f, Math.floor(0.8 * MAX_PROJECT_BYTES) - 10);
    expect(checkProject(new Project(dir)).warnings.some((x) => /at or above 80%/.test(x))).toBe(false);
  });

  it("warns about a file that is referred to and not stored, and not about one that is stored", async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.patch("/api/elements/atm", { notes: `![sketch](attachment:${H})` }));
    const w = checkProject(new Project(dir)).warnings;
    expect(w.filter((x) => x.includes(H))).toHaveLength(1);
    expect(w.find((x) => x.includes(H))).toContain("is not in architecture/attachments/");
  });

  it("says `no role holds attach` only when accepted roles exist and none holds it", () => {
    const info = "No role in this project holds `attach`";
    const dir = demoDir();
    expect(checkProject(new Project(dir)).infos.some((i) => i.startsWith(info))).toBe(false); // no roles file: the presets
    const without = presetRoles().map((r) => ({ ...r, permissions: r.permissions.filter((p) => p !== "attach") }));
    fs.writeFileSync(rolesPath(dir), serializeRoles(without));
    expect(checkProject(new Project(dir)).infos.some((i) => i.startsWith(info))).toBe(false); // written, not accepted: dp acts on nothing yet
    acceptRoles(dir, null);
    expect(checkProject(new Project(dir)).infos.some((i) => i.startsWith(info))).toBe(true);
    fs.writeFileSync(rolesPath(dir), serializeRoles(presetRoles()));
    acceptRoles(dir, null);
    expect(checkProject(new Project(dir)).infos.some((i) => i.startsWith(info))).toBe(false);
  });
});
