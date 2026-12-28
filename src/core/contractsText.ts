/**
 * The contracts of a model as `dp contracts` prints them, and what of them fails `--fail-on` (Wave 13). Pure: the list of
 * `contractsResponse` (and what the engine found) in, text and reasons out. Every text that comes from the model or a file is cleaned
 * for a terminal.
 */

import { contractProblems, CONTRACT_KEY, CONTRACT_SEEN_KEY, isContractKind, markProblems } from "./contractData.js";
import { STOPPED } from "./contractReader.js";
import type { ContractsFound } from "./contracts.js";
import { lineName } from "./findings.js";
import type { Index } from "./modelEdits.js";
import { terminalLine } from "./util.js";
import { contractKindWords, contractWords, REFERS_ELSEWHERE } from "../shared/contractText.js";
import type { ContractItem, ContractRow, ContractsResponse, ContractState } from "../shared/types.js";

/** What `dp contracts --fail-on` takes. */
export const CONTRACT_FAIL_ON = ["breaking", "any"] as const;
export type ContractFailOn = (typeof CONTRACT_FAIL_ON)[number];

const STATE_WORDS: Record<ContractState, string> = {
  breaking: "breaking",
  changed: "changed",
  unreadable: "cannot be read",
  "not-checked": "not looked at",
  unchecked: "not checked yet",
  same: "as checked",
};
/** The states in the order of the count at the end. */
const STATES = Object.keys(STATE_WORDS) as ContractState[]; // the keys of a Record over the union are its members

/** Every use of a contract once: the same file on two relationships gives the same use in both blocks. */
const usesOf = (contracts: readonly ContractRow[]): ContractItem[] => [...new Map(contracts.flatMap((c) => c.items).map((i) => [`${i.consumer.relationshipId} ${i.id}`, i])).values()];

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** One block for each contract, then the counts. `dp cannot tell`: relationships that may use a contract, where the model does not say. */
export function contractsText(index: Index, { contracts, notChecked }: ContractsResponse): string {
  if (!contracts.length) return "No relationship has a contract.\n";
  const lines: string[] = [];
  const add = (text: string): void => void lines.push(terminalLine(text));
  for (const c of contracts) {
    block(index, c, add);
    lines.push("");
  }
  const items = usesOf(contracts);
  const byState = STATES.flatMap((s) => {
    const n = items.filter((i) => i.state === s).length;
    return n ? [`${n} ${STATE_WORDS[s]}`] : [];
  });
  // None that dp could look at is not the same as none: a file that cannot be read has users all the same.
  add(`${count(contracts.length, "contract")}${items.length ? `, ${count(items.length, "use")}: ${byState.join(", ")}` : ""}.`);
  const unknown = contracts.reduce((n, c) => n + c.cannotTell, 0);
  if (unknown) add(`dp cannot tell: ${count(unknown, "relationship")} may use a contract, counted under each.`);
  if (items.some((i) => i.text.includes(REFERS_ELSEWHERE))) add("Some of them refer to another file, which dp does not follow: a change there is not seen.");
  if (notChecked) add(notChecked);
  return lines.join("\n") + "\n";
}

/**
 * Whether the model says that nobody uses a contract. Of an OpenAPI file its own line always does, also when dp cannot tell which
 * operations; of a kind that dp does not know, and where it stopped before it had looked, nobody can say.
 */
const isUnused = ({ ref, items, problems }: ContractRow): boolean => !items.length && isContractKind(ref.kind) && ref.kind !== "openapi" && !problems.some((p) => p.text.includes(STOPPED));

function block(index: Index, c: ContractRow, add: (text: string) => void): void {
  const r = index.relationships.get(c.relationshipId);
  const { kind, file, pointer, direction } = c.ref;
  const what = file === undefined ? contractWords(c.ref) : [contractKindWords(kind), file, pointer, direction && `(${direction})`].filter(Boolean).join(" ");
  add(`${c.producers.map((p) => p.name).join(", ") || "dp cannot tell who"}: ${what}`);
  add(`  On the relationship ${r ? lineName(index, r) : c.relationshipId}${r?.description ? ` "${r.description}"` : ""}`);
  for (const i of c.items) item(i, add);
  if (isUnused(c)) add("  Nobody is known to use it.");
  for (const p of c.problems) add(`  Problem: ${p.text}${p.acknowledged ? " (acknowledged)" : ""}`);
  if (c.cannotTell) add(`  dp cannot tell whether ${count(c.cannotTell, "more relationship")} ${c.cannotTell === 1 ? "uses" : "use"} it.`);
}

function item(i: ContractItem, add: (text: string) => void): void {
  add(`  ${i.consumer.name}, ${i.what}: ${STATE_WORDS[i.state]}${i.acknowledged ? " (acknowledged)" : ""}`);
  add(`    ${i.text}`);
  if (i.checked) add(`    Checked${i.checked.by === undefined ? "" : ` by ${i.checked.by}`} on ${i.checked.date}.`);
}

/**
 * Why `dp contracts --fail-on` fails, a sentence each on standard error; none when it passes. What a rule that is off, or an
 * acknowledgement, keeps quiet does not fail. What dp could not look at does: a run that looked at nothing must not read as passed.
 */
export function contractFailures(level: ContractFailOn, index: Index, { contracts, notChecked }: ContractsResponse, found: ContractsFound | null): string[] {
  const open = (x: { finding: string | null; acknowledged: boolean }): boolean => x.finding !== null && !x.acknowledged;
  const fails = (i: ContractItem): boolean => {
    if (!open(i)) return false;
    if (i.state === "breaking") return true;
    if (i.state === "unreadable") return level === "any" || i.checked !== null;
    return level === "any" && i.state === "changed";
  };
  const out: string[] = [];
  const items = usesOf(contracts).filter(fails).length;
  // A problem that no use of the contract shows, such as an endpoint that the file has no operation for. Of a kind that this dp does not know nothing was looked at.
  const problems = contracts.flatMap((c) => (level === "any" || !isContractKind(c.ref.kind) ? c.problems : [])).filter(open).length;
  if (items || problems) out.push(`Failed: ${[...(items ? [count(items, "use")] : []), ...(problems ? [count(problems, "problem")] : [])].join(" and ")} to look at.`);
  const unseen = (found?.contracts ?? []).some(
    (c) => c.ref.file !== undefined && (notChecked !== null || c.items.some((i) => i.state === "not-checked") || c.problems.some((p) => p.state === "not-checked")),
  );
  if (unseen && notChecked) out.push(`Failed: ${notChecked}`);
  else if (unseen && !found?.isCut) out.push("Failed: dp could not look at a contract file.");
  if (found?.isCut) out.push("Failed: dp stopped before it had looked at every contract.");
  const broken = [...index.relationships.values()].some((r) => contractProblems(r.properties?.[CONTRACT_KEY]).length || markProblems(r.properties?.[CONTRACT_SEEN_KEY]).length);
  if (broken) out.push("Failed: the model holds a contract, or a mark of one, that dp cannot read. dp check says which.");
  return out;
}
