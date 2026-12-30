/**
 * Where a text stands that may be a secret (PRO-18): from the place that the report of an export names (`ExportPlace`: IDs, names of fields and
 * numbers) to the part of the page that shows this very text, or to the file when no part of the page does. Pure.
 *
 * `PLACES` has a row for every field that the report can name, each `dp.*` property among them: a new one needs a row here, which
 * tests/unit/export-places.test.ts checks against `DP_PROPERTY_KEYS`. The parts are the `data-part` marks of the panels, pages and dialogs, below the
 * `data-spot` mark of the thing (`spotOf`); `common/spot.ts` finds them and opens what is folded.
 */

import type { AppState, ExportPlace, Section } from "../../../src/shared/types.js";

/** What is opened. */
export type ExportOpen =
  /** `id` of a decision: its number. `id` of a task: an item of the checklist. */
  | { to: "element" | "line" | "decision" | "comment" | "task"; id: string }
  /** A diagram or a flow, with nothing selected. */
  | { to: "diagram" | "flow"; key: string }
  | { to: "stage"; line: string; id: string }
  | { to: "sticky"; diagram: string; id: string }
  | { to: "reference"; slug: string }
  | { to: "findings" }
  /** The project's name. */
  | { to: "project" }
  /** A dialog of the settings; `id`: the ID of the lens, or the number of the tag group in its list. */
  | { to: "tag" | "lens"; id: string }
  | { to: "chars" | "cost" };

export interface ExportGo {
  open: ExportOpen;
  /** The way to the text in what is opened, from the outside in. Empty: the thing itself. */
  part: string[];
  /** The line of the text, from 1. */
  line?: number;
  /** The section of the details panel that it is in, for a lens that hides it. */
  section?: Section;
  /** The same for a tag group. */
  tagGroup?: string;
}

/** The page leads to it, or its file is named (the path from the project's folder). Null: dp made this text, so it stands nowhere by itself. */
export type ExportWay = { go: ExportGo } | { file: string } | null;

export interface PlacesHere {
  /** The version on screen. Null: another version is, and what the exported one has is known once it is opened. */
  state: Pick<AppState, "elements" | "relationships" | "diagrams" | "flows" | "decisions" | "tagGroups" | "characteristics" | "costSettings" | "lenses"> | null;
  /** The exported version cannot be changed here: some fields are not shown then. */
  readOnly: boolean;
  /** Whether the page can open it now: a diagram draws the line, the comment is there. */
  can(open: ExportOpen): boolean;
}

/** The mark (`data-spot`) of the thing that is opened, below which its parts are. */
export function spotOf(o: ExportOpen): string {
  switch (o.to) {
    case "diagram":
    case "flow":
      return `${o.to}:${o.key}`;
    case "stage":
      return `stage:${o.line}:${o.id}`;
    case "reference":
      return `reference:${o.slug}`;
    case "findings":
    case "project":
    case "tag":
    case "lens":
    case "chars":
    case "cost":
      return o.to;
    default:
      return `${o.to}:${o.id}`;
  }
}

// ---------------------------------------------------------------- the fields

type Rest = readonly (string | number)[];
interface At {
  id: string;
  /** The name of the field. */
  key: string;
  rest: Rest;
  here: PlacesHere;
}
type Found = Omit<ExportGo, "open" | "line"> & { open?: ExportOpen };
/** Null: no part of the page shows it. */
type Place = (at: At) => Found | null;
/** On which things the field is shown, and where. What is not named here is only in the file. */
export type PlaceRow = Partial<Record<"element" | "line" | "diagram", Place>>;

/** `part`, and `depth` more steps of the way inside the field. */
const to =
  (part: readonly string[], depth = 0, section?: Section): Place =>
  ({ rest }) => ({ part: [...part, ...rest.slice(0, depth).map(String)], ...(section ? { section } : {}) });
/** A list of rows: the row, and the field in it when it is one of `fields`. */
const row =
  (key: string, fields: readonly string[] = [], section?: Section): Place =>
  ({ rest: [i, field] }) => ({
    part: [key, ...(i === undefined ? [] : [String(i)]), ...(i !== undefined && fields.includes(String(field)) ? [String(field)] : [])],
    ...(section ? { section } : {}),
  });
/** Only where the version can be changed: the field is not shown otherwise. */
const editable =
  (place: Place, otherwise: Place = () => null): Place =>
  (at) =>
    at.here.readOnly ? otherwise(at) : place(at);
/** Unknown while the version is not on screen: taken for one that has it. */
const kindOf = ({ id, here }: At): string | undefined => here.state?.elements.find((e) => e.id === id)?.kind;
/** What a person does not have. */
const notPerson =
  (place: Place): Place =>
  (at) =>
    kindOf(at) === "person" ? null : place(at);

/** The number of a step in the list of the flow on screen. A version that is not on screen: the flow alone. */
const step =
  (field?: string): Place =>
  ({ id, rest: [order, second], here }) => {
    // Two steps side by side have one number: only its relationship says which of them it is.
    if (!here.state || (field !== undefined && second === undefined)) return { part: [] };
    const i = here.state.flows.find((f) => f.key === id)?.steps.findIndex((s) => s.order === String(order) && (field === undefined || s.relationshipId === second)) ?? -1;
    if (i < 0) return null;
    const inner = field ?? second;
    return { part: [`step:${i}`, ...(inner === undefined ? [] : [String(inner)])] };
  };
const flowOnly =
  (place: Place): Place =>
  (at) =>
    !at.here.state || at.here.state.flows.some((f) => f.key === at.id) ? place(at) : null;

/** The parts of a stage that its panel shows, by where. */
const STAGE: Readonly<Record<string, readonly string[]>> = {
  name: ["name"],
  description: ["description"],
  technologies: ["technologies"],
  example: ["sample", "example"],
  format: ["sample", "format"],
};
const inStage: Place = ({ id, rest: [stage, field], here }) => {
  if (stage === undefined) return null;
  if (field === "format" && here.readOnly) return null;
  const part = Object.hasOwn(STAGE, String(field)) ? STAGE[String(field)]! : null;
  if (!part) return null;
  return { open: { to: "stage", line: id, id: String(stage) }, part: here.readOnly && field === "example" ? ["example"] : [...part] };
};

const tables: Place = ({ rest: [i, field, a, b] }) => ({
  part: ["dp.details", ...(i === undefined ? [] : [i, ...(field === "title" ? [field] : field === "columns" ? [field, a] : field === "rows" ? [field, a, b] : [])])]
    .filter((x) => x !== undefined)
    .map(String),
  section: "details",
});
const findings: Place = ({ rest: [finding] }) => ({ open: { to: "findings" }, part: finding === undefined ? [] : [String(finding), "reason"] });
/** The end of a line has a field for its file only when the element there has code paths. */
const codeEnd =
  (key: string, end: "sourceId" | "destinationId"): Place =>
  ({ id, here }) => {
    const line = here.state?.relationships.find((r) => r.id === id);
    if (line && !here.state!.elements.find((e) => e.id === line[end])?.codePaths.length) return null;
    return { part: ["ends", key], section: "code" };
  };
const technology: Place = (at) => {
  const kind = kindOf(at);
  return kind === undefined || kind === "container" || kind === "component" ? { part: ["technology"], section: "technology" } : null;
};
const samples = (key: string, readOnly: Place): Place => editable(to(["sample", key]), readOnly);

/** The one row for all tags. */
export const TAG_ROW = "dp.tag.*";
const TAG = "dp.tag.";
/** A tag has a field only for a value of a group of the project. */
function tag({ key, id, here }: At): Found | null {
  const group = key.slice(TAG.length);
  const value = here.state?.elements.find((e) => e.id === id)?.tags[group];
  return !here.state || here.state.tagGroups.some((g) => g.name === group && g.values.some((v) => v.name === value)) ? { part: [key], tagGroup: group } : null;
}
/** Every field that the report can name. An empty row: it is only in the file. */
export const PLACES: Readonly<Record<string, PlaceRow>> = {
  name: { element: to(["name"]) },
  title: { diagram: flowOnly(to(["title"])) },
  // The title and the description of any other diagram are dp's own, whatever the file has.
  description: { element: to(["description"]), line: to(["description"]), diagram: flowOnly(to(["description"])) },
  technology: { element: technology, line: to(["technology"], 0, "technology") },
  url: { element: to(["dp.links", "url"]) },
  tags: {},
  location: {},
  steps: { diagram: step("description") },
  relationships: {},
  "dp.acks": { element: findings, line: findings, diagram: findings },
  "dp.archType": {},
  "dp.attachments": {
    element: row("dp.attachments", [], "notes"),
    line: row("dp.attachments", [], "notes"),
    diagram: (at) => (at.here.state?.flows.some((f) => f.key === at.id) ? null : row("dp.attachments")(at)),
  },
  "dp.catalog": {},
  "dp.characteristics": { element: notPerson(row("dp.characteristics", ["note"], "characteristics")) },
  "dp.code.from": { line: codeEnd("dp.code.from", "sourceId") },
  "dp.code.key": { element: row("dp.code.key", [], "code") },
  "dp.code.paths": { element: row("dp.code.paths", [], "code"), line: row("dp.code.paths", [], "code") },
  "dp.code.to": { line: codeEnd("dp.code.to", "destinationId") },
  "dp.condition": { line: editable(to(["dp.condition"], 1), to(["dp.condition"])) },
  "dp.contract": { line: row("dp.contract", [], "contracts") },
  "dp.contract.seen": {},
  "dp.cost": { element: notPerson(row("dp.cost", ["item", "note"], "cost")) },
  "dp.data": { element: notPerson((at) => (at.rest[1] === undefined || at.rest[1] === "name" || at.rest[1] === "owner" ? row("dp.data", ["name", "owner"])(at) : null)) },
  "dp.data.access": { line: row("dp.data.access") },
  "dp.details": { element: tables },
  "dp.endpoints": { line: editable(to(["endpoints", "dp.endpoints"]), to(["dp.endpoints"])) },
  "dp.example": { line: samples("dp.example", to(["dp.example"])) },
  "dp.flow": {},
  "dp.format": { line: samples("dp.format", () => null) },
  "dp.kind": {},
  "dp.level": {},
  "dp.links": { element: row("dp.links") },
  "dp.notes": { element: to(["notes", "dp.notes"], 0, "notes"), line: to(["notes", "dp.notes"], 0, "notes") },
  "dp.otel.service": { element: editable(notPerson(to(["running", "dp.otel.service"]))) },
  "dp.owner": { element: to(["dp.owner"]) },
  "dp.run.url": { element: editable(notPerson(to(["running", "dp.run.url"]))) },
  "dp.sensitive": { element: row("dp.sensitive", ["item"], "sensitive"), line: row("dp.sensitive", ["item"], "sensitive") },
  "dp.stages": { line: inStage },
  "dp.stepData": { diagram: step() },
  "dp.stickies": { diagram: ({ id, rest: [sticky] }) => (sticky === undefined ? null : { open: { to: "sticky", diagram: id, id: String(sticky) }, part: [] }) },
  [TAG_ROW]: { element: tag },
  "dp.tradeoffs": { element: row("dp.tradeoffs", ["text"], "tradeoffs") },
  // The older name of dp.run.url, which the same field shows.
  "dp.ui.url": { element: editable(notPerson(to(["running", "dp.run.url"]))) },
  "dp.usage": { element: row("dp.usage", ["users", "volume"], "usage") },
  "dp.variant": { diagram: editable(to(["variant", "dp.variant"]), to(["variant"])) },
  "dp.variantOf": { diagram: editable(to(["variant", "dp.variantOf"]), to(["variant"])) },
};

// ---------------------------------------------------------------- the records and the settings

/** The parts of a decision by the names of its record: a text, or a list whose items are marked one by one. */
const DECISION_TEXTS = ["title", "context", "decision", "consequences", "compliance", "deciders", "proposedBy", "appliesTo", "tags", "impacts"];
const DECISION_LISTS = ["alternatives", "links", "triggers", "extra"];
/** The lists that stand in a part of their own, which is shown when the item itself is not marked: a row of its form that was changed. */
const IN_A_PART = ["alternatives", "links", "triggers"];
/** `raw` and `error`: of a file that dp cannot read as a decision. */
const DECISION_FILE_ONLY = ["extraMeta", "metaNotes", "raw", "error"];
/** What the page shows in the place of another field. */
const DECISION_AS: Readonly<Record<string, string>> = { impactsRaw: "impacts" };
const REFERENCE_TEXTS = ["title", "intro", "summary", "signs", "why", "instead", "example", "notes", "tags", "characteristics"];
const REFERENCE_LISTS = ["sources", "extra"];
const REFERENCE_FILE_ONLY = ["extraMeta", "metaNotes", "rules"];

function inRecord([field, i]: Rest, texts: readonly string[], lists: readonly string[], fileOnly: readonly string[]): string[] | null {
  if (field === undefined) return [];
  const name = String(field);
  if (fileOnly.includes(name)) return null;
  if (name === "attachments") return i === undefined ? [name] : [name, String(i)];
  if (lists.includes(name)) return [...(IN_A_PART.includes(name) ? [name] : []), ...(i === undefined ? [] : [`${name}:${i}`])];
  return texts.includes(name) ? [name] : [];
}

/** The text of a comment, or a file on it; the same of a reply. */
function inThread(path: Rest): string[] {
  const [reply, rest] = path[0] === "replies" ? [path[1], path.slice(2)] : [undefined, path];
  return [reply, ...(rest[0] === "attachments" ? [rest[1]] : [])].filter((x) => x !== undefined).map(String);
}

function inSettings([list, i, field, j, inner]: Rest, { state, readOnly }: PlacesHere): { open: ExportOpen; part: string[] } | null {
  // The buttons that open them are there only where they can be changed.
  if (readOnly || i === undefined) return null;
  const id = String(i);
  switch (list) {
    case "tagGroups":
      if (state && !state.tagGroups[Number(id)]) return null;
      if (field === "name" || field === "description") return { open: { to: "tag", id }, part: [field] };
      return field === "values" && inner === "name" ? { open: { to: "tag", id }, part: [`value:${j}`] } : null;
    case "characteristics":
      return field === "name" || field === "description" || field === "measure" ? { open: { to: "chars" }, part: [id, field] } : null;
    case "cost":
      if (i === "currency") return { open: { to: "cost" }, part: ["currency"] };
      return i === "bands" && j === "name" ? { open: { to: "cost" }, part: [`band:${field}`] } : null;
    case "lenses":
      return field === "name" && (!state || state.lenses.some((l) => l.id === id)) ? { open: { to: "lens", id }, part: ["name"] } : null;
    default:
      return null;
  }
}

/** The file that holds the text. `telling`: the thing's own name may be a secret, so a file that is named after it is not said, only its folder. */
export function fileOf({ kind, id }: ExportPlace, telling: boolean): string {
  const inFolder = (folder: string, name: string) => `architecture/${folder}/${telling ? "" : name}`;
  switch (kind) {
    case "decision":
      // A decision that is known by its number alone: the name of its file is not said.
      return inFolder("decisions", id.endsWith(".md") ? id : "");
    case "reference":
      return inFolder("reference", `${id}.md`);
    case "comment":
      return inFolder("comments", `${id}.json`);
    case "checklist":
      return inFolder("checklist", `${id}.json`);
    case "settings":
      return "architecture/designperspectives.json";
    default:
      return "architecture/workspace.json";
  }
}

function goOf({ kind, id, path }: ExportPlace, here: PlacesHere): Omit<ExportGo, "line"> | null {
  const [first, ...rest] = path;
  switch (kind) {
    case "project":
      if (first === "dp.acks") return { open: { to: "findings" }, part: rest[0] === undefined ? [] : [String(rest[0]), "reason"] };
      return first === "name" && !here.readOnly ? { open: { to: "project" }, part: [] } : null;
    case "element":
    case "relationship":
    case "diagram": {
      const holder = kind === "relationship" ? "line" : kind;
      const flow = kind === "diagram" && (here.state ? here.state.flows.some((f) => f.key === id) : id.startsWith("flow-"));
      const open: ExportOpen = holder === "diagram" ? { to: flow ? "flow" : "diagram", key: id } : { to: holder, id };
      // Its ID or its key: only the file has them.
      if (first === undefined) return null;
      const key = String(first);
      const name = key.startsWith(TAG) ? TAG_ROW : key;
      const found = Object.hasOwn(PLACES, name) ? PLACES[name]![holder]?.({ id, key, rest, here }) : null;
      return found ? { open, ...found } : null;
    }
    case "decision": {
      const n = here.state ? here.state.decisions.find((d) => d.file === id)?.id : /^(\d+)-/.exec(id)?.[1];
      const field = Object.hasOwn(DECISION_AS, String(first)) ? DECISION_AS[String(first)]! : first;
      const part = inRecord(field === undefined ? [] : [field, ...rest], DECISION_TEXTS, DECISION_LISTS, DECISION_FILE_ONLY);
      return n !== undefined && part ? { open: { to: "decision", id: n }, part } : null;
    }
    case "reference": {
      const part = inRecord(path, REFERENCE_TEXTS, REFERENCE_LISTS, REFERENCE_FILE_ONLY);
      return part && { open: { to: "reference", slug: id }, part };
    }
    case "comment":
      return { open: { to: "comment", id }, part: inThread(path) };
    case "checklist":
      return { open: { to: "task", id }, part: [] };
    case "settings":
      return inSettings(path, here);
  }
}

/** What the report has in place of an ID that may be a secret itself. */
export const isStandIn = (part: string | number): part is string => typeof part === "string" && /^hidden-[0-9a-f]{12}$/.test(part);

/** Where `place` leads to. `telling`: its own name may be a secret (`hidden-…` in the name of the field). */
export function wayTo(place: ExportPlace | null, here: PlacesHere, telling = false): ExportWay {
  if (!place) return null;
  // What stands for something that the page does not find: the way ends before it.
  const unknown = isStandIn(place.id) ? 0 : place.path.findIndex(isStandIn);
  const go = unknown === 0 ? null : goOf(unknown < 0 ? place : { ...place, path: place.path.slice(0, unknown) }, here);
  if (!go || (here.state && !here.can(go.open))) return { file: fileOf(place, telling) };
  // An endpoint has a line of its own in its field; a text has the line that it was flagged for.
  const endpoint = place.path[0] === "dp.endpoints" && typeof place.path[1] === "number" ? place.path[1] + 1 : undefined;
  const line = endpoint ?? place.line;
  return { go: { ...go, ...(line === undefined ? {} : { line }) } };
}
