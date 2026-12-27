/**
 * The words of names and of code (Wave 5a, Wave 14b): how `parseOrder`, `parse_order` and `parse-order` are split, and which words the
 * word index keeps of a text. Pure: no file, network or clock access, and every step is linear in the text, because code is not trusted.
 */

const upper = (c: string | undefined): boolean => c !== undefined && /\p{Lu}/u.test(c);
const digit = (c: string | undefined): boolean => c !== undefined && /\p{N}/u.test(c);
const letterOrDigit = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/**
 * Whether the character at `i`, behind two or more capitals, can be the `s` that makes them a plural: no lower-case letter follows it.
 * Before another word `As` and `Is` are words of their own (`URL|As|String`, `HTML|Is|Valid`).
 */
const pluralAt = (chars: readonly string[], i: number): boolean => {
  const next = chars[i + 1];
  if (chars[i] !== "s" || (letterOrDigit(next) && !upper(next) && !digit(next))) return false;
  return !upper(next) || (chars[i - 1] !== "A" && chars[i - 1] !== "I");
};

/**
 * The words of a name, in lower case. A name is split at every character that is not a letter or a digit, and where the
 * letter case turns: before an upper-case letter that follows a lower-case letter or a digit (`parse|Order`, `v2|Api`), and
 * before the last upper-case letter of a run that a lower-case letter follows (`HTTP|Server`). Digits stay with the word before them
 * (`sha256`). A path is split the same way, at `/` and `.` too.
 */
export const nameWords = (name: string): string[] => split(name, false);

/** The words of a name; with `plurals` the `s` of a plural stays with the capitals before it (`user|IDs`, `URLs|For`). */
function split(name: string, plurals: boolean): string[] {
  const words: string[] = [];
  let word = "";
  const chars = [...name];
  for (const [i, c] of chars.entries()) {
    if (!letterOrDigit(c)) {
      if (word) words.push(word);
      word = "";
      continue;
    }
    const prev = chars[i - 1];
    const next = chars[i + 1];
    const afterLowerOrDigit = letterOrDigit(prev) && !upper(prev);
    const beforeLower = letterOrDigit(next) && !upper(next) && !digit(next);
    if (word && upper(c) && (afterLowerOrDigit || (upper(prev) && beforeLower && !(plurals && pluralAt(chars, i + 1))))) {
      words.push(word);
      word = "";
    }
    word += c;
  }
  if (word) words.push(word);
  return words.map((w) => w.toLowerCase());
}

const capital = (w: string): string => {
  const [first = "", ...rest] = [...w];
  return first.toUpperCase() + rest.join("");
};

/** The same words in the four naming styles: camelCase, snake_case, PascalCase and kebab-case (none for no words). */
export function styleVariants(words: readonly string[]): string[] {
  const [first, ...rest] = words;
  if (first === undefined) return [];
  return [first + rest.map(capital).join(""), words.join("_"), words.map(capital).join(""), words.join("-")];
}

// ------------------------------------------------------------------ the words of code (Wave 14b)

/** Words too common to tell one text from another: those of `tokenize` (wordIndex.ts). */
export const STOPWORDS: readonly string[] = ["a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "in", "is", "it", "of", "on", "or", "that", "the", "to", "was", "with"];
const STOP = new Set(STOPWORDS);

/** An identifier longer than this is not kept: it is generated, or encoded data. */
export const IDENTIFIER_MAX = 80;
/** At most this many identifiers are remembered at a time, unless said otherwise. */
const MEMO_MAX = 200_000;

/** An identifier as code spells it, `_` and `$` included. */
const IDENTIFIER = /[\p{L}\p{N}_$]+/gu;
const PLAIN = /^[a-z]+$/;
// eslint-disable-next-line no-control-regex
const ASCII = /^[\u0000-\u007f]*$/;

const MARKS = /\p{M}+/gu;
/**
 * Text without its accents, the letter case kept, since the case says where a name is split. The marks go before the text is taken apart
 * and after: normalising puts a run of marks in order, in quadratic time when it is long, and all of them are dropped anyway.
 */
export const foldAccents = (text: string): string => (ASCII.test(text) ? text : text.replace(MARKS, "").normalize("NFKD").replace(MARKS, ""));

/** What an identifier gives: its words (none of one letter, no stopword), and the whole of it when it has several. */
export interface IdentifierWords {
  /** The words joined, so `parseOrder`, `parse_order` and `PARSE_ORDER` are the same whole. Null for a name of one word. */
  whole: string | null;
  parts: readonly string[];
  /** What else it can mean, for the index: no rule tells the plural in `localLLMs` from the milliseconds in `cacheTTLMs`. */
  also: readonly string[];
}

/** Two capitals or more and an `s`, where the last capital and the `s` are often a word of their own: as, is, ms, ns, us. */
const TWO_WAYS = /\p{Lu}[AIMNU]s(?![\p{Ll}\p{M}])/u;

const wordsKept = (w: string): boolean => w.length > 1 && !STOP.has(w);

export function identifierWords(identifier: string): IdentifierWords {
  if (PLAIN.test(identifier)) return { whole: null, parts: wordsKept(identifier) ? [identifier] : [], also: [] };
  const all = split(identifier, true);
  const also = TWO_WAYS.test(identifier) ? nameWords(identifier).filter((w) => wordsKept(w) && !all.includes(w)) : [];
  return { whole: all.length > 1 ? all.join("") : null, parts: all.filter(wordsKept), also };
}

/**
 * Splits texts into the words the index keeps: for each identifier its words, and the whole of one that has several, so that a search
 * for `parseOrder` finds it whole and by its parts. One instance remembers what it split: code says the same names again and again, and
 * splitting one costs far more than looking it up.
 */
export class CodeWords {
  readonly #memo = new Map<string, readonly string[]>();

  constructor(private readonly remembers = MEMO_MAX) {}

  /** Calls `add` with each word of the text, in order, repeats included. */
  each(text: string, add: (word: string) => void): void {
    for (const [identifier] of foldAccents(text).matchAll(IDENTIFIER)) {
      if (identifier.length > IDENTIFIER_MAX) continue;
      for (const w of this.#split(identifier)) add(w);
    }
  }

  #split(identifier: string): readonly string[] {
    const known = this.#memo.get(identifier);
    if (known) return known;
    const { whole, parts, also } = identifierWords(identifier);
    const words = [...(whole === null ? [] : [whole]), ...parts, ...also];
    if (this.#memo.size >= this.remembers) this.#memo.clear();
    this.#memo.set(identifier, words);
    return words;
  }
}
