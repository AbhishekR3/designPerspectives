/** Wave 16a files attached to comments: who attached a file is written so it always reads back (a typed name with a control character, a name of 300 characters), so the file stays listed and kept from removal; an attachments value dp cannot read is kept as written through a reply and a status change, is not shown, keeps its hashes from removal, and blocks a change of that comment's files. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AttachmentStore, attachmentsPath } from "../../src/core/attachments.js";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { attachmentEntry } from "../../src/core/modelEdits.js";
import { cleanAttacher, stableJson } from "../../src/core/util.js";
import { ageStoredFiles, PNG } from "./attachmentFiles.js";
import { client, demoDir, ok, type Client } from "./helpers.js";

const target = { type: "element", id: "atm" };
const AT = "2026-12-19T10:00:00.000Z";
const kept = async (c: Client, hash: string) => {
  expect((await ok(c.post("/api/attachments/remove-unused"))).removed).not.toContain(hash);
  expect((await c.get(`/api/attachments/${hash}`)).status).toBe(200);
};

describe("who attached a file to a comment", () => {
  it("is cleaned as every name on an attachment is: one line, no control or direction characters, at most 80 characters", () => {
    expect(cleanAttacher("  Sam \t Lee\n")).toBe("Sam Lee");
    expect(cleanAttacher("Sam\u0007 \u202eLee\u001b[31m")).toBe("Sam Lee[31m");
    expect(cleanAttacher("\u0000\u0007 ")).toBe("Anonymous");
    expect(cleanAttacher(undefined)).toBe("Anonymous");
    expect(cleanAttacher("y".repeat(300))).toBe("y".repeat(80));
    expect([...cleanAttacher("😀".repeat(100))]).toEqual(Array(80).fill("😀")); // a character is never cut in half
    const entry = (by: string) => attachmentEntry({ hash: "ab".repeat(32), name: "a.png", type: "png", size: 1, by: cleanAttacher(by), at: AT });
    for (const by of ["Sam\u0007", "x".repeat(300), "\n\t", "a\u0085b", "😀".repeat(150)]) expect(entry(by), JSON.stringify(by)).not.toBeNull();
  });

  it("a typed name with a control character: the comment keeps the name as typed, and its files stay listed and kept from removal", async () => {
    const dir = demoDir();
    const c = client(dir);
    const photo = await ok(c.upload(PNG, "board.png"));
    const notes = await ok(c.upload("Notes from the board.\n", "notes.txt"));
    const spec = await ok(c.upload("The spec.\n", "spec.txt"));
    const t = await ok(c.post("/api/comments", { kind: "comment", target, text: "The board.", author: "Sam\u0007 Lee", attachments: { add: [{ hash: photo.hash, name: "board.png" }] } }));
    expect(t.author).toBe("Sam\u0007 Lee"); // REC-01: the author is the name as typed
    await ok(c.post(`/api/comments/${t.id}/replies`, { text: "My notes.", author: "Ann\u001b[31m", attachments: { add: [{ hash: notes.hash, name: "notes.txt" }] } }));
    await ok(c.patch(`/api/comments/${t.id}`, { author: "Pat\u0007", attachments: { add: [{ hash: spec.hash, name: "spec.txt" }] } }));

    // Read back from disk, as a server started later reads it: an entry that does not read back would be gone, and its file
    // would count as unused.
    const later = client(dir);
    const listed = (await ok(later.get("/api/comments"))).threads[0];
    expect(listed.attachments).toEqual([expect.objectContaining({ hash: photo.hash, by: "Sam Lee" }), expect.objectContaining({ hash: spec.hash, by: "Pat" })]);
    expect(listed.replies[0].attachments).toEqual([expect.objectContaining({ hash: notes.hash, by: "Ann[31m" })]);
    ageStoredFiles(dir);
    expect((await ok(later.get("/api/attachments"))).unused).toEqual([]);
    for (const h of [photo.hash, notes.hash, spec.hash]) await kept(later, h);
  });

  it("a name of 300 characters is written as its first 80, so the entry reads back and its file is kept", async () => {
    const dir = demoDir();
    const c = client(dir);
    // A typed author is at most 80 characters (REC-01: a longer one is refused), so the store is given the long name directly.
    expect((await c.post("/api/comments", { kind: "comment", target, text: "x", author: "y".repeat(300) })).status).toBe(422);
    const files = new AttachmentStore(attachmentsPath(dir));
    const up = await files.put(PNG, "long.png");
    const store = new CommentStore(commentsPath(dir));
    const opts = { by: "x".repeat(300), at: AT, lookup: (h: string) => files.info(h) };
    const file = { add: [{ hash: up.hash, name: "long.png" }] };
    const t = store.add({ kind: "comment", target, text: "A long name.", author: "Ann", attachments: file }, opts);
    store.reply(t.id, { text: "Again.", author: "Ann", attachments: file }, opts);
    const read = new CommentStore(commentsPath(dir)).get(t.id)!;
    expect(read.attachments).toEqual([expect.objectContaining({ hash: up.hash, by: "x".repeat(80) })]);
    expect(read.replies[0]!.attachments).toEqual([expect.objectContaining({ hash: up.hash, by: "x".repeat(80) })]);
    ageStoredFiles(dir);
    await kept(client(dir), up.hash);
  });
});

describe("an attachments value dp cannot read", () => {
  const ID = "c-0123456789";

  it("is kept as written through a reply and a status change, is not shown, keeps its hashes, and blocks a change of that comment's files", async () => {
    // A thread file written by hand as dp writes it: the thread holds a readable entry and one whose time has a space in
    // it; its reply holds an entry with a control character in who attached it.
    const dir = demoDir();
    const store = new AttachmentStore(attachmentsPath(dir));
    const good = await store.put(PNG, "board.png");
    const bad = await store.put(Buffer.from("Bad time.\n"), "bad.txt");
    const odd = await store.put(Buffer.from("Odd name.\n"), "odd.txt");
    const attachments = [
      { hash: good.hash, name: "board.png", type: "png", size: good.size, by: "Sam", at: AT },
      { hash: bad.hash, name: "bad.txt", type: "text", size: bad.size, by: "Sam", at: "2026-12-19 10:00" },
    ];
    const reply = { id: "r-0123456789", author: "Ann", at: AT, text: "Mine.", attachments: [{ hash: odd.hash, name: "odd.txt", type: "text", size: odd.size, by: "Ann\u0007", at: AT }] };
    const head = { id: ID, kind: "comment", target, author: "Sam", at: AT, text: "Two files." };
    const file = path.join(commentsPath(dir), `${ID}.json`);
    fs.mkdirSync(commentsPath(dir), { recursive: true });
    fs.writeFileSync(file, stableJson({ ...head, attachments, status: "open", replies: [reply] }));
    const c = client(dir);

    // Shown as far as it can be read; the value as written is never sent.
    const listed = (await ok(c.get("/api/comments"))).threads.find((t: { id: string }) => t.id === ID);
    expect(listed.attachments).toEqual([expect.objectContaining({ hash: good.hash })]);
    expect(listed.replies[0].attachments).toBeUndefined();
    expect(Object.keys(listed)).not.toContain("kept");
    expect(Object.keys(listed.replies[0])).not.toContain("kept");

    // A reply and a status change write the thread again: both values go back byte for byte.
    await ok(c.post(`/api/comments/${ID}/replies`, { text: "A second reply.", author: "Pat" }));
    await ok(c.patch(`/api/comments/${ID}`, { status: "resolved", author: "Pat" }));
    const onDisk = JSON.parse(fs.readFileSync(file, "utf-8"));
    const expected = { ...head, attachments, status: "resolved", resolvedBy: "Pat", resolvedAt: onDisk.resolvedAt, replies: [reply, onDisk.replies[1]] };
    expect(fs.readFileSync(file, "utf-8")).toBe(stableJson(expected));
    expect(onDisk.replies[1]).toMatchObject({ author: "Pat", text: "A second reply." });

    // Every hash the value holds is kept from removal, the unreadable entries' too.
    ageStoredFiles(dir);
    expect((await ok(c.get("/api/attachments"))).unused).toEqual([]);
    for (const h of [good.hash, bad.hash, odd.hash]) await kept(c, h);

    // A change of that comment's files is refused, and the file stays as it is.
    const before = fs.readFileSync(file, "utf-8");
    for (const change of [{ add: [{ hash: odd.hash, name: "odd.txt" }] }, { remove: [good.hash] }, { remove: [bad.hash] }]) {
      const r = await c.patch(`/api/comments/${ID}`, { attachments: change });
      expect(r.status, JSON.stringify(change)).toBe(422);
      expect(r.json().detail).toBe(`This comment has an attached file dp cannot read, so dp will not change its files. Fix "attachments" in architecture/comments/${ID}.json first.`);
    }
    expect(fs.readFileSync(file, "utf-8")).toBe(before);
    // Its text can still change; the value goes back as it was.
    await ok(c.patch(`/api/comments/${ID}`, { text: "Two files, one unreadable." }));
    expect(JSON.parse(fs.readFileSync(file, "utf-8")).attachments).toEqual(attachments);
  });

  it("a value that is not a list is kept as written too", async () => {
    const dir = demoDir();
    const file = path.join(commentsPath(dir), `${ID}.json`);
    fs.mkdirSync(commentsPath(dir), { recursive: true });
    const data = { id: ID, kind: "question", target, author: "Sam", at: AT, text: "Which one?", attachments: { hash: "cd".repeat(32) }, status: "open" };
    fs.writeFileSync(file, stableJson(data));
    const c = client(dir);
    const t = await ok(c.post(`/api/comments/${ID}/replies`, { text: "This one.", author: "Ann" }));
    expect(t.attachments).toBeUndefined();
    const onDisk = JSON.parse(fs.readFileSync(file, "utf-8"));
    expect(onDisk.attachments).toEqual({ hash: "cd".repeat(32) });
    expect(new CommentStore(commentsPath(dir), { readOnly: true }).keptAttachments()).toEqual([{ id: ID, text: JSON.stringify({ hash: "cd".repeat(32) }) }]);
  });
});
