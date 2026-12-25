/** `dp checklist` with design reviews (Wave 31): as text and as JSON, without a review as it was before, the reviews of main and of a draft with their verdicts and notes, and nothing printed that a terminal acts on. */

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { ChecklistItem, ChecklistResponse, DesignReviewResponse } from "../../src/shared/types.js";
import { dp } from "./exportFixture.js";
import { client, ok } from "./helpers.js";
import { at, filesIn, itemFile, LOOP, patch, projectOf, putItem, readItem, start } from "./reviewFixture.js";

const CYCLE = "structure/cycle";

/** The items as somebody else wrote them, on a day of their own, so that what is printed is known. */
function datedAs(dir: string, items: readonly ChecklistItem[], author: string, day: string): void {
  items.forEach(({ id }, n) => {
    const file = readItem(dir, id);
    const at = new Date(`${day}T10:00:${String(n).padStart(2, "0")}`).toISOString(); // the day of this computer, which is the one printed
    putItem(dir, { ...file, author, at, ...(file.verdictBy ? { verdictBy: author, verdictAt: at } : {}), ...(file.answeredBy ? { answeredBy: author, answeredAt: at } : {}) });
  });
}

describe("dp checklist", () => {
  it("without a review prints what it printed before", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const q: ChecklistItem = await ok(c.post("/api/checklist", { text: "Who pays?", kind: "question", section: "People" }));
    await patch(c, q, { status: "done", answer: "The bank." });
    const t: ChecklistItem = await ok(c.post("/api/checklist", { text: "Ask Ana", section: "People" }));
    datedAs(dir, [q, t], "Ann", "2026-12-01");
    const r = dp("checklist", dir);
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.stdout.split("\n")).toEqual([
      "People",
      "  done     Question: Who pays?",
      "           Answer (Ann): The bank.",
      "  open     Ask Ana",
      "",
      "1 open, 1 done, 0 skipped, 0 wrong; 2 in all.",
      "",
    ]);
    const json = JSON.parse(dp("checklist", dir, "--json").stdout) as ChecklistResponse;
    expect([json.reviews, json.items.length]).toEqual([[], 2]);
  });

  it("prints each review after the items, the newest first: what it is about, how far it is, and each row with its answer and note", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const whole = await start(c, { rules: [CYCLE, "descriptions"] });
    const { id } = await ok(c.post("/api/drafts", { title: "Split A" }));
    const d = c.at(`draft:${id}`);
    const part = await start(d, { scope: at("b"), rules: [CYCLE, "descriptions", "technology"] });
    await patch(d, part.rows[0]!, { verdict: "cannot-tell", answer: "Ask Ben" });
    await patch(d, part.rows[1]!, { status: "skipped" });
    await patch(d, part.rows[2]!, { verdict: "present" });
    const task: ChecklistItem = await ok(d.post(`/api/checklist/${part.rows[2]!.item.id}/follow-up`, { text: "Split it" }));
    const items = (r: DesignReviewResponse) => r.rows.map((x) => x.item);
    datedAs(dir, items(whole), "Ann", "2026-12-01");
    datedAs(dir, items(part), "Ben", "2026-12-02");
    datedAs(dir, [task], "Ben", "2026-12-03");
    const text = (r: DesignReviewResponse, n: number) => r.rows[n]!.item.text;
    const printed = (about: string) => [
      "Follow-ups from design reviews",
      "  open     Split it",
      "",
      `Design review: ${about}, 2026-12-02, Ben: 2 of 3 answered, 1 skipped`,
      `  Can't tell  ${text(part, 0)}`,
      "              Note (Ben): Ask Ben",
      `  skipped     ${text(part, 1)}`,
      `  Present     ${text(part, 2)}`,
      "",
      "Design review: The whole model, 2026-12-01, Ann: 0 of 2 answered",
      `  open        ${text(whole, 0)}`,
      `  open        ${text(whole, 1)}`,
      "",
      "1 open, 0 done, 0 skipped, 0 wrong; 1 in all.",
      "",
    ];
    const before = filesIn(dir);
    const r = dp("checklist", dir);
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.stdout.split("\n")).toEqual(printed('B (draft "Split A")'));
    expect(JSON.parse(dp("checklist", dir, "--json").stdout)).toEqual(await ok(client(dir).get("/api/checklist")));
    expect(filesIn(dir)).toEqual(before);

    await ok(client(dir).delete(`/api/drafts/${id}`));
    expect(dp("checklist", dir).stdout.split("\n")).toEqual(printed('B (draft "Split A", applied or discarded)'));
  });

  it("prints a row and its note on one line each, with no character that a terminal acts on", async () => {
    const dir = projectOf(LOOP);
    const c = client(dir);
    const { rows } = await start(c, { rules: [CYCLE] });
    const { id } = await patch(c, rows[0]!, { verdict: "present", answer: "One\n\nTwo" });
    const item = readItem(dir, id);
    putItem(dir, { ...item, text: "Ring \u001b[31mthe bell", author: "Mal\u001b]0;x\u0007lory", answer: `${String(item.answer)} \u009b2J three`, verdict: "li\u001bkely" });
    const { status, stdout } = dp("checklist", dir);
    expect(status).toBe(0);
    expect([...stdout].filter((ch) => ch !== "\n" && (ch < " " || (ch >= "\u007f" && ch <= "\u009f")))).toEqual([]);
    const lines = stdout.split("\n");
    expect(lines.filter((l) => l.includes("the bell"))).toHaveLength(1);
    expect(lines.filter((l) => /One.*Two.*three/.test(l))).toHaveLength(1);
  });

  it("names a file it cannot read, and goes on with the rest of the review", async () => {
    const dir = projectOf(LOOP);
    const { rows } = await start(client(dir), { rules: [CYCLE, "descriptions"] });
    fs.writeFileSync(itemFile(dir, rows[0]!.item.id), "<<<<<<< HEAD");
    const { status, stdout } = dp("checklist", dir);
    expect(status).toBe(0);
    expect(stdout).toContain(`Cannot be read: architecture/checklist/${rows[0]!.item.id}.json (`);
    expect(stdout).toMatch(/^Design review: The whole model, .*: 0 of 1 answered$/m);
  });
});
