/** Attached files in a static export (Waves 16a and 21b): listed by name, size and path in /state, /decisions, /comments and the diagrams, `--without local-paths`, the guard that lets a stored local path through in its own field only, the report's row and count, and with `--with attachments` the files themselves: which are in, byte for byte, which are not and why, what a text file may hold, what a role does not see, and how much there may be. */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { secretIn } from "../../src/assistant/redact.js";
import { attachmentsPath, MAX_FILE_BYTES } from "../../src/core/attachments.js";
import { findRepo, resolveRef, storedBytesAt, storedFilesAt, type Repo } from "../../src/core/git.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { addSticky } from "../../src/core/stickies.js";
import { ExportRefused, parseChoices } from "../../src/export/exportHtml.js";
import { buildReport, formatReport, leftOutLines, noteOf, readAnswers } from "../../src/export/exportReport.js";
import { localAttachmentNameOnly, mapLocalAttachments, storedFilesNamed } from "../../src/export/snapshot.js";
import type { AttachmentRef, CommentList, Decision, Diagram, FindingsResponse } from "../../src/shared/types.js";
import { docx, PDF, PNG } from "./attachmentFiles.js";
import { client, demoDir, ok, type Client } from "./helpers.js";
import { FILES, filesProject, filesWith, gitCommit, heldFiles, runExport, runOneFile, smallProject, stateOf } from "./exportFixture.js";
import { SECRET, shop } from "./visibleFixture.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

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
    expect(noteOf(row)).toContain("the files themselves are not in the export");
    expect(heading(report, "Local paths").examples.join("\n")).toContain("Attached file sketch.pdf: ~/specs/sketch.pdf");
    expect(heading(report, "Local paths").count).toBe(5);
    const text = formatReport(report);
    expect(text).toContain("Attached files: 6 (listed by name; the files themselves are not in the export)");
    expect(leftOutLines(report.leftOut).byDefault.join("\n")).toContain("the attached files themselves: the page lists them by name only (add with --with attachments)");
    expect(report.secrets.refused).toEqual([]);
  });

  it("say nowhere who attached them: the page does not show it, so the report would have to", async () => {
    const p = await attachedProject();
    const attached = (await ok(p.c.get("/api/state"))).elements.find((e: { id: string }) => e.id === p.ids.web).attachments as AttachmentRef[];
    expect(attached.map((a) => a.by)).toEqual([expect.stringMatching(/./), expect.stringMatching(/./), expect.stringMatching(/./)]);
    const answers = readAnswers((await runExport(p.dir)).files).answers;
    const lists: AttachmentRef[][] = [];
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (typeof v === "object" && v !== null)
        for (const [k, x] of Object.entries(v)) {
          if (k === "attachments" && Array.isArray(x)) lists.push(x);
          else walk(x);
        }
    };
    for (const v of answers.values()) walk(v);
    // The element twice (the model and a diagram), the diagram, the decision, the comment and its reply; `at` stays.
    expect(lists.flat().length).toBeGreaterThanOrEqual(10);
    expect(lists.flat().filter((a) => a.by !== "" || !a.at)).toEqual([]);

    // The person of the demo who only attached a file and did nothing else.
    const demo = demoDir({ withSampleAttachments: true });
    const who = "Alex (payments engineer)";
    expect(fs.readFileSync(path.join(demo, "architecture", "workspace.json"), "utf-8")).toContain(who);
    expect(filesWith((await runExport(demo)).files, who)).toEqual([]);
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
    expect(leftOutLines(report.leftOut).byDefault.join("\n")).not.toContain("attached files");
  });

  it("--without comments leaves out the files attached to comments; --without notes keeps the files attached to objects, and the words say so", async () => {
    const p = await attachedProject();
    const noComments = await runExport(p.dir, { without: ["comments"] });
    expect(dataFiles(noComments.files, "comment-spec.pdf")).toEqual([]);
    expect(noComments.report.counts.attachments).toBe(5);
    expect(leftOutLines(noComments.report.leftOut).byChoice.join("\n")).toContain("--without comments: comments, their authors and the files attached to them left out");
    const noNotes = await runExport(p.dir, { without: ["notes"] });
    expect(stateOf(noNotes.files).elements.find((e) => e.id === p.ids.web)!.attachments).toHaveLength(3);
    expect(noNotes.report.counts.attachments).toBe(6);
    expect(leftOutLines(noNotes.report.leftOut).byChoice.join("\n")).toContain(
      "--without notes: notes on elements and relationships (the files attached to them stay listed: they are not notes) left out",
    );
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

// ---------------------------------------------------------------- the files themselves (Wave 21b)

const WITH = { with: ["attachments"] };
const sha256 = (b: Buffer | string) => crypto.createHash("sha256").update(b).digest("hex");
/** How the report names a file that has no name in it. */
const short = (hash: string) => hash.slice(0, 12);
const upload = async (c: Client, bytes: Buffer | string, name: string): Promise<string> => (await ok(c.upload(bytes, name))).hash as string;
const attach = (c: Client, on: string, hash: string, name: string) => ok(c.post(`${on}/attachments`, { add: [{ hash, name }] }));
const rows = (r: Result) => heading(r.report, "Attached files").examples;
/** Both forms of the same export, each with what it is called in a message. */
const bothForms = async (dir: string, o: Parameters<typeof runExport>[1] = {}): Promise<[string, Result][]> => [
  ["a folder", await runExport(dir, { ...WITH, ...o })],
  ["one file", await runOneFile(dir, { ...WITH, ...o })],
];
/** Accept the presets and a guest who does not see the vault of `shop`. */
const useGuest = (root: string) => saveRoles(root, [...presetRoles(), { id: "guest", name: "Outside guest", permissions: ["open"], defaultLens: "architect", cannotSee: [...SECRET.cannotSee] }], null);
/** Everything that an export writes, as one text. */
const allOf = ({ files, single }: Result) => (single ? single.page.toString("latin1") : [...files.values()].map((b) => b.toString("latin1")).join("\n"));

describe("the attached files in an export", () => {
  it("are in it byte for byte and once each, in both forms, and what a picture, a PDF or an Office file holds is no false alarm", async () => {
    // In base64 a file can look like a key, or hold a folder of this computer by chance: here the home folder does, whole, in the picture.
    vi.stubEnv("HOME", "/Users/anna");
    const chance = Buffer.from("/Users/anna/", "base64");
    const board = Buffer.concat([PNG, Buffer.alloc((3 - (PNG.length % 3)) % 3), chance, crypto.createHash("sha512").update("noise").digest()]);
    expect(board.toString("base64")).toContain("/Users/anna/");
    expect(secretIn(docx().toString("base64"))).not.toBeNull();

    const p = await filesProject();
    const photo = await upload(p.c, board, "photo.png");
    await attach(p.c, `/api/elements/${p.ids.db}`, photo, "photo.png");
    const expected = new Map<string, Buffer>([...Object.entries(FILES).map(([name, bytes]) => [p.hashes[name as keyof typeof FILES], bytes] as const), [photo, board]]);
    for (const [form, r] of await bothForms(p.dir)) {
      const held = heldFiles(r);
      expect([...held.keys()].sort(), form).toEqual([...expected.keys()].sort());
      for (const [hash, bytes] of expected) {
        expect(held.get(hash)!.bytes.equals(bytes), `${form}: ${hash}`).toBe(true);
        expect(allOf(r).split(bytes.toString("base64")), `${form}: ${hash}`).toHaveLength(2);
      }
      expect([...held.values()].map((f) => f.mime).sort()).toEqual(
        ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "image/png", "image/png", "text/plain; charset=utf-8"].sort(),
      );
      expect(r.report.secrets, form).toEqual({ refused: [], allowed: [], allowNotFound: [] });
      expect(heading(r.report, "Local paths").count, form).toBe(0);
      const bytes = [...expected.values()].reduce((n, b) => n + b.length, 0);
      expect(r.report.counts.attachedFiles).toEqual({ held: 5, bytes, missing: 0, changed: 0, local: 0 });
      expect(formatReport(r.report)).toContain(`  Attached files: 5 (5 files in the export, ${bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toFixed(1)} KB`})\n`);
      expect(noteOf(heading(r.report, "Attached files"))).toContain("dp cannot look inside images, PDF files and Office files: open those yourself before you pass the export on.");
    }
  });

  it("are those that something in the export names, a Markdown text too; --without takes the files of what it leaves out", async () => {
    const { dir, c, ids } = await smallProject();
    const files: Record<string, string> = {};
    for (const about of ["element", "note", "sticky", "decision", "decision text", "comment", "comment text", "library", "checklist", "nothing"])
      files[about] = await upload(c, `About ${about}.\n`, `${about}.txt`);
    const link = (about: string) => `See [it](attachment:${files[about]}).`;
    await attach(c, `/api/elements/${ids.web}`, files.element!, "element.txt");
    await ok(c.patch(`/api/elements/${ids.api}`, { notes: link("note") }));
    new Project(dir).edit((ws) => void addSticky(ws, `containers-${ids.shop}`, { text: link("sticky"), x: 10, y: 10 }));
    await ok(c.post("/api/checklist", { kind: "task", text: link("checklist") }));
    await ok(c.post("/api/decisions", { title: "Decide", context: link("decision text"), attachments: { add: [{ hash: files.decision, name: "decision.txt" }] } }));
    await ok(
      c.post("/api/comments", {
        kind: "comment",
        target: { type: "element", id: ids.web },
        text: link("comment text"),
        author: "Dana",
        attachments: { add: [{ hash: files.comment, name: "comment.txt" }] },
      }),
    );
    await ok(c.post("/api/reference", { title: "How we do it", summary: link("library") }));

    const about = (r: Result) => {
      const held = heldFiles(r);
      return Object.keys(files).filter((name) => held.has(files[name]!));
    };
    const all = ["element", "note", "sticky", "decision", "decision text", "comment", "comment text", "library"];
    for (const [without, gone] of [
      [[], []],
      [["notes"], ["note", "sticky"]],
      [["decisions"], ["decision", "decision text"]],
      [["comments"], ["comment", "comment text"]],
      [["library"], ["library"]],
    ])
      for (const [form, r] of await bothForms(dir, { without })) {
        expect(about(r), `${form}, without ${without}`).toEqual(all.filter((name) => !gone!.includes(name)));
        for (const name of [...gone!, "checklist", "nothing"]) {
          expect(allOf(r).includes(files[name]!), `${form}, without ${without}: ${name}`).toBe(false);
          expect(formatReport(r.report)).not.toContain(short(files[name]!));
        }
      }
    for (const [form, r] of await bothForms(dir, { with: ["attachments", "checklist"] })) expect(about(r), form).toEqual([...all, "checklist"]);
    // One that is only linked has no name: it is listed by the start of its hash.
    const listed = rows(await runExport(dir, WITH));
    expect(listed).toContain("element.txt (15 bytes): in the export");
    expect(listed).toContain(`${short(files.note!)} (a text file shown or linked in a text, 12 bytes): in the export`);
    expect(listed).toHaveLength(8);
  });

  it("are not those that only a text which no page reads as Markdown names, such as a description, and the report does not call them missing", async () => {
    const { root } = shop();
    const c = client(root);
    const [stored, away] = [await upload(c, "In the store.\n", "stored.txt"), sha256("never stored")];
    // The same words on a part that the guest sees and on one that it does not.
    for (const id of ["web", "vault"]) await ok(c.patch(`/api/elements/${id}`, { description: `[x](attachment:${stored}) and ![y](attachment:${away})` }));
    const nothing = async (as?: string) => {
      for (const [form, r] of await bothForms(root, { as: as ?? null })) {
        const about = `${form} for ${as ?? "everybody"}`;
        expect([...heldFiles(r).keys()], about).toEqual([]);
        expect(stateOf(r.files).elements.find((e) => e.id === "web")!.description, about).toContain(stored); // the words stay as they are
        expect(heading(r.report, "Attached files"), about).toMatchObject({ count: 0, examples: [] });
        expect(r.report.counts, about).toMatchObject({ attachments: 0, attachedFiles: { held: 0, missing: 0, changed: 0 } });
        const said = formatReport(r.report);
        for (const hash of [stored, away]) expect(said, about).not.toContain(short(hash));
      }
    };
    await nothing();
    useGuest(root);
    for (const as of ["guest", "architect"]) await nothing(as);
    // As soon as a note names them too, they are looked for.
    await ok(client(root).patch("/api/elements/web", { notes: `[x](attachment:${stored}) and ![y](attachment:${away})` }));
    for (const [form, r] of await bothForms(root, { as: "guest" })) expect(r.report.counts.attachedFiles, form).toMatchObject({ held: 1, missing: 1 });
  });

  it("that are missing, changed outside dp, a link or too large are named in the report and are not in the export, which is made all the same", async () => {
    const { dir, c, ids } = await smallProject();
    const files: Record<string, string> = {};
    for (const what of ["whole", "gone", "changed", "link", "large", "linked"]) files[what] = await upload(c, `The ${what} one.\n`, `${what}.txt`);
    for (const what of ["whole", "gone", "changed", "link", "large"]) await attach(c, `/api/elements/${ids.web}`, files[what]!, `${what}.txt`);
    await ok(c.patch(`/api/elements/${ids.api}`, { notes: `![Gone](attachment:${files.linked})` }));
    const store = attachmentsPath(dir);
    const at = (what: string) => path.join(store, `${files[what]}.txt`);
    // The link leads to a file with the right bytes: only that it is a link is wrong.
    fs.writeFileSync(path.join(dir, "outside.txt"), fs.readFileSync(at("link")));
    const spoil = () => {
      for (const what of ["gone", "linked", "link"]) fs.rmSync(at(what));
      fs.symlinkSync(path.join(dir, "outside.txt"), at("link"));
      fs.writeFileSync(at("changed"), "Somebody wrote here.\n");
      fs.truncateSync(at("large"), MAX_FILE_BYTES + 1);
    };
    spoil();
    const spoilt = gitCommit(dir, "Spoilt", "2026-11-01T10:00:00Z");
    for (const version of ["main", `ref:${spoilt}`])
      for (const [form, r] of await bothForms(dir, { version })) {
        expect([...heldFiles(r).keys()], `${form} of ${version}`).toEqual([files.whole]);
        expect(rows(r), `${form} of ${version}`).toEqual([
          "gone.txt (14 bytes): NOT in the export, this version does not hold it (missing)",
          "link.txt (14 bytes): NOT in the export, this version does not hold it (missing)",
          `${short(files.linked!)} (shown or linked in a text): NOT in the export, this version does not hold it (missing)`,
          "changed.txt (17 bytes): NOT in the export, it is no longer the file that was attached (changed outside dp, or by git: line endings, Git LFS)",
          "large.txt (15 bytes): NOT in the export, it is no longer the file that was attached (changed outside dp, or by git: line endings, Git LFS)",
          "whole.txt (15 bytes): in the export",
        ]);
        expect(formatReport(r.report)).toContain("Attached files: 6 (1 file in the export, 15 bytes; not in it: 3 missing, 2 changed)");
        expect(r.report.secrets.refused).toEqual([]);
        expect(allOf(r)).not.toContain(Buffer.from("Somebody wrote here.\n").toString("base64"));
        // The page has no finding of it, and says that nobody looked.
        const findings = readAnswers(r.files).answers.get("/findings") as FindingsResponse;
        expect(findings.findings.filter((f) => f.rule === "attachment/missing")).toEqual([]);
        expect(findings.notChecked.find((n) => n.rules.includes("attachment/missing"))?.reason).toBe(
          "A static export does not say whether attached files are missing or changed: they were not checked.",
        );
      }
  });

  it("of a commit are those of the commit, whatever is on the disk now", async () => {
    const { dir, c, hashes } = await filesProject();
    const sha = gitCommit(dir, "With its files", "2026-11-01T10:00:00Z");
    const store = attachmentsPath(dir);
    fs.writeFileSync(path.join(store, `${hashes["board.png"]}.png`), "not a picture any more");
    fs.rmSync(path.join(store, `${hashes["spec.pdf"]}.pdf`));
    for (const [, r] of await bothForms(dir, { version: `ref:${sha}` })) {
      expect(Object.values(hashes).every((hash) => sha256(heldFiles(r).get(hash)!.bytes) === hash)).toBe(true);
      expect(r.report.counts.attachedFiles).toMatchObject({ held: 4, missing: 0, changed: 0 });
    }
    for (const [, r] of await bothForms(dir)) expect(r.report.counts.attachedFiles).toMatchObject({ held: 2, missing: 1, changed: 1 });
    // The other way round: a commit without the files does not get them from the disk.
    fs.rmSync(store, { recursive: true });
    const later = gitCommit(dir, "Without them", "2026-11-02T10:00:00Z");
    for (const [name, bytes] of Object.entries(FILES)) await upload(c, bytes, name);
    expect((await runExport(dir, WITH)).report.counts.attachedFiles).toMatchObject({ held: 4 });
    expect((await runExport(dir, { ...WITH, version: `ref:${later}` })).report.counts.attachedFiles).toMatchObject({ held: 0, missing: 4 });
  });

  it("of a commit that git keeps in another form come from the disk, where they are the files that were attached, and are named when they are not", async () => {
    const { dir, c, ids } = await smallProject();
    // Line endings that git turns into its own, and what Git LFS puts in the place of a file.
    fs.writeFileSync(path.join(dir, ".gitattributes"), "* text=auto\n");
    const windows = await upload(c, "One line.\r\nAnd another.\r\n", "windows.txt");
    const board = await upload(c, FILES["board.png"]!, "board.png");
    await attach(c, `/api/elements/${ids.web}`, windows, "windows.txt");
    await attach(c, `/api/elements/${ids.web}`, board, "board.png");
    const picture = path.join(attachmentsPath(dir), `${board}.png`);
    const whole = fs.readFileSync(picture);
    fs.writeFileSync(picture, `version https://git-lfs.github.com/spec/v1\noid sha256:${board}\nsize ${whole.length}\n`);
    const sha = gitCommit(dir, "In git's form", "2026-11-01T10:00:00Z");
    fs.writeFileSync(picture, whole);

    const repo: Repo = { cwd: dir, prefix: "architecture/" };
    const inGit = [...storedBytesAt(repo, sha, storedFilesAt(repo, sha, new Set([windows, board])))];
    expect(inGit.map(({ name, data }) => sha256(data) === name.split(".")[0])).toEqual([false, false]);
    for (const [form, r] of await bothForms(dir, { version: `ref:${sha}` })) {
      expect(
        [...heldFiles(r)].map(([hash, f]) => sha256(f.bytes) === hash),
        form,
      ).toEqual([true, true]);
      expect(r.report.counts.attachedFiles, form).toMatchObject({ held: 2, changed: 0, missing: 0 });
    }

    // Neither git nor the disk has the picture now: it is named, and what stands in its place is not in the export.
    fs.writeFileSync(picture, "not a picture any more");
    for (const [form, r] of await bothForms(dir, { version: `ref:${sha}` })) {
      expect([...heldFiles(r).keys()], form).toEqual([windows]);
      expect(rows(r), form).toContain(`board.png (${whole.length} bytes): NOT in the export, it is no longer the file that was attached (changed outside dp, or by git: line endings, Git LFS)`);
      expect(allOf(r), form).not.toContain("git-lfs");
    }
  });
});

describe("what an attached text file holds", () => {
  // In two pieces: whole, a push of this file would be refused.
  const KEY = "sk_live_" + "9aB3dE5fG7hJ2kL4mN6pQ8rS";
  const fields = (r: Result) => r.report.secrets.refused.map((h) => h.field);

  it("is refused when it looks like a key, named by the start of its hash and the file's name, and that name lets these contents through and nothing else", async () => {
    const { dir, c, ids } = await smallProject();
    const text = `# Settings\n\npayments: ${KEY}\n`;
    const hash = await upload(c, text, "settings.md");
    await attach(c, `/api/elements/${ids.web}`, hash, "settings.md");
    const field = `attachment:${short(hash)}`;
    for (const [form, r] of await bothForms(dir)) {
      expect(fields(r), form).toEqual([field]);
      expect(r.report.secrets.refused[0]!.reason).toMatch(/^the attached file settings\.md looks like it holds a secret value/);
      const said = formatReport(r.report);
      expect(said).toContain(`  - ${field}: the attached file settings.md looks like it holds a secret value`);
      expect(said).toContain("The export is refused");
      expect(said).toContain("Without --with attachments none is in the export.");
      expect(said).not.toContain(KEY);
    }
    // Without the files there is nothing to refuse; the file's name alone is no secret.
    expect(fields(await runExport(dir))).toEqual([]);

    const allow = { allowSecretLooking: [field] };
    for (const [form, r] of await bothForms(dir, allow)) {
      expect(r.report.secrets, form).toMatchObject({ refused: [], allowed: [{ field }], allowNotFound: [] });
      expect(heldFiles(r).get(hash)!.bytes.toString("utf8")).toBe(text);
      expect(formatReport(r.report)).not.toContain(KEY);
    }
    // The same key in a note is another matter, and so is the file when only the note is allowed.
    await ok(c.patch(`/api/elements/${ids.api}`, { notes: `Use ${KEY} here.` }));
    const note = `element:${ids.api}.dp.notes`;
    for (const [form, r] of await bothForms(dir, allow)) expect(fields(r), form).toEqual([note]);
    expect(fields(await runExport(dir, { ...WITH, allowSecretLooking: [note] }))).toEqual([field]);
    expect(fields(await runExport(dir, { ...WITH, allowSecretLooking: [note, field] }))).toEqual([]);
    await ok(c.patch(`/api/elements/${ids.api}`, { notes: "" }));

    // A new version of the file is another file: the old name does not let it through.
    const next = await upload(c, `${text}And one more line.\n`, "settings.md");
    await ok(c.post(`/api/elements/${ids.web}/attachments`, { add: [{ hash: next, name: "settings.md" }], remove: [hash] }));
    const again = await runExport(dir, { ...WITH, ...allow });
    expect(fields(again)).toEqual([`attachment:${short(next)}`]);
    expect(again.report.secrets.allowNotFound).toEqual([field]);
  });

  it("is found inside JSON too, and two files whose hashes start alike get their whole hash as a name", async () => {
    const { dir, c, ids } = await smallProject();
    // As text the key follows the "n" of a line break written in JSON, and is no word of its own.
    const json = JSON.stringify({ note: "ours", lines: `first\n${KEY.slice(0, 24)}\nlast` });
    expect(secretIn(json)).toBeNull();
    const hash = await upload(c, json, "settings.json");
    await attach(c, `/api/elements/${ids.web}`, hash, "settings.json");
    const r = await runExport(dir, WITH);
    expect(fields(r)).toEqual([`attachment:${short(hash)}`]);

    const alike = ["a", "b"].map((end) => "0123456789ab".padEnd(63, "0") + end);
    const held = [...alike, "f".repeat(64)].map((h) => ({ hash: h, type: "text" as const, size: 9, text: `key ${KEY}` }));
    const report = (allow: string[]) =>
      buildReport({
        project: new Project(dir),
        files: r.files,
        meta: readAnswers(r.files).meta,
        choices: parseChoices(["attachments"]),
        role: null,
        seen: null,
        allow,
        out: "out",
        leftOutRows: { draftReviews: 0, rows: 0, followUps: 0, comments: 0, bmoWords: 0 },
        attached: { data: new Map(), held, missing: [], changed: [] },
        folders: [],
      }).secrets.refused.map((h) => h.field);
    expect(report([])).toEqual([...alike.map((h) => `attachment:${h}`), `attachment:${"f".repeat(12)}`]);
    expect(report([`attachment:${alike[0]!}`, "attachment:0123456789ab"])).toEqual([`attachment:${alike[1]!}`, `attachment:${"f".repeat(12)}`]);
  });

  it("is found in JSON however deep it stands, also when the key is written with escapes", async () => {
    const { dir, c, ids } = await smallProject();
    const key = JSON.stringify(KEY.slice(0, 24)).replace("s", "\\u0073");
    expect([JSON.parse(key), secretIn(key)]).toEqual([KEY.slice(0, 24), null]);
    const DEEP = 50_000;
    const nested = (open: string, inside: string, close: string) => open.repeat(DEEP) + inside + close.repeat(DEEP);
    const files = { "inside.json": nested("[", key, "]"), "in-objects.json": nested('{"a":', key, "}"), "after.json": `{"deep":${nested("[", "1", "]")},"then":${key}}` };
    const expected: string[] = [];
    for (const [name, text] of Object.entries(files)) {
      const hash = await upload(c, text, name);
      await attach(c, `/api/elements/${ids.web}`, hash, name);
      expected.push(`attachment:${short(hash)}`);
    }
    const harmless = await upload(c, nested("[", '"nothing to see"', "]"), "harmless.json");
    await attach(c, `/api/elements/${ids.web}`, harmless, "harmless.json");
    for (const [form, r] of await bothForms(dir)) expect(fields(r).sort(), form).toEqual(expected.sort());
  });

  it("that is a folder of this computer is listed under Local paths without the path, and refuses nothing", async () => {
    vi.stubEnv("HOME", "/Users/anna");
    const { dir, c, ids } = await smallProject();
    const real = fs.realpathSync(dir);
    for (const [name, text] of [
      ["log.txt", `Read ${real}/architecture/workspace.json\n`],
      ["notes.txt", "See /Users/anna/specs/plan.pdf\n"],
      ["plain.txt", "See /Users/annabel/specs and nothing else\n"],
    ])
      await attach(c, `/api/elements/${ids.web}`, await upload(c, text!, name!), name!);
    for (const [form, r] of await bothForms(dir)) {
      const local = heading(r.report, "Local paths");
      expect([...local.examples].sort(), form).toEqual(["Attached file log.txt: its text holds the path of the project folder", "Attached file notes.txt: its text holds the path of the home folder"]);
      expect(noteOf(local)).toContain("--without local-paths; it does not change the text of an attached file.");
      expect(r.report.secrets.refused).toEqual([]);
      const said = formatReport(r.report);
      for (const p of [dir, real, "/Users/anna/"]) expect(said).not.toContain(p);
      expect(heldFiles(r).size).toBe(3);
    }
  });
});

describe("the attached files for a role that cannot see something", () => {
  it("a file of a hidden part is in no file and in no line of the report, not even its size; one that a visible part names too is in", async () => {
    const { root } = shop();
    const c = client(root);
    // Each file has a size of its own, so that the size alone would give it away.
    const text = (word: string, size: number) => `${word} `.padEnd(size, word);
    const hidden: Record<string, { hash: string; bytes: Buffer }> = {};
    const put = async (name: string, bytes: Buffer): Promise<string> => {
      const hash = await upload(c, bytes, name);
      hidden[name] = { hash, bytes };
      return hash;
    };
    await attach(c, "/api/elements/vault", await put("safe-plan.txt", Buffer.from(text("combination", 4321))), "safe-plan.txt");
    await attach(c, "/api/elements/vault", await put("safe-door.png", Buffer.concat([PNG, Buffer.alloc(5000, 0x2a)])), "safe-door.png");
    await attach(c, "/api/elements/keys", await put("safe-keys.pdf", Buffer.concat([PDF, Buffer.alloc(6000, 0x20)])), "safe-keys.pdf");
    await attach(c, "/api/relationships/orders--vault", await put("safe-line.docx", docx({ "x.xml": text("tunnel", 7777) })), "safe-line.docx");
    await ok(c.put("/api/decisions/0002", { attachments: { add: [{ hash: await put("safe-lock.txt", Buffer.from(text("bolted", 8888))), name: "safe-lock.txt" }] } }));
    await ok(c.patch("/api/elements/keys", { notes: `See [safe-list.txt](attachment:${await put("safe-list.txt", Buffer.from(text("ledger", 9999)))})` }));
    const both = await upload(c, "Both of them have this one.\n", "both.txt");
    for (const id of ["vault", "web"]) await attach(c, `/api/elements/${id}`, both, "both.txt");
    const sha = gitCommit(root, "Before the roles", "2026-11-01T10:00:00Z");
    useGuest(root);

    const all = Object.entries(hidden);
    const words = [
      ...all.flatMap(([name, { hash, bytes }]) => [name, short(hash), bytes.toString("base64").slice(0, 60), bytes.toString("base64").slice(-60)]),
      ...all.flatMap(([name, { bytes }]) => (name === "safe-list.txt" ? [] : [`"size":${bytes.length}`])), // one that is only linked has no size there
    ];
    const listed = all.flatMap(([name, { hash, bytes }]) => [name === "safe-list.txt" ? short(hash) : name, bytes.length < 1024 ? `${bytes.length} bytes` : `${(bytes.length / 1024).toFixed(1)} KB`]);
    for (const version of ["main", `ref:${sha}`]) {
      for (const [form, r] of await bothForms(root, { as: "guest", version })) {
        const [data, said] = [allOf(r), formatReport(r.report)];
        expect(
          words.filter((w) => data.includes(w)),
          `${form} of ${version}`,
        ).toEqual([]);
        expect([...words, ...listed].filter((w) => said.includes(w))).toEqual([]);
        expect([...heldFiles(r).keys()], `${form} of ${version}`).toEqual([both]);
        expect(rows(r)).toEqual(["both.txt (28 bytes): in the export"]);
      }
      // For somebody who sees everything all of it is there, so the words above are the right ones.
      for (const [form, r] of await bothForms(root, { as: "architect", version })) {
        const [data, said] = [allOf(r), formatReport(r.report)];
        expect(
          words.filter((w) => !data.includes(w)),
          `${form} of ${version}`,
        ).toEqual([]);
        expect(listed.filter((w) => !said.includes(w))).toEqual([]);
        expect(heldFiles(r).size).toBe(all.length + 1);
      }
    }
  });
});

describe("how much of attached files an export takes", () => {
  it("a file that the same note names on several parts is in it once, and a long note made to be slow does not hold the export up", { timeout: 60_000 }, async () => {
    const { dir, c, ids } = await smallProject();
    const hash = await upload(c, FILES["board.png"], "board.png");
    const note = `The board: ![board](attachment:${hash})`;
    for (const id of [ids.web, ids.api, ids.db, ids.ana]) await ok(c.patch(`/api/elements/${id}`, { notes: note }));
    // The note stands in the model, on the notes page and in the diagrams.
    expect(filesWith((await runExport(dir)).files, hash).length).toBeGreaterThan(1);
    for (const [form, r] of await bothForms(dir)) {
      expect([...heldFiles(r).keys()], form).toEqual([hash]);
      expect(allOf(r).split(FILES["board.png"].toString("base64")), form).toHaveLength(2);
    }
    // Reading 2 MB of this as Markdown takes seconds. Nothing in it can name a file, so it is not read at all.
    await ok(c.patch(`/api/elements/${ids.cart}`, { notes: `attachment:${"**a ".repeat((2 * 1024 * 1024) / 4)}` }));
    const t0 = performance.now();
    const r = await runExport(dir, WITH);
    const ms = performance.now() - t0;
    expect([...heldFiles(r).keys()]).toEqual([hash]);
    expect(ms, `the export took ${Math.round(ms)} ms`).toBeLessThan(8_000); // measured 270 ms, and 15,700 ms when it was read in each answer
    // One that names a file is read, and once only, in however many answers it stands. Measured against one reading on the same machine.
    const slow = `${note} ${"**a ".repeat((256 * 1024) / 4)}`;
    const timed = (value: unknown): number => {
      const named = new Set<string>();
      const from = performance.now();
      storedFilesNamed(value, named);
      expect([...named]).toEqual([hash]);
      return performance.now() - from;
    };
    const once = timed(slow);
    const often = timed(Array.from({ length: 30 }, () => ({ notes: slow })));
    expect(often, `one reading took ${Math.round(once)} ms, thirty answers ${Math.round(often)} ms`).toBeLessThan(5 * once + 500);
  });

  it("over 200 MB together it is refused before one of them is read, and the sentence has both sizes", async () => {
    const { dir, c, ids } = await smallProject();
    const store = attachmentsPath(dir);
    fs.mkdirSync(store);
    // Sparse files: 21 of 10 MB, and one too large to be a stored file, which does not count.
    const hashes = Array.from({ length: 22 }, (_, i) => sha256(`file ${i}`));
    for (const [i, hash] of hashes.entries()) {
      fs.writeFileSync(path.join(store, `${hash}.txt`), "");
      fs.truncateSync(path.join(store, `${hash}.txt`), i === 21 ? 5 * MAX_FILE_BYTES : MAX_FILE_BYTES);
    }
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: hashes.map((h, i) => `[${i}](attachment:${h})`).join("\n") }));
    const [copied, opened] = [vi.spyOn(fs, "copyFileSync"), vi.spyOn(fs, "openSync")];
    for (const run of [runExport, runOneFile]) {
      const e: unknown = await run(dir, WITH).catch((e: unknown) => e);
      expect(e).toBeInstanceOf(ExportRefused);
      expect((e as Error).message).toBe("The attached files take 210.0 MB together, and an export holds at most 200.0 MB of them. Leave out --with attachments, or attach less. Nothing was written.");
    }
    expect(copied).not.toHaveBeenCalled();
    expect(opened.mock.calls.filter(([file]) => String(file).includes("attachments"))).toEqual([]);
    // Without the files, or without what names them, there is nothing to refuse.
    for (const o of [{}, { ...WITH, without: ["notes"] }]) await expect(runExport(dir, o)).resolves.toBeDefined();
  });

  it("over 200 MB together it is refused too when a commit holds only small stand-ins for the files on the disk; one too large to be a stored file does not count", async () => {
    const { dir, c, ids } = await smallProject();
    const store = attachmentsPath(dir);
    fs.mkdirSync(store);
    const hashes = Array.from({ length: 22 }, (_, i) => sha256(`file ${i}`));
    for (const hash of hashes) fs.writeFileSync(path.join(store, `${hash}.txt`), "version https://git-lfs.github.com/spec/v1\n");
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: hashes.map((h, i) => `[${i}](attachment:${h})`).join("\n") }));
    const sha = gitCommit(dir, "Stand-ins", "2026-11-01T10:00:00Z");
    // Sparse files, as in the test above: 21 of 10 MB and one of 50 MB.
    for (const [i, hash] of hashes.entries()) fs.truncateSync(path.join(store, `${hash}.txt`), i === 21 ? 5 * MAX_FILE_BYTES : MAX_FILE_BYTES);
    const refused = (): Promise<unknown> => runExport(dir, { ...WITH, version: `ref:${sha}` }).catch((e: unknown) => e);
    expect(((await refused()) as Error).message).toMatch(/^The attached files take 210\.0 MB together, and an export holds at most 200\.0 MB of them\./);
    // Without the 21, the large one alone stops nothing.
    for (const hash of hashes.slice(0, 21)) fs.rmSync(path.join(store, `${hash}.txt`));
    expect((await runExport(dir, { ...WITH, version: `ref:${sha}` })).report.counts.attachedFiles).toMatchObject({ held: 0, missing: 0, changed: 22 });
  });

  it("the files of a commit are read a few at a time: more than one git command may give comes out whole and in order", async () => {
    const { dir } = await smallProject();
    const store = attachmentsPath(dir);
    fs.mkdirSync(store);
    const names = Array.from({ length: 14 }, (_, i) => sha256(`file ${i}`)).sort();
    for (const [i, hash] of names.entries()) {
      fs.writeFileSync(path.join(store, `${hash}.txt`), `${i}.`);
      fs.truncateSync(path.join(store, `${hash}.txt`), MAX_FILE_BYTES);
    }
    gitCommit(dir, "Large ones", "2026-11-01T10:00:00Z");
    fs.rmSync(store, { recursive: true });
    const found = findRepo(dir)!;
    const repo: Repo = { cwd: found.cwd, prefix: `${found.prefix}architecture/` };
    const sha = resolveRef(repo, "HEAD");
    const files = storedFilesAt(repo, sha, new Set([...names, sha256("not there")]));
    expect(files.map((f) => [f.name, f.size])).toEqual(names.map((hash) => [`${hash}.txt`, MAX_FILE_BYTES]));
    let n = 0;
    for (const { name, data } of storedBytesAt(repo, sha, files)) {
      expect([name, data.length, data.toString("latin1", 0, String(n).length + 1)]).toEqual([`${names[n]!}.txt`, MAX_FILE_BYTES, `${n}.`]);
      n++;
    }
    expect(n).toBe(14);
    expect([...storedBytesAt(repo, sha, [])]).toEqual([]);
    expect(storedFilesAt(repo, sha, new Set())).toEqual([]);
  });
});
