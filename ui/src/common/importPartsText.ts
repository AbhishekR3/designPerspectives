/**
 * The rules of the Import page's parts (Wave 33b) as pure functions: which stored conversations belong to what the page shows, the
 * words of a part, what a part's relationship ends are called, and what the card may do.
 */

import type { AppState, BmoConversationSummary, BmoConversationTurn, BmoPreview, BmoSplitHint, BmoStatus } from "../../../src/shared/types.js";
import { needsText } from "./permissionText.js";
import { problemWords } from "./bmoTurnsText.js";

/** What the page shows parts of: a level (at C3 one container), or the relationship labels. */
export type PartsOf = { task: "import-level"; level: "c2" | "c3"; container?: string } | { task: "suggest-labels" };

export const isPartsOf = (c: Pick<BmoConversationSummary, "task" | "about">, of: PartsOf): boolean =>
  c.task === of.task && (of.task === "suggest-labels" || (c.about?.level === of.level && c.about?.container === of.container));

/** dp may send a part itself. The command backend makes no import file, so the server refuses a part there: it goes by handoff. */
export const sendsParts = (bmo: Pick<BmoStatus, "canRun" | "backend" | "fake">): boolean => bmo.canRun.ok && (bmo.fake || bmo.backend !== "command");

/**
 * What keeps this person from planning and sending (`send`), from making the draft, or from putting the answers on the cards of the
 * guided import, in words; null: nothing. `into`: the parts are asked for the cards, so no right to make a draft is needed.
 */
export function partsRefusal(
  state: Pick<AppState, "me" | "readOnlyServer" | "permissions">,
  bmo: Pick<BmoStatus, "enabled"> | null,
  what: "send" | "draft" | "cards",
  route: "direct" | "handoff",
  into = false,
): string | null {
  if (state.readOnlyServer) return "This server is read-only: parts cannot be sent and no draft can be made.";
  const has = (p: AppState["permissions"][number]) => state.permissions.includes(p);
  const needed = what === "cards" || (what === "send" && into) ? "import" : "draft.create";
  const missing = (["bmo.run", needed] as const).find((p) => !has(p));
  if (missing) return `Your role cannot do this here.${needsText(state, missing)}`;
  if (what !== "send") return null;
  if (bmo && !bmo.enabled) return "LLM use is off in the BMO settings: no part can be sent.";
  if (route === "handoff" && !has("import")) return `Your role cannot hand an import to your own agent.${needsText(state, "import")}`;
  return null;
}

export const answeredCount = (turns: readonly Pick<BmoConversationTurn, "state">[]): number => turns.filter((t) => t.state === "answered").length;

export function partTitle(t: Pick<BmoConversationTurn, "n" | "split">): string {
  return `Part ${t.split?.index ?? t.n} of ${t.split?.of ?? t.n}`;
}

/** What a part covers, in words; null for a list the server did not give. */
export function coversWords(t: Pick<BmoConversationTurn, "split" | "state">): string | null {
  const covers = t.split?.covers;
  if (!covers) return null;
  if (covers.length) return `Covers ${covers.map((c) => c.name).join(", ")}`;
  return t.state === "answered" ? "Covers nothing that the scan finds now. Its answer counts." : "Covers what belongs to nothing dp found, such as a README.";
}

export function partStateWords(t: Pick<BmoConversationTurn, "state" | "problem">): string {
  if (t.state === "answered") return "answered";
  return t.problem ? `could not be answered: ${problemWords(t.problem)}` : "waiting";
}

/** Why an answered part no longer matches: the earlier parts answered after it (the server only says that one was). */
export function outdatedWords(turns: readonly BmoConversationTurn[], t: BmoConversationTurn): string | null {
  if (!t.outdated) return null;
  const since = turns.filter((x) => x.n < t.n && x.at !== undefined && t.at !== undefined && x.at > t.at).map((x) => x.split?.index ?? x.n);
  const who = since.length === 1 ? `Part ${since[0]} was` : since.length ? `Parts ${since.join(", ")} were` : "An earlier part was";
  return `${who} asked again since. Ask this part again, or keep it.`;
}

/** What an end of a proposed relationship is called: a proposed object, a candidate a part covers, an object of the model, else the ID. */
export function endName(turns: readonly Pick<BmoConversationTurn, "proposal" | "split">[], id: string, modelName: (id: string) => string | undefined = () => undefined): string {
  for (const t of turns) {
    const made = t.proposal?.objects.find((o) => o.id === id);
    if (made) return made.name;
  }
  for (const t of turns) {
    const unit = t.split?.covers?.find((c) => c.id === id);
    if (unit) return unit.name;
  }
  return modelName(id) ?? id;
}

/** "Make the draft", or with how many of the parts when some are missing; "another" once one was made. */
export function draftLabel(answered: number, total: number, made: boolean): string {
  const base = made ? "Make another draft" : "Make the draft";
  return answered < total ? `${base} from ${answered} of ${total} parts` : base;
}

export const splitReason = (hint: BmoSplitHint): string => hint.reason.replace(/\.$/, "").replace(/^./, (c) => c.toUpperCase());

/** What a prompt leaves out for its size although it is about it, where no split is offered beside it; null: nothing. */
export const lostText = (p: Pick<BmoPreview, "lost" | "split">): string | null =>
  p.lost !== undefined ? `Not in this prompt: ${p.lost}, left out for size.` : p.split ? `${splitReason(p.split)}.` : null;

/** The server speaks of turns where this page says parts. */
export const inParts = (detail: string): string => detail.replace(/plan the turns again/gi, "plan the parts again");

/**
 * The server does not write the prompt of a whole import for the person's own agent or program from the sheet, and says so with the
 * name of the task. The Import page writes it. That in words for the sheet, or null for any other refusal.
 */
export const importByAgent = (detail: string): string | null =>
  /^The task "[a-z-]+" makes an import file: /.test(detail) ? "This makes an import file. Your own coding agent or chat app gets the prompt for one from the Import page, not from this window." : null;

/** The server's refusal asks for a new plan. */
export const asksToPlanAgain = (detail: string): boolean => /plan the (turns|parts) again/i.test(detail);
