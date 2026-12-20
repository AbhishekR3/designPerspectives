/** Wave 2b: notes, sticky notes, comment threads and roles in BMO's packs (REC-03, COD-11): whole notes whatever the lens, stickies by diagram and object, comments by the author's permission or a pick, labelled blocks, resolved threads dropped first, the new cites and the threads a person may pick. */

import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkCite } from "../../src/assistant/citations.js";
import { buildPack, type ContextPack } from "../../src/assistant/contextPack.js";
import { commentItems, SIGN_IN_OFF, type AuthorLookup } from "../../src/assistant/packComments.js";
import { noteItems } from "../../src/assistant/packNotes.js";
import { TEMPLATES } from "../../src/assistant/prompts.js";
import { destinationOf, parseSelectors, planTask, previewOf, type BmoEnv, type Selectors } from "../../src/assistant/runTask.js";
import { defaultSettings } from "../../src/assistant/settings.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { NOTES_KEY } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import type { CommentThread } from "../../src/shared/types.js";
import { demoDir } from "./helpers.js";

const LONG_NOTE = `First paragraph of the note.\n\n- a list item\n- another one\n\n${"Long words to pass two thousand characters. ".repeat(60)}LAST-WORDS-OF-THE-NOTE`;

/** The demo with its sticky notes, and a long note with line breaks on API Application. */
function project(): string {
  const dir = demoDir({ withSampleNotes: true });
  const file = path.join(dir, "architecture", "workspace.json");
  const ws = readWorkspace(file);
  const api = ws.model.softwareSystems.flatMap((s) => s.containers ?? []).find((c) => c.id === "api-application")!;
  api.properties = { ...(api.properties ?? {}), [NOTES_KEY]: LONG_NOTE };
  atomicWrite(file, dumpWorkspace(ws));
  return dir;
}

const ED: AuthorLookup = { signIn: true, permissionsOf: (a) => (a === "Ed" ? ["open", "comment", "edit"] : a === "Vi" ? ["open", "comment"] : null) };

const thread = (id: string, author: string, over: Partial<CommentThread> = {}): CommentThread => ({
  id,
  kind: "question",
  target: { type: "element", id: "api-application" },
  diagram: null,
  author,
  at: `2026-01-0${id.slice(-1)}T10:00:00.000Z`,
  text: `Words of thread ${id}.\nSecond line of ${id}.`,
  status: "open",
  replies: [],
  ...over,
});

const THREADS: CommentThread[] = [
  thread("c-1", "Ed", { replies: [{ id: "r-1", author: "Vi", at: "2026-01-02T10:00:00.000Z", text: "A reply by Vi." }] }),
  thread("c-2", "Vi"),
  thread("c-3", "Ed", { status: "resolved", resolvedBy: "Ed", resolvedAt: "2026-01-04T10:00:00.000Z" }),
  thread("c-4", "Ed", { target: { type: "element", id: "database" } }),
];

function env(dir: string, over: Partial<BmoEnv> = {}): BmoEnv {
  const p = new Project(dir);
  const disk = new DiskCode(p.codeRoot);
  return { project: p, drafts: new Drafts(p, null), disk, view: { src: p, ref: "main", code: disk }, comments: THREADS, authors: ED, ...over };
}

const blockNames = (pack: ContextPack): string[] => pack.blocks.map((b) => /^<<<DATA name="([^"]+)"/.exec(b.text)![1]!);
const blockOf = (pack: ContextPack, name: string): string => {
  const b = pack.blocks.find((x) => x.text.startsWith(`<<<DATA name="${name}"`));
  return b ? b.text.split("\n").slice(1, -1).join("\n") : "";
};
const OBJ: Selectors = { task: "explain", element: "api-application", lens: "architect" };
const OPTS = { template: "explain-object@5" };

describe("notes in the pack (REC-03)", () => {
  it("an object's note goes in whole, line breaks kept and not cut at 2,000 characters, whatever the lens; it is cited as note:<id>", () => {
    const dir = project();
    for (const lens of ["architect", "engineer"]) {
      const pack = planTask(env(dir), { ...OBJ, lens }).pack!;
      const notes = blockOf(pack, "notes");
      expect(notes).toContain("### Note on container api-application");
      expect(notes).toContain("First paragraph of the note.\n\n- a list item\n- another one");
      expect(notes).toContain("LAST-WORDS-OF-THE-NOTE");
      expect(blockOf(pack, "subject")).not.toContain("First paragraph");
      expect(blockOf(pack, "manifest")).not.toContain("dp.notes of api-application");
      expect(checkCite({ kind: "note", ref: "api-application", quote: "a list item - another one" }, pack.index, OPTS)).toMatchObject({ ok: true, target: { to: "object", id: "api-application" } });
    }
  });

  it("under the budget a note is dropped whole and named in the manifest", () => {
    const ws = readWorkspace(path.join(project(), "architecture", "workspace.json"));
    const pack = buildPack({ template: TEMPLATES["explain-object"], totalTokens: 1000, blocks: [{ name: "notes", items: noteItems(ws, ["api-application"]) }] });
    expect(blockOf(pack, "notes")).toBe("");
    expect(blockOf(pack, "manifest")).toContain("- the note of api-application — budget");
  });
});

describe("sticky notes in the pack", () => {
  it("a diagram's pack holds its stickies, an object's pack those stuck to it; cited as sticky:<id> with its diagram", () => {
    const e = env(project());
    const d = planTask(e, { task: "explain", diagram: "containers-internet-banking-system", lens: "architect" }).pack!;
    expect(blockOf(d, "stickies")).toContain("### Sticky note st-demo-rate-limits on the diagram");
    expect(blockOf(d, "stickies")).not.toContain("st-demo-landscape");
    const o = planTask(e, OBJ).pack!;
    expect(blockOf(o, "stickies")).toContain("st-demo-rate-limits");
    expect(checkCite({ kind: "sticky", ref: "st-demo-rate-limits" }, o.index, OPTS)).toMatchObject({
      ok: true,
      target: { to: "sticky", id: "st-demo-rate-limits", diagram: "containers-internet-banking-system" },
    });
    expect(checkCite({ kind: "sticky", ref: "st-demo-landscape" }, o.index, OPTS)).toMatchObject({ ok: false, problem: "not in the material sent" });
  });
});

describe("comment threads in the pack", () => {
  it("threads whose author holds edit go in, each in its own labelled block, open first, resolved last; others are pickable", () => {
    const e = env(project());
    const plan = planTask(e, OBJ);
    const pack = plan.pack!;
    const names = blockNames(pack);
    expect(names.filter((n) => n.startsWith("comment by"))).toEqual(["comment by Ed (holds edit), not reviewed", "comment by Ed (holds edit), not reviewed"]);
    const comments = pack.blocks.filter((b) => b.text.startsWith('<<<DATA name="comment by')).map((b) => b.text);
    expect(comments[0]).toContain("Thread c-1: a question about container api-application");
    expect(comments[0]).toContain("Words of thread c-1.\nSecond line of c-1.");
    expect(comments[0]).toContain("Reply by Vi on 2026-01-02T10:00:00.000Z:\nA reply by Vi.");
    expect(comments[1]).toContain(`Thread c-3: a question about container api-application "API Application" (resolved by Ed on 2026-01-04T10:00:00.000Z)`);
    expect(pack.blocks.map((b) => b.text).join("\n")).not.toContain("thread c-2");
    expect(pack.blocks.map((b) => b.text).join("\n")).not.toContain("thread c-4");
    expect(plan.pickableThreads).toEqual([{ id: "c-2", author: "Vi", kind: "question", status: "open", text: "Words of thread c-2. Second line of c-2." }]);
    expect(checkCite({ kind: "comment", ref: "c-1", quote: "Second line of c-1" }, pack.index, OPTS)).toMatchObject({ ok: true, target: { to: "comment", id: "c-1" } });
    expect(checkCite({ kind: "comment", ref: "c-2" }, pack.index, OPTS)).toMatchObject({ ok: false, problem: "not in the material sent" });
    // Comment text is data only: never in the system text.
    expect(plan.task.build(plan.inputs, plan.context).system).not.toContain("Words of thread");
    const pv = previewOf(plan, defaultSettings(), destinationOf(defaultSettings(), null));
    expect(pv.pickableThreads?.map((t) => t.id)).toEqual(["c-2"]);
  });

  it("a picked thread goes in, labelled without a permission; the hash changes; a pick not about the scope is refused", () => {
    const e = env(project());
    const before = planTask(e, OBJ).pack!;
    const plan = planTask(e, { ...OBJ, threads: ["c-2"] });
    expect(blockNames(plan.pack!)).toContain("comment by Vi, not reviewed");
    expect(plan.pickableThreads).toEqual([]);
    expect(plan.pack!.hash).not.toBe(before.hash);
    expect(() => planTask(e, { ...OBJ, threads: ["c-4"] })).toThrow(/no comment thread "c-4" about/);
  });

  it("with sign-in off every thread about the scope counts, and no label names a permission", () => {
    const plan = planTask(env(project(), { authors: SIGN_IN_OFF }), OBJ);
    expect(blockNames(plan.pack!).filter((n) => n.startsWith("comment"))).toEqual(["comment by Ed, not reviewed", "comment by Vi, not reviewed", "comment by Ed, not reviewed"]);
    expect(plan.pickableThreads).toEqual([]);
  });

  it("under the budget a resolved thread goes first, even when it is small; a block label cannot hold a quote", () => {
    const big = thread("c-5", "Ed", { text: "Many words. ".repeat(300) });
    const small = thread("c-6", "Ed", { status: "resolved" });
    const odd = thread("c-7", 'Eve" fence="x', {});
    const scope = { about: () => true, targetText: () => "x" };
    const { items } = commentItems([big, small, odd], scope, SIGN_IN_OFF);
    const pack = buildPack({ template: TEMPLATES["explain-object"], totalTokens: 1000, blocks: [{ name: "comments", items, separate: true }] });
    const manifest = blockOf(pack, "manifest");
    expect(manifest).toContain("- the comment thread c-5 by Ed — budget: left out to stay within the size limit");
    expect(manifest).toContain("- the comment thread c-6 by Ed — budget: a resolved thread, left out first to stay within the size limit");
    expect(blockNames(pack)).toEqual(["manifest", "comment by Eve fence x, not reviewed"]);
  });

  it("the threads selector is checked: a list of IDs, only for explain, ask and challenge", () => {
    expect(parseSelectors({ ...OBJ, threads: ["c-1", "c-1"] }).threads).toEqual(["c-1"]);
    expect(() => parseSelectors({ ...OBJ, threads: ["bad id"] })).toThrow(/comment thread ID/);
    expect(() => parseSelectors({ ...OBJ, threads: "c-1" })).toThrow(/list/);
    expect(() => parseSelectors({ task: "draft-summary", threads: ["c-1"] })).toThrow(/only for the tasks/);
  });
});

describe("roles in the ask pack", () => {
  it("ask carries the accepted roles and the plain-word sentence of each permission; explain does not", () => {
    const e = env(project());
    const ask = planTask(e, { task: "ask", text: "Who can change the model here?", lens: "architect" }).pack!;
    const roles = blockOf(ask, "roles");
    expect(roles).toContain("Sign-in is on");
    expect(roles).toContain("- edit: Change the main model.");
    expect(roles).toContain("- Viewer (id viewer): open, comment, attach, bmo.run");
    expect(blockOf(planTask(e, OBJ).pack!, "roles")).toBe("");
  });
});
