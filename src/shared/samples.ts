/**
 * The sample cap (RUN-01). A sample on a relationship, a stage or a flow step is at most SAMPLE_MAX characters, counted
 * after it is cleaned (src/shared/text.ts: `trimSample` for a relationship or a stage, `trimNewlines` for a flow step).
 * Only a new or changed sample is refused: a sample the holder already stores is kept as it is, even when it is longer
 * (src/core/modelEdits.ts `cleanSample`), and `dp check` warns about it. Pure: the server and the UI share it.
 */

import { trimSample } from "./text.js";

/** The longest sample, in characters (UTF-16 code units, as `String.length` counts them). */
export const SAMPLE_MAX = 1000;

/** The refusal of a sample over SAMPLE_MAX. `what` names its holder: "this relationship", `stage "Parse"`, "step 2". */
export function sampleTooLong(what: string, n: number): string {
  return `The sample for ${what} is too long: ${SAMPLE_MAX.toLocaleString("en-US")} characters at most (yours is ${n.toLocaleString("en-US")}).`;
}

/**
 * The browser's check of one sample field, as the server would answer (`cleanSample`): the refusal when `v`, cleaned with
 * `trim`, is longer than SAMPLE_MAX and differs from the field's stored sample `stored`; otherwise null. A sample equal to
 * the stored one is kept however long. `trim` is `trimSample` for a relationship or a stage, `trimNewlines` for a flow step.
 */
export function sampleProblem(v: string, stored: string, what: string, trim: (s: string) => string = trimSample): string | null {
  const t = trim(v);
  return t.length > SAMPLE_MAX && t !== trim(stored) ? sampleTooLong(what, t.length) : null;
}
