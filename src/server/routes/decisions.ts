/**
 * Decision record routes (REC-04): list, read, create, change and delete decisions of the selected version.
 *
 * The write routes' rule is `edit` (a draft: its draft rights). On main, a signed-in holder of `decision.propose` without
 * `edit` gets through `authorize` marked propose-only (`dpProposeOnly`, auth.ts `decideRoute`); here such a request may only
 * file a decision as proposed, and change or withdraw a proposed decision that person filed. Anything else is refused, and
 * so is a propose-only change that would touch anything but that one decision file (checked on the copy `edit` works on,
 * so a refusal changes nothing).
 *
 * `GET /api/decisions/compliance` says what dp's checks find for the accepted decisions whose Compliance section names a rule
 * (Wave 11). It uses the run of the Findings page (findingsRun.ts), code included, so a rule says the same in both places. A
 * static export does not carry it.
 *
 * `GET /api/decisions/:id/history` is the git history of one decision. A static export does not carry it either.
 *
 * A person who does not see the whole project gets the decisions of the version they see: one about something hidden, or whose file cannot
 * be read, is not there (404).
 *
 * POST and PUT take `attachments` as an AttachmentChange (`{add?, remove?}`, Wave 16a): the decision's `## Attachments`
 * section. Attaching a stored file also needs `attach`; who attaches and when are set by the server (`ctx.attachOptions`).
 */

import type { Context, Hono } from "hono";
import { isDeepStrictEqual } from "node:util";
import { wrongIds } from "../../core/checklist.js";
import { decisionHistory } from "../../core/decisionHistory.js";
import * as decisions from "../../core/decisions.js";
import { decisionChecker, notInForce, reviewRules } from "../../core/designReview.js";
import { gitUserName } from "../../core/git.js";
import { addsStoredFile, attachmentChange, buildIndex } from "../../core/modelEdits.js";
import { readRules } from "../../core/rules/settings.js";
import type { Sidecar } from "../../core/designPerspectivesFile.js";
import type { Workspace } from "../../core/workspace.js";
import { complianceRules } from "../../shared/compliance.js";
import type { Decision, DecisionComplianceResponse, DecisionHistory } from "../../shared/types.js";
import { asSeen, findingsRunner } from "../findingsRun.js";
import { HttpError, objBody, type Ctx } from "../routeContext.js";
import { attachOptionsOf } from "../seenFiles.js";

const NOT_YOURS = "You can change only your own proposed decisions.";
const ONLY_PROPOSED = "Without `edit` you can file a decision only as proposed; someone who holds `edit` (or a draft) changes its status.";
const ONLY_THIS_ONE = "A proposal can change only its own decision file; this change would also change other decisions or the model. Ask someone who holds `edit`, or start a draft.";

import { isReservedUserName } from "../../core/users.js";

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Propose-only: `id` must be a readable proposed decision filed by `me`. */
function needOwnProposal(decs: Decision[], id: string, me: string): void {
  const d = decs.find((x) => x.id === id);
  if (!d) throw new HttpError(404, `No decision ${id}.`);
  // An account that already has a reserved name (made before names were reserved) still owns nothing.
  if (isReservedUserName(me)) throw new HttpError(403, NOT_YOURS);
  if (d.error !== undefined || d.status !== "proposed" || !d.proposedBy || !sameName(d.proposedBy, me)) throw new HttpError(403, NOT_YOURS);
}

/**
 * Propose-only: run `op` on the edit's copy and refuse unless it changed nothing but the one decision `idOf` names (the
 * workspace, the sidecar and every other decision file identical; no other file added or removed).
 */
function onlyOneDecision<T>(ws: Workspace, sc: Sidecar, decs: Decision[], op: () => T, idOf: (result: T) => string): T {
  const ws0 = structuredClone(ws);
  const sc0 = structuredClone(sc);
  const before = new Map(decs.map((d) => [d.file, structuredClone(d)]));
  const result = op();
  const id = idOf(result);
  const after = new Map(decs.map((d) => [d.file, d]));
  const target = new Set([...before.values(), ...after.values()].filter((d) => d.id === id).map((d) => d.file));
  const files = new Set([...before.keys(), ...after.keys()]);
  const ok =
    target.size === 1 &&
    isDeepStrictEqual(ws, ws0) &&
    isDeepStrictEqual(sc, sc0) &&
    [...files].every((f) => target.has(f) || (before.has(f) && after.has(f) && isDeepStrictEqual(before.get(f), after.get(f))));
  if (!ok) throw new HttpError(403, ONLY_THIS_ONE);
  return result;
}

export function registerDecisions(app: Hono, ctx: Ctx): void {
  const { edit, ok, sel, who, checklist, project } = ctx;
  const gitName = gitUserName(project.dir);
  const findings = findingsRunner(ctx);
  /** Who files a new proposed decision: the signed-in person, else git's user name, else "Anonymous". Never the request's. */
  const proposerOf = (c: Context): string => who(c).user?.name ?? gitName ?? "Anonymous";
  /** The signed-in person's name when the request may only propose (auth.ts sets it), else undefined. */
  const proposeOnly = (c: Context): string | undefined => c.get("dpProposeOnly") || undefined;
  /** Who attaches and when, when the request changes the attachments (checked here: `attach` for a stored file). */
  const attachOf = (c: Context, b: Record<string, unknown>) => {
    if (b.attachments === undefined) return undefined;
    if (addsStoredFile(attachmentChange(b.attachments))) ctx.needAttach(c);
    return attachOptionsOf(ctx, c);
  };

  const one = (id: string) => {
    const d = sel().src.decisions.find((x) => x.id === id);
    if (!d) throw new HttpError(404, `No decision ${id}.`);
    return d;
  };
  /** The API never sends a file's raw text: `error` says what is wrong with it. `assumptionsWrong` is filled from the checklist. */
  const shown = (d: Decision, wrong: ReadonlySet<string>): Omit<Decision, "raw"> => {
    const { raw: _raw, ...rest } = d;
    return { ...rest, assumptionsWrong: decisions.assumptionsWrongOf(d, wrong) };
  };
  const wrong = () => wrongIds(checklist.list());
  /**
   * A decision for dp's checks. For a person who does not see the whole project it is about what the version they see has: a reason that
   * names what is gone would tell what a hidden part was called. One about nothing of that stays as it is: dp then says only that all is gone.
   */
  const forChecks = (): ((d: Decision) => Decision) => {
    const { sight, src } = sel();
    if (!sight) return (d) => d;
    const { elements, relationships } = buildIndex(src.workspace);
    return (d) => {
      const affects = d.affects.filter((id) => elements.has(id) || relationships.has(id));
      return affects.length ? { ...d, affects } : d;
    };
  };

  app.get("/api/decisions", (c) => {
    const w = wrong();
    return c.json(sel().src.decisions.map((d) => shown(d, w)));
  });

  app.get("/api/decisions/compliance", (c) => {
    const named = sel().src.decisions.flatMap((d) => {
      const rules = notInForce(d) === null ? complianceRules(d.compliance) : [];
      return rules.length ? [{ d, rules }] : [];
    });
    if (!named.length) return c.json({ decisions: [] } satisfies DecisionComplianceResponse);
    const own = readRules(sel().src.sidecar);
    const settings = reviewRules(
      own,
      named.flatMap((n) => n.rules),
    );
    const check = decisionChecker({ ...asSeen(ctx, findings(c, { rules: settings })), own });
    const checked = forChecks();
    return c.json({ decisions: named.map(({ d, rules }) => ({ id: d.id, rules, dp: check(checked(d)) })) } satisfies DecisionComplianceResponse);
  });

  app.get("/api/decisions/:id", (c) => c.json(shown(one(c.req.param("id")), wrong())));

  /** The commits that changed it (core/decisionHistory.ts): main's for main and for a draft, for an older version those up to it. */
  app.get("/api/decisions/:id/history", (c) => {
    const { file } = one(c.req.param("id"));
    const { ref, sight } = sel();
    return c.json(decisionHistory(ctx.gitModels, file, { from: ref.startsWith("ref:") ? ref.slice("ref:".length) : null, now: ref === "main" ? project : null }, sight) satisfies DecisionHistory);
  });

  /** The file as it is (or would be) written, for "view source" and copying. */
  app.get("/api/decisions/:id/markdown", (c) => {
    const d = one(c.req.param("id"));
    return c.body(decisions.serializeDecision(d), 200, { "Content-Type": "text/markdown; charset=utf-8" });
  });

  /**
   * The new number goes above every number in main and in every open draft (file names only), so two drafts never take the
   * same one. A decision filed as proposed records who filed it (`proposed-by`).
   */
  app.post("/api/decisions", async (c) => {
    const b = await objBody(c);
    const taken = ctx.drafts.decisionNumbers();
    const me = proposeOnly(c);
    if (me && b.status !== undefined && b.status !== "proposed") throw new HttpError(403, ONLY_PROPOSED);
    const status = b.status ?? "proposed";
    const proposedBy = status === "proposed" ? (me ?? proposerOf(c)) : undefined;
    const attach = attachOf(c, b);
    const create = (decs: Decision[], characteristics: string[]) => decisions.createDecision(decs, b, { taken, proposedBy, attach, characteristics });
    const id = edit((ws, sc, decs) => {
      const names = sc.characteristics.map((x) => x.name);
      return me
        ? onlyOneDecision(
            ws,
            sc,
            decs,
            () => create(decs, names),
            (x) => x,
          )
        : create(decs, names);
    });
    return c.json({ id });
  });

  app.put("/api/decisions/:id", async (c) => {
    const b = await objBody(c);
    const id = c.req.param("id");
    const me = proposeOnly(c);
    if (me && b.status !== undefined && b.status !== "proposed") throw new HttpError(403, ONLY_PROPOSED);
    const attach = attachOf(c, b);
    edit((ws, sc, decs) => {
      const names = sc.characteristics.map((x) => x.name);
      if (!me) return decisions.updateDecision(decs, id, b, attach, names);
      needOwnProposal(decs, id, me);
      onlyOneDecision(
        ws,
        sc,
        decs,
        () => decisions.updateDecision(decs, id, b, attach, names),
        () => id,
      );
      needOwnProposal(decs, id, me); // still proposed, still theirs
    });
    return ok(c);
  });

  app.patch("/api/decisions/:id/status", async (c) => {
    const b = await objBody(c);
    // The route is not one of auth.ts PROPOSE_ROUTES, so a propose-only request never gets here; refused all the same.
    if (proposeOnly(c)) throw new HttpError(403, ONLY_PROPOSED);
    edit((_ws, _sc, decs) => decisions.setDecisionStatus(decs, c.req.param("id"), b.status));
    return ok(c);
  });

  /** Delete a decision; propose-only: withdraw one's own proposal (refused when another decision refers to it). */
  app.delete("/api/decisions/:id", (c) => {
    const id = c.req.param("id");
    const me = proposeOnly(c);
    edit((ws, sc, decs) => {
      if (!me) return decisions.deleteDecision(decs, id);
      needOwnProposal(decs, id, me);
      onlyOneDecision(
        ws,
        sc,
        decs,
        () => decisions.deleteDecision(decs, id),
        () => id,
      );
    });
    return ok(c);
  });
}
