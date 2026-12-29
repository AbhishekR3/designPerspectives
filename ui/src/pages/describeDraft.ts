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
/** What that is in words before there is a text to go by: English has about 6 bytes to a word with its space. */
export const ABOUT_WORDS = 10_000;
/** From this many words on, the text itself says how long its words are. */
const ENOUGH = 20;
/** More bytes to a word than this is a text without spaces, as in Chinese or Japanese: its characters are counted. */
const NO_WORDS = 40;

const said = (n: number): string => n.toLocaleString("en-US");
const counted = (n: number, what: string): string => `${said(n)} ${n === 1 ? what : `${what}s`}`;
/** Down to two figures: "about 7,600". */
const about = (n: number): number => {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
  return Math.floor(n / step) * step;
};

/** How long the text is and how much room there is, in words: the limit counts bytes, which tell nobody anything. */
export function descriptionRoom(text: string): { says: string; tooLong: boolean } {
  const words = text.split(/\s+/).filter(Boolean).length;
  const bytes = new TextEncoder().encode(text).length;
  if (!words) return bytes > MAX_DESCRIPTION ? { says: "Too long: shorten it.", tooLong: true } : { says: `Room for about ${said(ABOUT_WORDS)} words.`, tooLong: false };
  const [n, what] = bytes > words * NO_WORDS ? [[...text].length, "character"] : [words, "word"];
  if (bytes > MAX_DESCRIPTION) return { says: `${counted(n, what)}: too long. Take out about ${counted(Math.ceil((n * (bytes - MAX_DESCRIPTION)) / bytes / 10) * 10, what)}.`, tooLong: true };
  const room = what === "word" && n < ENOUGH ? ABOUT_WORDS : about((n * MAX_DESCRIPTION) / bytes);
  // Rounded down, the room can be less than what is there and fits.
  return { says: `${counted(n, what)}. ${room > n ? `There is room for about ${said(room)}.` : "That is about all there is room for."}`, tooLong: false };
}

export const emptyDescribe = (): DescribeDraft => ({ text: "", fromTalk: null });
