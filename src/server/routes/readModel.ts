/** Read routes: health, state, diagrams and changes, plus undo / redo and backtracking. */

import type { Context, Hono } from "hono";
import { searchGate } from "../../assistant/fileGate.js";
import { AppliedDraft } from "../../core/applyStep.js";
import { backtrack, type HistorySources } from "../../core/backtrack.js";
import { wrongIds } from "../../core/checklist.js";
import { codeFolderNow, NO_CODE } from "../../core/codeFiles.js";
import { compareDiagram, diagramOf, diffModels } from "../../core/diff.js";
import { commitTime } from "../../core/git.js";
import { notesOf } from "../../core/notesList.js";
import { version, type StepWay } from "../../core/project.js";
import { mayStep } from "../../core/visibleEdit.js";
import type { ChangeSet, UndoneApply, UndoResponse } from "../../shared/types.js";
import { decide } from "../auth.js";
import { codePair, HttpError, state, type Ctx, type Selection } from "../routeContext.js";
import { noCodeDuringGit } from "./commit.js";

export function registerRead(app: Hono, ctx: Ctx): void {
  const { project, drafts, gitModels, readOnly, sel } = ctx;

  /** For process monitors: the server is up and the model files load. */
  app.get("/api/health", (c) => c.json({ ok: true, version: version(), loadErrors: project.loadErrors.length }));

  app.get("/api/state", (c) => c.json(state(project, readOnly, sel(), drafts, gitModels, ctx.access(c), wrongIds(ctx.checklist.list()))));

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

  app.get("/api/changes", (c) => c.json(changes()));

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
  const { writable, who, sel } = ctx;

  const take = (c: Context, way: StepWay): Response => {
    const model = writable();
    const { sight } = sel();
    if (sight) mayStep(sight, model, way);
    const next = model.peek(way);
    if (next?.kind === "apply") {
      const refused = decide("draft.apply", who(c), "main");
      if (refused) throw new HttpError(403, `The ${way === "undo" ? "last change on main" : "change to do again"} is ${next.what ?? "the apply of a draft"}. ${refused}`);
    }
    if (next instanceof AppliedDraft && next.codeWritten().length) noCodeDuringGit(ctx, way);
    const step = model.step(way);
    const applied = step?.effect?.kind === "apply" ? (step.report as UndoneApply) : null;
    return c.json({ ok: step !== null, ...(applied ? { applied } : {}) } satisfies UndoResponse);
  };
  app.post("/api/undo", (c) => take(c, "undo"));
  app.post("/api/redo", (c) => take(c, "redo"));
}

/** Backtracking route: from a pipeline stage or flow step back to where its data came from, with code and history. */
export function registerBacktrack(app: Hono, ctx: Ctx): void {
  const { sel, project, disk, gitModels, gitCodes } = ctx;

  /** Where the history of the version shown is, and when its window ends. A git version's history ends at its commit, in the model's repository and in the code's. */
  const history = ({ ref, code }: Selection): { src: HistorySources; now: number } => {
    const modelAt = gitModels.get() ? (sha: string) => gitModels.at(sha).workspace : null;
    const base = { modelDir: project.dir, modelAt };
    // Git is asked in the folder itself, so not while that is gone or leads to another place.
    const codeDir = codeFolderNow(project) === null ? project.codeRoot : null;
    if (!ref.startsWith("ref:")) {
      // A draft's planned edits are not in the code folder, so its working files are the folder's own, under the rule of the code
      // shown: a dot path that rule covers would count as all new in a source that does not have it.
      const working = ref === "main" ? code : code.dots === undefined ? disk : disk.withDots(code.dots);
      return { src: { ...base, codeDir, codeSha: null, working, modelSha: null }, now: ctx.now() };
    }
    const name = ref.slice("ref:".length);
    const modelSha = gitModels.at(name).sha;
    const codeSha = gitCodes.commitOf(name);
    const times = [commitTime(project.dir, modelSha), codeSha === null || codeDir === null ? null : commitTime(codeDir, codeSha)].filter((t) => t !== null);
    return { src: { ...base, codeDir: codeSha === null ? null : codeDir, codeSha, working: NO_CODE, modelSha }, now: times.length ? Math.max(...times) : ctx.now() };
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
    const { src, now } = history(s);
    const query = { connector: q.connector || undefined, stage: num("stage"), flow: q.flow || undefined, step: num("step"), days: q.days === undefined || q.days === "" ? undefined : Number(q.days) };
    return c.json(backtrack(s.src.workspace, s.code, searchGate({ project, view: { code: s.code } }), src, query, now));
  });
}
