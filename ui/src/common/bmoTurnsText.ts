/**
 * The rules of the chat's turns and conversations (Wave 33) as pure functions, so they can be tested without a browser: how a
 * stored conversation is read into what is shown, which turn comes next, whether a part can be asked again, the words for a
 * turn that could not be answered, and which left-out items a question of BMO's names.
 */

import type { BmoConversation, BmoConversationTurn, BmoLeftOut, BmoTurnProblem } from "../../../src/shared/types.js";

/** What is said once a conversation is deleted and dp could not remove the files written for the person's agent (`left`: their folder). */
export const filesLeft = (left: string): string =>
  `The files that dp wrote for your agent are still in ${left}: dp could not delete them. They hold what was asked and what you said, so delete them yourself.`;

/** A question of its own, or the turns of one split question. */
export type ChatBlock = { kind: "ask"; turn: BmoConversationTurn } | { kind: "split"; group: number; parts: BmoConversationTurn[]; combine: BmoConversationTurn | null; turns: BmoConversationTurn[] };

export type SplitBlockData = Extract<ChatBlock, { kind: "split" }>;

export function blocksOf(conv: Pick<BmoConversation, "turns">): ChatBlock[] {
  const out: ChatBlock[] = [];
  for (const t of conv.turns) {
    if (!t.split) {
      out.push({ kind: "ask", turn: t });
      continue;
    }
    const prev = out.at(-1);
    const block: SplitBlockData = prev?.kind === "split" && prev.group === t.split.group ? prev : { kind: "split", group: t.split.group, parts: [], combine: null, turns: [] };
    if (block !== prev) out.push(block);
    block.turns.push(t);
    if (t.kind === "combine") block.combine = t;
    else block.parts.push(t);
  }
  return out;
}

/** The turn a split waits for: its first unanswered part, else the turn that combines the answers, else none. */
export const nextOfSplit = (b: SplitBlockData): BmoConversationTurn | null => b.parts.find((t) => t.state === "waiting") ?? (b.combine?.state === "waiting" ? b.combine : null);

/** An answered turn of a split can be asked again: a part until the answers are put together, the combined answer until another turn follows. */
export const canAskAgain = (conv: Pick<BmoConversation, "turns">, b: SplitBlockData, t: BmoConversationTurn): boolean =>
  t.state === "answered" && (t.kind === "combine" ? conv.turns.at(-1)?.n === t.n : t.kind === "part" && b.combine?.state === "waiting");

/** What waits of the last split can be planned again. */
export const canPlanRest = (conv: Pick<BmoConversation, "turns">, b: SplitBlockData): boolean => conv.turns.at(-1)?.n === b.turns.at(-1)?.n && b.parts.some((t) => t.state === "waiting");

/** Planning again is what to do next: a part did not fit the model, or the last preview of a turn failed or was too large. */
export const planRestPressing = (b: SplitBlockData, previewFailed: boolean): boolean => previewFailed || b.parts.some((t) => t.problem?.kind === "too-large");

/** What a turn is called. A split of one part has no number and nothing to combine. */
export function turnTitle(t: Pick<BmoConversationTurn, "kind" | "split">): string {
  if (t.kind === "combine") return "Combine the answers";
  if (t.kind === "part" && t.split && t.split.of > 1) return `Part ${t.split.index} of ${t.split.of}`;
  return "The question";
}

export function planTitle(b: SplitBlockData): string {
  const n = b.parts.length;
  if (!b.combine) return `This needs ${n} turn${n === 1 ? "" : "s"}`;
  return `This needs ${n} turns, and one turn that combines the answers`;
}

const PROBLEMS: Record<string, string> = {
  "too-large": "too long for the model",
  backend: "the model could not be reached or gave an error",
  invalid: "the answer could not be used",
  "invalid-output": "the answer could not be used",
  refused: "it was refused",
  off: "LLM use was off",
};

export const problemWords = (p: BmoTurnProblem): string => PROBLEMS[p.kind] ?? "something went wrong";

export function stateWords(b: SplitBlockData, t: BmoConversationTurn): string {
  if (t.state === "answered") return "answered";
  if (t.problem) return `could not be answered: ${problemWords(t.problem)}`;
  if (t.kind === "combine" && b.parts.some((p) => p.state === "waiting")) return "waiting until every part has its answer";
  return "waiting";
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The words an unknown may use for a left-out item: what is listed, a file's path and name, a quoted name, the object's name. */
function namesOfItem(item: BmoLeftOut, objectName: (id: string) => string | undefined): string[] {
  const key = item.include ?? "";
  const tail = key.slice(key.indexOf(":") + 1);
  const bare = item.what.replace(/, lines \d+-\d+$/, "").replace(/^the doc /, "");
  const names = [item.what, bare, tail, ...[...item.what.matchAll(/["“]([^"”]+)["”]/g)].map((m) => m[1]!)];
  for (const n of [bare, tail]) if (n.includes("/")) names.push(n.slice(n.lastIndexOf("/") + 1));
  const object = key.startsWith("object:") ? objectName(tail) : undefined;
  if (object) names.push(object);
  return names.filter((n) => n.trim().length >= 3);
}

/** The left-out items that can be asked for and that a question of BMO's names, letter case ignored, as whole words. */
export function namedLeftOut(unknown: string, leftOut: readonly BmoLeftOut[], objectName: (id: string) => string | undefined = () => undefined): BmoLeftOut[] {
  const named = leftOut.filter((l) => l.include !== undefined && namesOfItem(l, objectName).some((n) => new RegExp(`(?<![\\p{L}\\p{N}_])${escape(n)}(?![\\p{L}\\p{N}_])`, "iu").test(unknown)));
  // Several items can be asked for by one key: one button for it.
  return named.filter((l, i) => named.findIndex((o) => o.include === l.include) === i);
}

/** A held Enter repeats: what was not read is never sent by it. */
export const noRepeat = (e: { repeat: boolean; key: string; preventDefault(): void }) => {
  if (e.repeat && e.key === "Enter") e.preventDefault();
};

export const tooManyRefs = (n: number, max: number): string | null => (n > max ? `A question can name at most ${max} objects; this one names ${n}. Remove some.` : null);
