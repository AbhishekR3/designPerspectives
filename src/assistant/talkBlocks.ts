/**
 * What a round of a talk is told besides the material about its part (Wave 20): what the person said so far (`told`), BMO's own earlier
 * words (`bmo-earlier`), and what dp asks for this time (`round`). Pure functions of the stored selector (`TalkSelector`), which is fixed when
 * the round is opened.
 *
 * - The two never mix. Only what the person typed, and "I don't know", is theirs, and it stands with the question it answers, which is marked
 *   as BMO's. An option they picked is BMO's sentence, so it stands among BMO's words, as does a statement they kept. None of it can be cited.
 * - What BMO wrote can name a path that was closed since, or give such a file as its reason. Such a text is dropped, and an answer that only chose or only makes sense with it goes
 *   too; what the person typed stays, without the question. How many are left out is told, never what they name.
 * - Newest first when there is not room for all: the oldest are left out whole, and counted.
 * - Every text is masked on its own and stands as a JSON string on one line, so none can pass for a line of dp's or for the next entry.
 */

import { quoted } from "../import/interviewPrompt.js";
import { talkKind } from "../shared/talkWords.js";
import { BMO_TALK_LIMITS, type BmoTalkKind } from "../shared/types.js";
import { plainItem, type LeftOut, type PackItem } from "./contextPack.js";
import type { ClosedNow } from "./openNow.js";
import type { TalkSelector } from "./runTask.js";
import { sameWords } from "./talkAnswer.js";

/** Of `BMO_TALK_LIMITS.toldChars`, what is kept for BMO's own earlier words when the person said a lot. */
const EARLIER_CHARS = 10_000;

export const WROTE_HEAD = "What people wrote in the guided import, and files they named there. It is about more than this part, and it may be old.";
export const TOLD_HEAD = "What this person said in earlier rounds, the oldest first. The question before each answer is BMO's own, and it is no fact.";
export const EARLIER_HEAD = "BMO's own words from earlier rounds. Nobody checked them, and they cannot be cited.";

export interface SaidBlocks {
  told: PackItem[];
  earlier: PackItem[];
  leftOut: LeftOut[];
}

/** `closed`: what is closed now, with the hash of it (`closesNow`); "all": dp cannot tell, so nothing that BMO wrote is sent. */
export function saidBlocks(talk: Pick<TalkSelector, "told" | "kept" | "asked" | "cited">, closed: (ClosedNow & { closes: string | null }) | "all"): SaidBlocks {
  const from = new Map(talk.cited?.map((c) => [c.text, c]));
  const gone = (text: string): boolean => {
    if (closed === "all" || closed.text(text)) return true;
    const cited = from.get(text);
    return !!cited && (cited.files.some(closed.file) || (cited.closes !== undefined && cited.closes !== closed.closes));
  };
  let dropped = 0;
  const told: PackItem[] = [];
  const picks: string[] = [];
  const answered = new Set<string>();
  const about = (round: string): string => (gone(round) ? "a part of the system" : quoted(round));

  for (const x of talk.told) {
    answered.add(sameWords(x.question));
    const lost = gone(x.question);
    if (lost) dropped++;
    if (x.typed !== undefined || (x.unknown && !lost)) {
      const noPick = x.picked === undefined || lost;
      if (!noPick && gone(x.picked!)) dropped++;
      const pick = noPick || gone(x.picked!) ? [] : [`BMO offered, and the person chose: ${quoted(x.picked!)}`];
      told.push(
        entry("told", told.length + 1, { one: "earlier answer", of: "of this person" }, [
          `### About ${about(x.round)}`,
          lost ? "(a question of BMO's that is not shown here)" : `BMO asked: ${quoted(x.question)}`,
          ...pick,
          x.typed !== undefined ? `The person said: ${quoted(x.typed)}` : "The person said that they do not know.",
        ]),
      );
    } else if (x.picked !== undefined && !lost) {
      if (gone(x.picked)) dropped++;
      else picks.push(`- About ${about(x.round)}, BMO asked: ${quoted(x.question)} The person chose: ${quoted(x.picked)}`);
    }
  }

  const open: string[] = [];
  for (const q of talk.asked) {
    if (answered.has(sameWords(q))) continue;
    if (gone(q)) dropped++;
    else open.push(`- BMO asked, and got no answer: ${quoted(q)}`);
  }
  const kept: string[] = [];
  for (const k of talk.kept) {
    if (gone(k.text)) dropped++;
    else kept.push(`- About ${about(k.round)}, BMO said, and the person kept it: ${quoted(k.text)}`);
  }
  // What fits is counted from the end: the answers that were chosen say most, the questions without an answer least.
  const earlier = [...open, ...kept, ...picks].map((line, i) => entry("said", i + 1, { one: "earlier text", of: "of BMO's" }, [line]));

  const [mine, toldOver] = newest(told, BMO_TALK_LIMITS.toldChars - EARLIER_CHARS);
  const used = mine.reduce((n, it) => n + it.text.length, 0);
  const [bmos, earlierOver] = newest(earlier, BMO_TALK_LIMITS.toldChars - used);
  const over = (n: number, one: string, many: string, block: "told" | "bmo-earlier"): LeftOut[] =>
    n ? [{ what: `${n} of ${n === 1 ? one : many}, the oldest`, reason: "budget: a round is told the newest part of what was said before", block }] : [];
  return {
    told: mine,
    earlier: bmos,
    leftOut: [
      ...over(toldOver, "the answers of this person", "the answers of this person", "told"),
      ...over(earlierOver, "BMO's earlier texts", "BMO's earlier texts", "bmo-earlier"),
      ...(dropped
        ? [
            {
              what: `${dropped} of BMO's earlier texts`,
              reason: closed === "all" ? "not opened: dp cannot tell which files are closed, so it cannot tell what they name" : "not opened: they are, or may be, about code that is closed now",
              block: "bmo-earlier" as const,
            },
          ]
        : []),
    ],
  };
}

const entry = (key: "told" | "said", n: number, group: { one: string; of: string }, lines: readonly string[]): PackItem => ({
  ...plainItem(`${key}:${n}`, `an ${group.one} ${group.of}`, `${lines.join("\n")}\n`),
  group,
});

/** The last items that have at most `chars` characters together, in one unbroken row, and how many are left out before them. */
function newest(items: PackItem[], chars: number): [kept: PackItem[], over: number] {
  let from = items.length;
  for (let used = 0; from > 0; from--) {
    used += items[from - 1]!.text.length;
    if (used > chars) break;
  }
  return [items.slice(from), from];
}

/** The last block, in dp's own words: which part, how many questions, and whether more were asked for. What to do with it is in the system text. */
export function roundItem(of: { kind: BmoTalkKind; name: string; id: string }, talk: Pick<TalkSelector, "cap" | "more">): PackItem {
  const n = talk.cap;
  // An ID as dp makes them stands as it is; any other could hold a line break, and read as a line of dp's.
  const id = /^[\w.-]+$/.test(of.id) ? of.id : quoted(of.id);
  const lines = [`This round is about the ${talkKind(of.kind)} ${quoted(of.name)} (${id}).`, `Ask at most ${n} ${n === 1 ? "question" : "questions"}.`];
  if (talk.more) lines.push("The person asked for more questions about this part: it had a round before.");
  return plainItem("round", "the round block", `${lines.join("\n")}\n`);
}
