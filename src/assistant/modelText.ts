/**
 * The model as structured text for BMO (backlog section 2, Stage D rules: the LLM gets the model as text,
 * never images). Plain functions over plain data (a workspace and sidecar, a computed diagram, a change set),
 * so the routes can assemble them from any model version. Output is deterministic: model order, no dates.
 *
 * IDs are always written next to names, so BMO can refer to existing objects by ID and a re-import keeps them.
 */

import { fileChangeWords } from "../shared/codeChangeWords.js";
import { accessWords } from "../shared/dataAccess.js";
import { contractListText } from "../shared/contractText.js";
import { CONDITION_FLAG_MAX, CONDITION_TEXT_MAX, CONDITION_VALUE_MAX, conditionText } from "../shared/conditions.js";
import { accessOf, buildIndex, CODE_FROM_KEY, CODE_KEY, CODE_TO_KEY, conditionOf, elementSummary, elementTags, getJson, OWNER_KEY, getProps, splitTech, type Index } from "../core/modelEdits.js";
import { stepsDone } from "../core/connectors.js";
import { storedContracts } from "../core/contractData.js";
import type { Sidecar } from "../core/designPerspectivesFile.js";
import type { Kind, Relationship, Workspace } from "../core/workspace.js";
import { shownOwner } from "../shared/owner.js";
import { saysNothing } from "../shared/text.js";
import { isStars, withoutPerson } from "../shared/characteristics.js";
import { isObj } from "../core/util.js";
import type { ChangeSet, Condition, ContractRef, Diagram, KeyCodeEntry, ObjectChange, Rating } from "../shared/types.js";

const KIND_LABEL: Record<Kind, string> = { person: "person", softwareSystem: "system", container: "container", component: "component" };
const DEPTH_KINDS: Record<string, Kind[]> = {
  c1: ["person", "softwareSystem"],
  c2: ["person", "softwareSystem", "container"],
  c3: ["person", "softwareSystem", "container", "component"],
  c4: ["person", "softwareSystem", "container", "component"],
};

/** What part of the model to write: everything (default), one element and what is inside it, and how deep. */
export interface ModelScope {
  /** Only this element, its ancestors, everything inside it and the elements it has relationships with, or does a step between (`dp.stages`). */
  root?: string;
  /** The deepest level written: c1 (people and systems), c2 (and containers), c3/c4 (and components). Default c3. */
  depth?: "c1" | "c2" | "c3" | "c4";
  /** The data each relationship accesses, too, and its contracts (the reviews, Wave 11). */
  access?: boolean;
}

export const oneLine = (s: string | null | undefined, max = 400): string => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const q = (s: string): string => JSON.stringify(s);

/** What starts a new line for one reader or another: the characters `terminalLine` (core/util.ts) takes for that too. */
const BREAK = /[\n\v\f\r\u0085\u2028\u2029]/;
/**
 * One line of dp's own text as one line: a run of white space that holds a line break is a space. An edit stores no line break in a
 * code path, a technology or a tag, but a file edited by hand can hold one, and it must not write a line that looks like dp's own.
 */
export const oneRow = (row: string): string => (BREAK.test(row) ? row.replace(/[\s\u0085]+/g, (run) => (BREAK.test(run) ? " " : run)) : row);
/** Rows as text, each of them one line. */
export const asLines = (rows: readonly string[]): string => rows.map(oneRow).join("\n") + "\n";

/**
 * A relationship's condition as BMO's text writes it: in quotes like every other free text, `"checkout-v2 = on; 10% of
 * users"`, each part on one line and cut to its limit with "…" (flag and value 60, text 200 characters: an edit never
 * stores more, a file edited by hand may), so the whole is bounded. "" for no condition.
 */
export function conditionPhrase(c: Condition | null | undefined): string {
  if (!c) return "";
  const part = (v: string | undefined, max: number): string | undefined => (v ? oneLine(v, max) : v);
  const text = conditionText({ flag: part(c.flag, CONDITION_FLAG_MAX), value: part(c.value, CONDITION_VALUE_MAX), text: part(c.text, CONDITION_TEXT_MAX) });
  return text ? q(text) : "";
}

/** How many elements are only named beside a part of the model. */
const BESIDE_MAX = 60;

/** The model (or a part of it) as text: elements nested by parent, then relationships, then tag groups. */
export function modelText(ws: Workspace, sc: Sidecar | null, scope: ModelScope = {}): string {
  const idx = buildIndex(ws);
  const kinds = new Set(DEPTH_KINDS[scope.depth ?? "c3"]);
  let keep: Set<string> | null = null;
  const steps = new Map<string, string>();
  if (scope.root && idx.elements.has(scope.root)) {
    keep = new Set([...idx.ancestors(scope.root), ...idx.descendants(scope.root)]);
    const inside = new Set([scope.root, ...idx.descendants(scope.root)]);
    for (const r of idx.relationships.values()) {
      steps.set(r.id, stepsPhrase(idx, r, scope.root));
      if (inside.has(r.sourceId) || steps.get(r.id)) idx.ancestors(r.destinationId).forEach((a) => keep!.add(a));
      if (inside.has(r.destinationId) || steps.get(r.id)) idx.ancestors(r.sourceId).forEach((a) => keep!.add(a));
    }
  }
  const shown = (id: string) => kinds.has(idx.kindOf(id)) && (!keep || keep.has(id));
  const out: string[] = [`Model: ${q(ws.name)}`];
  if (ws.description) out.push(`Description: ${oneLine(ws.description)}`);
  out.push("", "Elements (indented under their parent):");
  let n = 0;
  const writeEl = (id: string, depth: number) => {
    if (!shown(id)) return;
    n++;
    out.push(`${"  ".repeat(depth)}- ${elementLine(idx, id)}`);
    for (const c of idx.childrenOf(id)) writeEl(c, depth + 1);
  };
  for (const el of [...ws.model.people, ...ws.model.softwareSystems]) writeEl(el.id, 0);
  if (!n) out.push("- (none)");
  if (keep) {
    // Without these lines a reader takes the list above for the whole model, and asks about what is in it.
    const beside = [...(idx.parentOf(scope.root!) ? idx.childrenOf(idx.parentOf(scope.root!)!) : []), ...[...ws.model.people, ...ws.model.softwareSystems].map((e) => e.id)];
    const others = [...new Set(beside)].filter((id) => kinds.has(idx.kindOf(id)) && !keep!.has(id));
    if (others.length) {
      out.push("", `Also in the model, with no relationship with ${scope.root}:`);
      for (const id of others.slice(0, BESIDE_MAX)) out.push(`- ${KIND_LABEL[idx.kindOf(id)]} ${id} ${q(idx.el(id).name)}${idx.el(id).description ? `: ${oneLine(idx.el(id).description, 160)}` : ""}`);
      if (others.length > BESIDE_MAX) out.push(`- (${others.length - BESIDE_MAX} more)`);
    }
  }

  out.push("", "Relationships (ID: source -> target, what flows [technology]):");
  let m = 0;
  for (const r of idx.relationships.values()) {
    if (!shown(r.sourceId) || !shown(r.destinationId)) continue;
    m++;
    out.push(`- ${relationshipLine(r, scope.access)}${steps.get(r.id) ?? ""}`);
  }
  if (!m) out.push("- (none)");

  if (sc?.tagGroups.length) {
    out.push("", "Tag groups (name: values):");
    for (const g of sc.tagGroups) out.push(`- ${g.name}: ${g.values.map((v) => v.name).join(", ")}`);
  }
  return asLines(out);
}

/** One relationship on one line, as `modelText` lists it. `access`: the data it accesses and its contracts, too. */
export function relationshipLine(r: Relationship, access = false): string {
  const tech = splitTech(r.technology);
  const paths = getJson<string>(r, CODE_KEY);
  const cond = conditionPhrase(conditionOf(r));
  const data = access ? dataPhrase(r) + contractPhrase(r) : "";
  return `${r.id} ${r.sourceId} -> ${r.destinationId} ${q(r.description || "")}${tech.length ? ` [${tech.join(", ")}]` : ""}${paths.length ? ` code: ${paths.join(", ")}` : ""}${cond ? ` when ${cond}` : ""}${data}`;
}

/** The steps of a line that a part does, itself or in what is in it, behind the text of the line: ` (its steps in etl-job: "Parse" by parser)`, or "" for none. */
export function stepsPhrase(idx: Index, r: Relationship, part: string): string {
  const steps = stepsDone(idx, r).filter((s) => idx.ancestors(s.by).includes(part));
  return steps.length ? ` (its steps in ${part}: ${steps.map((s) => q(oneLine(s.name, 200)) + (s.by === part ? "" : ` by ${s.by}`)).join(", ")})` : "";
}

/** One element on one line, as `modelText` lists it. */
export function elementLine(idx: Index, id: string): string {
  const el = idx.el(id);
  const kind = idx.kindOf(id);
  const props = getProps(el);
  const tech = splitTech(el.technology);
  const paths = getJson<string>(el, CODE_KEY);
  const tags = Object.entries(elementSummary(idx, id).tags);
  const parts = [`${KIND_LABEL[kind]} ${id} ${q(el.name)}`];
  if ((kind === "person" || kind === "softwareSystem") && el.location === "External") parts.push("(external)");
  if (tech.length) parts.push(`[${tech.join(", ")}]`);
  if (el.description) parts.push(`: ${oneLine(el.description)}`);
  const extra: string[] = [];
  if (props[OWNER_KEY]) extra.push(`owner ${q(props[OWNER_KEY])}`);
  if (tags.length) extra.push(`tags ${tags.map(([g, v]) => `${g}=${v}`).join(", ")}`);
  if (paths.length) extra.push(`code ${paths.join(", ")}`);
  return parts.join(" ") + (extra.length ? ` (${extra.join("; ")})` : "");
}

/** One key code entry on one line: "path" or "path: name (line N)", with the person's note in quotes. */
const keyCodeText = (e: KeyCodeEntry): string => `${e.path}${e.name ? `: ${e.name}` : ""}${e.line ? ` (line ${e.line})` : ""}${e.note ? ` ${q(oneLine(e.note, 200))}` : ""}`;

/** The needed stars a container takes from its system where it has none of its own (MOD-14), as its panel and the table show them. */
const neededOfSystem = (system: readonly Rating[], own: readonly Rating[] = []): string =>
  system
    .filter((r) => isStars(r.target) && !own.some((o) => o.name === r.name && isStars(o.target)))
    .map((r) => `${oneLine(r.name, 100)} ${r.target}`)
    .join(", ");

/** The data a line accesses, behind its text: ` (data: creates "users")`, or "". */
const dataPhrase = (r: Relationship): string => {
  const acc = accessOf(r);
  return acc.length ? ` (data: ${acc.map(accessPhrase).join("; ")})` : "";
};

/** The contracts of a line, behind its text: ` (contract: OpenAPI file api/openapi.json, POST /api/orders, response)`, or "" for a line with none. What the files say is not in it. */
const contractPhrase = (r: Relationship): string => {
  const list = storedContracts(r);
  return list.length ? ` (contract: ${contractListText(list)})` : "";
};

/**
 * What of an element `objectText` writes. "fields": without what it contains and its relationships, where the text beside it has them
 * (`modelText`). "details": the fields that a line of `modelText` or `diagramText` does not have; "" when it has none of them.
 */
export type ObjectPart = "all" | "fields" | "details";

/**
 * One element in detail: its fields, what it contains and its relationships, for "explain this object". Its note is not
 * here: notes go in the pack's notes block, whole and whatever the lens (`packNotes.ts`, REC-03).
 */
export function objectText(ws: Workspace, sc: Sidecar | null, id: string, sections: readonly string[] = [], part: ObjectPart = "all"): string {
  const idx = buildIndex(ws);
  const s = elementSummary(idx, id);
  const show = new Set(sections);
  const out = [`Object: ${KIND_LABEL[s.kind as Kind] ?? s.kind} ${s.id} ${q(s.name)}${s.external ? " (external)" : ""}`];
  const parent = idx.parentOf(id);
  const basics = part !== "details";
  if (basics && parent) out.push(`Inside: ${parent} ${q(idx.el(parent).name)}`);
  if (basics && s.description) out.push(`Description: ${oneLine(s.description, 2000)}`);
  if (basics && s.technologies.length) out.push(`Technology: ${s.technologies.join(", ")}`);
  if (s.archType) out.push(`Type: ${s.archType}`);
  if (basics && s.owner) out.push(`Owner: ${s.owner}`);
  if (s.catalogId) out.push(`Linked copy of the shared catalog entry ${s.catalogId}`);
  const tags = Object.entries(s.tags);
  if (basics && tags.length) out.push(`Tags: ${tags.map(([g, v]) => `${g}=${v}`).join(", ")}`);
  if (show.has("tradeoffs") && s.tradeoffs.length) out.push("Trade-offs:", ...s.tradeoffs.map((t) => `- ${JSON.stringify(t)}`));
  if (show.has("characteristics") && s.characteristics.length) out.push("Characteristics:", ...withoutPerson(s.characteristics).map((c) => `- ${JSON.stringify(c)}`));
  if (show.has("characteristics") && s.kind === "container" && parent) {
    const needed = neededOfSystem(elementSummary(idx, parent).characteristics, s.characteristics);
    if (needed) out.push(`Needed stars it takes from ${parent}, having none of its own: ${needed}`);
  }
  if (show.has("usage") && s.usage.length)
    out.push("Usage:", ...s.usage.map((u) => `- users ${q(oneLine(u.users, 200))}, how often ${q(oneLine(u.frequency, 100))}${u.volume ? `, volume ${q(oneLine(u.volume, 200))}` : ""}`));
  if (show.has("cost") && s.cost.length)
    out.push(`Cost: ${s.costTotal} (with children ${s.costRollup})`, ...s.cost.map((c) => `- ${q(oneLine(c.item, 200))}: ${c.monthly} a month${c.note ? ` (${oneLine(c.note, 200)})` : ""}`));
  if (basics && show.has("code") && s.codePaths.length) out.push(`Code: ${s.codePaths.join(", ")}`);
  if (show.has("code") && s.keyCode.length) out.push(`Key code: ${s.keyCode.map(keyCodeText).join("; ")}`);
  if (show.has("code") && s.otelService) out.push(`Service name in trace files: ${s.otelService}`);
  if (s.data.length)
    out.push(
      "Data it holds:",
      ...s.data.map(
        (a) =>
          `- ${a.kind} ${q(oneLine(a.name, 200))}${a.description ? `: ${oneLine(a.description, 300)}` : ""}${a.owner ? ` (owner ${q(oneLine(a.owner, 100))})` : ""}${a.sensitive ? " (marked sensitive)" : ""}`,
      ),
    );
  if (part !== "all") return basics || out.length > 1 ? asLines(out) : "";
  const kids = idx.childrenOf(id);
  if (kids.length) out.push("Contains:", ...kids.map((c) => `- ${elementLine(idx, c)}`));
  const rels = [...idx.relationships.values()].filter((r) => r.sourceId === id || r.destinationId === id);
  if (rels.length) {
    out.push("Relationships:");
    for (const r of rels) {
      const other = r.sourceId === id ? r.destinationId : r.sourceId;
      const dir = r.sourceId === id ? "->" : "<-";
      const cond = conditionPhrase(conditionOf(r));
      out.push(`- ${r.id} ${dir} ${other} ${q(idx.elements.get(other)?.name ?? other)} ${q(r.description || "")}${cond ? ` when ${cond}` : ""}${dataPhrase(r)}${contractPhrase(r)}`);
    }
  }
  if (sc?.tagGroups.length && tags.length) out.push(`Tag groups: ${sc.tagGroups.map((g) => g.name).join(", ")}`);
  return asLines(out);
}

/** Whose an element is, for a review: its own owner, else the one its panel shows and whose that is (`from`, MOD-18). Null for a person without one: a person belongs to no team. */
function ownerOf(idx: Index, id: string): { said: string; from: [parent: string, owner: string] | null } | null {
  const way = idx.ancestors(id).map((a) => ({ id: a, name: idx.el(a).name, owner: getProps(idx.el(a))[OWNER_KEY] ?? "", parentId: idx.parentOf(a) }));
  const { owner, from } = shownOwner(new Map(way.map((e) => [e.id, e])), id);
  if (!owner) return idx.kindOf(id) === "person" ? null : { said: "none", from: null };
  const said = q(oneLine(owner, 200));
  return from ? { said: "none of its own", from: [`${KIND_LABEL[idx.kindOf(from.id)]} ${from.id} ${q(from.name)}`, said] } : { said, from: null };
}
export function ownerWords(idx: Index, id: string): string {
  const o = ownerOf(idx, id);
  return !o ? "" : o.from ? `${o.said}; ${o.from[0]}, which it is in, has ${o.from[1]}` : o.said;
}

/**
 * A computed diagram as text: what it shows, its boxes and its lines (as the lens shows them). Notes go in the notes block (`packNotes.ts`).
 * `owners`: the owner and the tags of each box too (the reviews, Wave 11).
 */
export function diagramText(d: Diagram, lens: { sections?: readonly string[]; showTechnology?: boolean; showDescriptions?: boolean; owners?: boolean } = {}, ws?: Workspace): string {
  const tech = lens.showTechnology !== false;
  const desc = lens.showDescriptions !== false;
  const show = new Set(lens.sections ?? []);
  const names = new Map(d.nodes.map((n) => [n.id, n.name]));
  const out = [`Diagram: ${q(d.title)} (${d.c4 || d.level}; key ${d.key})`];
  if (d.boundary) out.push(`Inside: ${KIND_LABEL[d.boundary.kind]} ${d.boundary.id} ${q(d.boundary.name)}`);
  if (show.has("characteristics") && ws && d.boundary?.kind === "softwareSystem") {
    const needed = neededOfSystem(elementSummary(buildIndex(ws), d.boundary.id).characteristics);
    if (needed) out.push(`Needed stars of ${d.boundary.id} (a container inside it takes those it has no "target" of its own for): ${needed}`);
  }
  const owned = lens.owners && ws ? buildIndex(ws) : null;
  const owners = new Map(d.nodes.flatMap((n) => (owned?.elements.has(n.id) ? [[n.id, ownerOf(owned, n.id)] as const] : [])));
  // Once, not at each of the boxes: a diagram can have a hundred of them.
  const taken = [...new Set([...owners.values()].flatMap((o) => (o?.from ? [o.from.join(" has ")] : [])))];
  if (taken.length) out.push(`A box whose owner is "none of its own" counts as that of the box it is in: ${taken.join("; ")}`);
  out.push("", "Boxes:");
  for (const n of d.nodes) {
    const parts = [`- ${n.kind} ${n.id} ${q(n.name)}`];
    if (n.external) parts.push("(external)");
    if (!n.inScope) parts.push("(outside the scope)");
    if (tech && n.technologies?.length) parts.push(`[${n.technologies.join(", ")}]`);
    if (desc && n.description) parts.push(`: ${oneLine(n.description)}`);
    if (n.filePath) parts.push(`file ${n.filePath}`);
    out.push(parts.join(" "));
    if (owned?.elements.has(n.id)) {
      const owner = owners.get(n.id)?.said;
      const tags = Object.entries(elementTags(owned.el(n.id)));
      if (owner) out.push(`  owner: ${owner}`);
      if (tags.length) out.push(`  tags: ${tags.map(([g, v]) => `${g}=${v}`).join(", ")}`);
    }
    if (show.has("characteristics") && n.characteristics?.length)
      out.push(
        `  characteristics: ${withoutPerson(n.characteristics)
          .map((c) => JSON.stringify(c))
          .join("; ")}`,
      );
    if (show.has("tradeoffs") && n.tradeoffs?.length) out.push(`  trade-offs: ${n.tradeoffs.map((t) => JSON.stringify(t)).join("; ")}`);
    if (show.has("cost") && n.costTotal) out.push(`  cost: ${n.costTotal}`);
    if (show.has("code") && n.codePaths?.length) out.push(`  code: ${n.codePaths.join(", ")}`);
  }
  out.push("", "Lines (source -> target: what flows):");
  const rels = ws ? buildIndex(ws).relationships : null;
  for (const e of d.edges) {
    const parts = [`- ${q(names.get(e.source) ?? e.source)} -> ${q(names.get(e.target) ?? e.target)}: ${q(e.description)}`];
    if (tech && e.technologies?.length) parts.push(`[${e.technologies.join(", ")}]`);
    if (e.derived) parts.push(`(summarises lower-level relationships${e.relationshipIds.length ? `: ${e.relationshipIds.slice(0, 8).join(", ")}${e.relationshipIds.length > 8 ? ", ..." : ""}` : ""})`);
    else if (e.relationshipIds.length === 1) parts.push(`(id ${e.relationshipIds[0]})`);
    out.push(parts.join(" "));
    if (e.kind) out.push(`  kind: ${e.kind}`);
    const r = !e.derived && e.relationshipIds.length === 1 ? rels?.get(e.relationshipIds[0]!) : undefined;
    if (r) {
      const p = getProps(r);
      const paths = getJson<string>(r, CODE_KEY);
      const cond = conditionPhrase(conditionOf(r));
      if (cond) out.push(`  condition: ${cond}`);
      const acc = accessOf(r);
      if (acc.length) out.push(`  data it accesses: ${acc.map(accessPhrase).join("; ")}`);
      const contracts = storedContracts(r);
      if (contracts.length) out.push(`  contract: ${contractListText(contracts)}`);
      if (show.has("code") && (paths.length || p[CODE_FROM_KEY] || p[CODE_TO_KEY]))
        out.push(`  code: ${[...paths, ...(p[CODE_FROM_KEY] ? [`from ${p[CODE_FROM_KEY]}`] : []), ...(p[CODE_TO_KEY] ? [`to ${p[CODE_TO_KEY]}`] : [])].join(", ")}`);
    }
  }
  if (!d.edges.length) out.push("- (none)");
  if (d.flow) {
    out.push("", `Flow ${q(d.flow.title)}:`);
    if (d.flow.variant && d.flow.variantOf) out.push(`Variant ${q(d.flow.variant)} of the group ${q(d.flow.variantOf)}`);
    if (d.flow.description.trim()) out.push(`Description: ${oneLine(d.flow.description, 2000)}`);
    d.flow.steps.forEach((s, i) => out.push(`${i + 1}. ${s.relationshipId}${s.response ? " (response)" : ""}: ${q(s.description)}`));
  }
  return asLines(out);
}

/** One data access entry in words: `creates, reads and updates "users"`, `writes "log" (letters not chosen)`; with no letters at all, the mode alone. */
export function accessPhrase(a: { asset: string; mode: string; ops?: string; legacy?: boolean }): string {
  const words = accessWords(a.ops ?? "", a.legacy);
  if (!words) return `${a.mode} ${JSON.stringify(a.asset)}`;
  const m = /^(.*), letters not chosen$/.exec(words);
  return m ? `${m[1]} ${JSON.stringify(a.asset)} (letters not chosen)` : `${words} ${JSON.stringify(a.asset)}`;
}

const value = (v: unknown): string => (v === null || v === undefined || v === "" ? "(empty)" : typeof v === "string" ? q(oneLine(v, 300)) : oneLine(JSON.stringify(v), 300));

/** A changed field's value as a prompt may hold it: rows of ratings without who set them and when (MOD-14), contracts in words. */
const fieldValue = (field: string, v: unknown): string =>
  field === "contracts" && Array.isArray(v)
    ? value(v.length ? contractListText(v as ContractRef[]) : null)
    : value(field === "characteristics" && Array.isArray(v) ? withoutPerson(v.filter((x): x is Rating => isObj(x) && typeof x.name === "string")) : v);

/** A change set without the marks that a contract was checked, which BMO is never told of (Wave 13): each names who checked what. */
export function withoutMarks(cs: ChangeSet): ChangeSet {
  if (!cs.marks.length) return cs;
  const { added, changed, removed } = cs.summary;
  const count = (kind: ObjectChange["change"]): number => cs.marks.filter((c) => c.change === kind).length;
  return { ...cs, marks: [], summary: { ...cs.summary, added: added - count("added"), changed: changed - count("changed"), removed: removed - count("removed") } };
}

/** A change set (a draft against its base or main) as text: added, changed and removed objects with their field changes. */
export function changesText(cs: ChangeSet): string {
  const out = [`Changes against ${cs.against}: ${cs.summary.added} added, ${cs.summary.changed} changed, ${cs.summary.removed} removed.`];
  const group = (title: string, list: ObjectChange[]) => {
    if (!list.length) return;
    out.push("", `${title}:`);
    for (const c of list) {
      out.push(`- ${c.change} ${c.kind} ${c.id} ${q(c.name)}`);
      if (c.change === "changed") for (const f of c.fields) out.push(`  - ${f.label}: ${fieldValue(f.field, f.before)} -> ${fieldValue(f.field, f.after)}`);
    }
  };
  group("Elements", cs.elements);
  group("Relationships", cs.relationships);
  group("Flows", cs.flows);
  group("Decisions", cs.decisions);
  group("Settings", cs.settings);
  group("Sticky notes", cs.stickies ?? []);
  // The rule, the object and the reason of an acknowledgement; never who acknowledged it.
  if (cs.acks?.length) {
    out.push("", "Acknowledgements of findings:");
    for (const c of cs.acks) {
      const reason = c.fields.find((f) => f.field === "reason");
      const said = !reason ? "the reason is the same" : c.change === "changed" ? `reason: ${value(reason.before)} -> ${value(reason.after)}` : `reason: ${value(reason.after ?? reason.before)}`;
      out.push(`- ${c.change} ${oneLine(c.name)}; ${said}`);
    }
  }
  if (cs.code.length) {
    out.push("", "Code:");
    for (const c of cs.code) for (const f of c.files) out.push(`- ${f.mapping ? `${f.path}: ${fileChangeWords(f)}` : `${f.change} ${f.path}`}${c.ownerName ? ` (${c.ownerName})` : ""}`);
  }
  return asLines(out);
}

/** Relationships whose label says nothing (empty, "Uses" or "Uses 2"), with their ends and code paths: the input of `suggest-labels`. */
export function unlabelledRelationships(ws: Workspace): LabelCandidate[] {
  const idx = buildIndex(ws);
  const end = (id: string) => {
    const el = idx.el(id);
    return { id, name: el.name, kind: KIND_LABEL[idx.kindOf(id)], technologies: splitTech(el.technology), codePaths: getJson<string>(el, CODE_KEY) };
  };
  const out: LabelCandidate[] = [];
  for (const r of idx.relationships.values()) {
    const d = (r.description ?? "").trim();
    if (!saysNothing(d)) continue;
    out.push({ id: r.id, description: d, technologies: splitTech(r.technology), codePaths: getJson<string>(r, CODE_KEY), source: end(r.sourceId), target: end(r.destinationId) });
  }
  return out;
}

/** One relationship as the `suggest-labels` prompt lists it. */
export function labelText(r: LabelCandidate): string {
  const end = (e: LabelEnd) =>
    `${e.kind} ${e.id} ${JSON.stringify(e.name)}${e.technologies.length ? ` [${e.technologies.join(", ")}]` : ""}${e.codePaths.length ? ` code: ${e.codePaths.join(", ")}` : ""}`;
  return [
    `- id: ${r.id}`,
    `  source: ${end(r.source)}`,
    `  target: ${end(r.target)}`,
    `  current label: ${JSON.stringify(r.description)}`,
    ...(r.technologies.length ? [`  technology: ${r.technologies.join(", ")}`] : []),
    ...(r.codePaths.length ? [`  code: ${r.codePaths.join(", ")}`] : []),
  ]
    .map(oneRow)
    .join("\n");
}

export interface LabelEnd {
  id: string;
  name: string;
  kind: string;
  technologies: string[];
  codePaths: string[];
}

export interface LabelCandidate {
  id: string;
  /** The current label: "" or "Uses". */
  description: string;
  technologies: string[];
  codePaths: string[];
  source: LabelEnd;
  target: LabelEnd;
}

/** A short overview of the model (the ask task's context when no object is named and no diagram is given): people, systems and their containers, names and kinds only. */
export function overviewText(ws: Workspace): string {
  const idx = buildIndex(ws);
  const out = [`Model: ${q(ws.name)}`];
  if (ws.description) out.push(`Description: ${oneLine(ws.description)}`);
  out.push("", "People and software systems (containers indented under their system):");
  const all = [...ws.model.people, ...ws.model.softwareSystems];
  for (const el of all) {
    const kind = idx.kindOf(el.id);
    out.push(`- ${KIND_LABEL[kind]} ${el.id} ${q(el.name)}${el.location === "External" ? " (external)" : ""}`);
    for (const c of idx.childrenOf(el.id)) out.push(`  - container ${c} ${q(idx.el(c).name)}`);
  }
  if (!all.length) out.push("- (none)");
  out.push("", `Relationships: ${idx.relationships.size} (not listed here).`);
  return asLines(out);
}

/** "system x \"X\" > container y \"Y\"": the parents of an element, outermost first (empty for a top-level element). */
export function parentChain(ws: Workspace, id: string): string {
  const idx = buildIndex(ws);
  return idx
    .ancestors(id)
    .slice(1)
    .reverse()
    .map((a) => `${KIND_LABEL[idx.kindOf(a)]} ${a} ${q(idx.el(a).name)}`)
    .join(" > ");
}
