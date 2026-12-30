/**
 * The texts of an export that may hold a secret, in words (PRO-18). The report names each by a field ("element:web.dp.notes"), which is for
 * the tick and for the command; a person reads "Notes of Web Application". Where each stands is in `exportPlaces.ts`. Pure.
 *
 * What a field is made of is in `src/export/exportReport.ts` (`namedTexts`, `sayable`, `findSecrets`, `secretFiles`):
 *   workspace.<property>   element:<id>.<property>   relationship:<id>.<property>   view:<key>.<property>
 *   view:<key>.step<n>.description   view:<key>.<relationship>.description   decision:<file>   reference:<file>   comment:<id>[.<reply>]
 *   checklist:<id>   sidecar.<path>   data:<path in the page>   attachment:<start of its hash>
 *   <kind>:hidden-<hash>[.<end>]   sidecar.<list>.hidden-<hash>.<end>   its own ID looks like a secret, so the ID is not said
 *   #<n> at the end        one more text of the same name
 *
 * A name that was flagged itself is never repeated: it is the text that may be a secret. Which one it is cannot be told while its ID is not said,
 * so then no name is said.
 */

import type { AppState, ExportFacts, ExportPlace, ExportSecret, ShownThread } from "../../../src/shared/types.js";
import { diagramNames } from "./diagramNames.js";
import { isStandIn, wayTo, type ExportWay, type PlacesHere } from "./exportPlaces.js";
import { objectNames } from "./objectName.js";

export interface ExportField {
  /** The name for the tick. */
  field: string;
  reason: string;
  /** Which text it is. */
  what: string;
  /** What it is a text of, when that has a name here: after `what` and "of". */
  of: string | null;
  /** Where the page leads to for it, or the file it stands in. */
  way: ExportWay;
  /** The same as the report has it: for a version that is not on screen yet. */
  place: ExportPlace | null;
  /** The thing's own ID may be a secret. */
  telling: boolean;
  /** The field's name says more than the words do. */
  vague: boolean;
}

/** The properties by the names that the panels have for them. */
const PROPERTY: Readonly<Record<string, string>> = {
  name: "Name",
  title: "Title",
  description: "Description",
  technology: "Technology",
  url: "Main link",
  tags: "Tags",
  location: "Location",
  "dp.acks": "Acknowledgements",
  "dp.archType": "Type",
  "dp.attachments": "Names of the attached files",
  "dp.catalog": "Shared catalog",
  "dp.characteristics": "Characteristics",
  "dp.code.from": "File it leaves from",
  "dp.code.key": "Key code",
  "dp.code.paths": "Code paths",
  "dp.code.to": "File it arrives at",
  "dp.condition": "Condition",
  "dp.contract": "Contract",
  "dp.contract.seen": "What was checked of a contract",
  "dp.cost": "Costs",
  "dp.data": "Data",
  "dp.data.access": "Data access",
  "dp.details": "Details",
  "dp.endpoints": "API endpoints",
  "dp.example": "Example data",
  "dp.format": "Data format",
  "dp.kind": "Kind",
  "dp.links": "Links",
  "dp.notes": "Notes",
  "dp.otel.service": "Service name in trace files",
  "dp.owner": "Owner",
  "dp.run.url": "Address",
  "dp.sensitive": "Sensitive information",
  "dp.stages": "Stages",
  "dp.stepData": "Example data of the steps",
  "dp.stickies": "Sticky notes",
  "dp.tradeoffs": "Tradeoffs",
  "dp.ui.url": "Address",
  "dp.usage": "Usage",
  "dp.variant": "Variant",
  "dp.variantOf": "Name of the variants",
};
const TAG = "dp.tag.";

/** The parts of designperspectives.json. */
const SETTINGS: Readonly<Record<string, string>> = {
  tagGroups: "The tag groups",
  characteristics: "The list of characteristics",
  cost: "The cost settings",
  lenses: "The lenses",
  styles: "The look of boxes and lines",
  layouts: "The layout of the diagrams",
  rules: "The settings of the rules",
  pinned: "The pinned diagrams",
};

/** What a thing is called while its own ID may be a secret. */
const HIDDEN: Readonly<Record<string, string>> = {
  element: "an element",
  relationship: "a relationship",
  view: "a diagram or a flow",
  decision: "a decision",
  reference: "a reference note",
  comment: "a comment",
  checklist: "an item of the checklist",
};

/** The words for `name`, which comes from a file: every object has something under "constructor". */
const own = (words: Readonly<Record<string, string>>, name: string): string | null => (Object.hasOwn(words, name) ? words[name]! : null);

const ORDINAL = ["", "", "2nd", "3rd"];
const ordinal = (n: number): string => ORDINAL[n] || `${n}th`;

type State = Pick<AppState, "elements" | "relationships" | "model"> & NonNullable<PlacesHere["state"]>;

/** The ID of a thing looks like a secret: the report says so in the name of the field. */
const TELLING = /^[a-z]+:hidden-[0-9a-f]{12}(?:\.|#|$)/;

/** The flagged texts of a report, with the IDs that the server did not say. */
export interface ExportKnown {
  refused: readonly ExportSecret[];
  /** The IDs that may be secrets themselves: no address may hold one, because the browser's history keeps it. */
  telling: readonly string[];
  /** There are more of them, which the version on screen does not have: any address could hold one. */
  more: boolean;
}

/**
 * The report has a part of a hash in place of an ID that may be a secret itself. The page has these IDs already: here each is found again, in the version on
 * screen. What is not found stays as it is, and has no way (`wayTo`).
 */
export async function knownPlaces(
  { refused, hiddenIds }: Pick<ExportFacts, "refused" | "hiddenIds">,
  state: Pick<AppState, "elements" | "relationships" | "diagrams" | "flows" | "decisions">,
  threads: readonly ShownThread[],
): Promise<ExportKnown> {
  const asked = new Set([...hiddenIds, ...refused.flatMap(({ place }) => (place ? [place.id, ...place.path] : [])).filter(isStandIn)]);
  if (!asked.size) return { refused, telling: [], more: false };
  const ids = [
    ...[...state.elements, ...state.relationships, ...threads].map((x) => x.id),
    ...[...state.diagrams, ...state.flows].map((d) => d.key),
    ...state.decisions.map((d) => d.file),
    ...threads.flatMap((t) => t.replies.map((r) => r.id)),
  ];
  const found = new Map<string, string>();
  // A browser hashes only on a page of this computer or behind https. Without it none is found.
  const hash = (globalThis.crypto as Crypto | undefined)?.subtle;
  if (hash)
    await Promise.all(
      ids.map(async (id) => {
        const bytes = new Uint8Array(await hash.digest("SHA-256", new TextEncoder().encode(id)));
        const is = `hidden-${[...bytes.subarray(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
        if (asked.has(is)) found.set(is, id);
      }),
    );
  const real = <T extends string | number>(part: T): T | string => (typeof part === "string" ? (found.get(part) ?? part) : part);
  return {
    refused: refused.map((r) => (r.place ? { ...r, place: { ...r.place, id: real(r.place.id), path: r.place.path.map(real) } } : r)),
    telling: hiddenIds.flatMap((x) => found.get(x) ?? []),
    more: hiddenIds.some((x) => !found.has(x)),
  };
}

/** The names that were flagged themselves: the title of the page, which the browser's history keeps too, may not have one. */
export function flaggedNames({ refused }: ExportKnown, state: Pick<AppState, "elements" | "diagrams" | "flows" | "workspace">): string[] {
  const flagged = (kind: ExportPlace["kind"], id: string, field: string) => refused.some(({ place: p }) => p?.kind === kind && p.id === id && p.path[0] === field);
  return [
    ...state.elements.filter((e) => flagged("element", e.id, "name")).map((e) => e.name),
    ...[...state.diagrams, ...state.flows].filter((d) => flagged("diagram", d.key, "title")).map((d) => d.title),
    ...(flagged("project", "", "name") ? [state.workspace.name] : []),
  ].filter(Boolean);
}

/** `<id>.<rest>` for the longest of `ids` that `text` starts with: an ID that somebody wrote by hand can hold a dot. */
function atId(text: string, ids: readonly string[]): { id: string; rest: string } | null {
  const id = ids.reduce<string | null>((best, x) => (text.startsWith(`${x}.`) && x.length > (best?.length ?? 0) ? x : best), null);
  if (id !== null) return { id, rest: text.slice(id.length + 1) };
  // Not in the version on screen: the ID ends before the property.
  const m = /^(.+?)\.((?:dp\..+)|(?:step\d+\.description)|[^.]+)$/.exec(text);
  return m && { id: m[1]!, rest: m[2]! };
}

function propertyWords(name: string): string | null {
  if (name.startsWith(TAG)) return `The tag “${name.slice(TAG.length)}”`;
  return own(PROPERTY, name);
}

/** The property that a last part is left of: "notes" of "dp.notes". "url" can be the main link or the address that something runs at. */
const endWords = (end: string): string | null => (end === "url" ? "An address" : (propertyWords(end) ?? propertyWords(`dp.${end}`)));

/**
 * Each text of `refused` in words, with the way to it. `state`: the version on screen; `version`: the one that the export is of. `readOnly` and `can`
 * are about the exported one (`PlacesHere`).
 */
export function exportFields(refused: readonly ExportSecret[], state: State, o: { version: string; threads?: readonly ShownThread[] } & Omit<PlacesHere, "state">): ExportField[] {
  const { threads = [] } = o;
  const here: PlacesHere = { state: o.version === state.model.ref ? state : null, readOnly: o.readOnly, can: o.can };
  const flagged = new Set(refused.map((r) => r.field.replace(/#\d+$/, "")));
  const objects = objectNames(state);
  const diagram = diagramNames(state);
  const lines = new Map(state.relationships.map((r) => [r.id, r]));
  const elements = new Map(state.elements.map((e) => [e.id, e.name]));
  /** The names that may be a secret themselves. */
  const unsaid = [
    ...state.elements.filter((e) => flagged.has(`element:${e.id}.name`)).map((e) => e.name),
    ...state.relationships.filter((r) => flagged.has(`relationship:${r.id}.description`)).map((r) => r.description),
    ...[...state.diagrams, ...state.flows].filter((d) => flagged.has(`view:${d.key}.title`)).map((d) => d.title),
  ].filter(Boolean);
  const nameless = refused.some((r) => /^(?:element|relationship|view):hidden-/.test(r.field));
  const sayable = (name: string | null): string | null => (name === null || nameless || unsaid.some((u) => name.includes(u)) ? null : name);
  /** A line: with its label, or by its ends alone, or by nothing. */
  const lineName = (id: string): string | null => {
    const line = lines.get(id);
    if (!line) return null;
    return sayable(objects(id)) ?? sayable(`${elements.get(line.sourceId) ?? line.sourceId} → ${elements.get(line.destinationId) ?? line.destinationId}`);
  };
  /** An object of the model by its name, or by its ID with what it is. An ID that may be a secret never gets here. */
  const called = (id: string): string => (lines.has(id) ? (lineName(id) ?? `the relationship ${id}`) : (sayable(elements.get(id) ?? null) ?? `the element ${id}`));

  type Said = Pick<ExportField, "what" | "of" | "vague">;
  const said = (what: string, o: Partial<Said> = {}): Said => ({ what, of: null, vague: false, ...o });
  const vague = (what: string): Said => said(what, { vague: true });

  const words = (field: string): Said => {
    const hidden = /^([a-z]+):hidden-[0-9a-f]{12}(?:\.(.*))?$/.exec(field);
    if (hidden) {
      const [, kind = "", end] = hidden;
      const thing = own(HIDDEN, kind) ?? "something";
      const property = end === undefined ? null : endWords(end);
      return said(`${property ?? "A text"} of ${thing} whose own name may be a secret`, { vague: property === null });
    }
    if (field.startsWith("workspace.")) {
      const property = field.slice("workspace.".length);
      if (property === "name" || property === "description") return said(`The ${property} of the project`);
      return said(`${propertyWords(property) ?? "A property"} of the project`, { vague: propertyWords(property) === null });
    }
    if (field.startsWith("sidecar.")) {
      const part = /^sidecar\.([A-Za-z]+)/.exec(field)?.[1] ?? "";
      return vague(own(SETTINGS, part) ?? "The settings of the project");
    }
    const colon = field.indexOf(":");
    const [kind, rest] = [field.slice(0, colon), field.slice(colon + 1)];
    switch (kind) {
      case "element":
      case "relationship": {
        const line = kind === "relationship";
        const at = atId(rest, line ? [...lines.keys()] : [...elements.keys()]);
        if (!at) return vague(line ? "A text of a relationship" : "A text of an element");
        const property = line && at.rest === "description" ? "Description" : propertyWords(at.rest);
        const there = line ? lines.has(at.id) : elements.has(at.id);
        const of = there ? called(at.id) : `the ${line ? "relationship" : "element"} ${at.id}`;
        return said(property ?? "A property", { of, vague: property === null });
      }
      case "view": {
        const at = atId(
          rest,
          [...state.diagrams, ...state.flows].map((d) => d.key),
        );
        if (!at) return vague("A text of a diagram");
        const known = diagram(at.id);
        const flow = state.flows.some((f) => f.key === at.id) || (!known && at.id.startsWith("flow-"));
        const title = sayable(known?.title ?? null);
        const of = title === null ? `the ${flow ? "flow" : "diagram"} ${at.id}` : `the ${flow ? "flow" : "diagram"} “${title}”`;
        const step = /^step(\d+)\.description$/.exec(at.rest);
        if (step) return said(`Step ${step[1]}`, { of });
        const line = /^(.+)\.description$/.exec(at.rest);
        if (line) return said("The words on a line", { of });
        const property = propertyWords(at.rest);
        return said(property ?? "A property", { of, vague: property === null });
      }
      case "decision": {
        const known = state.decisions.find((d) => d.file === rest);
        const id = known?.id ?? /^(\d+)-/.exec(rest)?.[1];
        // Its title is a part of the text that may be a secret.
        return id ? said("The text", { of: `decision ${id}` }) : vague("The text of a decision");
      }
      case "reference":
        return said("The text", { of: `the reference note ${rest.replace(/\.md$/, "")}` });
      case "comment": {
        const [id = "", reply] = rest.split(".");
        const thread = threads.find((t) => t.id === id);
        const target = thread && !thread.missing && thread.target.type !== "hidden" ? thread.target : null;
        const about = !target ? null : target.type === "diagram" ? sayable(diagram(target.id)?.title ?? null) : sayable(objects(target.id));
        const what = reply === undefined ? "A comment" : "A reply to a comment";
        return said(about === null ? what : `${what} on ${about}`, { vague: about === null });
      }
      case "checklist":
        return vague("An item of the checklist");
      case "attachment":
        return said("An attached file");
      default:
        return vague("A text in the page");
    }
  };

  return refused.map(({ field, reason, place }): ExportField => {
    const telling = TELLING.test(field);
    const there = { field, reason, place, telling, way: wayTo(place, here, telling) };
    // The reason of an attached file starts with its name.
    const file = field.startsWith("attachment:") ? /^the attached file (.+) ((?:looks like|could not be) .+)$/s.exec(reason) : null;
    if (file) return { ...there, reason: file[2]!, ...said(`The attached file ${file[1]}`) };
    const again = /#(\d+)$/.exec(field);
    const w = words(again ? field.slice(0, again.index) : field);
    return { ...there, ...w, what: again ? `${w.what} (the ${ordinal(Number(again[1]))} text there)` : w.what };
  });
}
