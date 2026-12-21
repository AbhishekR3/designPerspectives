/** BMO's attached-files block (Wave 16a): every file of the scope listed once, a text file's contents numbered with secrets masked, images, PDFs and Office files listed only (never read), a file on the person's computer by its file name only (not read unless picked, also in dp context), names dp never sends left out on purpose, items dropped whole for the budget, the same bytes for the same input, and cites of kind "attachment". */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkCite, citeKeys } from "../../src/assistant/citations.js";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { buildPack, type ContextPack, type PackItem } from "../../src/assistant/contextPack.js";
import { ATTACHED_FILES_HEAD, attachedFiles, localFileName, MAX_TEXT_BYTES, type AttachmentReader } from "../../src/assistant/packAttachments.js";
import { TEMPLATES } from "../../src/assistant/prompts.js";
import { maskReportOf, planAsk, planTask, type BmoEnv, type Planned, type Selectors } from "../../src/assistant/runTask.js";
import { attachTo } from "../../src/core/attachmentRefs.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { readWorkspace } from "../../src/core/workspace.js";
import type { AttachmentType } from "../../src/shared/types.js";
import { dp } from "./exportFixture.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

const RUNBOOK = "payments-runbook.md";
const SKETCH = "mobile-to-api-sketch.png";
const FAKE_TOKEN = "sk-demo-not-a-real-key-0000000000";
const CONTAINERS = "containers-internet-banking-system";

function env(dir: string): BmoEnv {
  const project = new Project(dir);
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: disk } };
}
const demo = () => demoDir({ withSampleAttachments: true, withSampleNotes: true });
const packOf = (p: Planned): ContextPack => {
  expect(p.pack, "the plan has a pack").toBeTruthy();
  return p.pack!;
};
const text = (pack: ContextPack): string => pack.blocks.map((b) => b.text).join("\n\n");
/** The content of one named data block of a pack. */
function blockOf(pack: ContextPack, name: string): string {
  const b = pack.blocks.find((x) => x.text.startsWith(`<<<DATA name="${name}"`));
  return b ? b.text.split("\n").slice(1, -1).join("\n") : "";
}
const EXPLAIN = (sel: Partial<Selectors>): Selectors => ({ task: "explain", lens: "architect", ...sel });
const OPTS = { template: "explain-object@6" };
const listLines = (pack: ContextPack) =>
  blockOf(pack, "attached-files")
    .split("\n")
    .filter((l) => /^\d+\. /.test(l));

/** A reader with made-up files: `read` returns the text of a text file and records every call (no other bytes exist). */
function fakeReader(files: Record<string, { type: AttachmentType; size: number; text?: string }>): AttachmentReader & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    info: (hash) => (files[hash] ? { hash, type: files[hash].type, size: files[hash].size, ext: files[hash].type === "text" ? "txt" : files[hash].type } : null),
    read: (hash) => {
      reads.push(hash);
      const f = files[hash];
      if (!f) return null;
      if (f.type !== "text") throw new Error(`read the bytes of a ${f.type} file`);
      return { info: { hash, type: f.type, size: f.size, ext: "txt" }, bytes: Buffer.from(f.text ?? "", "utf-8") };
    },
  };
}
const H = (c: string) => c.repeat(64);

describe("the attached-files block", () => {
  it("lists each file of the scope once, with its name, kind, size, sha256, who, when and where; then the contents of a text file, numbered, its secret masked", () => {
    const pack = packOf(planTask(env(demo()), EXPLAIN({ element: "payments-service" })));
    const block = blockOf(pack, "attached-files");
    expect(block.startsWith(ATTACHED_FILES_HEAD)).toBe(true);
    const lines = listLines(pack);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^1\. "payments-runbook\.md" \(a text file, 735 bytes, sha256 [0-9a-f]{64}\)\. Attached by Alex \(payments engineer\) on 2026-11-12T14:00:00\.000Z\. Where: attached to container payments-service "Payments Service"\. Contents: sent, after the list\.$/,
    );
    expect(block).toContain(`### Attached file "${RUNBOOK}" (sha256 `);
    expect(block).toContain("; 24 lines; 1 value hidden)");
    expect(block).toContain("24: Page the payments lead after 15 minutes of failed payments.");
    expect(block).toContain("20: token: •••");
    expect(text(pack)).not.toContain(FAKE_TOKEN);
    expect(pack.manifest.included.find((b) => b.block === "attached-files")).toMatchObject({ items: 2 });
    // The value masked when the file was read counts for the prompt (the preview's "1 value hidden in the prompt").
    expect(pack.blocks.find((b) => b.text.startsWith('<<<DATA name="attached-files"'))!.redactions).toBe(1);
  });

  it("the preview's count of hidden values includes the value masked in an attached file", async () => {
    // A connected route (a stand-in backend), so the preview is built; the preview calls no backend.
    const c = client(demo(), { bmoBackend: fakeBackend({}) });
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN({ element: "payments-service" })));
    expect(pv.user).toContain("20: token: •••");
    expect(pv.redactions).toBe(1);
  });

  it("the masked value is in the preview's list of what was masked, under the file and its line, and 'send as it is' sends it", () => {
    const dir = demo();
    const plan = planTask(env(dir), EXPLAIN({ element: "payments-service" }));
    const pack = packOf(plan);
    const hash = [...pack.index.attachments!.values()].find((a) => a.name === RUNBOOK)!.hash!;
    const masked = maskReportOf(plan, { pack, attachments: pack.attachments }).masked;
    expect(masked).toContainEqual(expect.objectContaining({ file: `attachment:${hash}`, line: 20, key: "token" }));
    const asIs = packOf(planTask(env(dir), { ...EXPLAIN({ element: "payments-service" }), sendAsIs: [{ file: `attachment:${hash}`, line: 20, key: "token" }] }));
    expect(blockOf(asIs, "attached-files")).toContain(`20: token: ${FAKE_TOKEN}`);
  });

  it("a diagram's pack lists the files of its boxes and lines and of the threads it holds, each once; an image is listed only and the manifest says so", () => {
    const pack = packOf(planTask(env(demo()), EXPLAIN({ diagram: CONTAINERS })));
    const lines = listLines(pack);
    expect(lines.map((l) => /^\d+\. "([^"]+)"/.exec(l)![1])).toEqual([RUNBOOK, SKETCH]);
    expect(lines[1]).toContain("(a PNG image, 2,408 bytes, sha256 ");
    expect(lines[1]).toContain("Where: attached to the comment thread c-0de0000001. Contents: not sent (dp does not send images, PDFs or Office files).");
    expect(blockOf(pack, "manifest")).toContain("- 1 attachment, contents not sent — left out on purpose: images, PDFs and Office files are listed only (dp cannot check them for secrets)");
    // No bytes of the image: not its header, not its data.
    for (const s of ["IHDR", "IDAT", "PNG\r\n"]) expect(text(pack)).not.toContain(s);
    // An element whose pack holds no attached file has no block.
    expect(blockOf(packOf(planTask(env(demo()), EXPLAIN({ element: "atm" }))), "attached-files")).toBe("");
  });

  it("images, PDFs and Office files are never read; a text file is read through the store", () => {
    const ws = readWorkspace(path.join(demo(), "architecture", "workspace.json"));
    const files = {
      [H("a")]: { type: "png" as const, size: 10 },
      [H("b")]: { type: "pdf" as const, size: 20 },
      [H("c")]: { type: "docx" as const, size: 30 },
      [H("d")]: { type: "xlsx" as const, size: 40 },
      [H("e")]: { type: "text" as const, size: 5, text: "hello" },
    };
    const reader = fakeReader(files);
    const lookup = (h: string) => (files[h] ? { type: files[h].type, size: files[h].size } : null);
    attachTo(
      ws,
      { type: "element", id: "atm" },
      { add: Object.entries(files).map(([hash, f], i) => ({ hash, name: `file-${i}.${f.type === "text" ? "txt" : f.type}` })) },
      { by: "Ana", at: "2026-01-01T00:00:00.000Z", lookup },
    );
    const out = attachedFiles(ws, { objects: ["atm"], notes: [], stickies: [], decisions: [], threads: [] }, reader);
    expect(reader.reads).toEqual([H("e")]);
    expect(out.items.map((i) => i.key)).toEqual(["attached-files", `attachment:${H("e")}`]);
    expect(out.items[0]!.text).toContain('"file-2.docx" (a Word document');
    expect(out.leftOut).toContainEqual({
      what: "4 attachments, contents not sent",
      reason: "left out on purpose: images, PDFs and Office files are listed only (dp cannot check them for secrets)",
      block: "attached-files",
    });
    // A stored file the store does not hold: listed, its contents named as not opened.
    const none = attachedFiles(ws, { objects: ["atm"], notes: [], stickies: [], decisions: [], threads: [] }, null);
    expect(none.items).toHaveLength(1);
    expect(none.leftOut.filter((l) => l.reason.startsWith("not opened: the file is not in this project's attachment store"))).toHaveLength(5);
  });

  it("a file on the person's computer is listed by its file name only and not read unless picked, in a pack and in dp context", async () => {
    const dir = demo();
    const outside = path.join(tmpDir(), "private-folder");
    fs.mkdirSync(outside);
    const file = path.join(outside, "on-call-plan.txt");
    fs.writeFileSync(file, "LOCALCONTENT that must never be read\n");
    const c = client(dir);
    await ok(c.post("/api/elements/payments-service/attachments", { add: [{ local: file }] }));
    const pack = packOf(planTask(env(dir), EXPLAIN({ element: "payments-service" })));
    const lines = listLines(pack);
    expect(lines[1]).toMatch(/^2\. "on-call-plan\.txt" \(a file on the person's computer, not read\)\. Attached by .+ Where: attached to container payments-service "Payments Service"\.$/);
    expect(blockOf(pack, "manifest")).toContain(
      "- 1 attachment on the person's computer, not read — left out on purpose: dp reads a file on the person's computer only when the person picks it for one question (it is listed by its file name only)",
    );
    for (const s of ["LOCALCONTENT", outside, "private-folder"]) expect(text(pack)).not.toContain(s);
    expect(localFileName("C:\\Users\\ana\\plan.docx")).toBe("plan.docx");
    expect(localFileName("~/")).toBe("(file)");

    // dp context: the same block, from the route and from the command.
    const ctx = await ok(c.get("/api/context", { target: "payments-service", format: "json" }));
    const block = (ctx.blocks as { name: string; text: string }[]).find((b) => b.name === "attached-files")!;
    expect(block.text).toContain('2. "on-call-plan.txt" (a file on the person\'s computer, not read).');
    expect(block.text).toContain("20: token: •••");
    for (const s of ["LOCALCONTENT", outside, FAKE_TOKEN]) expect(JSON.stringify(ctx)).not.toContain(s);
    const cli = dp("context", "payments-service", dir);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toContain("## attached-files");
    expect(cli.stdout).toContain('"on-call-plan.txt" (a file on the person\'s computer, not read)');
    for (const s of ["LOCALCONTENT", outside, FAKE_TOKEN]) expect(cli.stdout).not.toContain(s);
  });

  it("a file whose name dp never sends is listed and its contents are left out on purpose", async () => {
    const dir = demo();
    const c = client(dir);
    const up = await ok(c.upload("user=admin\nplain words\n", "credentials.txt"));
    await ok(c.post("/api/elements/payments-service/attachments", { add: [{ hash: up.hash, name: "credentials.txt" }] }));
    const pack = packOf(planTask(env(dir), EXPLAIN({ element: "payments-service" })));
    const line = listLines(pack).find((l) => l.includes('"credentials.txt"'))!;
    expect(line).toContain('Contents: not sent (the name matches "credentials*" (files that usually hold secrets are never sent)).');
    expect(blockOf(pack, "manifest")).toContain('- the contents of the attached file "credentials.txt" — left out on purpose: the name matches "credentials*"');
    expect(text(pack)).not.toContain("plain words");
  });

  it("drops items whole for the budget: the list first, then the contents; the manifest names what went", () => {
    const plan = planTask(env(demo()), EXPLAIN({ element: "payments-service" }));
    const x = (plan.inputs as { extras: { attachedFiles: PackItem[] } }).extras.attachedFiles;
    expect(x.map((i) => i.key)).toEqual(["attached-files", expect.stringMatching(/^attachment:[0-9a-f]{64}$/)]);
    // A share (0.05 of the whole) that holds the list but not the contents.
    const small = buildPack({ template: TEMPLATES["explain-object"], totalTokens: 2400, blocks: [{ name: "attached-files", items: x, head: ATTACHED_FILES_HEAD, joiner: "\n" }] });
    const block = blockOf(small, "attached-files");
    expect(block).toContain(`1. "${RUNBOOK}"`);
    expect(block).not.toContain("1: # Payments Service runbook");
    expect(blockOf(small, "manifest")).toContain(`- the contents of the attached file "${RUNBOOK}" — budget`);
    // Too small for the list too: nothing of the block, and both named.
    const none = buildPack({ template: TEMPLATES["explain-object"], totalTokens: 200, blocks: [{ name: "attached-files", items: x, head: ATTACHED_FILES_HEAD, joiner: "\n" }] });
    expect(blockOf(none, "attached-files")).toBe("");
    expect(blockOf(none, "manifest")).toContain("- the list of attached files — budget");
  });

  it("a question's preview says when attached files did not fit in their share", () => {
    const sel: Selectors = { task: "ask", text: "What does the runbook say?", refs: ["payments-service"], lens: "architect" };
    const roomy = planAsk(env(demo()), sel, { maxInputTokens: 1_000_000 });
    expect(roomy.ask!.trimmed.join("\n")).not.toContain("attached files");
    const tight = planAsk(env(demo()), sel, { maxInputTokens: 6000 });
    const dropped = packOf(tight).manifest.leftOut.filter((l) => l.block === "attached-files" && l.by === "share").length;
    expect(dropped).toBeGreaterThan(0);
    expect(tight.ask!.trimmed).toContain(`${dropped === 1 ? "One item" : `${dropped} items`} of the attached files (the list, or a file's contents) left out to stay within the size limit.`);
  });

  it("cuts a long text file at a line end after MAX_TEXT_BYTES and says where", () => {
    const ws = readWorkspace(path.join(demo(), "architecture", "workspace.json"));
    const long = Array.from({ length: 2000 }, (_, i) => `line ${i + 1} of the long notes`).join("\n");
    const reader = fakeReader({ [H("f")]: { type: "text", size: long.length, text: long } });
    attachTo(ws, { type: "element", id: "atm" }, { add: [{ hash: H("f"), name: "long.txt" }] }, { by: "Ana", at: "2026-01-01T00:00:00.000Z", lookup: () => ({ type: "text", size: long.length }) });
    const out = attachedFiles(ws, { objects: ["atm"], notes: [], stickies: [], decisions: [], threads: [] }, reader);
    const item = out.items[1]!;
    expect(Buffer.byteLength(item.text)).toBeLessThan(MAX_TEXT_BYTES + 3000);
    const m = /\(sha256 f{64}; first (\d+) of 2000 lines\)/.exec(item.text)!;
    expect(m).toBeTruthy();
    expect(out.leftOut).toContainEqual({ what: `the attached file "long.txt", lines ${Number(m[1]) + 1}-2000`, reason: `budget: cut after line ${m[1]}`, block: "attached-files", cut: true });
  });

  it("the same model and store give the same bytes", () => {
    const dir = demo();
    const a = packOf(planTask(env(dir), EXPLAIN({ diagram: CONTAINERS })));
    const b = packOf(planTask(env(dir), EXPLAIN({ diagram: CONTAINERS })));
    expect(blockOf(b, "attached-files")).toBe(blockOf(a, "attached-files"));
    expect(b.hash).toBe(a.hash);
  });
});

describe('cites of kind "attachment"', () => {
  it("hold for a file that was listed: by its name or a sha256 prefix, with lines and quotes from the contents sent", () => {
    const pack = packOf(planTask(env(demo()), EXPLAIN({ diagram: CONTAINERS })));
    const idx = pack.index;
    const hash = [...idx.attachments!.values()].find((a) => a.name === RUNBOOK)!.hash!;
    const byName = checkCite({ kind: "attachment", ref: RUNBOOK, lines: "24", quote: "Page the payments lead" }, idx, OPTS);
    expect(byName).toMatchObject({ ok: true, target: { to: "attachment", name: RUNBOOK, hash, from: 24, to_: 24 } });
    expect(citeKeys(byName)).toEqual([`attachment:${hash}`, `attachment:${RUNBOOK}`]);
    expect(checkCite({ kind: "attachment", ref: hash.slice(0, 10) }, idx, OPTS)).toMatchObject({ ok: true, target: { name: RUNBOOK } });
    expect(checkCite({ kind: "attachment", ref: `"${RUNBOOK.toUpperCase()}"` }, idx, OPTS)).toMatchObject({ ok: true });
    // A quote found in the contents gives its line; one in the list line holds too.
    expect(checkCite({ kind: "attachment", ref: RUNBOOK, quote: "hold new payments instead of failing them" }, idx, OPTS)).toMatchObject({ ok: true, target: { from: 8, to_: 8 } });
    expect(checkCite({ kind: "attachment", ref: SKETCH, quote: "Attached by Sam (architect)" }, idx, OPTS)).toMatchObject({ ok: true, target: { name: SKETCH } });
  });

  it("fail for what was not sent: an image's lines, a line past the end, the masked value, a file not listed", () => {
    const pack = packOf(planTask(env(demo()), EXPLAIN({ diagram: CONTAINERS })));
    const idx = pack.index;
    expect(checkCite({ kind: "attachment", ref: SKETCH, lines: "1" }, idx, OPTS)).toMatchObject({ ok: false, problem: "line 1 was not sent" });
    expect(checkCite({ kind: "attachment", ref: RUNBOOK, lines: "30-31" }, idx, OPTS)).toMatchObject({ ok: false, problem: "lines 30-31 were not sent" });
    expect(checkCite({ kind: "attachment", ref: RUNBOOK, quote: FAKE_TOKEN }, idx, OPTS)).toMatchObject({ ok: false, problem: "the quote is not in the cited material" });
    expect(checkCite({ kind: "attachment", ref: "other.md" }, idx, OPTS)).toMatchObject({ ok: false, problem: "not in the material sent" });
    // The element's pack does not hold the thread, so not its sketch.
    const element = packOf(planTask(env(demo()), EXPLAIN({ element: "payments-service" })));
    expect(checkCite({ kind: "attachment", ref: SKETCH }, element.index, OPTS)).toMatchObject({ ok: false, problem: "not in the material sent" });
  });

  it("two files with one name: the name is ambiguous, the sha256 holds", async () => {
    const dir = demo();
    const c = client(dir);
    const one = await ok(c.upload("First notes.\n", "notes.md"));
    const two = await ok(c.upload("Second notes.\n", "notes.md"));
    await ok(c.post("/api/elements/payments-controller/attachments", { add: [{ hash: one.hash, name: "notes.md" }] }));
    await ok(c.post("/api/elements/payment-validator/attachments", { add: [{ hash: two.hash, name: "notes.md" }] }));
    const pack = packOf(planTask(env(dir), EXPLAIN({ diagram: "components-payments-service" })));
    expect(listLines(pack).filter((l) => l.includes('"notes.md"'))).toHaveLength(2);
    const idx = pack.index;
    expect(checkCite({ kind: "attachment", ref: "notes.md" }, idx, OPTS)).toMatchObject({ ok: false, problem: "more than one attached file that was sent has that name: cite it by its sha256" });
    expect(checkCite({ kind: "attachment", ref: two.hash, lines: "1", quote: "Second notes." }, idx, OPTS)).toMatchObject({ ok: true, target: { name: "notes.md", hash: two.hash, from: 1, to_: 1 } });
    expect(checkCite({ kind: "attachment", ref: `sha256 ${one.hash.slice(0, 12)}` }, idx, OPTS)).toMatchObject({ ok: true, target: { hash: one.hash } });
  });
});

describe("real image, PDF and Office bytes", () => {
  it("are in no pack, preview or dp context: not raw, not as base64, not as a marker text inside them", async () => {
    const dir = demoDir({ withSampleNotes: true });
    const c = client(dir);
    const MARK = "PLANTEDMARKER-0451-secret-inside-a-binary";
    const png = Buffer.concat([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"), Buffer.from(MARK)]);
    const pdf = Buffer.from(`%PDF-1.4\n% ${MARK}\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n`);
    const { docx } = await import("./attachmentFiles.js");
    const doc = docx({ "word/document.xml": `<w:document>${MARK}</w:document>` });
    const files: [Buffer, string][] = [
      [png, "photo.png"],
      [pdf, "spec.pdf"],
      [doc, "plan.docx"],
    ];
    for (const [bytes, name] of files) {
      const up = await ok(c.upload(bytes, name));
      await ok(c.post("/api/elements/payments-service/attachments", { add: [{ hash: up.hash, name }] }));
    }
    const pack = planTask(env(dir), EXPLAIN({ element: "payments-service" })).pack!;
    const everything = [text(pack), JSON.stringify(await ok(c.get("/api/context", { target: "payments-service", format: "json" }))), dp("context", "payments-service", dir).stdout];
    for (const where of everything) {
      expect(where).toContain("photo.png");
      expect(where).toContain("spec.pdf");
      expect(where).toContain("plan.docx");
      for (const [bytes] of files) {
        expect(where).not.toContain(MARK);
        expect(where).not.toContain(bytes.toString("base64").slice(0, 40));
        expect(where).not.toContain(bytes.toString("latin1").slice(0, 24));
      }
    }
    expect(blockOf(pack, "manifest")).toContain("3 attachments, contents not sent");
  });
});
