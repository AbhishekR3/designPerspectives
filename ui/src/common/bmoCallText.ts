// What the BMO sheet says when it is about an observed call ("Send this call to BMO", Wave 29). Pure.

import { OBSERVED_CALL_LABEL, type BmoCallPart, type BmoCallPreview } from "../../../src/shared/types.js";

export const OBSERVED_CALL_TEXT =
  `This call is ${OBSERVED_CALL_LABEL}: dp hides a value by the name of its field, such as password or token. ` +
  "A value under an ordinary name, such as a customer's name, is not hidden, so read the full prompt before it goes anywhere.";

/** Said before the button that writes or runs, where the masked call becomes a file; `command`: dp runs the person's program. */
export const folderWarning = (command: boolean): { before: string; after: string } =>
  command
    ? { before: "Sending writes the masked call into the folder ", after: ", which git ignores. dp removes it when the run ends." }
    : { before: "Writing the files puts the masked call into the folder ", after: ", which git ignores. dp removes it when the answer is read." };

export const pieceName = (part: { n: number; of: number }): string => `Piece ${part.n} of ${part.of}`;

export const PIECES_TEXT = "Each piece is shown and sent on its own. Nothing is stored, and no answer puts the pieces together.";
export const NO_BODIES_TEXT = "The bodies of the call are left out of this prompt.";

/** One piece of a call: which, of how many, and of which cutting (`BmoCallPreview.cut`). */
export type CallPiece = Exclude<BmoCallPart, "no-bodies">;
/** The first piece of this cutting, for the button that asks in pieces. */
export interface CallOffers {
  first: CallPiece | null;
  withoutBodies: boolean;
}

/** What can be asked instead when the prompt is too large for the model. */
export function callOffers(call: BmoCallPreview | undefined, part: BmoCallPart | null | undefined, tooLarge: boolean): CallOffers {
  if (!call || !tooLarge) return { first: null, withoutBodies: false };
  const cuttable = call.pieces !== null && !(typeof part === "object" && part);
  return { first: cuttable ? { n: 1, of: call.pieces!, ...(call.cut ? { cut: call.cut } : {}) } : null, withoutBodies: call.withoutBodies && part !== "no-bodies" };
}

/** What a prompt about a call held; undefined: the whole call. An answer is filed under it. */
export type CallAsked = BmoCallPart | undefined;
export const partKey = (part: CallAsked): string => (part === undefined ? "whole" : part === "no-bodies" ? part : [part.n, part.of, ...(part.cut ? [part.cut] : [])].join("/"));

export const answerHeading = (part: CallAsked): string =>
  part === undefined ? "Answer about the whole call" : part === "no-bodies" ? "Answer without the bodies" : `Answer to ${pieceName(part).toLowerCase()}`;

/** Whether closing would lose more than the one answer a person is reading: two or more, or one piece while others can still be asked. */
export const answersAtRisk = (parts: readonly CallAsked[]): boolean => parts.length > 1 || parts.some((p) => typeof p === "object" && p.of > 1);

/** Asked before those answers go; `to`: where a chip leads, else the sheet is closed. */
export const loseAnswers = (to?: string) => ({
  title: to === undefined ? "Close and lose the answers?" : "Leave and lose the answers?",
  message: `BMO's answers about this call are not saved anywhere: they are gone when you ${to === undefined ? "close this" : `go to ${to}`}. Copy them first to keep them.`,
  confirmLabel: to === undefined ? "Close" : "Go",
  cancelLabel: "Stay",
});

/** Said after a 409 about a call, which can also have gone on. */
export const CALL_CHANGED_PREVIEW = "The call went on, or the model, the code or the context window changed since the preview. Look at the preview again before sending.";
export const CALL_CHANGED_FILES = "The call went on, or the model or the code changed since the preview, or the files of another prompt were written meanwhile.";

/** An answer lies in the hand-off folder and nothing was written: a call that went on gives another prompt, and its answer can still be read. */
export const CALL_ANSWER_WAITS = "Nothing was written, and an answer is still there. A call that went on gives another prompt: if the answer is about this call, you can still read it here.";
export const CALL_ANSWER_ELSEWHERE =
  "The answer that waits in BMO's hand-off folder is not one to what this sheet asks now. It can be about another call, about another piece of this call " +
  "(or the call without its bodies), a prompt with other values chosen to be sent, or something else. To keep it, choose that piece here, press “Write the files” " +
  "and then “Keep the answer”, or open what you asked for and read it there. To delete it, press “Write the files” and then “Write anyway”.";

/** The server's refusals that are about the call itself: no setting of BMO would change them (observedCall.ts and routes/bmo.ts; a test compares). */
const CALL_REFUSALS = [
  "A call is sent to BMO from System Testing in the app.",
  "A call is sent to BMO only from a browser on the machine that runs dp serve.",
  "That call is not in the run log any more, so it cannot be sent to BMO.",
  "System Testing works on the main model, so a call is sent to BMO with the main model alone. Leave the draft, the older version or the comparison first.",
  "The relationship of this call is not in the model any more, so BMO cannot be asked about it.",
  "dp could not check this call for secrets, so nothing was sent.",
];
export const isCallRefusal = (detail: string): boolean => CALL_REFUSALS.includes(detail);
