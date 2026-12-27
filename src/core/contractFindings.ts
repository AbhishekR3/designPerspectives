/**
 * The findings about contracts (Wave 13): what changed since it was checked, what nobody checked, what dp cannot read, and live calls that
 * do not look like the example data. The first four are made from what `contractsOf` found (contracts.ts), the last one from the shapes of
 * calls that the caller gives. Their keys are described in the table (src/shared/rules.ts).
 *
 * A finding about a consumer tells of the contract's relationship, of who makes what it describes and what holds that, so all of them are
 * in `involved`: a person who may not see one of them is not told of it.
 */

import { ACKS_KEY, readAcks, ruleOf } from "./ackData.js";
import { byText } from "./contractCanon.js";
import { SAMPLE_PART } from "./contractFields.js";
import { differenceText, GONE, hidesContract, idOf, problemText, type ContractsFound, type FoundContract, type FoundItem, type FoundProblem } from "./contracts.js";
import { STOPPED } from "./contractReader.js";
import { isProblem, sampleShape } from "./contractShape.js";
import { endsAsEvidence, inGroup, lineName, restingOnAll, type FindingKey, type Found, type NotRun, type ProducerResult } from "./findings.js";
import { EXAMPLE_KEY, type Index } from "./modelEdits.js";
import { firstNames, listed, nameIn, oneLine, plural } from "./rules/context.js";
import { str } from "./util.js";
import { contractChangesText, firstOf, REFERS_ELSEWHERE } from "../shared/contractText.js";
import type { RuleId } from "../shared/rules.js";
import type { FindingEvidence } from "../shared/types.js";

/** The rules that hold a contract against its marks, and the one about contracts dp cannot read. */
export const MARK_RULES = ["contract/breaking", "contract/changed", "contract/unchecked"] as const satisfies readonly RuleId[];
export const CONTRACT_RULES = [...MARK_RULES, "contract/unreadable"] as const satisfies readonly RuleId[];

const NOBODY_CHECKED = oneLine((n) => `${plural(n, "contract is", "contracts are")} not checked yet`);

const quoted = (idx: Index, ids: readonly string[]): string[] => ids.map((id) => `"${nameIn(idx, id)}"`);
const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** One use of a contract by a consumer, with the contract it is of. */
interface Use {
  item: FoundItem;
  contract: FoundContract;
}

/** What the service does with what a contract describes, by its direction: for one service, and for several. */
const DOES = { response: ["answers", "answer"], request: ["takes", "take"], message: ["sends", "send"], data: ["writes", "write"], both: ["takes and answers", "take and answer"] } as const;

/** What the uses are of, within a sentence: `what "Payments" answers (POST /api/payments)`, `the example data of "Web → Payments"`. */
function subjectOf(idx: Index, uses: readonly Use[], producers: readonly string[]): string {
  const { ref, data } = uses[0]!.contract;
  if (ref.file === undefined) return `the example data of ${firstNames([...new Set(uses.map((u) => u.contract.relationshipId))].map((id) => `"${lineName(idx, idx.relationships.get(id)!)}"`))}`;
  const what = firstOf([...new Set(uses.map((u) => u.item.what))], 3, ", ");
  if (!producers.length) return `the data ${what}`;
  const does = DOES[ref.direction ?? (data.length ? "data" : "both")][producers.length === 1 ? 0 : 1];
  return `what ${firstNames(quoted(idx, producers))} ${does} (${what})`;
}

/** The finding about one or more uses that share a key. */
function useFinding(idx: Index, key: FindingKey, uses: readonly Use[]): Found {
  const [{ item }] = uses as readonly [Use, ...Use[]];
  const producers = [...new Set(uses.flatMap((u) => u.contract.producers))];
  const subject = subjectOf(idx, uses, producers);
  const consumer = `"${nameIn(idx, item.elementId)}"`;
  const mark = item.checked?.mark;
  const file = item.of.file;
  const marks = 'press "Mark as checked"';
  const was = mark ? `It was checked on ${mark.date}${item.checked?.isMoved ? `, when the file was ${mark.file}` : ""}. ` : "";
  let title: string;
  let detail: string;
  if (item.hash === GONE) {
    title = `${item.what} of ${firstNames(quoted(idx, producers))} is gone, and ${consumer} uses it`;
    detail = `${file} has no operation for ${item.what} any more. ${was}Look at what ${consumer} does with it, then take the endpoint off the relationship, or ${marks}.`;
  } else if (item.state === "breaking") {
    title = `${capital(subject)} changed in a way that can break ${consumer}`;
    detail = `${was}Since then: ${contractChangesText(item.changes)}. Look at what ${consumer} does with it, then ${marks}.`;
  } else if (item.state === "changed") {
    title = `${capital(subject)} changed since it was checked for ${consumer}`;
    detail = `${was}${differenceText(item)} dp cannot tell whether that breaks ${consumer}. Look at it, then ${marks}.`;
  } else {
    title = `Not checked for ${consumer} yet: ${subject}`;
    detail = mark
      ? `It was checked on ${mark.date} by a version of dp that compares in another way, so dp cannot say whether it changed since. Look at it again, then ${marks}.`
      : `Nobody marked it as checked, so dp cannot say when it changes. Look at it and at what ${consumer} does with it, then ${marks}.`;
  }
  const lines = [...new Set(uses.map((u) => u.contract.relationshipId))];
  // Each element that a text shows by name.
  const named = [item.elementId, ...producers, ...(file === undefined ? lines.flatMap((id) => endsAsEvidence(idx, idx.relationships.get(id)!).flatMap((e) => e.element ?? [])) : [])];
  const evidence: FindingEvidence[] = [...(file === undefined ? [] : [{ path: file }]), ...listed([...new Set(named)].map((element) => ({ element })))];
  return {
    ...key,
    title,
    detail,
    evidence,
    involved: [...new Set([item.relationshipId, item.elementId, ...lines, ...producers, ...uses.flatMap((u) => u.contract.restsOn)])],
    ...(uses.some((u) => u.item.refsElsewhere) ? { couldNotCheck: [REFERS_ELSEWHERE] } : {}),
    line:
      item.state === "unchecked"
        ? inGroup(NOBODY_CHECKED, `${subject} for ${consumer}`)
        : `${title}${
            item.state === "breaking" && item.hash !== GONE
              ? `: ${firstOf(
                  item.changes.map((c) => contractChangesText([c])),
                  3,
                )}`
              : ""
          }.`,
  };
}

/** The finding about a contract, or a part of it, that dp cannot use. */
function unreadable(idx: Index, contract: FoundContract, key: FindingKey, problem: FoundProblem): Found {
  const { relationshipId, ref } = contract;
  const { text, lines } = problem;
  const r = idx.relationships.get(relationshipId)!;
  const name = `the contract of "${lineName(idx, r)}"`;
  const isWhole = key.facts[4] === "";
  const at = ref.file ?? (ref.kind === "sample" ? "the example data" : ref.kind);
  return {
    ...key,
    title: isWhole ? `dp cannot use ${name}: ${at}` : `dp cannot use a part of ${name}: ${at}`,
    detail: `${problemText(contract, problem)} Until this is fixed dp cannot say when it changes.`,
    evidence: [...(ref.file === undefined ? [] : [{ path: ref.file }]), ...endsAsEvidence(idx, r)],
    involved: [relationshipId],
    ...(lines.length ? { restsOn: restingOnAll(lines) } : {}),
    line: `${capital(name)} cannot be used: ${text}.`,
  };
}

/** What is said of the contracts of a model; `found` is null for one without any. */
export function contractFindings(idx: Index, found: ContractsFound | null): ProducerResult {
  if (!found) return { rules: CONTRACT_RULES, found: [] };
  const { contracts } = found;
  const uses = new Map<string, { key: FindingKey; uses: Use[] }>();
  const out: Found[] = [];
  for (const contract of contracts) {
    for (const p of contract.problems) if (p.finding) out.push(unreadable(idx, contract, p.finding, p));
    for (const item of contract.items) {
      if (!item.finding || item.state === "unreadable") continue;
      const id = idOf(item.finding);
      const known = uses.get(id);
      if (known) known.uses.push({ item, contract });
      else uses.set(id, { key: item.finding, uses: [{ item, contract }] });
    }
  }
  // The same file can be on a relationship that a person sees and on one that they do not: they are told by the first one alone.
  const { hides } = found;
  for (const { key, uses: all } of uses.values()) {
    const seen = hides ? all.filter((u) => !hidesContract(hides, u.contract)) : all;
    out.push(useFinding(idx, key, seen.length ? seen : all));
  }
  return { rules: CONTRACT_RULES, found: out, notRun: notLooked(idx, found) };
}

/** What was not checked: every file, or some of them; and what could not be told of a contract whose findings somebody acknowledged. */
function notLooked(idx: Index, { contracts, notChecked }: ContractsFound): NotRun[] {
  const withFile = contracts.filter((c) => c.ref.file !== undefined);
  if (notChecked !== null) return [{ rules: CONTRACT_RULES, reason: notChecked, restsOn: restingOnAll(new Set(withFile.map((c) => c.relationshipId))) }];
  const out: NotRun[] = [];
  const closed = new Map<string, FoundContract[]>();
  for (const c of withFile) {
    for (const p of c.problems) {
      if (p.state !== "not-checked") continue;
      const why = p.text.slice(c.ref.file!.length + 2);
      const list = closed.get(why);
      if (list) list.push(c);
      else closed.set(why, [c]);
    }
  }
  // One without a file is of the example data of a relationship, which is there: only the end of the run keeps dp from it.
  const cut = contracts.filter((c) => c.ref.file === undefined && c.problems.some((p) => p.state === "not-checked"));
  if (cut.length) {
    out.push({
      rules: CONTRACT_RULES,
      reason: `The example data of ${plural(cut.length, "relationship was", "relationships were")} not checked: ${STOPPED}.`,
      restsOn: restingOnAll(cut.map((c) => c.relationshipId)),
    });
  }
  for (const [why, list] of closed) {
    const files = [...new Set(list.map((c) => c.ref.file!))].sort(byText);
    out.push({
      rules: CONTRACT_RULES,
      reason: `${plural(files.length, "contract file was", "contract files were")} not checked (${firstNames(files)}): ${why}.`,
      restsOn: (hides) => hides.any(list.map((c) => c.relationshipId)) || files.some((f) => hides.path(f)),
    });
  }
  // An acknowledged change is not gone because the file cannot be read today.
  const isAcknowledged = (id: string): boolean => {
    const r = idx.relationships.get(id);
    return !!r?.properties?.[ACKS_KEY] && readAcks(r).some((a) => MARK_RULES.some((rule) => rule === ruleOf(a.finding)));
  };
  const lost = contracts.filter((c) => c.problems.some((p) => p.state === "unreadable") && [c.relationshipId, ...c.items.map((i) => i.relationshipId), ...c.cannotTell].some(isAcknowledged));
  if (lost.length) out.push({ rules: MARK_RULES, reason: "What changed in the contracts that dp cannot read is not known.", restsOn: restingOnAll(lost.map((c) => c.relationshipId)) });
  return out;
}

// ------------------------------------------------------------------ live calls

/** The shape of one side of the last call on a relationship, as `sampleShape` gives it (its fields of the part "sample"): the names and types at the top level, never a value. */
export interface LiveShape {
  relationshipId: string;
  side: "request" | "response";
  fields: Readonly<Record<string, string>>;
}

/** Names of a call that a text may show: a key like an ID or an address can be a value. */
const PLAIN = /^(?:\[\]\.)?[A-Za-z_$][\w$-]{0,59}$/;
const NAMES_SHOWN = 10;

/** What a call has more, has not and has as another type than a sample; a value that is null says nothing about its type, and an empty list nothing about what is in it. */
function unlike(sample: Readonly<Record<string, string>>, live: Readonly<Record<string, string>>): { added: string[]; gone: string[]; changed: string[] } {
  const of = (from: Readonly<Record<string, string>>, name: string): string | undefined => (Object.hasOwn(from, name) ? from[name] : undefined);
  const isEmptyList = (f: Readonly<Record<string, string>>): boolean => of(f, "") === "array" && of(f, "[]") === undefined;
  const isList = of(sample, "") === "array" && of(live, "") === "array";
  if (isList && (isEmptyList(sample) || isEmptyList(live))) return { added: [], gone: [], changed: [] };
  const names = [...new Set([...Object.keys(sample), ...Object.keys(live)])].sort(byText);
  return {
    added: names.filter((n) => of(sample, n) === undefined),
    gone: names.filter((n) => of(live, n) === undefined),
    changed: names.filter((n) => {
      const [a, b] = [of(sample, n), of(live, n)];
      return a !== undefined && b !== undefined && a !== b && a !== "null" && b !== "null";
    }),
  };
}

/** Names in a sentence; those that could be a value are counted. */
function shownNames(names: readonly string[]): string {
  const plain = names.filter((n) => PLAIN.test(n)).map((n) => `"${n.replace(/^\[\]\./, "")}"`);
  const shown = plain.slice(0, NAMES_SHOWN);
  const more = names.length - shown.length;
  if (!shown.length) return plural(more, "field");
  return `${shown.join(", ")}${more ? ` and ${more} more` : ""}`;
}

/** Relationships whose last call has not the shape of their example data, neither in what was asked nor in what was answered. */
export function liveShapes(idx: Index, live: readonly LiveShape[]): ProducerResult {
  const rules = ["contract/live-shape"] as const;
  const calls = new Map<string, LiveShape[]>();
  for (const l of live) calls.set(l.relationshipId, [...(calls.get(l.relationshipId) ?? []), l]);
  const found: Found[] = [];
  const skipped: FindingKey[] = [];
  for (const [id, r] of idx.relationships) {
    const example = str(r.properties?.[EXAMPLE_KEY]);
    if (!example.trim()) continue;
    const key: FindingKey = { rule: "contract/live-shape", target: { type: "relationship", id }, facts: [] };
    const seen = calls.get(id);
    const shape = seen ? sampleShape(example) : null;
    // No call was seen, or the example is no JSON: neither alike nor not.
    if (!seen || !shape || isProblem(shape)) {
      skipped.push(key);
      continue;
    }
    const sample = shape.whole().fields?.[SAMPLE_PART] ?? {};
    const all = seen.map(({ side, fields }) => ({ side, ...unlike(sample, fields) }));
    const size = (d: { added: string[]; gone: string[]; changed: string[] }): number => d.added.length + d.gone.length + d.changed.length;
    if (all.some((d) => !size(d))) continue;
    const near = all.reduce((a, b) => (size(b) < size(a) ? b : a));
    const name = lineName(idx, r);
    const say = (what: string, names: readonly string[]): string[] => (names.length ? [`${what}: ${shownNames(names)}.`] : []);
    const isWhole = (list: readonly string[]): boolean => list.some((n) => n === "" || n === "[]");
    const words =
      isWhole(near.changed) || isWhole(near.added) || isWhole(near.gone)
        ? ["One of them is a list or a single value and the other one is not."]
        : [...say("Only in the call", near.added), ...say("Only in the example data", near.gone), ...say("Of another type", near.changed)];
    found.push({
      ...key,
      title: `The last call of "${name}" does not look like its example data`,
      detail: `Compared with the ${near.side === "request" ? "request" : "answer"}. ${words.join(" ")} Only the names and types at the top level are compared. Correct the example data, or find out why the call is different.`,
      evidence: endsAsEvidence(idx, r),
      involved: [id],
      line: `The last call of "${name}" does not look like its example data.`,
    });
  }
  return { rules, found, skipped };
}
