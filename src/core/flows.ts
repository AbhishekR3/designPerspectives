/**
 * Flows: ordered steps over relationships, stored as Structurizr dynamic views.
 *
 * Each step is a RelationshipView with `order` ("1", "2", ...), a step `description`, and
 * `response` (true when the step is the reply travelling back along the relationship).
 *
 * Structurizr restricts which elements a dynamic view may hold, depending on its scope
 * (structurizr-core DynamicView.checkElementCanBeAdded):
 *   - no scope:            people and software systems only
 *   - software system:     people, other software systems, containers (not the system itself)
 *   - container:           people, software systems, other containers, components
 *                          (not the container itself or its parent system)
 *   - never both an element and its own parent.
 * designPerspectives infers the scope from the steps and reports a warning when a flow cannot
 * meet these rules; the flow still works here but may not open in Structurizr.
 *
 * Variant flows (Wave 4): a dynamic view has no "else", so each variant of a path (an A/B test, a flag on or off) is its
 * own flow. A flow that is a variant carries a label (`dp.variant`: "A", "B", "control") and the name of its group
 * (`dp.variantOf`, shown as the heading; a name, not a flow key, so the group outlives the flow it started from). Both are
 * set or neither; a label is used once in a group, case ignored; groups match by the exact name. `makeVariant` copies a
 * flow as a new variant of its group. Renumbering (`syncFlow`) touches only the steps and dp.stepData, so both are kept.
 */

import { decorate, positionsOf, stickiesOf, type RawEdge, type RawNode } from "./diagrams.js";
import { inlineJson, isObj, lineBreaksAsSpaces, str, type Obj } from "./util.js";
import { attachmentsOf, buildIndex, cleanSample, elementSummary, endsIn, ModelError, relationshipSummary, setProp, slugify, storedSamples, unique, type Index } from "./modelEdits.js";
import { anchorOn, freeStickies } from "./stickyData.js";
import type { Sidecar } from "./designPerspectivesFile.js";
import { allViews, type RelationshipView, type View, type Workspace } from "./workspace.js";
import { edgeConditions } from "../shared/conditions.js";
import { trimNewlines } from "../shared/text.js";
import { VARIANT_GROUP_MAX, VARIANT_LABEL_MAX, type Diagram, type Flow } from "../shared/types.js";

export const FLOW_PROPERTY = "dp.flow";
export const STEP_DATA_PROPERTY = "dp.stepData"; // JSON {"<order>": {"example": str, "format": str}} on the flow's view
/** A variant flow's label and its group's name (Wave 4): see the header. */
export const VARIANT_PROPERTY = "dp.variant";
export const VARIANT_OF_PROPERTY = "dp.variantOf";

type StepData = Record<string, { example?: string; format?: string }>;

function stepData(view: View): StepData {
  try {
    const data = JSON.parse(view.properties?.[STEP_DATA_PROPERTY] ?? "{}");
    return isObj(data) ? (data as StepData) : {};
  } catch {
    return {};
  }
}

function setStepData(view: View, data: StepData): void {
  const props = { ...(view.properties ?? {}) };
  const kept = Object.fromEntries(Object.entries(data).filter(([, v]) => v.example || v.format));
  if (Object.keys(kept).length) props[STEP_DATA_PROPERTY] = inlineJson(kept);
  else delete props[STEP_DATA_PROPERTY];
  view.properties = Object.keys(props).length ? props : null;
}

function flowView(ws: Workspace, key: string): View {
  const v = ws.views.dynamicViews.find((x) => x.key === key);
  if (!v) throw new ModelError(`No flow with key "${key}".`);
  return v;
}

const isOurs = (v: View) => v.properties?.[FLOW_PROPERTY] === "true";

/** Each element of a flow that lies inside another element of the same flow, with that element: a step cannot be about both. */
function nested(idx: Index, elementIds: readonly string[]): { inside: string; box: string }[] {
  const ids = new Set(elementIds);
  return [...ids].flatMap((inside) =>
    idx
      .ancestors(inside)
      .slice(1)
      .filter((a) => ids.has(a))
      .map((box) => ({ inside, box })),
  );
}

export function inferScope(idx: Index, elementIds: string[]): [string | null, string[]] {
  const warnings = new Set<string>();
  const ids = [...new Set(elementIds)];
  const kinds = new Map(ids.map((e) => [e, idx.kindOf(e)]));
  const components = ids.filter((e) => kinds.get(e) === "component");
  const containers = ids.filter((e) => kinds.get(e) === "container");
  let scope: string | null = null;
  const name = (id: string) => idx.elements.get(id)!.name;

  if (components.length) {
    const parents = [...new Set(components.map((c) => idx.parentOf(c)!))].sort();
    scope = parents[0]!;
    if (parents.length > 1) warnings.add(`Uses components from more than one container (${parents.map(name).join(", ")}).`);
    const system = idx.parentOf(scope)!;
    for (const bad of [scope, system]) {
      if (kinds.has(bad)) warnings.add(`Includes "${name(bad)}", which contains other elements of this flow.`);
    }
  } else if (containers.length) {
    // The system most of the containers belong to (the first one seen, on a tie).
    const counts = new Map<string, number>();
    for (const c of containers) {
      const sys = idx.parentOf(c)!;
      counts.set(sys, (counts.get(sys) ?? 0) + 1);
    }
    let best = -1;
    for (const [sys, n] of counts) if (n > best) [scope, best] = [sys, n];
    if (scope && kinds.has(scope)) warnings.add(`Includes "${name(scope)}", which contains other elements of this flow.`);
  }

  const scopeParent = scope ? idx.parentOf(scope) : null;
  for (const { inside, box } of nested(idx, elementIds)) {
    if (box !== scope && box !== scopeParent) warnings.add(`Includes both "${name(inside)}" and its parent "${name(box)}".`);
  }
  return [scope, [...warnings].sort()];
}

function endpoints(idx: Index, view: View): string[] {
  const out: string[] = [];
  for (const rv of view.relationships) {
    const r = idx.relationships.get(rv.id);
    if (!r) continue;
    for (const e of [r.sourceId, r.destinationId]) if (!out.includes(e)) out.push(e);
  }
  return out;
}

/** Steps in order: numeric orders first (by value), then any others (by text). */
function steps(view: View): RelationshipView[] {
  const key = (rv: RelationshipView): [number, number, string] => {
    const o = rv.order;
    if (!o) return [0, 0, ""];
    // A file from elsewhere can hold a number here.
    const text = String(o).trim();
    const n = Number(text);
    return text && Number.isFinite(n) ? [0, n, ""] : [1, 0, String(o)];
  };
  return [...view.relationships].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0);
  });
}

/** The flows that show an element and something inside it, in the order of the model (the rule c4/mixed-levels). */
export function mixedFlows(ws: Workspace, idx: Index): { key: string; title: string; nested: { inside: string; box: string }[] }[] {
  return ws.views.dynamicViews.flatMap((v) => {
    const found = nested(idx, endpoints(idx, v));
    return found.length ? [{ key: v.key, title: flowTitle(v), nested: found }] : [];
  });
}

export function listFlows(ws: Workspace): Flow[] {
  const idx = buildIndex(ws);
  return ws.views.dynamicViews.map((v) => {
    const [, warnings] = inferScope(idx, endpoints(idx, v));
    const data = stepData(v);
    const variant = readVariant(v);
    return {
      key: v.key,
      title: flowTitle(v),
      description: v.description || "",
      scope: v.elementId ?? null,
      warnings,
      steps: steps(v).map((rv) => ({
        relationshipId: rv.id,
        description: rv.description || "",
        response: Boolean(rv.response),
        order: rv.order === undefined || rv.order === null ? null : String(rv.order),
        example: data[rv.order ?? ""]?.example ?? "",
        format: data[rv.order ?? ""]?.format ?? "",
      })),
      ...(variant ? { variant: variant.label, variantOf: variant.group } : {}),
    };
  });
}

/** The name a flow is shown by. */
const flowTitle = (v: View): string => v.title || v.description || v.key;

/** One step sample as stored: the flow by its key and its name, the step's order and the relationship it is over. */
export interface StepSample {
  key: string;
  flow: string;
  step: string;
  relationshipId: string;
  example: string;
}

/** Every step sample of every flow, the steps in order (`dp check`). */
export function stepSamples(ws: Workspace): StepSample[] {
  const out: StepSample[] = [];
  for (const v of ws.views.dynamicViews) {
    const data = stepData(v);
    for (const rv of steps(v)) {
      const example = data[rv.order ?? ""]?.example;
      if (typeof example === "string" && example) out.push({ key: v.key, flow: flowTitle(v), step: rv.order ?? "", relationshipId: rv.id, example });
    }
  }
  return out;
}

// ---- variants (dp.variant, dp.variantOf)

/** A key of dp's own properties: the namespace, not one key (DP_PROPERTY_KEYS lists those). */
const DP_KEY = /^dp\./;

/** A stored label or group as dp reads it: trimmed, line breaks as spaces ("" when not set), in time linear in its length. */
const readPart = (raw: unknown): string => lineBreaksAsSpaces(str(raw));

/** A flow's label and group, or null unless both are set (validate.ts reports a flow with one of them). */
function readVariant(v: View): { label: string; group: string } | null {
  const label = readPart(v.properties?.[VARIANT_PROPERTY]);
  const group = readPart(v.properties?.[VARIANT_OF_PROPERTY]);
  return label && group ? { label, group } : null;
}

/**
 * A label or group from a request: trimmed text on one line, within its limit ("" clears it). The limit is checked first,
 * on the text as sent, so nothing else is done to a longer one.
 */
function cleanVariantPart(value: unknown, what: "label" | "group"): string {
  if (value !== undefined && value !== null && typeof value !== "string") throw new ModelError(`A variant ${what} must be text.`);
  const max = what === "label" ? VARIANT_LABEL_MAX : VARIANT_GROUP_MAX;
  const sent = str(value);
  if (sent.length > max) throw new ModelError(`A variant ${what} is at most ${max} characters.`);
  const t = sent.trim();
  if (/[\r\n]/.test(t)) throw new ModelError(`A variant ${what} is one line.`);
  return t;
}

/** The label (as stored) of another flow of `group` that uses `label`, case ignored; null when none does. */
function labelTaken(ws: Workspace, group: string, label: string, except: string): string | null {
  const want = label.toLowerCase();
  for (const v of ws.views.dynamicViews) {
    if (v.key === except) continue;
    const other = readVariant(v);
    if (other && other.group === group && other.label.toLowerCase() === want) return other.label;
  }
  return null;
}

function checkLabelFree(ws: Workspace, group: string, label: string, except: string): void {
  const taken = labelTaken(ws, group, label, except);
  if (taken !== null) throw new ModelError(`The group "${group}" already has a variant "${taken}".`);
}

/**
 * Make a variant of a flow: a copy of it, labelled `label`, in the flow's group, as one edit (one undo step). Returns the
 * new flow's key. A flow with no group yet starts one: it becomes variant `sourceLabel` ("A" when not given) of the group
 * `group` (its own name when not given), and the two labels must differ. A flow that has a group keeps its label and group;
 * a `group` or `sourceLabel` that says otherwise is refused. Each label is used once in a group, case ignored.
 *
 * The new flow is named "<group>, variant <label>" (its key by `createFlow`'s rule) and copies the steps (descriptions,
 * order, replies), the step data, the description, the positions of its boxes and the line layout of the flow
 * (`sc.layouts`). It does not copy sticky notes, attached files, notes or comments: of the flow's `dp.*` properties only
 * the flow marker (`dp.flow`, when the flow has it) and the step data are copied, then the new label and group are set.
 * Properties that are not dp's and the view's other fields are copied; Structurizr's view order is not.
 */
export function makeVariant(ws: Workspace, sc: Sidecar, key: string, opts: { label: unknown; group?: unknown; sourceLabel?: unknown }): string {
  const view = flowView(ws, key);
  const label = cleanVariantPart(opts.label, "label");
  if (!label) throw new ModelError("A variant needs a label.");
  const given = (v: unknown, what: "label" | "group") => (v === undefined || v === null ? "" : cleanVariantPart(v, what));
  const askedGroup = given(opts.group, "group");
  const askedSource = given(opts.sourceLabel, "label");
  const was = readVariant(view);
  let group: string;
  if (was) {
    group = was.group;
    if (askedGroup && askedGroup !== group) throw new ModelError(`This flow is already in the variant group "${group}": a new variant joins that group.`);
    if (askedSource && askedSource.toLowerCase() !== was.label.toLowerCase()) throw new ModelError(`This flow is already variant "${was.label}" of "${group}": change its label on the flow itself.`);
  } else {
    // The flow's name as the group: its length is checked on the name as stored, before it is cleaned (cleaning only shortens it).
    const name = flowTitle(view);
    if (!askedGroup && name.length > VARIANT_GROUP_MAX) throw new ModelError(`The flow's name is longer than ${VARIANT_GROUP_MAX} characters: give the variant group a shorter name.`);
    group = askedGroup || readPart(name);
    const sourceLabel = askedSource || "A";
    if (sourceLabel.toLowerCase() === label.toLowerCase()) throw new ModelError(`The group "${group}" already has a variant "${sourceLabel}".`);
    checkLabelFree(ws, group, sourceLabel, key);
    setProp(view, VARIANT_PROPERTY, sourceLabel);
    setProp(view, VARIANT_OF_PROPERTY, group);
  }
  checkLabelFree(ws, group, label, "");

  const title = `${group}, variant ${label}`;
  const newKey = unique(`flow-${slugify(title)}`, new Set(allViews(ws).map((v) => v.key)));
  // Properties that are not dp's are copied; of dp's own (any dp.* key, a newer dp's too) only the flow marker and the step data.
  const properties: Record<string, string> = {};
  for (const [k, v] of Object.entries(view.properties ?? {})) if (!DP_KEY.test(k) || k === FLOW_PROPERTY || k === STEP_DATA_PROPERTY) properties[k] = v;
  const { order: _order, ...rest } = structuredClone(view);
  ws.views.dynamicViews.push({
    ...rest,
    key: newKey,
    title,
    description: view.description || null,
    properties: { ...properties, [VARIANT_PROPERTY]: label, [VARIANT_OF_PROPERTY]: group },
  });
  const layout = sc.layouts[key];
  if (layout) sc.layouts[newKey] = structuredClone(layout);
  else delete sc.layouts[newKey];
  return newKey;
}

/**
 * What is wrong with the variant labels and groups of the flows (validate.ts): a label or a group with a line break or over
 * its limit, one of the two without the other, a label used by more than one flow of a group (case ignored; the flows are
 * named by key). An edit never writes these; a hand-edited file may hold them, and a merge may bring a label twice.
 */
export function variantProblems(ws: Workspace): string[] {
  const out: string[] = [];
  const byLabel = new Map<string, { label: string; group: string; keys: string[] }>();
  for (const v of ws.views.dynamicViews) {
    const at = `The flow with key "${v.key}"`;
    const parts: [string | undefined, string, number][] = [
      [v.properties?.[VARIANT_PROPERTY], `variant label (${VARIANT_PROPERTY})`, VARIANT_LABEL_MAX],
      [v.properties?.[VARIANT_OF_PROPERTY], `variant group (${VARIANT_OF_PROPERTY})`, VARIANT_GROUP_MAX],
    ];
    for (const [raw, what, max] of parts) {
      const t = str(raw).trim();
      if (/[\r\n]/.test(t)) out.push(`${at}: its ${what} has a line break; it is one line.`);
      if (t.length > max) out.push(`${at}: its ${what} is ${t.length} characters; the limit is ${max}.`);
    }
    const label = readPart(v.properties?.[VARIANT_PROPERTY]);
    const group = readPart(v.properties?.[VARIANT_OF_PROPERTY]);
    if (label && !group) out.push(`${at} has a variant label but no variant group (${VARIANT_OF_PROPERTY}): set both or neither.`);
    else if (group && !label) out.push(`${at} has a variant group but no variant label (${VARIANT_PROPERTY}): set both or neither.`);
    else if (label && group) {
      const k = `${group}\u0000${label.toLowerCase()}`;
      const seen = byLabel.get(k);
      if (seen) seen.keys.push(v.key);
      else byLabel.set(k, { label, group, keys: [v.key] });
    }
  }
  for (const { label, group, keys } of byLabel.values()) {
    if (keys.length < 2) continue;
    const names = keys.map((k) => `"${k}"`);
    const list = `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    out.push(`The flows with keys ${list} are each variant "${label}" of the group "${group}": a label is used once in a group.`);
  }
  return out;
}

export function createFlow(ws: Workspace, title: string, description = ""): string {
  const t = str(title).trim();
  if (!t) throw new ModelError("A flow needs a name.");
  const taken = new Set(allViews(ws).map((v) => v.key));
  const key = unique(`flow-${slugify(t)}`, taken);
  ws.views.dynamicViews.push({
    key,
    title: t,
    description: description || null,
    properties: { [FLOW_PROPERTY]: "true" },
    elements: [],
    relationships: [],
  });
  return key;
}

export function updateFlow(ws: Workspace, key: string, patch: Obj): void {
  const idx = buildIndex(ws);
  const view = flowView(ws, key);
  if ("title" in patch) {
    const title = str(patch.title).trim();
    if (!title) throw new ModelError("A flow needs a name.");
    view.title = title;
  }
  if ("description" in patch) view.description = str(patch.description) || null;
  if ("variant" in patch || "variantOf" in patch) {
    // The label and the group: each trimmed, one line, within its limit; both set or both cleared ("" or null clears one).
    const label = "variant" in patch ? cleanVariantPart(patch.variant, "label") : readPart(view.properties?.[VARIANT_PROPERTY]);
    const group = "variantOf" in patch ? cleanVariantPart(patch.variantOf, "group") : readPart(view.properties?.[VARIANT_OF_PROPERTY]);
    if (Boolean(label) !== Boolean(group)) throw new ModelError("A variant needs both a label and a group.");
    if (label) checkLabelFree(ws, group, label, key);
    if ("variant" in patch || !label) setProp(view, VARIANT_PROPERTY, label || null);
    if ("variantOf" in patch || !group) setProp(view, VARIANT_OF_PROPERTY, group || null);
  }
  if ("steps" in patch) {
    const list = Array.isArray(patch.steps) ? patch.steps : [];
    const out: RelationshipView[] = [];
    const data: StepData = {};
    // A step's sample: line feeds at the ends dropped, at most SAMPLE_MAX characters unless one of the flow's steps already
    // has it (as often as the steps have it, so the steps can be reordered but a long one not copied: `cleanSample`).
    const before = stepData(view);
    const stored = storedSamples(
      steps(view).map((rv) => before[rv.order ?? ""]?.example),
      trimNewlines,
    );
    list.forEach((s0, i) => {
      const s = isObj(s0) ? s0 : {};
      const n = i + 1;
      const rid = str(s.relationshipId);
      if (!idx.relationships.has(rid)) throw new ModelError(`Step ${n}: no relationship with ID "${rid}".`);
      data[String(n)] = { example: cleanSample(s.example, `step ${n}`, stored, trimNewlines), format: str(s.format).trim() };
      out.push({ id: rid, description: str(s.description).trim() || null, order: String(n), response: Boolean(s.response) });
    });
    view.relationships = out;
    setStepData(view, data);
  }
  syncFlow(idx, view);
}

export function deleteFlow(ws: Workspace, key: string): void {
  flowView(ws, key);
  ws.views.dynamicViews = ws.views.dynamicViews.filter((v) => v.key !== key);
}

/** Element list = endpoints of the steps (positions kept); scope re-inferred for our flows. */
export function syncFlow(idx: Index, view: View): void {
  if (isOurs(view)) {
    // Drop steps whose relationship is gone and renumber, keeping each step's example data.
    const old = stepData(view);
    const kept: RelationshipView[] = [];
    const data: StepData = {};
    for (const rv of steps(view)) {
      if (!idx.relationships.has(rv.id)) continue;
      const n = String(kept.length + 1);
      if (rv.order && rv.order in old) data[n] = old[rv.order]!;
      rv.order = n;
      kept.push(rv);
    }
    view.relationships = kept;
    setStepData(view, data);
  } else {
    view.relationships = view.relationships.filter((rv) => idx.relationships.has(rv.id));
  }
  const ids = endpoints(idx, view);
  if (view.properties) {
    // A sticky note stuck to something the flow no longer shows, or to a line (a flow's lines are steps: only boxes hold
    // notes there; a hand-edited file may still have one), becomes a free note where it was drawn.
    const shown = new Set(ids);
    // A line-anchored note was drawn at its offset alone (a flow has no relationship lines to anchor to), so it stays there.
    const at = anchorOn(view, endsIn(idx));
    freeStickies(
      view,
      (id) => shown.has(id),
      (id) => (idx.relationships.has(id) ? null : at(id)),
    );
  }
  const old = new Map(view.elements.map((e) => [e.id, e]));
  view.elements = ids.map((i) => old.get(i) ?? { id: i });
  if (isOurs(view)) view.elementId = inferScope(idx, ids)[0];
}

export function syncFlows(ws: Workspace): void {
  const idx = buildIndex(ws);
  for (const v of ws.views.dynamicViews) syncFlow(idx, v);
}

export function flowDiagram(ws: Workspace, key: string, sidecar?: Sidecar | null): Diagram | null {
  const idx = buildIndex(ws);
  const view = ws.views.dynamicViews.find((x) => x.key === key);
  if (!view) return null;
  const pos = positionsOf(view);
  const nodes: RawNode[] = endpoints(idx, view).map((e) => ({
    ...elementSummary(idx, e),
    inScope: true,
    position: pos.get(e) ?? null,
    drillKey: null,
  }));
  const edges = new Map<string, RawEdge>();
  steps(view).forEach((rv, i) => {
    const r = idx.relationships.get(rv.id);
    if (!r) return;
    if (!edges.has(r.id)) {
      const summ = relationshipSummary(r);
      edges.set(r.id, {
        id: r.id,
        source: r.sourceId,
        target: r.destinationId,
        description: r.description || "",
        technology: summ.technology,
        technologies: summ.technologies,
        kind: summ.kind,
        sensitivityLevel: summ.sensitivityLevel,
        hasNotes: Boolean(summ.notes),
        stageCount: summ.stages.length,
        derived: false,
        relationshipIds: [r.id],
        detailKey: null,
        drillTargets: [],
        steps: [],
        conditions: edgeConditions([summ.condition]),
      });
    }
    edges.get(r.id)!.steps!.push(i + 1);
  });
  const flow = listFlows(ws).find((f) => f.key === key)!;
  const stickies = stickiesOf(view);
  const attachments = attachmentsOf(view);
  const title = view.title || key;
  return decorate(
    {
      key,
      level: "flow",
      c4: "",
      scope: view.elementId ?? null,
      title,
      breadcrumb: [
        { key: "landscape", label: "Landscape", level: "landscape" },
        { key, label: `Flow: ${title}`, level: "flow" },
      ],
      boundary: null,
      nodes,
      edges: [...edges.values()],
      addable: [],
      flow,
      ...(stickies.length ? { stickies } : {}),
      ...(attachments.length ? { attachments } : {}),
    },
    sidecar ?? null,
  );
}
