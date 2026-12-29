/** Cite kinds of a text answer: the answer check accepts every kind the prompt allows (sticky and comment included), the schema enum and CITE_KINDS are one list, and an unknown kind is still refused. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeBackend, citedAnswer } from "../../src/assistant/fakeBackend.js";
import { CITE_KINDS, CITED_TEXT_SCHEMA, REVIEW_CITE_KINDS, TEMPLATES } from "../../src/assistant/prompts.js";
import { BmoInvalid, planTask, previewOf, runBmo, type BmoEnv, type Selectors } from "../../src/assistant/runTask.js";
import { defaultSettings } from "../../src/assistant/settings.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import type { BmoCiteKind } from "../../src/shared/types.js";
import { demoDir } from "./helpers.js";

/** The diagram that both stand on. */
const EXPLAIN: Selectors = { task: "explain", diagram: "containers-internet-banking-system", lens: "architect" };
const DEST = { provider: "fake", model: null, host: null };

function env(): BmoEnv {
  const project = new Project(demoDir({ withSampleNotes: true }));
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: disk } };
}

async function run(answer: string) {
  const e = env();
  const plan = planTask(e, EXPLAIN);
  const pv = previewOf(plan, defaultSettings(), DEST);
  const dpDir = path.join(e.project.root, ".dp");
  fs.mkdirSync(dpDir, { recursive: true });
  return runBmo({ env: e, settings: defaultSettings(), backend: fakeBackend({ explain: answer }), dest: DEST, dpDir, who: null }, plan, pv.hash);
}

describe("cite kinds of a text answer", () => {
  it("an explain answer citing a sticky note and a comment thread is accepted, and both statements are cited", async () => {
    const result = await run(
      citedAnswer([
        { text: "The API Application has a note about rate limits.", cites: [{ kind: "sticky", ref: "st-demo-rate-limits" }] },
        { text: "A thread is open on the API Application.", cites: [{ kind: "comment", ref: "c-0de0000001" }] },
      ]),
    );
    expect(result.output).toBe("text");
    if (result.output !== "text") return;
    expect(result.answer.heldBack).toEqual([]);
    expect(result.answer.shown.map((s) => s.status)).toEqual(["cited", "cited"]);
    expect(result.answer.shown.map((s) => s.cites[0]!.kind)).toEqual(["sticky", "comment"]);
    expect(result.answer.shown.every((s) => s.cites.every((c) => c.ok))).toBe(true);
  });

  it("CITE_KINDS is the schema's cites.kind enum, same list and order, and holds the 9 kinds of material; only the combine template takes the kind answer (Wave 33), only the one of an observed call the kind call (Wave 29), the reviews only what their packs hold (Wave 11), and a round of a talk those and the lines of a digest (Wave 20)", () => {
    const kind = (CITED_TEXT_SCHEMA as any).properties.statements.items.properties.cites.items.properties.kind as { enum: string[] };
    expect(kind.enum).toEqual([...CITE_KINDS]);
    const all: BmoCiteKind[] = ["model", "file", "decision", "note", "doc", "fact", "sticky", "comment", "attachment"];
    expect([...CITE_KINDS].sort()).toEqual([...all].sort());
    expect(CITE_KINDS).toHaveLength(9);
    for (const t of Object.values(TEMPLATES)) {
      const own = t.id === "ask-combine";
      expect(JSON.stringify(t.schema ?? {}).includes('"enum":["answer"]'), t.id).toBe(own);
      const review = t.id === "antipattern-review" || t.id === "check-decisions" || t.id === "propose-ratings";
      const call = t.id === "explain-call";
      expect(JSON.stringify(t.schema ?? {}).includes('"call"'), t.id).toBe(call);
      expect(t.citeKinds, t.id).toEqual(own ? ["answer"] : call ? [...CITE_KINDS, "call"] : review ? [...REVIEW_CITE_KINDS] : t.id.startsWith("talk-") ? [...REVIEW_CITE_KINDS, "fact"] : undefined);
    }
  });

  it("an unknown kind is refused with the list of kinds, which names sticky and comment", async () => {
    const bad = citedAnswer([{ text: "Something.", cites: [{ kind: "scan" as BmoCiteKind, ref: "x" }] }]);
    const err = await run(bad).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BmoInvalid);
    const message = (err as BmoInvalid).errors.map((x) => x.message).join("\n");
    expect(message).toContain("Must be one of");
    expect(message).toContain("sticky");
    expect(message).toContain("comment");
  });
});
