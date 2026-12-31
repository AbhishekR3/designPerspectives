/** What a person typed on a card of the import interview (COD-17, Wave 15a): it counts for the item of its card and no other, in another copy of the project too, and what dp or the repository wrote never counts as typed. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { importFeedback } from "../../src/assistant/importTasks.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { importToDraft } from "../../src/import/importer.js";
import { interviewPath } from "../../src/import/interviewState.js";
import { readReview, setFeedback, typedTextsAt, verifyAgain } from "../../src/import/review.js";
import type { ImportFile } from "../../src/shared/types.js";
import { NOTE_KEPT } from "../../ui/src/drafts/importReviewText.js";
import { applyAll, build, NOW, shop, type Asked, type Shop } from "./interviewDraftFixture.js";
import { tmpDir } from "./helpers.js";

const NOTE = "The finance team asks for it every month";
const system = (name: string, a: Partial<Asked> = {}): Asked => ({ id: `c1:host:${name.toLowerCase()}.example`, choice: "system", values: { name }, ...a });
const items = (s: Shop, draftId: string) => readReview(s.main.dir, draftId)!.items;
/** Writes interview.json as a save does, with these answers. */
const answers = (s: Shop, list: Record<string, unknown>, more: Record<string, unknown> = {}): void => {
  fs.mkdirSync(path.dirname(interviewPath(s.dir)), { recursive: true });
  fs.writeFileSync(interviewPath(s.dir), JSON.stringify({ schemaVersion: 1, answers: list, ...more }));
};

describe("a note on a card", () => {
  it("verifies the item of its card and no other one, although another cites the same words", () => {
    const s = shop();
    const evidence = [{ kind: "user" as const, note: NOTE }];
    const file: ImportFile = {
      schemaVersion: 1,
      level: "c1",
      source: { kind: "hand" },
      objects: [
        { id: "bank", type: "system", name: "Bank", evidence },
        { id: "mail", type: "system", name: "Mail", evidence },
      ],
      relationships: [],
    };
    const seed = { cards: ["c1:host:bank.example"], by: "Ann", answeredBy: [], typed: [NOTE] };
    const { draftId } = importToDraft(s.drafts, file, { title: "By hand", seeds: new Map([["/objects/0", seed]]) });
    expect(items(s, draftId)["object:bank"]).toMatchObject({ level: "verified", decision: "accepted", by: "Ann", typed: [NOTE] });
    expect(items(s, draftId)["object:mail"]).toMatchObject({ level: "unverified", decision: "pending" });
  });

  it("is kept with the review, so it still counts in a copy of the project and after the answer changed", () => {
    const s = shop();
    const r = build(s, "c1", [system("Bank", { note: NOTE }), system("Mail")]);
    expect(items(s, r.draftId)).toMatchObject({ "object:bank": { level: "verified", typed: [NOTE] }, "object:mail": { level: "unverified" } });
    const copy = tmpDir();
    fs.cpSync(s.dir, copy, { recursive: true });
    fs.rmSync(interviewPath(copy));
    const drafts = new Drafts(new Project(copy));
    const again = verifyAgain(drafts, r.draftId, "object:bank").items;
    expect(again["object:bank"]).toMatchObject({ level: "verified", decision: "accepted", typed: [NOTE] });
    expect(verifyAgain(drafts, r.draftId, "object:mail").items["object:mail"]!.level).toBe("unverified");
  });

  it("does not go to BMO as feedback, and neither does it take the place of feedback", () => {
    const s = shop();
    const r = build(s, "c1", [system("Bank", { note: NOTE })]);
    expect(importFeedback(s.drafts)).toEqual([]);
    setFeedback(s.drafts, r.draftId, "object:bank", "Look at the queue again");
    expect(JSON.stringify(importFeedback(s.drafts))).toContain("Look at the queue again");
    expect(JSON.stringify(importFeedback(s.drafts))).not.toContain(NOTE);
    expect(items(s, r.draftId)["object:bank"]!.typed).toEqual([NOTE]);
  });

  it("feedback is gone with the draft, applied or discarded, as the review says beside the field", () => {
    expect(NOTE_KEPT).toBe("Kept with this draft: BMO gets it with the next import prompt, so write that prompt before you apply or discard the draft.");
    const s = shop();
    const feedback = () => importFeedback(s.drafts).map((f) => f.text);
    const applied = build(s, "c1", [system("Bank", { note: NOTE })]);
    setFeedback(s.drafts, applied.draftId, null, "Keep the names short");
    expect(feedback()).toEqual(["Keep the names short"]);
    applyAll(s, applied);
    expect(feedback()).toEqual([]);
    const discarded = build(s, "c1", [system("Mail")]);
    setFeedback(s.drafts, discarded.draftId, "object:mail", "Look at the queue again");
    expect(feedback()).toEqual(["Look at the queue again"]);
    s.drafts.remove(discarded.draftId);
    expect(feedback()).toEqual([]);
  });

  it("is told from a short one, which can verify nothing and is left out", () => {
    const s = shop();
    const r = build(s, "c1", [system("Bank", { note: "ask Ben" })]);
    expect(items(s, r.draftId)["object:bank"]!.typed).toBeUndefined();
    expect(items(s, r.draftId)["object:bank"]!.checks.map((c) => c.rule)).toEqual(["no-evidence"]);
    applyAll(s, r);
    expect(fs.readFileSync(s.main.wsPath, "utf-8")).not.toContain("ask Ben");
  });
});

describe("the texts a person typed", () => {
  const typed = (s: Shop) => typedTextsAt(s.main.dir, null);

  it("are the free answers of the intake: no service, no path, and of the place it runs only what was typed", () => {
    const s = shop({
      intake: (i) => {
        i.system.purpose = "Sells tea to people who like tea.";
        i.audience = "New developers";
        i.ownership = "Orders team";
        i.runtime = "In a cloud: two small machines";
        i.glossary = [{ term: "tin", means: "A box of tea" }];
        i.scope.otherRepos = ["shop-app: the mobile app"];
        i.scope.exclude = ["a-path-nobody-said/"];
        i.mustNotOpen = ["another-path-nobody-said/"];
        i.services = [{ match: { npm: ["@acme/lib"] }, system: "A system from the list", category: "payments" }];
      },
    });
    expect(typed(s)).toEqual(["Shop", "Sells tea to people who like tea.", "New developers", "Orders team", "two small machines", "tin", "A box of tea", "shop-app: the mobile app"]);
  });

  it("are not the ones a person only took from dP or the repository", () => {
    const s = shop({ intake: (i) => ((i.system.purpose = "Sells tea to people who like tea."), (i.runtime = "Only on a laptop or desktop")) });
    answers(s, { "about:purpose": { choice: "set", taken: { purpose: "scan" }, by: "Ann", at: NOW } });
    expect(typed(s)).toEqual(["Shop"]);
    answers(s, { "about:purpose": { choice: "set", by: "Ann", at: NOW } });
    expect(typed(s)).toContain("Sells tea to people who like tea.");
  });

  it("are not the general context of a section, nor a note of the question about other material", () => {
    const s = shop();
    answers(
      s,
      { "about:material": { choice: "yes", note: "The old diagrams say it is a bank", by: "Ann", at: NOW } },
      { context: { c1: { text: "The bank is replaced next year", by: "Ann", at: NOW } } },
    );
    expect(typed(s)).toEqual(["Shop"]);
  });

  it("are none of the intake while the answers cannot be read: dP cannot tell which of them were typed", () => {
    const s = shop({ intake: (i) => (i.system.purpose = "Sells tea to people who like tea.") });
    fs.writeFileSync(interviewPath(s.dir), "{ not json");
    expect(typed(s)).toEqual([]);
  });
});
