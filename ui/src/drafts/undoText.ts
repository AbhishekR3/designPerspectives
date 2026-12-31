/** What the app says about undoing the apply of a draft (DRF-01): before, in the Apply dialog, and after an undo or a redo. */
import type { AppState, LostApply, UndoneApply } from "../../../src/shared/types.js";
import { afterUndoCommit } from "../common/commitText.js";
import { plural } from "../common/plural.js";
import { needsText } from "../common/permissionText.js";

/** How many of the files that were left as they are the notice names. */
const LEFT_NAMED = 3;

const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What came back beside the draft, as words, and whether that is more than one thing. */
function alsoBack(a: Pick<UndoneApply, "codeRestored" | "threadsRestored">): { words: string; many: boolean } | null {
  const code = a.codeRestored.length;
  const threads = a.threadsRestored;
  const parts = [...(code ? [counted(code, "code file")] : []), ...(threads ? [counted(threads, "comment")] : [])];
  return parts.length ? { words: parts.join(" and "), many: code + threads > 1 } : null;
}

export interface HistoryReport {
  /** A sentence or a file on each line. */
  text: string;
  /** The notice stays until it is dismissed: something is not back, or there is more to say than can be read in a few seconds. */
  stays: boolean;
  /** The draft is back, so it can be opened from the notice. */
  offersDraft: boolean;
}

export function historyReport(way: "undo" | "redo", a: UndoneApply): HistoryReport {
  const lines: string[] = [];
  const also = alsoBack(a);
  if (way === "redo") lines.push(`The draft "${a.title}" is applied again.`);
  else {
    lines.push(`The apply of "${a.title}" is undone.`);
    const too = also ? `${also.words} ${also.many ? "are" : "is"}` : null;
    if (a.draft === "restored") lines.push(also ? `The draft is back, and so ${also.many ? "are" : "is"} ${also.words}.` : "The draft is back.");
    else if (a.draft === "kept") {
      lines.push("The draft stayed, and what was accepted is back in its review.");
      if (too) lines.push(`${too} back too.`);
    } else {
      if (too) lines.push(`${too} back.`);
      if (!a.note) lines.push("The draft is not back.");
    }
  }
  if (way === "undo") lines.push(...itemLines(a));
  if (a.codeLeft.length) {
    lines.push(a.codeLeft.length === 1 ? "1 code file was left as it is:" : `${a.codeLeft.length} code files were left as they are:`);
    for (const f of a.codeLeft.slice(0, LEFT_NAMED)) lines.push(`${f.path}: ${f.reason}`);
    if (a.codeLeft.length > LEFT_NAMED) lines.push(`And ${a.codeLeft.length - LEFT_NAMED} more.`);
  }
  const committed = way === "undo" ? a.commit : undefined;
  if (committed) lines.push(afterUndoCommit(committed));
  if (a.note) lines.push(a.note);
  const offersDraft = way === "undo" && a.draft === "restored";
  return { text: lines.join("\n"), stays: offersDraft || a.codeLeft.length > 0 || a.draft === "missing" || !!a.note || !!committed || (way === "undo" && !!a.itemsLeft), offersDraft };
}

/** What an undo did to the checklist items that the apply had made. */
function itemLines({ itemsRemoved: gone, itemsLeft: left }: Pick<UndoneApply, "itemsRemoved" | "itemsLeft">): string[] {
  return [
    ...(gone ? [gone === 1 ? "The checklist item it made is gone too." : `The ${gone} checklist items it made are gone too.`] : []),
    ...(left ? [left === 1 ? "1 checklist item stays, because somebody changed it." : `${left} checklist items stay, because somebody changed them.`] : []),
  ];
}

/** Why this person cannot take the next step back (or again): it is the apply of a draft. Null: they can, or there is none. */
export const stepRefusal = (state: Pick<AppState, "stepNeedsApply" | "me">, way: "undo" | "redo"): string | null =>
  state.stepNeedsApply?.includes(way) ? `The ${way === "undo" ? "last change on main" : "change to do again"} is the apply of a draft.${needsText(state, "draft.apply")}` : null;

/** Said once when files changed outside dp ended the undo history with an apply in it. */
export const lostApplyText = ({ what, before, copy }: LostApply): string =>
  `Files of the model were changed outside dP, so ${what}${before ? ` and ${plural(before, "apply", "applies")} before it` : ""} cannot be undone here any more.${copy ? `\nA copy of what it took away is in ${copy}. The file apply.json there says how to bring it back by hand.` : ""}`;

/** How long a draft that goes, and the code files, can come back: `APPLIES_KEPT` of core/recovery.ts. */
const LAST = "this is one of the last 5 applies.";
const WHILE = `as long as dP keeps running, no file of the model is changed outside dP, and ${LAST}`;

/**
 * Said before an apply: what becomes of the draft, in a sentence, and behind "What Undo brings back" the rest.
 * `held`: the draft stays, with what is not accepted. `items`: the apply makes checklist items.
 */
export function undoBefore(held: boolean, writesCode: boolean, items = false): { draft: string; back: string } {
  const said = undoWords(held, writesCode);
  return items ? { ...said, back: `${said.back} It also takes away the checklist items this apply makes, unless somebody changed them.` } : said;
}

function undoWords(held: boolean, writesCode: boolean): { draft: string; back: string } {
  if (held)
    return {
      draft: `${writesCode ? "The code edits are written to the code folder. " : ""}The draft is not deleted.`,
      back: `Undo brings back the model, the draft as it was and the comments deleted with it, as long as dP keeps running and no file of the model is changed outside dP.${writesCode ? ` The code files that nobody changed since come back too, while ${LAST}` : ""}`,
    };
  if (writesCode)
    return {
      draft: "The code edits are written to the code folder and the draft is deleted. Undo can bring back the draft, and the code files that nobody changed since.",
      back: `Undo brings back the model, the draft, the code files that nobody changed since and the comments deleted with it, ${WHILE}`,
    };
  return { draft: "The draft is then deleted. Undo can bring it back.", back: `Undo brings back the model, the draft and the comments deleted with it, ${WHILE}` };
}

/** Said after an apply that keeps no copy of what it took away. `kept`: the draft stayed, with what is not accepted. `reason` ends a sentence, without its full stop. */
export const undoModelOnly = (reason: string | undefined, kept = false): string =>
  `Undo will bring back ${kept ? "the model, the draft as it was and the comments, not the code files" : "the model and the comments, not the draft or the code files"}${reason ? `: ${reason}` : ""}.`;
