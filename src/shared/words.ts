/** The words of a text as dp's search takes them, the same for the word index (`core/wordIndex.ts`) and for the page, which shows the line of a note that was found. Pure, and linear in the text. */

/** Words too common to tell one text from another. */
export const STOPWORDS: readonly string[] = ["a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "in", "is", "it", "of", "on", "or", "that", "the", "to", "was", "with"];
const STOP = new Set(STOPWORDS);

// eslint-disable-next-line no-control-regex
const ASCII = /^[\u0000-\u007f]*$/;
const MARKS = /\p{M}+/gu;
/**
 * Text without its accents, the letter case kept, since the case says where a name is split. The marks go before the text is taken apart
 * and after: normalising puts a run of marks in order, in quadratic time when it is long, and all of them are dropped anyway.
 */
export const foldAccents = (text: string): string => (ASCII.test(text) ? text : text.replace(MARKS, "").normalize("NFKD").replace(MARKS, ""));

const isJoin = (ch: string | undefined): boolean => ch === "-" || ch === "_";
/** A word without the `-` and `_` at its ends, in linear time: a pattern that ends in `[-_]+$` starts again at each character of a long run. */
function trimJoins(word: string): string {
  let from = 0;
  let to = word.length;
  while (from < to && isJoin(word[from])) from++;
  while (to > from && isJoin(word[to - 1])) to--;
  return word.slice(from, to);
}

/** The words of a text: see the head of `core/wordIndex.ts`. */
export function tokenize(text: string): string[] {
  const folded = foldAccents(text).toLowerCase();
  const out: string[] = [];
  // Most texts are ASCII, and most words hold no "-" and no "_": neither needs the slower way, which finds the same words.
  for (const raw of folded.split(ASCII.test(folded) ? /[^a-z0-9_-]+/ : /[^\p{L}\p{N}_-]+/u)) {
    const word = trimJoins(raw);
    if (!word) continue;
    if (!word.includes("-") && !word.includes("_")) {
      if (!STOP.has(word)) out.push(word);
      continue;
    }
    const parts = word.split(/[-_]+/).filter(Boolean);
    if (parts.length > 1 && !STOP.has(word)) out.push(word);
    for (const p of parts) if (!STOP.has(p)) out.push(p);
  }
  return out;
}
