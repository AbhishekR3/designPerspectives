/**
 * The checks of one version that need nothing but its model and its decisions (Wave 11): what dp says beside BMO's answers and what a prompt
 * of BMO tells of the findings. No file of code, no scan, no stored file and no checklist is read, and nothing here depends on a clock
 * or a time limit: the same version gives the same findings, which a preview's hash needs. A rule that needs more than the model says
 * that it was not checked.
 *
 * For a person whose role has a "Cannot see" list (`src` as they see it) the checks run on the whole version, and what tells of something
 * hidden is left out of the findings. `workspace` and `index` of the answer are those of the whole version then: they are for looking up
 * what a finding is about, never for a text.
 */

import { computeFindings } from "./findingChecks.js";
import { indexOrNull, type ReviewRun } from "./designReview.js";
import { Project, type ModelSource } from "./project.js";
import { readRules } from "./rules/settings.js";
import { isVisibleModel, realOf } from "./visibleModel.js";
import type { RulesSettings } from "../shared/rules.js";

const LEFT_OUT = "Only the model was looked at here, so";

/** `rules`: the settings of this run (`reviewRules`, for rules the project has off); left out, those of the version. `noLinesExpected`: as in `FindingsInput`. */
export function modelRun(src: ModelSource, { rules, noLinesExpected }: { rules?: RulesSettings; noLinesExpected?: string } = {}): ReviewRun {
  const real = realOf(src);
  const { workspace, decisions, sidecar } = real;
  const own = readRules(sidecar);
  const index = indexOrNull(workspace);
  const run = computeFindings({
    workspace,
    decisions,
    decisionsDir: real instanceof Project ? real.decisionsDir : undefined,
    index,
    noLinesExpected,
    rules: rules ?? own,
    tagGroups: sidecar.tagGroups,
    characteristics: sidecar.characteristics,
    hidden: isVisibleModel(src) ? src.hidden : undefined,
    code: { problem: `${LEFT_OUT} nothing was checked against the code.` },
    keyCode: { problem: `${LEFT_OUT} key code was not checked.` },
    contracts: { problem: "Only the model was looked at here." },
    scan: { problem: `${LEFT_OUT} source files that no component maps were not looked for.` },
    attachments: { problem: `${LEFT_OUT} attached files were not checked.` },
    checklist: { problem: `${LEFT_OUT} the assumptions that decisions cite were not checked.` },
    review: { problem: `${LEFT_OUT} the files of the code import were not checked.` },
  });
  return { workspace, index, run, own };
}
