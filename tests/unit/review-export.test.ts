/** Design reviews in the static export (Wave 31): the rows only with the checklist, never those of a draft or of a hub's note, no row that repeats what a `--without` choice leaves out nor a task made from one, a comment made from such a row said to be there, the single file of an earlier dp, a git version, and the lines of the report. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checklistPath, ChecklistStore, type NewReviewRow } from "../../src/core/checklist.js";
import { formatReport, leftOutLines, readAnswers, type ExportReport } from "../../src/export/exportReport.js";
import type { ExportOptions } from "../../src/export/exportHtml.js";
import type { WithoutName } from "../../src/export/options.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import type { ChecklistItem, ChecklistResponse } from "../../src/shared/types.js";
import { filesWith, gitCommit, readFolder, writeOut } from "./exportFixture.js";
import { Client, client, ok, tmpDir } from "./helpers.js";
import { filesIn, findingsOf, LOOP, patch, PROJECT, projectOf, start } from "./reviewFixture.js";

const CYCLE = "structure/cycle";
const FACTS = "0123456789-0123456789";

// ------------------------------------------------------------------ a project with a row of every source

/** Where the rows of the review of main come from. HUB is a note that is not the project's own. */
const ROWS = {
  LIST: { type: "list", id: "loop" },
  RULE: { type: "rule", id: CYCLE },
  LOOP: { type: "finding", id: `${CYCLE}:a-${FACTS}` },
  KEYCODE: { type: "finding", id: `key-code/file-missing:${FACTS}` },
  DECISION: { type: "finding", id: `decision/link-missing:${FACTS}` },
  FILE: { type: "finding", id: `attachment/missing:${FACTS}` },
  NOTE: { type: "note", id: "own-note" },
  HUB: { type: "note", id: "hub-note" },
} as const satisfies Record<string, NewReviewRow["from"]>;
type Row = keyof typeof ROWS | "DRAFT";
const MAIN = Object.keys(ROWS) as (keyof typeof ROWS)[];
const ALL: Row[] = [...MAIN, "DRAFT"];
const TITLE = "Zanzibar rework";

/** Each row says ROW-X, has the note SAID-X, and was turned into the task TASK-X and the comment TALK-X. */
async function reviewed(): Promise<{ dir: string; c: Client; draftId: string }> {
  const dir = projectOf(LOOP);
  const c = client(dir);
  await ok(c.post("/api/checklist", { text: "Buy milk" }));
  await ok(c.post("/api/reference", { title: "Own note", slug: "own-note" }));
  const { id: draftId } = await ok(c.post("/api/drafts", { title: TITLE }));
  const store = new ChecklistStore(checklistPath(dir));
  store.addReview(
    MAIN.map((k) => ({ text: `ROW-${k}`, from: ROWS[k] })),
    { scope: PROJECT, author: "Ann" },
  );
  store.addReview([{ text: "ROW-DRAFT", from: ROWS.RULE }], { scope: PROJECT, draft: { id: draftId, title: TITLE }, author: "Ann" });
  for (const item of store.list().filter((i) => i.review)) {
    const by = item.review!.draft ? c.at(`draft:${draftId}`) : c;
    const word = item.text.slice("ROW-".length);
    await patch(by, item, { verdict: "present", answer: `SAID-${word}` });
    await ok(by.post(`/api/checklist/${item.id}/follow-up`, { text: `TASK-${word}` }));
    await ok(by.post(`/api/checklist/${item.id}/comment`, { text: `TALK-${word}`, kind: "question" }));
  }
  return { dir, c, draftId };
}

interface Exported {
  files: Map<string, Buffer>;
  report: ExportReport;
  list: ChecklistResponse;
}
/** The export as it is on the disk. */
async function exported(dir: string, o: Partial<ExportOptions> = {}): Promise<Exported> {
  const { out, result } = await writeOut(dir, o);
  const files = readFolder(out);
  return { files, report: result.report, list: readAnswers(files).answers.get("/checklist") as ChecklistResponse };
}
/** The rows of which this word (ROW, SAID, TASK or TALK) stands in some file. */
const inFiles = ({ files }: Exported, word: string): Row[] => ALL.filter((k) => filesWith(files, `${word}-${k}`).length > 0);
const but = (...out: Row[]): Row[] => ALL.filter((k) => !out.includes(k));

/** The lines of the report about design reviews. */
const saidOfReviews = (r: Exported): string[] => leftOutLines(r.report.leftOut).byDefault.filter((l) => /design review/.test(l));
/** How the lines start: the reviews of drafts, the rows of others, the tasks and the comments made from any of these. */
const count = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;
const DRAFTS = expect.stringMatching(/^1 design review of drafts: drafts are never exported$/) as string;
const rowsOut = (n: number): string => expect.stringMatching(new RegExp(`^${count(n, "row")} of design reviews .*finding.*reference note`)) as string;
const tasksOut = (n: number): string => expect.stringMatching(new RegExp(`^${count(n, "follow-up")} made from these rows`)) as string;
const talkIn = (n: number): string => expect.stringMatching(new RegExp(`^NOT left out: ${count(n, "comment")} made from rows of design reviews .*--without comments$`)) as string;

// ------------------------------------------------------------------ with the checklist

describe("with the checklist", () => {
  it("has main's review with its answers, tasks and comments; nothing of a draft's, nor of a note that is the hub's", async () => {
    const { dir } = await reviewed();
    const before = filesIn(dir);
    const r = await exported(dir, { with: ["checklist"] });
    expect(filesIn(dir)).toEqual(before);
    for (const word of ["ROW", "SAID", "TASK"]) expect([word, inFiles(r, word)]).toEqual([word, but("HUB", "DRAFT")]);
    // The comments are the project's: they stay, and the report says which can repeat what is left out.
    expect(inFiles(r, "TALK")).toEqual(ALL);
    expect(saidOfReviews(r)).toEqual([DRAFTS, rowsOut(1), tasksOut(2), talkIn(2)]);
    for (const word of [TITLE, "Zanzibar"]) expect(filesWith(r.files, word)).toEqual([]);
    expect(r.list.reviews).toEqual([expect.objectContaining({ where: "here", total: 7, answered: 7 })]);
    // The rows are counted by themselves: the items are the milk and seven tasks.
    expect([r.report.counts.checklistItems, r.report.counts.designReviews]).toEqual([8, { reviews: 1, rows: 7 }]);
    const text = formatReport(r.report).split("\n");
    expect(text).toEqual(expect.arrayContaining(["  Checklist items: 8", "  Design reviews: 1 (7 rows)"]));
    expect(text.filter((l) => /1 design review of drafts|NOT left out: 2 comments/.test(l))).toHaveLength(2);
  });

  it.each<[WithoutName, Row[]]>([
    ["findings", ["LOOP", "KEYCODE", "DECISION", "FILE"]],
    ["keycode", ["KEYCODE"]],
    ["decisions", ["DECISION", "FILE"]],
    ["library", ["FILE", "NOTE"]],
    ["owners", []],
  ])("and without %s has no row that repeats it, and no task made from one", async (name, out) => {
    const { dir } = await reviewed();
    const r = await exported(dir, { with: ["checklist"], without: [name] });
    for (const word of ["ROW", "SAID", "TASK"]) expect([word, inFiles(r, word)]).toEqual([word, but("HUB", "DRAFT", ...out)]);
    expect(inFiles(r, "TALK")).toEqual(ALL);
    const n = out.length + 1;
    expect(saidOfReviews(r)).toEqual([DRAFTS, rowsOut(n), tasksOut(n + 1), talkIn(n + 1)]);
    expect(r.report.counts).toMatchObject({ checklistItems: 1 + 8 - n, designReviews: { reviews: 1, rows: 8 - n } });
  });

  it("and without comments has none of them, and nothing to say about them", async () => {
    const { dir } = await reviewed();
    const r = await exported(dir, { with: ["checklist"], without: ["comments"] });
    expect(inFiles(r, "TALK")).toEqual([]);
    for (const word of ["ROW", "SAID", "TASK"]) expect([word, inFiles(r, word)]).toEqual([word, but("HUB", "DRAFT", "FILE")]);
    expect(saidOfReviews(r)).toEqual([DRAFTS, rowsOut(2), tasksOut(3)]);
  });

  it("a real finding is out with the findings, under the title it had, also when it was mended since", async () => {
    const dir = projectOf(LOOP, { presets: { structure: true } });
    const c = client(dir);
    const [loop] = await findingsOf(c, CYCLE);
    await start(c, { findings: [loop!.id], rules: [CYCLE] });
    await ok(c.delete("/api/relationships/c--a"));
    const has = async (o: Partial<ExportOptions>) => filesWith((await exported(dir, { with: ["checklist"], ...o })).files, loop!.title).length > 0;
    expect(await has({})).toBe(true);
    expect(await has({ without: ["findings"] })).toBe(false);
  });

  it("a note of the hub is out, the project's own of the same review stays", async () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    const all = new Client("", {}, createHubApp(hub).app);
    await ok(all.post("/api/hub/reference", { title: "HUB-ONLY-TITLE", slug: "hub-only", kind: "pattern" }));
    const c = new Client("", {}, all.app, { "X-DP-Project": "payments" });
    await ok(c.post("/api/reference", { title: "PROJECT-TITLE", slug: "project-own", kind: "pattern" }));
    const { review } = await start(c, { notes: ["hub-only", "project-own"] });
    const r = await exported(path.join(hub, "payments"), { with: ["checklist"] });
    expect(filesWith(r.files, "HUB-ONLY-TITLE")).toEqual([]);
    expect(r.list.items.filter((i: ChecklistItem) => i.review?.id === review.id).map((i) => i.text)).toEqual(["Missing where it would help: PROJECT-TITLE"]);
    expect(saidOfReviews(r)).toEqual([rowsOut(1)]);
  });

  it("a draft's review stays out once the draft is gone", async () => {
    const { dir, c, draftId } = await reviewed();
    await ok(c.delete(`/api/drafts/${draftId}`));
    const r = await exported(dir, { with: ["checklist"] });
    for (const word of ["ROW", "SAID", "TASK"]) expect(inFiles(r, word)).not.toContain("DRAFT");
    expect(filesWith(r.files, TITLE)).toEqual([]);
    expect(saidOfReviews(r)[0]).toEqual(DRAFTS);
  });

  it("says nothing of reviews where nothing of them is left out", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const { rows } = await start(c, { list: true });
    await patch(c, rows[0]!, { verdict: "present" });
    await ok(c.post(`/api/checklist/${rows[0]!.item.id}/comment`, { text: "Why?", kind: "question" }));
    for (const o of [{ with: ["checklist"] }, { with: ["checklist"], without: ["findings", "library"] }, {}] satisfies Partial<ExportOptions>[])
      expect(saidOfReviews(await exported(dir, o))).toEqual([]);
  });

  it("refuses a note that looks like a secret, as any text of the checklist", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const { rows } = await start(c, { list: true });
    const { id } = await patch(c, rows[0]!, { verdict: "present", answer: "password = hunter2-Zx81-qwerty-99" });
    expect((await exported(dir, { with: ["checklist"] })).report.secrets.refused.map((h) => h.field)).toContain(`checklist:${id}`);
    expect((await exported(dir)).report.secrets.refused).toEqual([]);
  });

  it("a file nobody can read is named, and what stands in it is not in the export", async () => {
    const { dir } = await reviewed();
    fs.writeFileSync(path.join(checklistPath(dir), "k-00000000ff.json"), '<<<<<<< HEAD\n{"text": "BROKEN-ROW"}');
    const r = await exported(dir, { with: ["checklist"] });
    expect(r.list.unreadable?.map((u) => u.file)).toEqual(["architecture/checklist/k-00000000ff.json"]);
    expect(filesWith(r.files, "BROKEN-ROW")).toEqual([]);
    expect(inFiles(r, "ROW")).toEqual(but("HUB", "DRAFT"));
  });
});

// ------------------------------------------------------------------ without it

describe("without the checklist", () => {
  it("has nothing of a review, and still says which comments can repeat what is left out", async () => {
    const { dir } = await reviewed();
    const r = await exported(dir);
    for (const word of ["ROW", "SAID", "TASK"]) expect([word, inFiles(r, word)]).toEqual([word, []]);
    expect(filesWith(r.files, "Buy milk")).toEqual([]);
    expect(r.list.items).toEqual([]);
    expect([r.report.counts.checklistItems, r.report.counts.designReviews]).toEqual([null, null]);
    expect(formatReport(r.report)).not.toMatch(/^ {2}(Design reviews|Checklist items):/m);
    expect(inFiles(r, "TALK")).toEqual(ALL);
    expect(saidOfReviews(r)).toEqual([talkIn(2)]);
    expect(saidOfReviews(await exported(dir, { without: ["findings"] }))).toEqual([talkIn(6)]);
    const quiet = await exported(dir, { without: ["findings", "comments"] });
    expect([saidOfReviews(quiet), inFiles(quiet, "TALK")]).toEqual([[], []]);
  });
});

// ------------------------------------------------------------------ a git version, and the single file

/** The item files as the one file of an earlier dp. */
function oneFile(dir: string): void {
  const items = fs.readdirSync(checklistPath(dir)).map((f) => JSON.parse(fs.readFileSync(path.join(checklistPath(dir), f), "utf-8")) as object);
  fs.rmSync(checklistPath(dir), { recursive: true });
  fs.writeFileSync(`${checklistPath(dir)}.json`, `${JSON.stringify({ version: 1, items }, null, 2)}\n`);
}

describe("a git version", () => {
  it("leaves the same out, by what was in the commit", async () => {
    const { dir, c } = await reviewed();
    gitCommit(dir, "With reviews", "2026-12-01T10:00:00Z");
    await start(c, { list: true });
    const { list } = (await exported(dir, { with: ["checklist"] })) satisfies Exported;
    expect(list.reviews).toHaveLength(2);
    const r = await exported(dir, { version: "ref:HEAD", with: ["checklist"], without: ["findings"] });
    expect(r.list.reviews).toEqual([expect.objectContaining({ total: 3 })]);
    for (const word of ["ROW", "SAID", "TASK"]) expect([word, inFiles(r, word)]).toEqual([word, ["LIST", "RULE", "NOTE"]]);
    expect(inFiles(r, "TALK")).toEqual(ALL);
    expect(saidOfReviews(r)).toEqual([DRAFTS, rowsOut(5), tasksOut(6), talkIn(6)]);
    expect(saidOfReviews(await exported(dir, { version: "ref:HEAD" }))).toEqual([talkIn(2)]);
  });
});

describe("the single file of an earlier dp", () => {
  it.each(["main", "ref:HEAD"])("alone is exported from %s, without the same rows and tasks", async (version) => {
    const { dir } = await reviewed();
    oneFile(dir);
    gitCommit(dir, "One file", "2026-12-01T10:00:00Z");
    const before = filesIn(dir);
    const r = await exported(dir, { version, with: ["checklist"], without: ["findings"] });
    expect(filesIn(dir)).toEqual(before);
    for (const word of ["ROW", "SAID", "TASK"]) expect([word, inFiles(r, word)]).toEqual([word, ["LIST", "RULE", "NOTE"]]);
    expect(filesWith(r.files, "Buy milk").length).toBeGreaterThan(0);
    expect(saidOfReviews(r)).toEqual([DRAFTS, rowsOut(5), tasksOut(6), talkIn(6)]);
    expect(filesWith((await exported(dir, { version })).files, "Buy milk")).toEqual([]);
  });

  it("does not come back when every item file is left out", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: TITLE }));
    await start(c.at(`draft:${id}`), { rules: ["descriptions"] });
    const old = { id: "k-0123456789", text: "OLD-ITEM", kind: "task", section: "", status: "open", source: "person", author: "Ann", at: "2026-01-01T10:00:00.000Z" };
    fs.writeFileSync(`${checklistPath(dir)}.json`, JSON.stringify({ version: 1, items: [old] }));
    // Item files stand for it, so its items do not count any more.
    expect((await ok(client(dir).get("/api/checklist"))).items).toHaveLength(1);
    const r = await exported(dir, { with: ["checklist"] });
    expect([filesWith(r.files, "OLD-ITEM"), r.list.items, r.list.reviews]).toEqual([[], [], []]);
    expect([r.report.counts.checklistItems, r.report.counts.designReviews]).toEqual([0, { reviews: 0, rows: 0 }]);
    expect(formatReport(r.report)).not.toMatch(/^ {2}Design reviews:/m);
  });
});

describe("the row of a decision", () => {
  it("is left out with its follow-up when the decisions are left out, and only then", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const { id } = await ok(c.post("/api/decisions", { title: "Wombat rule", status: "accepted" }));
    const made = await start(c, { decisions: [id], rules: [CYCLE] });
    const row = made.rows[0]!.item;
    await patch(c, row, { verdict: "present" });
    await ok(c.post(`/api/checklist/${row.id}/follow-up`, { text: "WOMBAT-TASK" }));
    const kept = await exported(dir, { with: ["checklist"] });
    expect(filesWith(kept.files, "Not followed: Wombat rule").length).toBeGreaterThan(0);
    expect(saidOfReviews(kept)).toEqual([]);
    const left = await exported(dir, { with: ["checklist"], without: ["decisions"] });
    expect([filesWith(left.files, "Wombat"), filesWith(left.files, "WOMBAT-TASK")]).toEqual([[], []]);
    expect(left.list.items.map((i) => i.review?.from.type)).toEqual(["rule"]);
    expect(saidOfReviews(left)).toEqual([rowsOut(1), tasksOut(1)]);
  });
});

describe("what was made from BMO's answers", () => {
  it("is kept, and the report says that it can repeat what is left out", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    await ok(c.post("/api/checklist", { text: "Not followed: Wombat rule", kind: "task", source: "bmo" }));
    await ok(c.post("/api/comments", { kind: "comment", text: "BMO suggested: Not followed: Wombat rule", target: { type: "element", id: "a" } }));
    await ok(c.post("/api/checklist", { text: "Buy milk", kind: "task" }));
    const said = async (choices: Parameters<typeof exported>[1]) => formatReport((await exported(dir, choices)).report).match(/NOT left out: .* made from BMO's answers/g);
    expect(await said({ with: ["checklist"] })).toBeNull();
    expect(await said({ with: ["checklist"], without: ["decisions"] })).toEqual(["NOT left out: 2 tasks and comments made from BMO's answers"]);
    expect(await said({ without: ["library"] })).toEqual(["NOT left out: 1 task or comment made from BMO's answers"]);
    expect(await said({ without: ["library", "comments"] })).toBeNull();
  });
});
