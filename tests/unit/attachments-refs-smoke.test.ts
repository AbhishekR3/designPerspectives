/** Wave 16a smoke test of attachment references: an element's files through the route (add, remove, undo), a decision's Attachments section read and written byte for byte, a comment with a file, a file only a draft uses kept from removal, remove-unused removing only what nothing uses, and the three-way merge of dp.attachments. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDecision, serializeDecision } from "../../src/core/decisions.js";
import { AttachmentStore, attachmentsPath } from "../../src/core/attachments.js";
import { acceptRoles, presetRoles, rolesPath, serializeRoles } from "../../src/core/roles.js";
import { checkProject } from "../../src/core/cliReports.js";
import { Project } from "../../src/core/project.js";
import { attachmentRefsIn } from "../../src/shared/markdown.js";
import { client, demoDir, element, ok } from "./helpers.js";
import { ageStoredFiles } from "./attachmentFiles.js";

/** A 1x1 PNG, and a second, different file. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const TEXT = "Notes from the workshop.\n";
const H = "ab".repeat(32);

describe("attachment references (smoke)", () => {
  it("attaches a stored file and a local path to an element, takes one off, and undoes", async () => {
    const dir = demoDir();
    const c = client(dir);
    const up = await ok(c.upload(PNG, "whiteboard.png"));

    const missing = await c.post("/api/elements/atm/attachments", { add: [{ hash: H, name: "x.png" }] });
    expect(missing.status).toBe(422);
    expect(missing.json().detail).toBe("That file is not stored in this project: upload it first.");
    const relative = await c.post("/api/elements/atm/attachments", { add: [{ local: "specs/design.pdf" }] });
    expect(relative.status).toBe(422);

    const a = await ok(c.post("/api/elements/atm/attachments", { add: [{ hash: up.hash, name: "whiteboard.png", by: "Mallory", size: 1 }, { local: "~/specs/design.pdf" }] }));
    expect(a.attachments).toEqual([
      { hash: up.hash, name: "whiteboard.png", type: "png", size: PNG.length, by: expect.any(String), at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) },
      { local: "~/specs/design.pdf", name: "design.pdf", by: a.attachments[0].by, at: a.attachments[0].at },
    ]);
    expect(a.attachments[0].by).not.toBe("Mallory");
    expect((await element(c, "atm")).attachments).toEqual(a.attachments);
    const raw = JSON.parse(fs.readFileSync(path.join(dir, "architecture", "workspace.json"), "utf-8"));
    const atm = raw.model.softwareSystems.find((s: { id: string }) => s.id === "atm");
    expect(Object.keys(JSON.parse(atm.properties["dp.attachments"])[0])).toEqual(["hash", "name", "type", "size", "by", "at"]);

    // The same file again keeps the first entry; a remove by hash takes it off; undo brings it back.
    expect((await ok(c.post("/api/elements/atm/attachments", { add: [{ hash: up.hash, name: "other.png" }] }))).attachments).toEqual(a.attachments);
    expect((await ok(c.post("/api/elements/atm/attachments", { remove: [up.hash] }))).attachments.map((x: { name: string }) => x.name)).toEqual(["design.pdf"]);
    await ok(c.post("/api/undo"));
    expect((await element(c, "atm")).attachments).toEqual(a.attachments);

    // A diagram holds its own; a connector diagram has no view to hold any.
    const d = await ok(c.post("/api/diagrams/containers-internet-banking-system/attachments", { add: [{ hash: up.hash, name: "photo.png" }] }));
    expect(d.attachments).toHaveLength(1);
    expect((await ok(c.get("/api/diagrams/containers-internet-banking-system"))).attachments).toEqual(d.attachments);
    const conn = await c.post("/api/diagrams/connector-personal-banking-customer--atm/attachments", { add: [{ hash: up.hash, name: "photo.png" }] });
    expect(conn.status).toBe(422);
    expect(conn.json().detail).toBe("A connector diagram cannot hold data of its own: use the relationship instead.");
  });

  it("reads and writes a decision's Attachments section byte for byte, and keeps one it cannot read as written", () => {
    const text = [
      "---",
      "status: accepted",
      "kind: choice",
      "date: 2026-12-19",
      "---",
      "",
      "# Use a queue",
      "",
      "## Context",
      "",
      `See ![the board](attachment:${H}).`,
      "",
      "## Decision",
      "",
      "Use a queue.",
      "",
      "## Attachments",
      "",
      `- [board \\] v2.png](attachment:${H}) — png, 48213 bytes, Smith, J., 2026-12-19T10:00:00.000Z`,
      "- [design.pdf](local:~/specs/design (1).pdf) — Alice, 2026-12-19T10:00:00.000Z",
      "",
    ].join("\n");
    const d = parseDecision("0009-use-a-queue.md", text);
    expect(d.error).toBeUndefined();
    expect(d.attachments).toEqual([
      { hash: H, name: "board ] v2.png", type: "png", size: 48213, by: "Smith, J.", at: "2026-12-19T10:00:00.000Z" },
      { local: "~/specs/design (1).pdf", name: "design.pdf", by: "Alice", at: "2026-12-19T10:00:00.000Z" },
    ]);
    expect(serializeDecision(d)).toBe(text);
    expect(attachmentRefsIn(d.context)).toEqual([H]);

    // A line dp does not know (here: a size with a leading zero) keeps the whole section as written.
    const odd = text.replace("48213 bytes", "048213 bytes");
    const o = parseDecision("0009-use-a-queue.md", odd);
    expect(o.attachments).toBeUndefined();
    expect(o.extra.map((s) => s.heading)).toEqual(["Attachments"]);
    expect(serializeDecision(o)).toBe(odd);

    // A decision without attachments has no section and no field.
    const plain = parseDecision("0001-x.md", "---\nstatus: proposed\nkind: choice\ndate: 2026-12-19\n---\n\n# X\n\n## Context\n\n## Decision\n");
    expect("attachments" in plain).toBe(false);
  });

  it("attaches files to a decision through PUT, and to a comment and a reply", async () => {
    const dir = demoDir();
    const c = client(dir);
    const up = await ok(c.upload(PNG, "board.png"));
    await ok(c.put("/api/decisions/0001", { attachments: { add: [{ hash: up.hash, name: "board.png" }] } }));
    const file = fs.readdirSync(path.join(dir, "architecture", "decisions")).find((f) => f.startsWith("0001-"))!;
    const md = fs.readFileSync(path.join(dir, "architecture", "decisions", file), "utf-8");
    expect(md).toMatch(new RegExp(`## Attachments\\n\\n- \\[board\\.png\\]\\(attachment:${up.hash}\\) — png, ${PNG.length} bytes, .+, \\d{4}-\\d{2}-\\d{2}T[^ ,]+\\n`));

    const t = await ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: "atm" }, text: "Photo of the board.", attachments: { add: [{ hash: up.hash, name: "board.png" }] } }));
    expect(t.attachments).toEqual([expect.objectContaining({ hash: up.hash, name: "board.png", type: "png" })]);
    const r = await ok(c.post(`/api/comments/${t.id}/replies`, { text: "And the spec.", attachments: { add: [{ local: "/tmp/spec.pdf" }] } }));
    expect(r.replies[0].attachments).toEqual([expect.objectContaining({ local: "/tmp/spec.pdf", name: "spec.pdf" })]);
    const onDisk = JSON.parse(fs.readFileSync(path.join(dir, "architecture", "comments", `${t.id}.json`), "utf-8"));
    expect(Object.keys(onDisk)).toEqual(["id", "kind", "target", "author", "at", "text", "attachments", "status", "replies"]);
    const p = await ok(c.patch(`/api/comments/${t.id}`, { attachments: { remove: [up.hash] } }));
    expect(p.attachments).toBeUndefined();
    const tooMany = await c.post("/api/comments", {
      kind: "comment",
      target: { type: "element", id: "atm" },
      text: "x",
      attachments: { add: Array.from({ length: 11 }, (_, i) => ({ local: `/tmp/f${i}.txt` })) },
    });
    expect(tooMany.status).toBe(422);
    expect(tooMany.json().detail).toBe("A comment can hold at most 10 attachments. Take one off first.");
  });

  it("keeps a file only a draft uses, and remove-unused removes only files nothing uses", async () => {
    const dir = demoDir();
    const c = client(dir);
    const used = await ok(c.upload(PNG, "used.png"));
    const unused = await ok(c.upload(TEXT, "notes.txt"));
    ageStoredFiles(dir); // past the day of grace a file just uploaded has
    const { id } = await ok(c.post("/api/drafts", { title: "Photos" }));
    await ok(c.at(`draft:${id}`).post("/api/elements/atm/attachments", { add: [{ hash: used.hash, name: "used.png" }] }));

    const usage = await ok(c.get("/api/attachments"));
    expect(usage.unused).toEqual([unused.hash]);
    expect(usage.missing).toEqual([]);
    expect((await c.delete(`/api/attachments/${used.hash}`)).status).toBe(422);

    const check = checkProject(new Project(dir));
    expect(check.warnings.some((w) => w.startsWith("1 stored attachment is not used by anything") && w.includes(unused.hash))).toBe(true);

    expect(await ok(c.post("/api/attachments/remove-unused"))).toEqual({ removed: [unused.hash] });
    expect(fs.readdirSync(attachmentsPath(dir))).toEqual([`${used.hash}.png`]);

    // A note's Markdown counts as a reference; a file nobody stores is reported missing.
    await ok(c.patch("/api/elements/atm", { notes: `![sketch](attachment:${H})` }));
    expect((await ok(c.get("/api/attachments"))).missing).toEqual([H]);
    expect(checkProject(new Project(dir)).warnings.some((w) => w.startsWith(`The attached file ${H} is not in architecture/attachments/`) && w.includes('The notes of "ATM"'))).toBe(true);
  });

  it("needs `attach` to attach a stored file but not a local path, and dp check says when no role holds it", async () => {
    const dir = demoDir();
    const roles = presetRoles().map((r) => ({ ...r, permissions: r.permissions.filter((p) => p !== "attach") }));
    fs.writeFileSync(rolesPath(dir), serializeRoles(roles));
    acceptRoles(dir, null);
    const stored = await new AttachmentStore(attachmentsPath(dir)).put(PNG, "a.png");
    const arch = await client(dir, { users: true }).as("architect");
    const refused = await arch.post("/api/elements/atm/attachments", { add: [{ hash: stored.hash, name: "a.png" }] });
    expect(refused.status).toBe(403);
    expect(refused.text).toContain("attach");
    const comment = await arch.post("/api/comments", { kind: "comment", target: { type: "element", id: "atm" }, text: "x", attachments: { add: [{ hash: stored.hash, name: "a.png" }] } });
    expect(comment.status).toBe(403);
    const local = await ok(arch.post("/api/elements/atm/attachments", { add: [{ local: "/srv/specs/a.pdf" }] }));
    expect(local.attachments).toEqual([expect.objectContaining({ local: "/srv/specs/a.pdf", by: "architect" })]);
    expect(checkProject(new Project(dir)).infos).toContain(
      "No role in this project holds `attach`, so nobody can attach files. A person with `people.manage` can add it to a role on the People and permissions page.",
    );
  });

  it("merges one side's attachments, and refuses both sides attaching to the same object", async () => {
    const dir = demoDir();
    const c = client(dir);
    const a = await ok(c.upload(PNG, "a.png"));
    const b = await ok(c.upload(TEXT, "b.txt"));
    const { id } = await ok(c.post("/api/drafts", { title: "Files" }));
    const draft = c.at(`draft:${id}`);
    await ok(draft.post("/api/elements/atm/attachments", { add: [{ hash: a.hash, name: "a.png" }] }));
    const clean = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(clean.conflicts).toEqual([]);
    expect(clean.changes.elements.find((e: { id: string }) => e.id === "atm").fields.map((f: { label: string }) => f.label)).toEqual(["Attachments"]);

    await ok(c.post("/api/elements/atm/attachments", { add: [{ hash: b.hash, name: "b.txt" }] }));
    const both = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(both.conflicts.length).toBeGreaterThan(0);
  });
});
