/** Comments, ideas and questions on elements, relationships and diagrams (REC-01). */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COMMENT_MAX } from "../../src/shared/types.js";
import { CommentStore, commentsPath, MAX_FILE_BYTES, MAX_REPLIES, MAX_THREADS, parseThread } from "../../src/core/comments.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { stableJson } from "../../src/core/util.js";
import { client, demoDir, ok, tmpDir, type TestUser } from "./helpers.js";

const target = { type: "element", id: "api-application" };
const post = (c: ReturnType<typeof client>, body: object) => c.post("/api/comments", body);

describe("comment threads", () => {
  it("starts empty, adds, replies, resolves, reopens and deletes", async () => {
    const dir = demoDir();
    const c = client(dir);
    expect((await ok(c.get("/api/comments"))).threads).toEqual([]);
    expect(fs.existsSync(commentsPath(dir))).toBe(false);

    const t = await ok(post(c, { kind: "question", target, diagram: "containers-internet-banking", text: "  Why not a queue here?  ", author: "Sam" }));
    expect(t).toMatchObject({ kind: "question", target, author: "Sam", text: "Why not a queue here?", status: "open", replies: [], diagram: "containers-internet-banking" });
    expect(t.missing).toBeUndefined();

    const r = await ok(c.post(`/api/comments/${t.id}/replies`, { text: "Latency.", author: "Kim" }));
    expect(r.replies).toMatchObject([{ author: "Kim", text: "Latency." }]);

    const done = await ok(c.patch(`/api/comments/${t.id}`, { status: "resolved", author: "Kim" }));
    expect(done).toMatchObject({ status: "resolved", resolvedBy: "Kim" });
    const again = await ok(c.patch(`/api/comments/${t.id}`, { status: "open" }));
    expect(again.status).toBe("open");
    expect(again.resolvedBy).toBeUndefined();

    const edited = await ok(c.patch(`/api/comments/${t.id}`, { text: "Why not a queue?", kind: "idea" }));
    expect(edited).toMatchObject({ text: "Why not a queue?", kind: "idea" });

    const gone = await ok(c.delete(`/api/comments/${t.id}/replies/${r.replies[0].id}`));
    expect(gone.replies).toEqual([]);
    await ok(c.delete(`/api/comments/${t.id}`));
    expect((await ok(c.get("/api/comments"))).threads).toEqual([]);
  });

  it("keeps each thread in architecture/comments/<id>.json, with a stable layout, and survives a restart", async () => {
    const dir = demoDir();
    const c = client(dir);
    const t = await ok(post(c, { kind: "idea", target: { type: "diagram", id: "landscape" }, text: "Show the mainframe", author: "Sam" }));
    const t2 = await ok(post(c, { kind: "comment", target, text: "Second", author: "Kim" }));
    expect(t.id).toMatch(/^c-[0-9a-f]{10}$/);
    expect(fs.readdirSync(commentsPath(dir)).sort()).toEqual([`${t.id}.json`, `${t2.id}.json`].sort());
    const text = fs.readFileSync(path.join(commentsPath(dir), `${t.id}.json`), "utf-8");
    expect(text).toBe(stableJson(JSON.parse(text)));
    expect(Object.keys(JSON.parse(text))).toEqual(["id", "kind", "target", "author", "at", "text", "status"]);
    // A reply changes only that thread's file.
    const other = fs.readFileSync(path.join(commentsPath(dir), `${t2.id}.json`), "utf-8");
    await ok(c.post(`/api/comments/${t.id}/replies`, { text: "Yes" }));
    expect(fs.readFileSync(path.join(commentsPath(dir), `${t2.id}.json`), "utf-8")).toBe(other);
    expect((await ok(client(dir).get("/api/comments"))).threads.map((x: any) => x.id)).toEqual([t.id, t2.id]);
    await ok(c.delete(`/api/comments/${t.id}`));
    expect(fs.readdirSync(commentsPath(dir))).toEqual([`${t2.id}.json`]);
  });

  it("lists threads made in the same millisecond in the order they were made", () => {
    const store = new CommentStore(path.join(tmpDir(), "comments"), { now: () => Date.parse("2026-01-01T00:00:00.000Z") });
    const texts = Array.from({ length: 30 }, (_, i) => `t${i}`);
    for (const text of texts) store.add({ kind: "comment", target, text, author: "A" });
    expect(store.list().map((t) => t.text)).toEqual(texts);
  });

  it("flags what the shown version no longer has", async () => {
    const c = client(demoDir());
    await ok(post(c, { kind: "comment", target: { type: "element", id: "nope" }, text: "orphan" }));
    await ok(post(c, { kind: "comment", target: { type: "diagram", id: "no-such-diagram" }, text: "orphan too" }));
    await ok(post(c, { kind: "comment", target: { type: "relationship", id: "nope" }, text: "and this" }));
    await ok(post(c, { kind: "comment", target, text: "fine" }));
    const threads = (await ok(c.get("/api/comments"))).threads;
    expect(threads.map((t: any) => !!t.missing)).toEqual([true, true, true, false]);
  });

  it("refuses bad input with a message", async () => {
    const c = client(demoDir());
    expect(COMMENT_MAX).toBe(6000);
    await ok(post(c, { kind: "comment", target, text: "x".repeat(COMMENT_MAX) }));
    for (const [body, msg] of [
      [{ kind: "comment", target, text: "   " }, /empty/],
      [{ kind: "comment", target, text: "x".repeat(COMMENT_MAX + 1) }, /at most/],
      [{ kind: "rant", target, text: "hi" }, /kind must be/],
      [{ kind: "comment", target: { type: "planet", id: "x" }, text: "hi" }, /needs a target/],
      [{ kind: "comment", text: "hi" }, /needs a target/],
      [{ kind: "comment", target, text: "hi", author: "x".repeat(81) }, /at most 80/],
    ] as [object, RegExp][]) {
      const r = await post(c, body);
      expect(r.status, JSON.stringify(body)).toBe(422);
      expect(r.json().detail).toMatch(msg);
    }
    expect((await c.post("/api/comments/c-missing/replies", { text: "hi" })).status).toBe(404);
    expect((await c.patch("/api/comments/c-missing", { status: "resolved" })).status).toBe(404);
    expect((await c.delete("/api/comments/c-missing")).status).toBe(404);
    const t = await ok(post(c, { kind: "comment", target, text: "hi" }));
    expect((await c.patch(`/api/comments/${t.id}`, {})).status).toBe(422);
    expect((await c.patch(`/api/comments/${t.id}`, { status: "done" })).status).toBe(422);
  });

  it("does not change the model, its history or its files", async () => {
    const dir = demoDir();
    const c = client(dir);
    const before = ["workspace.json", "designperspectives.json"].map((f) => fs.readFileSync(path.join(dir, "architecture", f), "utf-8"));
    const state = await ok(c.get("/api/state"));
    await ok(post(c, { kind: "comment", target, text: "hi" }));
    const after = await ok(c.get("/api/state"));
    expect(after.version).toBe(state.version);
    expect(after.canUndo).toBe(false);
    expect(["workspace.json", "designperspectives.json"].map((f) => fs.readFileSync(path.join(dir, "architecture", f), "utf-8"))).toEqual(before);
  });

  it("can be written whichever version is shown, drafts included", async () => {
    const c = client(demoDir());
    const d = await ok(c.post("/api/drafts", { title: "Try it" }));
    const t = await ok(c.at(`draft:${d.id}`).post("/api/comments", { kind: "comment", target, text: "in a draft" }));
    expect((await ok(c.get("/api/comments"))).threads.map((x: any) => x.id)).toEqual([t.id]);
  });

  it("reads the comments.json of an earlier dp as it is, splits it into thread files on the first write, dropping invalid entries", () => {
    const dir = tmpDir();
    const folder = path.join(dir, "architecture", "comments");
    const ok1 = { id: "c-00000000a1", kind: "comment", target: { type: "element", id: "a" }, author: "A", at: "2026-01-01T00:00:00Z", text: "hi", status: "open" };
    const legacy = path.join(dir, "architecture", "comments.json");
    fs.mkdirSync(path.dirname(legacy));
    const text = JSON.stringify({
      threads: [
        ok1,
        { id: "c-2" },
        { ...ok1, kind: "rant", id: "c-00000000a3" },
        ok1,
        {
          ...ok1,
          id: "c-00000000a4",
          replies: [
            { id: "r", text: "" },
            { id: "r2", text: "yes", at: "2026-01-02T00:00:00Z" },
          ],
        },
        { ...ok1, id: "hand-made", text: "an id dp did not give" },
      ],
    });
    fs.writeFileSync(legacy, text);
    const store = new CommentStore(folder);
    const threads = store.list();
    expect(threads.map((t) => t.id).slice(0, 2)).toEqual(["c-00000000a1", "c-00000000a4"]);
    expect(threads[1]!.replies).toMatchObject([{ id: "r2", author: "Anonymous" }]);
    // A hand-made id gets one made from it, the same each time.
    expect(threads[2]).toMatchObject({ text: "an id dp did not give" });
    expect(threads[2]!.id).toMatch(/^c-[0-9a-f]{10}$/);
    // Reading changes nothing on disk.
    expect(fs.existsSync(folder)).toBe(false);
    expect(fs.readFileSync(legacy, "utf-8")).toBe(text);
    expect(store.problems()).toEqual([]);

    // The first write splits it, then makes the change.
    store.edit("c-00000000a1", { text: "edited after the split" });
    expect(fs.readdirSync(folder).sort()).toEqual(threads.map((t) => `${t.id}.json`).sort());
    expect(fs.existsSync(legacy)).toBe(false);
    expect(fs.readFileSync(`${legacy}.migrated`, "utf-8")).toBe(text);

    // The old file is back (e.g. from another branch) beside the split folder: it is ignored and listed, never split again.
    fs.writeFileSync(legacy, text);
    const again = new CommentStore(folder);
    expect(again.list().map((t) => t.id)).toEqual(threads.map((t) => t.id));
    expect(again.get("c-00000000a1")!.text).toBe("edited after the split");
    expect(again.problems()).toEqual([
      { file: "architecture/comments.json", reason: "comments.json from an earlier dp is beside comments/ and is ignored; copy any threads you need by hand, then delete it." },
    ]);
    again.add({ kind: "comment", target, text: "new", author: "A" });
    expect(fs.readFileSync(legacy, "utf-8")).toBe(text);
  });

  it("an earlier comments.json that cannot be read is left as it is, and every write is refused until it is fixed", async () => {
    const dir = demoDir();
    const c = client(dir);
    const legacy = path.join(dir, "architecture", "comments.json");
    const broken = '<<<<<<< HEAD\n{"threads": []}\n=======\n{"threads": [1]}\n>>>>>>> other\n';
    fs.writeFileSync(legacy, broken);
    const list = await ok(c.get("/api/comments"));
    expect(list.threads).toEqual([]);
    expect(list.unreadable).toEqual([{ file: "architecture/comments.json", reason: "it has git conflict markers" }]);
    const message = "architecture/comments.json (from an earlier dp) could not be read (it has git conflict markers), so dp will not write any comments until it is fixed or removed.";
    const id = "c-0000000001";
    for (const r of [
      await post(c, { kind: "comment", target, text: "new" }),
      await c.post(`/api/comments/${id}/replies`, { text: "hi" }),
      await c.patch(`/api/comments/${id}`, { status: "resolved" }),
      await c.delete(`/api/comments/${id}`),
    ]) {
      expect(r.status).toBe(422);
      expect(r.json().detail).toBe(message);
    }
    expect(fs.readFileSync(legacy, "utf-8")).toBe(broken);
    expect(fs.existsSync(commentsPath(dir))).toBe(false);

    // Fixed by hand: the next write splits it, and writes work again.
    fs.writeFileSync(legacy, JSON.stringify({ threads: [{ id, kind: "idea", target, author: "A", at: "2026-01-01T00:00:00Z", text: "old", status: "open" }] }));
    await ok(post(c, { kind: "comment", target, text: "new" }));
    const after = await ok(c.get("/api/comments"));
    expect(after.threads.map((x: any) => x.text)).toEqual(["old", "new"]);
    expect(after.unreadable).toBeUndefined();
    expect(fs.existsSync(`${legacy}.migrated`)).toBe(true);

    // Broken again beside the split folder: listed and ignored, and writes go on.
    fs.writeFileSync(legacy, broken);
    expect((await ok(c.get("/api/comments"))).unreadable).toEqual([
      { file: "architecture/comments.json", reason: "comments.json from an earlier dp is beside comments/ and is ignored; copy any threads you need by hand, then delete it." },
    ]);
    await ok(c.post(`/api/comments/${id}/replies`, { text: "still works" }));
  });

  // Root ignores folder permissions, so this needs an ordinary user.
  it.skipIf(process.getuid?.() === 0)("a split that fails half-way renames nothing, keeps no thread file and is tried again", () => {
    const dir = tmpDir();
    const folder = path.join(dir, "architecture", "comments");
    fs.mkdirSync(folder, { recursive: true });
    const legacy = `${folder}.json`;
    fs.writeFileSync(legacy, JSON.stringify({ threads: [{ id: "c-0000000001", kind: "idea", target, author: "A", at: "2026-01-01T00:00:00Z", text: "old", status: "open" }] }));
    // The thread files can be written, but the old file cannot be renamed.
    fs.chmodSync(path.dirname(folder), 0o500);
    try {
      const store = new CommentStore(folder);
      expect(store.problems()).toEqual([]);
      expect(() => store.add({ kind: "comment", target, text: "new", author: "A" })).toThrow(
        "architecture/comments.json (from an earlier dp) could not be split into one file per thread: a file could not be written or renamed (EACCES). Nothing was changed; dp tries again on the next change.",
      );
      expect(fs.existsSync(legacy)).toBe(true);
      expect(fs.readdirSync(folder)).toEqual([]);
      expect(store.list().map((t) => t.text)).toEqual(["old"]);
      fs.chmodSync(path.dirname(folder), 0o700);
      store.add({ kind: "comment", target, text: "new", author: "A" });
      expect(store.list().map((t) => t.text)).toEqual(["old", "new"]);
      expect(fs.existsSync(legacy)).toBe(false);
    } finally {
      fs.chmodSync(path.dirname(folder), 0o700);
    }
  });

  it("a thread file that cannot be read is listed and never written over; the other threads keep working", async () => {
    const dir = demoDir();
    const c = client(dir);
    const bad = await ok(post(c, { kind: "comment", target, text: "will break" }));
    const good = await ok(post(c, { kind: "comment", target, text: "fine" }));
    const folder = commentsPath(dir);
    const broken = '<<<<<<< HEAD\n{"id": "x"}\n=======\n{"id": "y"}\n>>>>>>> other\n';
    fs.writeFileSync(path.join(folder, `${bad.id}.json`), broken);
    fs.writeFileSync(path.join(folder, "notes.json"), "{}");
    fs.writeFileSync(path.join(folder, "c-00000000ff.json"), JSON.stringify({ ...good, id: "c-00000000fe" }));
    fs.writeFileSync(path.join(folder, "c-00000000fd.json"), "not json");
    const list = await ok(c.get("/api/comments"));
    expect(list.threads.map((t: any) => t.id)).toEqual([good.id]);
    expect(list.unreadable).toEqual(
      [
        { file: `architecture/comments/${bad.id}.json`, reason: "it has git conflict markers" },
        { file: "architecture/comments/notes.json", reason: "the name is not one dp gives (c- and 10 hex digits, then .json)" },
        { file: "architecture/comments/c-00000000ff.json", reason: "the id in it is not its file name" },
        { file: "architecture/comments/c-00000000fd.json", reason: "it is not valid JSON" },
      ].sort((a, b) => (a.file < b.file ? -1 : 1)),
    );
    const message = `architecture/comments/${bad.id}.json could not be read, so dp will not write over it. Fix or remove the file.`;
    for (const r of [
      await c.post(`/api/comments/${bad.id}/replies`, { text: "hi" }),
      await c.patch(`/api/comments/${bad.id}`, { status: "resolved" }),
      await c.patch(`/api/comments/${bad.id}`, { text: "new words" }),
      await c.delete(`/api/comments/${bad.id}`),
      await c.delete(`/api/comments/${bad.id}/replies/r-0000000000`),
    ]) {
      expect(r.status).toBe(422);
      expect(r.json().detail).toBe(message);
    }
    expect(fs.readFileSync(path.join(folder, `${bad.id}.json`), "utf-8")).toBe(broken);
    await ok(c.post(`/api/comments/${good.id}/replies`, { text: "still works" }));
    await ok(post(c, { kind: "comment", target, text: "a new thread still works" }));
    // Fixed by hand, it is read again.
    fs.writeFileSync(path.join(folder, `${bad.id}.json`), JSON.stringify(bad));
    expect((await ok(c.get("/api/comments"))).threads.map((t: any) => t.text)).toEqual(["will break", "fine", "a new thread still works"]);
  });

  it("a --read-only server reads an earlier comments.json as it is and does not split it", async () => {
    const dir = demoDir();
    const legacy = path.join(dir, "architecture", "comments.json");
    const text = JSON.stringify({ threads: [{ id: "c-0000000001", kind: "idea", target, author: "A", at: "2026-01-01T00:00:00Z", text: "old", status: "open" }] });
    fs.writeFileSync(legacy, text);
    const ro = client(dir, { readOnly: true });
    expect((await ok(ro.get("/api/comments"))).threads.map((t: any) => t.text)).toEqual(["old"]);
    expect(fs.readFileSync(legacy, "utf-8")).toBe(text);
    expect(fs.existsSync(commentsPath(dir))).toBe(false);
  });

  /** A thread file with a dp ID, in the layout the store writes. */
  const writeThread = (folder: string, i: number, body: object, compact = false) => {
    const id = `c-${i.toString(16).padStart(10, "0")}`;
    const data = { id, kind: "comment", target, author: "A", at: "2026-01-01T00:00:00.000Z", status: "open", ...body };
    fs.writeFileSync(path.join(folder, `${id}.json`), compact ? JSON.stringify(data) : stableJson(data));
    return id;
  };
  const folderBytes = (folder: string) => fs.readdirSync(folder).reduce((n, f) => n + fs.statSync(path.join(folder, f)).size, 0);

  it("refuses a change that would take the threads past 10 MB, and forgets it; deleting still works", () => {
    const folder = path.join(tmpDir(), "architecture", "comments");
    fs.mkdirSync(folder, { recursive: true });
    // Threads about 200 KB under the cap, in the layout the store writes.
    const per = fs.statSync(path.join(folder, `${writeThread(folder, 0, { text: "x".repeat(3900) })}.json`)).size;
    const count = Math.floor((MAX_FILE_BYTES - 200_000) / per);
    for (let i = 1; i < count; i++) writeThread(folder, i, { text: "x".repeat(3900) });
    expect(folderBytes(folder)).toBeLessThan(MAX_FILE_BYTES);
    const store = new CommentStore(folder);
    const first = "c-0000000000";
    let refused: unknown = null;
    for (let i = 0; i < 200 && !refused; i++) {
      try {
        store.reply(first, { text: "y".repeat(COMMENT_MAX), author: "B" });
      } catch (e) {
        refused = e;
      }
    }
    expect(refused).toBeInstanceOf(ModelError);
    expect((refused as Error).message).toBe("The comments file would grow past 10 MB. Delete resolved threads first.");
    expect(folderBytes(folder)).toBeLessThanOrEqual(MAX_FILE_BYTES);
    const n = store.get(first)!.replies.length;
    expect(n).toBeGreaterThan(0); // the replies before the cap were kept
    expect(() => store.add({ kind: "comment", target, text: "z".repeat(COMMENT_MAX), author: "B" })).toThrow(/10 MB/);
    expect(store.list()).toHaveLength(count); // the refused thread is not kept in memory either
    expect(new CommentStore(folder).get(first)!.replies).toHaveLength(n);
    store.remove("c-0000000001");
    expect(store.list()).toHaveLength(count - 1);
  });

  it("threads already over 10 MB (written compactly by hand) can shrink: deleting works, growing does not", () => {
    const folder = path.join(tmpDir(), "architecture", "comments");
    fs.mkdirSync(folder, { recursive: true });
    const at = "2026-01-01T00:00:00.000Z";
    const count = Math.ceil((MAX_FILE_BYTES * 1.03) / 3700);
    for (let i = 0; i < count; i++) writeThread(folder, i, { text: "x".repeat(3500), replies: [{ id: `r-${i}`, author: "B", at, text: "y" }] }, true);
    expect(folderBytes(folder)).toBeGreaterThan(MAX_FILE_BYTES);
    const store = new CommentStore(folder);
    const id = (i: number) => `c-${i.toString(16).padStart(10, "0")}`;
    expect(() => store.add({ kind: "comment", target, text: "z", author: "B" })).toThrow(/10 MB/);
    expect(() => store.reply(id(1), { text: "z", author: "B" })).toThrow(/10 MB/);
    expect(store.list()).toHaveLength(count);
    store.removeReply(id(1), "r-1");
    expect(store.get(id(1))!.replies).toEqual([]);
    store.remove(id(0));
    expect(store.list()).toHaveLength(count - 1);
    // Deleting went through to the files, and a change that makes the threads smaller is allowed too.
    expect(fs.readdirSync(folder)).toHaveLength(count - 1);
    store.edit(id(2), { text: "shorter" });
    expect(store.get(id(2))!.text).toBe("shorter");
  });

  it("refuses the 5,001st thread and the 201st reply", () => {
    const folder = path.join(tmpDir(), "architecture", "comments");
    fs.mkdirSync(folder, { recursive: true });
    const replies = Array.from({ length: MAX_REPLIES }, (_, i) => ({ id: `r-${i}`, author: "B", at: "2026-01-01T00:00:00.000Z", text: "y" }));
    for (let i = 0; i < MAX_THREADS; i++) writeThread(folder, i, { text: "x", ...(i === 0 ? { replies } : {}) }, true);
    const store = new CommentStore(folder);
    expect(() => store.add({ kind: "comment", target, text: "one more", author: "A" })).toThrow(`This project already has ${MAX_THREADS} comment threads. Resolve and delete some first.`);
    expect(() => store.reply("c-0000000000", { text: "one more", author: "A" })).toThrow(`A thread can have at most ${MAX_REPLIES} replies. Start a new thread instead.`);
  });

  it("picks up files changed on disk", () => {
    const folder = path.join(tmpDir(), "comments");
    const store = new CommentStore(folder);
    const one = store.add({ kind: "comment", target, text: "one", author: "A" });
    const other = new CommentStore(folder);
    other.add({ kind: "idea", target, text: "two", author: "B" });
    expect(store.list().map((t) => t.text)).toEqual(["one", "two"]);
    other.edit(one.id, { text: "one, edited" });
    expect(store.get(one.id)!.text).toBe("one, edited");
    other.remove(one.id);
    expect(store.list().map((t) => t.text)).toEqual(["two"]);
  });
});

describe("comments and roles", () => {
  const users: TestUser[] = [
    { name: "architect", role: "architect" },
    { name: "engineer", role: "engineer" },
    { name: "viewer", role: "viewer" },
  ];

  it("every role can comment, reply and resolve, and the name is the signed-in user's", async () => {
    const c = client(demoDir(), { users });
    for (const role of ["architect", "engineer", "viewer"]) {
      const me = await c.as(role);
      expect((await ok(me.get("/api/state"))).can.comment).toBe(true);
      const t = await ok(post(me, { kind: "question", target, text: `from ${role}`, author: "Someone Else" }));
      expect(t.author).toBe(role);
      await ok(me.post(`/api/comments/${t.id}/replies`, { text: "ok" }));
      expect((await ok(me.patch(`/api/comments/${t.id}`, { status: "resolved" }))).resolvedBy).toBe(role);
    }
  });

  it("needs a sign-in when sign-in is on", async () => {
    const c = client(demoDir(), { users });
    expect((await c.get("/api/comments")).status).toBe(401);
    expect((await post(c, { kind: "comment", target, text: "hi" })).status).toBe(401);
  });

  it("only the author or an architect can change or delete a thread or reply", async () => {
    const c = client(demoDir(), { users });
    const [arch, eng, view] = [await c.as("architect"), await c.as("engineer"), await c.as("viewer")];
    const t = await ok(post(eng, { kind: "comment", target, text: "mine" }));
    const r = (await ok(eng.post(`/api/comments/${t.id}/replies`, { text: "reply" }))).replies[0];
    expect((await view.patch(`/api/comments/${t.id}`, { text: "hijack" })).status).toBe(403);
    expect((await view.delete(`/api/comments/${t.id}`)).status).toBe(403);
    expect((await view.delete(`/api/comments/${t.id}/replies/${r.id}`)).status).toBe(403);
    expect((await ok(view.patch(`/api/comments/${t.id}`, { status: "resolved" }))).status).toBe("resolved");
    expect((await ok(eng.patch(`/api/comments/${t.id}`, { text: "mine, edited" }))).text).toBe("mine, edited");
    await ok(arch.delete(`/api/comments/${t.id}/replies/${r.id}`));
    await ok(arch.delete(`/api/comments/${t.id}`));
  });

  it("an engineer and a viewer delete their own thread and reply; an engineer cannot delete another person's; an architect can", async () => {
    const c = client(demoDir(), { users });
    const [arch, eng, view] = [await c.as("architect"), await c.as("engineer"), await c.as("viewer")];
    for (const me of [eng, view]) {
      const t = await ok(post(me, { kind: "comment", target, text: "own" }));
      const r = (await ok(me.post(`/api/comments/${t.id}/replies`, { text: "own reply" }))).replies[0];
      await ok(me.delete(`/api/comments/${t.id}/replies/${r.id}`));
      await ok(me.delete(`/api/comments/${t.id}`));
    }
    const t = await ok(post(view, { kind: "comment", target, text: "viewer's" }));
    const r = (await ok(view.post(`/api/comments/${t.id}/replies`, { text: "viewer's reply" }))).replies[0];
    expect((await eng.delete(`/api/comments/${t.id}/replies/${r.id}`)).status).toBe(403);
    expect((await eng.delete(`/api/comments/${t.id}`)).status).toBe(403);
    await ok(arch.delete(`/api/comments/${t.id}/replies/${r.id}`));
    await ok(arch.delete(`/api/comments/${t.id}`));
  });

  it("with sign-in off, anyone may delete a thread or reply (every caller counts as an architect)", async () => {
    const c = client(demoDir());
    const t = await ok(post(c, { kind: "comment", target, text: "mine", author: "Sam" }));
    const r = (await ok(c.post(`/api/comments/${t.id}/replies`, { text: "mine too", author: "Sam" }))).replies[0];
    expect(r.author).toBe("Sam");
    const other = await ok(post(c, { kind: "comment", target, text: "theirs", author: "Alex" }));
    await ok(c.delete(`/api/comments/${t.id}/replies/${r.id}`));
    await ok(c.delete(`/api/comments/${t.id}`));
    // A thread under a different typed name goes just as well: the name decides nothing here.
    await ok(c.delete(`/api/comments/${other.id}`));
    expect((await ok(c.get("/api/comments"))).threads).toHaveLength(0);
  });

  it("a --read-only server reads an earlier comments.json as it is and does not split it", async () => {
    const dir = demoDir();
    const legacy = path.join(dir, "architecture", "comments.json");
    const text = JSON.stringify({ threads: [{ id: "c-0000000001", kind: "idea", target, author: "A", at: "2026-01-01T00:00:00Z", text: "old", status: "open" }] });
    fs.writeFileSync(legacy, text);
    const ro = client(dir, { readOnly: true });
    expect((await ok(ro.get("/api/comments"))).threads.map((t: any) => t.text)).toEqual(["old"]);
    expect(fs.readFileSync(legacy, "utf-8")).toBe(text);
    expect(fs.existsSync(commentsPath(dir))).toBe(false);
  });

  /** A thread file with a dp ID, in the layout the store writes. */
  const writeThread = (folder: string, i: number, body: object, compact = false) => {
    const id = `c-${i.toString(16).padStart(10, "0")}`;
    const data = { id, kind: "comment", target, author: "A", at: "2026-01-01T00:00:00.000Z", status: "open", ...body };
    fs.writeFileSync(path.join(folder, `${id}.json`), compact ? JSON.stringify(data) : stableJson(data));
    return id;
  };
  const folderBytes = (folder: string) => fs.readdirSync(folder).reduce((n, f) => n + fs.statSync(path.join(folder, f)).size, 0);

  it("refuses a change that would take the threads past 10 MB, and forgets it; deleting still works", () => {
    const folder = path.join(tmpDir(), "architecture", "comments");
    fs.mkdirSync(folder, { recursive: true });
    // Threads about 200 KB under the cap, in the layout the store writes.
    const per = fs.statSync(path.join(folder, `${writeThread(folder, 0, { text: "x".repeat(3900) })}.json`)).size;
    const count = Math.floor((MAX_FILE_BYTES - 200_000) / per);
    for (let i = 1; i < count; i++) writeThread(folder, i, { text: "x".repeat(3900) });
    expect(folderBytes(folder)).toBeLessThan(MAX_FILE_BYTES);
    const store = new CommentStore(folder);
    const first = "c-0000000000";
    let refused: unknown = null;
    for (let i = 0; i < 200 && !refused; i++) {
      try {
        store.reply(first, { text: "y".repeat(COMMENT_MAX), author: "B" });
      } catch (e) {
        refused = e;
      }
    }
    expect(refused).toBeInstanceOf(ModelError);
    expect((refused as Error).message).toBe("The comments file would grow past 10 MB. Delete resolved threads first.");
    expect(folderBytes(folder)).toBeLessThanOrEqual(MAX_FILE_BYTES);
    const n = store.get(first)!.replies.length;
    expect(n).toBeGreaterThan(0); // the replies before the cap were kept
    expect(() => store.add({ kind: "comment", target, text: "z".repeat(COMMENT_MAX), author: "B" })).toThrow(/10 MB/);
    expect(store.list()).toHaveLength(count); // the refused thread is not kept in memory either
    expect(new CommentStore(folder).get(first)!.replies).toHaveLength(n);
    store.remove("c-0000000001");
    expect(store.list()).toHaveLength(count - 1);
  });

  it("threads already over 10 MB (written compactly by hand) can shrink: deleting works, growing does not", () => {
    const folder = path.join(tmpDir(), "architecture", "comments");
    fs.mkdirSync(folder, { recursive: true });
    const at = "2026-01-01T00:00:00.000Z";
    const count = Math.ceil((MAX_FILE_BYTES * 1.03) / 3700);
    for (let i = 0; i < count; i++) writeThread(folder, i, { text: "x".repeat(3500), replies: [{ id: `r-${i}`, author: "B", at, text: "y" }] }, true);
    expect(folderBytes(folder)).toBeGreaterThan(MAX_FILE_BYTES);
    const store = new CommentStore(folder);
    const id = (i: number) => `c-${i.toString(16).padStart(10, "0")}`;
    expect(() => store.add({ kind: "comment", target, text: "z", author: "B" })).toThrow(/10 MB/);
    expect(() => store.reply(id(1), { text: "z", author: "B" })).toThrow(/10 MB/);
    expect(store.list()).toHaveLength(count);
    store.removeReply(id(1), "r-1");
    expect(store.get(id(1))!.replies).toEqual([]);
    store.remove(id(0));
    expect(store.list()).toHaveLength(count - 1);
    // Deleting went through to the files, and a change that makes the threads smaller is allowed too.
    expect(fs.readdirSync(folder)).toHaveLength(count - 1);
    store.edit(id(2), { text: "shorter" });
    expect(store.get(id(2))!.text).toBe("shorter");
  });

  it("refuses the 5,001st thread and the 201st reply", () => {
    const folder = path.join(tmpDir(), "architecture", "comments");
    fs.mkdirSync(folder, { recursive: true });
    const replies = Array.from({ length: MAX_REPLIES }, (_, i) => ({ id: `r-${i}`, author: "B", at: "2026-01-01T00:00:00.000Z", text: "y" }));
    for (let i = 0; i < MAX_THREADS; i++) writeThread(folder, i, { text: "x", ...(i === 0 ? { replies } : {}) }, true);
    const store = new CommentStore(folder);
    expect(() => store.add({ kind: "comment", target, text: "one more", author: "A" })).toThrow(`This project already has ${MAX_THREADS} comment threads. Resolve and delete some first.`);
    expect(() => store.reply("c-0000000000", { text: "one more", author: "A" })).toThrow(`A thread can have at most ${MAX_REPLIES} replies. Start a new thread instead.`);
  });

  it("picks up files changed on disk", () => {
    const folder = path.join(tmpDir(), "comments");
    const store = new CommentStore(folder);
    const one = store.add({ kind: "comment", target, text: "one", author: "A" });
    const other = new CommentStore(folder);
    other.add({ kind: "idea", target, text: "two", author: "B" });
    expect(store.list().map((t) => t.text)).toEqual(["one", "two"]);
    other.edit(one.id, { text: "one, edited" });
    expect(store.get(one.id)!.text).toBe("one, edited");
    other.remove(one.id);
    expect(store.list().map((t) => t.text)).toEqual(["two"]);
  });
});

describe("comments and roles", () => {
  const users: TestUser[] = [
    { name: "architect", role: "architect" },
    { name: "engineer", role: "engineer" },
    { name: "viewer", role: "viewer" },
  ];

  it("every role can comment, reply and resolve, and the name is the signed-in user's", async () => {
    const c = client(demoDir(), { users });
    for (const role of ["architect", "engineer", "viewer"]) {
      const me = await c.as(role);
      expect((await ok(me.get("/api/state"))).can.comment).toBe(true);
      const t = await ok(post(me, { kind: "question", target, text: `from ${role}`, author: "Someone Else" }));
      expect(t.author).toBe(role);
      await ok(me.post(`/api/comments/${t.id}/replies`, { text: "ok" }));
      expect((await ok(me.patch(`/api/comments/${t.id}`, { status: "resolved" }))).resolvedBy).toBe(role);
    }
  });

  it("needs a sign-in when sign-in is on", async () => {
    const c = client(demoDir(), { users });
    expect((await c.get("/api/comments")).status).toBe(401);
    expect((await post(c, { kind: "comment", target, text: "hi" })).status).toBe(401);
  });

  it("only the author or an architect can change or delete a thread or reply", async () => {
    const c = client(demoDir(), { users });
    const [arch, eng, view] = [await c.as("architect"), await c.as("engineer"), await c.as("viewer")];
    const t = await ok(post(eng, { kind: "comment", target, text: "mine" }));
    const r = (await ok(eng.post(`/api/comments/${t.id}/replies`, { text: "reply" }))).replies[0];
    expect((await view.patch(`/api/comments/${t.id}`, { text: "hijack" })).status).toBe(403);
    expect((await view.delete(`/api/comments/${t.id}`)).status).toBe(403);
    expect((await view.delete(`/api/comments/${t.id}/replies/${r.id}`)).status).toBe(403);
    expect((await ok(view.patch(`/api/comments/${t.id}`, { status: "resolved" }))).status).toBe("resolved");
    expect((await ok(eng.patch(`/api/comments/${t.id}`, { text: "mine, edited" }))).text).toBe("mine, edited");
    await ok(arch.delete(`/api/comments/${t.id}/replies/${r.id}`));
    await ok(arch.delete(`/api/comments/${t.id}`));
  });

  it("an engineer and a viewer delete their own thread and reply; an engineer cannot delete another person's; an architect can", async () => {
    const c = client(demoDir(), { users });
    const [arch, eng, view] = [await c.as("architect"), await c.as("engineer"), await c.as("viewer")];
    for (const me of [eng, view]) {
      const t = await ok(post(me, { kind: "comment", target, text: "own" }));
      const r = (await ok(me.post(`/api/comments/${t.id}/replies`, { text: "own reply" }))).replies[0];
      await ok(me.delete(`/api/comments/${t.id}/replies/${r.id}`));
      await ok(me.delete(`/api/comments/${t.id}`));
    }
    const t = await ok(post(view, { kind: "comment", target, text: "viewer's" }));
    const r = (await ok(view.post(`/api/comments/${t.id}/replies`, { text: "viewer's reply" }))).replies[0];
    expect((await eng.delete(`/api/comments/${t.id}/replies/${r.id}`)).status).toBe(403);
    expect((await eng.delete(`/api/comments/${t.id}`)).status).toBe(403);
    await ok(arch.delete(`/api/comments/${t.id}/replies/${r.id}`));
    await ok(arch.delete(`/api/comments/${t.id}`));
  });

  it("with sign-in off, the typed name can delete its own thread and reply", async () => {
    const c = client(demoDir());
    const t = await ok(post(c, { kind: "comment", target, text: "mine", author: "Sam" }));
    const r = (await ok(c.post(`/api/comments/${t.id}/replies`, { text: "mine too", author: "Sam" }))).replies[0];
    expect(r.author).toBe("Sam");
    await ok(c.delete(`/api/comments/${t.id}/replies/${r.id}`));
    await ok(c.delete(`/api/comments/${t.id}`));
    expect((await ok(c.get("/api/comments"))).threads).toHaveLength(0);
  });

  it("a --read-only server takes no comments but still shows them", async () => {
    const dir = demoDir();
    await ok(post(client(dir), { kind: "comment", target, text: "before" }));
    const ro = client(dir, { readOnly: true });
    expect((await ok(ro.get("/api/state"))).can.comment).toBe(false);
    expect((await ok(ro.get("/api/comments"))).threads).toHaveLength(1);
    expect((await post(ro, { kind: "comment", target, text: "after" })).status).toBe(403);
  });
});

describe("notes placed on a diagram", () => {
  const diagramTarget = { type: "diagram", id: "containers-internet-banking" };
  const users: TestUser[] = [
    { name: "architect", role: "architect" },
    { name: "viewer", role: "viewer" },
  ];

  it("a diagram thread can be created with a position, moved, and taken off again", async () => {
    const dir = demoDir();
    const c = client(dir);
    const t = await ok(post(c, { kind: "idea", target: diagramTarget, text: "Split this", position: { x: 120.456, y: -40 } }));
    expect(t.position).toEqual({ x: 120.46, y: -40 });
    const moved = await ok(c.patch(`/api/comments/${t.id}`, { position: { x: 5, y: 6 } }));
    expect(moved.position).toEqual({ x: 5, y: 6 });
    expect(moved).toMatchObject({ author: t.author, at: t.at, text: "Split this", status: "open" });
    const file = JSON.parse(fs.readFileSync(path.join(commentsPath(dir), `${t.id}.json`), "utf-8"));
    expect(Object.keys(file)).toEqual(["id", "kind", "target", "position", "author", "at", "text", "status"]);
    expect(file.position).toEqual({ x: 5, y: 6 });
    const cleared = await ok(c.patch(`/api/comments/${t.id}`, { position: null }));
    expect(cleared.position).toBeUndefined();
    expect((await ok(c.get("/api/comments"))).threads[0].position).toBeUndefined();
  });

  it("refuses a bad position on write and drops one on read", async () => {
    const c = client(demoDir());
    for (const position of [{ x: 1 }, { x: "1", y: 2 }, { x: 2e6, y: 0 }, "here", []]) {
      expect((await post(c, { kind: "comment", target: diagramTarget, text: "x", position })).status).toBe(422);
    }
    const t = await ok(post(c, { kind: "comment", target: diagramTarget, text: "ok" }));
    expect((await c.patch(`/api/comments/${t.id}`, { position: { x: 0, y: -1e7 } })).status).toBe(422);
    expect((await c.patch(`/api/comments/${t.id}`, { position: { x: null, y: 0 } })).status).toBe(422);
    // an element thread has no position, whichever way one is sent
    expect((await post(c, { kind: "comment", target, text: "x", position: { x: 1, y: 1 } })).status).toBe(422);
    const el = await ok(post(c, { kind: "comment", target, text: "x" }));
    expect((await c.patch(`/api/comments/${el.id}`, { position: { x: 1, y: 1 } })).status).toBe(422);

    const base = { kind: "comment", author: "A", at: "2026-01-01T00:00:00Z", text: "hi", status: "open" };
    const parsed = [
      { ...base, id: "a", target: diagramTarget, position: { x: 1, y: "2" } },
      { ...base, id: "b", target: diagramTarget, position: { x: 3, y: 4 } },
      { ...base, id: "c", target, position: { x: 3, y: 4 } },
    ].map(parseThread);
    expect(parsed.map((p) => p!.position)).toEqual([undefined, { x: 3, y: 4 }, undefined]);
  });

  it("every role can move a note, and a read-only server cannot", async () => {
    const dir = demoDir();
    const c = client(dir, { users });
    const arch = await c.as("architect");
    const t = await ok(post(arch, { kind: "comment", target: diagramTarget, text: "mine", position: { x: 1, y: 1 } }));
    const view = await c.as("viewer");
    const moved = await ok(view.patch(`/api/comments/${t.id}`, { position: { x: 9, y: 9 } }));
    expect(moved).toMatchObject({ position: { x: 9, y: 9 }, author: "architect", text: "mine" });
    const dir2 = demoDir();
    const open = client(dir2);
    const t2 = await ok(post(open, { kind: "comment", target: diagramTarget, text: "x", position: { x: 9, y: 9 } }));
    const ro = client(dir2, { readOnly: true });
    expect((await ok(ro.get("/api/comments"))).threads[0].position).toEqual({ x: 9, y: 9 });
    expect((await ro.patch(`/api/comments/${t2.id}`, { position: { x: 0, y: 0 } })).status).toBe(403);
  });

  it("a placed note survives edits and replies", async () => {
    const c = client(demoDir());
    const t = await ok(post(c, { kind: "question", target: diagramTarget, text: "Why?", position: { x: 10, y: 20 } }));
    await ok(c.post(`/api/comments/${t.id}/replies`, { text: "Because." }));
    await ok(c.patch(`/api/comments/${t.id}`, { status: "resolved" }));
    await ok(c.patch(`/api/comments/${t.id}`, { text: "Why so?" }));
    expect((await ok(c.get("/api/comments"))).threads[0]).toMatchObject({ position: { x: 10, y: 20 }, text: "Why so?", status: "resolved" });
  });
});
