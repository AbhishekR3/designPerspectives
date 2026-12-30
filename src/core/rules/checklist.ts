/**
 * The 16 rules of the checklist (REC-05): the checks dp makes itself for an item with a rule, and, for the rules a team switches
 * on (src/shared/rules.ts), the same as findings.
 *
 * The model rules read the version shown (main, a draft, or a git version); the import rules read the project's import files
 * (`architecture/import/`), which belong to main. Each result says how many things fail and which elements and relationships
 * they are, so the checklist can show them one by one. A file that cannot be read makes its rule fail with the reason, never
 * the whole checklist; as a finding it is a check that did not run.
 *
 * Each rule is worked out in one place, for both. `checkRules` takes no settings of the rules: a preset or a switched-off rule
 * never changes what an item of the checklist shows. `descriptions`, `technology` and `labels` are findings of the preset
 * "C4 basics" (c4.ts), so they are not made here; `model-errors` and `unmapped` are never findings (`checklistOnly`).
 *
 * A person whose role has a "Cannot see" list gets the result for the part they see (`RuleEnv.seen`): what an object lacks is said of the
 * visible ones, and where an answer would be untrue because of something hidden ("no flow yet") the rule was not checked for them.
 *
 * Every rule is cheap: the model rules walk the index once, the import rules read small JSON files.
 */

import { decisionsUnlisted } from "../decisions.js";
import type { Sidecar } from "../designPerspectivesFile.js";
import { DECISIONS_UNLISTED, hidesIn, inGroup, linesOf, notRun, withIndex, type Check, type Found, type Hides, type LineGroup, type ProducerResult } from "../findings.js";
import { listFlows } from "../flows.js";
import { buildIndex, CODE_KEY, getJson, type Index } from "../modelEdits.js";
import { errors as modelErrors } from "../validate.js";
import type { HiddenSet } from "../visibility.js";
import type { Kind, Workspace } from "../workspace.js";
import { intakeUnanswered, readState } from "../../import/analysis.js";
import { readIntake } from "../../import/intake.js";
import { lowConfidence, readReview } from "../../import/review.js";
import { readEvidence } from "../../import/scan.js";
import { unmappedCode, unmappedCodeWarnings } from "../../import/unmappedCode.js";
import { needsCode } from "../../shared/emptyFields.js";
import { HIDDEN_NOT_CHECKED } from "../../shared/hidingWords.js";
import { storedProblemText, unansweredText } from "../../shared/intakeWords.js";
import { ruleDef } from "../../shared/rules.js";
import type { ChecklistCheck, ChecklistRule, Decision } from "../../shared/types.js";
import { withoutDescription, withoutLabel, withoutTechnology } from "./c4.js";
import { namesOf, oneLine, plural, type ReviewFiles, type RuleContext } from "./context.js";

/** At most this many failing IDs are sent with a result. */
export const MAX_IDS = 50;

/** The parts of a version that the model rules read. */
interface ModelParts {
  workspace: Workspace;
  sidecar: Sidecar;
  decisions: Decision[];
}

export interface RuleEnv extends ReviewFiles, ModelParts {
  /** For a person whose role has a "Cannot see" list: the version as they see it (`sel().src`) and what is hidden in it; the parts above are of the whole version then. Left out: they see all of it. */
  seen?: ModelParts & { hidden: HiddenSet };
}

/** The result of a rule with the ID of everything that fails it. */
interface Outcome extends ChecklistCheck {
  /** What could not be read, in words with no path of this computer. `all`: the result says nothing about the rule then. */
  unread?: { reason: string; all: boolean };
}

const pass = (detail: string): Outcome => ({ passing: true, count: 0, detail, ids: [] });
const fail = (count: number, detail: string, ids: string[] = []): Outcome => ({ passing: false, count, detail, ids });
/** Fails on the checklist, which shows what went wrong; as a finding the check did not run. */
const cannotRead = (count: number, detail: string, reason: string): Outcome => ({ ...fail(count, detail), unread: { reason, all: true } });

const ofKind = (idx: Index, ...kinds: Kind[]): string[] => [...idx.elements.keys()].filter((id) => kinds.includes(idx.kindOf(id)));

/** The rules that read the model's index. */
const ON_MODEL = {
  people: (idx) => {
    const n = ofKind(idx, "person").length;
    return n ? pass(`${plural(n, "person", "people")} in the model.`) : fail(1, "No person in the model yet.");
  },

  containers: (idx) => {
    const own = ofKind(idx, "softwareSystem").filter((id) => !idx.isExternal(id));
    if (!own.length) return fail(1, "No system of your own yet (a system that is not external).");
    const empty = own.filter((id) => !idx.childrenOf(id).length);
    return empty.length ? fail(empty.length, `${plural(empty.length, "system")} without containers: ${namesOf(idx, empty)}.`, empty) : pass("Every system of yours has containers.");
  },

  descriptions: (idx) => {
    const missing = withoutDescription(idx);
    return missing.length ? fail(missing.length, `${plural(missing.length, "object")} without a description: ${namesOf(idx, missing)}.`, missing) : pass("Every object has a description.");
  },

  technology: (idx) => {
    const missing = withoutTechnology(idx);
    return missing.length
      ? fail(missing.length, `${plural(missing.length, "container or component", "containers and components")} without a technology: ${namesOf(idx, missing)}.`, missing)
      : pass("Every container and component has a technology.");
  },

  labels: (idx) => {
    const ids = withoutLabel(idx).map((r) => r.id);
    return ids.length ? fail(ids.length, `${plural(ids.length, "line")} with no label or "Uses": ${namesOf(idx, ids)}.`, ids) : pass("Every line says what flows.");
  },

  "code-paths": (idx) => {
    const missing = [...idx.elements.keys()].filter((id) => needsCode(idx.kindOf(id), idx.isExternal(id)) && !getJson<string>(idx.el(id), CODE_KEY).length);
    return missing.length
      ? fail(missing.length, `${plural(missing.length, "container or component", "containers and components")} not mapped to code: ${namesOf(idx, missing)}.`, missing)
      : pass("Every container and component of yours is mapped to code.");
  },
} as const satisfies Partial<Record<ChecklistRule, (idx: Index, shown?: (id: string) => boolean) => Outcome>>;

/** The rules that read the files of the code import. */
const ON_IMPORT = {
  intake: ({ root }) => {
    const { intake, errors } = readIntake(root);
    const [first] = errors;
    if (first) {
      const reason = "The form “About this system” of the code import has problems, so dp cannot tell which of its questions are answered.";
      return cannotRead(errors.length, `The intake has problems: ${storedProblemText(first)}`, reason);
    }
    const left = intakeUnanswered(intake);
    return left.length ? fail(left.length, `Not answered yet: ${unansweredText(left)}.`) : pass("The intake is answered.");
  },

  scan: ({ root }) => {
    try {
      return readEvidence(root) ? pass("The code was scanned.") : fail(1, "The code has not been scanned yet.");
    } catch (e) {
      return cannotRead(1, `The scan cannot be read: ${(e as Error).message}`, "The scan of the code cannot be read, so dp cannot tell whether the code was scanned.");
    }
  },

  "level-c1": ({ root }) => levelFinal(root, "c1", "The system context (C1) is"),
  "level-c2": ({ root }) => levelFinal(root, "c2", "The containers (C2) are"),
  "level-c3": ({ root }) => levelFinal(root, "c3", "The components (C3) are"),

  review: ({ modelDir, draftIds }) => {
    let items = 0;
    let drafts = 0;
    let unread = false;
    for (const id of draftIds) {
      let n = 0;
      try {
        const state = readReview(modelDir, id);
        n = state ? lowConfidence(state).length : 0;
      } catch {
        unread = true; // counted as none; applying that draft is refused anyway
      }
      if (n) {
        items += n;
        drafts++;
      }
    }
    const result = items ? fail(items, `${plural(items, "unverified item")} wait in ${plural(drafts, "import draft")}.`) : pass("No unverified import item waits.");
    return unread ? { ...result, unread: { reason: "The review of an import draft cannot be read, so the items that wait in it are not counted.", all: false } } : result;
  },
} as const satisfies Partial<Record<ChecklistRule, (files: ReviewFiles) => Outcome>>;

function levelFinal(root: string, level: "c1" | "c2" | "c3", what: string): Outcome {
  try {
    return readState(root).levels[level] ? pass(`${what} marked final.`) : fail(1, `${what} not marked final yet (Import code page).`);
  } catch (e) {
    return cannotRead(1, `The import state cannot be read: ${(e as Error).message}`, "The code import's final levels or its ignore list cannot be read, so dp cannot tell which levels are final.");
  }
}

const decisions = (list: readonly Decision[]): Outcome => (list.length ? pass(`${plural(list.length, "decision record")}.`) : fail(1, "No decision record yet."));

function flows(ws: Workspace): Outcome {
  let n = 0;
  try {
    n = listFlows(ws).length;
  } catch {
    /* counted as none */
  }
  return n ? pass(`${plural(n, "flow")}.`) : fail(1, "No flow yet.");
}

// ------------------------------------------------------------------ for the checklist

const has = <T extends object>(table: T, key: PropertyKey): key is keyof T => Object.hasOwn(table, key);

function outcome(rule: ChecklistRule, env: RuleEnv, idx: Index | null): Outcome {
  if (has(ON_MODEL, rule)) return idx ? ON_MODEL[rule](idx) : fail(1, "The model has two objects with the same ID; fix that first.");
  if (has(ON_IMPORT, rule)) return ON_IMPORT[rule](env);
  switch (rule) {
    case "decisions":
      return decisions(env.decisions);
    case "flows":
      return flows(env.workspace);
    case "model-errors": {
      const errs = modelErrors(env.workspace, env.sidecar, env.decisions);
      return errs.length ? fail(errs.length, `${plural(errs.length, "problem")}. First: ${errs[0]}`) : pass("dp finds no problem in the model.");
    }
    case "unmapped": {
      let warnings: string[];
      try {
        warnings = unmappedCodeWarnings(env.root, env.workspace);
      } catch (e) {
        return fail(1, `The scan cannot be read: ${(e as Error).message}`);
      }
      const [first] = warnings;
      return first === undefined ? pass("No source file is left outside the components.") : fail(warnings.length, first);
    }
    default: {
      const never: never = rule;
      return never;
    }
  }
}

/** The index of a model; null when two of its objects share an ID: the model rules say so. */
function indexOf(ws: Workspace): Index | null {
  try {
    return buildIndex(ws);
  } catch {
    return null;
  }
}

/** The result says nothing: the reader sees only a part of what it is about. */
const NOT_FOR_THEM: Outcome = fail(0, HIDDEN_NOT_CHECKED);

/** A rule for a person who sees a part of the version. `idx` and `env` are of the whole version, `seenIdx` and `seen` of that part. */
function outcomeInPart(rule: ChecklistRule, env: RuleEnv, idx: Index | null, seen: ModelParts, seenIdx: Index | null, hides: Hides): Outcome {
  if (has(ON_IMPORT, rule)) return NOT_FOR_THEM; // an area of the whole project
  switch (rule) {
    // Whether there is one at all: that they see none says nothing of the whole model, and dp says so whether or not there is a hidden one.
    case "people":
    case "flows":
    case "decisions":
    case "containers": {
      const here = outcome(rule, { ...env, ...seen }, seenIdx);
      return here.passing ? here : NOT_FOR_THEM;
    }
    // Files of a hidden part belong to a component, which is not said.
    case "unmapped": {
      if (!idx) return NOT_FOR_THEM;
      try {
        const lines = linesOf(unmappedCode(env.root, idx, hides.path).found.filter((f) => f.target.type === "element" && !hides.any([f.target.id])));
        const [first] = lines;
        return first === undefined ? pass("No source file is left outside the components.") : fail(lines.length, first);
      } catch {
        return NOT_FOR_THEM;
      }
    }
    // What a visible object lacks, and the problems of the part they see.
    default:
      return outcome(rule, { ...env, ...seen }, seenIdx);
  }
}

/** The result of each rule asked for. */
export function checkRules(rules: Iterable<ChecklistRule>, env: RuleEnv): Partial<Record<ChecklistRule, ChecklistCheck>> {
  const idx = indexOf(env.workspace);
  const { seen } = env;
  const hides = seen ? hidesIn(env.workspace, idx, seen.hidden) : null;
  const seenIdx = seen && hides ? indexOf(seen.workspace) : null;
  const look = (r: ChecklistRule): Outcome => (seen && hides ? outcomeInPart(r, env, idx, seen, seenIdx, hides) : outcome(r, env, idx));
  const out: Partial<Record<ChecklistRule, ChecklistCheck>> = {};
  for (const r of new Set(rules)) {
    const { passing, count, detail, ids } = look(r);
    out[r] = { passing, count, detail, ids: ids.slice(0, MAX_IDS) };
  }
  return out;
}

// ------------------------------------------------------------------ as findings

/** The checklist's rules that can be findings and are made here. */
type OwnRule = "people" | "decisions" | "flows" | "containers" | "code-paths" | keyof typeof ON_IMPORT;

const given = (rule: OwnRule, o: Outcome, found: Found[]): ProducerResult => ({
  rules: [rule],
  found,
  ...(o.unread ? { notRun: [{ rules: [rule], reason: o.unread.reason }] } : {}),
});

/** A rule about the project: one finding, or none. `line`: what `dp check` prints, the rule's meaning when left out. */
function onProject(rule: OwnRule, o: Outcome, line?: string): ProducerResult {
  if (o.passing || o.unread?.all) return given(rule, o, []);
  const { means, explain } = ruleDef(rule);
  return given(rule, o, [{ rule, target: { type: "project" }, facts: [], title: means.replace(/\.$/, ""), detail: explain, evidence: [{ fact: o.detail }], line: line ?? means }]);
}

/** A rule about elements: one finding for each that fails it. */
function onElements(rule: OwnRule, idx: Index, o: Outcome, says: string, group: LineGroup<string>): ProducerResult {
  const found = o.ids.map((id): Found => {
    const { name } = idx.el(id);
    return { rule, target: { type: "element", id }, facts: [], title: `"${name}" ${says}`, detail: ruleDef(rule).explain, evidence: [{ element: id, fact: says }], line: inGroup(group, name) };
  });
  return given(rule, o, found);
}

const containersLine = oneLine((n) => `${plural(n, "system of your own has", "systems of your own have")} no containers`);
const codePathsLine = oneLine((n) => `${plural(n, "container or component is", "containers and components are")} not mapped to code`);

function containers(idx: Index): ProducerResult {
  const o = ON_MODEL.containers(idx);
  if (o.passing || o.ids.length) return onElements("containers", idx, o, "has no containers", containersLine);
  const none = "There is no system of your own yet";
  return given("containers", o, [
    {
      rule: "containers",
      target: { type: "project" },
      facts: [],
      title: none,
      detail: ruleDef("containers").explain,
      evidence: [{ fact: o.detail }],
      line: `${none} (a system that is not external).`,
    },
  ]);
}

/**
 * Whether there is any at all, for a person who sees a part: that they see none says nothing of the whole model, and dp says so whether or
 * not there is a hidden one (`outcomeInPart`, as on the checklist).
 */
const anySeen = (rule: OwnRule, some: boolean): ProducerResult => (some ? { rules: [rule], found: [] } : notRun([rule], HIDDEN_NOT_CHECKED));

/** Every system of their own that they see has a container that they see. */
function containersSeen(idx: Index, hides: Hides): boolean {
  const own = ofKind(idx, "softwareSystem").filter((id) => !idx.isExternal(id) && !hides.any([id]));
  return own.length > 0 && own.every((id) => idx.childrenOf(id).some((child) => !hides.any([child])));
}

/** A flow that is made of hidden steps only is not there for them. */
const flowsSeen = (ws: Workspace, hides: Hides): boolean => ws.views.dynamicViews.some((v) => !v.relationships.length || v.relationships.some((step) => !hides.any([step.id])));

/** The checklist's rules as checks, in the order `dp check` prints them: all off until a team switches one on. */
export function checklistChecks(ctx: RuleContext): Check[] {
  const { index, review, hides } = ctx;
  const imported = (rule: keyof typeof ON_IMPORT, line?: (o: Outcome) => string): Check => ({
    rules: [rule],
    run: () => {
      if ("problem" in review) return notRun([rule], review.problem);
      const o = ON_IMPORT[rule](review);
      return onProject(rule, o, line?.(o));
    },
  });
  return [
    withIndex(index, ["people"], (idx) =>
      hides
        ? anySeen(
            "people",
            ofKind(idx, "person").some((id) => !hides.any([id])),
          )
        : onProject("people", ON_MODEL.people(idx)),
    ),
    withIndex(index, ["containers"], (idx) => (hides ? anySeen("containers", containersSeen(idx, hides)) : containers(idx))),
    withIndex(index, ["code-paths"], (idx) => onElements("code-paths", idx, ON_MODEL["code-paths"](idx), "is not mapped to code", codePathsLine)),
    {
      rules: ["decisions"],
      run: () => {
        if (ctx.decisionsDir !== undefined && decisionsUnlisted(ctx.decisionsDir)) return notRun(["decisions"], DECISIONS_UNLISTED);
        if (!ctx.decisions.length && ctx.noDecisions) return notRun(["decisions"], ctx.noDecisions);
        return hides
          ? anySeen(
              "decisions",
              ctx.decisions.some((d) => !hides.decision(d.file)),
            )
          : onProject("decisions", decisions(ctx.decisions));
      },
    },
    withIndex(index, ["flows"], () => (hides ? anySeen("flows", flowsSeen(ctx.workspace, hides)) : onProject("flows", flows(ctx.workspace)))),
    imported("intake", (o) => `${ruleDef("intake").means} ${o.detail}`),
    imported("scan"),
    imported("level-c1"),
    imported("level-c2"),
    imported("level-c3"),
    imported("review", (o) => o.detail),
  ];
}
