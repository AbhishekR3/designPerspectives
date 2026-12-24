/**
 * Edit operations for acknowledgements of findings (Wave 6, MOD-19): say that a finding was seen and why it is fine, and take
 * that back. The data (`dp.acks` on the object the finding is about) is described in ackData.ts, the findings in findings.ts.
 *
 * Which findings there are now, and whether one may be acknowledged at all (an error may not), is the caller's to check: it
 * recomputes the findings and passes the finding's own target. These functions keep to the stored form only.
 *
 * This module imports targets.ts, which imports modelEdits.ts through diagrams.ts: modelEdits.ts must never import it.
 */

import { ackProblems, ACKS_KEY, FINDING_ID, isAbout, readAcks, writeAcks, type StoredAck } from "./ackData.js";
import { ModelError, type Index } from "./modelEdits.js";
import { holderOf, type Holder } from "./targets.js";
import { cleanAttacher } from "./util.js";
import { VIEW_LISTS, type Workspace } from "./workspace.js";
import { ACK_REASON_MAX, ACKS_PER_OBJECT, type Acknowledgement, type ObjectTarget } from "../shared/types.js";

export interface AcknowledgeInput {
  /** The finding's ID, as findings.ts gives it for `target`. */
  finding: string;
  /** The person's words, as sent. */
  reason: unknown;
  /** Who acknowledges, set by the server; null or left out when not known. */
  by?: string | null;
  /** YYYY-MM-DD, set by the server. */
  date: string;
}

// Control characters but the tab and the line feed: a terminal acts on them, and `dp diff` prints the reason.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** The reason of an acknowledgement: line endings made "\n", control characters made spaces, trimmed, 1 to ACK_REASON_MAX characters. */
export function cleanAckReason(v: unknown): string {
  const text = typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(CONTROL, " ").trim() : "";
  if (!text) throw new ModelError("Acknowledging a finding needs a reason.");
  if (text.length > ACK_REASON_MAX) throw new ModelError(`A reason is at most ${ACK_REASON_MAX} characters; this one is ${text.length}.`);
  return text;
}

/** Every object that can hold acknowledgements, with the target it stands for: the project, then the elements, the relationships and the views. */
export function* ackHolders(ws: Workspace, idx: Index | null): Generator<{ holder: Holder; target: ObjectTarget }> {
  yield { holder: ws, target: { type: "project" } };
  if (!idx) return;
  for (const [id, el] of idx.elements) yield { holder: el, target: { type: "element", id } };
  for (const [id, r] of idx.relationships) yield { holder: r, target: { type: "relationship", id } };
  for (const list of VIEW_LISTS) for (const v of ws.views[list]) yield { holder: v, target: { type: "diagram", id: v.key } };
}

const nameOf = (idx: Index, t: ObjectTarget): string => {
  if (t.type === "project") return "the project";
  if (t.type === "diagram") return `view "${t.id}"`;
  return `"${idx.elements.get(t.id)?.name ?? t.id}"`;
};

/** Refuse to write over a stored value that cannot be read, or that holds something dp would lose. */
function usable(idx: Index, holder: Holder, target: ObjectTarget): void {
  const problems = ackProblems(holder.properties?.[ACKS_KEY]);
  if (problems.length) throw new ModelError(`The acknowledgements stored on ${nameOf(idx, target)} cannot be used: ${problems[0]} Fix ${ACKS_KEY} there in workspace.json first.`);
}

/**
 * Acknowledge a finding: store the reason on the object the finding is about. A finding acknowledged before gets the new
 * reason, name and date, in its place in the list; a new one goes at the end. The view of a diagram that was never laid out
 * is made. Returns what is stored.
 */
export function acknowledgeFinding(ws: Workspace, idx: Index, target: ObjectTarget, input: AcknowledgeInput): Acknowledgement {
  const { finding, date } = input;
  if (typeof finding !== "string" || !FINDING_ID.test(finding)) throw new ModelError("That is not the ID of a finding.");
  if (!isAbout(finding, target)) throw new ModelError("That finding is about something else.");
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ModelError("An acknowledgement needs a date (YYYY-MM-DD).");
  const reason = cleanAckReason(input.reason);
  const holder = holderOf(ws, idx, target, true)!;
  usable(idx, holder, target);
  const list = readAcks(holder);
  const at = list.findIndex((a) => a.finding === finding);
  if (at < 0 && list.length >= ACKS_PER_OBJECT) throw new ModelError(`One object holds at most ${ACKS_PER_OBJECT} acknowledgements. Clear one that is no longer needed first.`);
  const next: StoredAck = { ...(at < 0 ? {} : list[at]), finding, reason, date };
  if (input.by) next.by = cleanAttacher(input.by);
  else delete next.by;
  if (at < 0) list.push(next);
  else list[at] = next;
  writeAcks(holder, list);
  return { finding, reason, ...(next.by === undefined ? {} : { by: next.by }), date };
}

/**
 * Take an acknowledgement back, wherever it is stored: also one whose finding is gone (stale), and one on an object its ID
 * was not made for (a file edited by hand). Returns the targets it was stored on. A ModelError when there is none.
 */
export function clearAcknowledgement(ws: Workspace, idx: Index, finding: string): ObjectTarget[] {
  const out: ObjectTarget[] = [];
  for (const { holder, target } of ackHolders(ws, idx)) {
    if (holder.properties?.[ACKS_KEY] === undefined) continue;
    const list = readAcks(holder);
    if (!list.some((a) => a.finding === finding)) continue;
    usable(idx, holder, target);
    writeAcks(
      holder,
      list.filter((a) => a.finding !== finding),
    );
    out.push(target);
  }
  if (!out.length) throw new ModelError("That finding is not acknowledged. It may have been cleared already.");
  return out;
}
