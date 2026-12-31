/**
 * What a coding agent is told of one part of the model (Wave 36): `GET /api/context?for=agent`, `dp context ID --for agent` and, for the
 * path of a file, `GET /api/context?file=`.
 *
 * The agent has the code itself, so no code and no digest is in it: only where the code is. What it cannot read in the code comes first: who
 * uses this part, what it uses and how, the contracts with everybody at both ends, the decisions about it and about what it is in, and the
 * notes. No LLM, and the same model gives the same bytes; only the contract files have a time limit, and the answer says when that ended.
 *
 * - **The version** is the one shown, as the person sees it: everything is worked out from the model without the hidden parts, contracts and
 *   data included, so nobody hidden is counted, and what is only missing because it is hidden is not told of. The lines are looked at once
 *   more as those of a pack are (`linesSeen`).
 * - **The texts** stand in fenced blocks, masked (dataBlocks.ts). The masking takes `session-cache: x`, `session-v2 = on` and
 *   `"Session", "Order"` for a key with a secret value, so dp's rows have none of the three marks right behind an ID, a path or a name. What is
 *   a value there has its mask before the row is written (`behindName`).
 * - **The room** is shared between the blocks. What does not fit is left out whole, and the last block names it.
 * - A mark that a contract was checked is not in it: it names who checked what.
 */

import { createHash } from "node:crypto";
import path from "node:path";
import { cleanRel, READ_MANY_MAX_BYTES, whyNoCode, type CodeSource } from "../core/codeFiles.js";
import { SEARCH_BUDGET_MS } from "../core/codeSearch.js";
import { contractKey, storedContracts } from "../core/contractData.js";
import { ContractReader, ContractText } from "../core/contractReader.js";
import { contractFilesIn } from "../core/contracts.js";
import { relLabel } from "../core/diagrams.js";
import { diagramOf } from "../core/diff.js";
import { endpointWords, heldFacts, ImpactIndex, type ContractImpact, type ContractUser } from "../core/impact.js";
import { CODE_FROM_KEY, CODE_TO_KEY, conditionOf, elementSummary, relationshipSummary, storedCodePaths, storedKeyCode, type Index } from "../core/modelEdits.js";
import { NotFound } from "../core/project.js";
import { realLoose, terminalSafe, UNSEEN, withRealpathMemo } from "../core/util.js";
import { closesPath } from "../core/visibility.js";
import { isVisibleModel } from "../core/visibleModel.js";
import type { Relationship } from "../core/workspace.js";
import { cleanPath, pathIndex } from "../import/interviewGround.js";
import { CONDITION_FLAG_MAX } from "../shared/conditions.js";
import { contractText, firstOf } from "../shared/contractText.js";
import { accessWords } from "../shared/dataAccess.js";
import { builtFor } from "../shared/hidingWords.js";
import {
  SECTIONS,
  type ContextFileContract,
  type ContextFilePart,
  type ContextFileResponse,
  type ContextResponse,
  type ContractRef,
  type Decision,
  type Diagram,
  type KeyCodeEntry,
} from "../shared/types.js";
import { AGENT_TEXT_MAX, ASK_BY_ID, DATA_IN_BLOCKS, noPathsWords, versionWords, within } from "./agentText.js";
import type { ResolvedTarget } from "./commands.js";
import { endpointsPhrase } from "./contextFile.js";
import { decisionItem, fieldLeftOuts, linesSeen, type PackItem } from "./contextPack.js";
import { behindName, block, clean, fitting, inCharacters, masked, openModel, roomOfAll, rowOf, shareOut, type Entry, type OpenModel } from "./dataBlocks.js";
import { searchGate } from "./fileGate.js";
import { diagramText, objectText, oneLine, relationshipLine, stepsPhrase } from "./modelText.js";
import { noteItems, diagramStickyItems, objectStickyItems, objectWords } from "./packNotes.js";
import { redactValue } from "./redact.js";
import { relationshipText, type BmoEnv } from "./runTask.js";
import { visibilityOf } from "./sight.js";

// ------------------------------------------------------------------ the blocks

/** Rows that belong together, with what to call them when there is no room for them; null: rows without a name. */
interface Item extends Entry {
  what: string | null;
}

/** One block of the answer. */
interface Section {
  name: string;
  title: string;
  /** What its rows are, in dp's words. */
  about: string;
  /** Its part of the room, when all blocks are too long. */
  part: number;
  items: Item[];
  /** Where the rest is when there is no room for all of it; none: `ASK_BY_ID`. */
  rest?: string;
  /** Not a list whose end can go: an item that does not fit makes way for the ones after it. */
  isEachAlone?: true;
}

/** What the agent asked about. */
interface Subject {
  /** Its ID and those of everything in it; none for a diagram, whose boxes are `about`. */
  inside: ReadonlySet<string>;
  /** The relationships that are its own: one end of them is in it. Of a relationship itself. */
  lines: ReadonlySet<string>;
  /** The container it is or is in, or null: what that offers and holds is the business of each part of it. */
  box: string | null;
}

interface View extends OpenModel {
  env: BmoEnv;
  impact: () => { index: ImpactIndex; reader: ContractReader };
}

/** The sections of the panels that are in it: all but the cost, which says nothing about the code. */
const SHOWN = SECTIONS.filter((s) => s !== "cost");

const item = (rows: string[], what: string | null, rank: 0 | 1 = 0): Item => ({ rows, what, rank });
/** A text of several lines as rows. It is masked as a whole: a key goes over many lines, and one of them does not look like it. */
const linesOf = (text: string): string[] => masked(terminalSafe(text.trimEnd()).replace(UNSEEN, "")).split("\n");
/** The rows of a text of dp's own, each with the ones below it that are set in. */
function rowItems(text: string): Item[] {
  const out: Item[] = [];
  for (const row of linesOf(text)) {
    const above = out.at(-1);
    if (above && row.startsWith("  ")) above.rows.push(row);
    else out.push(item([row], null));
  }
  return out;
}

// ------------------------------------------------------------------ names, and what stands behind them

const quote = (name: string): string => JSON.stringify(name);
/** A text behind a name. */
const behind = (text: string): string => (text.startsWith('"') ? ` ${text}` : `, ${text}`);

const KIND: Readonly<Record<string, string>> = { softwareSystem: "system" };
type Named = ContextFilePart["parents"][number];
const wordsOf = ({ id, name, kind }: Named): string => `${KIND[kind] ?? kind} ${id} ${quote(name)}`;

/** An object as `objectWords` has it, but what a relationship is for stands behind its name and not in it. */
function thing(idx: Index, id: string): string {
  const r = idx.relationships.get(id);
  const hasEnds = r && idx.elements.has(r.sourceId) && idx.elements.has(r.destinationId);
  return hasEnds ? `${wordsOf({ id, name: relLabel(idx, id), kind: "relationship" })}${r.description ? ` ${quote(r.description)}` : ""}` : objectWords(idx, id);
}

const tagsText = (tags: Readonly<Record<string, string>>): string =>
  Object.entries(tags)
    .map(([group, value]) => `${group} ${quote(value)}`)
    .join(", ");

/** An element, a box or a stage up to its description. */
const boxStart = (words: string, technologies: readonly string[], ...marks: (string | false)[]): string =>
  [words, ...marks, technologies.length && `[${technologies.join(", ")}]`].filter(Boolean).join(" ");

/** One element on one row, with what `elementLine` has of it. */
function partLine(idx: Index, id: string): string {
  const { kind, name, technologies, description, owner, tags, codePaths } = elementSummary(idx, id);
  const more = [owner && `owner ${quote(owner)}`, Object.keys(tags).length && `tags ${tagsText(tags)}`, codePaths.length && `code ${codePaths.join(", ")}`].filter(Boolean).join("; ");
  return `${boxStart(wordsOf({ id, name, kind }), technologies, idx.el(id).location === "External" && "(external)")}${description && behind(oneLine(description))}${more && ` (${more})`}`;
}

/** The text with the condition of a relationship as "flag is value". */
function withCondition(text: string, r: Relationship): string {
  const { flag, value } = conditionOf(r) ?? {};
  if (!flag || !value) return text;
  const start = quote(oneLine(flag, CONDITION_FLAG_MAX)).slice(0, -1);
  return text.replace(`${start} = `, () => `${start} is `);
}

/**
 * The rows of a text that BMO's prompts have too, so that its bytes stay there as they are: without the colon that such a row has right behind
 * a name, an ID or a path. `starts`: the rows up to there.
 */
function apart(text: string, starts: Iterable<string>): string {
  const known = new Set(starts);
  const row = (line: string): string => {
    for (const colon of line.matchAll(/ ?: /g)) {
      const start = line.slice(0, colon.index);
      if (known.has(start)) return start + behind(line.slice(colon.index + colon[0].length));
    }
    return line;
  };
  return text.split("\n").map(row).join("\n");
}

// ------------------------------------------------------------------ relationships

/** The steps of a relationship that a part does, behind the text of it. */
const stepsWords = (idx: Index, r: Relationship, part: string): string =>
  stepsPhrase(idx, r, part)
    .replace(`${part}: `, () => `${part} are `)
    .replaceAll('", "', '"; "');

/** One relationship on one row, with the names of its ends that are not the part asked about. */
function lineItem(idx: Index, r: Relationship, subject: string): Item {
  const [from, to] = [r.sourceId, r.destinationId].map((id) => (id === subject ? null : thing(idx, id)));
  const ends = [from && `from ${from}`, to && `to ${to}`].filter(Boolean).join(", ");
  // Its own before those of what is in it.
  return item([rowOf(`- ${withCondition(relationshipLine(r, true), r)}${endpointsPhrase(r)}${stepsWords(idx, r, subject)}${ends ? ` (${ends})` : ""}`)], r.id, from !== null && to !== null ? 1 : 0);
}

const ROWS_OF_LINES = "Each row: its ID, from which part to which, what for, its technology in brackets, its code, its data, its contracts and its endpoints.";

// ------------------------------------------------------------------ contracts and data

/** The same contract on several lines of one service: whoever has it uses it there. */
interface SharedContract {
  ref: ContractRef;
  on: string[];
  producers: string[];
  data: Set<string>;
  users: ContractUser[];
  unmatched: ContractImpact["unmatched"];
  cannotTell: Set<string>;
}

function sharedContracts(impacts: readonly ContractImpact[]): SharedContract[] {
  const out: SharedContract[] = [];
  const byKey = new Map<string, SharedContract[]>();
  for (const c of impacts) {
    const key = c.ref.file === undefined ? c.relationshipId : contractKey(c.ref);
    const known = byKey.get(key) ?? [];
    byKey.set(key, known);
    let one = c.ref.file === undefined ? undefined : known.find((x) => x.producers.some((p) => c.producers.includes(p)));
    if (!one) {
      one = { ref: c.ref, on: [], producers: [], data: new Set(), users: [], unmatched: [], cannotTell: new Set() };
      known.push(one);
      out.push(one);
    }
    one.on.push(c.relationshipId);
    for (const p of c.producers) if (!one.producers.includes(p)) one.producers.push(p);
    for (const d of c.data) one.data.add(d);
    for (const u of c.users) if (!one.users.some((x) => x.relationshipId === u.relationshipId)) one.users.push(u);
    for (const u of c.unmatched) if (!one.unmatched.some((x) => x.relationshipId === u.relationshipId)) one.unmatched.push(u);
    for (const line of c.cannotTell) one.cannotTell.add(line);
  }
  for (const one of out) for (const u of one.users) one.cannotTell.delete(u.relationshipId);
  return out;
}

/** The most names that a row has of one thing; the rest is counted. */
const NAMES = 10;
const quoted = (names: Iterable<string>): string => firstOf([...names].map(quote), NAMES);
const listed = (list: Iterable<string>): string => firstOf([...list], NAMES, ", ");
/** Elements or relationships with their kinds, IDs and names. */
const things = (idx: Index, ids: Iterable<string>): string => listed([...ids].map((id) => thing(idx, id)));

/** Why the file of a contract said nothing, or null when it was read. */
function unread(reader: ContractReader, ref: ContractRef): string | null {
  if (ref.file === undefined) return null;
  const text = reader.at(ref.file);
  const said = !(text instanceof ContractText) ? text : ref.kind === "openapi" ? text.operations() : null;
  if (said === null || !("state" in said)) return null;
  return said.state === "not-checked" ? `dP did not look at the file: ${said.why}` : `dP cannot use the file: ${said.why}`;
}

/** Every relationship that has a contract, uses it, or may use it: the ones that have it first. */
const linesAt = (c: SharedContract): string[] => [...new Set([...c.on, ...c.users.map((u) => u.relationshipId), ...c.unmatched.map((u) => u.relationshipId), ...c.cannotTell])];

/** A contract with who makes it, then a row for everybody who uses it or may. `own`: the relationships whose rows come first, and have the room first. */
function itemsOfContract({ idx, impact }: View, c: SharedContract, own: ReadonlySet<string>): Item[] {
  const name = contractText(c.ref);
  const why = unread(impact().reader, c.ref);
  const uses = (u: ContractUser): string => [...u.operations.map(endpointWords), ...u.endpoints.map(endpointWords), ...(u.data.length ? [quoted(u.data)] : [])].filter(Boolean).join("; ");
  const head = [`- ${name} (on ${listed(c.on)})`];
  if (c.producers.length) head.push(`  made by ${things(idx, c.producers)}`);
  if (c.data.size) head.push(`  the data ${quoted(c.data)}`);
  if (why !== null) head.push(`  ${why}`);
  const rows = [
    ...c.users.map((u) => ({ line: u.relationshipId, row: `  used by ${thing(idx, u.elementId)} over ${u.relationshipId}${uses(u) && ` (${uses(u)})`}` })),
    ...c.unmatched.map((u) => ({
      line: u.relationshipId,
      row: `  ${thing(idx, u.elementId)} names over ${u.relationshipId} what the file does not have: ${listed(u.endpoints.map(endpointWords))}`,
    })),
    ...[...c.cannotTell].map((line) => ({ line, row: `  the model does not say whether it is used over ${line}, ${endsOf(idx, line)}` })),
  ];
  const [mine, theirs] = [rows.filter((x) => own.has(x.line)), rows.filter((x) => !own.has(x.line))];
  return [item(head.map(rowOf), name), ...mine.map((x) => item([rowOf(x.row)], x.line)), ...theirs.map((x) => item([rowOf(x.row)], x.line, 1))];
}

const contractsOf = ({ idx, impact }: View): SharedContract[] => (contractFilesIn(idx) === null ? [] : sharedContracts(impact().index.contracts()));

function contractItems(v: View, { inside, lines, box }: Subject): Item[] {
  const isAbout = (c: SharedContract): boolean => linesAt(c).some((line) => lines.has(line)) || c.producers.some((p) => inside.has(p) || p === box);
  return contractsOf(v)
    .filter(isAbout)
    .flatMap((c) => itemsOfContract(v, c, lines));
}

/** The block of contracts; asked for last, for only then is it known whether the time for the files was over. */
const contractSection = (v: View, items: Item[], part: number): Section => ({
  name: "contracts",
  title: "Contracts",
  about: `What is agreed about the calls and messages here, who makes it and everybody who uses it.${items.length && v.impact().reader.isCut ? " dP stopped before it had looked at every contract file, so there can be more to say." : ""}`,
  part,
  items,
  rest: "`get_context` with the ID of the relationship has what is agreed about it.",
});

function endsOf(idx: Index, line: string): string {
  const r = idx.relationships.get(line);
  return r ? `from ${thing(idx, r.sourceId)} to ${thing(idx, r.destinationId)}` : "";
}

/** The data that the part holds, writes or reads, with everybody who has to do with it. */
function dataItems({ idx, impact }: View, { inside, lines }: Subject): Item[] {
  const out: Item[] = [];
  for (const { name, holderIds, uses } of impact().index.items.values()) {
    if (!uses.length || !([...holderIds].some((id) => inside.has(id)) || uses.some((u) => lines.has(u.line)))) continue;
    out.push(item([rowOf(`- ${quote(name)}, held by ${things(idx, holderIds)}`)], name));
    for (const u of uses) {
      const access = accessWords(u.ops, u.legacy);
      out.push(item([rowOf(`  ${thing(idx, u.by)} over ${u.line}${access && ` (${access})`}`)], u.line, lines.has(u.line) ? 0 : 1));
    }
  }
  return out;
}

// ------------------------------------------------------------------ decisions and notes

/** The ones that hold now first, then what is proposed, then the ones that are over. */
const STANDING: Record<Decision["status"], number> = { accepted: 0, proposed: 1, deprecated: 2, superseded: 3, rejected: 4 };

/** The rows of a decision that an agent has to keep to: with little room, each decision has these before any has its others. */
const DECIDED = /^(?:Status|About|Decision|Compliance): /;

/**
 * A decision without what a person did not look at before it goes to the agent's LLM, and what the design does not need: who decided it, and
 * where on somebody's computer a file lies that it links to. (BMO's prompts have both, after a preview.)
 */
const forAgent = (d: Decision): Decision => ({
  ...d,
  deciders: [],
  alternatives: d.alternatives.map((a) => ({ ...a, whyNot: behindName(a.name, a.whyNot) })),
  links: d.links?.map((l) => ({ ...l, note: behindName(l.title, l.note), ...(l.kind === "local" ? { target: /[^/\\]*$/.exec(l.target)?.[0] ?? "" } : {}) })),
});

/** The decisions about these objects, each once, at the first of them that it is about. `said`: what the object is to the part asked about. */
function decisionItems({ env, idx }: View, about: readonly { ids: readonly string[]; said: string }[]): Item[] {
  const seen = new Set<string>();
  const out: Item[] = [];
  for (const { ids, said } of about) {
    const of = new Set(ids);
    const found = env.view.src.decisions.filter((d) => d.error === undefined && !seen.has(d.file) && d.affects.some((id) => of.has(id)));
    for (const d of found.sort((a, b) => STANDING[a.status] - STANDING[b.status])) {
      seen.add(d.file);
      const [title = "", ...rows] = linesOf(
        apart(
          decisionItem(forAgent(d)).text,
          d.alternatives.map((a) => `- ${oneLine(a.name, 200)}`),
        ),
      );
      const whose = said
        ? [
            rowOf(
              `${said}: ${things(
                idx,
                d.affects.filter((id) => of.has(id)),
              )}`,
            ),
          ]
        : [];
      const isFirst = (row: string): boolean => DECIDED.test(row);
      const first = item([title, ...whose, ...rows.filter(isFirst)], `decision ${d.id}`);
      out.push(first);
      const more = rows.filter((row) => !isFirst(row));
      if (more.length) out.push({ ...item(more, `the rest of decision ${d.id}`, 1), restOf: first });
    }
  }
  return out;
}

/** Notes and sticky notes; the heading of each names what it is on. */
const textItems = (idx: Index, notes: readonly PackItem[]): Item[] =>
  notes.map(({ text, what, ids = [] }) => item(linesOf(ids.reduce((t, id) => t.replace(objectWords(idx, id), () => thing(idx, id)), text)), what));

// ------------------------------------------------------------------ what is told of each kind of target

const SUBJECT_REST = "there is no room for more here.";

const RELATED = {
  usedBy: "Whoever is at the start of one of these relationships uses this part, so a change here can break them.",
  uses: "What this part needs, and how it calls it.",
};

function decisionsAndNotes(v: View, about: Parameters<typeof decisionItems>[1], notes: Item[]): Section[] {
  return [
    {
      name: "decisions",
      title: "Decisions",
      about: "A change against an accepted decision needs a new decision first. One about something else than the part itself says so in its second row.",
      part: 18,
      items: decisionItems(v, about),
      rest: "there is no room for more here, and `get_context` with the number of a decision has all of it.",
      isEachAlone: true,
    },
    { name: "notes", title: "Notes", about: "What people wrote on it.", part: 10, items: notes, rest: "there is no room for more here.", isEachAlone: true },
  ];
}

function contractsAndData(v: View, subject: Subject): Section[] {
  return [
    contractSection(v, contractItems(v, subject), 14),
    {
      name: "data",
      title: "Data",
      about: "The data that is held, written or read here, and everybody who writes or reads it.",
      part: 8,
      items: dataItems(v, subject),
      rest: "`get_context` with the ID of the relationship has the data of it.",
    },
  ];
}

/**
 * A text about one object of the copy, whose lists (`dp.*`) have their strings masked before the text cuts them. Only while the text is made:
 * its contracts and its data are looked up by the names in those lists.
 */
function rowsOf(o: { properties?: Record<string, string> | null }, text: () => string): Item[] {
  const { properties } = o;
  const inJson = (value: string): string => {
    try {
      return /^[[{]/.test(value) ? JSON.stringify(redactValue<unknown>(JSON.parse(value))) : value;
    } catch {
      return value; // no JSON after all: it is masked as the row it stands in
    }
  };
  o.properties = Object.fromEntries(Object.entries(properties ?? {}).map(([key, value]) => [key, inJson(value)]));
  try {
    return rowItems(text());
  } finally {
    o.properties = properties;
  }
}

/** The fields of an element. */
function elementText({ ws, idx, env }: View, id: string): string {
  const { tags, keyCode, data } = elementSummary(idx, id);
  const place = (e: KeyCodeEntry): string => `${e.path}${e.name ? `, ${e.name}` : ""}${e.line ? ` (line ${e.line})` : ""}${e.note ? ` ${quote(oneLine(e.note, 200))}` : ""}`;
  const row = (line: string): string => (line.startsWith("Tags: ") ? `Tags: ${tagsText(tags)}` : line.startsWith("Key code: ") ? `Key code: ${keyCode.map(place).join("; ")}` : line);
  return apart(
    objectText(ws, env.view.src.sidecar, id, SHOWN, "fields").split("\n").map(row).join("\n"),
    data.map((a) => `- ${a.kind} ${quote(oneLine(a.name, 200))}`),
  );
}

/** The fields of a relationship. */
const lineText = ({ idx, env }: View, r: Relationship): string =>
  apart(
    withCondition(relationshipText(env.view.src, r.id, SHOWN, idx), r),
    relationshipSummary(r).stages.map((s) => boxStart(`- ${quote(s.name)}`, s.technologies ?? [])),
  );

/** What a diagram shows. (A flow is no target here: `resolveTarget` finds the diagrams alone.) */
function drawnText(d: Diagram, { ws, idx }: View): string {
  const names = new Map(d.nodes.map((n) => [n.id, n.name]));
  const nameOf = (id: string): string => quote(names.get(id) ?? id);
  // A line can be between the boxes that its two ends are in, so the names are not those of the relationship.
  const edges = d.edges.map((e) => ({ ...e, description: behindName(`${nameOf(e.source)} → ${nameOf(e.target)}`, e.description) }));
  const text = apart(diagramText({ ...d, edges }, { sections: SHOWN }, ws), [
    ...d.nodes.map((n) => boxStart(`- ${n.kind} ${n.id} ${quote(n.name)}`, n.technologies ?? [], !!n.external && "(external)", !n.inScope && "(outside the scope)")),
    ...d.edges.map((e) => `- ${nameOf(e.source)} -> ${nameOf(e.target)}`),
  ]);
  return d.edges.flatMap((e) => e.relationshipIds.flatMap((id) => idx.relationships.get(id) ?? [])).reduce(withCondition, text);
}

function elementSections(v: View, id: string): Section[] {
  const { ws, idx } = v;
  const inside = new Set([id, ...idx.descendants(id)]);
  const all = [...idx.relationships.values()];
  const row = (r: Relationship): Item => lineItem(idx, r, id);
  const isIn = (r: Relationship): boolean => inside.has(r.destinationId) && !inside.has(r.sourceId);
  const isOut = (r: Relationship): boolean => inside.has(r.sourceId) && !inside.has(r.destinationId);
  const isBetween = (r: Relationship): boolean => inside.has(r.sourceId) && inside.has(r.destinationId);
  const isStep = (r: Relationship): boolean => !inside.has(r.sourceId) && !inside.has(r.destinationId) && stepsPhrase(idx, r, id) !== "";
  const lines = all.filter((r) => inside.has(r.sourceId) || inside.has(r.destinationId) || isStep(r)).map((r) => r.id);
  const above = idx.ancestors(id).filter((x) => x !== id);
  const kids = idx.childrenOf(id);
  const box = idx.kindOf(id) === "component" ? idx.parentOf(id) : null;
  return [
    { name: "subject", title: "What it is", about: "", part: 24, rest: SUBJECT_REST, items: rowsOf(idx.el(id), () => elementText(v, id)) },
    { name: "parents", title: "What it is in", about: "The nearest first.", part: 4, items: above.map((x) => item([rowOf(`- ${partLine(idx, x)}`)], x)) },
    { name: "used-by", title: "Who uses it", about: `${RELATED.usedBy} ${ROWS_OF_LINES}`, part: 16, items: all.filter(isIn).map(row) },
    { name: "uses", title: "What it uses", about: `${RELATED.uses} ${ROWS_OF_LINES}`, part: 14, items: all.filter(isOut).map(row) },
    ...contractsAndData(v, { inside, lines: new Set(lines), box }),
    { name: "parts", title: "What is in it", about: "Its parts, each with its ID and where its code is.", part: 12, items: kids.map((x) => item([rowOf(`- ${partLine(idx, x)}`)], x)) },
    { name: "between", title: "Between its parts", about: ROWS_OF_LINES, part: 6, items: all.filter(isBetween).map(row) },
    { name: "steps", title: "Relationships that it does a step of", about: ROWS_OF_LINES, part: 3, items: all.filter(isStep).map(row) },
    ...decisionsAndNotes(
      v,
      [
        { ids: [id], said: "" },
        { ids: above, said: "About what it is in" },
        { ids: [...inside, ...lines].filter((x) => x !== id), said: "About a part of it or one of its relationships" },
      ],
      textItems(idx, [...noteItems(ws, [id]), ...objectStickyItems(ws, [id])]),
    ),
  ];
}

function relationshipSections(v: View, id: string): Section[] {
  const { ws, idx } = v;
  const r = idx.relationships.get(id);
  if (!r) throw new NotFound(`No relationship ${id}`);
  const ends = [r.sourceId, r.destinationId].filter((x) => idx.elements.has(x));
  const above = [...new Set(ends.flatMap((x) => idx.ancestors(x)))].filter((x) => !ends.includes(x));
  const to = new Set([r.destinationId, ...idx.descendants(r.destinationId)]);
  const others = [...idx.relationships.values()].filter((x) => x.id !== id && to.has(x.destinationId) && !to.has(x.sourceId));
  return [
    { name: "subject", title: "What it is", about: "", part: 24, rest: SUBJECT_REST, items: rowsOf(r, () => lineText(v, r)) },
    {
      name: "ends",
      title: "Its two ends",
      about: "Where it starts and where it leads to, then what they are in.",
      part: 10,
      items: [...ends, ...above].map((x) => item([rowOf(`- ${partLine(idx, x)}`)], x)),
    },
    ...contractsAndData(v, { inside: new Set(), lines: new Set([id]), box: null }),
    { name: "used-by", title: "Who else uses the part it leads to", about: ROWS_OF_LINES, part: 14, items: others.map((x) => lineItem(idx, x, r.destinationId)) },
    ...decisionsAndNotes(
      v,
      [
        { ids: [id], said: "" },
        { ids: ends, said: "About one of its ends" },
        { ids: above, said: "About what its ends are in" },
      ],
      textItems(idx, [...noteItems(ws, [id, ...ends]), ...objectStickyItems(ws, [id])]),
    ),
  ];
}

function diagramSections(v: View, key: string): Section[] {
  const { ws, idx, env } = v;
  const { src, code } = env.view;
  const d = diagramOf({ workspace: ws, sidecar: src.sidecar }, key, code);
  if (!d) throw new NotFound(`No diagram ${key}`);
  const boxes = d.nodes.filter((n) => idx.elements.has(n.id)).map((n) => n.id);
  const of = d.boundary && idx.elements.has(d.boundary.id) ? d.boundary.id : null;
  const lines = new Set(d.edges.flatMap((e) => e.relationshipIds));
  return [
    { name: "subject", title: "What it shows", about: "", part: 40, rest: "`get_context` with the ID of a box or a line has more of it.", items: rowItems(drawnText(d, v)) },
    ...contractsAndData(v, { inside: new Set(), lines, box: null }),
    ...decisionsAndNotes(
      v,
      [
        { ids: of === null ? [] : [of], said: "" },
        { ids: of === null ? [] : idx.ancestors(of).filter((x) => x !== of), said: "About what it is in" },
        { ids: [...boxes, ...lines], said: "About a box or a line of it" },
      ],
      textItems(idx, [...noteItems(ws, of === null ? [] : [of]), ...diagramStickyItems(ws, key)]),
    ),
  ];
}

// ------------------------------------------------------------------ the answer

/** The ID in the heading, when it is a plain one: a file edited by hand can have any text for an ID, and a heading is a sentence of dp's. */
const plainId = (id: string): string => (/^[\w.:-]{1,200}$/.test(id) && masked(id) === id ? ` ${id}` : "");

/** How many things that there is no room for are named, of each block. */
const NAMED = 12;
/** What no answer has, whatever the part holds. */
const NOT_IN_IT = { what: "comments and attached files", reason: "not in this answer: `search` finds them by their words" };

export interface AgentPack {
  response: ContextResponse;
  markdown: string;
}

function viewOf(env: BmoEnv): View {
  const open = openModel(env.view.src.workspace, env, { keyCodeNotes: true });
  let made: ReturnType<View["impact"]> | null = null;
  const impact = (): ReturnType<View["impact"]> => {
    if (!made) {
      const gate = searchGate(env);
      const code = "problem" in gate ? gate : { source: env.view.code, gate, budget: { ms: SEARCH_BUDGET_MS, bytes: READ_MANY_MAX_BYTES } };
      const reader = new ContractReader(code, contractFilesIn(open.idx) ?? []);
      made = { reader, index: new ImpactIndex(open.idx, reader.operations, heldFacts(open.idx), { isOver: () => reader.isOver() }) };
    }
    return made;
  };
  return { env, ...open, impact };
}

/** The pack of an element, a relationship or a diagram for a coding agent, of at most `most` characters. */
export const agentPack = (env: BmoEnv, t: ResolvedTarget, most = AGENT_TEXT_MAX): AgentPack => withRealpathMemo(() => packOf(viewOf(env), t, most));

function sectionsOf(v: View, t: ResolvedTarget): Section[] {
  switch (t.type) {
    case "element":
      return elementSections(v, t.id);
    case "relationship":
      return relationshipSections(v, t.id);
    case "diagram":
      return diagramSections(v, t.id);
    default: {
      const never: never = t.type;
      throw new Error(`No pack for ${String(never)}`);
    }
  }
}

function packOf(v: View, t: ResolvedTarget, most: number): AgentPack {
  const { env, ws, problem } = v;
  const role = env.sight?.rule.name;
  const fields = t.type === "diagram" ? [] : fieldLeftOuts(ws, t.id, SHOWN, null).map(({ what, reason }) => ({ what, reason }));
  const kind = t.type === "diagram" ? "diagram" : (KIND[t.kind] ?? t.kind);
  const head = [
    `# Context for the ${kind}${plainId(t.id)}`,
    `For a coding agent. ${versionWords(env.view.ref)}`,
    ...(role === undefined ? [] : [clean(builtFor(role))]),
    ...(problem === null ? [] : [noPathsWords(problem)]),
    DATA_IN_BLOCKS,
  ].join("\n\n");

  const { text, blocks, leftOut } = put(v, head, sectionsOf(v, t), fields, most);
  const response: ContextResponse = {
    ...(role === undefined ? {} : { builtFor: role }),
    target: { type: t.type, id: t.id, name: clean(t.name) },
    for: "agent",
    diagram: null,
    hash: createHash("sha1").update(JSON.stringify(blocks), "utf-8").digest("hex"),
    blocks,
    leftOut,
  };
  return { response, markdown: text };
}

/** The sections that hold something, below `head`, in at most `most` characters; the last block names what is not in it, `fields` included. */
function put({ env }: View, head: string, all: readonly Section[], fields: ContextResponse["leftOut"], most: number): { text: string } & Pick<ContextResponse, "blocks" | "leftOut"> {
  const isSeen = linesSeen(visibilityOf(env.view.src));
  const sections = all.filter((s) => s.items.length);
  return within(most, (room) => {
    const shares = shareOut(
      room,
      sections.map((s) => ({ need: roomOfAll(s.items, inCharacters), part: s.part })),
    );
    const out = [`${head}\n`];
    const blocks: ContextResponse["blocks"] = [];
    const leftOut: ContextResponse["leftOut"] = [];
    const add = (name: string, title: string, about: string, rows: readonly string[]): void => {
      out.push(`\n## ${title}\n\n${about && `${about}\n\n`}${block(rows)}`);
      blocks.push({ name, text: masked(rows.join("\n")) });
    };
    sections.forEach((s, i) => {
      const { rows, left } = fitting(s.items, shares[i] ?? 0, inCharacters, s.isEachAlone);
      const shown = rows.filter(isSeen);
      if (shown.length) add(s.name, s.title, s.about, shown);
      const names = left.flatMap(({ what }) => (what === null ? [] : [clean(what).slice(0, 100)])).filter(isSeen);
      if (left.length) leftOut.push({ what: `${left.length} of "${s.title}"${names.length ? `: ${firstOf(names, NAMED, ", ")}` : ""}`, reason: `budget: ${s.rest ?? ASK_BY_ID}` });
    });
    leftOut.push(...fields, NOT_IN_IT);
    add(
      "left-out",
      "What is not here",
      "",
      leftOut.map((l) => rowOf(`- ${l.what} (${l.reason})`)),
    );
    return { text: out.join(""), blocks, leftOut };
  });
}

// ------------------------------------------------------------------ the part that a file belongs to

/** The longest path that is looked for, and so the longest that an answer repeats. */
export const FILE_PATH_MAX = 1000;
/** The most parts that are listed. */
const PARTS_MAX = 50;

/**
 * Said whenever there is nothing to tell of a path: it is in no part, it is not there, it is outside the code folder, or it is closed to the
 * person. The four read the same, so that nobody learns which one it is.
 */
const NO_PART = `No part of the model that you can ask about has this file or folder in its code paths.

Give the path as it is from the code folder, or a whole path inside that folder. For a file that is not there yet, ask about the folder it goes in. \`search\` finds a part by its words, and \`get_context\` without a target lists the parts with their code paths.
`;

const A_CHANGE = "What stands in this file is agreed between the two ends of";
const CONTRACT_OF_ONE = `${A_CHANGE} this relationship, which names it as its contract. So a change of the file changes what is agreed, and can break whoever uses it. "Contracts" below says who does, as far as the model knows.`;
const CONTRACT_OF_SEVERAL = `${A_CHANGE} each of these relationships, which name it as their contract. So a change of the file changes what is agreed, and can break whoever uses it. "Contracts" below says who does, as far as the model knows. For more about one of them, ask \`get_context\` by its ID.`;
const HELD_BY_ONE = "The file belongs to this part too. Ask `get_context` about it by its ID.";
const HELD_BY_SEVERAL = "The file belongs to these parts too. Ask `get_context` about one of them by its ID.";
const WHO_USES_IT = "# Who makes the contract and who uses it";

/** A path as it is from the code folder, worked out from its text alone; null when it is outside. */
function inCodeFolder(given: string, project: BmoEnv["project"]): string | null {
  const text = given.trim();
  if (!path.isAbsolute(text)) return cleanRel(text);
  const whole = path.normalize(text);
  const { codeRoot, codeReal } = project;
  if (codeRoot === null) return null;
  for (const root of [codeRoot, codeReal ?? realLoose(codeRoot)]) {
    const at = path.normalize(root).replace(/(?<=.)\/$/, "");
    if (whole === at) return "";
    if (whole.startsWith(at === "/" ? at : `${at}/`)) return cleanRel(whole.slice(at === "/" ? 1 : at.length + 1));
  }
  return null;
}

/** Whether the person may be told of a path of the code folder: it is there, and open to them. */
function isOpenPath(env: BmoEnv, code: CodeSource, rel: string): boolean {
  const { src } = env.view;
  if (isVisibleModel(src) && closesPath(src.hidden)(rel)) return false;
  return rel === "" || code.kind(rel) !== null;
}

/** The code paths of an element or a relationship as `pathIndex` compares them: the code folder itself is ".". */
function codePathsOf(o: { properties?: Record<string, string> | null }): { asStored: string; path: string }[] {
  const { properties } = o;
  const ends = [properties?.[CODE_FROM_KEY], properties?.[CODE_TO_KEY]].flatMap((p) => (p ? [p] : []));
  return [...storedCodePaths(o), ...ends].flatMap((asStored) => {
    const rel = cleanRel(asStored);
    return rel === null ? [] : [{ asStored, path: rel || "." }];
  });
}

const namedIn =
  (idx: Index) =>
  (id: string): Named => ({ id, name: clean(idx.elements.get(id)?.name ?? id), kind: idx.elements.has(id) ? idx.kindOf(id) : "" });

/** The parts whose code path above a file is the longest. */
function partsWith({ idx }: OpenModel, rel: string): ContextFilePart[] {
  const file = rel || ".";
  const place = namedIn(idx);
  const holds = (o: Parameters<typeof codePathsOf>[0]): string =>
    codePathsOf(o)
      .filter((p) => p.path === "." || cleanPath(p.path) === file || file.startsWith(`${cleanPath(p.path)}/`))
      .sort((a, b) => b.path.length - a.path.length)
      .map((p) => clean(p.asStored))[0] ?? "";
  type Holder = { type: ContextFilePart["type"]; id: string; paths: string[]; part: () => ContextFilePart };
  const elements = [...idx.elements].map(([id, el]): Holder => ({
    type: "element",
    id,
    paths: codePathsOf(el).map((p) => p.path),
    part: () => ({
      ...place(id),
      type: "element",
      parents: idx
        .ancestors(id)
        .filter((x) => x !== id)
        .map(place),
      codePath: holds(el),
      isKeyCode: storedKeyCode(el).some((k) => cleanRel(k.path) === rel),
    }),
  }));
  const relationships = [...idx.relationships].map(([id, r]): Holder => ({
    type: "relationship",
    id,
    paths: codePathsOf(r).map((p) => p.path),
    part: () => ({ type: "relationship", id, name: clean(relLabel(idx, id)), kind: "relationship", parents: [r.sourceId, r.destinationId].map(place), codePath: holds(r), isKeyCode: false }),
  }));
  return pathIndex([...elements, ...relationships], (h) => h.paths)(file).map((h) => h.part());
}

/** Whether a contract is in this file. A folder is none, and neither is the code folder itself. */
const isIn = (ref: ContractRef, rel: string): boolean => rel !== "" && ref.file !== undefined && cleanRel(ref.file) === rel;

/** The relationships that name a file as their contract. The copy of the model has no contract whose file is closed, so none of those is found. */
function contractsWith({ idx }: OpenModel, rel: string): ContextFileContract[] {
  return [...idx.relationships].flatMap(([id, r]) => {
    const refs = storedContracts(r).filter((ref) => isIn(ref, rel));
    if (!refs.length) return [];
    return [{ id, name: clean(relLabel(idx, id)), ends: [r.sourceId, r.destinationId].map(namedIn(idx)), contracts: refs.map((ref) => ({ kind: clean(ref.kind), text: clean(contractText(ref)) })) }];
  });
}

const betweenEnds = ([from, to]: readonly Named[]): string => (from && to ? `, from ${wordsOf(from)} to ${wordsOf(to)}` : "");

function partRow(p: ContextFilePart): string {
  const where = p.type === "relationship" ? betweenEnds(p.parents) : p.parents.length ? `, in ${p.parents.map(wordsOf).join(", in ")}` : "";
  return rowOf(`- ${wordsOf(p)}${where}, code path ${p.codePath}${p.isKeyCode ? ", and this file is key code of it" : ""}`);
}

const contractRow = ({ id, name, ends, contracts }: ContextFileContract): string =>
  rowOf(`- ${wordsOf({ id, name, kind: "relationship" })}${betweenEnds(ends)} (${listed(contracts.map((c) => c.text))})`);

/** Rows of a list there is room for, at most PARTS_MAX, then how many more there are. */
function firstRows(rows: readonly string[], room: number): string[] {
  const { rows: shown } = fitting(
    rows.slice(0, PARTS_MAX).map((row) => item([row], null)),
    room,
    inCharacters,
  );
  return shown.length < rows.length ? [...shown, `- and ${rows.length - shown.length} more`] : shown;
}

/**
 * The contracts in a file that several relationships name: who makes them, everybody who uses them, and what was decided about it. No single
 * one of those relationships has the others in its pack, and whoever changes the file is about to change it for all of them.
 */
function sharedFileSections(v: View, rel: string, named: readonly ContextFileContract[]): Section[] {
  const { ws, idx } = v;
  const on = new Set(named.map((c) => c.id));
  const contracts = contractsOf(v).filter((c) => isIn(c.ref, rel));
  const items = contracts.flatMap((c) => itemsOfContract(v, c, on));
  const makers = [...new Set(contracts.flatMap((c) => c.producers))].filter((id) => idx.elements.has(id));
  const above = [...new Set(makers.flatMap((id) => idx.ancestors(id)))].filter((id) => !makers.includes(id));
  const lines = [...new Set(contracts.flatMap(linesAt))].flatMap((id) => idx.relationships.get(id) ?? []);
  return [
    contractSection(v, items, 40),
    {
      name: "relationships",
      title: "The relationships it is about",
      about: `The ones that name it as their contract, and the others that use it or may use it. ${ROWS_OF_LINES}`,
      part: 20,
      items: lines.map((r): Item => ({ ...lineItem(idx, r, ""), rank: on.has(r.id) ? 0 : 1 })),
    },
    { name: "makers", title: "Who makes it", about: "The part that offers it, then what that is in.", part: 8, items: [...makers, ...above].map((x) => item([rowOf(`- ${partLine(idx, x)}`)], x)) },
    ...decisionsAndNotes(
      v,
      [
        { ids: lines.map((r) => r.id), said: "About one of these relationships" },
        { ids: makers, said: "About who makes it" },
        { ids: above, said: "About what that is in" },
      ],
      textItems(idx, noteItems(ws, [...on, ...makers])),
    ),
  ];
}

/** Which part of the model a file or folder belongs to, whose contract it is, and the pack that says most about that. */
export function agentFile(env: BmoEnv, file: string, most = AGENT_TEXT_MAX): { response: ContextFileResponse; markdown: string } {
  return withRealpathMemo(() => {
    const role = env.sight?.rule.name;
    const v = viewOf(env);
    const { code } = env.view;
    // The same for every path, so it says nothing of this one.
    const noPaths = !code.hasRoot ? clean(whyNoCode(code) ?? "There is no code folder.") : v.problem === null ? null : noPathsWords(v.problem);
    const rel = noPaths === null ? inCodeFolder(file, env.project) : null;
    const isOpen = rel !== null && isOpenPath(env, code, rel);
    const parts = isOpen ? partsWith(v, rel) : [];
    const named = isOpen ? contractsWith(v, rel) : [];
    const head = [named.length ? "# A file that is a contract" : "# The part of the model that a file belongs to", versionWords(env.view.ref), ...(role === undefined ? [] : [clean(builtFor(role))])];
    const only = parts.length === 1 ? parts[0] : undefined;
    const answer = (text: string, context: ContextResponse | null): ReturnType<typeof agentFile> => ({
      response: {
        ...(role === undefined ? {} : { builtFor: role }),
        file,
        parts: parts.slice(0, PARTS_MAX),
        ...(parts.length > PARTS_MAX ? { more: parts.length - PARTS_MAX } : {}),
        ...(named.length ? { contracts: named.slice(0, PARTS_MAX) } : {}),
        ...(named.length > PARTS_MAX ? { moreContracts: named.length - PARTS_MAX } : {}),
        text,
        context,
      },
      markdown: text,
    });
    const about = rowOf(rel === "" ? "The code folder itself" : `The path ${JSON.stringify(rel)}`);

    if (named.length) {
      const one = named.length === 1 ? named[0] : undefined;
      const rows = { contracts: named.map(contractRow), parts: parts.map(partRow) };
      const { text } = within(Math.floor(most / 4), (room) => {
        const need = (list: readonly string[]): { need: number; part: number } => ({ need: list.reduce((n, row) => n + row.length + 1, 0), part: 1 });
        const [first = 0, second = 0] = shareOut(room, [need(rows.contracts), need(rows.parts)]);
        const out = [...head, DATA_IN_BLOCKS, one ? CONTRACT_OF_ONE : CONTRACT_OF_SEVERAL, block([about, ...firstRows(rows.contracts, first)])];
        if (parts.length) out.push(`${only ? HELD_BY_ONE : HELD_BY_SEVERAL}\n\n${block(firstRows(rows.parts, second))}`);
        return { text: out.join("\n\n") };
      });
      const room = most - text.length - 1;
      if (one) {
        const pack = packOf(v, { type: "relationship", id: one.id, name: one.name, kind: "relationship" }, room);
        return answer(`${text}\n${pack.markdown}`, pack.response);
      }
      return answer(`${text}\n${put(v, WHO_USES_IT, sharedFileSections(v, rel ?? "", named), [], room).text}`, null);
    }
    if (!parts.length) return answer([...head, noPaths === null ? NO_PART : `${noPaths}\n`].join("\n\n"), null);

    const said = only ? "" : "\nMore than one part has it. Ask `get_context` about one of them by its ID.\n";
    const { text } = within(only ? Math.floor(most / 4) : most, (room) => {
      return { text: `${[...head, DATA_IN_BLOCKS].join("\n\n")}\n\n${block([about, ...firstRows(parts.map(partRow), room)])}${said}` };
    });
    if (!only) return answer(text, null);
    const pack = packOf(v, { type: only.type, id: only.id, name: only.name, kind: only.kind }, most - text.length - 1);
    return answer(`${text}\n${pack.markdown}`, pack.response);
  });
}
