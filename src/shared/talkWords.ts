/**
 * What dp says of "Talk it through" (Wave 20): why there is a round for a part, what is tangled in it, and the sentences that the page,
 * the server and `dp bmo run talk` share. Pure, with no Node and no DOM: numbers in, plain words out.
 */

import { trimSample, withoutLineBreaks } from "./text.js";
import type { BmoTalkKind, BmoTalkQuestion, BmoTalkReply, BmoTalkTangle } from "./types.js";

export const TALK_ONLY_MAIN = "Talk it through is about the main model. Switch to it.";
/** Under each question: the person is never held to BMO's options. */
export const TALK_OWN_ANSWER = "You can always answer in your own words.";
export const TALK_NO_EVIDENCE = "no evidence given";
export const TALK_HELD_BACK = "Not to be answered: the reason that BMO gives for it is not in what dP sent.";

/** The most characters that can be added to a note at once. */
export const NOTE_ADD_MAX = 8_000;

/**
 * What "Save as a note" starts with: the person's answer (a picked option named as picked, what they typed as it is) and,
 * quoted on one line, what BMO asked, so that BMO's words never read as theirs. "" when the reply holds no answer.
 */
export function noteOf(question: Pick<BmoTalkQuestion, "text">, reply: BmoTalkReply): string {
  if ("skip" in reply || "unknown" in reply) return "";
  const oneLine = (text: string): string => withoutLineBreaks(text).trim();
  const choice = oneLine(reply.choice ?? "");
  const typed = trimSample((reply.text ?? "").replace(/\r\n?/g, "\n"));
  const answer = [choice && `Chosen: ${choice}`, typed].filter(Boolean).join("\n");
  return answer && `${answer}\n\n> BMO asked (not checked): ${oneLine(question.text)}`;
}

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** A kind of part in the middle of a sentence. */
export const talkKind = (kind: BmoTalkKind, n = 1): string => (kind === "system" ? (n === 1 ? "software system" : "software systems") : n === 1 ? kind : `${kind}s`);

/** What the plan counted in a part. */
export interface TalkWhy {
  kind: BmoTalkKind;
  children: number;
  /** Lines between it, or something in it, and anything else. */
  lines: number;
  /** Source files; null: not counted. */
  files: number | null;
  /** Its code paths. */
  code: number;
  /** The other parts of the loop it is in; 0 with the tangle "cycle": it has a line to itself. */
  loop: number;
  /** Its lines that say nothing about what flows. */
  unlabelled: number;
  tangles: readonly BmoTalkTangle[];
}

/** From how many lines or source files a component gets a round of its own. */
export const TALK_COMPONENT = { lines: 5, files: 40 } as const;

const TANGLE: Record<BmoTalkTangle, (w: TalkWhy) => string> = {
  cycle: (w) => (w.loop ? `it is in a loop with ${count(w.loop, "other part")}` : "it has a line to itself"),
  "unmapped-code": () => "some of its code belongs to no component",
  "unlabelled-lines": (w) => `${count(w.unlabelled, "line")} of it ${w.unlabelled === 1 ? "says" : "say"} nothing about what flows`,
  "no-key-code": () => "nobody has pinned its key code",
};

/** What is tangled in a part, each as a sentence. */
export const tangleSentences = (w: TalkWhy): string[] => w.tangles.map((t) => sentence(TANGLE[t](w)));

const sentence = (text: string): string => `${text[0]!.toUpperCase()}${text.slice(1)}.`;

/** Why there is a round for a part, in one sentence. */
export function talkWhy(w: TalkWhy, by: "plan" | "person"): string {
  if (by === "person") return "You added it.";
  const said: string[] = [];
  if (w.kind === "component") {
    if (w.tangles.includes("cycle")) said.push(TANGLE.cycle(w));
    if (w.lines >= TALK_COMPONENT.lines) said.push(`it has ${count(w.lines, "line")} to other parts`);
    if ((w.files ?? 0) >= TALK_COMPONENT.files) said.push(`it has ${count(w.files!, "source file")}`);
  } else {
    if (w.children) said.push(`it holds ${count(w.children, w.kind === "system" ? "container" : "component")}`);
    else if (w.files) said.push(`it has ${count(w.files, "source file")}`);
    else if (w.code) said.push(`the model says where its code is`);
    if (w.tangles.length) said.push(TANGLE[w.tangles[0]!](w));
  }
  if (!said.length) said.push(`it is a ${talkKind(w.kind)} of yours`);
  return sentence(said.slice(0, 2).join(", and "));
}
