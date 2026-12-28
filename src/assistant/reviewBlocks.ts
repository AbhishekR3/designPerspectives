/**
 * What a prompt of BMO's reviews is made of (Wave 11, COD-18): the part of the design it is about (`ReviewScope`), and the items of
 * its pack that no other task has. Pure functions of a version of the model; `runTask.ts` reads, plans and adds the rest.
 *
 * - The scope is told twice, and has to be the same thing both times: to BMO as text, and to dp's own checks as a `CheckScope`
 *   (`core/designReview.ts`), so that dp's word and BMO's are about the same boxes and lines. The whole model is no scope.
 * - What a person wrote (a reference note, a decision, the meaning of a characteristic) stands in data blocks only. A note's text is
 *   indented, so no line of it looks like the heading of an entry.
 * - A finding is told by its title and the IDs of what it is about, never with who acknowledged one or why. The names of sensitive
 *   items (`dp.sensitive`) are in no prompt: of the rules about sensitive data only the title of the rule is told. Data that an
 *   element lists (`dp.data`) goes in with the element, marked sensitive, as in every pack.
 */

import { REVIEW_LIST, involvedIn, noteRow, outsideTest, reviewRuleState, rulesOfRow, scopeTest, type CheckScope, type ReviewRun } from "../core/designReview.js";
import { titleOf, parseKey } from "../core/diagrams.js";
import { inPageOrder, type FindingItem } from "../core/findings.js";
import type { MeasuredModel } from "../core/metrics.js";
import { elementSummary, type Index } from "../core/modelEdits.js";
import { elementsOfTarget } from "../core/targets.js";
import { isObj } from "../core/util.js";
import { isStars, neededFor, STARS_MAX, STARS_MIN, STARS_STEP } from "../shared/characteristics.js";
import { instabilityText } from "../shared/metricFigures.js";
import { isRuleId, ruleDef, type RuleId } from "../shared/rules.js";
import type { BmoReviewScope, ChangeSet, CharacteristicDef, Decision, Diagram, ObjectChange, ReferenceEntry } from "../shared/types.js";
import { decisionItem, modelItem, plainItem, type LeftOut, type PackItem } from "./contextPack.js";
import { objectWords } from "./packNotes.js";
import { asLines, oneLine, oneRow } from "./modelText.js";

const q = (s: string): string => JSON.stringify(s);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const uniq = (ids: Iterable<string>): string[] => [...new Set(ids)];

// ------------------------------------------------------------------ the scope

/** The part of the design a request is about. */
export interface ReviewScope {
  shown: BmoReviewScope;
  /** The same part for dp's own checks. */
  check: CheckScope;
  /** Its elements and lines that the model has, the ones asked for first: whose notes, comments, code and figures go in. */
  elements: string[];
  lines: string[];
  /** The diagram or flow itself: whose sticky notes and comments go in. */
  diagram?: string;
  /** Objects a draft removes: what is decided about them still counts. */
  removed: string[];
  /** What the elements were in that a draft removes: a decision about a container is about a component that goes out of it. */
  removedFrom?: string[];
  /** What dp's own checks cannot say anything about, in words. */
  unchecked: string[];
}

const withInside = (idx: Index, ids: readonly string[]): string[] => uniq([...ids, ...ids.flatMap((id) => idx.descendants(id))]);

/** The lines with an end in one of `elements`, in the order of the model. */
const linesAt = (idx: Index, elements: readonly string[]): string[] => {
  const at = new Set(elements);
  return [...idx.relationships.values()].filter((r) => at.has(r.sourceId) || at.has(r.destinationId)).map((r) => r.id);
};

export function elementScope(idx: Index, id: string): ReviewScope {
  const elements = withInside(idx, [id]);
  return { shown: { type: "element", name: idx.el(id).name, id }, check: { type: "element", id }, elements, lines: linesAt(idx, elements), removed: [], unchecked: [] };
}

/** Selected boxes, each with what is inside it, and selected lines. */
export function refsScope(idx: Index, refs: readonly string[]): ReviewScope {
  const boxes = refs.filter((id) => idx.elements.has(id));
  const lines = refs.filter((id) => idx.relationships.has(id));
  const elements = withInside(idx, boxes);
  const name = [...(boxes.length ? [plural(boxes.length, "box", "boxes")] : []), ...(lines.length ? [plural(lines.length, "line")] : [])].join(" and ");
  return {
    shown: { type: "refs", name },
    check: { type: "parts", within: boxes, elements: [], relationships: lines },
    elements,
    lines: uniq([...lines, ...linesAt(idx, elements)]),
    removed: [],
    unchecked: [],
  };
}

/** A diagram or a flow: exactly the boxes and lines it draws. */
export function diagramScope(idx: Index, d: Diagram): ReviewScope {
  const elements = uniq(d.nodes.filter((n) => !n.ghost && idx.elements.has(n.id)).map((n) => n.id));
  const lines = uniq(d.edges.filter((e) => !e.ghost).flatMap((e) => e.relationshipIds)).filter((id) => idx.relationships.has(id));
  return {
    shown: { type: "diagram", name: d.title, id: d.key },
    check: { type: "parts", within: [], elements, relationships: lines, diagram: d.key },
    elements,
    lines,
    diagram: d.key,
    removed: [],
    unchecked: [],
  };
}

/**
 * The code of an element or the inside of a line, as a diagram: it draws files or stages, so it is the element or the line that is
 * looked at. Null: another diagram.
 */
export function scopeBehind(idx: Index, key: string): ReviewScope | null {
  const ref = parseKey(key);
  if (!ref?.scope || (ref.level !== "code" && ref.level !== "connector")) return null;
  const known = idx.elements.has(ref.scope) ? elementScope(idx, ref.scope) : idx.relationships.has(ref.scope) ? refsScope(idx, [ref.scope]) : null;
  return known && { ...known, shown: { type: "diagram", name: titleOf(idx, ref), id: key }, diagram: key };
}

/** What a draft changes: `idx` is the draft's, `was` that of its base, `title` its title. Moved boxes and styles are no changes of the design. */
export function changesScope(idx: Index, was: Index, cs: Pick<ChangeSet, "elements" | "relationships">, title: string): ReviewScope {
  const here = (list: readonly ObjectChange[]) => list.filter((c) => c.change !== "removed").map((c) => c.id);
  const elements = here(cs.elements).filter((id) => idx.elements.has(id));
  const lines = here(cs.relationships).filter((id) => idx.relationships.has(id));
  const gone = [...cs.elements, ...cs.relationships].filter((c) => c.change === "removed");
  const names = gone.slice(0, 3).map((c) => q(oneLine(c.name, 120)));
  return {
    shown: { type: "changes", name: `What the draft ${q(title)} changes` },
    check: { type: "parts", within: [], elements, relationships: lines },
    elements,
    lines,
    removed: gone.map((c) => c.id),
    removedFrom: uniq(gone.flatMap(({ id }) => (was.elements.has(id) ? was.ancestors(id).filter((a) => a !== id) : []))),
    unchecked: gone.length ? [`The draft removes ${names.join(", ")}${gone.length > names.length ? ` and ${gone.length - names.length} more` : ""}: what is removed was not checked.`] : [],
  };
}

/** Fields of a change that no prompt of a review has: what a pack leaves out on purpose (`PACK_FIELDS`), and who attached what. */
const NOT_TOLD: ReadonlySet<string> = new Set(["url", "runUrl", "links", "details", "sensitive", "example", "attachments"]);
/** Sample payloads can be inside a stage or a step as well. */
const withoutExamples = (v: unknown): unknown => (Array.isArray(v) ? v.map((x) => (isObj(x) ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== "example" && k !== "attachments")) : x)) : v);

/**
 * The changes of the design alone, for the prompt: elements, lines, flows and decisions, without what no prompt has. An object that
 * changes in such fields only is no change here; `untold`: how many objects have some.
 */
export function toldChanges(cs: ChangeSet): { changes: ChangeSet; untold: number } {
  let untold = 0;
  const told = (list: readonly ObjectChange[]): ObjectChange[] =>
    list.flatMap((c) => {
      const fields = c.fields.filter((f) => !NOT_TOLD.has(f.field)).map((f) => ({ ...f, before: withoutExamples(f.before), after: withoutExamples(f.after) }));
      if (fields.length < c.fields.length) untold++;
      return c.change === "changed" && !fields.length ? [] : [{ ...c, fields }];
    });
  const [elements, relationships, flows, decisions] = [told(cs.elements), told(cs.relationships), told(cs.flows), told(cs.decisions)];
  const all = [...elements, ...relationships, ...flows, ...decisions];
  const count = (kind: ObjectChange["change"]) => all.filter((c) => c.change === kind).length;
  const summary = { added: count("added"), changed: count("changed"), removed: count("removed"), layout: 0, code: 0 };
  return { changes: { against: cs.against, elements, relationships, flows, decisions, settings: [], stickies: [], acks: [], marks: [], inner: [], code: [], summary }, untold };
}

// ------------------------------------------------------------------ what is asked

/** The most of one section of a reference note that goes in: it is cut at the end of a line, and the manifest says so. */
const NOTE_SECTION_MAX = { summary: 1500, signs: 3000, instead: 1500 } as const;

/** A person's text as lines under a heading of dp's: indented, so none of them can look like the heading of an entry. */
const indented = (s: string): string[] =>
  s
    .replace(/\r\n?|[\u0085\u2028\u2029\v\f]/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .map((l) => `  ${l}`);

function cutAtLine(s: string, max: number): { text: string; cut: boolean } {
  const t = s.trim();
  if (t.length <= max) return { text: t, cut: false };
  const end = t.lastIndexOf("\n", max);
  return { text: t.slice(0, end > 0 ? end : max).trimEnd(), cut: true };
}

/** The line that ties an entry to the findings block: the titles of dp's rules for it. */
const checkedBy = (rules: readonly RuleId[]): string[] => (rules.length ? [`dp's own check for it: ${rules.map((r) => q(ruleDef(r).title)).join(", ")}`] : []);

const TO_CHECK = { block: "to-check" as const, reason: "budget: only the first part of it is sent", cut: true };

/** A problem of dp's own list. */
export function listEntry(key: string): PackItem | null {
  const p = REVIEW_LIST.find((x) => x.key === key);
  if (!p) return null;
  const look = p.rule === undefined ? [`Where a person looks for it: ${p.look}`] : [`Why it matters: ${ruleDef(p.rule).explain}`, ...checkedBy([p.rule])];
  return plainItem(`list:${key}`, `the problem list:${key}`, [`### list:${key}`, `Problem: ${p.text}`, ...look].join("\n") + "\n");
}

/** A reference note as a problem to look for, called `key`: its summary, its signs and what to do instead. The person's own notes in it are not sent. */
export function noteEntry(note: ReferenceEntry, key: string): { item: PackItem; leftOut: LeftOut[] } {
  const out = [`### ${key}`, `Problem: ${oneLine(noteRow(note).text, Infinity)}`];
  const leftOut: LeftOut[] = [];
  const sections = [
    ["Summary", note.summary.trim() ? note.summary : note.intro, NOTE_SECTION_MAX.summary],
    ["Signs to look for", note.signs, NOTE_SECTION_MAX.signs],
    ["What to do instead", note.instead, NOTE_SECTION_MAX.instead],
  ] as const;
  for (const [heading, body, max] of sections) {
    const { text, cut } = cutAtLine(body, max);
    if (text) out.push(`${heading}:`, ...indented(text));
    if (cut) leftOut.push({ what: `the rest of ${q(heading)} of ${key}`, ...TO_CHECK });
  }
  out.push(...checkedBy(rulesOfRow({ type: "note", id: note.slug }, () => note)));
  // A person wrote the note, and it can be read as it is by everyone who can open the project.
  return { item: { ...plainItem(key, `the problem ${key}`, out.join("\n") + "\n"), typed: true }, leftOut };
}

export function decisionEntry(d: Decision): { item: PackItem; leftOut: LeftOut[] } {
  const rules = rulesOfRow(
    { type: "decision", id: d.id },
    () => undefined,
    () => d,
  );
  let long = false;
  const item = decisionItem(d, true, () => (long = true));
  return {
    item: {
      ...item,
      text:
        item.text +
        checkedBy(rules)
          .map((l) => `${l}\n`)
          .join(""),
    },
    leftOut: long ? [{ what: `the end of a long text of decision ${d.id}`, ...TO_CHECK }] : [],
  };
}

/** The accepted decisions a scope has to follow: those about it, something in it or something it is in, and those that name nothing. */
export function decisionsFor(all: readonly Decision[], idx: Index, scope: ReviewScope): Decision[] {
  const about = new Set([...scope.elements.flatMap((id) => idx.ancestors(id)), ...scope.lines, ...scope.removed, ...(scope.removedFrom ?? [])]);
  return all.filter((d) => !d.error && d.status === "accepted" && (!d.affects.length || d.affects.some((id) => about.has(id))));
}

// ------------------------------------------------------------------ the characteristics of an element

const CHARACTERISTIC_TEXT_MAX = 600;

/** The project's list with the stars the element has today, for `propose-ratings`. Never who set them, or when. */
export function characteristicsItem(idx: Index, id: string, defs: readonly CharacteristicDef[]): { item: PackItem; leftOut: LeftOut[] } {
  const leftOut: LeftOut[] = [];
  const text = (d: CharacteristicDef, s: string): string => {
    if (oneLine(s, Infinity).length > CHARACTERISTIC_TEXT_MAX)
      leftOut.push({ what: `the end of a long text about the characteristic ${q(oneLine(d.name, 100))}`, block: "characteristics", reason: TO_CHECK.reason, cut: true });
    return oneLine(s, CHARACTERISTIC_TEXT_MAX);
  };
  const s = elementSummary(idx, id);
  const parent = idx.parentOf(id);
  // Only a container takes needed stars from the system it is in (MOD-14).
  const system = s.kind === "container" && parent ? elementSummary(idx, parent).characteristics : null;
  const out = [
    `The characteristics of this project, with the stars that ${objectWords(idx, id)} has today.`,
    `Stars go from ${STARS_MIN} to ${STARS_MAX} in steps of ${STARS_STEP}. Current is how good it is, needed is how good it has to be.`,
    "",
  ];
  for (const d of defs) {
    const row = s.characteristics.find((r) => r.name === d.name);
    const needed = neededFor(d.name, s.characteristics, system);
    const stars = [
      `current ${isStars(row?.rating) ? row.rating : "not rated"}`,
      `needed ${needed ? `${needed.target}${needed.inherited ? " (taken from its software system)" : ""}` : "not set"}`,
      ...(row?.driving ? ["one of its driving characteristics"] : []),
    ];
    // The name is in quotes and before a comma: a name before a colon could be taken for the name of a secret, and what follows masked.
    out.push(`- ${q(oneLine(d.name, 100))}, ${stars.join(", ")}`);
    if (d.description.trim()) out.push(`  Meaning: ${text(d, d.description)}`);
    if (d.measure?.trim()) out.push(`  How the project measures it: ${text(d, d.measure)}`);
    if (row?.note?.trim()) out.push(`  What a person noted about these stars: ${text(d, row.note)}`);
  }
  return { item: modelItem("characteristics", "the characteristics", asLines(out), [id]), leftOut };
}

// ------------------------------------------------------------------ what dp computed

export const FINDINGS_HEAD = "What dp's own checks found in this part, by fixed rules, from the model alone (cite the objects by their IDs):";
const NAMED_MAX = 12;
/** Of these a prompt has only the title of the rule: their own titles name what is sensitive. */
export const NAMELESS: ReadonlySet<string> = new Set<RuleId>(["security/unencrypted-sensitive", "data/sensitive-delete", "data/sensitive-readers"]);

/**
 * The open findings of the scope. A rule that the project has off runs only when something that was asked about has it as its check;
 * its findings say so, because the project does not list them. Empty fields come last.
 */
export function findingItems(run: ReviewRun, scope: ReviewScope): PackItem[] {
  const { workspace: ws, index: idx, own } = run;
  if (!idx) return [];
  const inside = scopeTest(ws, idx, scope.check);
  const here = ({ finding: f, involved }: FindingItem): boolean => {
    const named = involvedIn({ finding: f, line: null, ...(involved ? { involved } : {}) });
    return !f.acknowledged && (inside(f.target, named) || (f.target.type === "project" && !named.length));
  };
  const isOutside = outsideTest(idx, scope.check);
  const items = inPageOrder(run.run, run)
    .filter(here)
    .flatMap((i) => {
      const { finding: f } = i;
      if (!isRuleId(f.rule)) return [];
      const rule = ruleDef(f.rule);
      const line = f.target.type === "relationship" ? [f.target.id] : [];
      const ids = uniq([...line, ...elementsOfTarget(ws, idx, f.target), ...involvedIn(i)]);
      const more = ids.length - NAMED_MAX;
      const about = ids.length ? `, about ${ids.slice(0, NAMED_MAX).join(", ")}${more > 0 ? ` and ${more} more` : ""}` : "";
      const title = NAMELESS.has(f.rule) ? "" : `${q(oneLine(f.title, 400))}, `;
      const off = reviewRuleState(own, f.rule) === "on" ? "" : " (this check is off in the project and ran only for this review)";
      const outside = isOutside(f) ? " (about something outside this part)" : "";
      return {
        ...modelItem(`finding:${f.id}`, `a finding of ${q(rule.title)}`, oneRow(`- ${title}found by the check ${q(rule.title)}${about}${outside}${off}`)),
        group: { one: "finding", of: "of dp's checks" },
        rank: rule.gap ? 1 : 0,
      };
    });
  return items.length ? items : [plainItem("finding:none", "the word of dp's checks", "- Nothing open. That says nothing about what dp has no check for.")];
}

export const COUPLING_HEAD =
  "Figures dp counted from the lines of the model, for each box on the diagram where it is one of the parts. Ca: how many others have a line to it. Ce: how many others it has a line to. Instability: Ce divided by the sum of both, from 0 (others depend on it) to 1 (nothing depends on it). Neither end is good or bad in itself.";

/** Ca, Ce, instability and the loops of the boxes in the scope. With a small budget those with the most lines stay. */
export function couplingItems(idx: Index, measured: Pick<MeasuredModel, "levels">, scope: ReviewScope): PackItem[] {
  const here = new Set(scope.elements);
  const levels = Object.values(measured.levels);
  const group = { one: "row", of: "of coupling figures" };
  const cycles = levels
    .flatMap((l) => l.cycles)
    .filter((c) => c.members.some((id) => here.has(id)))
    .map((c) => ({
      ...modelItem(`coupling:${c.id}`, "a dependency cycle", oneRow(`- A loop of dependencies, in which each one gets to every other one over the lines: ${c.members.join(", ")}`), c.members),
      group,
      rank: Number.MIN_SAFE_INTEGER,
    }));
  const rows = levels
    .flatMap((l) => l.rows)
    .filter((r) => here.has(r.id) && r.ca + r.ce > 0)
    .map((r) => ({
      ...modelItem(`coupling:${r.id}`, `the coupling of ${r.id}`, oneRow(`- ${objectWords(idx, r.id)}, Ca ${r.ca}, Ce ${r.ce}, instability ${instabilityText(r.instability)}`), [r.id]),
      group,
      rank: -(r.ca + r.ce),
    }));
  return [...cycles, ...rows];
}
