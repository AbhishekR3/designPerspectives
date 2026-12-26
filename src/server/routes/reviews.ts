/**
 * The design review routes (REC-05, Wave 31). The rows of a review are items of the checklist, so a verdict, a note and a skip go
 * through `PATCH /api/checklist/:id` (routes/checklist.ts).
 *
 *   GET    /api/reviews/choices?scope=ID   DesignReviewChoices: what a review of the scope can be made of (no `scope`: the project)
 *   POST   /api/reviews                    DesignReviewResponse: start one (a DesignReviewRequest; all of it or nothing)
 *   GET    /api/reviews/:id                DesignReviewResponse: the rows, and what dp's rules say beside each
 *   DELETE /api/reviews/:id                delete its rows; the comments and the follow-ups made from them stay
 *   POST   /api/checklist/:id/follow-up    {text}: ChecklistItem, a new task made from a row
 *   POST   /api/checklist/:id/comment      {text, kind, target?, author?}: DesignReviewCommentResponse, a new thread made from a row
 *
 * A review is about main or about one draft: the version the request that starts it shows, never a field. It is answered in that
 * version only; elsewhere it can be read and deleted. A git version cannot be reviewed.
 *
 * A request names what a review is made of (notes, decisions, findings, rules) by ID. The texts of the rows are the server's, and so is what
 * they are about. What dp says is computed at each request, in one run of the rules the rows need (`reviewRules`): those the project
 * has off run for that answer only, except the ones a person switched off.
 *
 * A person who does not see the whole project gets the rows `itemsSeen` leaves (Wave 19); a review that has none for them is not there, and
 * one with rows they do not see is not theirs to delete.
 */

import type { Context, Hono } from "hono";
import { ruleOf } from "../../core/ackData.js";
import { REVIEW_GONE, type NewReviewRow } from "../../core/checklist.js";
import { seesRow } from "../../core/checklistView.js";
import { cleanTarget, targetsIn } from "../../core/comments.js";
import {
  decisionElements,
  decisionInScope,
  decisionRow,
  decisionRowCheck,
  findingRow,
  indexOrNull,
  inScope,
  involvedIn,
  isReviewItem,
  listRows,
  noteRow,
  notHere,
  notInForce,
  REVIEW_LIST,
  reviewable,
  reviewChecker,
  reviewRows,
  reviewRules,
  reviewRuleState,
  reviewSummaries,
  ruleRow,
  rulesOfRow,
  scopeName,
  type ReviewItem,
} from "../../core/designReview.js";
import { inPageOrder, SHARED_ID } from "../../core/findings.js";
import type { Index } from "../../core/modelEdits.js";
import { NotFound } from "../../core/project.js";
import { mergedList, referenceSummary } from "../../core/reference.js";
import { readRules } from "../../core/rules/settings.js";
import { isObj, type Obj } from "../../core/util.js";
import { HiddenPart } from "../../core/visibleEdit.js";
import type { Workspace } from "../../core/workspace.js";
import { complianceRules } from "../../shared/compliance.js";
import { RULE_IDS, ruleDef } from "../../shared/rules.js";
import {
  canActOn,
  REVIEW_ROWS_MAX,
  type ChecklistItem,
  type CommentTarget,
  type Decision,
  type DesignReviewChoices,
  type DesignReviewCommentResponse,
  type DesignReviewResponse,
  type ObjectTarget,
  type ReferenceEntry,
} from "../../shared/types.js";
import { checklistRequests } from "../checklistRequest.js";
import { findingsRunner } from "../findingsRun.js";
import { HttpError, needStr, objBody, optStr, strList, type Ctx } from "../routeContext.js";
import { placesOf } from "../seenPlaces.js";
import { commentAuthor, NOT_IN_VERSION } from "./comments.js";

const LANDSCAPE: CommentTarget = { type: "diagram", id: "landscape" };

/** Refuse a body with a field that is not `known`. */
function onlyFields(b: Obj, known: readonly string[]): void {
  for (const k of Object.keys(b)) if (!known.includes(k)) throw new HttpError(422, `"${k}" is not a field of this request.`);
}

/** The scope a request sends: the project, or an element by ID (whether the model has it is `needScope`'s). */
function sentScope(v: unknown): ObjectTarget {
  if (isObj(v) && v.type === "project" && Object.keys(v).length === 1) return { type: "project" };
  if (isObj(v) && v.type === "element" && typeof v.id === "string" && Object.keys(v).length === 2) return { type: "element", id: v.id };
  throw new HttpError(422, 'The scope must be {"type": "project"} or {"type": "element", "id": "..."}.');
}

export function registerReviews(app: Hono, ctx: Ctx): void {
  const { checklist, comments, sel } = ctx;
  const { nameOf, list, needSeen, annotate, one, versions, needHere } = checklistRequests(ctx);
  const findings = findingsRunner(ctx);
  const own = () => readRules(sel().src.sidecar);

  /** The version shown with its index; refused when dp cannot tell its objects apart. */
  const indexed = (): { ws: Workspace; idx: Index } => {
    const ws = sel().src.workspace;
    const idx = indexOrNull(ws);
    if (!idx) throw new HttpError(409, `${SHARED_ID} Fix that before you start a design review.`);
    return { ws, idx };
  };

  /** Refuse a scope that cannot be reviewed: not the project, a software system or a container of the version shown. */
  const needScope = (idx: Index, scope: ObjectTarget): void => {
    if (scope.type === "project") return;
    if (!idx.elements.has(scope.id)) throw new HttpError(422, `There is no element "${scope.id}" in this version of the model.`);
    const kind = idx.kindOf(scope.id);
    if (kind !== "softwareSystem" && kind !== "container") throw new HttpError(422, "A design review is about the whole model, a software system or a container.");
  };

  /** The reference notes a person reads here, by slug: the project's, and those of the hub it does not have itself. */
  const library = (): Map<string, ReferenceEntry> => new Map(mergedList(ctx.reference, ctx.hubReference).flatMap((e) => (e.overridden ? [] : [[e.slug, e] as const])));

  /** The decisions of the version shown, by number; of two files with one number, the first that is in force, else the first. */
  const decisionsById = (): Map<string, Decision> => {
    const byId = new Map<string, Decision>();
    for (const d of sel().src.decisions) {
      const had = byId.get(d.id);
      if (!had || (notInForce(had) !== null && notInForce(d) === null)) byId.set(d.id, d);
    }
    return byId;
  };

  /** The rows for decisions; refused when one is not there, not in force or not about the scope. */
  const decisionRows = (ids: readonly string[], ws: Workspace, idx: Index, scope: ObjectTarget): NewReviewRow[] => {
    const byId = decisionsById();
    return ids.map((id) => {
      const d = byId.get(id);
      if (!d) throw new HttpError(409, `The decision "${id}" is not in this version of the model any more. Load the choices again.`);
      if (notInForce(d) !== null) throw new HttpError(409, `This decision is not accepted, or its file cannot be read: ${d.title}. Load the choices again.`);
      if (!decisionInScope(ws, idx, scope, d)) throw new HttpError(422, `This decision is not about the part you want to review: ${d.title}.`);
      const elements = decisionElements(ws, idx, d);
      return { ...decisionRow(d), ...(elements.length ? { elements } : {}) };
    });
  };

  /**
   * For a person with a rule: whether they would see this row of a review of the version shown. One they would not (a hidden decision has the
   * same number) is not offered, and is refused before anything is stored: a review without a row for them is not there. Null: they see all.
   */
  const seesNew = (scope: ObjectTarget): ((row: NewReviewRow) => boolean) | null => {
    const places = placesOf(ctx);
    const { ref } = sel();
    if (!places || ref.startsWith("ref:")) return null;
    const draft = ref.startsWith("draft:") ? { id: ctx.draftId(ref) } : undefined;
    return ({ text, target, from, elements }) => seesRow({ text, target, review: { scope, draft, from, elements: elements && [...elements] } }, places);
  };

  /** Whether dp cannot read the file of a comment thread, as the folder is now. */
  const unreadable = (): ((thread: string) => boolean) => {
    const names = new Set(comments.problems().map((p) => p.file.slice(p.file.lastIndexOf("/") + 1)));
    return (thread) => names.has(`${thread}.json`);
  };

  /** A review as the version shown sees it. `first`: a finding the request is about. */
  const answer = (c: Context, id: string, first?: string): DesignReviewResponse => {
    const items = list();
    const rows = items.filter((i): i is ReviewItem => isReviewItem(i) && i.review.id === id);
    const [review] = reviewSummaries(rows, versions());
    if (!review) throw new NotFound(REVIEW_GONE);
    const { where, scope, draft } = review;

    const notes = library();
    const noteOf = (slug: string) => notes.get(slug);
    const rowIds = new Set(rows.map((r) => r.id));
    const followUps = new Map<string, ChecklistItem[]>();
    for (const i of annotate(items.filter((i) => i.followUpOf !== undefined && rowIds.has(i.followUpOf)))) {
      const of = i.followUpOf ?? "";
      followUps.set(of, [...(followUps.get(of) ?? []), i]);
    }
    const linked = rows.some((r) => r.comment);
    const threads = new Map(linked ? comments.list().map((t) => [t.id, t] as const) : []);
    const isUnreadable = linked ? unreadable() : () => false;
    // A thread whose file cannot be read is not gone; whether it is resolved is not known.
    const threadOf = (thread: string) => threads.get(thread) ?? (isUnreadable(thread) ? { id: thread, status: "open" as const } : undefined);
    const decisions = decisionsById();
    const decisionOf = (decision: string) => decisions.get(decision);
    const facts = { noteOf, threadOf, decisionOf, followUps };

    // In another version than its own, what dp says and what is missing would be about the wrong model, and a number can be another decision's.
    if (where !== "here") return { review, rows: reviewRows(rows, { ...facts, decisionOf: () => undefined }, () => notHere(where, draft)) };
    const settings = own();
    // A decision that is not in force asks for no rule.
    const inForce = (decision: string) => {
      const d = decisions.get(decision);
      return d && notInForce(d) === null ? d : undefined;
    };
    const needed = new Map(rows.map((r) => [r.id, rulesOfRow(r.review.from, noteOf, inForce)] as const));
    const whole = findings(c, { first, rules: reviewRules(settings, [...needed.values()].flat()) });
    // What dp says is in words of the version the person sees.
    const { src, sight } = sel();
    const run = sight ? { run: whole.run, workspace: src.workspace, index: indexOrNull(src.workspace), inPart: true } : whole;
    const check = reviewChecker({ ...run, own: settings }, scope);
    const dp = ({ id: row, review: { from } }: ReviewItem) => {
      const rules = needed.get(row) ?? [];
      return from.type === "decision" ? decisionRowCheck(check, run, from, rules, decisions.get(from.id)) : check(from, rules);
    };
    return { review, rows: reviewRows(annotate(rows).filter(isReviewItem), facts, dp) };
  };

  app.get("/api/reviews/choices", (c) => {
    const { ws, idx } = indexed();
    const id = c.req.query("scope");
    const scope: ObjectTarget = id === undefined ? { type: "project" } : { type: "element", id };
    needScope(idx, scope);
    const settings = own();
    const found = findings(c);
    const sees = seesNew(scope);
    const open = inPageOrder(found.run, found).filter(
      (i) => !i.finding.acknowledged && reviewable(i.finding.rule) && inScope(ws, idx, scope, i.finding.target, involvedIn(i)) && (!sees || sees(findingRow(ws, idx, i.finding))),
    );
    return c.json({
      scope,
      name: scopeName(idx, scope).name,
      list: REVIEW_LIST.map(({ key, topic, text }) => ({ key, topic, text })),
      notes: [...library().values()].map(referenceSummary).map(({ slug, title, kind, check, summary, scope }) => ({ slug, title, kind, check, summary, scope })),
      findings: open.slice(0, REVIEW_ROWS_MAX).map(({ finding: { id, rule, title, severity } }) => ({ id, rule, title, severity })),
      moreFindings: Math.max(0, open.length - REVIEW_ROWS_MAX),
      rules: RULE_IDS.filter(reviewable).map((rule) => ({ id: rule, title: ruleDef(rule).title, text: ruleRow(rule).text, state: reviewRuleState(settings, rule) })),
      decisions: [...decisionsById().values()]
        .filter((d) => notInForce(d) === null && decisionInScope(ws, idx, scope, d) && (!sees || sees(decisionRow(d))))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map((d) => ({ id: d.id, title: d.title, text: decisionRow(d).text, rules: complianceRules(d.compliance) })),
    } satisfies DesignReviewChoices);
  });

  /** The rows for findings, each as it is now; refused when one is not open, not in the scope or could not be looked at again. */
  const findingRows = (c: Context, ids: readonly string[], ws: Workspace, idx: Index, scope: ObjectTarget): NewReviewRow[] => {
    const [first] = ids;
    if (first === undefined) return [];
    const { run } = findings(c, { first });
    const byId = new Map(run.items.map((i) => [i.finding.id, i] as const));
    return ids.map((id) => {
      const item = byId.get(id);
      if (!item) {
        const unchecked = run.notChecked.find((n) => n.rules.includes(ruleOf(id)));
        if (unchecked) throw new HttpError(409, `dp could not look at one of the findings again, so the review was not started. ${unchecked.reason}`);
        throw new HttpError(409, "One of the findings is gone: it was fixed, its rule was switched off, or the model or the code changed. Load the choices again.");
      }
      const { finding } = item;
      if (!reviewable(finding.rule)) throw new HttpError(422, `This finding cannot be a row of a design review: ${finding.title}.`);
      if (finding.acknowledged) throw new HttpError(409, `This finding is acknowledged: ${finding.title}. Load the choices again.`);
      if (!inScope(ws, idx, scope, finding.target, involvedIn(item))) throw new HttpError(422, `This finding is not about the part you want to review: ${finding.title}.`);
      return findingRow(ws, idx, finding);
    });
  };

  app.post("/api/reviews", async (c) => {
    const b = await objBody(c);
    const { ref } = sel();
    if (ref.startsWith("ref:")) throw new HttpError(409, "A git version cannot be reviewed. Open the main model or a draft.");
    onlyFields(b, ["scope", "list", "notes", "findings", "rules", "decisions"]);
    const scope = sentScope(b.scope);
    if (b.list !== undefined && typeof b.list !== "boolean") throw new HttpError(422, '"list" must be true or false.');
    /** The IDs under `key`, each once. */
    const ids = (key: string): string[] => (b[key] === undefined ? [] : [...new Set(strList(b[key], `"${key}"`))]);
    const picked = { notes: ids("notes"), findings: ids("findings"), rules: ids("rules"), decisions: ids("decisions") };
    const count = (b.list ? REVIEW_LIST.length : 0) + picked.notes.length + picked.decisions.length + picked.findings.length + picked.rules.length;
    if (!count) throw new HttpError(422, "Choose at least one thing to look for.");
    if (count > REVIEW_ROWS_MAX) throw new HttpError(422, `A design review can have at most ${REVIEW_ROWS_MAX} rows, and this one would have ${count}. Choose fewer, or review one part at a time.`);

    const { ws, idx } = indexed();
    needScope(idx, scope);
    const notes = library();
    const rows: NewReviewRow[] = [
      ...(b.list ? listRows() : []),
      ...picked.notes.map((slug) => {
        const note = notes.get(slug);
        if (!note) throw new HttpError(409, `The reference note "${slug}" is not in the library any more. Load the choices again.`);
        return noteRow(note);
      }),
      ...decisionRows(picked.decisions, ws, idx, scope),
      ...findingRows(c, picked.findings, ws, idx, scope),
      ...picked.rules.map((rule) => {
        if (!reviewable(rule)) throw new HttpError(422, `"${rule}" is not a rule a design review can ask about.`);
        return ruleRow(rule);
      }),
    ];
    const sees = seesNew(scope);
    if (sees && !rows.every(sees)) throw new HiddenPart();
    const draftId = ref.startsWith("draft:") ? ctx.draftId(ref) : null;
    const draft = draftId === null ? undefined : { id: draftId, title: ctx.drafts.info(draftId).title };
    const [made] = checklist.addReview(rows, { scope, draft, author: nameOf(c), inPart: sel().sight !== null });
    return c.json(answer(c, made?.review?.id ?? "", picked.findings[0]));
  });

  app.get("/api/reviews/:id", (c) => c.json(answer(c, c.req.param("id"))));

  app.delete("/api/reviews/:id", (c) => {
    const id = c.req.param("id");
    if (sel().sight) {
      const rowsOf = (items: ChecklistItem[]): number => items.filter((i) => i.review?.id === id).length;
      const mine = rowsOf(list());
      if (!mine) throw new NotFound(REVIEW_GONE);
      if (mine < rowsOf(checklist.list())) throw new HiddenPart();
    }
    checklist.removeReview(id);
    return ctx.ok(c);
  });

  /** The row a request turns into something else: of a review that can be changed here, and with a verdict that leaves something to act on. */
  const actOn = (id: string, what: string): ReviewItem => {
    needSeen(id);
    const row = checklist.row(id);
    needHere(row);
    if (!canActOn(row.verdict)) {
      throw new HttpError(
        422,
        row.verdict === undefined ? `Give the row a verdict first: only an answered row can be ${what}.` : `A row with the verdict "Not found" cannot be ${what}: there is nothing to act on.`,
      );
    }
    return row;
  };

  app.post("/api/checklist/:id/follow-up", async (c) => {
    const b = await objBody(c);
    onlyFields(b, ["text"]);
    const row = actOn(c.req.param("id"), "followed up");
    if (sel().sight) {
      // One somebody put on a hidden part since: the store's refusal would quote it.
      const isOpen = (i: ChecklistItem): boolean => i.followUpOf === row.id && i.status === "open";
      if (checklist.list().some(isOpen) && !list().some(isOpen)) throw new HiddenPart();
    }
    return c.json(one(checklist.followUp(row.id, needStr(b, "text"), nameOf(c))));
  });

  app.post("/api/checklist/:id/comment", async (c) => {
    const b = await objBody(c);
    onlyFields(b, ["text", "kind", "target", "author"]);
    const author = commentAuthor(ctx, c, optStr(b, "author"));
    const row = actOn(c.req.param("id"), "turned into a comment");
    if (row.comment && (comments.get(row.comment) || unreadable()(row.comment))) throw new HttpError(409, "This row was turned into a comment already. Reply there, or delete that comment first.");
    const here = targetsIn(sel().src.workspace);
    const { scope } = row.review;
    const about = [row.target, scope.type === "project" ? undefined : scope].find((t) => t && here(t)) ?? LANDSCAPE;
    const target = b.target === undefined || b.target === null ? about : cleanTarget(b.target);
    if (!here(target)) throw new HttpError(422, NOT_IN_VERSION);
    const thread = comments.add({ kind: b.kind, target, text: b.text, author });
    let item: ChecklistItem;
    try {
      item = checklist.linkComment(row.id, thread.id);
    } catch (e) {
      // Half of it is none: a thread its row does not know would be made a second time.
      try {
        comments.remove(thread.id);
      } catch {
        /* the first error says what is wrong */
      }
      throw e;
    }
    return c.json({ item: one(item), thread } satisfies DesignReviewCommentResponse);
  });
}
