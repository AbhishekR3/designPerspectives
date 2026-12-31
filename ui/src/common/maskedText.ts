/** The rows of the hidden values in a BMO preview: their words, what a tick changes, and which can never be sent as they are (Wave 5b, SEC-02). Pure. */

import type { BmoMaskedItem, BmoSendAsIs, BmoSentAsIsItem } from "../../../src/shared/types.js";

type Spot = Exclude<BmoSendAsIs, "all">[number];

const sameSpot = (a: Spot, b: Spot): boolean => a.file === b.file && a.line === b.line && (a.key ?? null) === (b.key ?? null);

/** What a row says: the file by the name a person knows it by, the line, the key name and the rule. Never the value. */
export const itemText = (i: BmoMaskedItem): string => `${i.name ?? i.file}:${i.line}${i.key ? ` · ${i.key}` : ""} · ${i.kind}`;

/**
 * The "send as it is" choice once the row `i` is ticked (`on`) or unticked, from the choice the preview was built with; undefined:
 * nothing is chosen. A value goes out wherever it stands, so a row can be ticked that the choice does not name: taking one back
 * takes back every item that lets its value through (`with`).
 */
export function choiceAfter(choice: BmoSendAsIs | undefined, i: BmoSentAsIsItem, on: boolean): BmoSendAsIs | undefined {
  const now = Array.isArray(choice) ? choice : [];
  const back = [i, ...(i.with ?? [])];
  const next = on ? [...now, { file: i.file, line: i.line, ...(i.key !== undefined ? { key: i.key } : {}) }] : now.filter((s) => !back.some((b) => sameSpot(s, b)));
  return next.length ? next : undefined;
}

/** A file whose name, or a folder it is in, starts with a dot: its values stay hidden whatever is chosen. */
export const alwaysHidden = (file: string): boolean => file.split(/[\\/]/).some((part) => part.startsWith(".") && part !== "." && part !== "..");

export const ALWAYS_HIDDEN_TEXT = "always hidden: a file whose name or folder starts with a dot";

/** Beside the hidden values of a prompt whose answer dp stores: why there is no "Send all as they are". */
export const STORED_ONE_BY_ONE = "You can leave them hidden. dP stores the answer in your conversation, so what goes as it is has to be ticked one by one.";
