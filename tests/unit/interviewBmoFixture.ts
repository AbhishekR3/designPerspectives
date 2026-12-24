/** What BMO says to the interview's cards, written by hand, and a walk through the interview with it: no LLM, no answer of one, and no suggestion file. */

import { ChecklistStore, checklistPath } from "../../src/core/checklist.js";
import { writeIntake } from "../../src/import/intake.js";
import { loadInterview } from "../../src/import/importStatus.js";
import { planInterview, type BmoFound, type InterviewInputs, type InterviewPlan } from "../../src/import/interview.js";
import { bmoIds } from "../../src/import/interviewFamilies.js";
import { mergeInterview, parseSave, writeInterview, type MergeResult } from "../../src/import/interviewState.js";
import type { ChecklistItem, FieldError, ImportObjectType, InterviewEnd, InterviewFromBmo, InterviewSaveResult, InterviewSuggestion } from "../../src/shared/types.js";
import { Walk } from "./interviewWalkFixture.js";

type Cites = NonNullable<InterviewFromBmo["cites"]>;
interface More {
  description?: string;
  technology?: string;
  codePaths?: string[];
  external?: true;
  cites?: Cites;
  unsure?: true;
  ends?: BmoFound["ends"];
}
const cited = (o: More) => (o.cites ? { cites: o.cites } : {});

/** Something BMO found in a section, as `suggest` hands it over. */
export const thing = (section: string, type: ImportObjectType, name: string, o: More = {}): BmoFound => ({
  id: bmoIds.object(section, name),
  bmo: { kind: "object", type, name, ...(o.external ? { external: true } : {}), ...(o.codePaths ? { codePaths: o.codePaths } : {}), ...cited(o) },
  values: { name, ...(o.description ? { description: o.description } : {}), ...(o.technology ? { technology: o.technology } : {}) },
  ...(o.unsure ? { unsure: true } : {}),
});
/** The same for a line. Its ends in the ID are the names that stand in front of or behind the last ":" of the reference. */
export const between = (section: string, from: InterviewEnd, to: InterviewEnd, label: string, o: More = {}): BmoFound => {
  const slug = (end: InterviewEnd): string => end.slice(end.lastIndexOf(":") + 1);
  return {
    id: bmoIds.line(section, slug(from), slug(to)),
    bmo: { kind: "line", from, to, ...cited(o) },
    values: { label, ...(o.technology ? { technology: o.technology } : {}) },
    ...(o.unsure ? { unsure: true } : {}),
    ...(o.ends ? { ends: o.ends } : {}),
  };
};
export const says = (card: string, field: string, value: InterviewSuggestion["value"], choice?: string): InterviewSuggestion => ({
  card,
  ...(choice ? { choice } : {}),
  field,
  ...(value === undefined ? {} : { value }),
  cites: [],
});
/** An item of the checklist that came from BMO. */
export const item = (id: string, kind: ChecklistItem["kind"], text: string, o: Partial<ChecklistItem> = {}): ChecklistItem => ({
  id,
  kind,
  section: "Import",
  text,
  status: "open",
  source: "bmo",
  author: "BMO",
  at: "2026-12-23T08:00:00.000Z",
  ...o,
});

/** Refused, with the problems by field. */
export class Refused extends Error {
  constructor(readonly errors: FieldError[]) {
    super(errors.map((e) => `${e.pointer}: ${e.message}`).join("\n"));
  }
}

/** A `Walk` in which BMO has answered. What it found and says is set by hand, and a save goes the way of `saveInterview` with it. */
export class BmoWalk extends Walk {
  found: Record<string, BmoFound[]> = {};
  suggestions: InterviewSuggestion[] = [];
  questions: ChecklistItem[] = [];

  /** What BMO finds beside dp's own plan, where a test does not set it by hand. */
  protected look(_base: InterviewPlan): void {}

  inputs(): InterviewInputs {
    this.main.reloadIfChanged();
    const { inputs, plan } = loadInterview(this.main, this.drafts, { bmo: false });
    if (!inputs || !plan) throw new Error("no plan");
    this.look(plan);
    // `suggest` hands over nothing that somebody answered.
    const found = Object.fromEntries(Object.entries(this.found).map(([s, list]) => [s, list.filter((f) => !Object.hasOwn(inputs.file.answers, f.id))]));
    const there = Object.values(this.found).some((l) => l.length) || this.questions.length > 0;
    return { ...inputs, ...(there ? { bmo: { found, questions: this.questions } } : {}) };
  }

  override plan(): InterviewPlan {
    return planInterview(this.inputs());
  }

  with(found: Record<string, BmoFound[]>): this {
    this.found = found;
    return this;
  }

  /** The texts a card is filled with, as the page would send them back. */
  shown(id: string, choice = "yes"): Record<string, string> {
    const c = this.card(id);
    const fields = [...c.fields, ...(c.choices.find((x) => x.key === choice)?.fields ?? [])];
    return Object.fromEntries(fields.flatMap((f) => (f.kind === "text" && f.value ? [[f.key, f.value]] : [])));
  }

  /** The save as far as `mergeInterview`: nothing is written. */
  merge(body: unknown, who = "Ann"): MergeResult {
    const { save, errors } = parseSave(body);
    if (errors.length) throw new Refused(errors);
    const inputs = this.inputs();
    const r = mergeInterview(inputs.file, save, { plan: planInterview(inputs), intake: inputs.intake, who, now: this.now(), suggestions: this.suggestions });
    if (r.errors.length) throw new Refused(r.errors);
    return r;
  }

  override save(body: object, who = "Ann"): InterviewSaveResult {
    const r = this.merge(body, who);
    // "Know this package in every scan": dp answers the card of its system too, which only the real save does. BMO has no part in it.
    if (r.known.length) return super.save(body, who);
    writeIntake(this.dir, r.intake);
    writeInterview(this.dir, r.file);
    new ChecklistStore(checklistPath(this.dir)).syncInterview(r.checklist.add, r.checklist.gone, who);
    return { sections: this.plan().sections, problem: null, rescan: null, resume: null, context: r.file.context, dropped: [], skipped: r.skipped, notes: r.notes };
  }
}
