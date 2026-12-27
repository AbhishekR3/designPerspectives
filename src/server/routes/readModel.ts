/** Read routes: health, state, diagrams and changes, plus undo / redo and backtracking. */

import type { Context, Hono } from "hono";
import { searchGate } from "../../assistant/fileGate.js";
import { AppliedDraft } from "../../core/applyStep.js";
import { backtrack, type HistorySources } from "../../core/backtrack.js";
import { wrongIds } from "../../core/checklist.js";
import { codeFolderNow, NO_CODE, type CodeSource } from "../../core/codeFiles.js";
import { closedCode } from "../../core/codeView.js";
import { compareDiagram, diagramOf, diffModels } from "../../core/diff.js";
import { DraftLinked } from "../../core/drafts.js";
import { commitTime } from "../../core/git.js";
import { commitForRole } from "../../core/history.js";
import { ModelError } from "../../core/modelEdits.js";
import { notesOf } from "../../core/notesList.js";
import { version, type ModelSource, type Project, type StepOutcome, type StepWay } from "../../core/project.js";
import { hidingRolesLose, usedRoles } from "../../core/roles.js";
import { HiddenPart } from "../../core/visibleEdit.js";
import { needSeenStep } from "../../core/seenDrafts.js";
import type { Sight } from "../../core/visibleModel.js";
import { HIDDEN_COMMIT, HIDDEN_DRAFT, NEEDS_WHOLE } from "../../shared/hidingWords.js";
import type { ChangeSet, ChangesResponse, UndoneApply, UndoResponse } from "../../shared/types.js";
import { decide } from "../auth.js";
import { codePair, HttpError, state, type Ctx, type Selection } from "../routeContext.js";
import { noCodeDuringGit } from "./commit.js";
import { consumersSeen } from "./contracts.js";

export function registerRead(app: Hono, ctx: Ctx): void {
  const { project, drafts, gitModels, readOnly, sel, disk } = ctx;

  /**
   * For process monitors: the server is up and the model files load. It answers without a sign-in, so where a role does not see everything it
   * says only that there are problems (1), not how many: a person who counts theirs would know how many are about hidden parts.
   */
  app.get("/api/health", (c) => {
    project.reloadIfChanged();
    const n = project.loadErrors.length;
    const some = ctx.auth.loginRequired && usedRoles(project.root).roles.some((r) => r.cannotSee.length > 0);
    return c.json({ ok: true, version: version(), loadErrors: some ? Math.min(n, 1) : n });
  });

  app.get("/api/state", (c) => c.json(state(project, readOnly, sel(), drafts, gitModels, ctx.access(c), wrongIds(ctx.checklist.list()), disk)));

  /** The changes between the shown model and the one it is compared with. */
  const changes = (): ChangeSet => {
    const { src: s, cmp, cmpRef } = sel();
    if (!cmp || !cmpRef) throw new HttpError(422, "Nothing to compare with: send the X-DP-Compare header.");
    return diffModels(cmp, s, cmpRef, codePair(sel()));
  };

  app.get("/api/diagrams/:key", (c) => {
    const key = c.req.param("key");
    const { src: s, cmp, code, cmpCode } = sel();
    const d = cmp ? compareDiagram(s, cmp, key, changes(), code, cmpCode ?? code) : diagramOf(s, key, code);
    if (!d) throw new HttpError(404, `No diagram ${key}`);
    // The hash of a file's raw text stays here: it only tells changed files apart, and a short value dp masks could be guessed from it.
    for (const n of d.nodes) delete n.contentHash;
    return c.json(d);
  });

  app.get("/api/changes", (c) => {
    const found = changes();
    const { src: s, cmp, code, cmpCode } = sel();
    const consumers = cmp ? consumersSeen(ctx, cmp, s, () => ({ before: cmpCode ?? code, after: code })) : [];
    return c.json({ ...found, ...(consumers.length ? { consumersToTell: consumers } : {}) } satisfies ChangesResponse);
  });

  /** Every object note (dp.notes) and every sticky note of the version shown, in model order. */
  app.get("/api/notes", (c) => c.json(notesOf(sel().src.workspace)));
}

/**
 * Undo and redo of the selected (editable) model. A step that is the apply of a draft also changes the code folder, the drafts
 * and the comments, so it asks for `draft.apply` on top of the route's own rule (DRF-01); refused, the step stays where it is.
 * So does one that writes code files while dp runs git there (409), and, for a person who does not see the whole project, one that changes
 * a hidden part (422, before anything else is said of the step).
 */
export function registerHistory(app: Hono, ctx: Ctx): void {
  const { writable, who, sel, drafts, disk } = ctx;

  const take = (c: Context, way: StepWay): Response => {
    const model = writable();
    const { sight } = sel();
    if (sight) needSeenStep(sight, model, disk, way);
    needStillHidden(model, way, sight);
    const next = model.peek(way);
    if (next?.kind === "apply") {
      // The draft is applied, or its apply undone: what the permission's own hint says of a draft to work on is not so here.
      const refused = decide("draft.apply", who(c), "main", null, `Someone who holds it can ${way} this apply.`);
      const what = (!sight && next.what) || "the apply of a draft";
      if (refused) throw new HttpError(403, `The ${way === "undo" ? "last change on main" : "change to do again"} is ${what}. ${refused}`);
    }
    if (next instanceof AppliedDraft && next.codeWritten().length) noCodeDuringGit(ctx, way);
    const step = sight && next instanceof AppliedDraft ? stepSeen(model, next, way, sight) : model.step(way);
    const applied = step?.effect?.kind === "apply" ? (step.report as UndoneApply) : null;
    return c.json({ ok: step !== null, ...(applied ? { applied } : {}) } satisfies UndoResponse);
  };

  /** Refuse a step that takes away a tag group, or a value, that a role's "Cannot see" list names (as `PUT /api/tag-groups/:name` does): people with that role would see what is hidden from them. */
  const needStillHidden = (model: Project, way: StepWay, sight: Sight | null): void => {
    model.reloadIfChanged();
    const next = (way === "undo" ? model.undoStack : model.redoStack).at(-1);
    const why = next && hidingRolesLose(ctx.project.root, model, { sidecar: next[1] });
    if (why) throw sight ? new HiddenPart() : new ModelError(why);
  };

  /**
   * Undo or redo the apply of a draft for a person with a rule. That it touches nothing hidden and no closed file, `needSeenStep` saw to; but the
   * step holds what the draft was called, whoever applied it, and its notes and refusals name it. They are told only while the draft is
   * there, before the step or after it, and a list would tell them that title too.
   */
  const stepSeen = (model: Project, next: AppliedDraft, way: StepWay, sight: Sight): StepOutcome | null => {
    const told = (title: string): boolean => {
      try {
        const now = drafts.info(next.id, sight);
        return !now.partial && now.title === title;
      } catch {
        return false; // it is not there
      }
    };
    const before = told(next.title);
    let step: StepOutcome | null;
    try {
      step = model.step(way);
    } catch (e) {
      throw e instanceof ModelError && (!before || e instanceof DraftLinked) ? new ModelError(NEEDS_WHOLE) : e;
    }
    if (!step || before || told(next.title)) return step;
    const { note, ...applied } = step.report as UndoneApply;
    return {
      ...step,
      report: { ...applied, title: HIDDEN_DRAFT, ...(note ? { note: "dp has more to say about this step. Someone who can see the whole project can find out what." } : {}) } satisfies UndoneApply,
    };
  };
  app.post("/api/undo", (c) => take(c, "undo"));
  app.post("/api/redo", (c) => take(c, "redo"));
}

/** Backtracking route: from a pipeline stage or flow step back to where its data came from, with code and history. */
export function registerBacktrack(app: Hono, ctx: Ctx): void {
  const { sel, project, disk, gitModels, gitCodes } = ctx;

  /** Where the history of the version shown is (`code`: its code as the person sees it), and when its window ends. A git version's history ends at its commit, in the model's repository and in the code's. */
  const history = (s: Selection, code: CodeSource): { src: HistorySources; now: number } => {
    const { ref } = s;
    const modelAt = gitModels.get() ? (sha: string) => gitModels.at(sha).workspace : null;
    // Git is asked in the folder itself, so not while that is gone or leads to another place.
    const codeDir = codeFolderNow(project) === null ? project.codeRoot : null;
    const base = { modelDir: project.dir, modelAt, ...(s.sight ? { sees: seesOf(s, s.sight, codeDir) } : {}) };
    if (!ref.startsWith("ref:")) {
      // A draft's planned edits are not in the code folder, so its working files are the folder's own, under the rule of the code
      // shown: a dot path that rule covers would count as all new in a source that does not have it.
      const folder = code.dots === undefined ? disk : disk.withDots(code.dots);
      const working = ref === "main" ? code : s.sight ? closedCode(project, folder, () => s.hidden) : folder;
      return { src: { ...base, codeDir, codeSha: null, working, modelSha: null }, now: ctx.now() };
    }
    const name = ref.slice("ref:".length);
    const modelSha = gitModels.at(name).sha;
    const codeSha = gitCodes.commitOf(name);
    const times = [commitTime(project.dir, modelSha), codeSha === null || codeDir === null ? null : commitTime(codeDir, codeSha)].filter((t) => t !== null);
    return { src: { ...base, codeDir: codeSha === null ? null : codeDir, codeSha, working: NO_CODE, modelSha }, now: times.length ? Math.max(...times) : ctx.now() };
  };

  /** The commits for a person with a rule. A version from before a part got its hidden tag shows no more of it than the one shown does. */
  const seesOf = (s: Selection, sight: Sight, codeDir: string | null): HistorySources["sees"] => {
    const base = s.ref.startsWith("draft:") ? ctx.drafts.base(ctx.draftId(s.ref)) : null;
    const read = new Map<string, ModelSource>(); // each is asked for beside two others, and `at` starts git
    const at = (sha: string): ModelSource => {
      const version = read.get(sha) ?? gitModels.at(sha);
      read.set(sha, version);
      return version;
    };
    return {
      subject: (commit) => (commitForRole(gitModels, commit.sha, sight, codeDir).partial ? HIDDEN_COMMIT : commit.subject),
      modelAt: (sha, beside) => sight.see(at(sha), beside === null ? null : at(beside), s.real, s.realCmp, base).workspace,
    };
  };

  app.get("/api/backtrack", (c) => {
    const q = c.req.query();
    const num = (k: string): number | undefined => {
      if (q[k] === undefined || q[k] === "") return undefined;
      const n = Number(q[k]);
      if (!Number.isInteger(n)) throw new HttpError(422, `"${k}" must be a whole number.`);
      return n;
    };
    // "days" goes to the core as typed: backtrack() holds the 1 to 365 rule and its message.
    const s = sel();
    const { code } = s;
    const { src, now } = history(s, code);
    const query = { connector: q.connector || undefined, stage: num("stage"), flow: q.flow || undefined, step: num("step"), days: q.days === undefined || q.days === "" ? undefined : Number(q.days) };
    return c.json(backtrack(s.src.workspace, code, searchGate({ project, view: { code, src: s.src } }), src, query, now));
  });
}
