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

/** What can be asked instead when the prompt is too large for the model. */
export function callOffers(call: BmoCallPreview | undefined, part: BmoCallPart | null | undefined, tooLarge: boolean): { pieces: number | null; withoutBodies: boolean } {
  if (!call || !tooLarge) return { pieces: null, withoutBodies: false };
  return { pieces: typeof part === "object" && part ? null : call.pieces, withoutBodies: call.withoutBodies && part !== "no-bodies" };
}
