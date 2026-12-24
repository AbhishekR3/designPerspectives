/**
 * Every rule dp checks (MOD-20, Wave 8): what it is called, what it means, how serious and how sure it is, its limits, the
 * reference note about it, and the preset that switches it on. One table, read by the checks (src/core/rules/, src/core/findings.ts,
 * src/core/findingChecks.ts), `dp check`, the Rules page and the Findings page.
 *
 * Which rules run is in the sidecar (`rules`, src/core/rules/settings.ts): the presets that are on, and what a team changed of
 * single rules. `ruleState` is the one reading of it. A rule never stops a save: it makes findings (MOD-19).
 *
 * The rule IDs, the preset IDs and the names of the limits are in people's files, and so are the key facts of a rule's findings
 * (through the IDs in `dp.acks`): never change one. A key fact is never the text of a finding, a count, a list or the ID of
 * another object of the model.
 *
 * Pure: no Node and no DOM imports.
 */

import { KEY_CODE_RULES, type FindingClass, type FindingSeverity } from "./types.js";

export type RuleCategory = "c4" | "structure" | "data" | "security" | "runtime" | "code" | "records" | "checklist";

export const RULE_CATEGORY_LABEL: Readonly<Record<RuleCategory, string>> = {
  c4: "C4 basics",
  structure: "Structure",
  data: "Data",
  security: "Security",
  runtime: "At run time",
  code: "Code",
  records: "Decisions and files",
  checklist: "From the checklist",
};

/** A limit or a choice of a rule. A stored value that does not fit counts as not set. */
export type RuleParam =
  | { id: string; kind: "number"; label: string; hint: string; default: number; min: number; max: number }
  /** The name of a tag group; "" when none is chosen. Follows a rename of the group. */
  | { id: string; kind: "tagGroup"; label: string; hint: string; default: string }
  /** Words, each one line; case is ignored when they are compared. */
  | { id: string; kind: "list"; label: string; hint: string; default: readonly string[] };
export type RuleParamValue = number | string | string[];

export interface RuleDef {
  /** A few words, for a heading. */
  title: string;
  category: RuleCategory;
  severity: FindingSeverity;
  class: FindingClass;
  /** What a finding of this rule means, in one sentence. */
  means: string;
  /** Why it matters and what to do about it. */
  explain: string;
  params?: readonly RuleParam[];
  /** The slug of the reference note about it (REC-06, src/core/referenceStarters.ts). */
  reference?: string;
  /** An empty field, not something wrong: left out of the number on the Findings button, the bell and the home page (MOD-16). */
  gap?: true;
  /** Always on, and its severity cannot be changed: why. */
  fixed?: string;
  /** On and off with this rule: it has no switch of its own. */
  follows?: string;
  /** A check of the checklist only, never a finding: why. */
  checklistOnly?: string;
}

const MODEL_ERROR = "The model is broken until this is fixed, so it is always checked.";

/** Every rule, with the target and the key facts of its findings in the comment. "(none)": one finding per target. */
export const RULES = {
  // ---- empty fields per C4 level (MOD-16). The first three are also checks of the checklist.
  // Target: the element. Key facts: (none).
  descriptions: {
    title: "Everything has a description",
    category: "c4",
    severity: "warning",
    class: "computed",
    means: "A person, system, container or component has no description.",
    explain: 'A name alone leaves a reader guessing what a box does. One sentence is enough; "TBD" counts as filled in.',
    gap: true,
  },
  technology: {
    title: "Containers and components name their technology",
    category: "c4",
    severity: "warning",
    class: "computed",
    means: "A container or component has no technology.",
    explain: 'What it is built with decides who can work on it and how it runs. "TBD" counts as filled in.',
    gap: true,
  },
  // Target: the relationship. Key facts: (none).
  labels: {
    title: "Every line says what flows",
    category: "c4",
    severity: "warning",
    class: "computed",
    means: 'A line has no label, or only the "Uses" that dp fills in.',
    explain: 'Say what one does with the other: "Sends payment requests to", "Reads statements from".',
    gap: true,
  },
  "c4/line-technology": {
    title: "Lines between containers name their technology",
    category: "c4",
    severity: "warning",
    class: "computed",
    means: "A line between two containers, or between parts of two containers, has no technology.",
    explain: "The protocol (HTTPS, SQL, Kafka) says how two parts talk and what happens when one is down. A line inside one container needs none, nor does a line of a person or a whole system.",
    gap: true,
  },
  // Target: the flow. Key facts: (none).
  "c4/mixed-levels": {
    title: "A flow stays on one level",
    category: "c4",
    severity: "warning",
    class: "computed",
    means: "A flow shows a box and something inside that box side by side.",
    explain: "A reader cannot tell whether the step means the whole box or the part of it. Take the steps from the level the flow is about.",
  },

  // ---- code paths of an element or a relationship. Key fact: the path as stored.
  "code/path-hidden": {
    title: "Code paths dp can read",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "A code path is hidden (a name starting with a dot) and dp does not read it, so it maps nothing.",
    explain: "Take the path out, or map a path that is not hidden.",
  },
  "code/path-own-folder": {
    title: "Code paths outside the project's own folders",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "A code path lies in the project's own folders, where dp never reads code, so it maps nothing.",
    explain: "Take the path out, or map the folder the code is in.",
  },
  "code/path-missing": {
    title: "Code paths that exist",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "A code path does not exist in the code folder.",
    explain: "The code was moved or deleted, or the path has a typing slip. Correct it, or take it out.",
  },
  // Target: the container. Key facts: (none).
  "code/unmapped": {
    title: "Every source file belongs to a component",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "Source files under a container's code paths belong to no component.",
    explain: "The components do not tell the whole story of the container. Map the files to a component, or add one. Needs a scan of the code.",
  },

  // ---- key code of an element. Key facts: the entry's path, and its name ("" when it has none).
  [KEY_CODE_RULES.fileMissing]: {
    title: "Key code files that exist",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "A key code file is not in the code any more.",
    explain: "Pin the file that took its place, or take this one out.",
  },
  [KEY_CODE_RULES.nameMissing]: {
    title: "Key code names that exist",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "A key code name is not in its file any more; the file is still there.",
    explain: "Pin where the name went, or take it out.",
  },
  [KEY_CODE_RULES.outsidePaths]: {
    title: "Key code inside the code paths",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "A key code file is not under the element's code paths any more.",
    explain: "Add its folder to the code paths, or take the pin out.",
  },

  // ---- decisions. Target: the project. First key fact: the decision's file name without its number (applying a draft can renumber it),
  // or with it where two decisions have the same name.
  // Second: the ID in "About", as written. Nothing in the model has that ID, so nothing can rename it.
  "decision/about-gone": {
    title: "Decisions about things that exist",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A decision is about an object that is no longer in the model.",
    explain: "Name what took its place, or take it out of the decision.",
  },
  // Second, for both: the path of the link as written.
  "decision/link-missing": {
    title: "Decision links that open",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A decision links to a code file that does not exist in the code folder.",
    explain: "Correct the link, or take it out.",
  },
  "decision/link-own-folder": {
    title: "Decision links outside the project's own folders",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A decision links to a file in the project's own folders, which dp does not open as code.",
    explain: "Link to the code, or attach the file.",
  },
  // Second: the ID of the checklist item, as written.
  "decision/assumption-gone": {
    title: "Decisions rest on assumptions that are written down",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A decision cites an assumption that is not in the checklist.",
    explain: "Cite the item that took its place, or take it out of the decision.",
  },

  // ---- data access. Target: the element that holds the data. Key fact: the name of the data.
  "data/sensitive-delete": {
    title: "People who can delete sensitive data",
    category: "data",
    severity: "warning",
    class: "computed",
    means: "People can delete sensitive data, on their own line or through what they can reach.",
    explain: "If they should, acknowledge it and say why. If not, change the letters on the lines.",
  },
  "data/nobody-creates": {
    title: "Data that something creates",
    category: "data",
    severity: "warning",
    class: "computed",
    means: "Lines read, update or delete data that no line creates.",
    explain: "Add the letter C to the line that creates it, or a line for what fills it.",
  },
  // Target: the relationship. Key fact: the name of the data.
  "data/not-listed": {
    title: "Lines name data that is listed",
    category: "data",
    severity: "warning",
    class: "computed",
    means: "A line names data that neither of its ends lists.",
    explain: "Add it to the data of the element that holds it, or take it off the line.",
  },
  // Target: the project. Key facts: (none).
  "data/check-skipped": {
    title: "The check for deletes could run",
    category: "data",
    severity: "warning",
    class: "computed",
    means: "The model is too large for the check of who can delete sensitive data, so nothing was checked.",
    explain: "A check that did not run must not look like a clean one. The Data access page still shows every letter.",
    follows: "data/sensitive-delete",
  },

  // ---- samples. Target: the relationship or the flow. Key facts: "sample" for a relationship's own; "stage" and the stage's ID;
  // "step" and the sha1 of the sample for a flow step (a step's number changes when another step goes).
  "sample/too-long": {
    title: "Samples of a sensible length",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A stored sample is longer than dp takes.",
    explain: "An older dp or a hand edit stored it. Nothing was cut: shorten it.",
  },

  // ---- attachments. Target: the project. Key fact: the file's hash.
  "attachment/unused": {
    title: "Stored files that are used",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A stored file is not used by anything.",
    explain: "It makes the repository heavier for nothing. Someone with the permission edit can remove it.",
  },
  "attachment/missing": {
    title: "Attached files that are stored",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "Something refers to an attached file that is not in the store.",
    explain: "It was not pulled yet, or was removed by hand. Attach it again, or take it off.",
  },
  // Key facts: (none).
  "attachment/store-near-cap": {
    title: "Room for attached files",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "The stored files take most of what a project may hold.",
    explain: "They are kept in the git repository, which makes it heavy to clone and pull. Remove what is no longer needed.",
  },

  // ---- broken connections. The errors are also problems of `dp check` (validate.ts) and cannot be acknowledged.
  // Target: the relationship. Key fact: "source" or "destination".
  "connection/missing-end": {
    title: "Lines with two ends",
    category: "structure",
    severity: "error",
    class: "computed",
    means: "A relationship starts or ends at an element that is not in the model.",
    explain: "Delete the relationship, or give it an end that exists.",
    fixed: MODEL_ERROR,
  },
  // Target: the diagram or flow. Key fact: the relationship's ID as written. Nothing in the model has that ID.
  "connection/missing-step": {
    title: "Flow steps over lines that exist",
    category: "structure",
    severity: "error",
    class: "computed",
    means: "A flow or a diagram names a relationship that is not in the model.",
    explain: "Take the step out, or draw the line it needs.",
    fixed: MODEL_ERROR,
  },
  // Target: the relationship. Key fact: the stage's ID (its name when a hand-edited stage has no ID).
  "connection/stage-element": {
    title: "Stages that lead somewhere",
    category: "structure",
    severity: "info",
    class: "computed",
    means: "A stage of a relationship names an element that is not in the model, so the stage leads nowhere.",
    explain: "Choose the element that does this step, or none.",
  },

  // ---- structure. Target: the container or software system. Key facts: (none), so an acknowledgement stays while who depends on it changes.
  "structure/bottleneck": {
    title: "Bottleneck candidates",
    category: "structure",
    severity: "info",
    class: "heuristic",
    means: "Many containers or software systems have a line to one container or software system: a suggested risk, not a proven bug.",
    explain: "When it is slow or down, all of them may be. Look at how many copies run, and whether a queue or a cache stands in between.",
    params: [{ id: "dependents", kind: "number", label: "Lines from", hint: "How many other containers and software systems have a line to it.", default: 4, min: 2, max: 1000 }],
  },

  // ---- the other checks of the checklist (REC-05): off as findings until a team switches one on. Target: the element for
  // "containers" and "code-paths", else the project. Key facts: (none).
  people: {
    title: "The model has people",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "There is no person in the model yet.",
    explain: "Who uses the system is the start of its context.",
  },
  containers: {
    title: "Your systems have containers",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "A system of your own has no containers, or there is no system of your own yet.",
    explain: "Open the system and add what it is made of: the parts that run on their own.",
  },
  "code-paths": {
    title: "Containers and components are mapped to code",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "A container or component of your own has no code path.",
    explain: "With a code path, a box opens its code, and dp can say when that code is gone.",
  },
  decisions: {
    title: "There is a decision record",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The model has no decision record yet.",
    explain: "Write down why, not only what: the choice, the options and the reason.",
  },
  flows: {
    title: "There is a flow",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The model has no flow yet.",
    explain: "One flow, step by step, shows how the boxes work together.",
  },
  "model-errors": {
    title: "The model has no problem",
    category: "checklist",
    severity: "error",
    class: "computed",
    means: "The model breaks one of dp's rules for a model.",
    explain: "The first problem is named on the checklist, all of them on the Findings page and in dp check.",
    checklistOnly: "dp check always reports the problems of the model.",
  },
  intake: {
    title: "The form about the system is answered",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The form “About this system” of the code import has questions without an answer.",
    explain: "The code cannot say who uses the system or what it must hold up to. Answer them on the Import code page.",
  },
  scan: {
    title: "The code was scanned",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The code has not been scanned yet.",
    explain: "Scan it on the Import code page, or with dp scan.",
  },
  "level-c1": {
    title: "The system context is final",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The system context (C1) of the code import is not marked final.",
    explain: "Mark it final on the Import code page once the people and systems are right.",
  },
  "level-c2": {
    title: "The containers are final",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The containers (C2) of the code import are not marked final.",
    explain: "Mark them final on the Import code page once they are right.",
  },
  "level-c3": {
    title: "The components are final",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The components (C3) of the code import are not marked final.",
    explain: "Mark them final on the Import code page once they are right.",
  },
  review: {
    title: "Imported items are reviewed",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "Items that nothing confirms wait in an import draft.",
    explain: "Look at each in Review import: keep it, correct it or reject it.",
  },
  unmapped: {
    title: "No source file is left out",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "Source files under a container's code paths belong to no component.",
    explain: "Map the files to a component, or add one.",
    checklistOnly: "As a finding this is the rule “Every source file belongs to a component”.",
  },
} as const satisfies Record<string, RuleDef>;

export type RuleId = keyof typeof RULES;
export const RULE_IDS = Object.keys(RULES) as RuleId[];
export const isRuleId = (id: string): id is RuleId => Object.hasOwn(RULES, id);
export const ruleDef = (id: RuleId): RuleDef => RULES[id];

/** An empty field (MOD-16): a warning that the number on the Findings button, the bell and the home page leaves out. */
export const isGap = (rule: string): boolean => isRuleId(rule) && ruleDef(rule).gap === true;

/**
 * Whether an open finding is in the one number of the Findings button, the bell and the home page: a warning, unless it is about an
 * empty field (MOD-16), and a problem a team made of a rule. An error of the model itself is not: it is one of the problems of
 * the model, and those are shown as that.
 */
export const inTheNumber = (f: { rule: string; severity: FindingSeverity }): boolean =>
  f.severity === "warning" ? !isGap(f.rule) : f.severity === "error" && isRuleId(f.rule) && !ruleDef(f.rule).fixed;

// ------------------------------------------------------------------ the presets

export interface Preset {
  title: string;
  /** What switching it on is good for, in one sentence. */
  description: string;
  /** On in a project that never changed its rules. */
  onByDefault?: true;
  rules: readonly RuleId[];
}

/** In the order the Rules page shows them. A rule in no preset (and not from the checklist) is one of dp's own: on until switched off. */
export const PRESETS = {
  "c4-basics": {
    title: "C4 basics",
    description: "Every box says what it is, every line says what flows, and a flow stays on one level.",
    onByDefault: true,
    rules: ["descriptions", "technology", "labels", "c4/line-technology", "c4/mixed-levels"],
  },
} as const satisfies Record<string, Preset>;

export type PresetId = keyof typeof PRESETS;
export const PRESET_IDS = Object.keys(PRESETS) as PresetId[];
export const isPresetId = (id: string): id is PresetId => Object.hasOwn(PRESETS, id);
export const presetDef = (id: PresetId): Preset => PRESETS[id];
export const presetsOf = (rule: RuleId): PresetId[] => PRESET_IDS.filter((p) => presetDef(p).rules.includes(rule));

// ------------------------------------------------------------------ the settings

/** What a team changed of one rule. `off: false` switches it on although no preset that has it is on. */
export interface RuleOverride {
  off?: boolean;
  severity?: FindingSeverity;
  params?: Record<string, RuleParamValue>;
}

/** The rules as a project has them, read from its sidecar (`readRules` in src/core/rules/settings.ts). */
export interface RulesSettings {
  /** The presets that are on, dp's own order first; a name this version of dp does not know is kept. */
  presets: string[];
  /** By rule ID; a rule this version of dp does not know is kept. */
  overrides: Record<string, RuleOverride>;
}

/** What to change of one rule; what is left out stays, and null takes a part back to the default. */
export type RuleChange = { off?: boolean | null; severity?: FindingSeverity | null; params?: Record<string, RuleParamValue | null> };

/** The body of `PATCH /api/rules-settings`: presets on or off, and rules; null for a rule takes back everything that was changed of it. */
export type RulesChange = { presets?: Record<string, boolean>; overrides?: Record<string, RuleChange | null> };

export const DEFAULT_PRESETS: readonly PresetId[] = PRESET_IDS.filter((p) => presetDef(p).onByDefault);
export const DEFAULT_RULES: RulesSettings = { presets: [...DEFAULT_PRESETS], overrides: {} };

/** Why a rule is on or off: dp's own (`always`), a preset that is on, switched on or off by itself, or nothing switches it on. */
export type RuleWhy = "always" | "preset" | "alone" | "switched-off" | "not-on";

export interface RuleState {
  on: boolean;
  why: RuleWhy;
  severity: FindingSeverity;
  /** Every limit of the rule: the team's value where it fits, else the default. */
  params: Record<string, RuleParamValue>;
  /** The presets that are on and have it. */
  presets: PresetId[];
}

/** A limit's value as it counts: the stored one when it fits, else undefined. */
export function fittingParam(p: RuleParam, v: unknown): RuleParamValue | undefined {
  if (p.kind === "number") return typeof v === "number" && Number.isInteger(v) && v >= p.min && v <= p.max ? v : undefined;
  if (p.kind === "tagGroup") return typeof v === "string" ? v : undefined;
  return Array.isArray(v) && v.every((x) => typeof x === "string") ? [...(v as string[])] : undefined;
}

/** Whether a team may choose how serious a rule is: not for a guess, which stays a suggestion (Q8.5), nor for a fixed one. */
export const canChangeSeverity = (rule: RuleId): boolean => ruleDef(rule).class !== "heuristic" && !ruleDef(rule).fixed && !ruleDef(rule).checklistOnly;
export const canSwitch = (rule: RuleId): boolean => !ruleDef(rule).fixed && !ruleDef(rule).follows && !ruleDef(rule).checklistOnly;

/** The one reading of the settings for a rule. */
export function ruleState(settings: RulesSettings, rule: RuleId): RuleState {
  const def = ruleDef(rule);
  const own: RuleOverride = settings.overrides[rule] ?? {};
  const params = Object.fromEntries((def.params ?? []).map((p) => [p.id, fittingParam(p, own.params?.[p.id]) ?? (typeof p.default === "object" ? [...p.default] : p.default)]));
  const severity = (canChangeSeverity(rule) && own.severity) || def.severity;
  const all = presetsOf(rule);
  const presets = all.filter((p) => settings.presets.includes(p));
  const state = (on: boolean, why: RuleWhy): RuleState => ({ on, why, severity, params, presets });
  if (def.checklistOnly) return state(false, "not-on");
  if (def.fixed) return state(true, "always");
  if (def.follows) {
    const led = ruleState(settings, def.follows as RuleId);
    return state(led.on, led.why);
  }
  if (own.off === true) return state(false, "switched-off");
  if (!all.length && def.category !== "checklist") return state(true, "always");
  if (presets.length) return state(true, "preset");
  return own.off === false ? state(true, "alone") : state(false, "not-on");
}
