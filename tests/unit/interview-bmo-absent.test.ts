/** The guided import with nothing of BMO in it (Wave 15b, COD-17): with no suggestion file, no answer about something BMO found and no question of BMO's on the checklist, GET /api/import/interview is byte for byte what the plan alone gives, and says nothing of BMO. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ChecklistStore, checklistPath } from "../../src/core/checklist.js";
import { loadInterview } from "../../src/import/importStatus.js";
import { planInterview } from "../../src/import/interview.js";
import { importDir } from "../../src/import/intake.js";
import type { InterviewResponse } from "../../src/shared/types.js";
import { client, tmpDir } from "./helpers.js";
import { REPOS, Walk } from "./interviewWalkFixture.js";

/** The answer as Wave 15a made it: the plan and the stored context, these six fields in this order. */
const answerOf15a = (w: Walk): string => {
  w.main.reloadIfChanged();
  const { problem, file, inputs } = loadInterview(w.main, w.drafts);
  const { sections, rescan, resume, dropped } = planInterview(inputs!);
  return JSON.stringify({ sections, problem, rescan, resume, context: file.context, dropped });
};

describe("the guided import with nothing of BMO", () => {
  it.each(["a monorepo", "a library"])("answers as before for %s: no answer yet, half way, with C1 applied, and with a checklist of a person's own", async (repo) => {
    const w = new Walk(tmpDir(), REPOS[repo]!);
    const c = client(w.dir);
    const seen: InterviewResponse[] = [];
    const same = async (when: string): Promise<void> => {
      const { status, text } = await c.get("/api/import/interview");
      expect(status, when).toBe(200);
      expect(text === answerOf15a(w), when).toBe(true);
      seen.push(JSON.parse(text) as InterviewResponse);
    };
    await same("no answer yet");
    w.begin({ who: ["customers"] });
    w.save({ context: { c1: { text: "The bank is replaced next year." } } });
    w.approve("c1");
    await same("half way");
    w.bring("c1");
    // A question of dp's own that nobody could answer, and one a person wrote: neither is BMO's.
    const [open] = w.section("c2").cards.filter((x) => x.state === "open");
    w.say(open!.id, "dont-know");
    new ChecklistStore(checklistPath(w.dir)).add({ kind: "question", text: "Who runs it?", author: "Ann" });
    await same("with C1 applied");

    expect(seen.map((r) => r.sections!.flatMap((s) => s.cards).length).every((n) => n > 5)).toBe(true);
    for (const r of seen) {
      expect(Object.keys(r)).toEqual(["sections", "problem", "rescan", "resume", "context", "dropped"]);
      for (const s of r.sections!) {
        expect(s.id).toMatch(/^(about|c1|c2|c3(:.+)?)$/);
        expect(s.groups.map((g) => g.id)).not.toContain("bmo");
        for (const card of s.cards) expect([card.basis, card.via, card.codePaths, /^(bmo|check):/.test(card.id)], card.id).toEqual([expect.not.stringMatching("bmo"), undefined, undefined, false]);
      }
    }
    expect(fs.readdirSync(importDir(w.dir)).filter((n) => n.includes("bmo"))).toEqual([]);
    expect(fs.existsSync(path.join(w.dir, ".dp", "bmo"))).toBe(false);
  });
});
