/**
 * Reports for the command line and CI (Stage C3): `dp check` (problems in the model, its drafts
 * and its code mapping) and `dp diff` (what changed between two versions, as Markdown for a pull
 * request comment, or JSON).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checklistPath, ChecklistStore } from "./checklist.js";
import { diskCodeOf } from "./codeFiles.js";
import { contractsResponse, type ContractsFound } from "./contracts.js";
import { ownFolderTest } from "./codeView.js";
import { keyCodeListText } from "./keyCode.js";
import { computeFindings, dataAccess, longSamples, type ComputedFindings, type FindingsInput } from "./findingChecks.js";
import { checkLines, lineName, linesOf, targetText, unknownSettings } from "./findings.js";
import { Drafts } from "./drafts.js";
import type { Snapshot } from "./diff.js";
import { buildIndex, type Index } from "./modelEdits.js";
import type { Workspace } from "./workspace.js";
import { AttachmentStore, attachmentsPath } from "./attachments.js";
import { projectRefs, REFS_UNREADABLE, type RefSources } from "./attachmentRefs.js";
import { CommentStore, commentsPath, targetNamesIn, targetsIn } from "./comments.js";
import { ReferenceStore, referencePath } from "./reference.js";
import { usedRoles } from "./roles.js";
import { accessFacts, firstNames } from "./rules/context.js";
import { readRules } from "./rules/settings.js";
import type { Project } from "./project.js";
import { ratingsChangeText } from "../shared/characteristics.js";
import { fileChangeWords } from "../shared/codeChangeWords.js";
import { conditionText } from "../shared/conditions.js";
import { CONSUMERS_CUT, contractListText } from "../shared/contractText.js";
import { accessListText } from "../shared/dataAccess.js";
import { markdownCell } from "../shared/text.js";
import { CHOSEN_RULES, DEFAULT_PRESETS, isRuleId, presetDef, RULE_IDS, ruleDef, ruleState, ruleTitle, type PresetId, type RuleId, type RulesSettings } from "../shared/rules.js";
import type {
  AttachmentRef,
  ChangeSet,
  CommentCounts,
  CommentDiffCounts,
  CommentThread,
  Condition,
  ConsumersToTell,
  ContractRef,
  ContractsResponse,
  DataAccess,
  FieldChange,
  Finding,
  FindingSeverity,
  FindingsResponse,
  ObjectChange,
  StaleAcknowledgement,
  WhoToTell,
} from "../shared/types.js";

export interface CheckResult {
  /** The problems of the model and its drafts, then one line per finding of a rule that a team made a "Problem". */
  errors: string[];
  /** The first part of `errors`: the problems of the model and its drafts alone, for a caller that shows the findings apart. */
  modelErrors: string[];
  /** One line per warning that is not acknowledged; several findings of one kind may share a line (stored files nothing uses, elements with no description). */
  warnings: string[];
  /** Notes that never fail `dp check` (not even with `--strict`): suggestions, stale acknowledgements and what only this computer can tell. */
  infos: string[];
  /** What the lines stand for, the acknowledged ones included (src/core/findingChecks.ts), in the order of the checks. */
  findings: Finding[];
  /** How many findings are acknowledged, whatever their severity: they have no line, and a warning among them does not fail `--strict`. */
  acknowledged: number;
  /** Acknowledgements whose finding is gone (an info line each). */
  stale: StaleAcknowledgement[];
  /** Checks that did not run, or not on everything, and why. */
  notChecked: FindingsResponse["notChecked"];
  /** Comment counts (information only); set only when `CheckOptions.comments` asked for them. */
  comments?: CommentCounts;
}

export interface CheckOptions {
  /**
   * Look on this computer for the files of decisions' `local:` links (an info line for each one that is not there). Only
   * the CLI asks for it: a server never looks at paths outside the project for a request.
   */
  localLinks?: boolean;
  /** Count the comment threads (`CheckResult.comments`, and an info line when there are any or some could not be read). Only `dp check` asks. */
  comments?: boolean;
  /** Say "the code folder" in the lines instead of its absolute path: for text that leaves this computer (BMO's prompts). */
  noFolderPath?: boolean;
  /** Warn when there is no code folder to check against, with the reason: nothing that is mapped to code was checked then. Only `dp check` asks. */
  saysNoCode?: boolean;
  /**
   * Check the key code of every element (`dp.code.key`, COD-15) against this code, through this gate (the caller builds it:
   * `projectCodeGate` in src/assistant/fileGate.ts; core never imports the assistant). Absent: no key-code lines at all (the
   * home page card calls `checkProject` without one). `{problem}`: why there is no gate; one info line
   * says key code was not checked (only when some element has key code).
   */
  keyCode?: FindingsInput["keyCode"];
  /** Read contract files through this gate; left out: through the one for key code, which is the same. */
  contracts?: FindingsInput["contracts"];
  /** Why no box is expected to have a line: for a hub's shared catalog (`CATALOG_NO_LINES` in src/core/rules/c4.ts). */
  noLinesExpected?: string;
  /** Presets to run besides those the project has on, for this check only. A rule the team switched off stays off. */
  presets?: readonly PresetId[];
  /** Rules to leave out of this check, as if they were switched off: for a caller that says the same by itself. */
  leaveOut?: readonly RuleId[];
  /** Rules whose findings get no line in `errors`, `warnings` and `infos`: for a caller that words them itself, from `findings`. */
  noLines?: readonly RuleId[];
}

/** `~/x` with the home folder; an absolute path as it is. */
const expandHome = (p: string): string => (p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p);

/** The rules of a project as this check runs them; the project's own settings are not changed. */
function rulesFor(main: Project, { presets = [], leaveOut = [] }: CheckOptions): RulesSettings {
  const own = readRules(main.sidecar);
  return {
    presets: [...new Set([...own.presets, ...presets])],
    overrides: { ...own.overrides, ...Object.fromEntries(leaveOut.map((rule) => [rule, { ...own.overrides[rule], off: true }])) },
  };
}

/** What the project's settings keep out of this check, so that a check with less in it never looks like a clean one. */
function quietedLines(main: Project, { presets }: CheckOptions): string[] {
  const own = rulesFor(main, { presets });
  const quoted = (titles: readonly string[]) => firstNames(titles.map((t) => `"${t}"`));
  const changed = RULE_IDS.filter((r) => own.overrides[r]).map((r) => ({ title: ruleDef(r).title, usual: ruleDef(r).severity, ...ruleState(own, r) }));
  const off = [...DEFAULT_PRESETS.filter((p) => !own.presets.includes(p)).map((p) => presetDef(p).title), ...changed.filter((r) => r.why === "switched-off").map((r) => r.title)];
  const lower = changed.filter((r) => r.on && SERIOUS.indexOf(r.severity) > SERIOUS.indexOf(r.usual)).map((r) => r.title);
  return [...(off.length ? [`Switched off in this project: ${quoted(off)}.`] : []), ...(lower.length ? [`Less serious in this project than dP's own setting: ${quoted(lower)}.`] : [])];
}

/** From the most serious to the least. */
const SERIOUS: readonly FindingSeverity[] = ["error", "warning", "info"];

/**
 * The model problems that fail `dp check`: broken rules of the main model and of every draft, and drafts that cannot be read. Nothing
 * else is checked: a finding a team made a "Problem" is not one of these, so it never keeps an import level from being marked final.
 */
export function projectErrors(main: Project, drafts = new Drafts(main)): string[] {
  const errors = [...main.loadErrors];
  for (const d of drafts.list()) {
    try {
      for (const e of drafts.get(d.id).loadErrors) errors.push(`Draft "${d.title}": ${e}`);
    } catch (e) {
      errors.push(`Draft "${d.title}" cannot be read: ${(e as Error).message}`);
    }
  }
  return errors;
}

/**
 * What `dp check` says: the errors of the main model and every draft (`projectErrors`), and the findings of the main model
 * (src/core/findingChecks.ts) as lines, without those a person acknowledged. Which rules run, and whether a finding is an error,
 * a warning or a note, is what the project's rules say (MOD-20). The checks behind the warnings, in the order of
 * their lines: code paths that are hidden, in the project's own folders or missing, with each element's key code; decisions
 * about objects no longer in the model; source files no component maps (once the code was scanned); data access; samples over
 * the cap; decisions' links and assumptions; attachments; and the rules of src/core/rules/, one line for all the empty fields of
 * a kind.
 *
 * The findings that are errors by dp's own table (broken connections) are model problems already, so they have no line of their own.
 *
 * The info lines, in order: presets and rules of the project's settings that this dp does not know; those it switched off or made less serious; key code that moved, and key code and contract files that were not checked; no role of an accepted roles file holds `attach`; with
 * `localLinks`, `local:` links whose file is not on this computer; the findings that are only suggestions (a stage that names
 * an element that is gone, bottleneck candidates); what a rule of a preset somebody switched on could not judge; stale acknowledgements; and with `comments` the comment counts, always last.
 */
export function checkProject(main: Project, opts: CheckOptions = {}): CheckResult {
  const drafts = new Drafts(main);
  const modelErrors = projectErrors(main, drafts);
  let index: Index | null = null;
  try {
    index = buildIndex(main.workspace);
  } catch {
    /* duplicate IDs: already an error */
  }
  let comments: CommentStore | null = null;
  try {
    comments = new CommentStore(commentsPath(main.root), { readOnly: true });
  } catch {
    /* comments that cannot be read: their own checks report them */
  }
  const source = diskCodeOf(main);
  const rules = rulesFor(main, opts);
  const run = computeFindings({
    workspace: main.workspace,
    decisions: main.decisions,
    decisionsDir: main.decisionsDir,
    index,
    rules,
    tagGroups: main.sidecar.tagGroups,
    characteristics: main.sidecar.characteristics,
    code: { source, own: ownFolderTest(main, source), folder: opts.noFolderPath ? undefined : (main.codeRoot ?? undefined) },
    keyCode: opts.keyCode,
    contracts: opts.contracts ?? opts.keyCode,
    noLinesExpected: opts.noLinesExpected,
    scan: { root: main.root },
    attachments: { store: new AttachmentStore(attachmentsPath(main.root), { readOnly: true }), sources: refSourcesOf(main, drafts, comments), refs: projectRefs },
    checklist: { open: () => new ChecklistStore(checklistPath(main.root), { readOnly: true }) },
    review: { root: main.root, modelDir: main.dir, draftIds: drafts.ids() },
  });
  const lines = (severity: FindingSeverity): string[] => checkLines(opts.noLines ? run.items.filter((i) => !opts.noLines?.some((r) => r === i.finding.rule)) : run.items, severity);
  const infos = [
    ...unknownSettings(rules).map((n) => n.reason),
    ...quietedLines(main, opts),
    ...run.notes,
    ...attachRoleInfos(main),
    ...(opts.localLinks ? localLinkInfos(main) : []),
    ...lines("info"),
    ...notCheckedLines(run),
    ...staleLines(main.workspace, index, run),
  ];
  const result: CheckResult = {
    errors: [...modelErrors, ...lines("error")],
    modelErrors,
    warnings: [...(opts.saysNoCode && source.off !== undefined ? [`No code: ${source.off}`] : []), ...lines("warning")],
    infos,
    findings: run.items.map((i) => i.finding),
    acknowledged: run.items.filter((i) => i.finding.acknowledged).length,
    stale: run.stale,
    notChecked: run.notChecked,
  };
  if (!opts.comments) return result;
  const counts = commentCounts(main, drafts, comments);
  const line = commentsLine(counts);
  if (line) infos.push(line);
  return { ...result, comments: counts };
}

/**
 * The contracts of the main model as `dp contracts` shows them, from the same run of the checks as the server's list: the findings about
 * them with the project's rules and acknowledgements. Nothing else is checked. `code`: where the contract files are read, or why not.
 */
export function contractsReport(main: Project, index: Index, code: FindingsInput["contracts"]): { response: ContractsResponse; found: ContractsFound | null } {
  const notHere = { problem: "Not looked at here." };
  const run = computeFindings({
    workspace: main.workspace,
    decisions: main.decisions,
    index,
    rules: readRules(main.sidecar),
    tagGroups: main.sidecar.tagGroups,
    characteristics: main.sidecar.characteristics,
    code: notHere,
    contracts: code,
    scan: notHere,
    attachments: notHere,
    checklist: notHere,
    review: notHere,
  });
  return { response: contractsResponse({ index, run }), found: run.contracts };
}

/** What may refer to a stored file, read from the disk (a running server has its own stores), or why it cannot be read. */
export function refSourcesOf(main: Project, drafts: Drafts, comments: CommentStore | null): RefSources | { problem: string } {
  try {
    if (comments) return { project: main, drafts, comments, reference: new ReferenceStore(referencePath(main.root), "project", { readOnly: true }), nameOf: targetNamesIn(main.workspace) };
  } catch {
    /* reference notes that cannot be read, or duplicate IDs: their own checks report them */
  }
  return { problem: REFS_UNREADABLE };
}

/**
 * An info line for each thing that a rule of a preset could not judge: somebody switched that preset on to know about it, so no line at
 * all would read as "nothing found". What dp's own rules could not check is on the Findings page and in `--json`, as it always was.
 */
const notCheckedLines = (run: ComputedFindings): string[] =>
  run.notChecked.flatMap(({ rules, reason }) => {
    const asked = rules.filter((r): r is RuleId => isRuleId(r) && CHOSEN_RULES.includes(r));
    return asked.length ? [`Not checked, ${firstNames(asked.map((r) => `"${ruleDef(r).title}"`))}: ${reason}`] : [];
  });

/** One info line per acknowledgement that stands for no finding: it is gone, or it is about something else. */
const staleLines = (ws: Workspace, idx: Index | null, run: ComputedFindings): string[] =>
  idx ? run.stale.map((s) => `The acknowledgement of "${ruleTitle(s.rule)}" on ${targetText(ws, idx, s.target)} is stale: it stands for no finding dP has now. Clear it on the Findings page.`) : [];

/** An info line when the project has accepted roles and none of them may attach files. */
function attachRoleInfos(main: Project): string[] {
  const roles = usedRoles(main.root);
  if (roles.source !== "accepted" || roles.problem || roles.roles.some((r) => r.permissions.includes("attach"))) return [];
  return ["No role in this project holds `attach`, so nobody can attach files. A person with `people.manage` can add it to a role on the People and permissions page."];
}

/** The comment counts of `dp check`: threads by status, those about objects the main model does not have (and which of them a draft has), and thread files that could not be read. */
function commentCounts(main: Project, drafts: Drafts, store: CommentStore | null): CommentCounts {
  const counts: CommentCounts = { open: 0, resolved: 0, notInMain: 0, inDraftOnly: 0, unreadable: 0 };
  if (!store) return counts;
  counts.unreadable = store.problems().length;
  const threads = store.list();
  let inMain: (t: CommentThread["target"]) => boolean = () => true;
  try {
    inMain = targetsIn(main.workspace);
  } catch {
    /* duplicate IDs in the main model: already an error; every thread is then counted as present */
  }
  const draftHas = new Map<string, (t: CommentThread["target"]) => boolean>();
  let draftIds: string[] | null = null;
  const inSomeDraft = (t: CommentThread["target"]): boolean => {
    draftIds ??= drafts.ids();
    for (const id of draftIds) {
      let has = draftHas.get(id);
      if (!has) {
        try {
          has = targetsIn(drafts.get(id).workspace);
        } catch {
          has = () => false; // a draft that cannot be read is already reported
        }
        draftHas.set(id, has);
      }
      if (has(t)) return true;
    }
    return false;
  };
  for (const t of threads) {
    if (t.status === "resolved") counts.resolved++;
    else counts.open++;
    if (!inMain(t.target)) {
      counts.notInMain++;
      if (inSomeDraft(t.target)) counts.inDraftOnly++;
    }
  }
  return counts;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The info line of `dp check` for comments, or null when there are no threads and no unreadable files. */
export function commentsLine(c: CommentCounts): string | null {
  if (c.open + c.resolved + c.unreadable === 0) return null;
  let line = `Comments: ${plural(c.open, "open thread", "open threads")}, ${c.resolved} resolved`;
  if (c.notInMain > 0) {
    line += `; ${c.notInMain === 1 ? "1 about an object" : `${c.notInMain} about objects`} not in the main model`;
    if (c.inDraftOnly > 0) line += ` (${c.inDraftOnly} still in a draft)`;
  }
  if (c.unreadable > 0) line += `; ${plural(c.unreadable, "comment file", "comment files")} could not be read`;
  return `${line}.`;
}

/** What `dp diff` counts between the threads of two versions: new threads, and new replies (every reply of a new thread counts). */
export function commentDiffCounts(before: CommentThread[], after: CommentThread[]): CommentDiffCounts {
  const was = new Map(before.map((t) => [t.id, new Set(t.replies.map((r) => r.id))]));
  let newThreads = 0;
  let newReplies = 0;
  for (const t of after) {
    const old = was.get(t.id);
    if (!old) newThreads++;
    for (const r of t.replies) if (!old?.has(r.id)) newReplies++;
  }
  return { newThreads, newReplies };
}

/** The Markdown line of `dp diff` for comments, or null when nothing is new. `c` null: git could not read the comments. */
function commentDiffLine(c: CommentDiffCounts | null, baseLabel: string): string | null {
  if (c === null) return "Comments: not counted (git could not read the comment files).";
  const parts = [c.newThreads > 0 ? plural(c.newThreads, "new thread", "new threads") : "", c.newReplies > 0 ? plural(c.newReplies, "new reply", "new replies") : ""].filter(Boolean);
  return parts.length ? `Comments: ${parts.join(", ")} since ${baseLabel}.` : null;
}

/** The sample warnings of `dp check` (`longSamples` in findingChecks.ts), acknowledged or not. */
export const longSampleWarnings = (idx: Index, ws: Workspace): string[] => linesOf(longSamples(idx, ws).found);

/** The data access warnings of `dp check` (`dataAccessChecks`). */
export function dataAccessWarnings(idx: Index, opts: { maxSteps?: number } = {}): string[] {
  return dataAccessChecks(idx, opts).warnings;
}

/** The data access checks of `dp check` (`dataAccess` in findingChecks.ts) as lines, acknowledged or not. They have no info lines. */
export function dataAccessChecks(idx: Index, opts: { maxSteps?: number } = {}): { warnings: string[]; infos: string[] } {
  return { warnings: linesOf(dataAccess(idx, accessFacts(idx, opts)).found), infos: [] };
}

/** Decisions' `local:` links whose file is not on this computer (CLI only: it looks at paths outside the project). */
function localLinkInfos(main: Project): string[] {
  const out: string[] = [];
  for (const d of main.decisions) {
    if (d.error !== undefined) continue;
    for (const t of new Set(d.links.filter((l) => l.kind === "local").map((l) => l.target))) {
      if (!fs.existsSync(expandHome(t))) out.push(`Decision ${d.id} links to ${t}, which is not on this computer.`);
    }
  }
  return out;
}

// ------------------------------------------------------------------ dp diff

const SIGN: Record<string, string> = { added: "Added", changed: "Changed", removed: "Removed" };
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const KIND: Record<string, string> = { person: "Person", softwareSystem: "Software system", container: "Container", component: "Component" };

/** Text for one Markdown table cell, at most `max` characters of it. Every kind of line break is a space: one would end the row. */
function cell(v: unknown, max = 300): string {
  const s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  return markdownCell(s, max);
}

function fields(c: ObjectChange): string {
  return c.fields.map((f) => f.label).join(", ");
}

/** What a field was and is, for two table cells: ratings in words, only the rows that differ; the others each on their own. */
function fieldValues(f: FieldChange): [before: unknown, after: unknown] {
  if (f.field !== "characteristics") return [fieldValue(f, f.before), fieldValue(f, f.after)];
  const { before, after } = ratingsChangeText(f.before, f.after);
  return [before, after];
}

/** A field's value for a table cell: attachments by their names. */
function fieldValue(f: FieldChange, v: unknown): unknown {
  if (f.field === "condition") return v ? conditionText(v as Condition) : "none";
  if (f.field === "keyCode") return Array.isArray(v) && v.length ? keyCodeListText(v) : "none";
  if (f.field === "dataAccess") return Array.isArray(v) && v.length ? accessListText(v as DataAccess[]) : "none";
  if (f.field === "contracts") return contractListText(Array.isArray(v) ? (v as ContractRef[]) : []);
  if (f.field !== "attachments" || !Array.isArray(v)) return v;
  return v.length ? (v as AttachmentRef[]).map((a) => a.name).join(", ") : "none";
}

/** The section "Consumers to tell": who (the element and its relationship), of what and why, and how many dp cannot tell of; none when there is nothing to say. */
function consumerLines({ consumersToTell: rows = [], consumersCut }: WhoToTell, before: Index, after: Index): string[] {
  if (!rows.length && !consumersCut) return [];
  const line = (id: string): string => {
    const [idx, r] = after.relationships.has(id) ? [after, after.relationships.get(id)] : [before, before.relationships.get(id)];
    return r ? lineName(idx, r) : id;
  };
  const who = (row: ConsumersToTell): string => row.consumers.map((c) => `${c.name} (${line(c.relationshipId)})`).join(", ") || "not known";
  return [
    "### Consumers to tell",
    "",
    ...(rows.length ? ["| Producer | What changed | Why | Consumers (relationship) | dP cannot tell |", "|---|---|---|---|---|"] : []),
    ...rows.map(
      (r) =>
        `| ${cell(r.producer)} | ${cell(r.what)} | ${cell(r.why, Infinity)} | ${cell(who(r), Infinity)} | ${r.cannotTell ? plural(r.cannotTell, "more relationship", "more relationships") : ""} |`,
    ),
    ...(rows.length ? [""] : []),
    ...(consumersCut ? [CONSUMERS_CUT, ""] : []),
  ];
}

/** A sticky note's changed fields; "Stuck to" with its before and after (a note freed from a deleted box: "Stuck to: Payments → the diagram"). */
function fieldText(c: ObjectChange): string {
  return c.fields.map((f) => (f.field === "on" ? `${f.label}: ${String(f.before)} → ${String(f.after)}` : f.label)).join(", ");
}

/** The changed fields of a setting; of a preset or a rule (kind "rules") with before and after, since that is all there is to see of it. */
function settingText(c: ObjectChange): string {
  if (c.kind !== "rules") return fields(c);
  return c.fields.map((f) => (f.field === "other" ? f.label : `${f.label}: ${String(f.before)} → ${String(f.after)}`)).join("; ");
}

/** An acknowledgement's reason for a table cell: before and after when it changed; the other fields that changed when it did not. */
function ackReason(c: ObjectChange): string {
  const f = c.fields.find((x) => x.field === "reason");
  if (!f) return `(the same reason; changed: ${fields(c)})`;
  return c.change === "changed" ? `${String(f.before)} → ${String(f.after)}` : String(f.after ?? f.before);
}

/** When something of a contract was checked, for a table cell; of a mark made again also what else differs. Who checked it is not in the text. */
function markText(c: ObjectChange): string {
  return c.fields.map((f) => (f.field !== "date" ? f.label : c.change === "changed" ? `${f.label}: ${String(f.before)} → ${String(f.after)}` : String(f.after ?? f.before))).join(", ");
}

/**
 * The change set as Markdown, for a pull request comment. `comments`: what `dp diff` counted of the comment threads (a line
 * after the summary when something is new), null when git could not read them (a line that says so); left out: no line.
 * `consumers`: who should hear of the changes (consumersOfChange.ts), which can be somebody also when the model is the same and only a
 * contract file differs.
 */
export function diffMarkdown(cs: ChangeSet, before: Snapshot, after: Snapshot, baseLabel: string, headLabel: string, comments?: CommentDiffCounts | null, consumers: WhoToTell = {}): string {
  const ia = buildIndex(before.workspace);
  const ib = buildIndex(after.workspace);
  const toTell = consumerLines(consumers, ia, ib);
  const s = cs.summary;
  const out: string[] = ["## Architecture changes", "", `Compared ${baseLabel} with ${headLabel}.`, ""];
  const commentLine = comments === undefined ? null : commentDiffLine(comments, baseLabel);
  if (s.added + s.changed + s.removed === 0 && !cs.code.length) {
    out.push(s.layout ? `No model changes (${s.layout} layout change${s.layout === 1 ? "" : "s"} only).` : "No architecture changes.");
    if (commentLine) out.push("", commentLine);
    if (toTell.length) out.push("", ...toTell);
    return out.join("\n").trimEnd() + "\n";
  }
  out.push(
    `**${s.added} added · ${s.changed} changed · ${s.removed} removed**${s.code ? ` · ${s.code} code file${s.code === 1 ? "" : "s"}` : ""}${s.layout ? ` (and ${s.layout} layout change${s.layout === 1 ? "" : "s"})` : ""}`,
    "",
  );
  if (commentLine) out.push(commentLine, "");

  const where = (id: string, removed: boolean) => {
    const idx = removed ? ia : ib;
    const p = idx.parentOf(id);
    return p ? (idx.elements.get(p)?.name ?? p) : "";
  };
  if (cs.elements.length) {
    out.push("### Elements", "", "| Change | Type | Name | In | What changed |", "|---|---|---|---|---|");
    for (const c of cs.elements) {
      out.push(`| ${SIGN[c.change]} | ${cell(KIND[c.kind] ?? c.kind)} | ${cell(c.name)} | ${cell(where(c.id, c.change === "removed"))} | ${cell(fields(c))} |`);
    }
    out.push("");
  }
  if (cs.relationships.length) {
    out.push("### Relationships", "", "| Change | Relationship | What changed |", "|---|---|---|");
    for (const c of cs.relationships) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fields(c))} |`);
    out.push("");
  }
  if (cs.flows.length) {
    out.push("### Flows", "", "| Change | Flow | What changed |", "|---|---|---|");
    for (const c of cs.flows) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fields(c))} |`);
    out.push("");
  }
  if (cs.decisions.length) {
    out.push("### Decisions", "", "| Change | Decision | What changed |", "|---|---|---|");
    for (const c of cs.decisions) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fields(c))} |`);
    out.push("");
  }
  const roles = cs.settings.filter((c) => c.kind === "role");
  const diagrams = cs.settings.filter((c) => c.kind === "diagram");
  const settings = cs.settings.filter((c) => c.kind !== "role" && c.kind !== "diagram");
  if (roles.length) {
    out.push("### Roles", "", "Role definitions (`architecture/roles.json`): a changed file takes effect only once it is accepted.", "", "| Change | Role |", "|---|---|");
    for (const c of roles) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} |`);
    out.push("");
  }
  if (diagrams.length) {
    out.push("### Diagrams", "", "| Change | Diagram | What changed |", "|---|---|---|");
    for (const c of diagrams) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fields(c))} |`);
    out.push("");
  }
  if (cs.stickies.length) {
    out.push("### Sticky notes", "", "| Change | Sticky note | What changed |", "|---|---|---|");
    for (const c of cs.stickies) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fieldText(c))} |`);
    out.push("");
  }
  if (cs.acks.length) {
    // The whole reason, so nothing a reviewer should read is cut. Who acknowledged is not in the text: it also goes to BMO (the task that sums up a draft).
    out.push("### Acknowledgements", "", "| Change | Finding and object | Reason |", "|---|---|---|");
    for (const c of cs.acks) out.push(`| ${SIGN[c.change]} | ${cell(c.name.replace(/^Acknowledgement of /, ""))} | ${cell(ackReason(c), Infinity)} |`);
    out.push("");
  }
  if (cs.marks.length) {
    out.push("### Contracts marked as checked", "", "| Change | Contract and relationship | Checked on |", "|---|---|---|");
    for (const c of cs.marks) out.push(`| ${SIGN[c.change]} | ${cell(c.name.replace(/^Contract check of /, ""))} | ${cell(markText(c))} |`);
    out.push("");
  }
  if (settings.length) {
    out.push("### Settings", "", "| Change | Setting | What changed |", "|---|---|---|");
    // A list of words can be longer than a cell usually is; cut, the value after the change would be the part that is missing.
    for (const c of settings) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(settingText(c), c.kind === "rules" ? Infinity : undefined)} |`);
    out.push("");
  }
  if (cs.code.length) {
    out.push("### Code", "", "Files behind objects mapped to code (`dp.code.paths`).", "", "| Object | File | Change |", "|---|---|---|");
    for (const c of cs.code) for (const f of c.files) out.push(`| ${cell(c.ownerName)} | \`${cell(f.path)}\` | ${capital(fileChangeWords(f))} |`);
    const imports = cs.code.flatMap((c) => c.imports.map((i) => ({ ...i, owner: c.ownerName })));
    if (imports.length) {
      out.push("", "| Object | Import | Change |", "|---|---|---|");
      for (const i of imports) out.push(`| ${cell(i.owner)} | \`${cell(i.from)}\` → \`${cell(i.to)}\` | ${SIGN[i.change]} |`);
    }
    out.push("");
  }
  // Field details for changed elements and relationships, collapsed.
  const detailed = [...cs.elements, ...cs.relationships].filter((c) => c.change === "changed" && c.fields.some((f) => f.field !== "other"));
  if (detailed.length) {
    out.push("<details><summary>Before and after</summary>", "", "| Object | Field | Before | After |", "|---|---|---|---|");
    for (const c of detailed) {
      for (const f of c.fields) {
        if (f.field === "other") continue;
        const [before, after] = fieldValues(f);
        out.push(`| ${cell(c.name)} | ${cell(f.label)} | ${cell(before)} | ${cell(after)} |`);
      }
    }
    out.push("", "</details>", "");
  }
  out.push(...toTell);
  return out.join("\n");
}
