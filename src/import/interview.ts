/**
 * The plan of the guided import interview (COD-17): the sections, the pages and the cards, from the scan, the analysis, the main
 * model, the intake and the stored answers. Pure: the same input gives the same bytes, and no code file is read. The cards are
 * made in interviewCards.ts, the stored answers are read and merged in interviewState.ts, and importStatus.ts does the disk work.
 */

import type { Workspace } from "../core/workspace.js";
import type { Analysis, ImportEvidence, ImportObjectType, InterviewRejected, InterviewResponse, InterviewSection, InterviewSummary, KeyCodeEntry, ScanInputs } from "../shared/types.js";
import type { InterviewOutcome, ModelObject, ModelRel } from "./analysis.js";
import type { Intake } from "./intake.js";
import type { InterviewFile } from "./interviewState.js";
import type { Evidence } from "./scan.js";

// ---------------------------------------------------------------- what the plan reads

export interface InterviewObject extends ModelObject {
  technologies: string[];
  /** Its own owner, and the one shown (`shownOwner`: inherited when it has none). */
  owner: string;
  shownOwner: string;
  archType: string;
  keyCode: KeyCodeEntry[];
  /** A linked copy of a shared catalog element: its name, description and technology are the catalog's. */
  linked: boolean;
}

export interface InterviewRel extends ModelRel {
  technologies: string[];
}

/** A `ModelSnapshot` with the fields the cards ask about. */
export interface InterviewModel {
  elements: InterviewObject[];
  relationships: InterviewRel[];
}

export interface InterviewInputs {
  /** As stored. `dropped` is worked out from this one, so a closed path does not make an answer look lost. */
  evidence: Evidence;
  /** `openOnly(evidence, intake)`: everything else reads this. */
  open: Evidence;
  /** Of `open`, with `outcomesOf(file, open, model)`. */
  analysis: Analysis;
  model: InterviewModel;
  intake: Intake;
  file: InterviewFile;
  /** The final levels (levels.json) and the ignore list. */
  levels: Readonly<Record<"c1" | "c2" | "c3" | "c4", boolean>>;
  ignore: readonly string[];
  /** `scanInputs` for a scan made now. */
  inputs: ScanInputs;
  /** The scan was made by an earlier dp (`isStale`). */
  stale: boolean;
  /** The code folder's name, the last guess for the system's name. */
  rootName: string;
  /** Section ID to its open draft (only drafts that exist). */
  openDrafts: Readonly<Record<string, { draftId: string; title: string }>>;
}

// ---------------------------------------------------------------- what a card would write

/** An end of a line, a parent, or the thing a value goes to: the own system, something on main, or what a card adds. */
export type EndRef = "own" | `el:${string}` | `card:${string}`;

/**
 * What an answer to a card would write, in dp's own terms: the build (fromInterview.ts) writes from it, and `InterviewCard.of` is
 * made of it, the prefills and `PlannedCard.items`, so an answer can never write what the person did not see. `evidence` is left
 * out of `of`: a line that moved is no change of the proposal. So everything an answer writes must stand here or in a prefill,
 * never only in the text of an evidence entry.
 */
export interface CardProposal {
  /** Base of the model ID (`idBase`): dp's own name for it, never a name a person typed. "" when only a typed name exists. */
  base: string;
  object?: { type: ImportObjectType; name: string; parent?: EndRef; external?: true; archType?: string; technologies: string[]; codePaths: string[] };
  line?: { from: EndRef; to: EndRef; technologies: string[] };
  /** `~owner`: the owner dp proposes (its first choice has no field, so it is nowhere else). */
  owner?: string;
  /** Cards that write a value of something else (`~owner`, `~about`, `~files`, `~label`). */
  on?: EndRef | `rel:${string}`;
  /** What main has now for each field the card can write. */
  now: Readonly<Record<string, string | readonly string[]>>;
  /** Scan facts first, then files with lines. At most 15. */
  evidence: ImportEvidence[];
}

// ---------------------------------------------------------------- the plan

/** The system this code belongs to. `id` null: C1 makes it. `sure` false: `about:own-system` is asked, and C1 to C3 cannot be built. */
export interface OwnSystem {
  id: string | null;
  name: string;
  sure: boolean;
}

export interface InterviewPlan extends Pick<InterviewResponse, "rescan" | "resume" | "dropped"> {
  sections: InterviewSection[];
  own: OwnSystem;
  /** By card ID, for every card that can write to a draft. */
  proposals: ReadonlyMap<string, CardProposal>;
}

export function interviewModel(_ws: Workspace): InterviewModel {
  throw new Error("not built yet");
}

/** Rules in contract-v2.md, "Our own system". */
export function ownSystem(_model: InterviewModel, _intake: Intake, _file: InterviewFile, _open: Evidence): OwnSystem {
  throw new Error("not built yet");
}

export function planInterview(_i: InterviewInputs): InterviewPlan {
  throw new Error("not built yet");
}

/**
 * What the answers say of the analysis' candidates (`AnalyseState.outcomes`), by candidate ID. It runs before the plan, so it
 * knows no fingerprint: a rejection holds until its `which` or `keep` is gone (for `c2:shared` until the list of services
 * changes: the `of` of that card is made of the list alone, so `open` is enough to tell). `model`: only elements that are there count as `{element}`. An answer of no known
 * family says nothing.
 */
export function outcomesOf(_file: InterviewFile, _open: Evidence, _model: InterviewModel): Readonly<Record<string, InterviewOutcome>> {
  throw new Error("not built yet");
}

/** `ImportOverview.interview` and `rejected`. */
export function interviewSummary(_plan: InterviewPlan, _i: InterviewInputs, _problem: string | null): { interview: InterviewSummary; rejected: InterviewRejected[] } {
  throw new Error("not built yet");
}
