/**
 * The score of BMO's evaluation (Wave 30): what dp can check about one answer to one case, never its wording. A case
 * (`eval.ts`) names the facts a good answer cites, the unknowns it lists and the refs it must not touch; this file
 * scores one reply against them and sums the scores into a report.
 *
 * Per output:
 * - text: the citation check that ran in the task's `validate` (`citations.ts`): cites accepted, forged (pointing at
 *   something not sent), misquoted, malformed; statements held back; an expected fact counts as cited when an accepted
 *   cite points at it (`citeKeys`); a forbidden ref is hit by any cite that names it, accepted or not;
 * - import file: each object and relationship gets its review level (`reviewLevel`, as an import draft's review computes
 *   it): unverified items count as held back; evidence that passes the file, scan-fact or typed-note check is accepted, one
 *   that fails is forged; `model:` facts are the ids the file proposes, `file:` and `fact:` facts the evidence that passed;
 * - decision: the ids in `affects` (read from the JSON even when `validate` refuses it); one not in the draft is forged.
 * Expected unknowns are found by whole-term match of any of their terms in BMO's unknowns (an import file's
 * `questions`), letter case ignored (`mentionsTerm`): approximate, as the report says.
 *
 * A reply is complete when text came back and its JSON can be read; text that cannot be read counts as cut off or not
 * JSON. `full` is every check passing; there is no weighted total. The report holds no time, usage, temporary path or
 * person, so the same answers give the same bytes (`reportJson`, `reportMarkdown`).
 */

import { cleanRel } from "../core/codeFiles.js";
import { buildIndex, CODE_KEY, getJson } from "../core/modelEdits.js";
import { readIntake } from "../import/intake.js";
import { reviewLevel, type ReviewSubject } from "../import/review.js";
import { parseImportFile } from "../import/schema.js";
import type { BmoCheckedCite, ImportEvidence, ImportFile } from "../shared/types.js";
import { citeFailure, citeKeys, mentionsTerm } from "./citations.js";
import type { BuiltCase, EvalFixture } from "./eval.js";
import { intakeText, PROMPT_VERSION } from "./prompts.js";
import type { Destination } from "./runTask.js";
import { extractJson, type DescribeInput, type ImportLevelInput, type TaskResult } from "./tasks.js";

/** The canned answers a case may ship: a good one, and bad ones that each change one thing (the scorer's own test). */
export const CANNED_KINDS = ["good", "forged-cite", "missing-fact", "missing-unknown", "truncated", "cut-off"] as const;
export type CannedKind = (typeof CANNED_KINDS)[number];
export type AnswerKind = "model" | CannedKind;

/**
 * complete: text came back and its JSON can be read. not-json: text came back that cannot be read (cut off or not JSON).
 * cut-off: the backend said it stopped at the output limit. no-answer: nothing to read (no handoff result, one written for
 * another prompt, a provider that declined). error: another backend failure. not-run: the run stopped before this case.
 */
export type ReplyStatus = "complete" | "not-json" | "cut-off" | "no-answer" | "error" | "not-run";

export interface Reply {
  status: ReplyStatus;
  /** The text the backend returned. */
  raw?: string;
  /** The task's check of it. */
  result?: TaskResult;
  /** The model that answered, when the backend says so. */
  model?: string;
  /** Why there is no answer (no-answer, cut-off, error). */
  error?: string;
}

export interface CaseScore {
  /** `<task>/<id>`. */
  case: string;
  answer: AnswerKind;
  template: string;
  promptHash: string;
  packHash: string | null;
  /** The label of the run, else the model that answered, else the destination's; canned answers: `canned:<kind>`. */
  model: string;
  reply: ReplyStatus;
  valid: boolean;
  /** The task's check: its first 10 problems, as "pointer: message". */
  errors: string[];
  /** text: statements; import file: objects and relationships (held back = unverified); decision: 1 (shown when valid). */
  items: { total: number; shown: number; heldBack: number };
  cites: { accepted: number; forged: number; misquoted: number; malformed: number };
  facts: { cited: string[]; missed: string[] };
  /** The ids of the expected unknowns listed and missed (whole-term match: approximate). */
  unknowns: { listed: string[]; missed: string[]; approximate: true };
  /** The forbidden refs the answer touched. */
  forbidden: string[];
  full: boolean;
  /** What the score was computed from, for a person reading the report (statements held back, item levels, affects). */
  detail: unknown;
}

export interface Tally {
  rows: number;
  full: number;
  complete: number;
  facts: { cited: number; expected: number };
  unknowns: { listed: number; expected: number };
  cites: { accepted: number; forged: number };
  items: { heldBack: number; total: number };
}

export interface Summary {
  total: Tally;
  byTask: Record<string, Tally>;
  byModel: Record<string, Tally>;
}

export interface EvalReport {
  format: 1;
  promptVersion: string;
  cases: "demo/bmo-eval";
  budgetTokens: number;
  destination: Destination;
  label: string | null;
  combinedHash: string | null;
  rows: CaseScore[];
  summary: Summary;
}

const MAX_ERRORS = 10;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** The JSON of a reply, or undefined when it cannot be read. */
function parsed(raw: string | undefined): unknown {
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(extractJson(raw)) as unknown;
  } catch {
    return undefined;
  }
}

/** Whether a reply's text can be read as JSON (what makes it complete). */
export const readsAsJson = (raw: string): boolean => parsed(raw) !== undefined;

const unknownsListed = (b: BuiltCase, entries: string[]): string[] => b.c.expect.unknowns.filter((u) => u.terms.some((t) => entries.some((e) => mentionsTerm(e, t)))).map((u) => u.id);

interface Parts {
  items: CaseScore["items"];
  cites: CaseScore["cites"];
  hits: Set<string>;
  touched: Set<string>;
  entries: string[];
  detail: unknown;
}

const noCites = (): CaseScore["cites"] => ({ accepted: 0, forged: 0, misquoted: 0, malformed: 0 });

function textParts(reply: Reply): Parts {
  const out: Parts = { items: { total: 0, shown: 0, heldBack: 0 }, cites: noCites(), hits: new Set(), touched: new Set(), entries: [], detail: null };
  const r = reply.result;
  if (r?.ok && r.output === "text") {
    const a = r.answer;
    out.items = { total: a.counts.total, shown: a.shown.length, heldBack: a.heldBack.length };
    const all = [...a.shown, ...a.heldBack].sort((x, y) => x.index - y.index);
    for (const s of all)
      for (const c of s.cites) {
        const keys = citeKeys(c);
        for (const k of keys) out.touched.add(k);
        const why = citeFailure(c);
        if (why === null) {
          out.cites.accepted++;
          for (const k of keys) out.hits.add(k);
        } else out.cites[why]++;
      }
    out.entries = a.unknowns;
    out.detail = {
      statements: all.map((s) => ({ index: s.index, status: s.status, cites: s.cites.map((c: BmoCheckedCite) => ({ keys: citeKeys(c), ok: c.ok, ...(c.problem ? { problem: c.problem } : {}) })) })),
    };
  } else {
    // Refused by the check: no statement is checked, but the questions back can still be read.
    const v = parsed(reply.raw);
    out.entries = isRecord(v) ? strings(v.unknowns) : [];
  }
  return out;
}

/** The relationship key an import file entry stands for: its explicit id, else `<source>--<target>`. */
const relKey = (r: ImportFile["relationships"][number]): string => r.id ?? `${r.source}--${r.target}`;

function importParts(b: BuiltCase, fx: EvalFixture, reply: Reply): Parts {
  const out: Parts = { items: { total: 0, shown: 0, heldBack: 0 }, cites: noCites(), hits: new Set(), touched: new Set(), entries: [], detail: null };
  const r = reply.result;
  // The file as written, even when the task's check refused it (what it proposes is still scored).
  const file = r?.ok && r.output === "import-file" ? r.file : reply.raw !== undefined && readsAsJson(reply.raw) ? parseImportFile(extractJson(reply.raw)).file : null;
  if (!file) return out;
  const code = b.env.view.code;
  const idx = buildIndex(b.env.view.src.workspace);
  const nameOf = (id: string) => idx.elements.get(id)?.name ?? file.objects.find((o) => o.id === id)?.name;
  const typed = typedText(b, fx);
  // As an import draft's review sees an item: an object or relationship the model already has keeps its code paths.
  const withModelPaths = (own: string[] | undefined, el: Parameters<typeof getJson>[0] | undefined): string[] => [
    ...new Set([...(own ?? []), ...(el ? getJson<string>(el, CODE_KEY).map(String) : [])]),
  ];
  const subjects: { key: string; s: ReviewSubject }[] = [
    ...file.objects.map((o) => ({ key: o.id, s: { kind: "object" as const, id: o.id, name: o.name, evidence: o.evidence ?? [], codePaths: withModelPaths(o.codePaths, idx.elements.get(o.id)) } })),
    ...file.relationships.map((x) => ({
      key: relKey(x),
      s: {
        kind: "relationship" as const,
        id: relKey(x),
        name: x.description,
        names: [x.source, x.target].flatMap((e) => [e, nameOf(e) ?? ""]).filter(Boolean),
        evidence: x.evidence ?? [],
        codePaths: withModelPaths(x.codePaths, idx.relationships.get(relKey(x))),
      },
    })),
  ];
  const levels: { key: string; level: string }[] = [];
  for (const { key, s } of subjects) {
    out.touched.add(`model:${key}`);
    out.hits.add(`model:${key}`);
    const { level } = reviewLevel(s, fx.evidence, code, typed);
    levels.push({ key, level });
    out.items.total++;
    if (level === "unverified") out.items.heldBack++;
    else out.items.shown++;
    // Each piece of evidence alone: the one check it is about (the item's code paths stay: a scan fact is about the item by them).
    for (const e of s.evidence) {
      const ref = evidenceRef(e);
      if (ref) out.touched.add(ref);
      const rule = e.kind === "file" ? "file-exists" : e.kind === "scan" ? "scan-fact" : "user-note";
      const one = reviewLevel({ ...s, evidence: [e] }, fx.evidence, code, typed).checks.find((c) => c.rule === rule);
      if (!one) continue; // a scan fact with no scan results to check it against: neither accepted nor forged
      if (one.ok) {
        out.cites.accepted++;
        if (ref) out.hits.add(ref);
      } else out.cites.forged++;
    }
  }
  out.entries = file.questions ?? [];
  out.detail = { items: levels };
  return out;
}

const evidenceRef = (e: ImportEvidence): string | null => (e.kind === "file" ? `file:${cleanRel(e.path) ?? e.path}` : e.kind === "scan" ? `fact:${e.fact}` : null);

/** Text a person typed that the fixture holds: the intake, the feedback, the description (what a `user` note is found in). */
function typedText(b: BuiltCase, fx: EvalFixture): string[] {
  const out = [intakeText(readIntake(fx.root).intake)];
  const inputs = b.plan.inputs as Partial<ImportLevelInput & DescribeInput>;
  if (typeof inputs.text === "string") out.push(inputs.text);
  for (const n of inputs.feedback ?? []) out.push(n.text);
  return out;
}

function decisionParts(b: BuiltCase, reply: Reply): Parts {
  const out: Parts = { items: { total: 1, shown: 0, heldBack: 0 }, cites: noCites(), hits: new Set(), touched: new Set(), entries: [], detail: null };
  const r = reply.result;
  if (r?.ok) out.items.shown = 1;
  const v = parsed(reply.raw);
  const affects = r?.ok && r.output === "decision" ? r.decision.affects : isRecord(v) ? strings(v.affects) : [];
  const idx = buildIndex(b.env.view.src.workspace);
  for (const a of affects) {
    out.touched.add(`model:${a}`);
    if (idx.elements.has(a) || idx.relationships.has(a)) {
      out.cites.accepted++;
      out.hits.add(`model:${a}`);
    } else out.cites.forged++;
  }
  out.detail = { affects };
  return out;
}

/** Score one reply to one case. `fx`: the fixture the case was built in (scan results, intake). */
export function scoreCase(b: BuiltCase, fx: EvalFixture, reply: Reply, answer: AnswerKind): CaseScore {
  const output = b.plan.task.output;
  const complete = reply.status === "complete";
  const valid = reply.result?.ok === true;
  const parts = !complete ? null : output === "text" ? textParts(reply) : output === "import-file" ? importParts(b, fx, reply) : decisionParts(b, reply);
  const hits = parts?.hits ?? new Set<string>();
  const touched = parts?.touched ?? new Set<string>();
  const facts = { cited: b.c.expect.facts.filter((f) => hits.has(f)), missed: b.c.expect.facts.filter((f) => !hits.has(f)) };
  const listed = unknownsListed(b, parts?.entries ?? []);
  const unknowns = { listed, missed: b.c.expect.unknowns.map((u) => u.id).filter((id) => !listed.includes(id)), approximate: true as const };
  const forbidden = b.c.expect.forbidden.filter((f) => touched.has(f));
  const items = parts?.items ?? { total: 0, shown: 0, heldBack: 0 };
  const cites = parts?.cites ?? noCites();
  const errors = reply.result && !reply.result.ok ? reply.result.errors.slice(0, MAX_ERRORS).map((e) => `${e.pointer || "(whole answer)"}: ${e.message}`) : reply.error ? [reply.error] : [];
  return {
    case: b.c.key,
    answer,
    template: b.prompt.template,
    promptHash: b.prompt.hash,
    packHash: output === "text" ? b.prompt.pack.info.hash : null,
    model: answer === "model" ? (reply.model ?? "model") : `canned:${answer}`,
    reply: reply.status,
    valid,
    errors,
    items,
    cites,
    facts,
    unknowns,
    forbidden,
    full: complete && valid && !facts.missed.length && !unknowns.missed.length && cites.forged === 0 && !forbidden.length && items.heldBack === 0,
    detail: parts?.detail ?? null,
  };
}

/**
 * Whether the scorer found what a canned answer is made to show: null when it did, else why not. The good answer scores
 * full; each bad one fails its own check while the others stay as for the good one. A forged cite may make the answer
 * refused (a decision's `affects` naming an id that is not in the draft), so validity is not asked of it.
 */
export function cannedVerdict(kind: CannedKind, s: CaseScore): string | null {
  const ok = {
    complete: s.reply === "complete",
    valid: s.valid,
    facts: !s.facts.missed.length,
    unknowns: !s.unknowns.missed.length,
    cites: s.cites.forged === 0 && !s.forbidden.length,
    held: s.items.heldBack === 0,
  };
  const want = (cond: boolean, why: string) => (cond ? null : why);
  const others = (skip: keyof typeof ok, why: string): string | null => {
    const bad = (Object.keys(ok) as (keyof typeof ok)[]).filter((k) => k !== skip && !(skip === "cites" && (k === "held" || k === "valid")) && !ok[k]);
    return bad.length ? `${why}, but also: ${bad.join(", ")}` : null;
  };
  switch (kind) {
    case "good":
      return want(
        s.full,
        `the good answer does not score full (${
          Object.entries(ok)
            .filter(([, v]) => !v)
            .map(([k]) => k)
            .join(", ") || "?"
        })`,
      );
    case "forged-cite":
      return want(!ok.cites, "no forged cite or forbidden ref was found") ?? others("cites", "the forged cite was found");
    case "missing-fact":
      return want(!ok.facts, "no expected fact is missed") ?? others("facts", "the missed fact was found");
    case "missing-unknown":
      return want(!ok.unknowns, "no expected unknown is missed") ?? others("unknowns", "the missed unknown was found");
    case "truncated":
      return want(s.reply === "not-json", `the reply is ${s.reply}, not not-json`);
    case "cut-off":
      return want(s.reply === "cut-off", `the reply is ${s.reply}, not cut-off`);
  }
}

// ------------------------------------------------------------------ the report

const ANSWER_ORDER: AnswerKind[] = ["model", ...CANNED_KINDS];

const emptyTally = (): Tally => ({
  rows: 0,
  full: 0,
  complete: 0,
  facts: { cited: 0, expected: 0 },
  unknowns: { listed: 0, expected: 0 },
  cites: { accepted: 0, forged: 0 },
  items: { heldBack: 0, total: 0 },
});

function add(t: Tally, s: CaseScore): void {
  t.rows++;
  if (s.full) t.full++;
  if (s.reply === "complete") t.complete++;
  t.facts.cited += s.facts.cited.length;
  t.facts.expected += s.facts.cited.length + s.facts.missed.length;
  t.unknowns.listed += s.unknowns.listed.length;
  t.unknowns.expected += s.unknowns.listed.length + s.unknowns.missed.length;
  t.cites.accepted += s.cites.accepted;
  t.cites.forged += s.cites.forged;
  t.items.heldBack += s.items.heldBack;
  t.items.total += s.items.total;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Rows in a fixed order: by case, then the model's answer and the canned kinds in CANNED_KINDS order. */
export const sortRows = (rows: CaseScore[]): CaseScore[] => [...rows].sort((a, b) => byText(a.case, b.case) || ANSWER_ORDER.indexOf(a.answer) - ANSWER_ORDER.indexOf(b.answer));

/** The totals, per task and per model. */
export function summarize(rows: CaseScore[]): Summary {
  const total = emptyTally();
  const byTask: Record<string, Tally> = {};
  const byModel: Record<string, Tally> = {};
  for (const s of sortRows(rows)) {
    add(total, s);
    add((byTask[s.case.split("/")[0]!] ??= emptyTally()), s);
    add((byModel[s.model] ??= emptyTally()), s);
  }
  const sorted = (o: Record<string, Tally>) =>
    Object.fromEntries(
      Object.keys(o)
        .sort(byText)
        .map((k) => [k, o[k]!]),
    );
  return { total, byTask: sorted(byTask), byModel: sorted(byModel) };
}

/** A report from scored rows. */
export function makeReport(o: { destination: Destination; label: string | null; combinedHash: string | null; budgetTokens: number; rows: CaseScore[] }): EvalReport {
  const rows = sortRows(o.rows);
  return {
    format: 1,
    promptVersion: PROMPT_VERSION,
    cases: "demo/bmo-eval",
    budgetTokens: o.budgetTokens,
    destination: o.destination,
    label: o.label,
    combinedHash: o.combinedHash,
    rows,
    summary: summarize(rows),
  };
}

function rowJson(s: CaseScore): Record<string, unknown> {
  return {
    case: s.case,
    answer: s.answer,
    template: s.template,
    promptHash: s.promptHash,
    packHash: s.packHash,
    model: s.model,
    reply: s.reply,
    valid: s.valid,
    errors: s.errors,
    items: { total: s.items.total, shown: s.items.shown, heldBack: s.items.heldBack },
    cites: { accepted: s.cites.accepted, forged: s.cites.forged, misquoted: s.cites.misquoted, malformed: s.cites.malformed },
    facts: { cited: s.facts.cited, missed: s.facts.missed },
    unknowns: { listed: s.unknowns.listed, missed: s.unknowns.missed, approximate: true },
    forbidden: s.forbidden,
    full: s.full,
    detail: s.detail,
  };
}

const tallyJson = (t: Tally) => ({
  rows: t.rows,
  full: t.full,
  complete: t.complete,
  facts: { cited: t.facts.cited, expected: t.facts.expected },
  unknowns: { listed: t.unknowns.listed, expected: t.unknowns.expected },
  cites: { accepted: t.cites.accepted, forged: t.cites.forged },
  items: { heldBack: t.items.heldBack, total: t.items.total },
});

/** The report as JSON, in one fixed key order (the same answers give the same bytes). */
export function reportJson(r: EvalReport): string {
  const rows = sortRows(r.rows);
  const s = summarize(rows);
  const map = (o: Record<string, Tally>) => Object.fromEntries(Object.entries(o).map(([k, t]) => [k, tallyJson(t)]));
  const out = {
    format: r.format,
    promptVersion: r.promptVersion,
    cases: r.cases,
    budgetTokens: r.budgetTokens,
    destination: { provider: r.destination.provider, model: r.destination.model, host: r.destination.host },
    label: r.label,
    combinedHash: r.combinedHash,
    rows: rows.map(rowJson),
    summary: { total: tallyJson(s.total), byTask: map(s.byTask), byModel: map(s.byModel) },
  };
  return JSON.stringify(out, null, 2) + "\n";
}

const frac = (a: number, b: number): string => `${a}/${b}`;
const cell = (s: string): string => s.replace(/\|/g, "\\|").replace(/\s+/g, " ");

function tallyRow(name: string, t: Tally): string {
  return `| ${cell(name)} | ${t.rows} | ${t.full} | ${t.complete} | ${frac(t.facts.cited, t.facts.expected)} | ${frac(t.unknowns.listed, t.unknowns.expected)} | ${t.cites.accepted} | ${t.cites.forged} | ${frac(t.items.heldBack, t.items.total)} |`;
}

/** The report as a Markdown summary (what the terminal shows; a person may copy it into a review file). */
export function reportMarkdown(r: EvalReport): string {
  const rows = sortRows(r.rows);
  const s = summarize(rows);
  const d = r.destination;
  const out = [
    "# BMO evaluation",
    "",
    `Prompt ${r.promptVersion}, cases from ${r.cases}, budget ${r.budgetTokens} tokens. Destination: ${d.provider ?? "(none)"}${d.model ? ` ${d.model}` : ""}${d.host ? ` at ${d.host}` : ""}.${r.label ? ` Label: ${r.label}.` : ""}`,
    ...(r.combinedHash ? [`Combined hash: ${r.combinedHash}`] : []),
    "",
    "Scored only on what dp can check: cites, expected facts, expected unknowns (whole-term match, approximate), forbidden refs, whether the reply was complete.",
    "",
    "| Case | Answer | Reply | Valid | Facts | Unknowns | Cites ok | Forged | Held back | Full |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(
      (x) =>
        `| ${cell(x.case)} | ${cell(x.answer === "model" ? x.model : x.answer)} | ${x.reply} | ${x.valid ? "yes" : "no"} | ${frac(x.facts.cited.length, x.facts.cited.length + x.facts.missed.length)} | ${frac(
          x.unknowns.listed.length,
          x.unknowns.listed.length + x.unknowns.missed.length,
        )} | ${x.cites.accepted} | ${x.cites.forged}${x.forbidden.length ? ` (+${x.forbidden.length} forbidden)` : ""} | ${frac(x.items.heldBack, x.items.total)} | ${x.full ? "yes" : "no"} |`,
    ),
    "",
    "| Total | Rows | Full | Complete | Facts | Unknowns | Cites ok | Forged | Held back |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    tallyRow("all", s.total),
    ...Object.entries(s.byTask).map(([k, t]) => tallyRow(`task ${k}`, t)),
    ...Object.entries(s.byModel).map(([k, t]) => tallyRow(`model ${k}`, t)),
  ];
  const missed = rows.filter((x) => !x.full);
  if (missed.length) {
    out.push("", "## What was missed");
    for (const x of missed) {
      const parts =
        x.reply !== "complete"
          ? [`reply ${x.reply}${x.errors.length ? `: ${x.errors[0]}` : ""}`]
          : [
              ...(x.facts.missed.length ? [`facts not cited: ${x.facts.missed.join(", ")}`] : []),
              ...(x.unknowns.missed.length ? [`unknowns not listed: ${x.unknowns.missed.join(", ")}`] : []),
              ...(x.forbidden.length ? [`forbidden refs touched: ${x.forbidden.join(", ")}`] : []),
              ...(x.cites.forged ? [`forged cites: ${x.cites.forged}`] : []),
              ...(x.items.heldBack ? [`held back: ${x.items.heldBack} of ${x.items.total}`] : []),
              ...(x.errors.length ? [`problems: ${x.errors.slice(0, 3).join("; ")}`] : []),
            ];
      out.push(`- ${x.case} (${x.answer === "model" ? x.model : x.answer}): ${cell(parts.join("; "))}`);
    }
  }
  return out.join("\n") + "\n";
}
