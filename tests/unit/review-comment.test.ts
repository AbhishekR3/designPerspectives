/** "Turn into a comment" on a row of a design review (Wave 31): what the comment is about when nobody says, one thread for a row while it exists, a thread that is resolved, deleted or cannot be read, and nothing left when half of it fails. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChecklistItem, CommentTarget, DesignReviewCommentResponse, DesignReviewRow } from "../../src/shared/types.js";
import { client, ok, type Client } from "./helpers.js";
import { at, findingsOf, LOOP, patch, projectOf, readItem, refused, review, rowFrom, start, watched, type Picks } from "./reviewFixture.js";

const CYCLE = "structure/cycle";
const LANDSCAPE: CommentTarget = { type: "diagram", id: "landscape" };
const ALREADY = "This row was turned into a comment already. Reply there, or delete that comment first.";

let dir: string;
let c: Client;
beforeEach(() => {
  dir = projectOf(LOOP, { presets: { structure: true } });
  c = client(dir);
});
afterEach(() => vi.restoreAllMocks());

const loopId = async (): Promise<string> => (await findingsOf(c, CYCLE))[0]!.id;
const send = (item: ChecklistItem, body: object = {}) => c.post(`/api/checklist/${item.id}/comment`, { text: "What do we do?", kind: "question", ...body });
const comment = (item: ChecklistItem, body: object = {}): Promise<DesignReviewCommentResponse> => ok(send(item, body));
/** The row made from `from` in a new review of these picks, answered with "Present". */
async function answered(from: string, picks: Picks): Promise<ChecklistItem> {
  return patch(c, rowFrom(await start(c, picks), from), { verdict: "present" });
}
const rowOf = async (item: ChecklistItem): Promise<DesignReviewRow> => (await review(c, item.review!.id)).rows.find((r) => r.item.id === item.id)!;
const threads = async (): Promise<{ id: string; target: CommentTarget }[]> => (await ok(c.get("/api/comments"))).threads;

describe("what the comment is about", () => {
  it("what the row is about, else the part that is reviewed, else the landscape", async () => {
    const loop = await loopId();
    const about = async (from: string, picks: Picks) => (await comment(await answered(from, picks))).thread.target;
    expect(await about(loop, { scope: at("shop"), findings: [loop] })).toEqual(at("a"));
    expect(await about(CYCLE, { scope: at("shop"), rules: [CYCLE] })).toEqual(at("shop"));
    expect(await about("loop", { scope: at("b"), list: true })).toEqual(at("b"));
    expect(await about("loop", { list: true })).toEqual(LANDSCAPE);
  });

  it("the next of them that is still there, when what the row or the review is about was deleted", async () => {
    const loop = await loopId();
    const part = await answered(loop, { scope: at("shop"), findings: [loop] });
    const own = await answered(loop, { scope: at("a"), findings: [loop] });
    await ok(c.post("/api/elements/delete", { ids: ["a"] }));
    expect((await comment(part)).thread.target).toEqual(at("shop"));
    expect((await comment(own)).thread.target).toEqual(LANDSCAPE);
  });

  it("what the person chose, when the model has it", async () => {
    const targets: CommentTarget[] = [
      { type: "element", id: "vault" },
      { type: "relationship", id: "a--b" },
      { type: "diagram", id: "containers-shop" },
    ];
    for (const target of targets) {
      const { thread, item } = await comment(await answered("loop", { scope: at("shop"), list: true }), { target });
      expect([thread.target, item.comment]).toEqual([target, thread.id]);
    }
    // Nothing chosen, said in so many words.
    expect((await comment(await answered("loop", { scope: at("shop"), list: true }), { target: null })).thread.target).toEqual(at("shop"));
  });

  it("nothing that is not there, and then no thread is made", async () => {
    const item = await answered("loop", { list: true });
    const { files } = await watched(dir, async () => {
      for (const target of [
        { type: "element", id: "nobody" },
        { type: "relationship", id: "a--d" },
        { type: "diagram", id: "containers-nobody" },
      ]) {
        await refused(send(item, { target }), 422, "What the comment is about is not in this version of the model.");
      }
      for (const target of [{ type: "project", id: "x" }, { type: "element" }, "a"]) await refused(send(item, { target }), 422, /^A comment needs a target: /);
    });
    expect(files).toEqual([]);
  });

  it("has the text and the kind of the person, not the row's, and the note stays on the row", async () => {
    const item = await patch(c, await answered("loop", { list: true }), { answer: "A calls B calls C" });
    const { thread, item: after } = await comment(item, { text: "  Cut it at **B**  ", kind: "idea" });
    expect(thread).toMatchObject({ text: "Cut it at **B**", kind: "idea", status: "open", replies: [] });
    expect(after).toMatchObject({ verdict: "present", answer: "A calls B calls C", comment: thread.id });
  });
});

describe("one comment for a row", () => {
  it("is refused while its thread exists, resolved or not, and allowed again once that was deleted", async () => {
    const item = await answered("loop", { list: true });
    expect((await rowOf(item)).thread).toBeUndefined();
    const { thread } = await comment(item);
    expect((await rowOf(item)).thread).toEqual({ id: thread.id, status: "open" });
    const again = async () => {
      const { files } = await watched(dir, () => refused(send(item), 409, ALREADY));
      expect(files).toEqual([]);
    };
    await again();
    await ok(c.patch(`/api/comments/${thread.id}`, { status: "resolved" }));
    expect((await rowOf(item)).thread).toEqual({ id: thread.id, status: "resolved" });
    await again();
    await ok(c.delete(`/api/comments/${thread.id}`));
    expect((await rowOf(item)).thread).toEqual({ id: thread.id, status: "deleted" });
    const second = (await comment(item)).thread;
    expect(second.id).not.toBe(thread.id);
    expect((await rowOf(item)).thread).toEqual({ id: second.id, status: "open" });
    expect((await threads()).map((t) => t.id)).toEqual([second.id]);
  });

  it("another row has its own, and another verdict later leaves the comment", async () => {
    const { rows } = await start(c, { list: true });
    const [one, two] = [await patch(c, rows[0]!, { verdict: "present" }), await patch(c, rows[1]!, { verdict: "possible" })];
    const ids = [(await comment(one)).thread.id, (await comment(two)).thread.id];
    expect(new Set(ids).size).toBe(2);
    await patch(c, one, { verdict: "not-found" });
    expect((await rowOf(one)).thread).toEqual({ id: ids[0], status: "open" });
    await patch(c, two, { verdict: null });
    expect((await rowOf(two)).item).toMatchObject({ status: "open", comment: ids[1] });
  });

  it("is refused too while dp cannot read the file of the thread: it is not gone", async () => {
    const item = await answered("loop", { list: true });
    const { thread } = await comment(item);
    fs.writeFileSync(path.join(dir, "architecture", "comments", `${thread.id}.json`), "<<<<<<< HEAD");
    c = client(dir);
    expect((await rowOf(item)).thread).toEqual({ id: thread.id, status: "open" });
    const { files } = await watched(dir, () => refused(send(item), 409, ALREADY));
    expect(files).toEqual([]);
  });

  it("two presses at the same moment make one", async () => {
    const item = await answered("loop", { list: true });
    const both = await Promise.all([send(item), send(item)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await threads()).toHaveLength(1);
  });
});

describe("a comment that cannot be made whole", () => {
  /** From now on no file under this folder of `architecture/` gets its name. */
  const failIn = (folder: string): void => {
    const real = fs.renameSync.bind(fs);
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to).includes(`${path.sep}${folder}${path.sep}`)) throw Object.assign(new Error(`ENOSPC: no space left on device, rename '${String(from)}'`), { code: "ENOSPC" });
      real(from, to);
    });
  };

  it.each(["checklist", "comments"])("leaves no thread and no link when architecture/%s/ cannot be written, and works the next time", async (folder) => {
    const item = await answered("loop", { list: true });
    const { answer: r, files } = await watched(dir, async () => {
      failIn(folder);
      const failed = await send(item);
      vi.restoreAllMocks();
      return failed;
    });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.text).not.toContain(path.basename(dir));
    expect(files).toEqual([]);
    expect(await threads()).toEqual([]);
    expect((await rowOf(item)).thread).toBeUndefined();
    const { thread } = await comment(item);
    expect([(await threads()).map((t) => t.id), readItem(dir, item.id).comment]).toEqual([[thread.id], thread.id]);
  });
});
