/**
 * What the box "Describe the system" holds, kept for as long as the app is open on this project: the Import page is left and
 * opened again, and "Talk it through" puts a person's typed answers into the box (Wave 20b) without losing what is there.
 */

export interface DescribeDraft {
  text: string;
  /** Set when lines of a talk were put in: how many picked answers were left out of them, by round. */
  fromTalk: { picked: Record<string, number> } | null;
}

/** Of BMO's limit for a description, in bytes (`MAX_DESCRIPTION_BYTES` of the server). */
export const MAX_DESCRIPTION = 60 * 1024;
/** What that is in words, for people: English has about 6 bytes to a word with its space. */
export const ABOUT_WORDS = 10_000;

const said = (n: number): string => n.toLocaleString("en-US");
const plainWords = (n: number): string => `${said(n)} ${n === 1 ? "word" : "words"}`;

/** How long the text is and how much room there is, in words: the limit counts bytes, which tell nobody anything. */
export function descriptionRoom(text: string): { says: string; tooLong: boolean } {
  const words = text.split(/\s+/).filter(Boolean).length;
  const bytes = new TextEncoder().encode(text).length;
  if (bytes <= MAX_DESCRIPTION) return { says: words ? `${plainWords(words)}. There is room for about ${said(ABOUT_WORDS)}.` : `Room for about ${said(ABOUT_WORDS)} words.`, tooLong: false };
  const over = Math.ceil((words * (bytes - MAX_DESCRIPTION)) / bytes / 10) * 10;
  return { says: words > over ? `${plainWords(words)}: too long. Take out about ${plainWords(over)}.` : "Too long: shorten it.", tooLong: true };
}

export const emptyDescribe = (): DescribeDraft => ({ text: "", fromTalk: null });
