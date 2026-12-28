/**
 * "Talk it through" (Wave 20), the page's pure rules and words: which round is shown, what is said of a round, of a question and of
 * a saved answer. No React, no request. Words the server shares are in `src/shared/talkWords.ts`.
 */

import { noteOf, TALK_HELD_BACK } from "../../../src/shared/talkWords.js";
import { BMO_TALK_LIMITS } from "../../../src/shared/types.js";
import type { BmoTalk, BmoTalkChange, BmoTalkKind, BmoTalkTangle, BmoTalkQuestion, BmoTalkReply, BmoTalkRound, BmoTalkTurn, BmoTurnProblem } from "../../../src/shared/types.js";
import { problemWords } from "./bmoTurnsText.js";
import { plural } from "./plural.js";

/** A change as the page makes it: the hook adds the `rev` it was made on. */
export type TalkChange = BmoTalkChange extends infer T ? (T extends unknown ? Omit<T, "rev"> : never) : never;

export const TALK_INTRO = "BMO goes through your system with you, one part at a time, and asks what the code cannot say.";
export const TALK_PRIVATE = "Only you see this conversation. It is kept on this computer and is not part of the model.";
export const TALK_ABOUT_MAIN = "You are looking at another version. The talk is always about the main model.";
export const NOT_SHOWN_TURN = "Your role sees other parts of the project than when this was asked, so it is not shown.";
export const GONE_ROUND = "This part is not in the main model any more, or your role does not show it. What was said is kept.";
export const NOT_READ = "dp cannot read what you said here before: the file was changed outside dp, or it was made on another computer. The file is kept, and this talk starts from the beginning.";
export const NO_QUESTIONS_LEFT = "This part has had the most questions there can be.";

export const USE_OFF_REF = "An earlier version from git cannot be changed.";
export const USE_OFF_SERVER = "This server is read-only.";
export const USE_OFF_TESTING = "System Testing is on, and the model cannot be changed meanwhile. Switch it off first.";
export const NOT_IN_MAIN = "This part is not in the main model, and the talk is about the main model. There is a round for it once it is there.";
export const DESCRIBE_LINE = "These are your own words from Talk it through. Read them and change what does not stand alone: what you leave here counts as your description.";

/** A question went while something was typed under it (the talk was read again, and it is not there). */
export const LOST_ANSWER =
  "This question is not in your talk any more, for example because the talk was started again in another window. What you typed was not saved: copy it if you want to keep it.";

/** Under the buttons of a round whose prompt was written to files and has no answer yet. */
export const WRITTEN_BEFORE = "The files for your agent are written. What you said after that is not in them.";

export const pickedNotIn = (n: number): string | null =>
  n === 0
    ? null
    : n === 1
      ? "1 answer you picked from BMO's list is not in here: write it in your own words if it should count."
      : `${n} answers you picked from BMO's list are not in here: write them in your own words if they should count.`;

/**
 * The typed answers of a round, one line each, under the name of what the question is about: what a person puts into the description box.
 * Only what the person typed goes in; `picked` counts the options of BMO's that they picked, also beside something typed.
 */
export function typedAnswers(r: BmoTalkRound): { lines: string[]; picked: number } {
  const lines: string[] = [];
  let picked = 0;
  for (const t of r.turns) {
    if (t.notShown) continue;
    for (const q of t.asked?.questions ?? []) {
      const reply = t.replies?.[q.n];
      if (!reply || "skip" in reply || "unknown" in reply) continue;
      const typed = (reply.text ?? "")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .join(" ");
      if (typed) lines.push(`About ${q.about?.name ?? r.name}: ${typed}`);
      if (reply.choice !== undefined) picked++;
    }
  }
  return { lines, picked };
}

/** The box with those of these lines that are not in it yet, after what is in it already. */
export function addedTo(box: string, lines: readonly string[]): string {
  const there = new Set(box.split("\n").map((l) => l.trim()));
  const added = lines.filter((l) => !there.has(l.trim())).join("\n");
  if (!added) return box;
  return box.trim() ? `${box.trimEnd()}\n\n${added}` : added;
}

/** The picked answers left out, over all the rounds whose lines are in the box. */
export const pickedSum = (byRound: Readonly<Record<string, number>>): number => Object.values(byRound).reduce((sum, n) => sum + n, 0);

/** Asked for, never answered, and its part is gone: it cannot be asked any more, so nothing waits for it. */
const stuck = (r: Pick<BmoTalkRound, "gone" | "state">): boolean => !!r.gone && r.state === "waiting";

/** Every round is finished, or the person said it is enough: the moment to tick the checklist's item. */
export function talkOver(t: Pick<BmoTalk, "rounds" | "enough">): boolean {
  if (t.enough) return true;
  const rounds = t.rounds.filter((r) => !stuck(r));
  return rounds.length > 0 && rounds.every((r) => r.state === "done" || r.state === "skipped");
}

/** The most characters of an item of the checklist (the server refuses more). */
const ITEM_MAX = 500;

export function findOutText(question: string): string {
  const text = `Find out: ${question}`;
  // Not between the two halves of one character.
  return text.length <= ITEM_MAX ? text : `${text.slice(0, ITEM_MAX - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

export const KIND_WORDS: Record<BmoTalkKind, string> = { system: "System", container: "Container", component: "Component" };

/** What is tangled in a part, each in a few words. */
export const TANGLE_WORDS: Record<BmoTalkTangle, string> = {
  cycle: "It is in a loop of connections",
  "unmapped-code": "Some of its code belongs to no component",
  "unlabelled-lines": "Some of its connections do not say what flows",
  "no-key-code": "Its most important code is not marked yet",
};

/** The questions of a turn that still wait for a reply. */
export const openQuestions = (t: BmoTalkTurn): BmoTalkQuestion[] => (t.notShown || !t.asked ? [] : t.asked.questions.filter((q) => !t.replies?.[q.n]));

export const waitingCount = (r: BmoTalkRound): number => r.turns.reduce((n, t) => n + openQuestions(t).length, 0);

/** The turn that was asked for and has no answer yet. */
export const waitingTurn = (r: BmoTalkRound): BmoTalkTurn | undefined => r.turns.find((t) => t.state === "waiting" && !t.notShown);

export const hasAnswer = (r: BmoTalkRound): boolean => r.turns.some((t) => t.state === "answered" && !t.notShown);

export type StateIcon = "comment" | "restart" | "help" | "check" | "forward";

/**
 * The state of a round in words, with a shape of its own, so that no state is told by colour alone; `short`: in the list of rounds.
 * `written`: its prompt is in files for the person's agent. One that was only looked at waits for nothing: it is made anew when BMO is asked.
 */
export function roundState(r: BmoTalkRound, written = false): { words: string; short?: string; icon: StateIcon } {
  // More questions for a part that has an answer: the part stands where its questions stand.
  const also = written && waitingTurn(r) ? " · files written" : "";
  if (r.state === "skipped") return { words: "Skipped", icon: "forward" };
  if (r.state === "done") return { words: `Done${also}`, icon: "check" };
  if (r.state === "waiting" && (written || waitingTurn(r)?.problem)) return { words: "Prepared, no answer yet", icon: "restart" };
  if (r.state === "asked") {
    const n = waitingCount(r);
    return n ? { words: `${plural(n, "question")} to answer${also}`, short: `${n} to answer${also}`, icon: "help" } : { words: `Asked${also}`, icon: "help" };
  }
  return { words: "Not asked yet", icon: "comment" };
}

/** How far to the right a round stands in the list: what is inside of what. */
export const depthOf = (kind: BmoTalkKind): 0 | 1 | 2 => (kind === "system" ? 0 : kind === "container" ? 1 : 2);

/** The round the page shows: the one the address names, else the first with something to do. */
export function shownRound(rounds: readonly BmoTalkRound[], element: string | null): BmoTalkRound | undefined {
  if (element !== null) return rounds.find((r) => r.id === element);
  return rounds.find((r) => r.state === "asked") ?? rounds.find((r) => r.state === "waiting" && !r.gone) ?? rounds.find((r) => r.state === "open") ?? rounds[0];
}

/** The next round after this one that is not finished, from the start again at the end; undefined when there is none. */
export function nextRound(rounds: readonly BmoTalkRound[], id: string): BmoTalkRound | undefined {
  const at = rounds.findIndex((r) => r.id === id);
  return [...rounds.slice(at + 1), ...rounds.slice(0, Math.max(at, 0))].find((r) => r.state !== "done" && r.state !== "skipped" && !stuck(r));
}

export function progressText(t: Pick<BmoTalk, "rounds" | "finished">, id: string | undefined): string {
  if (!t.rounds.length) return "No rounds yet";
  const at = t.rounds.findIndex((r) => r.id === id);
  const where = at < 0 ? plural(t.rounds.length, "round") : `Round ${at + 1} of about ${t.rounds.length}`;
  return `${where} · ${t.finished} finished`;
}

export function countsText(c: BmoTalkRound["counts"]): string {
  return [c.children > 0 ? `${plural(c.children, "part")} inside` : "No parts inside", plural(c.lines, "connection"), c.files === null ? null : plural(c.files, "source file")]
    .filter(Boolean)
    .join(" · ");
}

export const questionHead = (n: number, of: number): string => `Question ${n} of ${of}`;

/** An answered question, in one line. */
export function replyLine(reply: BmoTalkReply): string {
  if ("skip" in reply) return "You skipped this.";
  if ("unknown" in reply) return "You said you do not know.";
  return [reply.choice !== undefined ? `You picked: ${reply.choice}` : null, reply.text !== undefined ? `You wrote: ${reply.text}` : null].filter(Boolean).join(" · ");
}

/** What a person filled in for a question. `pick`: the number of the option; "else": something else; null: nothing picked. */
export interface TalkForm {
  pick: number | "else" | null;
  text: string;
}

export function formOf(q: BmoTalkQuestion, reply: BmoTalkReply | undefined): TalkForm {
  if (!reply || "skip" in reply || "unknown" in reply) return { pick: null, text: "" };
  const at = reply.choice === undefined ? -1 : (q.options ?? []).indexOf(reply.choice);
  return { pick: at >= 0 ? at : q.kind === "choice" && reply.text !== undefined ? "else" : null, text: reply.text ?? "" };
}

/** How much of a typed answer is too long, in words; null: it fits. The text stays whole in the box. */
export function tooLongText(text: string): string | null {
  const over = text.trim().length - BMO_TALK_LIMITS.answerChars;
  if (over <= 0) return null;
  return `This answer is ${over.toLocaleString("en-US")} ${over === 1 ? "character" : "characters"} too long: at most ${BMO_TALK_LIMITS.answerChars.toLocaleString("en-US")} can be saved. Shorten it, or keep the rest somewhere else.`;
}

export const sameForm = (a: TalkForm, b: TalkForm): boolean => a.pick === b.pick && a.text.trim() === b.text.trim();

/** The reply to save, or why there is none yet. */
export function replyOf(q: BmoTalkQuestion, f: TalkForm): { reply: { choice?: string; text?: string } } | { missing: string } {
  const text = f.text.trim();
  const choice = typeof f.pick === "number" ? q.options?.[f.pick] : undefined;
  if (f.pick === "else" && !text) return { missing: "Write your own answer in the box." };
  if (choice === undefined && !text) return { missing: q.kind === "choice" ? "Choose an answer or write one first." : "Write an answer first." };
  const tooLong = tooLongText(text);
  if (tooLong) return { missing: `Not saved. ${tooLong}` };
  return { reply: { ...(choice === undefined ? {} : { choice }), ...(text ? { text } : {}) } };
}

/** BMO's question as `noteOf` quotes it: the line by which a note or a decision made from an answer is known again. */
const quoteOf = (question: string): string => noteOf({ text: question }, { text: "-" }).split("\n").at(-1)!;

/**
 * Whether a note, or the context of a decision, holds what was made from an answer: "all" of it, or only BMO's question ("asked"), when the
 * text was changed before it was saved or the answer after that; null: neither.
 */
export function holdsAnswer(where: string, q: Pick<BmoTalkQuestion, "text">, reply: BmoTalkReply): "all" | "asked" | null {
  const text = where.replace(/\r\n?/g, "\n");
  const whole = noteOf(q, reply);
  if (!whole) return null;
  if (`\n${text}\n`.includes(`\n${whole}\n`)) return "all";
  return text.split("\n").some((l) => l.trim() === quoteOf(q.text)) ? "asked" : null;
}

export function leftOutText(l: { over: number; repeated: number }): string | null {
  const n = l.over + l.repeated;
  if (!n) return null;
  const why = [l.over ? `${l.over} over the number asked for` : null, l.repeated ? `${l.repeated} asked before` : null].filter(Boolean).join(", ");
  return `dp left out ${plural(n, "question")}: ${why}.`;
}

/** The label of a run that asks and says nothing: `labelText`, without a count of statements there are none of. */
export const onlyAsksText = (who: { provider?: string | null; model?: string | null }): string =>
  ["BMO", who.model ? [who.provider, who.model].filter(Boolean).join("/") : "", "only questions this time", "not checked by a person"].filter(Boolean).join(" · ");

export const heldText = (n: number): string => `${plural(n, "question")} held back. ${TALK_HELD_BACK}`;

export const turnProblemText = (p: BmoTurnProblem): string => `The last try could not be answered: ${problemWords(p)}. You can try again.`;

/** What a screen reader is told when an answer of BMO's is there. */
export function arrivedText(t: BmoTalkTurn): string {
  const n = t.asked?.questions.length ?? 0;
  return n ? `BMO answered and asks ${plural(n, "question")}.` : "BMO answered. It asks no questions.";
}
