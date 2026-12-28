/**
 * What is kept of a turn's selectors in a stored conversation (Wave 33). A module of its own that imports nothing of that cycle at run time:
 * `runTask.ts` (the parser) and `conversations.ts` (the file's shape) both read these lists while they load, and the two are in
 * one import cycle (runTask.ts, help.ts, cli.ts, routes/people.ts, conversations.ts).
 */

import { BMO_TALK_LIMITS } from "../shared/types.js";
import type { PartSelector, Selectors, TalkSaid, TalkSelector } from "./runTask.js";

/** The selectors that are kept. A picked local file and a "send as it is" choice are for one run; the earlier turns and the parts' answers are read from the conversation. */
export const STORED_KEYS = ["task", "level", "container", "element", "text", "refs", "diagram", "lens", "docs", "threads", "include", "part", "talk"] as const satisfies readonly (keyof Selectors)[];

/** The fields of a stored `talk` (Wave 20), and of one thing that was said. A list that is not in the file is an empty one: of an answered turn only `cap` and `more` are kept. */
export const STORED_TALK = { must: ["cap"], may: ["more", "told", "kept", "asked", "cited"] } as const satisfies Record<"must" | "may", readonly (keyof TalkSelector)[]>;
export const STORED_SAID = { must: ["round", "question"], may: ["picked", "typed", "unknown"] } as const satisfies Record<"must" | "may", readonly (keyof TalkSaid)[]>;
/** The most things that all rounds of a talk can hold: a question for each run of each round. */
export const TALK_SAID_MAX = (BMO_TALK_LIMITS.rounds + BMO_TALK_LIMITS.added) * BMO_TALK_LIMITS.questionsRound;
/** Characters of BMO's own texts as they are stored (masking a value can make a text longer than BMO may write it), of a part's name and of a path. */
export const TALK_TEXT_MAX = { round: 500, question: 1_000, picked: 500, kept: 4_000, file: 4_096 } as const;

/** The fields of a stored part. */
export const STORED_PART = { must: ["by", "ids", "others", "index", "of"], may: ["rest"] } as const satisfies Record<"must" | "may", readonly (keyof PartSelector)[]>;
