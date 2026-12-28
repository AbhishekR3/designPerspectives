/**
 * The checks behind the findings (Wave 6, MOD-19), and `computeFindings`, which runs them all on one version of the model: the
 * main model for `dp check` (cliReports.ts), the version shown for `GET /api/findings`. The shape and two checks of the model
 * are in findings.ts, the rules of the presets and of the checklist in src/core/rules/, source files that no component maps in
 * src/import/unmappedCode.ts. The rules with their key facts are the table in src/shared/rules.ts.
 *
 * The caller says what may be looked at, and why not where it may not (`FindingsInput`): a git commit has no attachments, the
 * home page opens no code file but those of contracts. A check that could not look says so (`ProducerResult.notRun`, `skipped`), so an acknowledgement
 * of one of its findings is not called stale. A check whose rules a team switched off does not run at all:
 * - no code to read: every rule about code paths and key code, and the code links of decisions;
 * - contract files: no gate or one with a problem, and a file that is closed or that a look with a limit did not get to;
 * - key code: no gate, or a gate with a problem; for one entry, what was not checked, and what a check that stopped before it did not get to;
 * - a decision, a comment, a reference note or a checklist item that cannot be read: what the others give is still found;
 * - attachments: a file nothing uses that is still in its first day, and a missing file that only something dp cannot read names;
 * - two objects of the model that share an ID: only what needs no index runs.
 *
 * Code is read through the caller's `CodeSource`, so a draft's planned code and a git commit work as the code folder does.
 * Only the `line` of a finding may hold the code folder's absolute path (`code.folder`); its title, detail and evidence and the
 * reasons never do.
 *
 * Imports core, src/import and shared code: never cliReports.ts, nothing of src/assistant.
 */

import type { RefSources, RefUse } from "./attachmentRefs.js";
import { keptHashes } from "./attachmentRefs.js";
import { isAbout } from "./ackData.js";
import { ATTACHMENT_TYPE_INFO, MAX_PROJECT_BYTES, nearCap, type AttachmentStore } from "./attachments.js";
import type { ChecklistStore } from "./checklist.js";
import { cleanRel, type CodeGate, type CodeSource } from "./codeFiles.js";
import { missingPaths } from "./codeMap.js";
import { CONTRACT_KEY, CONTRACT_SEEN_KEY } from "./contractData.js";
import { CONTRACT_RULES, contractFindings, liveShapes, MARK_RULES, type LiveShape } from "./contractFindings.js";
import type { ContractCode } from "./contractReader.js";
import { contractFilesIn, contractsOf, type ContractsFound } from "./contracts.js";
import { decisionsUnlisted, goneSubjects } from "./decisions.js";
import { closedInModel } from "./dotPaths.js";
import {
  bottlenecks,
  brokenConnections,
  CONNECTION_RULES,
  DECISIONS_UNLISTED,
  decisionsUnread,
  endsAsEvidence,
  finish,
  hasRule,
  hidesIn,
  inGroup,
  lineName,
  namingDecisions,
  notRun as nothing,
  resting,
  runChecks,
  SHARED_ID,
  statesOf,
  withIndex,
  type Check,
  type FindingKey,
  type FindingsRun,
  type Found,
  type HiddenInput,
  type LineGroup,
  type NotRun,
  type ProducerResult,
  type RealPath,
} from "./findings.js";
import { heldFacts } from "./impact.js";
import { STEP_DATA_PROPERTY, stepSamples } from "./flows.js";
import { checkKeyCodes, keyCodeEntriesOf, type KeyCodeBudget, type KeyCodeCheckInput } from "./keyCode.js";
import { ACCESS_KEY, CHARS_KEY, CODE_KEY, DATA_KEY, EXAMPLE_KEY, getJson, isUnreadList, KEY_CODE_KEY, SENSITIVE_KEY, STAGES_KEY, storedCodePaths, type Index } from "./modelEdits.js";
import { accessFacts, peopleInSight, ruleContext, type AccessFacts } from "./rules/context.js";
import { runRules, type OrProblem, type ReviewFiles, type RuleContext } from "./rules/index.js";
import { isObj, sha1, str } from "./util.js";
import type { Workspace } from "./workspace.js";
import { unmappedCode } from "../import/unmappedCode.js";
import { accessWords, type AccessColumn, type AccessEntry } from "../shared/dataAccess.js";
import { nameFinder, readImpact } from "../shared/characteristics.js";
import { HIDDEN_NOT_CHECKED } from "../shared/hidingWords.js";
import type { RuleId, RulesSettings } from "../shared/rules.js";
import { SAMPLE_MAX } from "../shared/samples.js";
import { trimNewlines, trimSample } from "../shared/text.js";
import {
  KEY_CODE_RULES,
  type AttachmentFile,
  type AttachmentType,
  type CharacteristicDef,
  type Decision,
  type FindingEvidence,
  type KeyCodeCheck,
  type ObjectTarget,
  type TagGroup,
} from "../shared/types.js";

// ------------------------------------------------------------------ what a caller gives

export type { OrProblem } from "./rules/index.js";

export interface FindingsInput {
  /** The version of the model that is checked. */
  workspace: Workspace;
  decisions: readonly Decision[];
  /** The folder on disk the decisions were read from (none for a git version), to know a folder dp cannot list from an empty one. */
  decisionsDir?: string;
  /** Why an empty list of decisions says nothing here (an export can leave them out). */
  noDecisions?: string;
  /** Why no box is expected to have a line here (a hub's shared catalog, `CATALOG_NO_LINES` in src/core/rules/c4.ts), as a sentence. Left out: each is. */
  noLinesExpected?: string;
  /** Its index; null when two of its objects share an ID. */
  index: Index | null;
  /** Which rules are on, how serious each is and its limits: `readRules` (src/core/rules/settings.ts) of the version's sidecar. */
  rules: RulesSettings;
  /** The tag groups of the version's sidecar, for the rule about layers. */
  tagGroups: readonly TagGroup[];
  /** The list of characteristics of the version's sidecar, which the expected impacts of decisions name. */
  characteristics: readonly CharacteristicDef[];
  /** What the reader may not see (`sel().hidden` in a route); left out: nothing. Everything else here is of the whole version: `finish` leaves out what tells of it. */
  hidden?: HiddenInput;
  /**
   * The code of the version, read with dp's built-in list of dot paths only (SEC-02), so every computer gives the same answer.
   * `own`: whether a path lies in the project's own folders (`ownFolderTest` in codeView.ts, made over `source`). `folder`: the
   * code folder as `dp check` names it in a line (its absolute path); left out, a line says `source.label`.
   */
  code: OrProblem<{ source: CodeSource; own: (rel: string) => boolean; folder?: string }>;
  /**
   * The code and the gate key code is checked through (`projectCodeGate` in src/assistant/fileGate.ts); left out: no file is opened.
   * `budget`: how much may be read, for an answer a page waits for; without one everything is checked. `first`: the ID of a
   * finding; the key code of the element it is about is read before the rest, so the budget does not cut the finding a person is answering.
   */
  keyCode?: OrProblem<{ source: CodeSource; gate: CodeGate; budget?: KeyCodeBudget; first?: string }>;
  /**
   * The code and the gate contract files are read through: those of key code (`projectCodeGate`), so nothing more is opened for one than for
   * the other. `problem`: why no file is opened, as a sentence. Left out: none is, and a model with contracts says so.
   */
  contracts?: OrProblem<ContractCode>;
  /** Why no contract is compared here at all, not even with a relationship's own example data (a static export keeps no mark), as a sentence. */
  noContracts?: string;
  /** The shapes of the last call that System Testing saw on each relationship; left out: nothing is compared with the example data. */
  live?: readonly LiveShape[];
  /** The project folder with the scan of the code (`architecture/import/`). */
  scan: OrProblem<{ root: string }>;
  /**
   * The stored files, what may refer to one, and the references in which a missing file is looked for: `projectRefs` (main and its
   * drafts, `dp check`) or `versionRefs` (one version).
   */
  attachments: OrProblem<{
    store: AttachmentStore;
    sources: OrProblem<RefSources>;
    refs: (src: RefSources) => RefUse[];
    /** Why the checks of the project's whole store (unused files, the cap) are left to the main model; absent: they run. */
    storeRules?: { problem: string };
  }>;
  /** Opens the checklist; called only when a decision cites an assumption. One that throws cannot be read. */
  checklist: OrProblem<{ open: () => Pick<ChecklistStore, "list" | "problems"> }>;
  /** The files of the code import, for the checklist's rules about its form, scan, levels and review once a team switches one on; left out: they are not looked at. */
  review?: OrProblem<ReviewFiles>;
}

export interface ComputedFindings extends FindingsRun {
  /** Lines of `dp check` that are no findings: key code that moved, and why key code or a contract file was not checked. */
  notes: string[];
  /** The contracts of the model that the findings about them were made from (contracts.ts), for the list of contracts and for a mark; null when it has none. */
  contracts: ContractsFound | null;
}

const NO_CODE = "There is no code to read, so nothing was checked against it.";
const PROJECT: ObjectTarget = { type: "project" };

const count = (n: number): string => n.toLocaleString("en-US");
const plural = (n: number, one: string, many: string): string => `${count(n)} ${n === 1 ? one : many}`;

/** Entries of one list in the evidence; past them the evidence says how many more there are. */
const LISTED = 20;

/** The code of the version, or why there is none. */
const codeOf = (input: FindingsInput): OrProblem<{ source: CodeSource; own: (rel: string) => boolean; folder?: string }> =>
  "problem" in input.code || input.code.source.hasRoot ? input.code : { problem: input.code.source.off ?? NO_CODE };

/** A stored path as a finding shows it. dp refuses an absolute path; one written by hand is shown by its last name, so no text of a finding holds a path of a computer. */
function shownPath(p: string): string {
  const q = p.replace(/\\/g, "/").trim();
  return /^(~|[a-z]:|([a-z]+:)?\/)/i.test(q) ? `.../${q.split("/").filter(Boolean).at(-1) ?? ""}` : p;
}

/**
 * Every check, on one version of the model. The findings come in the order `dp check` prints them; `findingsResponse`
 * (findings.ts) sorts them for the page.
 */
export function computeFindings(input: FindingsInput): ComputedFindings {
  const { workspace, index, decisions, decisionsDir, noDecisions, noLinesExpected } = input;
  const notes: string[] = [];
  const state = statesOf(input.rules);
  // The code import is an area of the whole project, so its form, scan, levels and drafts are nothing for a person who sees a part.
  const review = hasRule(input.hidden) ? { problem: HIDDEN_NOT_CHECKED } : (input.review ?? { problem: "The files of the code import are not looked at here." });
  const hides = hasRule(input.hidden) ? hidesIn(workspace, index, input.hidden) : null;
  const ctx = ruleContext({ workspace, index, decisions, decisionsDir, noDecisions, noLinesExpected, review, tagGroups: input.tagGroups, state, hides });
  const contracts = contractsIn(input, ctx);
  const results = [...runChecks(ownChecks(input, ctx, notes, contracts), state), ...runRules(ctx)];
  if (index) results.push(unreadLists(index, workspace));
  return { ...finish(results, { workspace, index, hidden: input.hidden, realPath: realPathIn(input), settings: input.rules }), notes, contracts };
}

/** The contracts of the version, held against its files and its marks. */
function contractsIn(input: FindingsInput, { held }: Pick<RuleContext, "held">): ContractsFound | null {
  const { workspace, index, hidden, contracts: code = { problem: "They are not looked at here." } } = input;
  if (!index || input.noContracts !== undefined) return null;
  return contractsOf({ index, code, facts: held, hides: hasRule(hidden) ? hidesIn(workspace, index, hidden, realPathIn(input)) : null });
}

/**
 * The findings about contracts alone, as `computeFindings` makes them: the same rules settings, acknowledgements and hiding. For
 * what is asked often (contractNews.ts), where the other checks would read the code folder, the stores and the scan for nothing.
 */
export function computeContractFindings(
  input: Pick<FindingsInput, "workspace" | "index" | "rules" | "hidden"> & { contracts: NonNullable<FindingsInput["contracts"]> },
): Pick<ComputedFindings, "items" | "contracts"> {
  const { workspace, index, rules, hidden, contracts: code } = input;
  const state = statesOf(rules);
  if (!index || !CONTRACT_RULES.some((r) => state(r).on)) return { items: [], contracts: null };
  const realPath: RealPath | undefined = "problem" in code ? undefined : (rel) => code.source.resolved?.(rel);
  const contracts = contractsOf({ index, code, facts: heldFacts(index), hides: hasRule(hidden) ? hidesIn(workspace, index, hidden, realPath) : null });
  return { items: finish([contractFindings(index, contracts)], { workspace, index, hidden, realPath, settings: rules }).items, contracts };
}

/** Where a path of the version's code leads (`CodeSource.resolved`); undefined without code. */
const realPathIn = ({ code }: FindingsInput): RealPath | undefined => ("problem" in code ? undefined : (rel) => code.source.resolved?.(rel));

/** The checks that are not in src/core/rules/, in the order `dp check` prints what they find. `notes`: gets the lines that are no findings. `contracts`: `contractsIn`. */
export function ownChecks(input: FindingsInput, ctx: RuleContext, notes: string[], contracts = contractsIn(input, ctx)): Check[] {
  const { state, access } = ctx;
  const { workspace, index, live } = input;
  const { dependents } = state("structure/bottleneck").params;
  return [
    withIndex(index, [...PATH_RULES, ...KEY_RULES], (idx) => {
      // No file is opened for key code when nobody asks about it.
      const keyCode = KEY_RULES.some((r) => state(r).on) ? input.keyCode : undefined;
      return codePathsAndKeyCode({ ...input, keyCode }, idx, notes);
    }),
    withIndex(index, ["decision/about-gone"], (idx) => decisionSubjects(input, idx)),
    withIndex(index, ["code/unmapped"], (idx) => unmapped(input, idx)),
    withIndex(index, DATA_RULES, (idx) => dataAccess(idx, access())),
    withIndex(index, ["sample/too-long"], (idx) => longSamples(idx, workspace)),
    { rules: DECISION_RULES, run: () => decisionReferences(input) },
    { rules: ["decision/impact-unknown"], run: () => decisionImpacts(input) },
    { rules: FILE_RULES, run: () => storedFiles(input) },
    withIndex(index, CONNECTION_RULES, (idx) => brokenConnections(workspace, idx)),
    withIndex(index, ["structure/bottleneck"], (idx) => bottlenecks(idx, typeof dependents === "number" ? { dependents } : {})),
    withIndex(index, CONTRACT_RULES, (idx) => {
      // Said only of a model that has contracts: one without any gets no line about them.
      if (input.noContracts !== undefined && contractFilesIn(idx)) return nothing(CONTRACT_RULES, input.noContracts);
      const result = contractFindings(idx, contracts);
      if (input.contracts) for (const { rules, reason } of result.notRun ?? []) if (rules === CONTRACT_RULES) notes.push(reason);
      return result;
    }),
    // Without calls to compare with nothing is looked for, so nothing that was acknowledged about it is called stale.
    ...(live ? [withIndex(index, ["contract/live-shape"], (idx) => liveShapes(idx, live))] : []),
  ];
}

function unmapped(input: FindingsInput, idx: Index): ProducerResult {
  const code = codeOf(input);
  if ("problem" in code) return nothing(["code/unmapped"], code.problem);
  if ("problem" in input.scan) return nothing(["code/unmapped"], input.scan.problem);
  // Files of hidden parts are not named, nor counted: they are left out before the rest is told.
  return unmappedCode(input.scan.root, idx, hidesIn(input.workspace, idx, input.hidden, realPathIn(input))?.path);
}

/** The lists of an object that a check reads from its properties: what each is, and the rules that need it. */
const LISTS: readonly { key: string; what: string; rules: readonly RuleId[] }[] = [
  { key: CODE_KEY, what: "code paths", rules: ["code/path-hidden", "code/path-own-folder", "code/path-missing", "code/unmapped", "code-paths", ...Object.values(KEY_CODE_RULES)] },
  { key: KEY_CODE_KEY, what: "key code", rules: Object.values(KEY_CODE_RULES) },
  { key: CHARS_KEY, what: "characteristics", rules: ["structure/many-driving"] },
  { key: STAGES_KEY, what: "stages", rules: ["connection/stage-element", "sample/too-long", "c4/unconnected"] },
  ...[DATA_KEY, ACCESS_KEY].map((key) => ({
    key,
    what: "data",
    rules: [
      "data/sensitive-delete",
      "data/nobody-creates",
      "data/not-listed",
      "data/several-writers",
      "data/shared-database",
      "data/sensitive-readers",
      "runtime/event-loop",
      "runtime/unread-topic",
      "security/unencrypted-sensitive",
    ] as const,
  })),
  { key: CONTRACT_KEY, what: "contracts", rules: CONTRACT_RULES },
  { key: CONTRACT_SEEN_KEY, what: "marks of contracts that were checked", rules: MARK_RULES },
  { key: SENSITIVE_KEY, what: "sensitive items", rules: ["security/unencrypted-sensitive"] },
];

/** Every reader takes a value that cannot be read for an empty one, so this says which rules saw less than is stored. */
function unreadLists(idx: Index, ws: Workspace): ProducerResult {
  /** By the key, the first object it cannot be read of. */
  const unread = new Map<string, string>();
  for (const [id, o] of [...idx.elements, ...idx.relationships]) {
    for (const { key } of LISTS) {
      if (!unread.has(key) && isUnreadList(o, key)) unread.set(key, id);
    }
  }
  const notRun: NotRun[] = LISTS.flatMap((l) => {
    const first = unread.get(l.key);
    if (first === undefined) return [];
    return [{ rules: l.rules, reason: `Some of the model's ${l.what} cannot be read (${l.key} is not a list), so the checks saw only the rest.`, restsOn: resting([first]) }];
  });
  // The samples of a flow's steps are one object on its view.
  const steps = ws.views.dynamicViews.find((v) => {
    const raw = v.properties?.[STEP_DATA_PROPERTY];
    return raw && !isObj(parsed(raw));
  });
  if (steps) {
    notRun.push({
      rules: ["sample/too-long"],
      reason: `The data of some flow's steps cannot be read (${STEP_DATA_PROPERTY} is not an object), so the checks saw only the rest.`,
      restsOn: (hides) => hides.diagram(steps.key),
    });
  }
  return { rules: [], found: [], notRun };
}

/** A stored value as JSON; undefined when it is none. */
function parsed(raw: unknown): unknown {
  try {
    return JSON.parse(String(raw));
  } catch {
    return undefined;
  }
}

// ------------------------------------------------------------------ code paths and key code

const PATH_RULES = ["code/path-hidden", "code/path-own-folder", "code/path-missing"] as const satisfies readonly RuleId[];
const KEY_RULES = [KEY_CODE_RULES.fileMissing, KEY_CODE_RULES.nameMissing, KEY_CODE_RULES.outsidePaths] as const satisfies readonly RuleId[];

const OWN_FOLDERS = "one of the project's own folders (architecture/ or .dp/): dp never reads code there";

/**
 * The code paths of each element with its key code, then those of each relationship. A path gets one finding at most: a hidden
 * path is not looked for in the project's own folders, nor one of those on the disk. Key code is looked at in the same order:
 * under the code paths, then the file, then the name (keyCode.ts). What a check did not get to is `skipped`.
 */
function codePathsAndKeyCode(input: FindingsInput, idx: Index, notes: string[]): ProducerResult {
  const rules = [...PATH_RULES, ...KEY_RULES];
  const code = codeOf(input);
  if ("problem" in code) return nothing(rules, code.problem);
  const { source } = code;
  /** What was found of each object, in order: its code paths, then its key code. */
  const parts: Found[][] = [];
  const skipped: FindingKey[] = [];
  // A path that leaves the code folder is in none of its folders: it is missing.
  const isOwn = (p: string): boolean => cleanRel(p) !== null && code.own(p);

  /** The findings of one object's code paths; gives back the paths that map nothing. */
  const lookAt = (target: ObjectTarget, who: string, lineWho: string, all: readonly string[], ends: FindingEvidence[] = []): string[] => {
    const found: Found[] = [];
    parts.push(found);
    if (!all.length) return [];
    // Closed unless dp's built-in list covers it (SEC-02). What this computer adds to that list does not count, so the answer is
    // the same everywhere.
    const hidden = new Set(all.filter((p) => closedInModel(cleanRel(p) ?? p)));
    const own = new Set(all.filter((p) => !hidden.has(p) && isOwn(p)));
    const missing = missingPaths(
      source,
      all.filter((p) => !hidden.has(p) && !own.has(p)),
    );
    const add = (rule: (typeof PATH_RULES)[number], p: string, title: string, detail: string, line: string): void => {
      found.push({ rule, target, facts: [p], title: `${who} ${title}: ${shownPath(p)}`, detail, evidence: [{ path: shownPath(p) }, ...ends], line: `${lineWho} points to "${p}", ${line}` });
      for (const later of PATH_RULES.slice(PATH_RULES.indexOf(rule) + 1)) skipped.push({ rule: later, target, facts: [p] });
    };
    for (const p of all.filter((x) => hidden.has(x))) {
      const detail = "A name that starts with a dot is hidden and dp does not read it, so the path maps nothing. Take it out, or map a path that is not hidden.";
      add("code/path-hidden", p, "points to a hidden path", detail, "a hidden path (a name starting with a dot) that cannot be mapped, so it maps nothing.");
    }
    for (const p of all.filter((x) => own.has(x))) {
      const detail = "dp never reads code in architecture/ or .dp/, so the path maps nothing. Take it out, or map the folder the code is in.";
      add("code/path-own-folder", p, "points into the project's own folders", detail, `which is in ${OWN_FOLDERS}, so it maps nothing.`);
    }
    for (const p of missing) {
      const detail = `It is not in ${source.label}, so the path maps nothing. Correct the path, or take it out when the code is gone.`;
      add("code/path-missing", p, "points to code that is not there", detail, `which does not exist in ${code.folder ?? source.label}.`);
    }
    return [...hidden, ...own, ...missing];
  };

  const keyed = input.keyCode;
  const unread = keyed === undefined ? "no code file is opened here." : "problem" in keyed ? keyed.problem : keyed.source.hasRoot ? null : (keyed.source.off ?? NO_CODE);
  let unreadEntries = false;
  const asked: (KeyCodeCheckInput & { target: ObjectTarget; name: string; found: Found[] })[] = [];
  for (const [id, el] of idx.elements) {
    const target: ObjectTarget = { type: "element", id };
    const codePaths = storedCodePaths(el);
    const gone = lookAt(target, `"${el.name}"`, `"${el.name}"`, codePaths);
    const keyCode = keyCodeEntriesOf(el);
    if (!keyCode.length) continue;
    if (unread !== null) {
      unreadEntries = true;
      continue;
    }
    const found: Found[] = [];
    parts.push(found);
    asked.push({ el: { codePaths, keyCode }, missingPaths: gone, target, name: el.name, found });
  }
  let cut = false;
  if (keyed && !("problem" in keyed) && asked.length) {
    const { first } = keyed;
    if (first !== undefined) asked.sort((a, b) => Number(isAbout(first, b.target)) - Number(isAbout(first, a.target)));
    const looked = checkKeyCodes(keyed.source, keyed.gate, asked, keyed.budget);
    cut = looked.cut;
    asked.forEach((a, i) => {
      for (const c of looked.checks[i] ?? []) keyCodeFinding(c, a.target, a.name, keyed.source, a.found, skipped, notes);
    });
  }
  for (const [id, r] of idx.relationships) {
    const name = lineName(idx, r);
    lookAt({ type: "relationship", id }, `The relationship "${name}"`, `Relationship "${name}"`, storedCodePaths(r), endsAsEvidence(idx, r));
  }

  const found = parts.flat();
  if (cut) {
    const reason = "The key code of this model takes too long to read for one look, so some of it was not checked. `dp check` checks all of it.";
    return { rules, found, skipped, notRun: [{ rules: KEY_RULES, reason }] };
  }
  if (!unreadEntries) return { rules, found, skipped };
  // The home page and the import status ask for no key code, and print no line about it.
  if (keyed) notes.push(`Key code was not checked: ${unread}`);
  return { rules, found, skipped, notRun: [{ rules: KEY_RULES, reason: `Key code was not checked: ${unread}` }] };
}

/** What one checked key code entry of an element gives: a finding, a skipped one, a note (it moved), or nothing. */
function keyCodeFinding(c: KeyCodeCheck, target: ObjectTarget, name: string, source: CodeSource, found: Found[], skipped: FindingKey[], notes: string[]): void {
  const { entry } = c;
  const at = shownPath(entry.path);
  const facts = [entry.path, entry.name ?? ""];
  const named = entry.name === undefined || entry.name === "" ? null : entry.name;
  const what = named === null ? "a key code file" : `key code "${named}"`;
  const lines = entry.line === undefined ? {} : { lines: { from: entry.line, to: entry.line } };
  const skip = (...rules: RuleId[]): void => void skipped.push(...rules.map((rule) => ({ rule, target, facts })));
  const add = (rule: (typeof KEY_RULES)[number], title: string, detail: string, line: string, pinned = lines): void => {
    found.push({ rule, target, facts, title, detail, evidence: [{ path: at, ...pinned }, ...(named === null ? [] : [{ fact: `Name: ${named}` }])], line: `"${name}" has ${line}` });
  };
  const missing = named === null ? [] : [KEY_CODE_RULES.nameMissing];
  if (c.status === "file-missing") {
    add(
      KEY_CODE_RULES.fileMissing,
      `${named === null ? "A key code file" : `The file of key code "${named}"`} of "${name}" is gone: ${at}`,
      `The file is not in ${source.label}. Pin the file that took its place, or take this one out.`,
      `key code "${entry.path}", which is not in ${source.label}.`,
      {},
    );
    skip(...missing);
  } else if (c.status === "name-missing") {
    add(
      KEY_CODE_RULES.nameMissing,
      `"${name}" has ${what}, which is not in its file any more`,
      `The file ${at} is still there, but the name is not in it. Pin where it went, or take it out.`,
      `key code "${entry.name}" in "${entry.path}", which is not in the file any more.`,
    );
  } else if (c.status === "outside-paths") {
    add(
      KEY_CODE_RULES.outsidePaths,
      `"${name}" has ${what} outside its code paths: ${at}`,
      "The file is not under the element's code paths any more. Add its folder to the code paths, or take the pin out.",
      `key code "${entry.path}", which is not under its code paths any more.`,
    );
    skip(KEY_CODE_RULES.fileMissing, ...missing);
  } else if (c.status === "not-checked") {
    skip(KEY_CODE_RULES.fileMissing, ...missing);
  } else if (c.status === "moved") {
    notes.push(`"${name}" ${named === null ? `key code "${entry.path}"` : `key code "${named}" in "${entry.path}"`} moved from line ${entry.line ?? "?"} to line ${c.line ?? "?"}.`);
  }
}

// ------------------------------------------------------------------ decisions

const LINK_RULES = ["decision/link-missing", "decision/link-own-folder"] as const satisfies readonly RuleId[];
/** What a decision refers to outside the model. */
const DECISION_RULES = [...LINK_RULES, "decision/assumption-gone"] as const satisfies readonly RuleId[];

const slugOf = (d: Decision): string => d.file.replace(/^\d+-/, "");
/**
 * What stands for a decision in an ID: its file name without its number, which applying a draft can change. Decisions of the same
 * name keep their number, so an acknowledgement of one never counts for another.
 */
function decisionKeys(decisions: readonly Decision[]): (d: Decision) => string {
  const named = new Map<string, number>();
  for (const d of decisions) named.set(slugOf(d), (named.get(slugOf(d)) ?? 0) + 1);
  return (d) => (named.get(slugOf(d)) === 1 ? slugOf(d) : d.file);
}
const decisionFact = (d: Decision): FindingEvidence => ({ fact: `Decision ${d.id}: ${d.title}` });

/** What a decision that cannot be read says is not known, so no acknowledgement about decisions is stale while there is one. */
function unreadDecisions(input: FindingsInput, rules: readonly RuleId[]): NotRun[] {
  if (input.decisionsDir !== undefined && decisionsUnlisted(input.decisionsDir)) return [{ rules, reason: DECISIONS_UNLISTED }];
  const files = input.decisions.flatMap((d) => (d.error === undefined ? [] : [d.file]));
  return files.length ? [{ rules, reason: decisionsUnread(files), restsOn: namingDecisions(files) }] : [];
}

function decisionSubjects(input: FindingsInput, idx: Index): ProducerResult {
  const rules = ["decision/about-gone"] as const;
  const decisionKey = decisionKeys(input.decisions);
  const found = goneSubjects(input.decisions, (id) => idx.elements.has(id) || idx.relationships.has(id)).map(({ decision: d, id, line }): Found => ({
    rule: "decision/about-gone",
    target: PROJECT,
    facts: [decisionKey(d), id],
    title: `Decision ${d.id} is about something that is not in the model`,
    detail: `"${d.title}" is about "${id}", and nothing in the model has that ID any more. Take it out of the decision, or name what took its place.`,
    evidence: [decisionFact(d), { fact: `Not in the model: ${id}` }],
    restsOn: (hides) => hides.decision(d.file) || hides.any([id]),
    line,
  }));
  return { rules, found, notRun: unreadDecisions(input, rules) };
}

/** Expected impacts (`impacts:`) on a characteristic that is not in the list, and those dp cannot read. */
function decisionImpacts(input: FindingsInput): ProducerResult {
  const rules = ["decision/impact-unknown"] as const;
  const decisionKey = decisionKeys(input.decisions);
  const listed = nameFinder(input.characteristics.map((c) => c.name));
  const found = input.decisions.flatMap((d): Found[] => {
    if (d.error !== undefined) return [];
    // The key fact of each, once: the name, or the text that cannot be read. true: it cannot be read.
    const wrong = new Map<string, boolean>();
    if (d.impactsRaw !== undefined) wrong.set(d.impactsRaw, true);
    for (const item of d.impacts) {
      const read = readImpact(item);
      if (!read) wrong.set(item, true);
      else if (listed(read.name) === null) wrong.set(read.name, false);
    }
    return [...wrong].map(([text, unread]): Found => ({
      rule: "decision/impact-unknown",
      target: PROJECT,
      facts: [decisionKey(d), text],
      title: unread ? `Decision ${d.id} has an expected impact that dp cannot read` : `Decision ${d.id} expects a change of "${text}", which is not in the list of characteristics`,
      detail: unread
        ? `"${d.title}" says "${text}" under impacts. Write the characteristic, a colon and the stars from -4 to +4 in steps of 0.25, like Scalability:+1.`
        : `"${d.title}" names "${text}" under impacts, and the list of characteristics has no such name. Use a name of the list, add this one to it, or take it out of the decision.`,
      evidence: [decisionFact(d), { fact: `${unread ? "Cannot be read" : "Not in the list"}: ${text}` }],
      restsOn: namingDecisions([d.file]),
      line: unread ? `Decision ${d.id} has an expected impact that cannot be read ("${text}").` : `Decision ${d.id} expects a change of "${text}", which is not in the list of characteristics.`,
    }));
  });
  return { rules, found, notRun: unreadDecisions(input, rules) };
}

/** Decisions' `code:` links whose file is not in the code, or is in the project's own folders, and cited assumptions that are not in the checklist. */
function decisionReferences(input: FindingsInput): ProducerResult {
  const decisionKey = decisionKeys(input.decisions);
  const found: Found[] = [];
  const skipped: FindingKey[] = [];
  const notRun: NotRun[] = unreadDecisions(input, DECISION_RULES);
  const readable = input.decisions.filter((d) => d.error === undefined);

  const code = codeOf(input);
  if ("problem" in code) notRun.push({ rules: LINK_RULES, reason: code.problem });
  else {
    for (const d of readable) {
      const targets = [...new Set(d.links.filter((l) => l.kind === "code").map((l) => l.target))];
      if (!targets.length) continue;
      const own = targets.filter((t) => cleanRel(t) !== null && code.own(t));
      const missing = missingPaths(
        code.source,
        targets.filter((t) => !own.includes(t)),
      );
      const add = (rule: (typeof LINK_RULES)[number], t: string, title: string, detail: string, line: string): void => {
        const links = d.links
          .filter((l) => l.kind === "code" && l.target === t)
          .map((l): FindingEvidence => ({ path: shownPath(t), ...(l.lines ? { lines: { from: l.lines.from, to: l.lines.to } } : {}) }));
        found.push({
          rule,
          target: PROJECT,
          facts: [decisionKey(d), t],
          title: `Decision ${d.id} ${title}: ${shownPath(t)}`,
          detail,
          evidence: [decisionFact(d), ...links],
          restsOn: namingDecisions([d.file]),
          line: `Decision ${d.id} links to "${t}", ${line}`,
        });
      };
      for (const t of own) {
        const detail = `dp does not open architecture/ or .dp/ as code, so the link in "${d.title}" opens nothing. Link to the code, or attach the file.`;
        add("decision/link-own-folder", t, "links into the project's own folders", detail, `which is in ${OWN_FOLDERS}, so the link opens nothing.`);
        skipped.push({ rule: "decision/link-missing", target: PROJECT, facts: [decisionKey(d), t] });
      }
      for (const t of missing) {
        const detail = `The file is not in ${code.source.label}, so the link in "${d.title}" opens nothing. Correct the link, or take it out.`;
        add("decision/link-missing", t, "links to a file that is not there", detail, `which does not exist in ${code.folder ?? code.source.label}.`);
      }
    }
  }

  const cited = readable.filter((d) => d.assumptions.length);
  if (cited.length) {
    const cannot = (reason: string): void => void notRun.push({ rules: ["decision/assumption-gone"], reason });
    const items = "problem" in input.checklist ? input.checklist : checklistIds(input.checklist.open);
    if ("problem" in items) cannot(items.problem);
    else {
      if (items.unread) cannot("Some files of the checklist cannot be read, so an assumption in one of them looks as if it is gone.");
      for (const d of cited) {
        for (const a of d.assumptions) {
          if (items.ids.has(a)) continue;
          found.push({
            rule: "decision/assumption-gone",
            target: PROJECT,
            facts: [decisionKey(d), a],
            title: `Decision ${d.id} cites an assumption that is not in the checklist`,
            detail: `"${d.title}" rests on the checklist item ${a}, which is not there any more. Take it out of the decision, or cite the item that took its place.`,
            evidence: [decisionFact(d), { fact: `Checklist item: ${a}` }],
            restsOn: namingDecisions([d.file]),
            line: `Decision ${d.id} cites an assumption that is not in the checklist (${a}).`,
          });
        }
      }
    }
  }
  return { rules: DECISION_RULES, found, skipped, notRun };
}

function checklistIds(open: () => Pick<ChecklistStore, "list" | "problems">): OrProblem<{ ids: ReadonlySet<string>; unread: boolean }> {
  try {
    const store = open();
    return { ids: new Set(store.list().map((i) => i.id)), unread: store.problems().length > 0 };
  } catch {
    return { problem: "The checklist cannot be read, so the assumptions that decisions cite were not checked." };
  }
}

// ------------------------------------------------------------------ data access

const DATA_RULES = ["data/sensitive-delete", "data/nobody-creates", "data/not-listed", "data/check-skipped"] as const satisfies readonly RuleId[];

const byName = (a: string, b: string): number => a.localeCompare(b, "en");
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** Holder name, then data name (IDs break ties): the order of the data access findings within each check. */
const byHolderAndData = (a: Pick<AccessColumn, "holderName" | "holderId" | "asset">, b: Pick<AccessColumn, "holderName" | "holderId" | "asset">): number =>
  byName(a.holderName, b.holderName) || byId(a.holderId, b.holderId) || byName(a.asset, b.asset) || byId(a.asset, b.asset);

/**
 * The data access checks (Wave 4), as the Data access page's matrix has it (src/shared/dataAccess.ts `accessCheck`, which reads
 * the same rules without building the whole matrix) and without the hub's catalog, which a check cannot see. In this order, each
 * by holder name, then data name:
 * 1. sensitive data that people can delete, on their own line or through what they can reach: one per data item, naming the
 *    first ACCESS_CHECK_NAMED (5) people in name order, each with their own line or the path, then how many more;
 * 2. data that lines read, update or delete but none creates; not when an entry for it is an old write (its letters were never
 *    chosen), nor when its holder is external or a linked catalog copy (its creators may be outside this model);
 * 3. data a line names that neither end lists (then by the line's name); not when an end is a linked catalog copy (its shared
 *    data is in the hub's catalog).
 * The first check walks the lines from every person, within a budget of steps (ACCESS_CHECK_STEPS, or `maxSteps`): on a model
 * too large for it, it is skipped, and a finding says so with the counts and where to look (a skipped check must not pass as a
 * clean one). The other two read only the entries. Nothing is built when no line names any data, so a large model without data
 * access stays fast.
 */
export function dataAccess(idx: Index, facts: AccessFacts | null = accessFacts(idx)): ProducerResult {
  if (!facts) return { rules: DATA_RULES, found: [] };
  const inSight = peopleInSight(idx, "deletes");
  const { elements, ...m } = facts;
  const nameOf = (id: string): string => m.names.get(id) ?? id;
  const columns = [...m.columns].sort(byHolderAndData);
  const found: Found[] = [];
  const skipped: FindingKey[] = [];
  const notRun: NotRun[] = [];
  const holder = (c: Pick<AccessColumn, "holderId">): ObjectTarget => ({ type: "element", id: c.holderId });

  const deletes = new Map(m.deletes.map((d) => [d.columnKey, d] as const));
  for (const c of columns) {
    const d = deletes.get(c.key);
    if (!d) continue;
    // The surest way first: letters someone chose (the person's own line, then a path), then an old write.
    const who = d.people.map((x) => {
      const where = x.own ? "on their own line" : `can reach, through ${x.example.through.map(nameOf).join(" → ")}`;
      return `${x.name} (${where}${x.legacy ? ", an old write: choose its letters" : ""})`;
    });
    const more = d.count > who.length ? `; and ${d.count - who.length} more` : "";
    const people = new Set(d.people.map((x) => x.id));
    const between = new Set(d.people.flatMap((x) => x.example.through).filter((id) => !people.has(id)));
    found.push({
      rule: "data/sensitive-delete",
      target: holder(c),
      facts: [c.asset],
      title: `${plural(d.count, "person", "people")} can delete the sensitive data "${c.asset}" of "${c.holderName}"`,
      detail: `Who can: ${who.join("; ")}${more}. If they should, acknowledge this and say why; if not, change the letters on the lines.`,
      evidence: [
        ...d.people.map((x) => ({ element: x.id, fact: x.own ? "can delete it, on their own line" : "can delete it, through what they can reach" })),
        ...[...between].map((element) => ({ element, fact: "on the way there" })),
        ...(more ? [{ fact: `and ${d.count - who.length} more people` }] : []),
      ],
      // The people it only counts: the number tells nothing hidden when the part a person sees gives the same.
      restsOn: (hides) => !!more && inSight(hides).get(c.key) !== d.count,
      line: `Sensitive data "${c.asset}" in ${c.holderName} can be deleted by ${d.count === 1 ? "1 person" : `${d.count} people`}: ${who.join("; ")}${more}.`,
    });
  }
  if (m.skipped) {
    const s = m.skipped;
    const size = `${count(s.people)} people, ${count(s.elements)} elements and ${count(s.lines)} lines`;
    notRun.push({ rules: ["data/sensitive-delete"], reason: "The model is too large to check who can delete sensitive data." });
    found.push({
      rule: "data/check-skipped",
      target: PROJECT,
      facts: [],
      title: "Who can delete sensitive data was not checked",
      detail: `The model is too large for the check (${size}). The Data access page still shows every letter: look there for who can reach which data.`,
      evidence: [{ fact: size }, { fact: `The check stops after ${count(s.maxSteps)} steps` }],
      restsOn: resting(idx.elements.keys()),
      line: `The check for sensitive data that people can delete was skipped: the model is too large for it (${size}; following the lines from the people takes more than ${count(s.maxSteps)} steps). Nothing was checked for deletes. The Data access page still shows every letter: look there for who can reach which data.`,
    });
  }

  const used = new Map<string, AccessEntry[]>();
  for (const e of m.entries) {
    const list = used.get(e.columnKey);
    if (list) list.push(e);
    else used.set(e.columnKey, [e]);
  }
  for (const c of columns) {
    // Data neither end lists is the third check's.
    if (c.group === "not-listed") continue;
    // What creates it may be outside this model, or in the other projects of a linked copy: not known here.
    if (c.group !== "listed" || c.holderExternal || c.holderLinked) {
      skipped.push({ rule: "data/nobody-creates", target: holder(c), facts: [c.asset] });
      // Whether it is sensitive is in the catalog, which is not looked at here.
      if (c.group !== "listed") skipped.push({ rule: "data/sensitive-delete", target: holder(c), facts: [c.asset] });
      continue;
    }
    const list = used.get(c.key);
    if (!list || list.some((e) => e.legacy || e.ops.includes("C"))) continue;
    found.push({
      rule: "data/nobody-creates",
      target: holder(c),
      facts: [c.asset],
      title: `Nobody creates "${c.asset}" of "${c.holderName}"`,
      detail: "Lines read, update or delete it, but none creates it. Add the letter C to the line that does, or a line for what fills it.",
      evidence: [
        ...list.slice(0, LISTED).map((e) => ({ element: e.actingId, fact: `${accessWords(e.ops)} it` })),
        ...(list.length > LISTED ? [{ fact: `and ${list.length - LISTED} more lines` }] : []),
      ],
      involved: list.map((e) => e.actingId),
      restsOn: resting(list.map((e) => e.relationshipId)),
      line: `Nobody creates "${c.asset}" of ${c.holderName}: lines read, update or delete it, but none creates it.`,
    });
  }

  const group = new Map(m.columns.map((c) => [c.key, c.group] as const));
  const linked = new Set(elements.filter((e) => e.catalogId).map((e) => e.id));
  const known: AccessEntry[] = [];
  for (const e of m.entries) {
    if (group.get(e.columnKey) === "listed") continue;
    // A linked copy may list it in the catalog, which is not looked at here.
    if (linked.has(e.holderId) || linked.has(e.actingId)) skipped.push({ rule: "data/not-listed", target: { type: "relationship", id: e.relationshipId }, facts: [e.asset] });
    else known.push(e);
  }
  const unlisted = known
    .map((e) => {
      const r = idx.relationships.get(e.relationshipId);
      return { ...e, holderName: nameOf(e.holderId), line: r ? lineName(idx, r) : e.relationshipId };
    })
    .sort((a, b) => byHolderAndData(a, b) || byName(a.line, b.line) || byId(a.relationshipId, b.relationshipId));
  for (const x of unlisted) {
    found.push({
      rule: "data/not-listed",
      target: { type: "relationship", id: x.relationshipId },
      facts: [x.asset],
      title: `The relationship "${x.line}" names data that neither end lists: "${x.asset}"`,
      detail: "Add it to the data of the element that holds it, or take it off the line.",
      evidence: [...new Set([x.holderId, x.actingId])].map((element) => ({ element })),
      line: `Relationship "${x.line}" names the data "${x.asset}", which neither end lists.`,
    });
  }
  return { rules: DATA_RULES, found, skipped, notRun };
}

// ------------------------------------------------------------------ samples

/**
 * One finding per stored sample over SAMPLE_MAX (RUN-01): a relationship's own, a stage's and a flow step's, in that order, each
 * measured as an edit measures it (cleaned: `trimSample`, a flow step's `trimNewlines`). An edit refuses only a new or changed
 * sample, so these were stored by an older dp or by hand; they are kept, and nothing is changed on disk.
 */
export function longSamples(idx: Index, ws: Workspace): ProducerResult {
  const rules = ["sample/too-long"] as const;
  const found: Found[] = [];
  const add = (target: ObjectTarget, facts: string[], of: string, holder: string, n: number, evidence: FindingEvidence[]): void => {
    found.push({
      rule: "sample/too-long",
      target,
      facts,
      title: `The sample of ${of} is too long`,
      detail: `It is ${count(n)} characters, and dp takes ${count(SAMPLE_MAX)} at most. Nothing was changed: shorten it, or acknowledge this and say why it stays.`,
      evidence: [...evidence, { fact: `${count(n)} characters` }],
      line: `${holder}: its sample is ${count(n)} characters; dp takes ${count(SAMPLE_MAX)} at most. Nothing was changed.`,
    });
  };
  for (const [id, r] of idx.relationships) {
    const target: ObjectTarget = { type: "relationship", id };
    const own = trimSample(str(r.properties?.[EXAMPLE_KEY]));
    if (own.length > SAMPLE_MAX) add(target, ["sample"], `the relationship "${lineName(idx, r)}"`, `Relationship "${lineName(idx, r)}"`, own.length, endsAsEvidence(idx, r));
    for (const st of getJson<unknown>(r, STAGES_KEY)) {
      if (!isObj(st) || typeof st.example !== "string") continue;
      const text = trimSample(st.example);
      if (text.length <= SAMPLE_MAX) continue;
      const [stage, name] = [str(st.name) || str(st.id), lineName(idx, r)];
      // The stage's ID, or its name when a hand-edited stage has none, as for a stage that names an element that is gone.
      add(target, ["stage", str(st.id) || str(st.name)], `stage "${stage}" of "${name}"`, `Relationship "${name}", stage "${stage}"`, text.length, [
        { fact: `Stage: ${stage}` },
        ...endsAsEvidence(idx, r),
      ]);
    }
  }
  for (const s of stepSamples(ws)) {
    const text = trimNewlines(s.example);
    if (text.length <= SAMPLE_MAX) continue;
    const r = idx.relationships.get(s.relationshipId);
    add({ type: "diagram", id: s.key }, ["step", sha1(text)], `step ${s.step} of the flow "${s.flow}"`, `Flow "${s.flow}", step ${s.step}`, text.length, [
      { fact: `Flow: ${s.flow}, step ${s.step}` },
      ...(r ? endsAsEvidence(idx, r) : []),
    ]);
  }
  return { rules, found };
}

// ------------------------------------------------------------------ attachments

const FILE_RULES = ["attachment/unused", "attachment/store-near-cap", "attachment/missing"] as const satisfies readonly RuleId[];

/** Unused stored files named in full in `dp check`'s line, then counted. */
const UNUSED_SHOWN = 3;
/** Missing files `dp check` gives a line each, then counts; places named per missing file. */
const MISSING_SHOWN = 10;
const PLACES_SHOWN = 3;

const mb = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
/** Where a stored file is, relative to the project. The type is not known of a file only a Markdown text refers to. */
const storedAt = (hash: string, type: AttachmentType | undefined): string => `architecture/attachments/${hash}${type ? `.${ATTACHMENT_TYPE_INFO[type].ext}` : ""}`;

const unusedLine: LineGroup<AttachmentFile> = {
  lines(unused) {
    const shown = unused.slice(0, UNUSED_SHOWN).map((f) => `${f.hash} (${f.type}, ${f.size} bytes)`);
    const more = unused.length > UNUSED_SHOWN ? `, and ${unused.length - UNUSED_SHOWN} more` : "";
    const n = unused.length === 1 ? "1 stored attachment is" : `${unused.length} stored attachments are`;
    const them = unused.length === 1 ? "it" : "them";
    return [
      `${n} not used by anything (the main model, a draft, a comment or a reference note): ${shown.join(", ")}${more}. Someone who holds \`edit\` can remove ${them} (POST /api/attachments/remove-unused removes every file nothing uses), or delete ${them} from architecture/attachments/.`,
    ];
  },
};

/** The first MISSING_SHOWN - 1 lines, then how many more; all of them when that says no less. */
const missingLines: LineGroup<string> = {
  lines: (open) =>
    open.length > MISSING_SHOWN ? [...open.slice(0, MISSING_SHOWN - 1), `${open.length - (MISSING_SHOWN - 1)} more attached files are not in architecture/attachments/ either.`] : [...open],
};

/** The stored files nothing uses, a store near its cap, and the files something refers to that are not stored. Read only: nothing is written. */
function storedFiles(input: FindingsInput): ProducerResult {
  if ("problem" in input.attachments) return nothing(FILE_RULES, input.attachments.problem);
  const { store, refs } = input.attachments;
  // What only hidden things use, how many files there are and how much they take is of the whole project.
  const storeRules = hasRule(input.hidden) ? { problem: HIDDEN_NOT_CHECKED } : input.attachments.storeRules;
  const found: Found[] = [];
  const skipped: FindingKey[] = [];
  const notRun: NotRun[] = [];
  const files = store.list();
  if (storeRules) notRun.push({ rules: ["attachment/unused", "attachment/store-near-cap"], reason: storeRules.problem });
  if (!store.readable())
    notRun.push({ rules: ["attachment/unused", "attachment/store-near-cap"], reason: "architecture/attachments/ is not a folder dp can list, so it does not know which files are stored." });
  const src: OrProblem<RefSources> = input.index ? input.attachments.sources : { problem: SHARED_ID };
  let kept: ReadonlySet<string> = new Set();
  if ("problem" in src) notRun.push({ rules: ["attachment/unused", "attachment/missing"], reason: src.problem });
  else {
    if (src.comments.problems().length || src.reference.problems().length) {
      notRun.push({ rules: ["attachment/unused", "attachment/missing"], reason: "Some comments or reference notes cannot be read, so dp does not know every stored file they use." });
    }
    kept = keptHashes(src);
    for (const f of storeRules ? [] : files) {
      if (kept.has(f.hash)) continue;
      const key: FindingKey = { rule: "attachment/unused", target: PROJECT, facts: [f.hash] };
      // A file uploaded in the last day may be waiting for a save, and a clone gives every file a new time.
      if (store.inGrace(f.hash)) skipped.push(key);
      else {
        const what = `${ATTACHMENT_TYPE_INFO[f.type].label}, ${count(f.size)} bytes`;
        found.push({
          ...key,
          title: `Nothing uses a stored file (${what})`,
          detail: "No model, draft, comment or reference note refers to it. Someone with the permission edit can remove it, or delete it from architecture/attachments/.",
          evidence: [{ path: storedAt(f.hash, f.type), fact: what }],
          line: inGroup(unusedLine, { hash: f.hash, type: f.type, size: f.size }),
        });
      }
    }
  }
  const total = store.totalBytes();
  if (!storeRules && nearCap(total)) {
    found.push({
      rule: "attachment/store-near-cap",
      target: PROJECT,
      facts: [],
      title: `The stored files take ${mb(total)} of the ${mb(MAX_PROJECT_BYTES)} a project may hold`,
      detail: "They are kept in the git repository, which makes it heavy to clone and pull. Remove files nothing uses, or files no longer needed.",
      evidence: [{ path: "architecture/attachments", fact: plural(files.length, "stored file", "stored files") }],
      line: `The stored attachments take ${mb(total)}, at or above 80% of the ${mb(MAX_PROJECT_BYTES)} a project may hold. They are kept in the git repository, which makes it heavy to clone and pull: remove files nothing uses, or files no longer needed.`,
    });
  }
  if (!("problem" in src)) {
    const held = new Set(files.map((f) => f.hash));
    const missing = new Map<string, RefUse[]>();
    for (const r of refs(src)) {
      if (held.has(r.hash)) continue;
      const uses = missing.get(r.hash);
      if (uses) uses.push(r);
      else missing.set(r.hash, [r]);
    }
    for (const [hash, uses] of missing) found.push(missingFile(hash, uses));
    // Named only by something that cannot be read, or by a version that is not looked at here: not known to be gone.
    for (const hash of kept) if (!held.has(hash) && !missing.has(hash)) skipped.push({ rule: "attachment/missing", target: PROJECT, facts: [hash] });
  }
  return { rules: FILE_RULES, found, skipped, notRun };
}

const told = (what: string | undefined, hidden: (what: string) => boolean): boolean => what !== undefined && hidden(what);

/** The finding about a file that is referred to but not stored, naming where it is referred to. */
function missingFile(hash: string, uses: readonly RefUse[]): Found {
  /** Where it is referred to, once each, with the elements each place names. */
  const places = new Map<string, Set<string>>();
  for (const u of uses) {
    const named = places.get(u.where) ?? new Set<string>();
    for (const e of u.elements) named.add(e);
    places.set(u.where, named);
  }
  const attached = uses.find((u) => u.name);
  const more = places.size > PLACES_SHOWN ? ` and ${places.size - PLACES_SHOWN} more` : "";
  const where = `${[...places.keys()].slice(0, PLACES_SHOWN).join("; ")}${more} ${places.size === 1 ? "refers" : "refer"} to it. Attach the file again, or take it off there.`;
  const notHere = "is not in architecture/attachments/ (not pulled yet, or removed by hand), but";
  const about = attached
    ? [`"${attached.name}"`, ...(attached.type ? [ATTACHMENT_TYPE_INFO[attached.type].label] : []), ...(attached.size === undefined ? [] : [`${count(attached.size)} bytes`])].join(", ")
    : null;
  return {
    rule: "attachment/missing",
    target: PROJECT,
    facts: [hash],
    title: attached ? `The attached file "${attached.name}" is not stored` : `An attached file is not stored (${hash.slice(0, 12)})`,
    detail: `It ${notHere} ${where}`,
    evidence: [
      { path: storedAt(hash, attached?.type), ...(about === null ? {} : { fact: about }) },
      ...[...places]
        .slice(0, LISTED)
        .flatMap(([fact, [first, ...others]]): FindingEvidence[] => (first === undefined ? [{ fact }] : [{ element: first, fact }, ...others.map((element) => ({ element }))])),
      ...(places.size > LISTED ? [{ fact: `and ${places.size - LISTED} more places` }] : []),
    ],
    involved: [...places.values()].flatMap((named) => [...named]),
    restsOn: (hides) => uses.some((u) => told(u.decision, hides.decision) || told(u.view, hides.diagram) || told(u.line, (id) => hides.any([id])) || told(u.note, hides.note)),
    line: inGroup(missingLines, `The attached file ${attached ? `"${attached.name}" (${hash})` : hash} ${notHere} ${where}`),
  };
}
