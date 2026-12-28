/**
 * What becomes of a summary that BMO wrote for a digest (COD-13, Wave 22). `keepSummary` is the one way an answer is kept, however it came in: a
 * direct run, the person's own program, a hand-off that is read back or pasted. `acceptSummary` and `discardSummary` are what a person does with it.
 *
 * - A kept answer is a **proposal**: on this computer only, for nobody but the people who may keep or accept one, and in no prompt. Accepting writes
 *   it into the project's files, with who and when, which the caller gives and no request does.
 * - The answer took a while, and so does looking at the digest. So **everything is asked again right before something is written**, with nothing
 *   waiting in between: the rights, that the part is there, that its digest is still the one, and that neither names a path that is closed by now.
 * - A person decides about the text they saw: the hash covers it, the digest it was made from and whether it was a proposal, and another one is refused
 *   (`SummaryStale`).
 */

import { logError } from "../core/logContext.js";
import { ModelError } from "../core/modelEdits.js";
import { NotFound, type Project } from "../core/project.js";
import { DigestShelf, digestStates, summariesOf, whyNoDigest } from "../import/digests.js";
import {
  plainSummary,
  readAccepted,
  readProposal,
  removeAccepted,
  removeProposal,
  sameSummary,
  SUMMARY_MAX_CHARS,
  summaryHash,
  writeAccepted,
  writeProposal,
  type ProposedSummary,
} from "../import/digestSummaries.js";
import * as words from "../shared/digestWords.js";
import type { BmoSummaryMade, DigestResponse, DigestState, DigestSummaryText } from "../shared/types.js";
import { answerToStore, NOT_STORED_AS_IS } from "./conversations.js";
import { secretIn } from "./redact.js";
import type { SummaryAnswer } from "./runTask.js";
import { summaryOf } from "./tasks.js";

/** The summary that a person decided about is not the one that is there: for a route, 409. */
export class SummaryStale extends ModelError {
  constructor() {
    super(words.SUMMARY_OTHER);
  }
}

export interface KeepHow {
  /** Who asked, by name; null: nobody is signed in and the computer has no name for them. */
  by: string | null;
  readOnly?: boolean;
  /** Why the person may not keep it, in a sentence, or null. Asked before anything is looked at, and again before it is written. */
  refused?: () => string | null;
  /** Milliseconds since the epoch (default: now). */
  now?: number;
  signal?: AbortSignal | undefined;
}

/** Keeps the answer to a `digest-summary` as the proposal of its part, in place of an earlier one, or says why not. It does not throw. */
export async function keepSummary(project: Project, made: SummaryAnswer, how: KeepHow): Promise<BmoSummaryMade> {
  const { id, fingerprint } = made;
  const raw = summaryOf(made.answer);
  const stored = answerToStore(made.answer, made.sent ?? { values: [], complete: true });
  const text = plainSummary(stored ? summaryOf(stored) : raw);
  const not = (notKept: string): BmoSummaryMade => ({ id, text, accepted: null, notKept });
  const mayNot = (): string | null => {
    const why = how.refused?.() ?? null;
    return why === null ? null : words.summaryNotYours(why);
  };
  const why =
    (how.readOnly ? words.SUMMARY_READ_ONLY : mayNot()) ??
    (!stored ? NOT_STORED_AS_IS : secretIn(raw) !== null || secretIn(text) !== null ? words.SUMMARY_SECRET : null) ??
    (!text ? words.SUMMARY_EMPTY : text.length > SUMMARY_MAX_CHARS ? words.summaryTooLong(text.length, SUMMARY_MAX_CHARS) : null);
  if (why !== null) return not(why);
  try {
    const { shelf, problem } = await lookedAt(project, id, how.signal);
    if (problem || shelf?.digest(id).fingerprint !== fingerprint) return not(words.SUMMARY_MOVED_ON);
    const gone = mayNot();
    if (gone !== null) return not(gone);
    if (shelf.namesClosed(raw) || shelf.namesClosed(text)) return not(words.SUMMARY_NAMES_CLOSED);
    const had = shelf.dir === null ? null : readAccepted(shelf.dir, id);
    if (had && sameSummary(had, { text, fingerprint })) return not(words.SUMMARY_SAME);
    const at = new Date(how.now ?? Date.now()).toISOString();
    const kept = writeProposal(project.root, id, { text, by: how.by, at, fingerprint, backend: made.backend, model: made.model });
    const { accepted, hiddenSummary } = summariesOf(shelf, id);
    return { id, text, hash: summaryHash("proposed", kept, had), accepted, ...(hiddenSummary ? { hiddenSummary } : {}) };
  } catch (e) {
    if (!(e instanceof ModelError)) logError("designPerspectives: the summary that BMO wrote could not be kept:", e);
    return not(e instanceof ModelError ? e.message : words.proposalNotWritten(""));
  }
}

export interface DecideHow {
  /** Throws when the person may not do it any more: asked right before something is written. */
  again?: () => void;
  signal?: AbortSignal | undefined;
}

/**
 * Puts the proposal of a part into the project's files, in place of an earlier summary. `by`: the name of the person who accepts it; `today`: the day
 * (YYYY-MM-DD). It throws `NotFound` for no such part, `SummaryStale` when `hash` is not the proposal that is there now, or not in place of the
 * accepted summary that is there now, and a `ModelError`, all in words for a person.
 */
export async function acceptSummary(project: Project, id: string, hash: string, who: { by: string | null; today: string }, how: DecideHow = {}): Promise<void> {
  const { proposal } = await asked(project, id, hash, how);
  if (!proposal) throw new SummaryStale();
  writeAccepted(project.root, id, { text: proposal.text, by: who.by, at: who.today, fingerprint: proposal.fingerprint });
  try {
    removeProposal(project.root, id);
  } catch (e) {
    // It is accepted, and a proposal that is the same as the accepted summary is shown to nobody (`summariesOf`).
    logError("designPerspectives: a summary was accepted, and its proposal is still there:", e);
  }
}

/** Removes the proposal of a part or its accepted summary, whichever of the two `hash` is. It throws as `acceptSummary` does. */
export async function discardSummary(project: Project, id: string, hash: string, how: DecideHow = {}): Promise<"proposed" | "accepted"> {
  const { proposal, dir, same } = await asked(project, id, hash, how);
  if (!proposal) removeAccepted(dir, id);
  // With the accepted one goes what is left of its proposal, which would show again without it.
  if (proposal || same) removeProposal(project.root, id);
  return proposal ? "proposed" : "accepted";
}

/**
 * The summaries of a part as they are right now. `one` is the one that a person decides about: the proposal or, without one, the accepted one. It is null for an
 * accepted one that dp wrote and does not show any more (`hiddenSummary` says why): that one can only be removed. `hash`: of the one, shown or not.
 */
export interface SummariesNow extends Pick<DigestResponse, "accepted" | "proposal" | "hiddenSummary"> {
  /** The part, by name, and where its digest stands. */
  name: string;
  state: DigestState;
  one: DigestSummaryText | null;
  hash: string;
  /** The folder of the digests. */
  dir: string;
}

/** What a person is shown to decide about. It throws, in words for a person, when there is no such part, no summary, or a digest that cannot be shown. */
export async function summariesNow(project: Project, id: string, { again, signal }: DecideHow = {}): Promise<SummariesNow> {
  const { shelf, known, state } = await lookedAt(project, id, signal);
  again?.();
  if (!known) throw new NotFound(whyNoDigest(project, id));
  if (!shelf || shelf.dir === null) throw new ModelError(words.SUMMARY_CLOSED);
  const shown = summariesOf(shelf, id);
  const one = shown.proposal ?? shown.accepted;
  const hash = one?.hash ?? shown.hiddenSummary?.hash;
  if (hash === undefined) throw new ModelError(shown.hiddenSummary?.why ?? words.SUMMARY_NONE);
  return { ...shown, name: shelf.digest(id).name, state, one, hash, dir: shelf.dir };
}

/** The summary that a person decides about, when it is still the one they saw: the proposal, or `null` for the accepted one. `same`: a proposal with the words of the accepted one is still there. */
async function asked(project: Project, id: string, hash: string, how: DecideHow): Promise<{ proposal: ProposedSummary | null; dir: string; same: boolean }> {
  const { proposal: waits, accepted, hiddenSummary, dir } = await summariesNow(project, id, how);
  const inFiles = accepted?.hash ?? hiddenSummary?.hash;
  if (hash !== waits?.hash && hash !== inFiles) throw new SummaryStale();
  const [kept, had] = [readProposal(project.root, id), readAccepted(dir, id)];
  if (hash === inFiles) return { proposal: null, dir, same: !!kept && !!had && sameSummary(kept, had) };
  // Read again for the digest it was made from, which the hash covers too.
  if (!kept || summaryHash("proposed", kept, had) !== hash) throw new SummaryStale();
  return { proposal: kept, dir, same: false };
}

/**
 * The digests as they are right now, after dp looked at the one of this part; `shelf` is null when that may not be shown, and `known` false when there
 * is no such part. The look waits, and only it knows what git ignores by now; everything else is read again after it.
 */
async function lookedAt(project: Project, id: string, signal: AbortSignal | undefined): Promise<{ shelf: DigestShelf | null; known: boolean; state: DigestState; problem: boolean }> {
  project.reloadIfChanged();
  const { rows, problem } = await digestStates(project, { ids: [id], signal, budgetMs: null });
  project.reloadIfChanged();
  const now = new DigestShelf(project);
  const state = rows[0]?.state ?? "none";
  const shown = state === "current" || state === "changed" || state === "not-checked";
  return { shelf: shown && now.digest(id).state === "ready" ? now : null, known: now.parts.all.has(id), state, problem: problem !== undefined };
}
