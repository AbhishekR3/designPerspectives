/**
 * One run of the checks on the version a request shows (main, a draft or a git ref), for the findings routes (routes/findings.ts) and
 * the design review routes (routes/reviews.ts). What each version may be checked against, and what the person may not see, is
 * decided here and nowhere else.
 *
 * The inputs are those of `dp check` on main; key code is read within the limits of a code search, because these answers are asked
 * for after every edit. Code is read with dp's built-in list of dot paths only (SEC-02), never what this computer added.
 *
 * The checks run on the whole version (`sel().real`) with what is hidden from the person beside it (`sel().hidden`): on the part they see
 * they would say untrue things, such as that nothing uses a file (Wave 19). `finish` in core/findings.ts leaves out what tells of it.
 */

import type { Context } from "hono";
import { projectCodeGate } from "../assistant/fileGate.js";
import { projectRefs, versionRefs, type RefSources } from "../core/attachmentRefs.js";
import { READ_MANY_MAX_BYTES, type CodeSource } from "../core/codeFiles.js";
import { SEARCH_BUDGET_MS } from "../core/codeSearch.js";
import { ownFolderTest } from "../core/codeView.js";
import { indexOrNull, type ReviewRun } from "../core/designReview.js";
import { computeFindings, type ComputedFindings, type FindingsInput } from "../core/findingChecks.js";
import type { Index } from "../core/modelEdits.js";
import { Project } from "../core/project.js";
import { readRules } from "../core/rules/settings.js";
import type { Workspace } from "../core/workspace.js";
import type { RulesSettings } from "../shared/rules.js";
import type { Ctx } from "./routeContext.js";

const EXPORTED = "A static export holds the model only, so";
const AT_REF = "A git version has only the model and the code, so";

/** What was checked, and what came of it: the run holds nothing hidden from the person, but the model is the whole one, for looking up what a finding is about and never for a text. */
export interface VersionFindings {
  workspace: Workspace;
  /** Null when two objects share an ID: a model problem, shown with the model. */
  index: Index | null;
  run: ComputedFindings;
}

/** A run for `reviewChecker` and `decisionChecker`: what they say is in words of the version the person sees. */
export function asSeen(ctx: Pick<Ctx, "sel">, whole: VersionFindings): Omit<ReviewRun, "own"> {
  const { src, sight } = ctx.sel();
  return sight ? { run: whole.run, workspace: src.workspace, index: indexOrNull(src.workspace), inPart: true } : whole;
}

/**
 * Runs the checks on the version shown, as it is now. `first`: the finding the request is about. `rules`: the rules settings of this
 * run; left out, those of the version.
 */
export type FindingsRunner = (c: Context, opts?: { first?: string; rules?: RulesSettings }) => VersionFindings;

export function findingsRunner(ctx: Ctx): FindingsRunner {
  /** What may refer to a stored file, from the server's own stores. */
  const refSources = (): RefSources | { problem: string } => {
    try {
      return ctx.refSources();
    } catch {
      return { problem: "The comments or the reference notes cannot be read, so dp does not know which stored files they use." };
    }
  };

  const codeAt = (source: CodeSource) => ({ source, own: ownFolderTest(ctx.project, source) });
  const keyCodeAt = (source: CodeSource, first: string | undefined): FindingsInput["keyCode"] => {
    const at = projectCodeGate(ctx.project, source);
    return "problem" in at ? at : { ...at, budget: { ms: SEARCH_BUDGET_MS, bytes: READ_MANY_MAX_BYTES }, first };
  };

  /** What the version the request shows may be checked against. `first`: the finding the request is about. */
  const inputs = (first: string | undefined): Pick<FindingsInput, "code" | "keyCode" | "scan" | "attachments" | "checklist" | "review" | "noDecisions"> => {
    if (ctx.noCode) {
      return {
        code: { problem: `${EXPORTED} nothing was checked against the code.` },
        scan: { problem: `${EXPORTED} source files that no component maps were not looked for.` },
        attachments: { problem: `${EXPORTED} attached files were not checked.` },
        checklist: { problem: `${EXPORTED} the assumptions that decisions cite were not checked.` },
        review: { problem: `${EXPORTED} the form, the scan, the final levels and the review of the code import were not checked.` },
        noDecisions: "This static export holds no decisions, and it can have left them out, so whether the project has any was not checked.",
      };
    }
    const { ref, sight } = ctx.sel();
    const checklist = { open: () => ctx.checklist };
    const attachments = { store: ctx.attachments, sources: refSources() };
    // The files of the code import belong to main, and are held against a draft too, as on the checklist.
    const review = { root: ctx.project.root, modelDir: ctx.project.dir, draftIds: ctx.drafts.ids() };
    if (ref === "main") {
      return {
        code: codeAt(ctx.disk),
        keyCode: keyCodeAt(ctx.disk, first),
        scan: { root: ctx.project.root },
        attachments: { ...attachments, refs: sight ? (src) => versionRefs(ctx.sel().real, src) : projectRefs },
        checklist,
        review,
      };
    }
    if (ref.startsWith("draft:")) {
      // The code as the draft plans it. The scan is of the code folder: its files are held against the draft's model.
      const code = ctx.drafts.code(ctx.draftId(ref));
      return {
        code: codeAt(code),
        keyCode: keyCodeAt(code, first),
        scan: { root: ctx.project.root },
        attachments: {
          ...attachments,
          refs: (src) => versionRefs(ctx.sel().real, src),
          storeRules: { problem: "Stored files that nothing uses, and how full the store is, are checked on the main model only." },
        },
        checklist,
        review,
      };
    }
    const code = ctx.gitCodes.of(ref.slice("ref:".length));
    return {
      code: codeAt(code),
      keyCode: keyCodeAt(code, first),
      scan: { problem: `${AT_REF} source files that no component maps were not looked for.` },
      attachments: { problem: `${AT_REF} attached files were not checked.` },
      checklist: { problem: `${AT_REF} the assumptions that decisions cite were not checked.` },
      review: { problem: `${AT_REF} the form, the scan, the final levels and the review of the code import were not checked.` },
    };
  };

  return (_c, { first, rules } = {}) => {
    const { real, hidden } = ctx.sel();
    const { workspace, decisions, sidecar } = real;
    const index = indexOrNull(workspace);
    const decisionsDir = real instanceof Project ? real.decisionsDir : undefined;
    return {
      workspace,
      index,
      run: computeFindings({
        workspace,
        decisions,
        decisionsDir,
        index,
        rules: rules ?? readRules(sidecar),
        tagGroups: sidecar.tagGroups,
        characteristics: sidecar.characteristics,
        hidden,
        ...inputs(first),
      }),
    };
  };
}
