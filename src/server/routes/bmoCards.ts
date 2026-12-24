/**
 * `"into": "cards"` (COD-17, Wave 15b): BMO's answer to an import task goes onto the cards of the guided import, as suggestions that
 * everyone who can open the project sees, and no draft is made. Three ways lead there: a direct run (bmo.ts), the answer to the Import
 * page's own prompt (import.ts), and the parts of a stored import (`POST /api/bmo/conversations/:id/cards`). What they share is here;
 * what is kept of an answer is decided in one place, `keepForCards`.
 *
 * It is a field of the routes only: never a selector, never stored with a turn, never in the hash. What the person sees and
 * sends is the same prompt; only what becomes of the answer, and the right it needs (`import`, not `draft.create`), is another.
 */

import type { Context } from "hono";
import { fileGate } from "../../assistant/fileGate.js";
import { keepForCards, type KeepRun } from "../../assistant/interviewKeep.js";
import type { SentValues } from "../../assistant/redact.js";
import { withoutOwnFolders } from "../../core/codeView.js";
import type { Obj } from "../../core/util.js";
import { loadInterview } from "../../import/importStatus.js";
import { TEXTS } from "../../import/interviewTexts.js";
import type { BmoCardsMade, FieldError, ImportFile } from "../../shared/types.js";
import { HttpError, type Ctx } from "../routeContext.js";

/** The tasks whose answer has a place on the cards. */
type CardsTask = KeepRun["task"];
const isCardsTask = (task: unknown): task is CardsTask => task === "import-level" || task === "suggest-labels";

/** Whether a request body asks for the cards. */
export function intoCards(b: Obj): boolean {
  if (b.into === undefined) return false;
  if (b.into !== "cards") throw new HttpError(422, '"into" must be "cards" (or left out: the answer then goes where it goes for this task).');
  return true;
}

/** 422 for a task whose answer no card has a place for. */
export function needCardsTask(task: unknown): asserts task is CardsTask {
  if (!isCardsTask(task)) throw new HttpError(422, "Only the answer to a level import or to label suggestions can be added to the questions of the guided import.");
}

/** 422 when an answer could not go onto the cards now. Asked before anything is sent, so that nobody pays for an answer that dp then refuses. */
export function needCards(ctx: Ctx): void {
  const { project, drafts, disk } = ctx;
  const files = fileGate({ project, view: { code: withoutOwnFolders(project, disk) } });
  const { problem, plan } = loadInterview(project, drafts, { bmo: false });
  const why = problem ?? ("problem" in files ? `BMO cannot read the code now: ${files.problem}` : plan ? null : TEXTS.noScan);
  if (why) throw new HttpError(422, why);
}

/** Put a checked answer onto the cards. `sent`: what the run let through as it is; absent: dp sent nothing, or the answer was checked for it before. */
export function putOnCards(ctx: Ctx, c: Context, run: Omit<KeepRun, "by">, file: ImportFile, warnings: FieldError[], sent: SentValues = { values: [], complete: true }): BmoCardsMade {
  const { project, drafts, disk } = ctx;
  return keepForCards({ project, drafts, disk }, { ...run, by: ctx.who(c).user?.name ?? ctx.gitName() }, file, warnings, sent);
}
