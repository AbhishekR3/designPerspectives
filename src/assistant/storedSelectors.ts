/**
 * What is kept of a turn's selectors in a stored conversation (Wave 33). A module of its own with no imports at run time:
 * `runTask.ts` (the parser) and `conversations.ts` (the file's shape) both read these lists while they load, and the two are in
 * one import cycle (runTask.ts, help.ts, cli.ts, routes/people.ts, conversations.ts).
 */

import type { PartSelector, Selectors } from "./runTask.js";

/** The selectors that are kept. A picked local file and a "send as it is" choice are for one run; the earlier turns and the parts' answers are read from the conversation. */
export const STORED_KEYS = ["task", "level", "container", "text", "refs", "diagram", "lens", "docs", "threads", "include", "part"] as const satisfies readonly (keyof Selectors)[];

/** The fields of a stored part. */
export const STORED_PART = { must: ["by", "ids", "others", "index", "of"], may: ["rest"] } as const satisfies Record<"must" | "may", readonly (keyof PartSelector)[]>;
