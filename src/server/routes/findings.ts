/**
 * The findings routes (MOD-19, Wave 6): the findings of the version a request shows (main, a draft or a git ref), and the
 * acknowledgements of them.
 *
 *   GET  /api/findings                                   FindingsResponse
 *   POST /api/findings/acknowledge  {finding, reason}    FindingsResponse, with the acknowledgement
 *   POST /api/findings/clear        {finding}            FindingsResponse, without it
 *
 * The findings are computed at each request (core/findingChecks.ts `computeFindings`), from the same inputs as `dp check`
 * on main; key code is read within the limits of a code search, because this answer is asked for after every edit. Code is read
 * with dp's built-in list of dot paths only (SEC-02), never what this computer added. A request
 * names a finding by its ID and never says what it is about: the target is the finding's own, and who and when are the
 * server's. Which rules run, and how serious each is, is in the version shown (its sidecar's `rules`, MOD-20). The answer holds
 * the first findings of each rule whole and says of the rest what they are about (`findingsResponse`); acknowledging and clearing
 * look at all of them.
 */

import type { Context, Hono } from "hono";
import { projectCodeGate } from "../../assistant/fileGate.js";
import { ruleOf } from "../../core/ackData.js";
import { acknowledgeFinding, clearAcknowledgement } from "../../core/acknowledgements.js";
import { projectRefs, versionRefs, type RefSources } from "../../core/attachmentRefs.js";
import { NO_CODE, READ_MANY_MAX_BYTES, type CodeSource } from "../../core/codeFiles.js";
import { SEARCH_BUDGET_MS } from "../../core/codeSearch.js";
import { ownFolderTest } from "../../core/codeView.js";
import { computeFindings, type FindingsInput } from "../../core/findingChecks.js";
import { canAcknowledge, findingsResponse } from "../../core/findings.js";
import { GitTimeout } from "../../core/gitRun.js";
import { buildIndex, type Index } from "../../core/modelEdits.js";
import { Project } from "../../core/project.js";
import { readRules } from "../../core/rules/settings.js";
import type { FindingsResponse } from "../../shared/types.js";
import { HttpError, needStr, objBody, type Ctx } from "../routeContext.js";

const EXPORTED = "A static export holds the model only, so";
const AT_REF = "A git version has only the model and the code, so";

export function registerFindings(app: Hono, ctx: Ctx): void {
  /** The elements the request's person may not see: none until Wave 19 fills it. */
  const hiddenFor = (_c: Context): ReadonlySet<string> => new Set();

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
    const { ref } = ctx.sel();
    const checklist = { open: () => ctx.checklist };
    const attachments = { store: ctx.attachments, sources: refSources() };
    // The files of the code import belong to main, and are held against a draft too, as on the checklist.
    const review = { root: ctx.project.root, modelDir: ctx.project.dir, draftIds: ctx.drafts.ids() };
    if (ref === "main") {
      return {
        code: codeAt(ctx.disk),
        keyCode: keyCodeAt(ctx.disk, first),
        scan: { root: ctx.project.root },
        attachments: { ...attachments, refs: projectRefs },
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
          refs: (src) => versionRefs(ctx.sel().src, src),
          storeRules: { problem: "Stored files that nothing uses, and how full the store is, are checked on the main model only." },
        },
        checklist,
        review,
      };
    }
    let code: CodeSource;
    try {
      code = ctx.gitCodes.at(ref.slice("ref:".length));
    } catch (e) {
      if (e instanceof GitTimeout) throw e; // not known, so not shown as a version without code
      code = NO_CODE; // the code folder is in another repository without that ref
    }
    return {
      code: codeAt(code),
      keyCode: keyCodeAt(code, first),
      scan: { problem: `${AT_REF} source files that no component maps were not looked for.` },
      attachments: { problem: `${AT_REF} attached files were not checked.` },
      checklist: { problem: `${AT_REF} the assumptions that decisions cite were not checked.` },
      review: { problem: `${AT_REF} the form, the scan, the final levels and the review of the code import were not checked.` },
    };
  };

  /** Every check on the version shown, as it is now. */
  const run = (c: Context, first?: string) => {
    const { src } = ctx.sel();
    const { workspace, decisions } = src;
    let index: Index | null = null;
    try {
      index = buildIndex(workspace);
    } catch {
      /* two objects share an ID: a model problem, shown with the model */
    }
    const decisionsDir = src instanceof Project ? src.decisionsDir : undefined;
    return {
      workspace,
      index,
      run: computeFindings({ workspace, decisions, decisionsDir, index, rules: readRules(src.sidecar), tagGroups: src.sidecar.tagGroups, hidden: hiddenFor(c), ...inputs(first) }),
    };
  };

  const answer = (c: Context, first?: string) => {
    const r = run(c, first);
    return c.json(findingsResponse(r.run, r) satisfies FindingsResponse);
  };

  /** The body of a change: a finding's ID and nothing but the fields named. */
  const changeBody = async (c: Context, allowed: readonly string[]) => {
    const b = await objBody(c);
    for (const k of Object.keys(b)) if (!allowed.includes(k)) throw new HttpError(422, `"${k}" is not a field of this request.`);
    return { b, finding: needStr(b, "finding") };
  };

  app.get("/api/findings", (c) => answer(c));

  app.post("/api/findings/acknowledge", async (c) => {
    const { b, finding } = await changeBody(c, ["finding", "reason"]);
    const now = run(c, finding).run;
    const found = now.items.find((i) => i.finding.id === finding)?.finding;
    const unchecked = now.notChecked.find((n) => n.rules.includes(ruleOf(finding)));
    if (!found && unchecked) throw new HttpError(409, `dp could not look at that finding again, so it was not acknowledged. ${unchecked.reason}`);
    if (!found) throw new HttpError(404, "That finding is gone: it was fixed, its rule was switched off, or the model or the code changed. Reload the findings.");
    if (!canAcknowledge(found)) throw new HttpError(422, "An error cannot be acknowledged: it has to be fixed.");
    const { by } = ctx.attachOptions(c);
    const date = new Date(ctx.now()).toISOString().slice(0, 10);
    ctx.edit((ws) => acknowledgeFinding(ws, buildIndex(ws), found.target, { finding, reason: b.reason, by, date }));
    return answer(c, finding);
  });

  app.post("/api/findings/clear", async (c) => {
    const { finding } = await changeBody(c, ["finding"]);
    ctx.edit((ws) => clearAcknowledgement(ws, buildIndex(ws), finding));
    return answer(c, finding);
  });
}
