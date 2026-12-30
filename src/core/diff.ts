/**
 * What changed between two versions of a model: elements, relationships, flows, decisions, sticky notes, acknowledgements
 * and settings, each added / changed / removed, with the fields that differ. Objects are matched by ID (IDs do
 * not change on rename or move). An element moved to another parent is "changed", with a "parent"
 * field (old and new parent by name). The files attached to a diagram (`dp.attachments` on its view, Wave 16a) are a
 * setting of kind "diagram" with the field Attachments; other changes to a diagram's view are not reported. An
 * acknowledgement of a finding (`dp.acks`, ackData.ts) is a change of its own: the object that holds it is not changed by it. So is a
 * mark that something of a contract was checked (`dp.contract.seen`, contractData.ts).
 * The rules settings (rulesData.ts) are settings of kind "rules", one per preset and per rule, with before and after in words.
 * Who set a rating, and when, is in no change set and on no ghost (MOD-14): a change set goes to the change list, to History, to
 * `dp diff` and to BMO. An element that differs in that alone says so (`ratingsSetAgain`).
 *
 * Fields are compared on the summaries the UI shows (`elementSummary`, `relationshipSummary`),
 * so a change is reported in the same terms the property panel uses. Positions, sizes, line
 * shapes and styles are counted as layout changes only.
 */

import { ruleOf, type StoredAck } from "./ackData.js";
import type { StoredMark } from "./contractData.js";
import { asSource, expandPaths, importsAmong, type CodeInput } from "./codeMap.js";
import { readFiles, sha1, type CodeSource } from "./codeFiles.js";
import { diagram as staticDiagram, drawnInMap, findView, homeKey, keyFor, keyIsValid, parseKey, titleOf, validRef } from "./diagrams.js";
import { flowDiagram, listFlows } from "./flows.js";
import { ImportReader } from "./importReader.js";
import { attachmentsOf, buildIndex, CODE_KEY, elementSummary, getJson, pathsCover, relationshipSummary, type Index } from "./modelEdits.js";
import type { Sidecar } from "./designPerspectivesFile.js";
import { canon, comparedRatings, flatten, isLayoutUnit, onlyRatersDiffer, PROJECT_HOLDER, sameUnit, stickyExcerpt, unitLabel, type Unit, type Units } from "./modelUnits.js";
import type { StoredSticky } from "./stickyData.js";
import { diffRoles, presetRoles, roleChangeText } from "./roles.js";
import { moreOf, paramsOf, readOverride, readRules, takeApart } from "./rulesData.js";
import type { RoleDef } from "../shared/permissions.js";
import { isObj, type Obj } from "./util.js";
import type { Workspace } from "./workspace.js";
import { SAME_STARS, withoutPerson } from "../shared/characteristics.js";
import { contractWords } from "../shared/contractText.js";
import { canChangeSeverity, canSwitch, fittingParam, isRuleId, PRESET_IDS, RULE_IDS, ruleDef, ruleState, ruleTitle, type RuleOverride, type RuleParam, type RulesSettings } from "../shared/rules.js";
import type { ChangeSet, CodeChange, Decision, Diagram, DiagramEdge, FieldChange, FindingSeverity, Flow, ObjectChange } from "../shared/types.js";

/** The code each version reads; `planned`: files a draft plans to edit (reported even if no object maps them). */
export interface CodePair {
  before: CodeSource;
  after: CodeSource;
  planned?: string[];
}

export interface Snapshot {
  workspace: Workspace;
  sidecar: Sidecar;
  /** Decision records (none when left out). */
  decisions?: Decision[];
  /**
   * The role definitions of `architecture/roles.json` in this version (null: no such file, which means the presets).
   * Compared only when both versions give them (History, `dp diff`): drafts never carry roles, so a draft's changes,
   * its merge and its apply never include a role.
   */
  roles?: RoleDef[] | null;
}

/** The roles a snapshot gives for the diff: its roles.json, or the presets when it has none. */
const rolesOf = (s: Snapshot): RoleDef[] => s.roles ?? presetRoles();

const ELEMENT_FIELDS: [string, string][] = [
  ["name", "Name"],
  ["description", "Description"],
  ["technologies", "Technology"],
  ["external", "External"],
  ["url", "URL"],
  ["runUrl", "Address it runs at"],
  ["otelService", "Service name in traces"],
  ["owner", "Owner"],
  ["archType", "Symbol"],
  ["tags", "Tags"],
  ["links", "Links"],
  ["attachments", "Attachments"],
  ["notes", "Notes"],
  ["details", "Details"],
  ["tradeoffs", "Tradeoffs"],
  ["usage", "Usage"],
  ["sensitive", "Sensitive information"],
  ["characteristics", "Characteristics"],
  ["cost", "Cost"],
  ["codePaths", "Code"],
  ["keyCode", "Key code"],
  ["catalogId", "Shared catalog"],
  ["data", "Data"],
];

const RELATIONSHIP_FIELDS: [string, string][] = [
  ["description", "Description"],
  ["sourceId", "From"],
  ["destinationId", "To"],
  ["technologies", "Technology"],
  ["condition", "Condition"],
  ["kind", "Connector kind"],
  ["notes", "Notes"],
  ["attachments", "Attachments"],
  ["sensitive", "Sensitive information"],
  ["stages", "Stages"],
  ["example", "Example data"],
  ["format", "Data format"],
  ["endpoints", "Endpoints"],
  ["contracts", "Contracts"],
  ["codePaths", "Code"],
  ["codeFrom", "Leaves from file"],
  ["codeTo", "Arrives at file"],
  ["dataAccess", "Data access"],
];

const DECISION_FIELDS: [keyof Decision, string][] = [
  ["title", "Title"],
  ["status", "Status"],
  ["kind", "Kind"],
  ["date", "Date"],
  ["deciders", "Decided by"],
  ["affects", "About"],
  ["supersedes", "Replaces"],
  ["tags", "Tags"],
  ["reviewBy", "Review by"],
  ["decideBy", "Decide by"],
  ["expires", "Expires"],
  ["appliesTo", "Applies to"],
  ["context", "Context"],
  ["decision", "Decision"],
  ["alternatives", "Alternatives"],
  ["consequences", "Consequences"],
  ["compliance", "Compliance"],
  ["links", "Links"],
  ["attachments", "Attachments"],
  ["assumptions", "Assumptions"],
  ["impacts", "Expected impact"],
  ["proposedBy", "Proposed by"],
  ["triggers", "Revisit triggers"],
];

const FLOW_FIELDS: [string, string][] = [
  ["title", "Name"],
  ["variant", "Variant"],
  ["variantOf", "Variant group"],
  ["description", "Description"],
  ["steps", "Steps"],
  ["attachments", "Attachments"],
];

const ATTACHMENTS_FIELD = "attachments";

function fieldChanges(a: Record<string, unknown>, b: Record<string, unknown>, fields: [string, string][]): FieldChange[] {
  const out: FieldChange[] = [];
  for (const [field, label] of fields) {
    if (canon(a[field]) !== canon(b[field])) out.push({ field, label, before: a[field] ?? null, after: b[field] ?? null });
  }
  return out;
}

/** The value names of a stored tag group, for the Values field. */
const tagValueNames = (values: unknown): string[] => (Array.isArray(values) ? values.map((v) => String((v as { name?: unknown } | null)?.name ?? "")) : []);

const OTHER: FieldChange = { field: "other", label: "Other data", before: null, after: null };
/** The stars of an element are the same ones, set again: only who and when differ, which a diff does not name. */
const SET_AGAIN: FieldChange = { field: "ratingsSetAgain", label: "Characteristics", before: null, after: SAME_STARS };

/** An element as it is compared: its summary, with rating rows that do not say who set them and when, in one order. */
function comparedElement(idx: Index, id: string): Record<string, unknown> {
  const summary = elementSummary(idx, id);
  return { ...summary, characteristics: comparedRatings(summary.characteristics) };
}

/** A decision as it is compared: an `impacts:` that is no list shows as it is written, so a change of it has a name. */
const comparedDecision = (d: Decision): Record<string, unknown> => ({ ...d, impacts: d.impactsRaw ?? d.impacts });

/** The names of the fields that differ between two versions of a decision. */
export const decisionFieldLabels = (a: Decision, b: Decision): string[] => fieldChanges(comparedDecision(a), comparedDecision(b), DECISION_FIELDS).map((f) => f.label);

/** Compare `before` (e.g. a draft's base) with `after` (the draft). */
export function diffModels(before: Snapshot, after: Snapshot, against: string, code?: CodePair): ChangeSet {
  const withRoles = before.roles !== undefined && after.roles !== undefined;
  const ua = flatten(before.workspace, before.sidecar, before.decisions, withRoles ? rolesOf(before) : undefined, { toCompare: true });
  const ub = flatten(after.workspace, after.sidecar, after.decisions, withRoles ? rolesOf(after) : undefined, { toCompare: true });
  const ia = buildIndex(before.workspace);
  const ib = buildIndex(after.workspace);
  const drawnA = lazy(() => drawnInMap(ia));
  const drawnB = lazy(() => drawnInMap(ib));

  const elements: ObjectChange[] = [];
  const relationships: ObjectChange[] = [];
  const flows: ObjectChange[] = [];
  const decisions: ObjectChange[] = [];
  const settings: ObjectChange[] = [];
  const stickies: ObjectChange[] = [];
  const acks: ObjectChange[] = [];
  const marks: ObjectChange[] = [];
  let layout = 0;

  // Elements, in the order of the newer version, then removed ones.
  for (const id of ordered(ia.elements, ib.elements)) {
    const inA = ia.elements.has(id);
    const inB = ib.elements.has(id);
    if (inA && inB) {
      const [va, vb] = [ua.get(`el:${id}`), ub.get(`el:${id}`)];
      if (sameUnit(va, vb)) continue;
      const sa = comparedElement(ia, id);
      const sb = comparedElement(ib, id);
      const fields = fieldChanges(sa, sb, ELEMENT_FIELDS);
      const pa = ia.parentOf(id);
      const pb = ib.parentOf(id);
      if (pa !== pb) fields.unshift({ field: "parent", label: "Parent", before: pa ? ia.el(pa).name : null, after: pb ? ib.el(pb).name : null });
      elements.push(objChange("element", ib.kindOf(id), id, String(sb.name), "changed", fields.length ? fields : [onlyRatersDiffer(va, vb) ? SET_AGAIN : OTHER], homeKey(ib, id)));
    } else {
      const idx = inB ? ib : ia;
      elements.push(objChange("element", idx.kindOf(id), id, idx.el(id).name, inB ? "added" : "removed", [], homeKey(idx, id)));
    }
  }

  for (const id of ordered(ia.relationships, ib.relationships)) {
    const inA = ia.relationships.has(id);
    const inB = ib.relationships.has(id);
    if (inA && inB) {
      if (sameUnit(ua.get(`rel:${id}`), ub.get(`rel:${id}`))) continue;
      const sa = relationshipSummary(ia.rel(id)) as unknown as Record<string, unknown>;
      const sb = relationshipSummary(ib.rel(id)) as unknown as Record<string, unknown>;
      const fields = fieldChanges(sa, sb, RELATIONSHIP_FIELDS);
      relationships.push(objChange("relationship", "relationship", id, relName(ib, id), "changed", fields.length ? fields : [OTHER], drawnB().get(id) ?? null));
    } else {
      const idx = inB ? ib : ia;
      relationships.push(objChange("relationship", "relationship", id, relName(idx, id), inB ? "added" : "removed", [], (inB ? drawnB() : drawnA()).get(id) ?? null));
    }
  }

  const fa = new Map(listFlows(before.workspace).map((f) => [f.key, f]));
  const fb = new Map(listFlows(after.workspace).map((f) => [f.key, f]));
  for (const key of ordered(fa, fb)) {
    const a = fa.get(key);
    const b = fb.get(key);
    if (a && b) {
      if (sameUnit(ua.get(`view:${key}`), ub.get(`view:${key}`))) continue;
      const fields = fieldChanges(flowData(a, before.workspace), flowData(b, after.workspace), FLOW_FIELDS);
      flows.push(objChange("flow", "flow", key, b.title, "changed", fields.length ? fields : [OTHER], key));
    } else {
      const f = (b ?? a)!;
      flows.push(objChange("flow", "flow", key, f.title, b ? "added" : "removed", [], b ? key : null));
    }
  }

  // Everything else: settings (tag groups, lenses, characteristics, cost, workspace name, ...)
  // and layout. Elements, relationships and views are covered above.
  let rulesSeen = false;
  for (const key of ordered(ua, ub)) {
    const a = ua.get(key);
    const b = ub.get(key);
    if (sameUnit(a, b)) continue;
    const u = (b ?? a)!;
    if (u.t === "preset" || u.t === "rule" || (u.t === "sc" && u.k === "rules")) {
      // Compared once, through the one reading of them, whatever form each version has them in.
      if (!rulesSeen) for (const c of rulesChanges(before.sidecar, after.sidecar)) settings.push(c);
      rulesSeen = true;
      continue;
    }
    if (isLayoutUnit(u)) {
      layout++;
      continue;
    }
    if (u.t === "dec") {
      const da = a?.t === "dec" ? a.v : null;
      const db = b?.t === "dec" ? b.v : null;
      const d = (db ?? da)!;
      const fields = da && db && da.error === undefined && db.error === undefined ? fieldChanges(comparedDecision(da), comparedDecision(db), DECISION_FIELDS) : [];
      if (da && db && !fields.length) fields.push(OTHER);
      decisions.push(objChange("decision", d.kind, d.id, `${d.id} ${d.title}`, !da ? "added" : !db ? "removed" : "changed", fields, null));
      continue;
    }
    if (u.t === "role") {
      // A role: its change in plain words ("Role Engineer gains draft.apply"), the details as fields.
      const ra = a?.t === "role" ? a.v : null;
      const rb = b?.t === "role" ? b.v : null;
      const ch = diffRoles(ra ? [ra] : [], rb ? [rb] : []).roles[0];
      if (!ch) continue;
      const fields: FieldChange[] = [];
      if (ra && rb) {
        if (ch.renamed) fields.push({ field: "name", label: "Name", before: ra.name, after: rb.name });
        if (ch.gained.length || ch.lost.length) fields.push({ field: "permissions", label: "Permissions", before: ra.permissions, after: rb.permissions });
        if (ch.defaultLens) fields.push({ field: "defaultLens", label: "Default lens", before: ra.defaultLens, after: rb.defaultLens });
        if (ch.cannotSee) fields.push({ field: "cannotSee", label: "Cannot see", before: ra.cannotSee, after: rb.cannotSee });
      }
      settings.push(objChange("setting", "role", key, roleChangeText(ch), !a ? "added" : !b ? "removed" : "changed", fields, null));
      continue;
    }
    if (u.t === "tg") {
      // A tag group: its description and its values as fields; another key that differs is "Other data".
      const ga = a?.t === "tg" ? a.v : null;
      const gb = b?.t === "tg" ? b.v : null;
      const fields: FieldChange[] = [];
      if (ga && gb) {
        if (canon(ga.description) !== canon(gb.description)) fields.push({ field: "description", label: "Description", before: ga.description ?? null, after: gb.description ?? null });
        if (canon(ga.values) !== canon(gb.values)) fields.push({ field: "values", label: "Values", before: tagValueNames(ga.values), after: tagValueNames(gb.values) });
        if (!fields.length) fields.push(OTHER);
      }
      settings.push(objChange("setting", settingKind(u), key, unitLabel(u), !a ? "added" : !b ? "removed" : "changed", fields, null));
      continue;
    }
    if (u.t === "pin") {
      // Named by the title that the diagram has in the version with the pin.
      const { ws, idx, flows: titled } = b ? { ws: after.workspace, idx: ib, flows: fb } : { ws: before.workspace, idx: ia, flows: fa };
      const name = `Pinned diagram: ${titled.get(u.diagram)?.title ?? diagramName(ws, idx, u.diagram)}`;
      settings.push(objChange("setting", settingKind(u), key, name, b ? "added" : "removed", [], b && keyIsValid(ws, idx, u.diagram) ? u.diagram : null));
      continue;
    }
    if (u.t === "stk") {
      const sa = a?.t === "stk" ? a.v : null;
      const sb = b?.t === "stk" ? b.v : null;
      stickies.push(stickyChange(u.view, sa, sb, ia, ib, before.workspace, after.workspace));
      continue;
    }
    if (u.t === "ack") {
      const aa = a?.t === "ack" ? a.v : null;
      const ab = b?.t === "ack" ? b.v : null;
      acks.push(ackChange(u.holder, aa, ab, ab ? { idx: ib, ws: after.workspace, drawn: drawnB } : { idx: ia, ws: before.workspace, drawn: drawnA }));
      continue;
    }
    if (u.t === "seen") {
      const ma = a?.t === "seen" ? a.v : null;
      const mb = b?.t === "seen" ? b.v : null;
      marks.push(markChange(key, u.rel, ma, mb, mb ? { idx: ib, drawn: drawnB } : { idx: ia, drawn: drawnA }));
      continue;
    }
    if (u.t === "view" && u.mode !== "flow") {
      // A diagram's view: only the files attached to the diagram are reported (a side without the view has none).
      const fa = attachmentsOf(a?.t === "view" ? (a.v as { properties?: Record<string, string> }) : null);
      const fb = attachmentsOf(b?.t === "view" ? (b.v as { properties?: Record<string, string> }) : null);
      if (canon(fa) === canon(fb)) continue;
      const viewKey = String(u.v.key);
      const shownIn = b ? { idx: ib, ws: after.workspace } : { idx: ia, ws: before.workspace };
      const r = parseKey(viewKey);
      const home = b && r && validRef(ib, r) ? viewKey : null;
      settings.push(
        objChange(
          "setting",
          "diagram",
          key,
          `Diagram "${diagramName(shownIn.ws, shownIn.idx, viewKey)}"`,
          "changed",
          [{ field: ATTACHMENTS_FIELD, label: "Attachments", before: fa, after: fb }],
          home,
        ),
      );
      continue;
    }
    if (u.t === "el" || u.t === "rel" || u.t === "view" || u.t === "vrel") continue;
    settings.push(objChange("setting", settingKind(u), key, unitLabel(u), !a ? "added" : !b ? "removed" : "changed", [], null));
  }

  // Ancestors of changed things show "changed inside" on higher-level diagrams.
  const touched = new Set(elements.map((e) => e.id));
  const inner = new Set<string>();
  const markAbove = (idx: Index, id: string, self: boolean) => {
    if (!idx.elements.has(id)) return;
    for (const anc of idx.ancestors(id).slice(self ? 0 : 1)) if (!touched.has(anc)) inner.add(anc);
  };
  for (const e of elements) {
    markAbove(e.change === "removed" ? ia : ib, e.id, false);
    if (e.fields.some((f) => f.field === "parent")) markAbove(ia, e.id, false); // where it moved from
  }
  for (const r of relationships) {
    const idx = r.change === "removed" ? ia : ib;
    const rel = idx.relationships.get(r.id)!;
    markAbove(idx, rel.sourceId, false);
    markAbove(idx, rel.destinationId, false);
  }

  const codeChanges = code && code.before.hasRoot && code.after.hasRoot ? diffCode(ia, ib, code) : [];
  for (const cc of codeChanges) {
    if (cc.ownerType === "element") markAbove(ib.elements.has(cc.ownerId) ? ib : ia, cc.ownerId, true);
    else if (cc.ownerType === "relationship") {
      const idx = ib.relationships.has(cc.ownerId) ? ib : ia;
      const rel = idx.relationships.get(cc.ownerId)!;
      markAbove(idx, rel.sourceId, false);
      markAbove(idx, rel.destinationId, false);
    }
  }

  const all = [...elements, ...relationships, ...flows, ...decisions, ...settings, ...stickies, ...acks, ...marks];
  const count = (c: string) => all.filter((x) => x.change === c).length;
  const codeFiles = new Set(codeChanges.flatMap((c) => c.files.filter((f) => !f.mapping || f.edited).map((f) => f.path)));
  return {
    against,
    elements,
    relationships,
    flows,
    decisions,
    settings,
    stickies,
    acks,
    marks,
    inner: [...inner].filter((id) => ib.elements.has(id)),
    code: codeChanges,
    summary: { added: count("added"), changed: count("changed"), removed: count("removed"), layout, code: codeFiles.size },
  };
}

function objChange(type: ObjectChange["type"], kind: string, id: string, name: string, change: ObjectChange["change"], fields: FieldChange[], homeKeyValue: string | null): ObjectChange {
  return { id, type, kind, name, change, fields, homeKey: homeKeyValue };
}

/** A sticky note added, changed or removed. Fields: Text, Position (canvas units; an offset when stuck to an object)
 *  and Stuck to (the object's name, or "the diagram"), so a note freed from a deleted box reads "Payments → the diagram". */
function stickyChange(view: string, a: StoredSticky | null, b: StoredSticky | null, ia: Index, ib: Index, wa: Workspace, wb: Workspace): ObjectChange {
  const s = (b ?? a)!;
  const fields: FieldChange[] = [];
  if (a && b) {
    if (a.text !== b.text) fields.push({ field: "text", label: "Text", before: a.text, after: b.text });
    if (a.x !== b.x || a.y !== b.y) fields.push({ field: "position", label: "Position", before: { x: a.x, y: a.y }, after: { x: b.x, y: b.y } });
    if (a.on !== b.on) fields.push({ field: "on", label: "Stuck to", before: stuckTo(ia, a.on), after: stuckTo(ib, b.on) });
    if (!fields.length) fields.push(OTHER);
  }
  const shownIn = b ? { idx: ib, ws: wb } : { idx: ia, ws: wa };
  return objChange("sticky", "sticky", s.id, `Sticky note "${stickyExcerpt(s.text)}" on ${diagramName(shownIn.ws, shownIn.idx, view)}`, !a ? "added" : !b ? "removed" : "changed", fields, view);
}

/**
 * An acknowledgement of a finding added, changed or removed, named by the rule and the object that holds it (in the version
 * where it is). A changed one has the fields that differ: Reason, By and Date. An added or removed one has its Reason as a
 * field too, on the side where it is: what was said is what a reader of the change must judge.
 */
function ackChange(holder: string, a: StoredAck | null, b: StoredAck | null, at: { idx: Index; ws: Workspace; drawn: () => Map<string, string> }): ObjectChange {
  const ack = (b ?? a)!;
  const fields: FieldChange[] = [];
  if (a?.reason !== b?.reason) fields.push({ field: "reason", label: "Reason", before: a?.reason ?? null, after: b?.reason ?? null });
  if (a && b) {
    if (a.by !== b.by) fields.push({ field: "by", label: "By", before: a.by ?? null, after: b.by ?? null });
    if (a.date !== b.date) fields.push({ field: "date", label: "Date", before: a.date, after: b.date });
    if (!fields.length) fields.push(OTHER);
  }
  const id = holder.slice(holder.indexOf(":") + 1);
  let on = "the project";
  let home: string | null = null;
  if (holder.startsWith("el:")) {
    on = `"${at.idx.elements.get(id)?.name ?? id}"`;
    home = at.idx.elements.has(id) ? homeKey(at.idx, id) : null;
  } else if (holder.startsWith("rel:")) {
    on = `"${at.idx.relationships.has(id) ? relName(at.idx, id) : id}"`;
    home = at.drawn().get(id) ?? null;
  } else if (holder !== PROJECT_HOLDER) {
    on = diagramName(at.ws, at.idx, id);
    home = id;
  }
  return objChange("acknowledgement", "acknowledgement", ack.finding, `Acknowledgement of "${ruleTitle(ruleOf(ack.finding))}" on ${on}`, !a ? "added" : !b ? "removed" : "changed", fields, home);
}

/**
 * A mark that something of a contract was checked, added, changed or removed, named by what was checked and the relationship (in the
 * version where it is). Its ID is the unit key. A changed one was made again: the fields that differ are Content (what the contract said
 * then, which only its fingerprint tells), By and Date. An added or removed one has its Date, on the side where it is.
 */
function markChange(key: string, rel: string, a: StoredMark | null, b: StoredMark | null, at: { idx: Index; drawn: () => Map<string, string> }): ObjectChange {
  const fields: FieldChange[] = [];
  if (a && b) {
    if (a.hash !== b.hash) fields.push({ field: "content", label: "Content", before: null, after: null });
    if (a.by !== b.by) fields.push({ field: "by", label: "By", before: a.by ?? null, after: b.by ?? null });
  }
  if (a?.date !== b?.date) fields.push({ field: "date", label: "Date", before: a?.date ?? null, after: b?.date ?? null });
  if (a && b && !fields.length) fields.push(OTHER);
  const on = at.idx.relationships.has(rel) ? relName(at.idx, rel) : rel;
  return objChange("mark", "mark", key, `Contract check of ${contractWords((b ?? a)!)} on "${on}"`, !a ? "added" : !b ? "removed" : "changed", fields, at.drawn().get(rel) ?? null);
}

const SERIOUS: Readonly<Record<FindingSeverity, string>> = { error: "Problem", warning: "Warning", info: "Suggestion" };

/**
 * What changed of the rules settings: each preset switched on or off, and each rule of which something was changed, in the order
 * of the table, then what this dp does not know. A value that is not stored shows as the default it means. What cannot be said in
 * words (a newer dp's, or a typing slip) is "Other data": of its rule, or of the settings when it is of no rule.
 */
function rulesChanges(a: Sidecar, b: Sidecar): ObjectChange[] {
  const change = (id: string, u: Unit, fields: FieldChange[]) => objChange("setting", "rules", id, unitLabel(u), "changed", fields, null);
  const out: ObjectChange[] = [];
  const sa = readRules(a);
  const sb = readRules(b);
  // As sets: a file can name any number of presets.
  const [wereOn, areOn] = [new Set(sa.presets), new Set(sb.presets)];
  const onOff = (on: ReadonlySet<string>, id: string) => (on.has(id) ? "On" : "Off");
  for (const id of new Set([...PRESET_IDS, ...areOn, ...wereOn])) {
    const [before, after] = [onOff(wereOn, id), onOff(areOn, id)];
    if (before !== after) out.push(change(`preset:${id}`, { t: "preset", id, v: after === "On" }, [{ ...ON_OR_OFF, before, after }]));
  }
  const [pa, pb] = [takeApart(a), takeApart(b)];
  const [oa, ob] = [pa.overrides, pb.overrides];
  const changed = new Set([...ob.keys(), ...oa.keys()].filter((id) => canon(oa.get(id) ?? {}) !== canon(ob.get(id) ?? {})));
  for (const id of [...RULE_IDS.filter((r) => changed.has(r)), ...[...changed].filter((r) => !isRuleId(r))]) {
    out.push(change(`rule:${id}`, { t: "rule", id, v: {} }, ruleFields(id, { stored: oa.get(id), all: sa }, { stored: ob.get(id), all: sb })));
  }
  if (!out.length || canon(moreOf(pa)) !== canon(moreOf(pb))) out.push(change("sc:rules", { t: "sc", k: "rules", v: null }, [OTHER]));
  return out;
}

const ON_OR_OFF = { field: "off", label: "On or off" } as const;

/** One version's side of a rule: its change as stored, and all the rules settings. */
interface RuleSide {
  stored: unknown;
  all: RulesSettings;
}

/** The fields of a rule that differ. For a rule dp does not know, a part that is not stored is "The default": dp cannot say which that is. */
function ruleFields(id: string, a: RuleSide, b: RuleSide): FieldChange[] {
  const known = isRuleId(id) ? id : null;
  const [oa, ob] = [counting(id, a.stored), counting(id, b.stored)];
  const out: FieldChange[] = [];
  const add = (field: string, label: string, before: string, after: string) => {
    if (before !== after) out.push({ field, label, before, after });
  };

  if (oa.off !== ob.off) {
    const word = (o: RuleOverride, all: RulesSettings) => {
      if (o.off !== undefined || !known) return o.off === undefined ? "The default" : o.off ? "Off" : "On";
      return ruleState(all, known).on ? "On" : "Off";
    };
    const [before, after] = [word(oa, a.all), word(ob, b.all)];
    // The rule is on (or off) either way: what changed is that it no longer follows its presets, or follows them again.
    const itself = (o: RuleOverride, w: string) => (before === after && o.off !== undefined ? `${w}, whatever the presets say` : w);
    add(ON_OR_OFF.field, ON_OR_OFF.label, itself(oa, before), itself(ob, after));
  }
  const serious = (o: RuleOverride) => (o.severity ? SERIOUS[o.severity] : known ? SERIOUS[ruleDef(known).severity] : "The default");
  add("severity", "How serious", serious(oa), serious(ob));
  for (const p of paramsOf(id)) add(`param:${p.id}`, p.label, limitText(p, oa), limitText(p, ob));
  if (!out.length || canon(unsaid(id, a.stored, oa)) !== canon(unsaid(id, b.stored, ob))) out.push(OTHER);
  return out;
}

/** What can be read of a stored change, without what does not count for this rule: a switch or a severity it cannot have. */
function counting(id: string, stored: unknown): RuleOverride {
  const o = readOverride(id, stored);
  if (isRuleId(id) && !canSwitch(id)) delete o.off;
  if (isRuleId(id) && !canChangeSeverity(id)) delete o.severity;
  return o;
}

/** A limit's value in words: the stored one when it fits, else the default. */
function limitText(p: RuleParam, o: RuleOverride): string {
  const v = fittingParam(p, o.params?.[p.id]) ?? p.default;
  if (typeof v === "number") return String(v);
  return (typeof v === "string" ? v : v.join(", ")) || "None";
}

/** What of a stored change the fields do not say: a value that cannot be read, and what dp does not know. */
function unsaid(id: string, stored: unknown, read: RuleOverride): unknown {
  if (!isObj(stored)) return stored ?? {};
  const { off, severity, params, ...more } = stored;
  const left: Obj = more;
  if (read.off === undefined && off !== undefined) left.off = off;
  if (read.severity === undefined && severity !== undefined) left.severity = severity;
  const known = new Set(paramsOf(id).map((p) => p.id));
  if (!isObj(params)) return params === undefined ? left : { ...left, params };
  const limits = Object.entries(params).filter(([name]) => !known.has(name) || read.params?.[name] === undefined);
  return limits.length ? { ...left, params: Object.fromEntries(limits) } : left;
}

function stuckTo(idx: Index, on: string | undefined): string {
  if (on === undefined) return "the diagram";
  const el = idx.elements.get(on);
  if (el) return el.name;
  return idx.relationships.has(on) ? relName(idx, on) : on;
}

function diagramName(ws: Workspace, idx: Index, key: string): string {
  const flow = ws.views.dynamicViews.find((v) => v.key === key);
  if (flow) return `flow "${flow.title || key}"`;
  const r = parseKey(key);
  if (r && validRef(idx, r)) return titleOf(idx, r);
  return findView(ws, key)?.title || key;
}

function relName(idx: Index, id: string): string {
  const r = idx.rel(id);
  const from = idx.elements.get(r.sourceId)?.name ?? r.sourceId;
  const to = idx.elements.get(r.destinationId)?.name ?? r.destinationId;
  return `${from} → ${to}${r.description ? `: ${r.description}` : ""}`;
}

/** A flow's compared fields; its attachments are on its view. A flow that is not a variant has neither variant field. */
function flowData(f: Flow, ws: Workspace): Record<string, unknown> {
  return {
    title: f.title,
    variant: f.variant ?? null,
    variantOf: f.variantOf ?? null,
    description: f.description,
    steps: f.steps,
    attachments: attachmentsOf(ws.views.dynamicViews.find((v) => v.key === f.key)),
  };
}

function settingKind(u: Unit): string {
  if (u.t === "tg") return "tagGroup";
  if (u.t === "lens") return "lens";
  if (u.t === "ws") return "workspace";
  if (u.t === "sc") return u.k;
  return u.t;
}

/** Keys of `b` in order, then keys only in `a`. */
function ordered<K>(a: Map<K, unknown>, b: Map<K, unknown>): K[] {
  return [...b.keys(), ...[...a.keys()].filter((k) => !b.has(k))];
}

function lazy<T>(f: () => T): () => T {
  let v: T | undefined;
  let done = false;
  return () => {
    if (!done) {
      v = f();
      done = true;
    }
    return v as T;
  };
}

/**
 * Whether an import that only the version of `has` shows is a difference. It is not when the other version, which has the
 * importing file too, has or may have it as well: as an import of a folder with more files than are shown, or because several
 * files match it there, or because a limit left open where the same import leads, or the file could not be read.
 */
const isDifference = (has: ImportReader, other: ImportReader, from: string, to: string): boolean => !other.mayImport(from, to, has.textsTo(from, to));

/** Files and imports that differ, per element or relationship mapped to code (in either version). */
export function diffCode(ia: Index, ib: Index, code: CodePair): CodeChange[] {
  const readA = new ImportReader(code.before);
  const readB = new ImportReader(code.after);
  const owners: { id: string; type: "element" | "relationship"; a: string[]; b: string[]; name: string }[] = [];
  const pathsOf = (idx: Index, id: string, type: "element" | "relationship") => getJson<string>(type === "element" ? idx.elements.get(id) : idx.relationships.get(id), CODE_KEY);
  for (const id of new Set([...ia.elements.keys(), ...ib.elements.keys()])) {
    const a = ia.elements.has(id) ? pathsOf(ia, id, "element") : [];
    const b = ib.elements.has(id) ? pathsOf(ib, id, "element") : [];
    if (a.length || b.length) owners.push({ id, type: "element", a, b, name: (ib.elements.get(id) ?? ia.elements.get(id))!.name });
  }
  for (const id of new Set([...ia.relationships.keys(), ...ib.relationships.keys()])) {
    const a = ia.relationships.has(id) ? pathsOf(ia, id, "relationship") : [];
    const b = ib.relationships.has(id) ? pathsOf(ib, id, "relationship") : [];
    if (!a.length && !b.length) continue;
    const idx = ib.relationships.has(id) ? ib : ia;
    const r = idx.rel(id);
    owners.push({ id, type: "relationship", a, b, name: `${idx.elements.get(r.sourceId)?.name ?? r.sourceId} → ${idx.elements.get(r.destinationId)?.name ?? r.destinationId}` });
  }
  const hashA = new Map<string, string | null>();
  const hashB = new Map<string, string | null>();
  const hash = (src: CodeSource, cache: Map<string, string | null>, f: string) => {
    if (!cache.has(f)) {
      const t = src.read(f);
      cache.set(f, t === null ? null : sha1(t));
    }
    return cache.get(f)!;
  };
  const mapped = owners.map((o) => ({ o, fa: expandPaths(code.before, o.a)[0], fb: expandPaths(code.after, o.b)[0] }));
  // The files both versions have, read in one batch each (one process at a git version, not one per file). A file it gives no text for is read alone.
  const both = new Set<string>();
  for (const { fa, fb } of mapped) {
    const [before, after] = [new Set(fa), new Set(fb)];
    for (const f of fb) if (before.has(f) || code.before.kind(f) === "file") both.add(f);
    for (const f of fa) if (!after.has(f) && code.after.kind(f) === "file") both.add(f);
  }
  const fill = (src: CodeSource, cache: Map<string, string | null>) => {
    for (const [f, t] of readFiles(src, [...both])) if (t !== null) cache.set(f, sha1(t));
  };
  fill(code.before, hashA);
  fill(code.after, hashB);
  const out: CodeChange[] = [];
  const covered = new Set<string>();
  for (const { o, fa, fb } of mapped) {
    const sa = new Set(fa);
    const sb = new Set(fb);
    for (const f of [...fa, ...fb]) covered.add(f);
    const files: CodeChange["files"] = [];
    const edited = (f: string): boolean => hash(code.before, hashA, f) !== hash(code.after, hashB, f);
    /** A file that only one side lists. Where the other has it too and its paths lead there, it is past the most files that are listed. */
    const oneSided = (f: string, change: "added" | "removed", there: string[]): void => {
      if (!both.has(f)) files.push({ path: f, change });
      else if (!pathsCover(there, f)) files.push({ path: f, change, mapping: true, ...(edited(f) ? { edited: true } : {}) });
      else if (edited(f)) files.push({ path: f, change: "changed" });
    };
    for (const f of fb) {
      if (!sa.has(f)) oneSided(f, "added", o.a);
      else if (edited(f)) files.push({ path: f, change: "changed" });
    }
    for (const f of fa) if (!sb.has(f)) oneSided(f, "removed", o.b);
    const key = (e: [string, string]) => `${e[0]}\u0000${e[1]}`;
    const ea = new Map(importsAmong(readA, fa).map((e) => [key(e), e]));
    const eb = new Map(importsAmong(readB, fb).map((e) => [key(e), e]));
    const imports: CodeChange["imports"] = [];
    for (const [k, [from, to]] of eb) if (!ea.has(k) && (!sa.has(from) || isDifference(readB, readA, from, to))) imports.push({ from, to, change: "added" });
    for (const [k, [from, to]] of ea) if (!eb.has(k) && (!sb.has(from) || isDifference(readA, readB, from, to))) imports.push({ from, to, change: "removed" });
    if (files.length || imports.length) {
      out.push({ ownerId: o.id, ownerType: o.type, ownerName: o.name, homeKey: keyFor("code", o.id), files, imports });
    }
  }
  const loose = (code.planned ?? []).filter((f) => !covered.has(f));
  if (loose.length) {
    const files: CodeChange["files"] = [];
    for (const f of loose) {
      const a = code.before.read(f);
      const b = code.after.read(f);
      if (a === b) continue;
      files.push({ path: f, change: a === null ? "added" : b === null ? "removed" : "changed" });
    }
    if (files.length) out.push({ ownerId: "", ownerType: "none", ownerName: "Not mapped to any object", homeKey: null, files, imports: [] });
  }
  return out;
}

/** ID → change kind, for decorating diagrams. */
export function changeMap(cs: ChangeSet): Map<string, ObjectChange["change"] | "inner"> {
  const m = new Map<string, ObjectChange["change"] | "inner">();
  for (const id of cs.inner) m.set(id, "inner");
  for (const c of [...cs.elements, ...cs.relationships]) m.set(c.id, c.change);
  return m;
}

export type { Units };

// ---- Compare view: a diagram marked up against another version ----
//
// A diagram of one model version, marked up against another version: nodes and lines get a
// `change` (added / changed / removed / changed inside), and objects that only the other version
// has are added back as read-only **ghosts** at their old positions. If the diagram itself only
// exists in the other version (its system or container was removed), that version's diagram is
// returned with everything marked removed.

export function diagramOf(s: Snapshot, key: string, code: CodeInput): Diagram | null {
  return staticDiagram(s.workspace, key, s.sidecar, code) ?? flowDiagram(s.workspace, key, s.sidecar);
}

/** The two files of an import line of a code diagram; null for any other line: that of a relationship has a file at one end at most. */
function importOf(e: DiagramEdge): [string, string] | null {
  const [from, to] = [e.source, e.target].map((id) => (id.startsWith("file:") ? id.slice("file:".length) : null));
  return from && to ? [from, to] : null;
}

/** `code` / `otherCode`: where each version reads its source files (for code diagrams). */
export function compareDiagram(shown: Snapshot, other: Snapshot, key: string, cs: ChangeSet, code: CodeInput, otherCode: CodeInput = code): Diagram | null {
  const d = diagramOf(shown, key, code);
  const o = diagramOf(other, key, otherCode);
  if (!d && !o) return null;
  const changes = changeMap(cs);
  // Used on a code diagram only; each lists its code when it is first asked.
  const readShown = new ImportReader(asSource(code));
  const readOther = new ImportReader(asSource(otherCode));
  /** Whether a line of one version that the other version's diagram `lacks` does not show is one of an import that version may have too. */
  const unclear = (e: DiagramEdge, lacks: Diagram, has: ImportReader, other: ImportReader): boolean => {
    const ends = importOf(e);
    return ends !== null && lacks.nodes.some((n) => n.id === e.source && !n.ghost) && !isDifference(has, other, ...ends);
  };
  // On a code diagram, files and imports are compared directly (by path and content); its boxes for elements, and its lines to them, as on any diagram.
  if (d?.level === "code" || o?.level === "code") {
    const files = d?.nodes.filter((n) => n.id.startsWith("file:")) ?? [];
    if (d && o) {
      const before = new Map(o.nodes.map((n) => [n.id, n.contentHash]));
      for (const n of files) {
        if (!before.has(n.id)) n.change = "added";
        else if (before.get(n.id) !== n.contentHash) n.change = "changed";
      }
      const oldEdges = new Set(o.edges.map((e) => e.id));
      const oldEnds = new Map(o.edges.map((e) => [e.id, `${e.source}\u0000${e.target}`]));
      for (const e of d.edges) {
        if (!oldEdges.has(e.id)) {
          if (importOf(e) && !unclear(e, o, readShown, readOther)) e.change = "added";
        } else if (oldEnds.get(e.id) !== `${e.source}\u0000${e.target}`) e.change = "changed"; // a relationship line now ends at another file
      }
    } else if (d) {
      for (const n of files) n.change = "added";
      for (const e of d.edges) if (importOf(e)) e.change = "added";
    }
  }

  if (!d) {
    const gone = o!;
    for (const n of gone.nodes) Object.assign(n, { ghost: true, change: "removed", characteristics: withoutPerson(n.characteristics) });
    for (const e of gone.edges) Object.assign(e, { ghost: true, change: "removed" });
    gone.compare = { against: cs.against, removed: true };
    gone.addable = [];
    return gone;
  }

  for (const n of d.nodes) {
    const c = changes.get(n.id);
    if (c && !n.change) n.change = c;
  }
  const otherEdges = new Map((o?.edges ?? []).map((e) => [e.id, e]));
  for (const e of d.edges) {
    if (e.change) continue;
    // A line of the model that the other version's code diagram does not show is new only when the model says so: there it had no file, or no code to read.
    const c = edgeChange(e, otherEdges.get(e.id), changes, o !== null && d.level !== "code");
    if (c) e.change = c;
  }

  if (o) {
    const shownNodes = new Set(d.nodes.map((n) => n.id));
    for (const n of o.nodes) {
      if (shownNodes.has(n.id)) continue;
      d.nodes.push({ ...n, ghost: true, change: "removed", drillKey: null, characteristics: withoutPerson(n.characteristics) });
    }
    const shownEdges = new Set(d.edges.map((e) => e.id));
    for (const e of o.edges) {
      if (shownEdges.has(e.id) || unclear(e, d, readOther, readShown)) continue;
      d.edges.push({ ...e, ghost: true, change: "removed", detailKey: null, drillTargets: [] });
    }
  }
  d.compare = { against: cs.against, removed: false };
  return d;
}

function edgeChange(e: DiagramEdge, before: DiagramEdge | undefined, changes: Map<string, string>, diagramExisted: boolean): DiagramEdge["change"] {
  if (!e.derived) return changes.get(e.id) as DiagramEdge["change"];
  // A derived line stands for several relationships.
  if (diagramExisted && !before) return "added";
  const under = e.relationshipIds.map((id) => changes.get(id)).filter(Boolean);
  if (before && before.relationshipIds.join("\n") !== e.relationshipIds.join("\n")) return "changed";
  if (under.length) return under.every((c) => c === "added") && !before ? "added" : "changed";
  return undefined;
}
