/** A project's code folder and history in a hub (HUB-04, HUB-05): the words and rules of the settings dialog, the project card and the remove dialog. Pure. */

import type { HubProjectSettings, ProjectHistoryRemoval, SharedCodeAnswer } from "../../../src/shared/types.js";
import { leadsToOf, leadsToQuestion, sharedNames, sharedQuestion, type StartQuestion } from "../startChoice.js";
import { plural } from "./plural.js";

export const OWN_FOLDER_BUTTON = "Use the project's own folder";
export const CONFIRM_BUTTON = "Confirm this folder";
export const CONFIRM_TEXT =
  "dp shows no code from this folder until it is confirmed here. Confirm it only if everyone who can open the project may read it, and everyone who applies drafts there may write to it.";
export const ELSEWHERE_TEXT = "From this browser only a folder inside the hub can be chosen. A folder outside the hub can only be chosen, or confirmed, in a browser on the computer that runs dp.";
export const NOT_CHOSEN = "Not saved. Choose another folder, or leave the field empty for the project's own.";

/** What the field asks for, and whether that is another folder than hub.json names now. */
export function codeChange(s: Pick<HubProjectSettings, "codeRoot">, typed: string): { codeRoot: string | null; changed: boolean } {
  const codeRoot = typed.trim() || null;
  return { codeRoot, changed: codeRoot !== s.codeRoot };
}

/** What another code folder does, said before Save. */
export function changeEffects(plannedCode: number): string[] {
  return [
    "People who can open the project read the code in that folder, and its earlier versions when it is in git.",
    "People who apply drafts there can write files in it.",
    "The undo history of the project is emptied.",
    "A code scan made before stays as it was until the next one.",
    "Dot files that were allowed before must be allowed again.",
    ...(plannedCode === 0
      ? []
      : [`${plural(plannedCode, "open draft")} ${plannedCode === 1 ? "holds planned code edits; its" : "hold planned code edits; their"} paths will mean files in the new folder.`]),
  ];
}

/** The body of `PATCH /api/hub/projects/:id`. `leadsTo` and `shared` confirm what an answer of the server asked. */
export interface CodeFolderBody {
  codeRoot: string | null;
  leadsTo?: string;
  shared?: true;
}

/**
 * Save the code folder, asking what the server asks: whether the folder that a link leads to is meant, then whether to share it with the
 * projects that read it already. Each yes is sent along from then on; a yes to sharing is for one folder, so it ends when the link leads to another one. False: the person said no, and nothing was saved.
 */
export async function saveCodeFolder(
  codeRoot: string | null,
  send: (body: CodeFolderBody) => Promise<HubProjectSettings>,
  ask: (q: StartQuestion) => Promise<boolean>,
): Promise<HubProjectSettings | false> {
  let body: CodeFolderBody = { codeRoot };
  for (;;) {
    try {
      return await send(body);
    } catch (e) {
      const to = leadsToOf(e);
      const names: SharedCodeAnswer["sharedWith"] | null = sharedNames(e);
      // The same question twice is no question: the server did not take the yes, so its reason is shown.
      if (to && to !== body.leadsTo) {
        if (!(await ask(leadsToQuestion(to)))) return false;
        body = { codeRoot, leadsTo: to };
      } else if (names && !body.shared) {
        if (!(await ask(sharedQuestion(names)))) return false;
        body = { ...body, shared: true };
      } else throw e;
    }
  }
}

/** The line on a project card. Who may not change it gets a whole sentence from the server, which needs no heading. */
export const codeProblemText = (why: string, canAdmin: boolean): string => (canAdmin ? `No code: ${why}` : why);

/** How much of a history that goes is nowhere else, as far as the repository knows. */
function pushedPart(commits: number, notPushed: number): string {
  if (!notPushed) return `${commits === 1 ? "which was" : "all of them were"} pushed, as far as this repository knows`;
  if (notPushed >= commits) return commits === 1 ? "which was never pushed" : "none of them was ever pushed";
  return `${notPushed} of them ${notPushed === 1 ? "was" : "were"} never pushed`;
}

/** What the removal with files does to the project's own history. */
export function historyLine(h: ProjectHistoryRemoval): string {
  if (!h.goes) return `Its git history stays. ${h.why ?? ""}`.trim();
  if (h.commits === 0) return "Its git history goes too; it has no commits yet.";
  return `Its history goes too: ${plural(h.commits, "commit")}, ${pushedPart(h.commits, h.notPushed)}.`;
}
