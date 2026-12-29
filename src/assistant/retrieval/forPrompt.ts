/**
 * Code for a prompt, found by the words of the question (Wave 14b, COD-19; no LLM, no outbound call).
 *
 * `planWithSearch` plans a request as before. Only when the prompt had to leave code out or cut it for its size, or when a question names no
 * object and so has no code at all, dp searches: the code paths of what the request is about, or the whole code folder. Then it plans once more
 * with what it found (at most `PIECES`), each piece as an ordinary excerpt: read again through BMO's file gate, masked, listed in the preview,
 * and covered by the hash. A prompt that holds everything keeps its exact bytes, and so does one the search adds nothing to.
 *
 * - **Preview is what is sent.** The index is brought up to date first, with no time limit, so the pieces never depend on how far it was. The
 *   same model, code and question give the same pieces, for the preview and for the run.
 * - **What is searched for** is the request's own text (`Planned.look`): the question, the object to explain, the problems asked about. Never the
 *   earlier turns, and never a file picked on this computer.
 * - **What is never found**: a file the gate closes, one the person's role cannot see, and one that git ignores. `find` shows the last kind on the
 *   screen, but nobody asked for it to be sent.
 *
 * While the index is made, others are served, so rights can change meanwhile: a route asks for them again before it uses the plan.
 *
 * What waits before a plan is here, so the digests of the code (Wave 22, `digestPack.ts`) are read here too: once for a request, and every plan of
 * it gets the same ones. The search takes no notice of them: they are no code that was sent.
 */

import { cleanRel } from "../../core/codeFiles.js";
import { ModelError } from "../../core/modelEdits.js";
import { NotFound } from "../../core/project.js";
import { pathsOf } from "../../core/codeSearch.js";
import { gitIgnored } from "../../core/gitIgnored.js";
import { logWentOn } from "../../core/logContext.js";
import { ONE_LINE_BAD, withRealpathMemo } from "../../core/util.js";
import { closesNow } from "../../import/digests.js";
import { PROMPT_HOLDS_CLOSED, REPLY_NOT_CHECKED } from "../../shared/digestWords.js";
import { NOT_SEARCHED } from "../../shared/foundWords.js";
import type { BmoPreview } from "../../shared/types.js";
import { FOUND_PIECES_MAX, linesOf, type FoundPiece } from "../codeExcerpts.js";
import { fileGate, searchGate } from "../fileGate.js";
import { isDigestKey, loadDigests, type LoadHow } from "../digestPack.js";
import { readBmoManifest, readDigests, readFound, readWrittenCall, readWrittenPrompt, type WrittenPrompt } from "../handoffBackend.js";
import { CALL_GONE, CALL_PROMPT_GONE, samePart } from "../observedCall.js";
import { closedNow } from "../openNow.js";
import { digestLookOf, planTask, StalePreview, type BmoEnv, type CodeLook, type Found, type Planned, type PlanOptions, type Selectors } from "../runTask.js";
import { sizeRefusal } from "../tasks.js";
import { cutText, readPieces } from "./inFiles.js";
import { isMarkdown, type FileClass } from "./files.js";
import { queryWords, type QueryWord } from "./query.js";
import { bringUpToDate, enoughFor, rank, using, type Ranked } from "./search.js";
import { storeOf } from "./store.js";

/** How many pieces one prompt gets at most, and how many of one file. */
export const PIECES = FOUND_PIECES_MAX;
const PER_FILE = 3;
/**
 * Of three pieces two are code and one is from the docs, as long as there are both. The words of a question stand in the docs more often than in
 * the code they are about, so docs alone would fill a prompt whose reader asked where something is done.
 */
const CODE_PER_DOC = 2;

export interface SearchHow {
  /** Store the index: the caller may write in the project. It is stored only for the whole code folder, by someone who sees the whole project. */
  save?: boolean;
  /** Throws when the one who asked may not have the answer any more: asked after the digests were read, and before the index is stored, so that a refused request stores none. */
  again?: () => void;
  /** The one who asked is gone. */
  signal?: AbortSignal | undefined;
}

interface Search extends Found {
  /** Why nothing was searched, or how far the search came. */
  note?: string;
  /** dp could not search, whatever the request says. */
  failed?: true;
}

/** The options with the digests that a request wants in its prompt; without them when it wants none, or there is none. */
async function withDigestsRead(env: BmoEnv, sel: Selectors, opts: PlanOptions, how: SearchHow, load: LoadHow = {}, split = false): Promise<PlanOptions> {
  const look = opts.digests === undefined ? digestLookOf(env, sel, split) : null;
  if (!look) return opts;
  const digests = await loadDigests(env, look, { signal: how.signal, ...load });
  how.again?.();
  return { ...opts, digests };
}

/** The plan of a request, with the digests it wants and the code a search finds for it where it needs some. */
export async function planWithSearch(env: BmoEnv, sel: Selectors, options: PlanOptions, how: SearchHow = {}): Promise<Planned> {
  let opts = await withDigestsRead(env, sel, options, how);
  let first = planTask(env, sel, opts);
  // In a small window a question can fit without digests only: their template has more fixed text. One that was asked for by its key stays: the
  // person is told that the prompt is too large, as for anything else they put in. Not in a part of a split question, which was to fit.
  if (first.digests && refused(first) && sel.task !== "digest-summary" && (sel.part || !sel.include?.some(isDigestKey))) {
    const without = { ...opts, digests: null };
    const plain = planTask(env, sel, without);
    if (!refused(plain)) [opts, first] = [without, plain];
  }
  const { look } = first;
  if (!look || refused(first) || (look.in && !lacksCode(first))) return first;
  const closes = closesNow(env.project, env.view.code);
  const got = await search(env, look, how);
  // What was closed during the search is in no prompt, neither as code nor in a digest.
  if (closesNow(env.project, env.view.code) !== closes) first = planTask(env, sel, opts);
  if (!got) return first;
  const { note, failed: _, ...found } = got;
  const made = found.pieces.length ? withFound(env, sel, opts, found) : null;
  if (made && !(refused(made) && !refused(first))) return { ...made, search: shown(made, note) };
  // A question that names nothing has no other way to get code, so the person is told that this one found none. That dp could not search is always said.
  return look.in && !got.failed ? first : { ...first, search: shown(first, note) };
}

/** Parts beside the ones that a question is about, for all of its turns together: no more are read. */
const SPLIT_NEAR_MAX = 150;

/**
 * What is read for a question that is to be split into turns, for all of them. The digests: each turn takes its own. What a search finds: only for a
 * question that names no object, whose pieces go with its first part. The parts of any other question are searched for one by one, when they are
 * previewed. That the whole question is too large says nothing of its parts.
 */
export async function readForSplit(env: BmoEnv, sel: Selectors, options: PlanOptions, how: SearchHow): Promise<Pick<PlanOptions, "digests" | "found">> {
  if (sel.task !== "ask") return {};
  const opts = await withDigestsRead(env, sel, options, how, { nearMax: SPLIT_NEAR_MAX }, true);
  const read = opts.digests ? { digests: opts.digests } : {};
  if (sel.refs?.length) return read;
  const { look } = planTask(env, sel, opts);
  const got = look && (await search(env, look, how));
  return got?.pieces.length ? { ...read, found: { pieces: got.pieces } } : read;
}

/** The plan with pieces that were found before, or null when the prompt has room for none of them: the plan without them is then the one. */
export function withFound(env: BmoEnv, sel: Selectors, opts: PlanOptions, found: Found): Planned | null {
  let made = planTask(env, sel, { ...opts, found });
  // A doc section can stand for a piece of it, and then have no room itself: the pieces go in without such sections if more of them do so.
  const noRoom = new Set(made.pack?.manifest.leftOut.flatMap((l) => (l.block === "docs" && l.by && l.key ? [l.key] : [])));
  if (noRoom.size) {
    const alone = planTask(env, sel, { ...opts, found: { ...found, noRoom } });
    if (piecesIn(alone, found) > piecesIn(made, found)) made = alone;
  }
  return made.pack?.attachments.some((a) => a.found) ? { ...made, found } : null;
}

/** How many of the pieces a prompt shows the line of that says most of the words. */
const piecesIn = (p: Planned, { pieces }: Found): number =>
  pieces.filter((x) =>
    p.pack?.attachments.some((a) => {
      const [first, last] = linesOf(a);
      return a.path === x.path && first <= x.line && x.line <= last;
    }),
  ).length;

/**
 * The plan whose reply is read from the hand-off folder: the prompt that was written, built again with the pieces that were found for it, since
 * the files may have changed meanwhile so that a search would find others. The prompt's hash says whether it is the same one. What a request asks
 * for wrongly is refused without them, as when the prompt was written: the pieces can be those of another person's question. The digests are read
 * anew, as they stood when the prompt was written (`readDigests`): what is another one by now, or closed, is left out, and the hash is then another.
 *
 * The summary of a digest holds of the digest it was asked for, whatever became of the code since. So its reply is read against that very prompt, and
 * whether the digest is still the one is asked when it is to be kept (`digestKeep.ts`). Only a digest that is closed now has to be built again first, and a
 * prompt with a file that is closed now is read no more.
 */
export async function planWritten(env: BmoEnv, sel: Selectors, options: PlanOptions, how: SearchHow = {}): Promise<Planned> {
  const { root } = env.project;
  if (sel.call !== undefined) {
    // The call as that prompt has it: it can have left the run log since. Nothing is searched for it, and it has no digests.
    const shown = readWrittenCall(root);
    const same = shown?.id === sel.call && samePart(shown.part, sel.callPart ?? null);
    try {
      return planTask(env, sel, { ...options, ...(shown && same ? { call: { shown, pieces: null, cut: null, withoutBodies: false } } : {}) });
    } catch (e) {
      throw e instanceof NotFound && e.message === CALL_GONE ? new NotFound(CALL_PROMPT_GONE) : e;
    }
  }
  const summary = sel.task === "digest-summary";
  const written = summary ? readWrittenPrompt(root) : null;
  if (written && written.digests.parts[0]?.id !== sel.element) throw new StalePreview();
  if (written && holdsClosed(env, written.prompt)) throw new ModelError(PROMPT_HOLDS_CLOSED);
  if (written) return asWritten(planTask(env, sel, await withDigestsRead(env, sel, options, how, { kept: written.digests })), written.prompt, written.digests);
  const kept = summary ? undefined : (readDigests(root) ?? undefined);
  const manifest = readBmoManifest(root);
  // A prompt that was written without digests is the same one also when they were built since.
  const had = kept || summary || /-digests@/.test(manifest?.template ?? "");
  const opts = await withDigestsRead(env, sel, had ? options : { ...options, digests: null }, how, { kept });
  // The way out of this refusal, a new digest, would make the reply one to another prompt for good.
  if (summary && opts.digests?.why !== undefined && manifest?.task === sel.task) throw new ModelError(REPLY_NOT_CHECKED);
  const plain = planTask(env, sel, opts);
  const found = readFound(env.project.root);
  return (found && withFound(env, sel, opts, found)) ?? plain;
}

/** Whether a file of the prompt was closed since it was written. When dp cannot tell, it says so: the answer is still wanted once it can. */
function holdsClosed(env: BmoEnv, prompt: WrittenPrompt): boolean {
  const rules = fileGate(env);
  if ("problem" in rules) throw new ModelError(`The answer was not read: ${rules.problem}`);
  const { file } = closedNow(env.view.code, rules);
  return withRealpathMemo(() => prompt.attachments.some((a) => file(a.path)));
}

/** The plan of a prompt that is there already: it gives that prompt whenever it is built, and its reply is checked against it. */
function asWritten(plan: Planned, { pack, ...prompt }: WrittenPrompt, digests: NonNullable<Planned["digests"]>): Planned {
  const { task } = plan;
  return {
    ...plan,
    estTokens: prompt.estTokens,
    digests,
    task: {
      ...task,
      build(inputs, ctx) {
        const now = task.build(inputs, ctx);
        return { ...now, ...prompt, pack: { ...now.pack, ...pack } };
      },
    },
  };
}

const refused = (p: Planned): boolean => p.estTokens === undefined || !!sizeRefusal(p.task, p.estTokens, p.context);

/** Whether some of the code was left out, or cut, for the size of the prompt. */
const lacksCode = (p: Planned): boolean => !!p.pack?.manifest.leftOut.some((l) => l.block === "code" && (l.by || l.cut));

function shown(p: Planned, note: string | undefined): NonNullable<BmoPreview["search"]> {
  const pieces = (p.pack?.attachments ?? []).flatMap((a) => (a.found ? [a.found] : []));
  return { pieces: pieces.length, words: [...new Set([...pieces].sort((a, b) => a.rank - b.rank).flatMap((x) => x.words))], ...(note === undefined ? {} : { note }) };
}

const notSearched = (why: string): Search => ({ pieces: [], note: `${NOT_SEARCHED} ${why}` });
const failed = (why: string): Search => ({ ...notSearched(why), failed: true });

/** Null: there is no code to search, or nobody waits for the answer any more. */
async function search(env: BmoEnv, look: CodeLook, how: SearchHow): Promise<Search | null> {
  const { code, ref } = env.view;
  if (!code.hasRoot) return null;
  // Words that could never be enough for a piece (`enoughFor`) are not worth making the index for.
  const queries = look.texts.map(queryWords).filter((q) => q.some((w) => w.kind === "word" || w.kind === "whole"));
  if (!queries.length) return notSearched("the request has no word to search for.");
  // A code path "." gives an object no code of its own (`extrasFor`), so nothing is searched for it either.
  const under = look.in?.filter((p) => cleanRel(p) !== "");
  const gate = searchGate(env);
  if ("problem" in gate) return failed(gate.problem);
  const store = storeOf(env.project);
  const save = !!how.save && !under && ref === "main" && !env.sight;
  const o = { budgetMs: null, signal: how.signal };
  const found = await using(store, o, async (work): Promise<Search> => {
    if (save) store.prepareToSave();
    const listed = withRealpathMemo(() => pathsOf(code, under ? { id: "", paths: under } : null));
    const paths = look.skip ? listed.paths.filter((p) => !look.skip!(p)) : listed.paths;
    const now = await bringUpToDate(store, code, gate, paths, { ...o, more: listed.cut }, work);
    // Half an index would find other pieces the next time.
    if (now.cuts.has("room")) return failed("other searches are using the memory for it. Try again in a moment.");
    if (save) {
      how.again?.();
      store.save(new Set(now.docs.map((d) => d.key)));
    }
    // A name of several lines would write lines of its own around the excerpt.
    let docs = now.docs.filter((d) => !ONE_LINE_BAD.test(d.id) && !(look.noDocs && (d.cls === "docs" || isMarkdown(d.id))));
    // What a version in git holds, git does not ignore.
    const { codeRoot } = env.project;
    if (codeRoot !== null && !ref.startsWith("ref:")) {
      try {
        const ignored = gitIgnored(
          codeRoot,
          docs.map((d) => d.id),
        );
        const left = docs.filter((d) => !ignored.has(d.id));
        if (docs.length && !left.length) return notSearched("git ignores all of its files.");
        docs = left;
      } catch (e) {
        logWentOn("Git could not say which files it ignores", ", so no code was searched for a BMO prompt", e);
        return failed("git could not say which files it ignores.");
      }
    }
    const best = (q: QueryWord[], classes: readonly FileClass[]) => rank(store, docs, q, { limit: PIECES, perFile: PER_FILE, enough: enoughFor(q), classes: new Set(classes) });
    const lists: { r: Ranked; q: QueryWord[] }[][] = [];
    for (const q of queries) {
      lists.push(mixed(best(q, ["code", "late", "data"]), best(q, ["docs"])).map((r) => ({ r, q })));
      await work.breathe();
    }
    // From here on nothing waits: what is closed is asked in one breath with the reading.
    const again = searchGate(env);
    if ("problem" in again) return failed(again.problem);
    const pieces = takeTurns(lists).flatMap(({ r, q }) =>
      readPieces(store, code, again, [r], q).map(({ piece }): FoundPiece => ({ path: r.doc.id, first: piece.first, last: piece.last, line: piece.line, words: piece.words })),
    );
    const note = under ? null : cutText(now, null);
    return { pieces: distinct(pieces), ...(note === null ? {} : { note }) };
  });
  return typeof found === "symbol" ? null : found;
}

/** `CODE_PER_DOC` of the code, one of the docs, and so on. */
function mixed(code: readonly Ranked[], docs: readonly Ranked[]): Ranked[] {
  const turns = Math.max(Math.ceil(code.length / CODE_PER_DOC), docs.length);
  return Array.from({ length: turns }, (_, n) => [...code.slice(n * CODE_PER_DOC, (n + 1) * CODE_PER_DOC), ...docs.slice(n, n + 1)]).flat();
}

/** The best of each list, then the second best of each, and so on, each piece once and at most `PER_FILE` of one file. */
function takeTurns(lists: { r: Ranked; q: QueryWord[] }[][]): { r: Ranked; q: QueryWord[] }[] {
  const out: { r: Ranked; q: QueryWord[] }[] = [];
  for (let n = 0; n < PIECES && out.length < PIECES; n++)
    for (const list of lists) {
      const x = list[n];
      if (!x || out.length >= PIECES) continue;
      const ofFile = out.filter((o) => o.r.doc.id === x.r.doc.id);
      if (ofFile.length < PER_FILE && !ofFile.some((o) => o.r.chunk === x.r.chunk)) out.push(x);
    }
  return out;
}

/** Two pieces of the index can be one piece of a file that changed since. */
const distinct = (pieces: FoundPiece[]): FoundPiece[] => pieces.filter((p, n) => pieces.findIndex((x) => x.path === p.path && x.first === p.first) === n);
