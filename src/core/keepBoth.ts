/**
 * "Keep both" for one object that main and a draft changed since the draft was made (`rebase.ts`): one unit with the changes of both,
 * or null when that would need a guess.
 *
 * It works field by field, and each key of `properties` (each `dp.tag.*` too) is a field. A field that one side changed is that
 * side's. A field that holds a list (technologies, links, code paths, details, ratings, a tag group's values, a decision's
 * `affects`, ...) and that both changed is the base with what both added and without what either took out; its entries are matched
 * by their name, or by their value where they have none. Everything else is one value: the description, the notes, the text of a
 * decision, where an element sits, the two ends of a relationship together, the steps of a flow together with their samples.
 *
 * null, so that nothing is offered that a person did not decide: one value, or one entry of a list, that both sides changed
 * differently, or that one changed and the other took out; a list both put in another order; an entry that is there twice; a value
 * dp cannot read; and a result that breaks a limit an edit keeps to.
 *
 * Pure. All three versions must have the object: two objects that share an ID are another case (rebase.ts).
 */

import { CONTRACT_KEY, contractKey, contractProblems, isContractKind, readContract } from "./contractData.js";
import { MAX_IMPACTS } from "./decisions.js";
import { STEP_DATA_PROPERTY } from "./flows.js";
import {
  ACCESS_KEY,
  accessProblems,
  attachmentEntry,
  attachmentProblems,
  ATTACHMENTS_KEY,
  CHARS_KEY,
  cleanCost,
  cleanData,
  cleanDetails,
  cleanEndpoints,
  cleanKeyCode,
  cleanPaths,
  cleanSensitive,
  cleanTradeoffs,
  cleanUsage,
  CODE_KEY,
  COST_KEY,
  DATA_KEY,
  DETAILS_KEY,
  ENDPOINTS_KEY,
  isRatingRow,
  joinTech,
  KEY_CODE_KEY,
  LINKS_KEY,
  ModelError,
  ratingBy,
  refKey,
  sameStars,
  SENSITIVE_KEY,
  splitTech,
  TRADEOFFS_KEY,
  USAGE_KEY,
} from "./modelEdits.js";
import { canon, type Unit } from "./modelUnits.js";
import { inlineJson, isObj, type Obj } from "./util.js";
import { impactHalves, LIST_MAX, withoutPerson } from "../shared/characteristics.js";
import { ATTACHMENTS_PER_OBJECT, type KeyCodeEntry } from "../shared/types.js";

/** Thrown inside this module only: the two versions cannot be put together without a guess. */
class Guess extends Error {}
const guess = (): never => {
  throw new Guess();
};

export function keepBoth(base: Unit | undefined, ours: Unit | undefined, theirs: Unit | undefined): Unit | null {
  if (!base || !ours || !theirs) return null;
  try {
    return both(base, ours, theirs);
  } catch (e) {
    if (e instanceof Guess || e instanceof ModelError) return null;
    throw e;
  }
}

function both(b: Unit, o: Unit, t: Unit): Unit {
  if (b.t === "el" && o.t === "el" && t.t === "el") {
    if (b.kind !== o.kind || b.kind !== t.kind) return guess();
    return { t: "el", kind: b.kind, parent: one(b.parent, o.parent, t.parent), v: fields(b.v, o.v, t.v, ofModel) };
  }
  if (b.t === "rel" && o.t === "rel" && t.t === "rel") {
    const ends = (u: typeof b): Obj => ({ owner: u.owner, sourceId: u.v.sourceId, destinationId: u.v.destinationId });
    const { owner, sourceId, destinationId } = one(ends(b), ends(o), ends(t));
    const v = { ...o.v, sourceId, destinationId };
    return { t: "rel", owner: String(owner), v: fields({ ...b.v, sourceId, destinationId }, v, { ...t.v, sourceId, destinationId }, ofModel) };
  }
  if (b.t === "view" && o.t === "view" && t.t === "view") {
    if (o.mode === "whole" || t.mode !== o.mode || b.mode !== o.mode) return guess();
    if (o.mode === "diagram") return { ...o, v: fields(b.v, o.v, t.v, ofModel) };
    // The steps and their samples (keyed by the steps' numbers) are one value; `elementId` is worked out from them.
    const steps = (u: typeof b): Obj => ({ relationships: u.v.relationships, data: propsOf(u.v)[STEP_DATA_PROPERTY] });
    const picked = one(steps(b), steps(o), steps(t));
    const from = canon(steps(o)) === canon(picked) ? o : t;
    const same = (u: typeof b): Obj => {
      const { [STEP_DATA_PROPERTY]: _data, ...props } = propsOf(u.v);
      const data = propsOf(from.v)[STEP_DATA_PROPERTY];
      return { ...u.v, relationships: from.v.relationships, elementId: from.v.elementId, properties: data === undefined ? props : { ...props, [STEP_DATA_PROPERTY]: data } };
    };
    return { ...o, v: fields(same(b), same(o), same(t), ofModel) };
  }
  if (b.t === "tg" && o.t === "tg" && t.t === "tg") return { t: "tg", v: fields(b.v, o.v, t.v, (key) => (key === "values" ? listOf(byName) : undefined)) };
  if (b.t === "lens" && o.t === "lens" && t.t === "lens") return { t: "lens", v: fields(b.v, o.v, t.v, (_key, values) => (values.every(textList) ? listOf(byValue) : undefined)) };
  if (b.t === "rule" && o.t === "rule" && t.t === "rule") {
    const limits: Merger = (vb, vo, vt) => fields(objOr(vb), objOr(vo), objOr(vt), () => undefined);
    return { ...o, v: fields(b.v, o.v, t.v, (key) => (key === "params" ? limits : undefined)) };
  }
  if (b.t === "sc" && o.t === "sc" && t.t === "sc" && o.k === "characteristics") {
    const v = listOf(byName)(b.v, o.v, t.v) as unknown[];
    return v.length > LIST_MAX ? guess() : { ...o, v };
  }
  if (b.t === "dec" && o.t === "dec" && t.t === "dec") {
    if ([b, o, t].some((u) => u.v.error !== undefined || u.v.impactsRaw !== undefined)) return guess();
    const v = fields(b.v as unknown as Obj, o.v as unknown as Obj, t.v as unknown as Obj, (key) => DECISION_LISTS[key]) as unknown as typeof o.v;
    if (v.impacts.length > MAX_IMPACTS || (v.attachments?.length ?? 0) > ATTACHMENTS_PER_OBJECT) return guess();
    if (v.attachments && !v.attachments.length) delete v.attachments;
    return { t: "dec", v };
  }
  return guess();
}

// ------------------------------------------------------------------ fields

type Merger = (b: unknown, o: unknown, t: unknown) => unknown;
/** How the values of a field that both sides changed go together; undefined: they do not. */
type Mergers = (key: string, values: unknown[]) => Merger | undefined;

/** One value: the side's that changed it. */
function one<T>(b: T, o: T, t: T): T {
  const [cb, co, ct] = [canon(b), canon(o), canon(t)];
  if (co === ct || cb === ct) return o;
  if (cb === co) return t;
  return guess();
}

function fields(b: Obj, o: Obj, t: Obj, mergers: Mergers): Obj {
  const out: [string, unknown][] = [];
  for (const key of new Set([...Object.keys(o), ...Object.keys(t)])) {
    const [vb, vo, vt] = [own(b, key), own(o, key), own(t, key)];
    let v: unknown;
    if (canon(vo) === canon(vt) || canon(vb) === canon(vt)) v = vo;
    else if (canon(vb) === canon(vo)) v = vt;
    else v = (mergers(key, [vb, vo, vt]) ?? guess)(vb, vo, vt);
    if (v !== undefined) out.push([key, v]);
  }
  return Object.fromEntries(out);
}

const own = (o: Obj, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
const objOr = (v: unknown): Obj => (v === undefined || v === null ? {} : isObj(v) ? v : guess());
const propsOf = (v: Obj): Obj => objOr(v.properties);

/** The fields of an element, a relationship or a view. */
const ofModel: Mergers = (key) => {
  if (key === "technology") return (b, o, t) => joinTech(listOf(byValue)(splitTech(b), splitTech(o), splitTech(t))) ?? undefined;
  if (key !== "properties") return undefined;
  return (b, o, t) => {
    const props = fields(objOr(b), objOr(o), objOr(t), (name) => PROPERTY_LISTS[name]);
    const paths = props[CODE_KEY];
    // Key code is checked against the code paths of the result.
    if (props[KEY_CODE_KEY] !== undefined && canon(props[KEY_CODE_KEY]) !== canon(own(objOr(o), KEY_CODE_KEY))) {
      const stored = [o, t].flatMap((x) => rows(own(objOr(x), KEY_CODE_KEY)) as KeyCodeEntry[]);
      cleanKeyCode(rows(props[KEY_CODE_KEY]), stored, (paths === undefined ? [] : rows(paths)) as string[]);
    }
    return Object.keys(props).length ? props : undefined;
  };
};

/** The entries of a property that holds a JSON list; none when it is not there. */
function rows(raw: unknown): unknown[] {
  if (raw === undefined || raw === null) return [];
  if (typeof raw !== "string") return guess();
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return guess();
  }
  return Array.isArray(v) ? v : guess();
}

/** A property that holds a JSON list. `check` throws a ModelError, or says what is wrong, when an edit would not write the result. */
const property =
  (keyOf: EntryKey, check?: (list: unknown[], text: string) => unknown, entry?: Merger): Merger =>
  (b, o, t) => {
    const list = listOf(keyOf, entry)(rows(b), rows(o), rows(t)) as unknown[];
    if (!list.length) return undefined;
    const text = inlineJson(list);
    const problems = check?.(list, text);
    if (Array.isArray(problems) && problems.some((p) => typeof p === "string" && p !== "")) return guess();
    return text;
  };

/** The check of a cleaner that throws: what it gives back is no problem. */
const cleans =
  (clean: (items: unknown) => unknown) =>
  (list: unknown[]): null => {
    clean(list);
    return null;
  };

/** One rating row: the same stars set by two people are no difference, and main has said first who set them. */
const rating: Merger = (b, o, t) => {
  if (!isRatingRow(o) || !isRatingRow(t) || (b !== undefined && !isRatingRow(b))) return guess();
  const said = (x: unknown): string => (isRatingRow(x) ? canon(withoutPerson([x])[0]) : "");
  if (said(o) === said(t) || said(b) === said(t)) return o;
  if (said(b) !== said(o)) return guess();
  return sameStars(t, o) ? ratingBy(t, o) : t;
};

// ------------------------------------------------------------------ lists

/** What an entry is matched by; null when it has none, so the list cannot be read. */
type EntryKey = (entry: unknown) => string | null;

const named =
  (field: string): EntryKey =>
  (x) =>
    isObj(x) && typeof x[field] === "string" && x[field] !== "" ? x[field] : null;
const byName = named("name");
const byValue: EntryKey = (x) => (typeof x === "string" ? x : null);
const textList = (v: unknown): boolean => v === undefined || (Array.isArray(v) && v.every((x) => typeof x === "string"));

const PROPERTY_LISTS: Record<string, Merger | undefined> = Object.assign(Object.create(null) as object, {
  [LINKS_KEY]: property(named("url")),
  [CODE_KEY]: (b: unknown, o: unknown, t: unknown) =>
    property(
      byValue,
      cleans((list) => cleanPaths(list, [...rows(o), ...rows(t)] as string[])),
    )(b, o, t),
  [KEY_CODE_KEY]: property((x) => (isObj(x) && typeof x.path === "string" ? canon([x.path, x.name ?? ""]) : null)),
  [DETAILS_KEY]: property(named("title"), cleans(cleanDetails)),
  [TRADEOFFS_KEY]: property(named("text"), cleans(cleanTradeoffs)),
  [USAGE_KEY]: property(named("users"), cleans(cleanUsage)),
  [SENSITIVE_KEY]: property(named("item"), cleans(cleanSensitive)),
  [DATA_KEY]: property(byName, cleans(cleanData)),
  [ACCESS_KEY]: property(named("asset"), (_list, text) => accessProblems(text)),
  // Two contracts under one identity are the same one. A row that dp cannot read, or of a kind it does not know, is matched by all it says.
  [CONTRACT_KEY]: property(
    (x) => {
      const ref = readContract(x);
      return ref && isContractKind(ref.kind) ? contractKey(ref) : canon(x);
    },
    (_list, text) => contractProblems(text),
  ),
  [COST_KEY]: property(named("item"), cleans(cleanCost)),
  [CHARS_KEY]: property(byName, undefined, rating),
  [ATTACHMENTS_KEY]: property(
    (x) => {
      const ref = attachmentEntry(x);
      return ref && refKey(ref);
    },
    (_list, text) => attachmentProblems(text),
  ),
  [ENDPOINTS_KEY]: property((x) => (isObj(x) && typeof x.path === "string" ? canon([x.method ?? "*", x.path]) : null), cleans(cleanEndpoints)),
});

const DECISION_LISTS: Record<string, Merger | undefined> = Object.assign(Object.create(null) as object, {
  ...Object.fromEntries(["deciders", "affects", "supersedes", "supersededBy", "tags", "assumptions"].map((key) => [key, listOf(byValue)])),
  impacts: listOf((x) => (typeof x === "string" ? (impactHalves(x)?.name ?? x) : null)),
  alternatives: listOf(byName),
  triggers: listOf(named("text")),
  links: listOf((x) => (isObj(x) ? canon([x.kind, x.target, x.lines ?? null]) : null)),
  attachments: listOf((x) => {
    const ref = attachmentEntry(x);
    return ref && refKey(ref);
  }),
});

/** The base with what both sides added and without what either took out, in the order of the side that changed it (main's when neither did); what the other side added stands behind the entry it follows there. */
function listOf(keyOf: EntryKey, entry: Merger = one): Merger {
  const read = (v: unknown): Map<string, unknown> => {
    const list: unknown[] = v === undefined || v === null ? [] : Array.isArray(v) ? v : guess();
    const out = new Map<string, unknown>();
    for (const x of list) {
      const key = keyOf(x) ?? guess();
      if (out.has(key)) return guess();
      out.set(key, x);
    }
    return out;
  };
  return (vb, vo, vt) => {
    const [b, o, t] = [read(vb), read(vo), read(vt)];
    const out = new Map<string, unknown>();
    for (const key of new Set([...o.keys(), ...t.keys()])) {
      if (o.has(key) && t.has(key)) out.set(key, entry(b.get(key), o.get(key), t.get(key)));
      else {
        const side = o.has(key) ? o : t;
        if (!b.has(key)) out.set(key, side.get(key));
        else if (canon(b.get(key)) !== canon(side.get(key))) return guess(); // changed on one side, taken out on the other
      }
    }
    const kept = [...b.keys()].filter((key) => o.has(key) && t.has(key));
    const order = (side: Map<string, unknown>): string => canon([...side.keys()].filter((key) => b.has(key) && o.has(key) && t.has(key)));
    const [ob, oo, ot] = [canon(kept), order(o), order(t)];
    if (oo !== ob && ot !== ob && oo !== ot) return guess();
    const [first, second] = oo === ob && ot !== ob ? [t, o] : [o, t];
    // One pass over each list: a decision's tags have no limit, so a list can be as long as a request.
    const merged: unknown[] = [];
    const behind = new Map<string, unknown[]>();
    let at = merged; // what stands before every entry that the first list has too
    for (const key of second.keys()) {
      if (!out.has(key)) continue;
      if (first.has(key)) behind.set(key, (at = []));
      else at.push(out.get(key));
    }
    for (const key of first.keys()) {
      if (!out.has(key)) continue;
      merged.push(out.get(key));
      for (const x of behind.get(key) ?? []) merged.push(x);
    }
    return merged;
  };
}
