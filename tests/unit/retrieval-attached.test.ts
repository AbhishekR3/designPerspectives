/** Attached files in `find` (Wave 14b): a text file by its masked words, any other and one whose name says that it holds secrets by its name, only when something refers to it, and never a file on someone's computer. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MASK } from "../../src/shared/secretFields.js";
import type { FindFile } from "../../src/shared/types.js";
import { PDF, PNG } from "./attachmentFiles.js";
import { client, demoDir, ok, tmpDir, type Client } from "./helpers.js";
import { put, stubOpener } from "./openerFixture.js";
import { everything, findOnDisk, write } from "./retrievalFixture.js";

const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
const RUNBOOK = `Runbook\n\nFirst restart the quokka.\nThen call the wombat.\ntoken: ${TOKEN}\n`;

const ELEMENT = "payments-service";
const upload = async (c: Client, bytes: Uint8Array | string, name: string): Promise<string> => (await ok(c.upload(bytes, name))).hash;
async function attach(c: Client, bytes: Uint8Array | string, name: string, to = ELEMENT): Promise<string> {
  const hash = await upload(c, bytes, name);
  await ok(c.post(`/api/elements/${to}/attachments`, { add: [{ hash, name }] }));
  return hash;
}
const attached = async (c: Client, q: string): Promise<FindFile[]> => (await ok(c.get("/api/find", { q }))).files.files.filter((f: FindFile) => f.kind === "attachment");
const names = async (c: Client, q: string): Promise<string[]> => (await attached(c, q)).map((f) => f.name);

describe("a text file", () => {
  it("is found by its words, at the line that has most of them", async () => {
    const c = client(demoDir());
    const hash = await attach(c, RUNBOOK, "runbook.md");
    expect(await attached(c, "call wombat")).toEqual([{ kind: "attachment", hash, name: "runbook.md", from: 1, to: 5, title: "", line: 4, text: "Then call the wombat.", words: ["call", "wombat"] }]);
  });

  it("from Windows, with a byte order mark: the same line", async () => {
    const c = client(demoDir());
    await attach(c, `\ufeff${RUNBOOK.replaceAll("\n", "\r\n")}`, "runbook.txt");
    expect(await attached(c, "wombat")).toEqual([expect.objectContaining({ line: 4, text: "Then call the wombat." })]);
  });

  it("is masked: a secret in it finds nothing and is not shown", async () => {
    const c = client(demoDir());
    await attach(c, RUNBOOK, "runbook.md");
    for (const q of [TOKEN, TOKEN.slice(4)]) expect(await names(c, q), q).toEqual([]);
    const [f] = await attached(c, "token");
    expect(f).toMatchObject({ line: 5, text: expect.stringContaining(MASK) });
    expect(JSON.stringify(f)).not.toContain("ghp_");
  });

  it("whose name says that it holds secrets is found by that name alone, and says what kind of file it is", async () => {
    const c = client(demoDir());
    const hash = await attach(c, "The quokka is wombat.\n", "client-secrets.txt");
    expect(await names(c, "quokka wombat")).toEqual([]);
    expect(await attached(c, "client secrets")).toEqual([{ kind: "attachment", hash, name: "client-secrets.txt", title: "text", text: "", words: ["client", "secrets"] }]);
  });

  it("that is too long, or was changed outside dp, is found by its name alone", async () => {
    const dir = demoDir();
    const c = client(dir);
    await attach(c, `${"The quokka runs.\n".repeat(17_000)}`, "long-list.txt");
    const hash = await attach(c, "A wombat walks.\n", "changed-list.txt");
    expect(await names(c, "wombat")).toEqual(["changed-list.txt"]);
    fs.writeFileSync(path.join(dir, "architecture", "attachments", `${hash}.txt`), "A walrus walks.\n");
    for (const q of ["quokka", "wombat", "walrus"]) expect(await names(c, q), q).toEqual([]);
    expect((await names(c, "list")).sort()).toEqual(["changed-list.txt", "long-list.txt"]);
  });
});

describe("another file", () => {
  it("is found by its name, never by its bytes", async () => {
    const c = client(demoDir());
    const hash = await attach(c, PNG, "network-sketch.png");
    await attach(c, PDF, "contract.pdf");
    expect(await attached(c, "the network")).toEqual([{ kind: "attachment", hash, name: "network-sketch.png", title: "a PNG image", text: "", words: ["network"] }]);
    for (const q of ["Catalog", "endobj", "IHDR"]) expect(await names(c, q), q).toEqual([]);
  });
});

describe("which files", () => {
  it("one that nothing refers to is not found, and one is found for whatever refers to it", async () => {
    const c = client(demoDir());
    const loose = await upload(c, "A lonely quokka.\n", "loose.txt");
    expect(await names(c, "quokka loose")).toEqual([]);
    const ways: [string, () => Promise<unknown>][] = [
      ["a comment", () => ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: ELEMENT }, text: "See", attachments: { add: [{ hash: loose, name: "a.txt" }] } }))],
      ["a decision", () => ok(c.post("/api/decisions", { title: "Keep it", attachments: { add: [{ hash: loose, name: "b.txt" }] } }))],
      ["a note", () => ok(c.patch(`/api/elements/${ELEMENT}`, { notes: `See [it](attachment:${loose})` }))],
    ];
    for (const [what, put] of ways) {
      await put();
      expect(
        (await attached(c, "quokka")).map((f) => f.hash),
        what,
      ).toEqual([loose]); // once, however many refer to it
      if (what !== "a comment") {
        await ok(c.post("/api/undo"));
        expect(await names(c, "quokka"), `${what}, undone`).toEqual([]);
        continue;
      }
      const { threads } = await ok(c.get("/api/comments"));
      await ok(c.delete(`/api/comments/${threads[0].id}`));
      expect(await names(c, "quokka"), "after the comment is deleted").toEqual([]);
    }
  });

  it("one that only a draft refers to is found in that draft, and one that only main has any more is not", async () => {
    const c = client(demoDir());
    await attach(c, "A quokka on main.\n", "main.txt");
    const { id } = await ok(c.post("/api/drafts", { title: "Next" }));
    const d = c.at(`draft:${id}`);
    await attach(d, "A quokka in the draft.\n", "draft.txt");
    expect((await names(d, "quokka")).sort()).toEqual(["draft.txt", "main.txt"]);
    expect(await names(c, "quokka")).toEqual(["main.txt"]);
    await ok(d.post(`/api/elements/${ELEMENT}/attachments`, { remove: [(await attached(c, "quokka"))[0]!.hash] }));
    expect(await names(d, "quokka")).toEqual(["draft.txt"]);
  });

  it("a file on someone's computer is not opened and not listed, by its words or by its name", async () => {
    const files = tmpDir();
    const local = put(files, "quokka-notes.txt", "The walrus lives here.\n");
    const opener = stubOpener();
    const c = client(demoDir(), { opener }).from("127.0.0.1");
    await ok(c.post(`/api/elements/${ELEMENT}/attachments`, { add: [{ local }] }));
    const was = everything(files);
    for (const q of ["walrus", "quokka notes", path.basename(files)]) {
      const r = await c.get("/api/find", { q });
      expect(
        r.json().files.files.filter((f: FindFile) => f.kind === "attachment"),
        q,
      ).toEqual([]);
      expect(r.text, q).not.toContain(files);
    }
    expect([opener.calls, everything(files)]).toEqual([[], was]);
  });

  it("five at most, after the pieces of the code folder, best first and the same twice", async () => {
    const dir = demoDir();
    fs.writeFileSync(path.join(dir, "sample_code/api/quokka.ts"), "const quokka = 1;\n");
    const c = client(dir);
    for (let i = 0; i < 7; i++) await attach(c, `${"quokka ".repeat(i + 1)}${"and more words ".repeat(20)}\n`, `f${i}.txt`);
    const r = (await ok(c.get("/api/find", { q: "quokka" }))).files.files as FindFile[];
    expect(r.map((f) => f.name)).toEqual(["sample_code/api/quokka.ts", "f6.txt", "f5.txt", "f4.txt", "f3.txt", "f2.txt"]);
    expect((await ok(c.get("/api/find", { q: "quokka" }))).files.files).toEqual(r);
  });

  it("when dp cannot tell which files those are, the code is searched and the answer says why they are not", async () => {
    const root = tmpDir();
    write(root, { "src/a.ts": "const quokka = 1;\n" });
    const problem = "It cannot be told.";
    expect(await findOnDisk(root, "quokka", { attached: { problem } })).toMatchObject({ files: [{ path: "src/a.ts" }], cut: null, problem });
    const both = await findOnDisk(root, "quokka", { attached: { problem }, gate: () => ({ problem: "closed." }) });
    expect(both).toEqual({ files: [], cut: null, problem: `The code was not searched: closed. ${problem}` });
  });
});
