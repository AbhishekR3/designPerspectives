/**
 * The rules of the preset "C4 basics" (MOD-16): empty fields per C4 level, boxes with no line (Wave 37), and flows that mix two levels.
 * One finding per object, and in `dp check` one line per rule: a model of a hundred boxes would else print hundreds.
 *
 * What fails a rule is worked out in one place, for its findings and for the checklist item with the same rule
 * (checklist.ts): `withoutDescription`, `withoutTechnology` and `withoutLabel`. Any text counts as filled in, "TBD" too.
 */

import { stepsDone } from "../connectors.js";
import { endsAsEvidence, inGroup, lineName, notRun, withIndex, type Check, type Found, type ProducerResult } from "../findings.js";
import { mixedFlows } from "../flows.js";
import { CATALOG_KEY, getProps, isUnreadList, STAGES_KEY, type Index } from "../modelEdits.js";
import type { Kind, Relationship, Workspace } from "../workspace.js";
import { HIDDEN_NOT_CHECKED } from "../../shared/hidingWords.js";
import type { RuleId } from "../../shared/rules.js";
import { saysNothing } from "../../shared/text.js";
import type { FindingEvidence } from "../../shared/types.js";
import { oneLine, plural, type RuleContext } from "./context.js";

/** A file edited by hand can hold something else than text, whatever the type says: that counts as filled in. */
const isEmpty = (field: unknown): boolean => (typeof field === "string" ? !field.trim() : field === undefined || field === null);

/** The elements of any kind with no description. */
export const withoutDescription = (idx: Index): string[] => [...idx.elements].flatMap(([id, el]) => (isEmpty(el.description) ? [id] : []));

/** The containers and components with no technology. */
export const withoutTechnology = (idx: Index): string[] =>
  [...idx.elements].flatMap(([id, el]) => ((idx.kindOf(id) === "container" || idx.kindOf(id) === "component") && isEmpty(el.technology) ? [id] : []));

/** The lines with no label, or only the "Uses" dp fills in ("Uses 2" for the next one between the same two). */
export const withoutLabel = (idx: Index): Relationship[] => [...idx.relationships.values()].filter((r) => saysNothing(r.description));

/** The container an end of a line stands for: itself, or the one a component is in; null for a person, a software system and an end that is not in the model. */
function containerAt(idx: Index, id: string): string | null {
  if (!idx.elements.has(id)) return null;
  const kind = idx.kindOf(id);
  return kind === "container" ? id : kind === "component" ? idx.parentOf(id) : null;
}

/**
 * The lines from one container, or a part of it, to another with no technology. Not a line inside one container (mostly a plain
 * function call), nor one with a person or a whole software system at an end.
 */
const linesWithoutTechnology = (idx: Index): Relationship[] =>
  [...idx.relationships.values()].filter((r) => {
    if (!isEmpty(r.technology)) return false;
    const [from, to] = [containerAt(idx, r.sourceId), containerAt(idx, r.destinationId)];
    return from !== null && to !== null && from !== to;
  });

/**
 * The boxes with no line: neither the box nor anything inside it has a line to something outside it, or does a step of a pipeline.
 *
 * A line counts for each box around its one end that does not hold the other end too. So a line between two parts of a box says nothing of
 * that box, and one to itself, or between a box and what is inside it, says nothing of any. A line with an end that is gone counts for the
 * end that is there: `connection/missing-end` reports it.
 */
export function withoutLine(idx: Index): string[] {
  const connected = new Set<string>();
  const around = (id: string): string[] => (idx.elements.has(id) ? idx.ancestors(id) : []);
  for (const r of idx.relationships.values()) {
    const [from, to] = [around(r.sourceId), around(r.destinationId)];
    if (!from.includes(r.destinationId) && !to.includes(r.sourceId)) {
      for (const id of from) if (!to.includes(id)) connected.add(id);
      for (const id of to) if (!from.includes(id)) connected.add(id);
    }
    for (const { by } of stepsDone(idx, r)) for (const id of idx.ancestors(by)) connected.add(id);
  }
  return [...idx.elements.keys()].filter((id) => !connected.has(id));
}

const KIND: Record<Kind, string> = { person: "person", softwareSystem: "software system", container: "container", component: "component" };

const descriptionLine = oneLine((n) => `${plural(n, "element has", "elements have")} no description`);
const technologyLine = oneLine((n) => `${plural(n, "container or component has", "containers and components have")} no technology`);
const labelLine = oneLine((n) => `${plural(n, "line has", "lines have")} no label or only "Uses"`);
const lineTechnologyLine = oneLine((n) => `${plural(n, "line", "lines")} between containers ${n === 1 ? "has" : "have"} no technology`);
const unconnectedLine = oneLine((n) => `${plural(n, "box has", "boxes have")} no line`);

/** The finding about an empty field of an element. `say`: what to write there. A linked copy takes its text from the catalog, so an edit of it is refused. */
function emptyField(idx: Index, id: string, rule: "descriptions" | "technology", say: string): Found {
  const el = idx.el(id);
  const field = rule === "descriptions" ? "description" : "technology";
  const linked = Boolean(getProps(el)[CATALOG_KEY]);
  return {
    rule,
    target: { type: "element", id },
    facts: [],
    title: `"${el.name}" has no ${field}`,
    detail: `${say} ${linked ? `The ${field} of this ${KIND[idx.kindOf(id)]} comes from the shared catalog: write it there, then update this copy.` : '"TBD" counts as filled in.'}`,
    evidence: [{ element: id, fact: linked ? `no ${field}; a copy from the shared catalog` : `no ${field}` }],
    line: inGroup(rule === "descriptions" ? descriptionLine : technologyLine, el.name),
  };
}

const descriptions = (idx: Index): Found[] => withoutDescription(idx).map((id) => emptyField(idx, id, "descriptions", "Say in one sentence what it does."));
const technology = (idx: Index): Found[] => withoutTechnology(idx).map((id) => emptyField(idx, id, "technology", "Say what it is built with."));

const labels = (idx: Index): Found[] =>
  withoutLabel(idx).map((r) => {
    const label = (r.description ?? "").trim();
    return {
      rule: "labels",
      target: { type: "relationship", id: r.id },
      facts: [],
      title: `The line "${lineName(idx, r)}" ${label ? `says only "${label}"` : "has no label"}`,
      detail: `Say what one does with the other, for example "Sends payment requests to".${label ? ' "Uses" is what dp fills in for a new line.' : ""}`,
      evidence: [{ fact: label ? `Label: ${label}` : "No label" }, ...endsAsEvidence(idx, r)],
      line: inGroup(labelLine, lineName(idx, r)),
    };
  });

const lineTechnology = (idx: Index): Found[] =>
  linesWithoutTechnology(idx).map((r) => ({
    rule: "c4/line-technology",
    target: { type: "relationship", id: r.id },
    facts: [],
    title: `The line "${lineName(idx, r)}" has no technology`,
    detail: 'It goes from one container to another. Say how they talk, for example HTTPS, SQL or Kafka. "TBD" counts as filled in.',
    evidence: [{ fact: "No technology" }, ...endsAsEvidence(idx, r)],
    line: inGroup(lineTechnologyLine, lineName(idx, r)),
  }));

const NO_LINE_YET = "The model has no line yet, so no box was checked for one.";
/** Why no box of a hub's shared catalog is looked at (`RuleContext.noLinesExpected`): the same whatever is in it, a line that somebody drew there too. */
export const CATALOG_NO_LINES = "The shared catalog lists parts on their own, and the projects draw the lines, so no box was checked for one.";

/** What is said of a box says nothing of what is inside it or around it: it would tell a person of something that their role hides. */
function unconnected({ hides, noLinesExpected }: RuleContext, idx: Index): ProducerResult {
  const rules = ["c4/unconnected"] as const;
  if (noLinesExpected) return notRun(rules, noLinesExpected);
  const lines = [...idx.relationships.values()];
  // That a person sees no line says nothing of the whole model, and dp says so whether or not there is a hidden one.
  if (hides && lines.every((r) => hides.any([r.id]))) return notRun(rules, HIDDEN_NOT_CHECKED);
  if (!lines.length && idx.elements.size) return notRun(rules, NO_LINE_YET);
  const alone = withoutLine(idx).map((id) => ({ rule: "c4/unconnected" as const, target: { type: "element" as const, id }, facts: [] }));
  // Each of them may do a step of a pipeline whose stages cannot be read: neither found nor gone. findingChecks.ts (`unreadLists`) says why.
  if (alone.length && lines.some((r) => isUnreadList(r, STAGES_KEY))) return { rules, found: [], skipped: alone };
  const found = alone.map((key): Found => {
    const { id } = key.target;
    const { name } = idx.el(id);
    return {
      ...key,
      title: `"${name}" has no line to anything else`,
      detail:
        "Neither it nor anything inside it has a line to or from something outside it, or does a step of a pipeline. Draw the line that is missing, or take the box out. If it is on its own on purpose, acknowledge this and say why.",
      evidence: [{ element: id, fact: "no line" }],
      line: inGroup(unconnectedLine, name),
    };
  });
  return { rules, found };
}

/** Boxes a finding about a flow names with what is inside them; past them the evidence says how many more there are. */
const BOXES = 20;

function mixedLevels(ws: Workspace, idx: Index): Found[] {
  const name = (id: string): string => idx.elements.get(id)?.name ?? id;
  return mixedFlows(ws, idx).flatMap(({ key, title, nested }): Found[] => {
    const [first, ...others] = nested;
    if (!first) return [];
    const what = `shows "${name(first.box)}" and "${name(first.inside)}", which is inside it`;
    const evidence = nested.slice(0, BOXES).flatMap(({ box, inside }): FindingEvidence[] => [
      { element: box, fact: "in the flow" },
      { element: inside, fact: "in the flow, and inside it" },
    ]);
    if (nested.length > BOXES) evidence.push({ fact: `and ${nested.length - BOXES} more` });
    return [
      {
        rule: "c4/mixed-levels",
        target: { type: "diagram", id: key },
        facts: [],
        title: `Flow "${title}" ${what}`,
        detail: `${others.length ? `It has ${plural(others.length, "more pair like that", "more pairs like that")}. ` : ""}A reader cannot tell whether a step means the whole box or the part of it: take the steps from one level.`,
        evidence,
        involved: nested.flatMap(({ box, inside }) => [box, inside]),
        line: `Flow "${title}" ${what}${others.length ? ` (and ${plural(others.length, "more pair like that", "more pairs like that")})` : ""}: take its steps from one level.`,
      },
    ];
  });
}

/** The checks of the preset, in the order `dp check` prints them. */
export function c4Checks(ctx: RuleContext): Check[] {
  const check = (rule: RuleId, look: (idx: Index) => Found[]): Check => withIndex(ctx.index, [rule], (idx): ProducerResult => ({ rules: [rule], found: look(idx) }));
  return [
    check("descriptions", descriptions),
    check("technology", technology),
    check("labels", labels),
    check("c4/line-technology", lineTechnology),
    withIndex(ctx.index, ["c4/unconnected"], (idx) => unconnected(ctx, idx)),
    check("c4/mixed-levels", (idx) => mixedLevels(ctx.workspace, idx)),
  ];
}
