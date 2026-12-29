/**
 * One run of the checks on the version a request shows (main, a draft or a git ref), for the findings routes (routes/findings.ts) and
 * the design review routes (routes/reviews.ts). What each version may be checked against, and what the person may not see, is
 * decided here and nowhere else.
 *
 * The inputs are those of `dp check` on main; key code and contract files are read within the limits of a code search, because these answers are asked
 * for after every edit. Code is read with dp's built-in list of dot paths only (SEC-02), never what this computer added.
 *
 * The checks run on the whole version (`sel().real`) with what is hidden from the person beside it (`sel().hidden`): on the part they see
 * they would say untrue things, such as that nothing uses a file (Wave 19). `finish` in core/findings.ts leaves out what tells of it.
 */

import type { Context } from "hono";
import { projectCodeGate, withoutGlob } from "../assistant/fileGate.js";
import { projectRefs, REFS_UNREADABLE, versionRefs, type RefSources } from "../core/attachmentRefs.js";
import { READ_MANY_MAX_BYTES, type CodeGate, type CodeSource } from "../core/codeFiles.js";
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
import { maySeeCalls } from "./routes/testing.js";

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
      return { problem: REFS_UNREADABLE };
    }
  };

  const codeAt = (source: CodeSource) => ({ source, own: ownFolderTest(ctx.project, source) });
  /** Key code and contract files, through one gate, each within the limits. */
  const gated = (source: CodeSource, first: string | undefined): Pick<FindingsInput, "keyCode" | "contracts"> => {
    const at = projectCodeGate(ctx.project, source);
    if ("problem" in at) return { keyCode: at, contracts: at };
    const { gate } = at;
    // Why a contract file was not opened is told, and to a person with a rule without the pattern that closes it: a pattern can name what they cannot see.
    const plain: CodeGate = { ...gate, closed: (rel) => withoutGlob(gate.closed(rel) ?? "") || null };
    const budget = { ms: SEARCH_BUDGET_MS, bytes: READ_MANY_MAX_BYTES };
    return { keyCode: { ...at, budget, first }, contracts: { source, gate: ctx.sel().sight ? plain : gate, budget } };
  };

  /** What the version the request shows may be checked against. `first`: the finding the request is about. */
  const inputs = (first: string | undefined): Pick<FindingsInput, "code" | "keyCode" | "contracts" | "noContracts" | "scan" | "attachments" | "checklist" | "review" | "noDecisions"> => {
    if (ctx.noCode) {
      return {
        code: { problem: `${EXPORTED} nothing was checked against the code.` },
        noContracts: "A static export does not hold who checked a contract, so contracts were not compared.",
        scan: { problem: `${EXPORTED} source files that no component maps were not looked for.` },
        attachments: { problem: "A static export does not say whether attached files are missing or changed: they were not checked." },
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
        ...gated(ctx.disk, first),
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
        ...gated(code, first),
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
      ...gated(code, first),
      scan: { problem: `${AT_REF} source files that no component maps were not looked for.` },
      attachments: { problem: `${AT_REF} attached files were not checked.` },
      checklist: { problem: `${AT_REF} the assumptions that decisions cite were not checked.` },
      review: { problem: `${AT_REF} the form, the scan, the final levels and the review of the code import were not checked.` },
    };
  };

  /**
   * What System Testing last saw, for the rule about example data: only on main, where its points resolve, and only for a person who
   * may look at the calls. A person with a rule may not (the testing routes refuse them whole). Left out, the rule does not run.
   */
  const live = (c: Context): Pick<FindingsInput, "live"> => {
    const { ref, sight } = ctx.sel();
    if (ref !== "main" || sight || ctx.noCode || !maySeeCalls(c, ctx)) return {};
    const shapes = ctx.testing.lastShapes();
    return shapes.length ? { live: shapes } : {};
  };

  return (c, { first, rules } = {}) => {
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
        noLinesExpected: ctx.noLinesExpected,
        ...inputs(first),
        ...live(c),
      }),
    };
  };
}
