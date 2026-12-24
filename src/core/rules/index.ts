/**
 * The rules dp checks on the model (MOD-20, Wave 8). What a rule is called, how serious it is, its limits and its presets are in
 * the one table, src/shared/rules.ts; here is how each is checked, one file per group. A rule reads the model and, for the
 * checklist's rules about the code import, the import's own files; never source code.
 *
 * `runRules` gives what the rules that are on found, as every check does (`ProducerResult`), and src/core/findingChecks.ts puts
 * it with the checks that need code or a store. To add a rule: a row in the table, its preset, and a `Check` here.
 */

import { runChecks, type Check, type ProducerResult } from "../findings.js";
import { c4Checks } from "./c4.js";
import { checklistChecks } from "./checklist.js";
import type { RuleContext } from "./context.js";
import { dataChecks } from "./data.js";
import { runtimeChecks } from "./runtime.js";
import { securityChecks } from "./security.js";
import { structureChecks } from "./structure.js";

export type { OrProblem, ReviewFiles, RuleContext } from "./context.js";

/** Every check, in the order `dp check` prints what it finds. */
export const ruleChecks = (ctx: RuleContext): Check[] => [...c4Checks(ctx), ...structureChecks(ctx), ...dataChecks(ctx), ...runtimeChecks(ctx), ...securityChecks(ctx), ...checklistChecks(ctx)];

/** What the rules that are on found. One whose index is missing, or whose files are not looked at, says why. */
export const runRules = (ctx: RuleContext): ProducerResult[] => runChecks(ruleChecks(ctx), ctx.state);
