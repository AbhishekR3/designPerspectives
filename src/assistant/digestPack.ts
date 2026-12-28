/**
 * What dp noted of the code (the digests of COD-13), in the prompts that explain an object or answer a question (Wave 22).
 *
 * A request says which parts it is about and which are beside them (`digestLookOf`, runTask.ts). `loadDigests` reads those once, before anything is
 * planned, because looking at files waits; `digestItems` then makes the block of one prompt from them, as often as the request is planned.
 *
 * - **A line can be cited only where this computer read it in the code**: the digest was built here, it is up to date at this moment, and the line
 *   tells of the code. What comes from the stored scan or from the model goes in without an ID, and so does all of any other digest, a summary, and
 *   the map. A committed file can say what it likes, so none is ever a source.
 * - Nothing is read from the texts in `architecture/import/digests/`: a digest is made anew from its record, which is judged first. One that names a
 *   closed path is not there, and neither is one that dp cannot judge. Of what changed since, only "out of date" is said.
 * - A summary is asked for only of a digest that this computer built, and with no code but the files it was made from.
 * - **Whole or not at all**: a part gets its short form, as long as the room of the block allows for each, and what still has no room is left out and
 *   named like anything else.
 * - A person with a "Cannot see" list gets none, and is not told: digests tell of the code of every part.
 */

import { logError } from "../core/logContext.js";
import { buildIndex } from "../core/modelEdits.js";
import type { Workspace } from "../core/workspace.js";
import { span, stemOf, type DigestLine } from "../import/digestFacts.js";
import { closesNow, DigestShelf, digestStates, mapText, partLines, partMarkdown, summariesOf, type DigestListing } from "../import/digests.js";
import * as words from "../shared/digestWords.js";
import type { DigestLevel, DigestState, DigestSummaryText } from "../shared/types.js";
import { namesOf, type Matchable } from "./citations.js";
import { DIGEST_REF, type PackItem } from "./contextPack.js";
import type { BmoEnv } from "./runTask.js";

/** Which digests a prompt wants. IDs of any objects: those without a digest are passed over. */
export interface DigestLook {
  /** What the prompt is about: their digests always go in. */
  own: readonly string[];
  /** Parts beside them, best first: the first `NEAR_MAX` that have a digest. With `whole`: the parts inside. */
  near: readonly string[];
  /** The map of the whole code folder: only for a question that names nothing. */
  map: boolean;
  /** The digest of the one part itself is what the prompt is about: also at length, and with no summary, since one is to be written. */
  whole?: true;
}
/** How many parts beside the ones a prompt is about it gets the digest of. */
export const NEAR_MAX = 12;

type Shown = Extract<DigestState, "current" | "changed" | "not-checked">;
/** One digest as it was when the prompt was made: what a written prompt keeps of it (`readDigests`, handoffBackend.ts). */
export interface DigestMark {
  id: string;
  fingerprint: string;
  state: Shown;
  /** Built on this computer. */
  here: boolean;
  /** The accepted one; what nobody accepted yet goes into no prompt. */
  summary: Pick<DigestSummaryText, "text" | "by" | "at" | "outOfDate"> | null;
}
export interface LoadedDigest extends DigestMark {
  name: string;
  level: DigestLevel;
  lines: readonly DigestLine[];
  names: readonly Matchable[];
  summary: (NonNullable<DigestMark["summary"]> & { names: readonly Matchable[] }) | null;
  /** For a prompt that is about it: all of it as Markdown, and the files it was made from with the folders they are in. */
  whole?: { text: string; names: readonly Matchable[]; code: ReadonlySet<string> };
}
export interface Digests {
  /** By the ID of the part. */
  parts: ReadonlyMap<string, LoadedDigest>;
  /** The map, in its sections. */
  map: readonly { title: string; text: string; names: readonly Matchable[] }[];
  /** What is to be said of the map: that some of the digests it is made from are out of date, or were not built here. */
  mapNote?: string;
  /** With `whole`: why there is no digest to make a summary of, in a sentence. */
  why?: string;
  /** What the project closed when they were judged (`closesNow`): when it is something else by the time a prompt is made, they go into none. */
  closes: string | null;
}

/**
 * What a written prompt keeps of its digests. Of the map and of the summaries the text: any change of the code makes another map, and somebody can
 * accept or discard a summary meanwhile.
 */
export interface KeptDigests {
  parts: readonly DigestMark[];
  map: readonly { title: string; text: string }[];
  mapNote?: string;
  closes: string | null;
}

export interface LoadHow {
  signal?: AbortSignal | undefined;
  /** How many parts beside the ones asked about are read (default `NEAR_MAX`): more for a question that is to be split, whose parts each have their own. */
  nearMax?: number;
  /**
   * Only these, as they were when a prompt was written: what is another one now, or is closed, is left out, and the prompt is then another one too.
   * With `whole` the reply is checked against the prompt as it was written (`planWritten`), so where the digest stands by now is no reason to refuse it.
   */
  kept?: KeptDigests | undefined;
}

/** A file by its path, and by its name alone. */
function fileNames(file: string): Matchable[] {
  const [ref, name] = [`file:${file}`, file.slice(file.lastIndexOf("/") + 1)];
  return [{ text: file, ref, exactCase: true }, ...(name !== file && name.includes(".") ? [{ text: name, ref, exactCase: true }] : [])];
}
const SPAN = /`([^`\n]+)`/g;
/** What a text of dp's names between back-ticks: files, and parts of the model by their name or ID. */
function namesIn(text: string, partsByWord: ReadonlyMap<string, readonly Matchable[]>): Matchable[] {
  const out = new Map<string, Matchable>();
  for (const [, word] of text.matchAll(SPAN)) {
    const file = /[/.]/.test(word!) && !/\s/.test(word!) ? fileNames(word!) : [];
    for (const n of [...file, ...(partsByWord.get(word!) ?? [])]) out.set(`${n.ref}\u0000${n.text}`, n);
  }
  return [...out.values()];
}
interface ModelWords {
  /** The parts that a word between back-ticks names. */
  exact: ReadonlyMap<string, readonly Matchable[]>;
  all: readonly { low: readonly [id: string, name: string]; names: readonly Matchable[] }[];
}
function wordsOfModel(ws: Workspace): ModelWords {
  const exact = new Map<string, Matchable[]>();
  const all: ModelWords["all"][number][] = [];
  for (const [id, el] of buildIndex(ws).elements) {
    const names = namesOf(id, el.name);
    all.push({ low: [id.toLowerCase(), el.name.toLowerCase()], names });
    for (const word of new Set([span(id).slice(1, -1), span(el.name, 80).slice(1, -1)])) {
      const had = exact.get(word);
      if (had) had.push(...names);
      else exact.set(word, [...names]);
    }
  }
  return { exact, all };
}
const PATH_IN_TEXT = /[\w@.-]+(?:\/[\w@.-]+)+\.\w{1,8}/g;
/** The same in a text that an LLM wrote, where a name can stand without back-ticks. */
function namesInProse(text: string, model: ModelWords): Matchable[] {
  const files = [...text.matchAll(PATH_IN_TEXT)].flatMap(([file]) => fileNames(file));
  const low = text.toLowerCase();
  return [...namesIn(text, model.exact), ...files, ...model.all.filter((x) => x.low.some((word) => low.includes(word))).flatMap((x) => x.names)];
}
/** The files that some digests were made from, and the folders they are in. */
function filesAndFolders(files: Iterable<string>): Set<string> {
  // "." is the code folder itself.
  const out = new Set<string>(["."]);
  for (const file of files) for (let at: string = file; at && !out.has(at); at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) out.add(at);
  return out;
}

/**
 * The digests that some prompts want, as they are now, or null: there is none, dp cannot look, or the one who asks may not see them. It does not
 * throw: a prompt without digests is a good one.
 */
export async function loadDigests(env: BmoEnv, look: DigestLook | null, how: LoadHow = {}): Promise<Digests | null> {
  if (!look || env.sight) return null;
  try {
    return await load(env, look, how);
  } catch (e) {
    logError("designPerspectives: the digests could not be read for a BMO prompt:", e);
    return null;
  }
}

async function load({ project }: BmoEnv, look: DigestLook, { signal, nearMax = NEAR_MAX, kept }: LoadHow): Promise<Digests | null> {
  // The request may show a draft, and then nobody has looked at main yet.
  project.reloadIfChanged();
  const shelf = new DigestShelf(project);
  const closes = shelf.rules?.closes ?? null;
  const none = (why: string): Digests | null => (look.whole ? { parts: new Map(), map: [], why, closes } : null);
  if (shelf.problem !== null) return none(shelf.problem);
  if (!shelf.source.hasRoot) return none(words.NO_CODE_HERE);
  // A summary is of the digest as it is now, or of none.
  const as = look.whole ? undefined : kept;
  const marks = as && new Map(as.parts.map((k) => [k.id, k]));
  // A summary is asked for one part: where that stands is said in full, so it is looked at also when there is nothing to show.
  const stored = (id: string): boolean => shelf.parts.all.has(id) && (marks ? marks.has(id) : !!look.whole || shelf.records(id).length > 0);
  const own = [...new Set(look.own)].filter(stored);
  const near = [...new Set(look.near)].filter((id) => !own.includes(id) && stored(id)).slice(0, nearMax);
  const ids = [...own, ...near];
  // Of the map every digest is a part, and looking at one closes it when git ignores what it names by now.
  const wantsMap = look.map && !as && shelf.dir !== null && [...shelf.parts.all.keys()].some((id) => shelf.records(id).length > 0);
  // What is no part can still have parts below it: no summary is made of theirs.
  if (look.whole && !own.length) return none(shelf.digest(look.own[0] ?? "").why);
  // Of what was closed since the prompt was written nothing goes in, and the map names files of every part.
  const keptMap = as && look.map && as.closes === closes ? as.map : [];
  if (!ids.length && !wantsMap && !keptMap.length) return null;
  // No time limit: how far dp came is no part of a prompt, or the run would have another one than its preview. The caller's signal ends it.
  // For the map every part is looked at, and its listing is the one the map is made of.
  const listing: DigestListing = {};
  const { rows, problem } = await digestStates(project, { ...(wantsMap ? { listing } : { ids }), shelf, signal, budgetMs: null });
  // Without a look dp cannot tell what git ignores by now, so nothing is sent.
  if (problem !== undefined) return none(problem);
  const known = wordsOfModel(project.workspace);
  const made = wantsMap ? await mapText(project, shelf, signal, listing) : null;
  const map = made === null ? keptMap : sectionsOfMap(made);
  const parts = new Map<string, LoadedDigest>();
  for (const row of rows) {
    const { id, name, level, state } = row;
    if (!ids.includes(id) || (state !== "current" && state !== "changed" && state !== "not-checked")) continue;
    const { fingerprint } = shelf.digest(id);
    const lines = partLines(project, id, undefined, shelf);
    if (fingerprint === null || !lines) continue;
    const mark = marks?.get(id);
    if (mark && mark.fingerprint !== fingerprint) continue;
    const whole = look.whole ? partMarkdown(project, id, shelf) : null;
    // A summary that a written prompt kept can name what was closed since.
    const accepted = !mark ? summariesOf(shelf, id, false).accepted : mark.summary && !shelf.namesClosed(mark.summary.text) ? mark.summary : null;
    parts.set(id, {
      id,
      fingerprint,
      state: mark?.state ?? state,
      // A digest of a stranger's does not become this computer's by what a file beside the prompt says.
      here: row.here && (mark?.here ?? true),
      name,
      level,
      lines,
      names: [...namesOf(id, name), ...namesIn(lines.map((l) => l.text).join("\n"), known.exact)],
      summary: accepted && { ...accepted, names: namesInProse(accepted.text, known) },
      ...(whole === null ? {} : { whole: { text: whole, names: namesIn(whole, known.exact), code: filesAndFolders(shelf.records(id).flatMap((r) => r.files.map(([file]) => file))) } }),
    });
  }
  const only = look.whole ? rows.find((r) => r.id === look.own[0]) : undefined;
  // From lists that came with a clone a summary would say what a stranger wrote.
  if (only && (!parts.has(only.id) || (!kept && (only.state !== "current" || !only.here))))
    return none(words.notToSummarise(only.name, only.state !== "current" ? only.state : parts.has(only.id) ? "not-here" : "unreadable"));
  if (!parts.size && !map.length) return null;
  const notes = [
    ...(rows.some((r) => r.state === "changed") ? [`partly ${words.PROMPT_STATE.changed}`] : []),
    ...(rows.some((r) => r.files !== null && !r.here) ? [`partly ${words.PROMPT_STATE.notBuiltHere}`] : []),
  ];
  const mapNote = as ? as.mapNote : notes.join(", ");
  return { closes, parts, map: map.map((s) => ({ ...s, names: namesIn(s.text, known.exact) })), ...(map.length && mapNote ? { mapNote } : {}) };
}

/** The map cut at its headings: each section is placed whole, or left out and named. */
function sectionsOfMap(map: string): { title: string; text: string }[] {
  return map
    .split(/^(?=## )/m)
    .filter((s) => s.startsWith("## "))
    .map((s) => ({ title: s.slice(3, s.indexOf("\n") < 0 ? undefined : s.indexOf("\n")).trim(), text: `##${s.slice(2).trimEnd()}` }));
}

// ------------------------------------------------------------------ the block of one prompt

/** Whether a key of `include` names something of the digests: the items below carry these keys. */
export const isDigestKey = (key: string): boolean => /^digest(?:-summary|-map)?:/.test(key);

/** Bytes of one digest: of a part the prompt is about, and of one beside it. The room of the block is shared out between them. */
const OWN_BYTES = { least: 400, most: 3_000 } as const;
const NEAR_BYTES = { least: 400, most: 1_500 } as const;
/** What the parts a prompt is about get of the room, when there is something beside them. */
const OWN_SHARE = 0.6;
const BYTES_PER_TOKEN = 4;
const bytesOf = (s: string): number => Buffer.byteLength(s, "utf-8");
const sizeOf = (items: readonly PackItem[]): number => items.reduce((n, i) => n + bytesOf(i.text), 0);

const LEVEL_WORD: Readonly<Record<DigestLevel, string>> = { c2: "container", c3: "component" };
const titleOf = (d: LoadedDigest): string => `${LEVEL_WORD[d.level]} ${span(d.name, 80)} (${span(d.id)})`;
const stateWord = (d: DigestMark): string =>
  [
    ...(d.here && d.state === "current" ? [words.PROMPT_STATE.current] : []),
    ...(d.state === "current" ? [] : [words.PROMPT_STATE[d.state]]),
    ...(d.here ? [] : [words.PROMPT_STATE.notBuiltHere]),
  ].join(", ");

/** The short form of one digest in at most `most` bytes: the most telling lines, each whole. */
function digestItem(d: LoadedDigest, most: number, rank: number): PackItem {
  const canCite = d.state === "current" && d.here;
  const cites: { ref: string; line: string; says: string }[] = [];
  const shown = [`### The digest of the ${titleOf(d)}, ${stateWord(d)}`];
  const moreLine = (n: number): string => `- (${words.MORE_LINES(n)})`;
  let used = bytesOf(shown[0]!) + bytesOf(moreLine(d.lines.length)) + 1;
  d.lines.forEach((l, n) => {
    // The number is the line's place in the whole short form, so it is the same however much room there is.
    const ref = `${DIGEST_REF}${stemOf(d.id)}:${n + 1}`;
    const says = canCite && l.from === "code" ? (l.code ?? l.text) : null;
    const line = says === null ? `- ${l.text}` : `- ${ref} | ${l.text}`;
    if (shown.length > 1 && used + bytesOf(line) + 1 > most) return;
    used += bytesOf(line) + 1;
    shown.push(line);
    if (says !== null) cites.push({ ref, line, says });
  });
  const more = d.lines.length - (shown.length - 1);
  return { key: `digest:${d.id}`, what: `the digest of ${d.id}`, text: [...shown, ...(more ? [moreLine(more)] : [])].join("\n"), kind: "digest", rank, cites, names: d.names };
}

const SUMMARY_KEY = "digest-summary:";
/** The accepted summary of a digest. Not a source: what a person accepted is still what an LLM wrote, and who accepted it is what a file says. */
function summaryItems(d: LoadedDigest, rank: number): PackItem[] {
  const { summary: s } = d;
  if (!s) return [];
  const old = s.outOfDate || d.state === "changed" ? `, ${words.PROMPT_STATE.changed}` : "";
  const text = `### A summary of the ${titleOf(d)}${old}\n${words.BY_AN_LLM} ${words.acceptedWords(s.by, s.at)}:\n> ${s.text}`;
  return [{ key: `${SUMMARY_KEY}${d.id}`, what: `the summary of the digest of ${d.id}`, text, kind: "digest", rank, names: [...namesOf(d.id, d.name), ...s.names] }];
}

/** The sections of the map that say most in the fewest words: what there is, and what leans on what. */
const MAP_FIRST = ["Systems and containers", "Which part imports which"];
/** The most of the room that such a section may take and still go in before the digests of the boxes. */
const MAP_SHARE = 0.35;

/** Who goes in when the room is short: what the prompt is about, what is most telling of the map, the parts beside it, then the rest. */
const RANK = { own: 0, whole: 1, map: 1, ownSummary: 2, near: 3, nearSummary: 4, restOfMap: 5 } as const;

/** The digests of one prompt as items of its block, with the line above them, or null when it has none. `room`: the tokens the block may take; null: no limit. */
export function digestItems(d: Digests, look: DigestLook, room: number | null, ofDraft: boolean): { items: PackItem[]; head: string; kept: KeptDigests } | null {
  const pick = (ids: readonly string[]): LoadedDigest[] => [...new Set(ids)].flatMap((id) => d.parts.get(id) ?? []);
  const own = pick(look.own);
  const near = pick(look.near.filter((id) => !look.own.includes(id))).slice(0, NEAR_MAX);
  // Each item is measured in whole tokens, with the space between it and the next one.
  const bytes = room === null ? Infinity : Math.max(0, room - 2 * (own.length + near.length + 2)) * BYTES_PER_TOKEN;
  const mapNote = d.mapNote === undefined ? "" : `, ${d.mapNote}`;
  const map = (look.map ? d.map : []).map((s, n): PackItem => {
    const text = `### From the map of the code${mapNote}\n${s.text}`;
    const first = MAP_FIRST.includes(s.title) && bytesOf(text) <= bytes * MAP_SHARE;
    return { key: `digest-map:${n + 1}`, what: `the section "${s.title}" of the map of the code`, text, kind: "digest", rank: first ? RANK.map : RANK.restOfMap, names: s.names };
  });
  const each = (share: number, of: number, { least, most }: { least: number; most: number }): number => Math.min(most, Math.max(least, Math.floor(share / of)));
  const [about] = own;
  const atLength =
    look.whole && about?.whole !== undefined
      ? [
          {
            key: `digest-whole:${about.id}`,
            what: `the digest of ${about.id} at length`,
            text: `### The same at length\n${about.whole.text}`,
            kind: "digest" as const,
            rank: RANK.whole,
            names: about.whole.names,
          },
        ]
      : [];
  const ownBytes = own.length ? each(near.length ? bytes * OWN_SHARE : bytes, own.length, OWN_BYTES) : 0;
  const ownItems = own.map((x) => ({ digest: digestItem(x, ownBytes, RANK.own), summary: look.whole ? [] : summaryItems(x, RANK.ownSummary) }));
  const taken = sizeOf([...ownItems.flatMap((x) => [x.digest, ...x.summary]), ...map.filter((i) => i.rank === RANK.map)]);
  const nearBytes = near.length ? each(bytes - taken, near.length, NEAR_BYTES) : 0;
  const items: PackItem[] = [
    ...map,
    ...ownItems.flatMap((x) => [x.digest, ...x.summary]),
    ...atLength,
    ...near.flatMap((x) => [digestItem(x, nearBytes, RANK.near), ...(look.whole ? [] : summaryItems(x, RANK.nearSummary))]),
  ];
  if (!items.length) return null;
  const summaries = items.some((i) => i.key.startsWith(SUMMARY_KEY));
  const head = [words.DIGESTS_HEAD, ...(summaries ? [words.HEAD_WITH_SUMMARY] : []), ...(ofDraft ? [words.OF_MAIN] : []), ...(items.some((i) => i.cites?.length) ? [words.CITE_A_LINE] : [])].join(" ");
  const parts = [...own, ...near].map(({ id, fingerprint, state, here, summary: s }) => ({
    id,
    fingerprint,
    state,
    here,
    summary: s && { text: s.text, by: s.by, at: s.at, outOfDate: s.outOfDate },
  }));
  const sections = look.map ? d.map.map(({ title, text }) => ({ title, text })) : [];
  return { items, head, kept: { parts, map: sections, ...(sections.length && d.mapNote !== undefined ? { mapNote: d.mapNote } : {}), closes: d.closes } };
}

/** Whether what they were judged by still holds: something may have been closed while dp looked at them, or searched the code. */
export const stillOpen = (env: BmoEnv, d: Digests): boolean => d.closes === closesNow(env.project, env.view.code);
