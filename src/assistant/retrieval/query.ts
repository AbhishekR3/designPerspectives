/**
 * What a question is searched by (Wave 14b): its words, each with the forms it is looked up in. Pure and fixed: the same question gives the
 * same words, and there is no dictionary and no LLM.
 */

import { foldAccents, IDENTIFIER_MAX, identifierWords } from "../../core/nameWords.js";

/** One word of a question. A piece has it when it has any of `forms`. */
export interface QueryWord {
  /** As the question says it: what a person is told was found. */
  said: string;
  forms: readonly string[];
  /** `whole`: an identifier of several words, typed as one name (`parseOrder`); `pair`: two words side by side, looked up as such a name; `weak`: it says little about code. */
  kind: "word" | "whole" | "pair" | "weak";
}

/** Words of a question that say nothing of what it is about, whatever else it says. */
const ASKING: ReadonlySet<string> = new Set(
  (
    "what where when who whom whose which why how do does did done doing can could should would will shall may might must " +
    "i me my mine we us our you your they them their he she his her its this these those there here some any all each every both either neither " +
    "not no yes if then than so but about into onto over under out off up down again more most much many few less least very just only also too " +
    "am been being were have had having please somebody someone nobody anybody anyone everybody everyone something anything nothing everything somewhere else yet ones really actually maybe perhaps anyway " +
    "don doesn didn isn aren won ll ve re " +
    "after before while during through between because per via"
  ).split(" "),
);
/** Words that say nothing beside others, but are names in code too: they are what is meant when a search has no others (`show`, `make new`). */
const ASKING_BESIDE: ReadonlySet<string> = new Set(
  (
    "get gets got give gives given show shows tell tells explain find finds want wants need needs use uses used using " +
    "happen happens happened work works worked working make makes made thing things way ways kind kinds like same other another new one two"
  ).split(" "),
);
/** Words of dp itself and of any code: they count for the order, but two of them alone find nothing worth sending. */
const WEAK: ReadonlySet<string> = new Set(
  "diagram diagrams box boxes line lines model models element elements object objects relationship relationships person people system systems container containers component components landscape context code file files folder folders function functions class classes method methods name names type types value values data project projects part parts".split(
    " ",
  ),
);
/** At most this many words of a question are searched for: a question can be a pasted text. */
export const QUERY_WORDS_MAX = 40;

/** A word and the same word in other endings of English: plural and singular, and what `-ed` and `-ing` are put on. A form that no text has costs nothing. */
export function formsOf(word: string): string[] {
  const out = new Set([word]);
  if (!/^[a-z]{3,}$/.test(word)) return [...out];
  const stems = new Set([word]);
  const cut = (n: number): string => word.slice(0, -n);
  if (word.endsWith("ies") && word.length > 4) stems.add(`${cut(3)}y`);
  else if (/(?:s|x|ch|sh)es$/.test(word)) stems.add(cut(2)).add(cut(1));
  else if (/[^s]s$/.test(word) && word.length > 3) stems.add(cut(1));
  for (const end of ["ed", "ing"]) {
    if (!word.endsWith(end) || word.length < end.length + 3) continue;
    const stem = cut(end.length);
    stems.add(stem).add(`${stem}e`);
    if (/([^aeiouls])\1$/.test(stem)) stems.add(stem.slice(0, -1));
    if (end === "ed" && stem.endsWith("i")) stems.add(`${stem.slice(0, -1)}y`);
  }
  for (const s of stems) {
    const bare = s.endsWith("e") ? s.slice(0, -1) : s;
    out.add(s);
    if (/[^aeiou]y$/.test(s)) for (const e of ["ies", "ied"]) out.add(s.slice(0, -1) + e);
    else {
      out.add(/(?:s|x|ch|sh)$/.test(s) ? `${s}es` : `${s}s`);
      out.add(`${bare}ed`);
    }
    out.add(`${bare}ing`);
  }
  return [...out];
}

/** The forms of a word as it was typed: `IDs` and `APIs` are looked up as their singular too, which no rule tells from the lower-case letters. */
const formsAsTyped = (typed: string, word: string): string[] => (/^\p{Lu}{2,}s$/u.test(typed) ? [...new Set([word, word.slice(0, -1), ...formsOf(word.slice(0, -1))])] : formsOf(word));

/** A word of a question: `wordsOf` leaves out one that is longer than `IDENTIFIER_MAX`. */
const QUESTION_WORD = /[\p{L}\p{N}_$]+/gu;

/** Whether a question has a word that is too long to be searched for. */
export const hasTooLongWord = (question: string): boolean => (foldAccents(question).match(QUESTION_WORD) ?? []).some((w) => w.length > IDENTIFIER_MAX);

export function queryWords(question: string): QueryWord[] {
  const words = wordsOf(question, (w) => !ASKING.has(w) && !ASKING_BESIDE.has(w));
  // Good enough to look for, not to send code for that nobody asked for.
  return words.length ? words : wordsOf(question, (w) => !ASKING.has(w)).map((w) => (w.kind === "word" ? { ...w, kind: "weak" } : w));
}

function wordsOf(question: string, says: (word: string) => boolean): QueryWord[] {
  const out = new Map<string, QueryWord>();
  const add = (w: QueryWord): void => {
    const had = out.get(w.forms[0]!);
    if (!had && out.size >= QUERY_WORDS_MAX) return;
    if (!had || (had.kind !== "whole" && w.kind === "whole")) out.set(w.forms[0]!, w);
  };
  // A pair is two words with only a space or a hyphen between them, both worth something.
  let before: { word: string; end: number } | null = null;
  const text = foldAccents(question);
  for (const m of text.matchAll(QUESTION_WORD)) {
    if (out.size >= QUERY_WORDS_MAX) break;
    const typed = m[0];
    if (typed.length > IDENTIFIER_MAX) continue;
    const { whole, parts } = identifierWords(typed);
    if (whole !== null) add({ said: typed, forms: [whole], kind: "whole" });
    const single = whole === null ? parts[0] : undefined;
    for (const p of parts) if (whole !== null || says(p)) add({ said: p, forms: single === undefined ? formsOf(p) : formsAsTyped(typed, p), kind: WEAK.has(p) ? "weak" : "word" });
    if (single !== undefined && says(single)) {
      if (before && /^[ -]$/.test(text.slice(before.end, m.index)) && before.word.length + single.length <= IDENTIFIER_MAX) {
        const first = before.word;
        add({ said: `${first} ${single}`, forms: formsOf(single).map((f) => first + f), kind: "pair" });
      }
      before = { word: single, end: m.index + typed.length };
    } else before = null;
  }
  return [...out.values()];
}
