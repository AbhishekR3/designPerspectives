/**
 * Acknowledgements of findings as stored data (Wave 6, MOD-19): `dp.acks`, a JSON list of `{finding, reason, by, date}` (the
 * `Acknowledgement` type in src/shared/types.ts) on the object a finding is about: an element, a relationship, a view, or
 * the workspace for a finding about the project. This module reads, writes and checks them and makes the IDs of findings; the
 * edit operations are in acknowledgements.ts, the findings themselves in findings.ts.
 *
 * A finding's ID is `<rule>:<target half>-<facts half>`; each half is the first 10 hex characters of a sha1.
 *   - the rule is everything before the last colon (a rule may hold "/", never ":");
 *   - the target half is made from the target's type and ID ("project" alone for the project);
 *   - the facts half is made from the rule's key facts (`RULES` in src/shared/rules.ts lists them per rule).
 * So an ID stays the same while the text, the counts or the names in a finding change. An element keeps its ID when it is
 * renamed; a change of an ID (`rewriteIds` in modelEdits.ts) calls `retargetAcks`, and the rows of design reviews follow with
 * `retargeter`.
 *
 * This module imports only util.ts and shared types, so modelEdits.ts, modelUnits.ts, workspace.ts and validate.ts can all
 * use it without an import cycle.
 */

import { inlineJson, isObj, sha1, type Obj } from "./util.js";
import { ACK_REASON_MAX, ACKS_PER_OBJECT, type Acknowledgement, type ObjectTarget } from "../shared/types.js";

export const ACKS_KEY = "dp.acks";

/** A finding's ID: a rule, then the two halves. */
export const FINDING_ID = /^[A-Za-z0-9][A-Za-z0-9./_-]{0,119}:[0-9a-f]{10}-[0-9a-f]{10}$/;
const ACK_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** An object that keeps `dp.*` properties: an element, a relationship, a view or the workspace. */
type Holder = { properties?: Record<string, string> | null };

/** A stored acknowledgement, with any fields dp does not know kept as they are. */
export type StoredAck = Acknowledgement & Obj;

// ------------------------------------------------------------------ the IDs of findings

/** The length of a half. */
const HALF = 10;
const half = (parts: readonly string[]): string => sha1(JSON.stringify(parts)).slice(0, HALF);

/** The half of a finding's ID that stands for its target. */
export const targetHalf = (target: ObjectTarget): string => half(target.type === "project" ? ["project"] : [target.type, target.id]);

/** The ID of a finding: its rule, its target and its key facts (their order counts). */
export const findingId = (rule: string, target: ObjectTarget, facts: readonly string[]): string => `${rule}:${targetHalf(target)}-${half(facts)}`;

/** The rule of a finding's ID ("" when it has none). */
export const ruleOf = (id: string): string => id.slice(0, Math.max(0, id.lastIndexOf(":")));

/** Whether a finding is one about a contract (Wave 13), by its ID. A person whose role has a "Cannot see" list sees no acknowledgement of one: it can rest on a line that is hidden from them, and its ID does not say so. */
export const onContract = (id: string): boolean => ruleOf(id).startsWith("contract/");

/** Whether a finding's ID was made for this target. */
export const isAbout = (id: string, target: ObjectTarget): boolean => id.slice(id.lastIndexOf(":") + 1).startsWith(`${targetHalf(target)}-`);

/** The finding IDs of objects that got a new ID, from pairs of old and new target: gives the ID a finding has now, and any other finding's as it is. */
export function retargeter(pairs: Iterable<readonly [ObjectTarget, ObjectTarget]>): (finding: string) => string {
  const halves = new Map([...pairs].map(([was, now]) => [targetHalf(was), targetHalf(now)]));
  return (finding) => {
    if (!FINDING_ID.test(finding)) return finding;
    const at = finding.lastIndexOf(":") + 1;
    const now = halves.get(finding.slice(at, at + HALF));
    return now === undefined ? finding : `${finding.slice(0, at)}${now}${finding.slice(at + HALF)}`;
  };
}

// ------------------------------------------------------------------ reading and writing

const KNOWN = ["finding", "reason", "by", "date"];

/** One stored entry, or null when it is not a usable acknowledgement. */
function entry(v: unknown): StoredAck | null {
  if (!isObj(v)) return null;
  if (typeof v.finding !== "string" || !v.finding || typeof v.reason !== "string" || typeof v.date !== "string") return null;
  if (v.by !== undefined && (typeof v.by !== "string" || !v.by)) return null;
  return { ...v } as StoredAck;
}

/** The acknowledgements on an object, in stored order. Tolerant: unreadable JSON gives [], entries that are not usable and
 *  a finding named again are left out. */
export function readAcks(h: Holder | null | undefined): StoredAck[] {
  const raw = h?.properties?.[ACKS_KEY];
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: StoredAck[] = [];
  const seen = new Set<string>();
  for (const v of data) {
    const a = entry(v);
    if (!a || seen.has(a.finding)) continue;
    seen.add(a.finding);
    out.push(a);
  }
  return out;
}

/** The stored form of one acknowledgement: known fields first in a fixed order, then unknown fields as they were. */
function stored(a: StoredAck): Obj {
  const o: Obj = { finding: a.finding, reason: a.reason };
  if (a.by !== undefined) o.by = a.by;
  o.date = a.date;
  for (const [k, v] of Object.entries(a)) if (!KNOWN.includes(k) && v !== undefined) o[k] = v;
  return o;
}

/** The `dp.acks` text for a list (the same bytes for the same list). */
export function acksText(list: readonly StoredAck[]): string {
  return inlineJson(list.map(stored));
}

/** Store the list on the object; an empty list removes the key (and an empty properties map). */
export function writeAcks(h: Holder, list: readonly StoredAck[]): void {
  const props = { ...(h.properties ?? {}) };
  if (list.length) props[ACKS_KEY] = acksText(list);
  else delete props[ACKS_KEY];
  h.properties = Object.keys(props).length ? props : null;
}

/** Whether the stored text is exactly what `writeAcks` writes for what `readAcks` reads (so it can be split into units and
 *  put back byte for byte). */
export function acksStoredCanonically(h: Holder | null | undefined): boolean {
  const raw = h?.properties?.[ACKS_KEY];
  return raw !== undefined && ackProblems(raw).length === 0 && acksText(readAcks(h)) === raw;
}

/** What is wrong with a stored `dp.acks` value, in plain sentences (none when it is fine). */
export function ackProblems(raw: string | null | undefined): string[] {
  if (raw === undefined || raw === null) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return ["Its acknowledgements (dp.acks) cannot be read: the value is not JSON."];
  }
  if (!Array.isArray(data)) return ["Its acknowledgements (dp.acks) cannot be read: the value is not a list."];
  const out: string[] = [];
  if (data.length > ACKS_PER_OBJECT) out.push(`It has ${data.length} acknowledgements; the limit is ${ACKS_PER_OBJECT}.`);
  const seen = new Set<string>();
  data.forEach((v, i) => {
    const n = `Acknowledgement ${i + 1}`;
    if (!isObj(v)) {
      out.push(`${n} is not an object.`);
      return;
    }
    if (typeof v.finding !== "string" || !FINDING_ID.test(v.finding)) out.push(`${n} does not name a finding by its ID.`);
    else if (seen.has(v.finding)) out.push(`Two acknowledgements are of the same finding (${v.finding}).`);
    else seen.add(v.finding);
    if (typeof v.reason !== "string" || !v.reason.trim()) out.push(`${n} has no reason.`);
    else if (v.reason.length > ACK_REASON_MAX) out.push(`${n} has a reason of ${v.reason.length} characters; the limit is ${ACK_REASON_MAX}.`);
    if (v.by !== undefined && (typeof v.by !== "string" || !v.by.trim())) out.push(`${n} names who acknowledged it with something that is not a name.`);
    if (typeof v.date !== "string" || !ACK_DATE.test(v.date)) out.push(`${n} has no usable date (YYYY-MM-DD).`);
  });
  return out;
}

/**
 * Carry the acknowledgements on an object over to its new ID: the target half of each finding ID is rewritten where it is the
 * old target's. Writes nothing when nothing changes, and nothing when the stored value has problems (a value dp cannot
 * read is never written over). Returns whether it changed the object.
 */
export function retargetAcks(holder: Holder, oldTarget: ObjectTarget, newTarget: ObjectTarget): boolean {
  const raw = holder.properties?.[ACKS_KEY];
  if (raw === undefined || ackProblems(raw).length) return false;
  const list = readAcks(holder);
  const next = targetHalf(newTarget);
  let changed = false;
  for (const a of list) {
    if (!isAbout(a.finding, oldTarget)) continue;
    const facts = a.finding.slice(a.finding.lastIndexOf("-") + 1);
    const id = `${ruleOf(a.finding)}:${next}-${facts}`;
    if (id === a.finding) continue;
    a.finding = id;
    changed = true;
  }
  if (changed) writeAcks(holder, list);
  return changed;
}
