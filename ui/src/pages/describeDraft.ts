/**
 * What the box "Describe the system" holds, kept for as long as the app is open on this project: the Import page is left and
 * opened again, and "Talk it through" puts a person's typed answers into the box (Wave 20b) without losing what is there.
 */

export interface DescribeDraft {
  text: string;
  /** Set when lines of a talk were put in: how many picked answers were left out of them, by round. */
  fromTalk: { picked: Record<string, number> } | null;
}

export const emptyDescribe = (): DescribeDraft => ({ text: "", fromTalk: null });
