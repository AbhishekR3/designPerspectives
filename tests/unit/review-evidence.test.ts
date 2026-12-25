/** A design review is no evidence for a code import (Wave 31): no row, note, verdict, follow-up or answer to one reaches an import prompt, BMO's feedback or the review of an import, and a question BMO asks is added also when a row says the same. */

import { describe, expect, it } from "vitest";
import { importFeedback, writeImportHandoff } from "../../src/assistant/importTasks.js";
import { answerNotes, ChecklistStore, checklistPath, typedAnswers } from "../../src/core/checklist.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import type { ChecklistItem, Notice } from "../../src/shared/types.js";
import { client, ok, type Client } from "./helpers.js";
import { envOf, shopDir } from "./importPartsFixture.js";
import { at, LOOP, patch, PROJECT, projectOf, putItem, readItem, start, storeOf } from "./reviewFixture.js";

/** Words that stand nowhere else. */
const SAID = { note: "QUOKKA-NOTE", row: "QUOKKA-ROW", followUp: "QUOKKA-FOLLOW", answer: "QUOKKA-ANSWER", skipped: "QUOKKA-SKIP" };
const seen = (text: string): string[] => Object.values(SAID).filter((w) => text.includes(w));

/** A review of `scope` with a row of a note, a note on two rows, and a follow-up that was reworded, answered and ticked. */
async function reviewed(c: Client, scope = PROJECT): Promise<{ rows: ChecklistItem[]; task: ChecklistItem }> {
  await ok(c.post("/api/reference", { title: SAID.row, kind: "anti-pattern" }));
  const made = await start(c, { scope, list: true, notes: ["quokka-row"] });
  const rows = made.rows.map((r) => r.item);
  await patch(c, rows[0]!, { verdict: "present", answer: `The orders service does three jobs. ${SAID.note}` });
  await patch(c, rows[1]!, { status: "skipped", answer: SAID.skipped });
  await patch(c, rows.at(-1)!, { verdict: "possible", answer: SAID.note });
  const task = await ok(c.post(`/api/checklist/${rows[0]!.id}/follow-up`, { text: "Split it" }));
  await patch(c, task, { text: SAID.followUp });
  return { rows, task: await patch(c, task, { answer: SAID.answer, status: "done" }) };
}
const everythingRead = (dir: string): string => JSON.stringify([typedAnswers(dir), answerNotes(dir), importFeedback(new Drafts(new Project(dir)))]);

describe("what an import reads of the checklist", () => {
  it("has the answers of people to ordinary items, and nothing of a review", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const own = await ok(c.post("/api/checklist", { text: "Which team runs the shop?", kind: "question" }));
    await patch(c, own, { answer: "Team Orders", status: "done" });
    const before = everythingRead(dir);
    expect(before).toContain("Team Orders");
    await reviewed(c, at("shop"));
    expect(everythingRead(dir)).toBe(before);
    // The words are on the disk, so there was something to leave out.
    expect(seen(JSON.stringify(storeOf(dir).list()))).toEqual(Object.values(SAID));
  });

  it("has nothing of a row whose review dp cannot read, or that a newer dp wrote", async () => {
    const dir = projectOf(LOOP);
    const { rows, task } = await reviewed(client(dir));
    const row = readItem(dir, rows[0]!.id);
    putItem(dir, { ...row, id: "k-00000000a1", review: "r-1234567890" });
    putItem(dir, { ...row, id: "k-00000000a2", review: { ...(row.review as object), from: { type: "bmo", id: "x" }, level: 3 } });
    putItem(dir, { ...readItem(dir, task.id), id: "k-00000000a3", source: "person" });
    expect(storeOf(dir).problems()).toEqual([]);
    expect(storeOf(dir).list()).toHaveLength(rows.length + 4);
    expect(seen(everythingRead(dir))).toEqual([]);
  });
});

describe("a prompt of an import", () => {
  it.each(["c1", "c2", "c3"] as const)("for %s is the same before and after a review", async (level) => {
    const dir = shopDir({ services: ["orders", "stock"], entry: 400, folder: 400 });
    const c = client(dir);
    await patch(c, await ok(c.post("/api/checklist", { text: "Which team runs the shop?", kind: "question" })), { answer: "Team Orders", status: "done" });
    const container = new Project(dir).workspace.model.softwareSystems[0]!.containers![0]!.id;
    const prompt = () => {
      const { project, drafts, disk } = envOf(dir);
      return writeImportHandoff(project, drafts, disk, { task: "import-level", level, ...(level === "c3" ? { container } : {}) }).prompt;
    };
    /** Without the marks of the data blocks, which are new in each prompt. */
    const same = (p: string) => p.replace(/[0-9a-f]{16}/g, "-");
    const before = prompt();
    expect(before).toContain("Team Orders");
    await reviewed(c, at(container));
    const after = prompt();
    expect(seen(after)).toEqual([]);
    expect(same(after)).toBe(same(before));
  });
});

describe("the questions of an import", () => {
  it("are added also when a row of a review says the same, and once only", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const { rows } = await start(c, { list: true });
    const [text, other] = [rows[1]!.item.text, rows[2]!.item.text];
    const store = new ChecklistStore(checklistPath(dir));
    expect(store.addFromImport(null, [text], [other])).toBe(2);
    expect(store.addFromImport(null, [text], [other])).toBe(0);
    const list = await ok(c.get("/api/checklist"));
    const asked = list.items.filter((i: ChecklistItem) => i.source === "bmo");
    expect(asked.map((i: ChecklistItem) => [i.text, i.kind, i.review])).toEqual([
      [text, "question", undefined],
      [other, "assumption", undefined],
    ]);
    expect(list.reviews).toEqual([expect.objectContaining({ total: 12, answered: 0 })]);
  });
});

describe("what waits for an answer", () => {
  it("counts BMO's questions, never the rows of a review, also not one that says it is BMO's", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    new ChecklistStore(checklistPath(dir)).addFromImport(null, ["Who runs it?"], []);
    const waiting = async (by: Client): Promise<[number, string[]]> => {
      const notices = (await ok(by.get("/api/notices"))).notices as Notice[];
      return [(await ok(by.get("/api/checklist"))).summary.fromBmo, notices.filter((n) => n.kind === "bmo").map((n) => n.text)];
    };
    const one = [1, ["1 question from BMO waits for an answer."]];
    expect(await waiting(c)).toEqual(one);
    const { rows } = await start(c, { list: true });
    putItem(dir, { ...readItem(dir, rows[0]!.item.id), source: "bmo" });
    expect(await waiting(client(dir))).toEqual(one);
  });
});

describe("a task added with BMO's words", () => {
  const WORDS = "QUOKKA-BMO";

  it("is no evidence, goes into no prompt and is no question from BMO, whatever is done with it", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const task = (await ok(c.post("/api/checklist", { text: `Split it. ${WORDS}`, source: "bmo" }))) as ChecklistItem;
    expect(task).toMatchObject({ source: "bmo", kind: "task", status: "open" });
    await patch(c, task, { answer: `Yes. ${WORDS}`, status: "done" });
    const read = (): string => JSON.stringify([typedAnswers(dir), answerNotes(dir), importFeedback(new Drafts(new Project(dir)))]);
    expect(read()).not.toContain(WORDS);
    const turned = await c.patch(`/api/checklist/${task.id}`, { kind: "question" });
    expect([turned.status, (turned.json() as { detail: string }).detail]).toEqual([422, "A task with BMO's words stays a task."]);
    await patch(c, task, { status: "open" });
    expect(read()).not.toContain(WORDS);
    expect(new ChecklistStore(checklistPath(dir)).fromBmo()).toEqual([]);
    expect((await ok(c.get("/api/checklist"))).summary.fromBmo).toBe(0);
    expect(((await ok(c.get("/api/notices"))).notices as Notice[]).filter((n) => n.kind === "bmo")).toEqual([]);
  });

  it("is a person's own text without a source, and no other source can be sent", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    expect(await ok(c.post("/api/checklist", { text: "Mine" }))).toMatchObject({ source: "person" });
    expect(await ok(c.post("/api/checklist", { text: "Mine too", source: "person" }))).toMatchObject({ source: "person" });
    expect(typedAnswers(dir)).toEqual(["Mine", "Mine too"]);
    for (const source of ["starter", "BMO", 1, null]) {
      const r = await c.post("/api/checklist", { text: "No", source });
      expect([r.status, (r.json() as { detail: string }).detail]).toEqual([422, 'The source of an item must be "person" or "bmo".']);
    }
    const q = await c.post("/api/checklist", { text: "Who?", kind: "question", source: "bmo" });
    expect(q.status).toBe(422);
    expect((await ok(c.get("/api/checklist"))).items).toHaveLength(2);
  });
});
