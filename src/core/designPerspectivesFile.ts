/**
 * designPerspectives-only data that Structurizr has no place for (`architecture/designperspectives.json`).
 *
 * Holds:
 * - tag-group definitions and lenses
 * - `styles`:  colours/line styles per element or relationship ID (global, all diagrams)
 * - `layouts`: per-diagram data: box sizes, edge geometry (anchors, bend point, label position, routing),
 *              and, for diagrams Structurizr has no view for (connector detail, code), box positions
 * - `rules`:   which rules run (rulesData.ts), kept as read
 * - `pinned`:  the pinned diagrams (HUB-03): a list of diagram keys, written only when there is one
 *
 * Tag *values* and descriptive fields live on the elements themselves, as Structurizr element
 * properties named `dp.*` (see modelEdits.ts).
 */

import { parseJson } from "./jsonText.js";
import { deepEqual, isObj, ordered, type Obj } from "./util.js";
import { CHAR_OVERLAY, QUALITY } from "../shared/characteristics.js";
import { LEVELS, SECTIONS, type CharacteristicDef, type CostSettings, type EdgeLayout, type Lens, type Level, type Pt, type Section, type Style, type TagGroup } from "../shared/types.js";

export { LEVELS, SECTIONS };

/**
 * Defaults: names from the characteristic tables and style scorecards in Richards & Ford,
 * *Fundamentals of Software Architecture*; descriptions are short paraphrases, not quotations.
 * The rating scale (1 to 5 in steps of 0.25) follows the book's star ratings for architecture styles; rating individual
 * objects is a designPerspectives choice.
 */
export const DEFAULT_CHARACTERISTICS: CharacteristicDef[] = [
  { name: "Scalability", description: "Keeps working as the number of users or requests grows." },
  { name: "Elasticity", description: "Copes with sudden bursts of load." },
  { name: "Performance", description: "Response time and throughput." },
  { name: "Availability", description: "Share of time the system is up and usable." },
  { name: "Fault tolerance", description: "Keeps working when part of it fails." },
  { name: "Deployability", description: "How easy, frequent and low-risk deployments are." },
  { name: "Testability", description: "How completely and easily it can be tested." },
  { name: "Maintainability", description: "How easy it is to change and enhance." },
  { name: "Evolvability", description: "How well it accommodates new requirements over time." },
  { name: "Modularity", description: "How well it is divided into independent parts." },
  { name: "Security", description: "Protection of data and functions from misuse." },
  { name: "Simplicity", description: "How easy it is to understand." },
];

/**
 * The list a new project starts with (`initProject` writes it). DEFAULT_CHARACTERISTICS stays as it is: it says what a file with no
 * list means, so a project that exists does not gain a characteristic.
 */
export const NEW_PROJECT_CHARACTERISTICS: readonly CharacteristicDef[] = [
  ...DEFAULT_CHARACTERISTICS,
  { name: "Extensibility", description: "How easily new functions can be added without changing what is there.", category: QUALITY },
];

export function defaultCost(): CostSettings {
  return {
    currency: "USD",
    bands: [
      { name: "Free", max: 0, color: "#e5e7eb" },
      { name: "Low", max: 100, color: "#22c55e" },
      { name: "Medium", max: 1000, color: "#eab308" },
      { name: "High", max: 5000, color: "#f97316" },
      { name: "Very high", max: null, color: "#ef4444" },
    ],
  };
}

/** The section names dp knows, in their given order; others (a removed section such as "work") are left out.
 *  `lensSectionsToWrite` keeps the others in the file. */
export function knownSections(v: readonly unknown[]): Section[] {
  return v.filter((x): x is Section => typeof x === "string" && (SECTIONS as readonly string[]).includes(x));
}

export function makeLens(p: Partial<Lens> & { id: string; name: string }): Lens {
  return {
    visibleLevels: [...LEVELS],
    defaultOverlay: null,
    hiddenTagGroups: [],
    visibleSections: [...SECTIONS],
    showTechnology: true,
    showDescriptions: true,
    builtin: false,
    ...p,
  };
}

/** A named set of defaults for one audience. Not access control: everything stays reachable. */
export const ENGINEER: Lens = makeLens({
  id: "engineer",
  name: "Engineer",
  visibleLevels: ["container", "component", "code"],
  builtin: true,
});
/** Everything: all levels and sections, technology and descriptions shown. The default for a model with no containers yet. */
export const ARCHITECT: Lens = makeLens({ id: "architect", name: "Architect", builtin: true });
/** For the people who build, ship and run it: what runs, on what, and how the parts connect. */
export const DEVOPS: Lens = makeLens({
  id: "devops",
  name: "DevOps",
  visibleLevels: ["context", "container", "component"],
  defaultOverlay: "@tech",
  visibleSections: ["technology", "characteristics", "details", "notes", "usage", "sensitive", "code", "contracts"],
  builtin: true,
});
/** For the people who look for weak points: who reaches what, and what is sensitive. Its overlay depends on the project (`lensesOf`). */
export const SECURITY: Lens = makeLens({
  id: "security",
  name: "Security",
  visibleLevels: ["landscape", "context", "container", "component"],
  visibleSections: ["technology", "characteristics", "details", "notes", "tradeoffs", "usage", "sensitive", "contracts"],
  builtin: true,
});
/** For product owners and others who care about value, cost and why. */
export const BUSINESS: Lens = makeLens({
  id: "business",
  name: "Business",
  visibleLevels: ["landscape", "context"],
  defaultOverlay: "@cost",
  visibleSections: ["characteristics", "cost", "details", "notes", "tradeoffs"],
  showTechnology: false,
  builtin: true,
});
/**
 * The built-in lenses, in the order the picker lists them. What a project has is `lensesOf`, never this list with the project's own behind
 * it. The Overview lens of 0.6 is gone (Wave 26, MOD-13): each role names the lens its holders start in.
 * A role whose default lens does not exist starts in Architect (`state()` in src/server/routeContext.ts), and a BMO
 * request for "overview" gets Architect (src/assistant/runTask.ts), unless the project defines a lens with that ID
 * (allowed now; a sidecar that has one opens and is written back unchanged).
 */
export const BUILTIN_LENSES: Lens[] = [ENGINEER, ARCHITECT, DEVOPS, SECURITY, BUSINESS];

/** Built in since Wave 19: a project of before may have a lens of its own with that ID or name. The IDs of Engineer and Architect were never free. */
const NEWER_LENSES: ReadonlySet<string> = new Set([DEVOPS.id, SECURITY.id, BUSINESS.id]);

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether a project's own lens takes the place of a listed one: a newer built-in one with its ID, or with its name in any case. */
const takesPlaceOf = (own: Pick<Lens, "id" | "name">, listed: Lens): boolean => listed.builtin && NEWER_LENSES.has(listed.id) && (own.id === listed.id || sameName(own.name, listed.name));

/**
 * The lenses of a project, the one reading of them: the built-in ones, then its own. An own lens with the ID or the name of a newer built-in
 * one is listed instead of it, so a project that had a "DevOps" lens keeps it as it is, and nothing is written. When it goes, the built-in
 * one is back. The Security lens starts on the characteristic Security, as the project spells it, when the project has one.
 */
export function lensesOf(sidecar: Pick<Sidecar, "lenses" | "characteristics">): Lens[] {
  const security = sidecar.characteristics.find((c) => sameName(c.name, SECURITY.name));
  const builtin = BUILTIN_LENSES.map((l) => (l === SECURITY && security ? { ...l, defaultOverlay: CHAR_OVERLAY + security.name } : l));
  return [...builtin.filter((l) => !sidecar.lenses.some((own) => takesPlaceOf(own, l))), ...sidecar.lenses];
}

/** Whether a lens of the project cannot have this name, because a listed one has it. The name of a newer built-in lens is taken in any case: that lens would go. `own`: the ID of the lens that is renamed. */
export const lensNameTaken = (sidecar: Pick<Sidecar, "lenses" | "characteristics">, name: string, own?: string): boolean =>
  lensesOf(sidecar).some((l) => l.id !== own && (l.name === name || takesPlaceOf({ id: "", name }, l)));

/** The lens ID Overview had: asked for where it no longer exists, it means Architect. */
export const REMOVED_LENS_IDS: readonly string[] = ["overview"];

export interface Size {
  w: number;
  h: number;
}

export const LINE_SHAPES = ["straight", "curved", "smooth", "orthogonal", "rounded"] as const;
export type LineShape = NonNullable<EdgeLayout["routing"]>;
export const isLineShape = (v: unknown): v is LineShape => typeof v === "string" && (LINE_SHAPES as readonly string[]).includes(v);

export interface DiagramLayout {
  /**
   * The default line shape of this diagram; absent means rounded right angles. A string that is not one of LINE_SHAPES
   * (written by a newer version) is kept as it is so saving does not delete it; the diagram API treats it as absent.
   */
  lineShape?: LineShape | (string & {});
  /** False hides the technology on this diagram's lines; absent means shown. Any other stored value is kept as it is. */
  lineTechnology?: boolean;
  sizes: Record<string, Size>;
  edges: Record<string, EdgeLayout>;
  positions: Record<string, Pt>;
}

export interface Sidecar {
  version: number;
  tagGroups: TagGroup[];
  characteristics: CharacteristicDef[];
  cost: CostSettings;
  lenses: Lens[];
  styles: Record<string, Style>;
  layouts: Record<string, DiagramLayout>;
  /** Which rules run, as the file has it (MOD-20): read it with `readRules`, change it with `changeRules` (rules/settings.ts). Absent means the default. */
  rules?: unknown;
  /** The pinned diagrams, as the file has them (HUB-03): read them with `readPins`, change them with `setPins`. Absent means none. */
  pinned?: unknown;
  [extra: string]: unknown;
}

export function emptySidecar(): Sidecar {
  return {
    version: 1,
    tagGroups: [],
    characteristics: DEFAULT_CHARACTERISTICS.map((c) => ({ ...c })),
    cost: defaultCost(),
    lenses: [],
    styles: {},
    layouts: {},
  };
}

export function emptyLayout(): DiagramLayout {
  return { sizes: {}, edges: {}, positions: {} };
}

// ------------------------------------------------------------------ pinned diagrams

/** The stored list of pinned diagrams, taken apart. */
export interface Pins {
  /** The diagram keys, each once and sorted, so that a list says the same whoever pinned first. */
  keys: string[];
  /** What else somebody typed there: the entries that are no text, or the whole value when it is neither a list nor a text. Undefined: nothing. dp keeps it and never reads it. */
  other?: unknown;
}

/** The pinned diagrams of a sidecar. A file edited by hand can hold anything here: that never stops a project from opening. */
export function readPins({ pinned }: { pinned?: unknown }): Pins {
  if (pinned === undefined || pinned === null) return { keys: [] };
  if (typeof pinned !== "string" && !Array.isArray(pinned)) return { keys: [], other: pinned };
  // One text alone is a list of one, as it is once another pin stands beside it.
  const list: unknown[] = typeof pinned === "string" ? [pinned] : pinned;
  const other = list.filter((x) => typeof x !== "string");
  return { keys: [...new Set(list.filter((x) => typeof x === "string"))].sort(), ...(other.length ? { other } : {}) };
}

/** The value `readPins` reads as this, or undefined when it would say nothing. Beside a pin, a value that is no list becomes an entry of the list, so nothing is lost. */
export function pinsData({ keys, other }: { keys: Iterable<string>; other?: unknown }): unknown {
  const pins = [...new Set(keys)].sort();
  if (other === undefined) return pins.length ? pins : undefined;
  if (!pins.length) return other;
  const more: unknown[] = Array.isArray(other) ? other : [other];
  return [...pins, ...more];
}

/** Pin these diagrams and no other. What else is stored there stays. */
export function setPins(sc: { pinned?: unknown }, keys: Iterable<string>): void {
  const value = pinsData({ ...readPins(sc), keys });
  if (value === undefined) delete sc.pinned;
  else sc.pinned = value;
}

// ------------------------------------------------------------------ reading

const objOr = (v: unknown): Obj => (isObj(v) ? v : {});
const arrOr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function needStr(o: Obj, key: string, where: string): string {
  if (typeof o[key] !== "string") throw new Error(`${where}: "${key}" must be text.`);
  return o[key] as string;
}

export function toSidecar(data: unknown): Sidecar {
  if (!isObj(data)) throw new Error("The sidecar file must be a JSON object.");
  const sc = { ...emptySidecar(), ...data } as Sidecar;
  sc.tagGroups = arrOr(data.tagGroups).map((g) => {
    const o = objOr(g);
    needStr(o, "name", "Tag group");
    o.values = arrOr(o.values).map((v) => {
      const vo = objOr(v);
      needStr(vo, "name", `Tag group "${String(o.name)}"`);
      needStr(vo, "color", `Tag group "${String(o.name)}"`);
      return vo;
    });
    return o as unknown as TagGroup;
  });
  if ("characteristics" in data) {
    sc.characteristics = arrOr(data.characteristics).map((c) => {
      const o = objOr(c);
      needStr(o, "name", "Characteristic");
      return { ...o, name: o.name as string, description: typeof o.description === "string" ? o.description : "" };
    });
  }
  if ("cost" in data) {
    const c = objOr(data.cost);
    sc.cost = {
      ...c,
      currency: typeof c.currency === "string" ? c.currency : "USD",
      bands:
        "bands" in c
          ? arrOr(c.bands).map((b) => {
              const o = objOr(b);
              needStr(o, "name", "Cost band");
              needStr(o, "color", "Cost band");
              const max = o.max === undefined || o.max === null ? null : Number(o.max);
              if (max !== null && !Number.isFinite(max)) throw new Error(`Cost band "${String(o.name)}": "max" must be a number.`);
              return { ...o, name: o.name as string, color: o.color as string, max };
            })
          : defaultCost().bands,
    };
  }
  // An old sidecar's `work` key (settings of removed linked work) is kept like any unknown key: not checked, not shown.
  sc.lenses = arrOr(data.lenses).map((l) => {
    const o = objOr(l);
    needStr(o, "id", "Lens");
    needStr(o, "name", "Lens");
    // `rawSections` is computed below, never copied: a file key of that name would collide with the internal field, so it is ignored.
    const { rawSections: _ignored, ...fileLens } = o;
    const lens = makeLens({ ...(fileLens as Partial<Lens>), id: o.id as string, name: o.name as string });
    lens.builtin = false;
    if (Array.isArray(lens.visibleSections)) {
      // Names dp does not know (a removed section such as "work") stay in the file but are never shown: the list as read is kept.
      const raw = lens.visibleSections as unknown[];
      lens.visibleSections = knownSections(raw);
      if (raw.some((x) => typeof x === "string" && !lens.visibleSections.includes(x as Section))) lens.rawSections = raw.filter((x): x is string => typeof x === "string");
    }
    // An overlay of removed linked work (`@work:<type>`) falls back to none.
    if (typeof lens.defaultOverlay === "string" && lens.defaultOverlay.startsWith("@work:")) lens.defaultOverlay = null;
    return lens;
  });
  sc.styles = {};
  for (const [k, v] of Object.entries(objOr(data.styles))) sc.styles[k] = objOr(v) as Style;
  sc.layouts = {};
  for (const [k, v] of Object.entries(objOr(data.layouts))) {
    const { lineShape, ...o } = objOr(v);
    sc.layouts[k] = {
      ...o,
      ...(typeof lineShape === "string" && lineShape !== "" ? { lineShape } : {}),
      sizes: objOr(o.sizes) as Record<string, Size>,
      edges: objOr(o.edges) as Record<string, EdgeLayout>,
      positions: objOr(o.positions) as Record<string, Pt>,
    };
  }
  return sc;
}

export function parseSidecar(text: string): Sidecar {
  return toSidecar(parseJson(text));
}

// ------------------------------------------------------------------ writing

export const STYLE_KEYS = ["fill", "text", "stroke", "strokeStyle", "strokeWidth", "fontSize", "arrow", "arrowHead"] as const;
export const EDGE_LAYOUT_KEYS = ["sourceAnchor", "targetAnchor", "control", "points", "labelT", "labelOffset", "routing"] as const;
const LENS_KEYS = ["id", "name", "visibleLevels", "defaultOverlay", "hiddenTagGroups", "visibleSections", "showTechnology", "showDescriptions"];

export function styleData(s: Style): Obj {
  return ordered(s as Obj, STYLE_KEYS);
}

export function edgeLayoutData(e: EdgeLayout): Obj {
  const o: Obj = { ...e };
  for (const k of ["sourceAnchor", "targetAnchor", "control"]) if (isObj(o[k])) o[k] = ordered(o[k] as Obj, ["x", "y"]);
  if (Array.isArray(o.points)) o.points = o.points.map((p) => (isObj(p) ? ordered(p, ["x", "y"]) : p));
  return ordered(o, EDGE_LAYOUT_KEYS);
}

function costData(c: CostSettings): Obj {
  return ordered({ ...c, bands: c.bands.map((b) => ordered(b as unknown as Obj, ["name", "max", "color"])) } as Obj, ["currency", "bands"]);
}

/** The lens as the API shows it: only sections dp knows. */
export function lensData(lens: Lens): Obj {
  const { builtin: _b, rawSections: _r, ...rest } = lens;
  return ordered(rest as Obj, LENS_KEYS);
}

/** The section list written to the file: the names dp does not know stay. Unchanged known sections keep the list as read
 *  (same order); after an edit the unknown names follow the known ones. */
export function lensSectionsToWrite(lens: Lens): string[] {
  const raw = lens.rawSections;
  if (!raw) return lens.visibleSections;
  const known = knownSections(raw);
  if (known.length === lens.visibleSections.length && known.every((x, i) => x === lens.visibleSections[i])) return raw;
  return [...lens.visibleSections, ...raw.filter((x) => !(SECTIONS as readonly string[]).includes(x))];
}

/** The lens as written to the file. */
function lensFileData(lens: Lens): Obj {
  const d = lensData(lens);
  if (lens.rawSections) d.visibleSections = lensSectionsToWrite(lens);
  return d;
}

/** The sidecar as written to disk. Defaults (characteristics list, cost settings), empty
 *  styles/layouts and an empty list of pins are left out, so files of projects that do not use them stay unchanged. */
export function sidecarData(sc: Sidecar): Obj {
  const styles: Obj = {};
  for (const [k, v] of Object.entries(sc.styles)) {
    const d = styleData(v);
    if (Object.keys(d).length) styles[k] = d;
  }
  const layouts: Obj = {};
  for (const [key, lay] of Object.entries(sc.layouts)) {
    const o: Obj = { ...lay };
    o.sizes = Object.fromEntries(Object.entries(lay.sizes).map(([k, v]) => [k, ordered(v as unknown as Obj, ["w", "h"])]));
    o.edges = Object.fromEntries(Object.entries(lay.edges).map(([k, v]) => [k, edgeLayoutData(v)]));
    o.positions = Object.fromEntries(Object.entries(lay.positions).map(([k, v]) => [k, ordered(v as unknown as Obj, ["x", "y"])]));
    const d = ordered(o, ["lineShape", "lineTechnology", "sizes", "edges", "positions"], (_k, v) => isObj(v) && Object.keys(v).length === 0);
    if (Object.keys(d).length) layouts[key] = d;
  }
  const out: Obj = {
    ...sc,
    tagGroups: sc.tagGroups.map((g) => ordered({ ...g, values: g.values.map((v) => ordered(v as unknown as Obj, ["name", "color"])) } as Obj, ["name", "description", "values"])),
    characteristics: sc.characteristics.map((c) => ordered(c as unknown as Obj, ["name", "description", "category", "measure"])),
    cost: costData(sc.cost),
    lenses: sc.lenses.map(lensFileData),
    styles,
    layouts,
    pinned: pinsData(readPins(sc)),
  };
  const isDefaultChars =
    deepEqual(
      sc.characteristics.map((c) => ({ name: c.name, description: c.description })),
      DEFAULT_CHARACTERISTICS,
    ) && sc.characteristics.every((c) => Object.keys(c).length === 2);
  const isDefaultCost = deepEqual(out.cost, costData(defaultCost()));
  return ordered(out, ["version", "tagGroups", "characteristics", "cost", "lenses", "styles", "layouts", "rules", "pinned"], (k, v) => {
    if (k === "styles" || k === "layouts") return Object.keys(v as Obj).length === 0;
    if (k === "characteristics") return isDefaultChars;
    if (k === "cost") return isDefaultCost;
    return false;
  });
}

export type { Level, Section };
