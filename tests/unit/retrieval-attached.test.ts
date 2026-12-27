/** Attached files in `find` (Wave 14b): a text file by its masked words, any other and one whose name says that it holds secrets by its name, only when something refers to it, never a file on someone's computer, how many the limits left out, and in the same time as the code. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MASK } from "../../src/shared/secretFields.js";
import type { AttachedFile } from "../../src/assistant/retrieval/inFiles.js";
import { dropIndexOf } from "../../src/assistant/retrieval/store.js";
import type { FindFile } from "../../src/shared/types.js";
import { PDF, PNG } from "./attachmentFiles.js";
import { client, demoDir, ok, tmpDir, type Client } from "./helpers.js";
import { put, stubOpener } from "./openerFixture.js";
import { everything, findOnDisk, memoryCode, openGate, projectDir, write } from "./retrievalFixture.js";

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

/** `n` attached texts, each `size` bytes long at least. */
const texts = (n: number, read: (i: number) => void = () => {}, size = 0): AttachedFile[] =>
  Array.from({ length: n }, (_, i) => {
    const text = `The quokka ${i} runs.\n`.padEnd(size);
    return { hash: String(i).padStart(64, "0"), name: `list-${i}.txt`, type: "text", size: text.length, read: () => (read(i), Buffer.from(text)) };
  });
const NO_CODE_FILES = { source: memoryCode({}), gate: () => openGate() };

describe("more files than a search looks at", () => {
  const LEFT = "left out: a search looks at 500 attached files at most.";
  const BY_NAME = "searched by name only: a search reads 4 MB of their text at most.";
  /** The largest that is read, so 16 of them are 4 MB. */
  const LARGE = 256 * 1024;

  it("behind the 500th: how many were left out is said, for one and for several", async () => {
    for (const [n, said] of [
      [500, null],
      [501, `1 attached file was ${LEFT}`],
      [1_700, `1,200 attached files were ${LEFT}`],
    ] as const) {
      const opened: number[] = [];
      const r = await findOnDisk(tmpDir(), "quokka", { ...NO_CODE_FILES, attached: texts(n, (i) => opened.push(i)) });
      expect([r.files.length, r.cut, Math.max(...opened)], String(n)).toEqual([5, said, 499]);
    }
  });

  it("behind 4 MB of text: how many were searched by their name only, by which they are found", async () => {
    expect((await findOnDisk(tmpDir(), "quokka", { ...NO_CODE_FILES, attached: texts(16, undefined, LARGE) })).cut).toBeNull();
    const opened: number[] = [];
    const root = tmpDir();
    const attached = texts(17, (i) => opened.push(i), LARGE);
    const r = await findOnDisk(root, "16", { ...NO_CODE_FILES, attached });
    expect(r).toEqual({ files: [expect.objectContaining({ name: "list-16.txt", title: "text", text: "" })], cut: `1 attached file was ${BY_NAME}` });
    expect(opened).not.toContain(16);
    expect((await findOnDisk(root, "quokka", { ...NO_CODE_FILES, attached: texts(20, undefined, LARGE) })).cut).toBe(`4 attached files were ${BY_NAME}`);
    // Behind both limits: each is said.
    expect((await findOnDisk(root, "quokka", { ...NO_CODE_FILES, attached: texts(505, undefined, LARGE) })).cut).toBe(`5 attached files were ${LEFT} 484 attached files were ${BY_NAME}`);
    // A file that has no text to read is not one of them.
    const picture: AttachedFile = { hash: "f".repeat(64), name: "sketch.png", type: "png", size: LARGE, read: () => null };
    expect((await findOnDisk(root, "sketch", { ...NO_CODE_FILES, attached: [...texts(16, undefined, LARGE), picture] })).cut).toBeNull();
  });

  it("said behind what else cut the search, which does not count them", async () => {
    let t = 0;
    const gate = openGate({ mask: (_p, text) => ((t += 100), text) });
    const source = memoryCode(new Map(Array.from({ length: 100 }, (_, i) => [`f${i}.ts`, `const quokka = ${i};\n`])));
    const cut = async (attached: AttachedFile[]) => (await findOnDisk(tmpDir(), "quokka", { source, gate: () => gate, attached, now: () => t, budgetMs: 2_000 })).cut;
    const more = "in 2 seconds. Search again to go on from there.";
    expect(await cut(texts(503))).toBe(`Searched 520 of 600 files ${more} 3 attached files were ${LEFT}`);
    expect(await cut(texts(18, undefined, LARGE))).toBe(`Searched 36 of 116 files ${more} 2 attached files were ${BY_NAME}`);
  });
});

describe("the time of a search", () => {
  it("goes to them first: one whose text was not reached is found by its name until it is, and they count as files", async () => {
    const root = tmpDir();
    let t = 0;
    // Each look at the clock takes 300 ms, so an entry takes that long, and in two seconds seven are made.
    const search = (q: string) => findOnDisk(root, q, { ...NO_CODE_FILES, attached: texts(10), now: () => (t += 300), budgetMs: 2_000 });
    const first = await search("list");
    expect(first.cut).toBe("Searched 7 of 10 files in 2 seconds. Search again to go on from there.");
    const read = first.files.filter((f) => f.line !== undefined).map((f) => f.name);
    const left = first.files.filter((f) => f.line === undefined).map((f) => f.name);
    expect([read.length + left.length, left.sort()]).toEqual([5, ["list-7.txt", "list-8.txt", "list-9.txt"]]);
    // By now all are read. The last one, before that:
    dropIndexOf(root);
    expect((await search("list")).files.find((f) => f.name === "list-9.txt")).toEqual({
      kind: "attachment",
      hash: String(9).padStart(64, "0"),
      name: "list-9.txt",
      title: "text",
      text: "",
      words: ["list"],
    });
    const next = await search("quokka");
    expect(next.cut).toBeNull();
    expect(next.files.map((f) => f.text)).toEqual([0, 1, 2, 3, 4].map((i) => `The quokka ${i} runs.`));
  });

  it("is one for both: what they take is gone for the code, which is counted with them", async () => {
    const root = tmpDir();
    let t = 0;
    const code = memoryCode(new Map(Array.from({ length: 100 }, (_, i) => [`f${i}.ts`, `const quokka = ${i};\n`])));
    const gate = openGate({ mask: (_p, text) => ((t += 100), text) });
    const search = (attached: AttachedFile[]) => findOnDisk(root, "quokka", { source: code, gate: () => gate, attached, now: () => t, budgetMs: 2_000 });
    expect((await search(texts(3))).cut).toBe("Searched 23 of 103 files in 2 seconds. Search again to go on from there.");
    expect((await search(texts(3))).cut).toBe("Searched 43 of 103 files in 2 seconds. Search again to go on from there.");
  });

  it("without a limit all are read, and nothing is cut", async () => {
    let t = 0;
    const r = await findOnDisk(tmpDir(), "quokka", { ...NO_CODE_FILES, attached: texts(10), now: () => (t += 5_000), budgetMs: null });
    expect([r.files.length, r.cut]).toEqual([5, null]);
  });

  it("ends with the one who asked, or with the project: no further file is opened, and nothing is found", async () => {
    const gone = new AbortController();
    const removed = projectDir();
    const cases: [() => void, string, AbortSignal | undefined][] = [
      [() => gone.abort(), tmpDir(), gone.signal],
      [() => dropIndexOf(removed), removed, undefined],
    ];
    for (const [end, root, signal] of cases) {
      const opened: number[] = [];
      const attached = texts(10, (i) => {
        opened.push(i);
        if (i === 2) end();
      });
      expect(await findOnDisk(root, "quokka", { ...NO_CODE_FILES, attached, signal, save: true })).toEqual({ files: [], cut: null });
      expect(opened).toEqual([0, 1, 2]);
    }
    expect(fs.readdirSync(removed)).toEqual(["architecture"]);
  });
});
