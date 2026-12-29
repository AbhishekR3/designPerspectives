/** Attached files in a static export (Wave 16a): listed by name, size and path in /state, /decisions, /comments and the diagrams, the files in it only with `--with attachments`, `--without local-paths`, the guard that lets a stored local path through in its own field only, and the report's row and count. */

import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatReport, readAnswers } from "../../src/export/exportReport.js";
import { localAttachmentNameOnly, mapLocalAttachments } from "../../src/export/snapshot.js";
import type { AttachmentRef, CommentList, Decision, Diagram } from "../../src/shared/types.js";
import { demoDir, ok } from "./helpers.js";
import { filesWith, runExport, smallProject, stateOf } from "./exportFixture.js";

const TEXT = "Plantedattachment-text: the runbook's own words, which leave only when asked for.\n";
const home = os.homedir();
const absolute = path.join(home, "specs", "plan.pdf");

type Result = Awaited<ReturnType<typeof runExport>>;
const heading = (r: Result["report"], h: string) => r.mayNotLeave.find((m) => m.heading === h)!;
const dataFiles = (files: Result["files"], needle: string) => filesWith(files, needle).filter((f) => !f.startsWith("assets/"));

/** smallProject with files attached to an element, a diagram, a decision, a comment thread and its reply. */
async function attachedProject() {
  const p = await smallProject();
  const { c, ids } = p;
  const up = await ok(c.upload(TEXT, "runbook.md"));
  await ok(c.post(`/api/elements/${ids.web}/attachments`, { add: [{ hash: up.hash, name: "runbook.md" }, { local: "~/specs/sketch.pdf" }, { local: absolute }] }));
  const diagram = `containers-${ids.shop}`;
  await ok(c.post(`/api/diagrams/${diagram}/attachments`, { add: [{ local: "~/specs/board.pdf" }] }));
  const dec = await ok(c.post("/api/decisions", { title: "Keep a runbook", attachments: { add: [{ hash: up.hash, name: "runbook.md" }, { local: "~/specs/decision-notes.txt" }] } }));
  const t = await ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: ids.api }, text: "See the photo.", attachments: { add: [{ hash: up.hash, name: "runbook.md" }] } }));
  await ok(c.post(`/api/comments/${t.id}/replies`, { text: "And the spec.", attachments: { add: [{ local: "~/specs/comment-spec.pdf" }] } }));
  return { ...p, hash: up.hash as string, diagram, decision: dec.id as string, thread: t.id as string };
}

const localsOf = (list: readonly AttachmentRef[] | undefined) => (list ?? []).flatMap((a) => ("local" in a ? [a.local] : []));

describe("attached files in a static export", () => {
  it("are listed by name, size and path in /state, /decisions, /comments and the diagrams; the files themselves are not in it", async () => {
    const p = await attachedProject();
    const { files, report } = await runExport(p.dir);
    const answers = readAnswers(files).answers;
    const web = stateOf(files).elements.find((e) => e.id === p.ids.web)!;
    expect(web.attachments.map((a) => a.name)).toEqual(["runbook.md", "sketch.pdf", "plan.pdf"]);
    expect(web.attachments[0]).toMatchObject({ hash: p.hash, type: "text", size: Buffer.byteLength(TEXT) });
    expect(localsOf(web.attachments)).toEqual(["~/specs/sketch.pdf", absolute]);
    expect(localsOf((answers.get(`/diagrams/${p.diagram}`) as Diagram).attachments)).toEqual(["~/specs/board.pdf"]);
    const d = (answers.get("/decisions") as Decision[]).find((x) => x.id === p.decision)!;
    expect(d.attachments!.map((a) => a.name)).toEqual(["runbook.md", "decision-notes.txt"]);
    const t = (answers.get("/comments") as CommentList).threads.find((x) => x.id === p.thread)!;
    expect(t.attachments!.map((a) => a.name)).toEqual(["runbook.md"]);
    expect(localsOf(t.replies[0]!.attachments)).toEqual(["~/specs/comment-spec.pdf"]);

    // Never the file: not its bytes, not a file named by its hash.
    expect(filesWith(files, "Plantedattachment-text")).toEqual([]);
    expect([...files.keys()].filter((f) => f.includes(p.hash))).toEqual([]);

    // The report: each file once (the runbook is attached in three places), by name and size, a local file by its path.
    expect(report.counts.attachments).toBe(6);
    const row = heading(report, "Attached files");
    expect(row.count).toBe(6);
    expect(row.examples[0]).toBe(`runbook.md (${Buffer.byteLength(TEXT)} bytes)`);
    expect(row.examples.join("\n")).toContain("sketch.pdf: on someone's computer, ~/specs/sketch.pdf");
    expect(row.note).toContain("the files themselves are not in the export");
    expect(heading(report, "Local paths").examples.join("\n")).toContain("Attached file sketch.pdf: ~/specs/sketch.pdf");
    expect(heading(report, "Local paths").count).toBe(5);
    const text = formatReport(report);
    expect(text).toContain("Attached files: 6 (listed by name; the files themselves are not in the export)");
    expect(report.leftOut.byDefault.join("\n")).toContain("the attached files themselves: the export lists them by name and size only (add with --with attachments)");
    expect(report.secrets.refused).toEqual([]);
  });

  it("--without local-paths keeps only the file name of a file on someone's computer, marked, everywhere; same input, same bytes", async () => {
    const p = await attachedProject();
    const { files, report } = await runExport(p.dir, { without: ["local-paths"] });
    for (const needle of ["~/specs", path.join(home, "specs")]) expect(dataFiles(files, needle), needle).toEqual([]);
    const answers = readAnswers(files).answers;
    const web = stateOf(files).elements.find((e) => e.id === p.ids.web)!;
    expect(web.attachments.slice(1)).toEqual([
      { local: "sketch.pdf", name: "sketch.pdf", by: expect.any(String), at: expect.any(String), pathRemoved: true },
      { local: "plan.pdf", name: "plan.pdf", by: expect.any(String), at: expect.any(String), pathRemoved: true },
    ]);
    expect(web.attachments[0]).not.toHaveProperty("pathRemoved");
    expect(localsOf((answers.get(`/diagrams/${p.diagram}`) as Diagram).attachments)).toEqual(["board.pdf"]);
    expect(localsOf((answers.get("/decisions") as Decision[]).find((x) => x.id === p.decision)!.attachments)).toEqual(["decision-notes.txt"]);
    expect(localsOf((answers.get("/comments") as CommentList).threads[0]!.replies[0]!.attachments)).toEqual(["comment-spec.pdf"]);
    expect(heading(report, "Local paths").count).toBe(0);
    expect(heading(report, "Attached files").examples.join("\n")).toContain("sketch.pdf: on someone's computer, file name sketch.pdf only");
    expect((await runExport(p.dir, { without: ["local-paths"] })).report.hash).toBe(report.hash);
  });

  it("the guard lets a stored local path through in its own field only: the same path anywhere else refuses the export", async () => {
    const p = await attachedProject();
    await expect(runExport(p.dir)).resolves.toBeDefined();
    await ok(p.c.patch(`/api/elements/${p.ids.api}`, { description: `The plan is at ${absolute}` }));
    await expect(runExport(p.dir)).rejects.toThrow(/local path \(the home folder\)/);
    await expect(runExport(p.dir, { without: ["local-paths"] })).rejects.toThrow(/local path/);
  });

  it("--with attachments puts the stored file in, once, and the report says which files are in the export", async () => {
    const p = await attachedProject();
    const { files, report } = await runExport(p.dir, { with: ["attachments"] });
    expect(filesWith(files, Buffer.from(TEXT).toString("base64"))).toHaveLength(1);
    expect(report.counts.attachments).toBe(6);
    expect(report.counts.attachedFiles).toEqual({ held: 1, bytes: Buffer.byteLength(TEXT), missing: 0, changed: 0, local: 5 });
    expect(heading(report, "Attached files").examples).toContain(`runbook.md (${Buffer.byteLength(TEXT)} bytes): in the export`);
    expect(report.leftOut.byDefault.join("\n")).not.toContain("attached files");
  });

  it("--without comments leaves out the files attached to comments; --without notes keeps the files attached to objects, and the words say so", async () => {
    const p = await attachedProject();
    const noComments = await runExport(p.dir, { without: ["comments"] });
    expect(dataFiles(noComments.files, "comment-spec.pdf")).toEqual([]);
    expect(noComments.report.counts.attachments).toBe(5);
    expect(noComments.report.leftOut.byChoice.join("\n")).toContain("--without comments: comments, their authors and the files attached to them left out");
    const noNotes = await runExport(p.dir, { without: ["notes"] });
    expect(stateOf(noNotes.files).elements.find((e) => e.id === p.ids.web)!.attachments).toHaveLength(3);
    expect(noNotes.report.counts.attachments).toBe(6);
    expect(noNotes.report.leftOut.byChoice.join("\n")).toContain("--without notes: notes on elements and relationships (the files attached to them stay listed: they are not notes) left out");
  });

  it("a secret-looking file name or path is refused by the secret check, and the report never shows it", async () => {
    const p = await smallProject();
    await ok(p.c.post(`/api/elements/${p.ids.web}/attachments`, { add: [{ local: "~/keys/password=hunter2hunter2.txt" }] }));
    const { report } = await runExport(p.dir);
    expect(report.secrets.refused.map((h) => h.field)).toEqual([`element:${p.ids.web}.dp.attachments`]);
    expect(heading(report, "Attached files").examples).toEqual(["(hidden: it looks like a secret): on someone's computer, (hidden: it looks like a secret)"]);
    expect(formatReport(report)).not.toContain("hunter2");
    // The name alone still looks secret when only the file name is kept.
    expect((await runExport(p.dir, { without: ["local-paths"] })).report.secrets.refused).toHaveLength(1);
  });

  it("the demo's files: the runbook on the Payments Service and the sketch on the comment thread, listed by name only", async () => {
    const dir = demoDir({ withSampleAttachments: true, withSampleNotes: true });
    const { files, report } = await runExport(dir);
    expect(heading(report, "Attached files").examples).toEqual(["payments-runbook.md (735 bytes)", "mobile-to-api-sketch.png (2.4 KB)"]);
    expect(filesWith(files, "sk-demo-not-a-real-key")).toEqual([]);
    expect(filesWith(files, "Payments Service runbook")).toEqual([]);
  });

  it("mapLocalAttachments changes only files on someone's computer inside attachments lists, and keeps the rest as it is", () => {
    const stored = { hash: "a".repeat(64), name: "a.png", type: "png" as const, size: 1, by: "x", at: "t" };
    const local = { local: "/home/ana/specs/b.pdf", name: "b.pdf", by: "x", at: "t" };
    const value = { elements: [{ id: "e", attachments: [stored, local], description: "/home/ana/specs/b.pdf" }], other: { local: "/home/ana/c.txt" } };
    const out = mapLocalAttachments(value, localAttachmentNameOnly);
    expect(out.elements[0]!.attachments).toEqual([stored, { ...local, local: "b.pdf", pathRemoved: true }]);
    expect(out.elements[0]!.description).toBe("/home/ana/specs/b.pdf");
    expect(out.other).toBe(value.other);
    expect(Object.keys(out.elements[0]!)).toEqual(["id", "attachments", "description"]);
    expect(value.elements[0]!.attachments[1]).toBe(local); // the answer itself is not changed
    const untouched = { elements: [{ id: "e", attachments: [stored] }] };
    expect(mapLocalAttachments(untouched, localAttachmentNameOnly)).toBe(untouched);
    expect(localAttachmentNameOnly({ ...local, local: "C:\\Users\\ana\\d.docx" }).local).toBe("d.docx");
  });
});
