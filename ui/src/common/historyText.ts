/** The pure rules of the History page: what its first line says the page does, which project of a commit shows visible parts only, and each change of a commit as a sentence. */

import { DECISION_STATUS_LABEL, type HistoryChange, type HistoryEntry, type HistoryItem, type HistoryList } from "../../../src/shared/types.js";
import { listText } from "./pushText.js";
import { kindLabel } from "../drafts/changeWords.js";

type Rows = readonly Pick<HistoryList["projects"][number], "project" | "git" | "mayCommit" | "partial">[];

/** What this page does, for this person: it commits and pushes only where they may, in a project that is shown. `push`: the projects where they may push. */
export function pageDoes(projects: Rows, push: ReadonlySet<string>): string {
  const acts = [...(projects.some((p) => p.git && p.mayCommit) ? ["commits"] : []), ...(projects.some((p) => push.has(p.project)) ? ["pushes"] : [])];
  return acts.length ? `This page reads git, and ${acts.join(" and ")} when you ask it to.` : "This page reads git.";
}

/** Whether what a commit shows of a project is of its visible parts only. A commit is marked once for all its projects; one in which the person sees everything is shown whole all the same. */
export const seenInPart = (commit: Pick<HistoryEntry, "partial">, project: string, projects: Rows): boolean => !!commit.partial && projects.some((p) => p.project === project && !!p.partial);

// ------------------------------------------------------------------ what a commit changed, in sentences

/** The sentences that stand under a commit before a person asks for the rest. */
export const SENTENCES_FIRST = 8;
/** The names of fields in one sentence; more than one over is a number. */
const FIELDS_NAMED = 3;

/** The labels of fields that are no name of a thing, as a sentence says them. */
const IN_A_SENTENCE: Readonly<Record<string, string>> = {
  "Decided by": "who decides",
  "Proposed by": "who proposed it",
  About: "what it is about",
  Replaces: "what it replaces",
  "Applies to": "what it applies to",
  "Review by": "review date",
  "Decide by": "date to decide by",
  Expires: "date it expires",
  From: "where it starts",
  To: "where it ends",
  External: "whether it is external",
  "Leaves from file": "file it starts in",
  "Arrives at file": "file it ends in",
  "On or off": "whether it is on",
  "How serious": "how serious it is",
  "Stuck to": "what it is stuck to",
  By: "who said so",
};
const small = (label: string): string => IN_A_SENTENCE[label] ?? (/^[A-Z][a-z]/.test(label) ? label[0]!.toLowerCase() + label.slice(1) : label);

/** "description and technology", "context, decision, links and 2 more". */
export function changedFields(labels: readonly string[]): string {
  const names = labels.map(small);
  return listText(names.length > FIELDS_NAMED + 1 ? [...names.slice(0, FIELDS_NAMED), `${names.length - FIELDS_NAMED} more`] : names);
}

/** Where the name of a sentence leads: a diagram or a page, in the version this commit made, or in the one before for what is gone. */
export interface SentenceLink {
  version: "this" | "before";
  key?: string;
  page?: string;
  reveal?: string;
}

/** One change of a commit: "`before``name``after`", for example "The rule ", "Loops", " was switched off." `kind`: what an element is. */
export interface Sentence {
  change: HistoryItem["change"];
  before: string;
  name: string;
  after: string;
  kind: string | null;
  to: SentenceLink | null;
}

/** A setting as `unitLabel` (core/modelUnits.ts) names it: `Rule "Loops"`. */
const NAMED_SETTING = /^(Rule|Preset|Tag group|Lens|Diagram) "(.*)"$/s;
const PINNED = /^Pinned diagram: (.*)$/s;
/** The names among the settings that are more than one thing. */
const PLURAL: ReadonlySet<string> = new Set(["Cost settings", "Rules and presets", "Pinned diagrams"]);
/** A line, "Web app → Ledger: Reads accounts", as its ends and its words. */
function lineParts(name: string): { ends: string; words: string } {
  const arrow = name.indexOf(" → ", 1);
  const colon = arrow < 0 ? -1 : name.indexOf(": ", arrow + 4);
  return colon < 0 ? { ends: name, words: "" } : { ends: name.slice(0, colon), words: name.slice(colon + 2) };
}

function linkOf(it: HistoryItem): SentenceLink | null {
  const version = it.change === "removed" ? ("before" as const) : ("this" as const);
  if (it.type === "decision") return { version, page: `decisions/${it.id}` };
  if (it.kind === "rules") return { version, page: it.id.startsWith("rule:") ? `rules/${it.id.slice("rule:".length)}` : "rules" };
  // A flow is its own diagram, also one that is gone.
  const key = it.homeKey ?? (it.type === "flow" ? it.id : null);
  return key === null ? null : { version, key, ...(it.type === "element" ? { reveal: it.id } : {}) };
}

export function sentenceOf(it: HistoryItem): Sentence {
  const link = linkOf(it);
  const kind = it.type === "element" ? kindLabel(it) : null;
  const say = (before: string, name: string, after: string): Sentence => ({ change: it.change, before, name, after, kind, to: link });
  const are = PLURAL.has(it.name) ? "were" : "was";
  const fields = (labels: readonly string[]) => (labels.length ? `${changedFields(labels)} changed` : "");
  const verb = it.change === "changed" ? (it.fields.length ? `: ${fields(it.fields)}.` : ` ${are} changed.`) : ` ${are} ${it.change}.`;

  if (it.type === "decision") {
    const others = fields(it.fields.filter((f) => f !== "Status"));
    return say("Decision ", it.name, it.status ? ` is now ${DECISION_STATUS_LABEL[it.status]}${others ? `; ${others} as well` : ""}.` : verb);
  }
  if (it.type === "flow") return say("The flow ", it.name, verb);
  if (it.type === "relationship") {
    const { ends, words } = lineParts(it.name);
    return say("", ends, `${words ? ` (${words})` : ""}${verb}`);
  }
  // A role's change is a sentence already ("Role Engineer gains draft.apply").
  if (it.kind === "role") return say(`${it.name}.`, "", "");
  const pinned = PINNED.exec(it.name);
  if (pinned) return say("The diagram ", pinned[1]!, it.change === "added" ? " was pinned." : " is not pinned any more.");
  const setting = it.type === "setting" ? NAMED_SETTING.exec(it.name) : null;
  if (!setting) return say("", it.name, verb);
  const others = fields(it.fields.filter((f) => f !== "On or off"));
  return say(`The ${small(setting[1]!)} `, setting[2]!, it.switched ? ` was switched ${it.switched}${others ? `; ${others} as well` : ""}.` : verb);
}

/** All that a commit changed, as its summary counts it. */
const total = (ch: HistoryChange): number => ch.summary.added + ch.summary.changed + ch.summary.removed;
/** How many more there are than `shown`. */
export const moreThan = (ch: HistoryChange, shown: number): number => Math.max(0, total(ch) - shown);

/** The one line about places, sizes, line shapes and colours. It says no number: a box that was added counts there too, for its place. */
export const layoutLine = (ch: HistoryChange): string | null =>
  !ch.summary.layout ? null : ch.summary.added || ch.summary.removed ? "The layout changed as well." : "Boxes or lines were moved or restyled.";
