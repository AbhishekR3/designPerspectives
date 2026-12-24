/**
 * Imports and labels in parts (Wave 33, COD-16): a level (C2, or C3 of one container) or a list of relationships to label that is
 * too large for one prompt is asked in several, and dp puts the answers together into one draft (`mergeParts`), with no LLM.
 * This file has what a level is split by and what one part of it is told; `turns.ts` has the loop that makes the parts.
 *
 * - **Units.** The candidates of the readiness analysis (`analyse`), without the ignored ones and those rejected in the interview: at C2 `c2:<name>`, with its facts,
 *   the files these name and the files under its folders; at C3 `c3:<folder>`, with the files whose closest component folder it is.
 *   For labels the relationships. What belongs to no unit (a README at the top, a config file, other files of the container) is
 *   the `rest`: it goes with one part, the first. What only ignored candidates have goes nowhere.
 * - **Core.** What a part must hold: the facts of its units, the import lines that touch them, the files behind the facts, the
 *   entry points (the CORE_ENTRIES shallowest of a unit) and at C3 the first CORE_FILES files of each folder. The other files only
 *   fill what room is left, so leaving them out is no reason to split.
 * - **What a part is told of the others** (`other-parts`): what the parts before it proposed, and the candidates that have no object
 *   yet, by their candidate ID. A relationship with one of these names the ID as its end; `resolver` finds the object it became.
 * - **What an answer is checked against** (`checkedOn`): a copy of the main model with the merged answers of the parts before it
 *   applied, and a stand-in for each candidate the prompt listed. It is never stored.
 *
 * Sizes are estimated from what the scan wrote down (nothing is read for a hint). Deterministic: same model, scan and answers, same
 * parts and same blocks.
 */

import path from "node:path";
import { cleanRel, type CodeSource } from "../core/codeFiles.js";
import { buildIndex, ModelError, slugify } from "../core/modelEdits.js";
import { joinLines, trimSlashes } from "../core/util.js";
import type { Workspace } from "../core/workspace.js";
import { analyse, defaultState, related, snapshotModel, type Candidate, type ModelObject, type ModelSnapshot } from "../import/analysis.js";
import { checkImport, KIND_OF, type ModelView } from "../import/checks.js";
import { applyImport } from "../import/importer.js";
import { evidenceIndex, push, type SharedCode } from "../import/interviewGround.js";
import { emptyLedger } from "../import/lastImport.js";
import { mergeParts, type MergeOn, type MergePart } from "../import/mergeParts.js";
import { sourceDetail } from "../import/scan.js";
import { pointer } from "../import/schema.js";
import type { BmoPartProposal, BmoSplitHint, FieldError, ImportEvidence, ImportFile, ImportObject, ImportRelationship, KeyCodeEntry } from "../shared/types.js";
import { estimateTokens } from "./backend.js";
import { DIGEST_FILE_BYTES, ENTRY, factLine, type DigestScope } from "./codeExcerpts.js";
import { leftOutLines } from "./contextPack.js";
import type { LevelSetup } from "./importTasks.js";
import { labelText, unlabelledRelationships, type LabelCandidate } from "./modelText.js";
import { TEMPLATES } from "./prompts.js";
import type { PartSelector, Planned } from "./runTask.js";
import type { Size } from "./turns.js";
import { digestLeftOut, sizeRefusal, type Covered, type ImportLevelInput, type ImportPartText } from "./tasks.js";

const posix = path.posix;
/** The folder of a path, "" at the top. "/" is the top too: a path of a changed evidence file can be absolute, and a walk up has to end. */
const dirOf = (rel: string): string => {
  const d = posix.dirname(rel);
  return d === "." || /^\/+$/.test(d) ? "" : d;
};
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Entry points of one unit that count as its core. */
const CORE_ENTRIES = 5;
/** C3: files of one component folder that count as its core besides its entry points. */
const CORE_FILES = 3;
/** Tokens of the answer one candidate takes, and one relationship to label. */
const REPLY_CANDIDATE = 300;
const REPLY_LABEL = 120;
/** A longer candidate ID cannot be an end of a relationship (schema.ts), so it is not listed; nor is one that is not one line. */
const MAX_REF = 200;

/** What a request can be split by. */
export interface ImportUnits {
  by: "candidates" | "relationships";
  /** In the order the parts take them. */
  units: Covered[];
  level?: LevelUnits;
  labels?: LabelCandidate[];
}

// ------------------------------------------------------------------ the candidates of a level and what belongs to them

/** What the units of a level are found from. */
export type UnitSetup = Pick<LevelSetup, "level" | "evidence" | "intake" | "ignore" | "rejected" | "container">;

/** The candidates of a level, matched against a model: at C3 only the container's. */
function candidatesOf(s: UnitSetup, model: ModelSnapshot, ignore: readonly string[]): Candidate[] {
  const inside = inContainer(s);
  const facts = s.evidence.facts.filter((f) => f.level === s.level && inside(f.path));
  const levels = analyse({ ...s.evidence, facts }, model, s.intake, { ...defaultState(), ignore: [...ignore] }).levels;
  return [...new Map(levels.find((l) => l.level === s.level)!.items.map((c) => [c.id, c])).values()].sort((a, b) => cmp(a.id, b.id));
}

/** At C3 the paths under the container's code paths, as the digest reads them; else every path. */
function inContainer({ level, container }: UnitSetup): (rel: string) => boolean {
  if (level !== "c3") return () => true;
  const roots = (container?.codePaths ?? []).map(trimSlashes).map((p) => (p === "." ? "" : p));
  return (rel) => roots.some((r) => r === "" || rel === r || rel.startsWith(`${r}/`));
}

/** Whose a file or a fact is: units of the level, nobody's (the rest), or only an ignored candidate's. */
type Owner = readonly string[] | "rest" | "ignored";

/** What a unit is measured by. */
interface UnitSize {
  /** Its facts as the digest lists them. */
  facts: number;
  /** The files it must hold, best first. */
  core: string[];
}

export class LevelUnits<S extends UnitSetup = LevelSetup> {
  readonly setup: S;
  /** By folder, then by ID: one service often gives two candidates (its package and its Dockerfile), which belong in one part. */
  readonly units: Covered[];
  /** The folders of each candidate, ignored ones too. */
  readonly folders = new Map<string, string[]>();
  readonly #names = new Map<string, string>();
  readonly #ignored: ReadonlySet<string>;
  readonly #byFact = new Map<string, string>();
  readonly #byFile = new Map<string, Set<string>>();
  readonly #byFolder = new Map<string, Set<string>>();
  /** The folders that hold a candidate's own code, and the candidates of such a folder. */
  readonly #code = new Map<string, string[]>();
  readonly #byCode = new Map<string, Set<string>>();
  /** The candidates that only run something: all their facts are of a compose file or the like. */
  readonly #deployed = new Set<string>();
  /** At C2 the lines of each file that name a candidate, in order. */
  readonly #lines = new Map<string, { line: number; id: string }[]>();
  /** The known product each candidate runs ("PostgreSQL"), for those that alone run it. */
  readonly #products = new Map<string, string>();
  readonly #owners = new Map<string, Owner>();
  #sizes: Map<string, UnitSize> | null = null;
  #bytes: Map<string, number> | null = null;
  #shared: readonly SharedCode[] | null = null;

  constructor(setup: S) {
    this.setup = setup;
    const all = candidatesOf(setup, { elements: [], relationships: [] }, [...setup.ignore, ...setup.rejected]);
    this.#ignored = new Set(all.filter((c) => c.status === "ignored").map((c) => c.id));
    const add = (m: Map<string, Set<string>>, k: string, id: string) => m.set(k, (m.get(k) ?? new Set()).add(id));
    const paths = new Map(setup.evidence.facts.map((f) => [f.id, f.path]));
    for (const c of all) {
      for (const id of c.factIds) this.#byFact.set(id, c.id);
      if (setup.level !== "c3") for (const p of c.factIds.map((id) => paths.get(id)!)) add(this.#byFile, p, c.id);
      const dirs = setup.level === "c3" ? c.paths : [...new Set(c.paths.map(dirOf))].filter(Boolean);
      this.folders.set(c.id, dirs);
      this.#names.set(c.id, c.name);
      for (const d of dirs) add(this.#byFolder, d, c.id);
    }
    const facts = new Map(setup.evidence.facts.map((f) => [f.id, f]));
    const runs = new Map<string, Set<string>>();
    for (const c of all) {
      const own = c.factIds.map((id) => facts.get(id)!);
      const code = setup.level === "c3" ? c.paths : [...new Set(own.filter((f) => !DEPLOYED.has(f.kind)).map((f) => dirOf(f.path)))].filter(Boolean);
      this.#code.set(c.id, code);
      if (own.length && own.every((f) => DEPLOYED.has(f.kind))) this.#deployed.add(c.id);
      for (const d of code) add(this.#byCode, d, c.id);
      if (setup.level === "c3") continue;
      for (const f of own) {
        this.#lines.set(f.path, [...(this.#lines.get(f.path) ?? []), { line: f.line ?? 0, id: c.id }]);
        if (f.system) add(runs, slugify(f.system), c.id);
      }
    }
    for (const list of this.#lines.values()) list.sort((a, b) => a.line - b.line || cmp(a.id, b.id));
    for (const [product, ids] of runs) if (ids.size === 1) this.#products.set([...ids][0]!, product);
    const first = (c: Candidate) => this.folders.get(c.id)![0] ?? "";
    this.units = all
      .filter((c) => !this.#ignored.has(c.id))
      .sort((a, b) => cmp(first(a), first(b)) || cmp(a.id, b.id))
      .map((c) => ({ id: c.id, name: c.name }));
  }

  /**
   * The folders with a candidate's code: at C3 the folder it is, at C2 those of its package, its Dockerfile, or the file that names
   * its function or script (several can share one). The folder of a file that only says how something runs (a compose file) is not
   * where its code is.
   */
  codeFolders(id: string): readonly string[] {
    return this.#code.get(id) ?? [];
  }

  /** Whether a candidate has code of its own, also at the top, where it has no folder: it is more than a name in a compose file. */
  hasCode(id: string): boolean {
    return !this.#deployed.has(id);
  }

  /** The folders that say which object a candidate became: those it alone has, and the one it is named after (a Dockerfile's). */
  ownFolders(id: string): string[] {
    return this.codeFolders(id).filter((d) => this.#byCode.get(d)!.size === 1 || this.#names.get(id) === d);
  }

  /** Whether a folder is that of another candidate than `id`. */
  isAnothers(folder: string, id: string): boolean {
    return [...(this.#byCode.get(folder) ?? [])].some((other) => other !== id);
  }

  /** C2: the candidates with the same code as this one: they run from one image or one folder, or are what is in that folder. */
  sameCode(id: string): string[] {
    this.#shared ??= evidenceIndex(this.setup.evidence).shared;
    const parts = this.#shared.find((g) => g.parts.some((p) => p.id === id))?.parts ?? [];
    return [...new Set(parts.flatMap((p) => [p.id, ...(p.folder === null ? [] : (this.#byCode.get(p.folder) ?? []))]))].filter((x) => x !== id);
  }

  /** The known product a candidate alone runs, as a slug. */
  productOf(id: string): string | undefined {
    return this.#products.get(id);
  }

  /**
   * The candidates that evidence names: by a fact of the scan, by a file that only one of them has, or by the lines of a file of
   * several, such as a compose file (lines inside a service are that service's). Ignored ones are not listed.
   */
  citedBy(evidence: readonly ImportEvidence[]): Set<string> {
    const out = new Set<string>();
    const add = (id: string | undefined) => void (id === undefined || this.#ignored.has(id) || out.add(id));
    for (const e of evidence) {
      if (e.kind === "scan") add(this.#byFact.get(e.fact));
      if (e.kind !== "file") continue;
      const at = this.#lines.get(cleanRel(e.path) ?? "") ?? [];
      if (at.every((x) => x.id === at[0]!.id)) add(at[0]?.id);
      else if (e.lines) {
        const [from, to] = e.lines;
        const inside = at.filter((x) => x.line >= from && x.line <= to);
        for (const x of inside.length ? inside : at.filter((y) => y.line < from).slice(-1)) add(x.id);
      }
    }
    return out;
  }

  /** Whose a file is: of the candidates whose facts name it, else of the closest folder above it that is a candidate's. */
  #ownerOf(rel: string): Owner {
    let owner = this.#owners.get(rel);
    if (owner === undefined) {
      let of = this.#byFile.get(rel);
      for (let d = dirOf(rel); !of && d; d = dirOf(d)) of = this.#byFolder.get(d);
      const live = [...(of ?? [])].filter((id) => !this.#ignored.has(id));
      owner = !of ? "rest" : live.length ? live : "ignored";
      this.#owners.set(rel, owner);
    }
    return owner;
  }

  /** What of the level a part with these units reads. */
  scopeOf(ids: readonly string[], rest: boolean): DigestScope {
    const own = new Set(ids);
    const mine = (o: Owner): boolean => (o === "rest" ? rest : o !== "ignored" && o.some((id) => own.has(id)));
    return {
      fact: (f) => {
        const id = this.#byFact.get(f.id);
        return id === undefined ? mine(this.#ownerOf(f.path)) : own.has(id);
      },
      file: (rel) => mine(this.#ownerOf(rel)),
      edge: (from, to) => {
        const ends = this.#ends(from, to);
        return !!ends && ends.some((id) => own.has(id));
      },
      first: this.coreOf(ids, rest),
    };
  }

  /** The units at the ends of an import line; null when one is an ignored folder. */
  #ends(from: string, to: string): string[] | null {
    const ids = [from, to].map((d) => [...(this.#byFolder.get(d) ?? [])][0]);
    return ids.every((id): id is string => id !== undefined && !this.#ignored.has(id)) ? ids : null;
  }

  /** The core files of these units, best first: every unit's first one, then every unit's second, so no unit is left with none. */
  coreOf(ids: readonly string[], rest: boolean): string[] {
    const lists = [...(rest ? [REST] : []), ...ids].map((id) => this.#measured().get(id)!.core);
    const out = new Set<string>();
    for (let n = 0; lists.some((l) => n < l.length); n++) for (const l of lists) if (n < l.length) out.add(l[n]!);
    return [...out];
  }

  /** Tokens of the facts and import lines a part with these units lists. */
  linesOf(ids: readonly string[], rest: boolean): number {
    const own = new Set(ids);
    let n = [...(rest ? [REST] : []), ...ids].reduce((sum, id) => sum + this.#measured().get(id)!.facts, 0);
    if (this.setup.level === "c3") for (const [a, b] of this.setup.evidence.imports) if (this.#ends(a, b)?.some((id) => own.has(id))) n += lineTokens(a.length + b.length + 12);
    return n;
  }

  /** Tokens an excerpt of a file takes at most: with its line numbers and its title, cut where the digest cuts it. */
  fileTokens(rel: string): number {
    this.#bytes ??= new Map([
      ...this.setup.evidence.facts.filter((f) => f.kind === "source-file").map((f): [string, number] => [f.path, sourceDetail(f.detail).bytes ?? UNKNOWN_BYTES]),
      ...this.setup.evidence.files.sizes,
    ]);
    return Math.ceil((Math.min(this.#bytes.get(rel) ?? UNKNOWN_BYTES, DIGEST_FILE_BYTES) * NUMBERED + 100) / 4);
  }

  #measured(): Map<string, UnitSize> {
    if (this.#sizes) return this.#sizes;
    const { evidence, level } = this.setup;
    const inside = inContainer(this.setup);
    const sizes = new Map<string, UnitSize>([REST, ...this.units.map((u) => u.id)].map((id) => [id, { facts: 0, core: [] }]));
    const behind = new Map<string, Set<string>>();
    const of = (o: Owner): readonly string[] => (o === "rest" ? [REST] : o === "ignored" ? [] : o);
    for (const f of evidence.facts) {
      if (!(level === "c3" ? f.level === "c3" || f.level === "c2" : f.level === level) || !inside(f.path)) continue;
      const id = this.#byFact.get(f.id);
      for (const u of id === undefined ? of(this.#ownerOf(f.path)) : [id]) {
        const s = sizes.get(u);
        if (!s) continue;
        s.facts += lineTokens(Buffer.byteLength(factLine(f), "utf-8"));
        if (f.kind !== "component-dir") behind.set(u, (behind.get(u) ?? new Set()).add(f.path));
      }
    }
    const sources = new Map<string, string[]>();
    for (const f of evidence.facts) {
      if (f.kind !== "source-file" || !inside(f.path)) continue;
      for (const u of of(this.#ownerOf(f.path))) {
        const list = sources.get(u);
        if (list) list.push(f.path);
        else sources.set(u, [f.path]);
      }
    }
    const shallow = (a: string, b: string): number => a.split("/").length - b.split("/").length || cmp(a, b);
    for (const [id, s] of sizes) {
      const files = (sources.get(id) ?? []).sort(shallow);
      const entries = files.filter((p) => ENTRY.test(posix.basename(p))).slice(0, CORE_ENTRIES);
      s.core = [...new Set([...[...(behind.get(id) ?? [])].sort(cmp), ...entries, ...(level === "c3" && id !== REST ? files.slice(0, CORE_FILES) : [])])];
    }
    return (this.#sizes = sizes);
  }
}

/** The kinds of facts that say how something is run, and not where its code is. */
const DEPLOYED: ReadonlySet<string> = new Set(["compose-service", "datastore", "queue", "k8s-workload"]);
/** The rest, as a unit is named in the sizes (no candidate has an empty ID). */
const REST = "";
/** A file whose size the scan did not write down. */
const UNKNOWN_BYTES = 2000;
/** How much longer an excerpt is with its line numbers. */
const NUMBERED = 1.15;
const lineTokens = (bytes: number): number => (bytes + 1) / 4;

/** What a request of this kind can be split by; null: it is not split (C1, a description). */
export function importUnits(of: { setup: LevelSetup } | { labels: LabelCandidate[] }): ImportUnits | null {
  if ("labels" in of)
    return {
      by: "relationships",
      units: of.labels.map((r) => ({ id: r.id, name: `${r.source.name} → ${r.target.name}` })),
      labels: of.labels,
    };
  if (of.setup.level === "c1") return null;
  const level = new LevelUnits(of.setup);
  return { by: "candidates", units: level.units, level };
}

// ------------------------------------------------------------------ how large the parts are

/** What of a plan its size is read from: an import that is written for the handoff has no other. */
export type Measured = Pick<Planned, "task" | "inputs" | "context" | "importUnits" | "importPart" | "digestCap">;

export interface ImportMeasure {
  /** `rest`: the group also carries what belongs to no unit. */
  size(ids: readonly string[], rest: boolean): Size;
  /** Whether a part leaves out core material that a smaller part has room for, or has more to answer than its reply holds. */
  loses(p: Measured, ids: readonly string[], rest: boolean): boolean;
  /** Whether it leaves out any core material for its size, or has more to answer than its reply holds. */
  short(p: Measured, ids: readonly string[], rest: boolean): boolean;
}

/** The digest's own lines (its title, the counts, the headings). */
const DIGEST_HEAD = 200;
/** Tokens the `other-parts` block may grow by for each unit once the parts before are answered, and the most of the limit kept for it. */
const GROWTH = 100;
const GROWTH_SHARE = 0.1;

/** The reply a part may have, for `each` tokens per unit. A unit alone is always asked. */
const replyFits = (p: Measured, units: number, each: number): boolean => units < 2 || units * each <= (p.context.limits?.replyTokens ?? p.task.maxOutputTokens);

/** Whether a prompt has no room for facts, for import lines or for one of these files. */
function leavesOut(p: Measured, files: ReadonlySet<string>): boolean {
  const d = (p.inputs as ImportLevelInput).digest;
  return d.facts.leftOut > 0 || d.edges.leftOut > 0 || d.leftOut.some((x) => x.bySize && files.has(x.path));
}

/** The sizes of a request's units, from its plan as one turn (`p`) and that prompt's estimate. */
export function measureImport(p: Measured, estTokens: number, u: ImportUnits): ImportMeasure {
  const limit = p.context.maxInputTokens ?? Infinity;
  if (!u.level) {
    const tokens = new Map(u.labels!.map((r) => [r.id, lineTokens(Buffer.byteLength(labelText(r), "utf-8"))]));
    const sum = (ids: readonly string[]) => Math.ceil(ids.reduce((n, id) => n + tokens.get(id)!, 0));
    const fixed = estTokens - sum(u.units.map((x) => x.id)) + 5;
    return {
      size: (ids) => {
        const n = fixed + sum(ids);
        return { tokens: n, fits: n <= limit && replyFits(p, ids.length, REPLY_LABEL), placed: n <= limit, whole: n };
      },
      loses: (_p, ids) => !replyFits(p, ids.length, REPLY_LABEL),
      short: (_p, ids) => !replyFits(p, ids.length, REPLY_LABEL),
    };
  }
  const { level } = u;
  const { digest, level: l } = p.inputs as ImportLevelInput;
  const variant = p.context.variant ?? "direct";
  const systems = estimateTokens(TEMPLATES["import-level-part"].system(variant, l)) - estimateTokens(TEMPLATES["import-level"].system(variant, l));
  const lists = u.units.reduce((n, x) => n + lineTokens(x.id.length + x.name.length + 8), 0) + 200;
  const growth = Math.min(GROWTH * u.units.length, limit === Infinity ? Infinity : GROWTH_SHARE * limit);
  // What the manifest says the digest of the one turn left out is no part's either.
  const lost = estimateTokens(leftOutLines(digestLeftOut(digest)).join("\n")) - estimateTokens(leftOutLines([]).join("\n"));
  const fixed = Math.ceil(estTokens - digest.estTokens - lost + systems + lists + growth);
  // The digest of the one turn may have been cut to fit: what a part's may take is worked out anew.
  const room = Math.max(0, Math.min(level.setup.intake.settings.passBudgetTokens, p.digestCap ?? Infinity, limit - fixed));
  const half = room / 2 - DIGEST_HEAD;
  const alone = new Map<string, ReadonlySet<string>>();
  /** The core files a part of this unit alone has room for: one that no part can hold is no reason for another part. */
  const needed = (id: string, rest: boolean): ReadonlySet<string> => {
    const key = rest ? `${id}\u0000rest` : id;
    let out = alone.get(key);
    if (!out) {
      let left = room - DIGEST_HEAD - Math.min(level.linesOf([id], rest), half);
      out = new Set(level.coreOf([id], rest).filter((f) => level.fileTokens(f) <= left && (left -= level.fileTokens(f)) >= 0));
      alone.set(key, out);
    }
    return out;
  };
  const core = (ids: readonly string[], rest: boolean) => new Set(ids.flatMap((id, n) => [...needed(id, rest && n === 0)]));
  return {
    size: (ids, rest) => {
      const lines = level.linesOf(ids, rest);
      const files = [...core(ids, rest)].reduce((n, f) => n + level.fileTokens(f), 0);
      const all = Math.ceil(DIGEST_HEAD + lines + files);
      return {
        tokens: fixed + Math.min(all, room),
        fits: ids.length === 1 || (lines <= half && all <= room && replyFits(p, ids.length, REPLY_CANDIDATE)),
        placed: fixed + DIGEST_HEAD <= limit,
        whole: fixed + all + ids.length * REPLY_CANDIDATE,
      };
    },
    loses: (part, ids, rest) => leavesOut(part, core(ids, rest)) || !replyFits(p, ids.length, REPLY_CANDIDATE),
    short: (part, ids, rest) => leavesOut(part, new Set(level.coreOf(ids, rest))) || !replyFits(p, ids.length, REPLY_CANDIDATE),
  };
}

/**
 * What one prompt loses for its size, when it could be asked in parts (Wave 33), or null. "needed": it is refused as too large, or
 * facts of the scan are left out. "offered": core files are left out, or the answer would be longer than the model may write.
 * Null too when no part of it could be sent either: then what every part carries is what is too large.
 */
export function importHintOf(p: Measured, estTokens: number): BmoSplitHint | null {
  const u = p.importUnits;
  if (!u || p.importPart || u.units.length < 2) return null;
  const ids = u.units.map((x) => x.id);
  const m = measureImport(p, estTokens, u);
  if (!ids.some((id, n) => m.size([id], n === 0).placed)) return null;
  const hint = (level: BmoSplitHint["level"], reason: string): BmoSplitHint => ({ level, units: ids.length, reason });
  if (sizeRefusal(p.task, estTokens, p.context)) return hint("needed", "it does not fit in one request");
  const each = u.level ? REPLY_CANDIDATE : REPLY_LABEL;
  if (u.level) {
    const d = (p.inputs as ImportLevelInput).digest;
    const facts = d.facts.leftOut + d.edges.leftOut;
    if (facts) return hint("needed", `${plural(facts, "scan fact")} left out for size`);
    const core = new Set(u.level.coreOf(ids, true));
    const files = d.leftOut.filter((x) => x.bySize && core.has(x.path)).length;
    // One part may hold what one turn does not (it reads the core first): then there is nothing to split.
    if (files && !m.size(ids, true).fits) return hint("offered", `${plural(files, "main file")} left out for size`);
  }
  return replyFits(p, ids.length, each)
    ? null
    : hint("offered", `the answer about ${plural(ids.length, u.level ? "candidate" : "relationship")} would be longer than the model may write in one reply`);
}

/**
 * What an import prompt leaves out for its size although it is about it ("16 scan facts and 38 main files"), or null. For a prompt that
 * `importHintOf` offers no parts for (C1, one candidate, a part, or a window too small for any part): it goes as it is or not at all,
 * so the person has to be told.
 */
export function importLossOf(p: Measured): string | null {
  if (p.task.id !== "import-level") return null;
  const d = (p.inputs as ImportLevelInput).digest;
  const u = p.importPart ? undefined : p.importUnits;
  const ids = (u?.units ?? []).map((x) => x.id);
  const core = new Set(u?.level?.coreOf(ids, true) ?? []);
  const files = d.leftOut.filter((x) => x.bySize && (x.main || core.has(x.path))).length;
  const lost = [
    ...(d.facts.leftOut ? [plural(d.facts.leftOut, "scan fact")] : []),
    ...(d.edges.leftOut ? [plural(d.edges.leftOut, "import line")] : []),
    ...(files ? [plural(files, "main file")] : []),
  ];
  return lost.length ? [lost.slice(0, -1).join(", "), lost.at(-1)].filter(Boolean).join(" and ") : null;
}

// ------------------------------------------------------------------ what a candidate became

type Resolve = MergeOn["resolve"];

/** A container or component as the candidates are compared with it. */
interface Known {
  id: string;
  /** Its name, as a slug. */
  slug: string;
  codePaths: readonly string[];
  /** The candidates its evidence names. */
  cites: ReadonlySet<string>;
}

/**
 * Finds the object a candidate became, in the model with the objects the parts propose. In this order:
 *
 * 1. its name (C2), or a folder of its own (`ownFolders`); at C3 the folder first, as folders often have the same last name ("api"),
 *    and a component that maps the folder of another candidate is not taken for its name. Of several on that folder the first one,
 *    but one that names only another candidate with the same code comes last;
 * 2. its evidence (`citedBy`), only for a candidate with no folder: a database of a compose file, seldom called what its service is
 *    ("db"), or a package at the top. What cites code can as well be a neighbour (a database cites the package file of its service),
 *    so where there is code only an object with code is taken. Not an object that is another candidate, and not when it could be
 *    several. One on the folder of another candidate is taken only when nothing else could be it, it names this candidate alone, and
 *    the two run the same code, of which the other is an object already: a job from the image of a service;
 * 3. (`resolve` only) the product it alone runs, and the closest folder above its code, or the only one below it.
 *
 * `sure`: only the first two. What cannot be told is not guessed: a line that is left out is named in a warning, one to the wrong
 * object is not. `model`: the snapshot of `ws`, from a caller that asks about many levels.
 */
export function resolver(level: LevelUnits<UnitSetup>, ws: Workspace, model: ModelSnapshot = snapshotModel(ws)): { resolve: Resolve; sure: Resolve } {
  const { setup } = level;
  const c3 = setup.level === "c3";
  const kind = c3 ? "component" : "container";
  const here = (o: ModelObject): boolean => o.kind === kind && (!c3 || o.parent === setup.container?.id);
  const none: ReadonlySet<string> = new Set();
  const keyOf = (id: string): string => id.slice(id.indexOf(":") + 1);
  let last: { objects: readonly ImportObject[]; all: Known[]; named: Map<string, Known>; mapped: Map<string, Known[]>; taken: Map<Known, string[]> | null; found: Map<string, string | null> } | null =
    null;
  const together = (objects: readonly ImportObject[]) => {
    if (last?.objects === objects) return last;
    const byId = new Map<string, Known>(model.elements.filter(here).map((o) => [o.id, { id: o.id, slug: slugify(o.name), codePaths: o.codePaths, cites: none }]));
    for (const o of objects) {
      const was = byId.get(o.id);
      if (KIND_OF[o.type] !== kind || (c3 && o.parent !== setup.container?.id)) continue;
      byId.set(o.id, { id: o.id, slug: slugify(o.name), codePaths: was?.codePaths.length ? was.codePaths : (o.codePaths ?? []), cites: level.citedBy(o.evidence ?? []) });
    }
    const all = [...byId.values()];
    const [named, mapped] = [new Map<string, Known>(), new Map<string, Known[]>()];
    const first = (m: Map<string, Known>, k: string, o: Known) => void (m.has(k) || m.set(k, o));
    for (const o of all) {
      for (const k of c3 ? [o.slug] : [slugify(o.id), o.slug]) first(named, k, o);
      for (const p of new Set(o.codePaths.map(trimSlashes))) push(mapped, p, o);
    }
    return (last = { objects, all, named, mapped, taken: null, found: new Map() });
  };
  type Together = ReturnType<typeof together>;
  const mapsAnother = (o: Known, id: string): boolean => o.codePaths.some((p) => level.isAnothers(trimSlashes(p), id));
  const byFolder = (t: Together, id: string): Known | undefined => {
    const dirs = new Set(level.ownFolders(id));
    const on = dirs.size < 2 ? (t.mapped.get([...dirs][0] ?? "\u0000") ?? []) : t.all.filter((o) => o.codePaths.some((p) => dirs.has(trimSlashes(p))));
    if (on.length < 2) return on[0];
    const others = level.sameCode(id);
    const only = (o: Known, x: string): boolean => o.cites.size === 1 && o.cites.has(x);
    return on.find((o) => only(o, id)) ?? on.find((o) => !others.some((x) => only(o, x))) ?? on[0];
  };
  const byName = (t: Together, id: string): Known | undefined => {
    const key = keyOf(id);
    if (!c3) return t.named.get(key);
    const names = [slugify(posix.basename(key)), slugify(key)];
    return t.all.find((o) => names.includes(o.slug) && !mapsAnother(o, id));
  };
  const plain = (t: Together, id: string): Known | undefined => (c3 ? byFolder(t, id) : (byName(t, id) ?? byFolder(t, id)));
  /** Whether an object is on the folder of another one because their candidates run the same code. */
  const isBeside = (t: Together, o: Known, id: string): boolean =>
    level.sameCode(id).some((other) => {
      const is = plain(t, other);
      if (!is || is === o) return false;
      const theirs = new Set([...is.codePaths.map(trimSlashes), ...level.codeFolders(other)]);
      return o.codePaths.map(trimSlashes).every((p) => theirs.has(p) || !level.isAnothers(p, id));
    });
  const byEvidence = (t: Together, id: string): Known | undefined => {
    if (level.codeFolders(id).length) return undefined;
    if (!t.taken) {
      t.taken = new Map();
      for (const u of level.units) {
        const o = plain(t, u.id);
        if (o) push(t.taken, o, u.id);
      }
    }
    const taken = t.taken;
    const code = level.hasCode(id);
    const citing = t.all.filter((o) => o.cites.has(id) && (!code || o.codePaths.length > 0) && !taken.has(o) && !mapsAnother(o, id) && [...o.cites].every((x) => x === id || plain(t, x)));
    const only = citing.filter((o) => o.cites.size === 1);
    // What runs a known product is found by that (`byProductOrNear`), and is no second program of a service.
    if (citing.length || level.productOf(id) !== undefined) return citing.length === 1 ? citing[0] : only.length === 1 ? only[0] : undefined;
    const same = level.sameCode(id);
    // One that only has the folder of a candidate with the same code can be this one all the same: it names this one.
    const free = (o: Known): boolean => (taken.get(o) ?? []).every((u) => same.includes(u) && byName(t, u) !== o);
    const beside = t.all.filter((o) => o.cites.size === 1 && o.cites.has(id) && free(o) && isBeside(t, o, id));
    return beside.length === 1 ? beside[0] : undefined;
  };
  const byProductOrNear = (t: Together, id: string): Known | undefined => {
    const runs = t.named.get(level.productOf(id) ?? "");
    if (runs) return runs;
    for (const dir of level.codeFolders(id)) {
      const near = t.all.flatMap((o) => o.codePaths.filter((p) => related(p, dir)).map((p) => ({ o, length: trimSlashes(p).length })));
      const above = near.filter((x) => x.length <= dir.length).sort((a, b) => b.length - a.length);
      const found = above[0]?.o ?? (new Set(near.map((x) => x.o)).size === 1 ? near[0]!.o : undefined);
      if (found) return found;
    }
    return undefined;
  };
  // Many relationships can name one candidate, and each look goes over all objects: once for each candidate.
  const once = (how: string, find: (t: Together, id: string) => Known | undefined): Resolve => {
    return (id, objects) => {
      const t = together(objects);
      const key = `${how} ${id}`;
      let found = t.found.get(key);
      if (found === undefined) t.found.set(key, (found = find(t, id)?.id ?? null));
      return found;
    };
  };
  const surely = (t: Together, id: string): Known | undefined => plain(t, id) ?? byEvidence(t, id) ?? (c3 ? byName(t, id) : undefined);
  return { sure: once("sure", surely), resolve: once("any", (t, id) => surely(t, id) ?? byProductOrNear(t, id)) };
}

// ------------------------------------------------------------------ one part

/** The answer of a part before this one, as the server hands it to the plan. */
export type EarlierPart = MergePart;

/** One part of an import as it is planned. */
export interface ImportPartPlan {
  covers: Covered[];
  /** What the prompt says about it (labels: nothing). */
  text?: ImportPartText;
  /** What its answer is checked against. */
  model: ModelView;
}

const oneLine = (s: string, max = 200): string => {
  const chars = [...joinLines(s).trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
};
const listed = (c: Covered): string => `- ${JSON.stringify(oneLine(c.name))} (${oneLine(c.id)})`;
const orNone = (lines: string[]): string[] => (lines.length ? lines : ["(none)"]);

/** The `part` block: which part this is and what it covers. */
function coversText(part: PartSelector, covers: readonly Covered[]): string {
  return (
    [
      `dp wrote this block. This level is asked in ${part.of} parts, each with the material of its own candidates. This is part ${part.index} of ${part.of}.`,
      "It covers these candidates of the scan:",
      ...orNone(covers.map(listed)),
      ...(part.rest ? ["The material also holds what belongs to no candidate, such as a README or a configuration file at the top."] : []),
    ].join("\n") + "\n"
  );
}

/**
 * One part of an import: its two blocks, and the model its answer is checked against. `earlier`: the parts with a lower number that
 * have their answer now. A ModelError when these do not fit the model any more.
 */
export function importPart(u: ImportUnits, part: PartSelector, covers: Covered[], others: readonly Covered[], earlier: readonly EarlierPart[], model: ModelView): ImportPartPlan {
  const { level } = u;
  const labels = !level;
  const { resolve, sure } = level ? resolver(level, model.workspace) : { resolve: () => null, sure: () => null };
  const before = earlier.length ? mergeParts(earlier, { workspace: model.workspace, resolve }).file : null;
  // As in the draft: one label someone wrote meanwhile must not refuse the parts that come after.
  const merged = before && labels ? labelsStillWanted(before, model.workspace).file : before;
  const objects = merged?.objects ?? [];
  const waiting = labels ? [] : others.filter((c) => c.id === oneLine(c.id, MAX_REF) && sure(c.id, objects) === null);
  const plan: ImportPartPlan = { covers, model: checkedOn(model, merged, { labels, stand: waiting.map((c) => c.id), inside: level?.setup.container?.id }) };
  if (labels) return plan;
  // The candidates this part covers, and what they are in the model or in a part before.
  const own = new Set(covers.flatMap((c) => [c.id, ...[resolve(c.id, objects)].filter((id) => id !== null)]));
  const lines = new Set<string>();
  for (const { file } of earlier)
    for (const r of file.relationships)
      if ([r.source, r.target, r.via ?? ""].some((e) => own.has(e))) lines.add(`- ${r.source} -> ${r.target}${r.via === undefined ? "" : ` via ${r.via}`}: ${JSON.stringify(oneLine(r.description))}`);
  plan.text = {
    covers: coversText(part, covers),
    others:
      [
        "dp wrote this block. It says what the other parts of this level have.",
        "Objects that the parts before this one proposed; they exist already:",
        ...orNone(objects.map((o) => `- ${o.type} ${JSON.stringify(oneLine(o.name))} (${o.id})`)),
        "Candidates of the other parts with no object yet; name one by the ID in brackets when it is an end of a relationship:",
        ...orNone(waiting.map(listed)),
        "Relationships that the parts before this one proposed with what this part covers:",
        ...orNone([...lines]),
      ].join("\n") + "\n",
  };
  return plan;
}

/** The model with the merged answers applied, and a stand-in for each candidate that may be an end; a copy, never stored. */
function checkedOn(model: ModelView, merged: ImportFile | null, o: { labels: boolean; stand: readonly string[]; inside?: string }): ModelView {
  if (!merged && !o.stand.length) return model;
  const copy = { workspace: structuredClone(model.workspace), sidecar: structuredClone(model.sidecar), decisions: structuredClone(model.decisions ?? []) };
  if (merged) {
    // Without the code: whether its files are still there is a question for the draft, not for the next part.
    const [e] = checkImport(merged, model, null).errors;
    if (e)
      throw new ModelError(
        `The answers of the parts before this one do not fit the model as it is now (${e.pointer ? `${e.pointer}: ` : ""}${e.message}). Ask the part that proposed it again first, or make the draft from the parts you have.`,
      );
    applyImport(copy.workspace, copy.sidecar, copy.decisions, merged, emptyLedger(), { replaceDescriptions: o.labels });
  }
  // A candidate may be an end of a relationship and the parent of nothing, as a component is. At C3 its container is known, so an answer
  // that joins the two is refused here; at C2 the system is not, and a person has no place at all.
  const stand = o.stand.map((id) => ({ id, name: id, relationships: [] }));
  if (o.inside === undefined) copy.workspace.model.people.push(...stand);
  else (buildIndex(copy.workspace).el(o.inside).components ??= []).push(...stand);
  return copy;
}

/** What the parts propose, put together, for the model as it is now. */
export function mergedImport(parts: readonly MergePart[], ws: Workspace, setup: LevelSetup | null): { file: ImportFile; warnings: FieldError[] } {
  return mergeParts(parts, { workspace: ws, resolve: setup ? resolver(new LevelUnits(setup), ws).resolve : () => null });
}

/**
 * The labels of relationships that still have none. A label someone wrote after a part was answered stays, a label that another
 * relationship between the same two has by now is not given twice (it would refuse the draft of all parts), and a relationship that
 * is gone is not made again: each is said in a warning.
 */
export function labelsStillWanted(file: ImportFile, ws: Workspace): { file: ImportFile; warnings: FieldError[] } {
  const open = new Set(unlabelledRelationships(ws).map((r) => r.id));
  const now = buildIndex(ws).relationships;
  const warnings: FieldError[] = [];
  const wordsOf = (from: string, to: string, label: string | null | undefined): string => JSON.stringify([from, to, (label ?? "").trim()]);
  const said = new Map([...now.values()].map((r) => [wordsOf(r.sourceId, r.destinationId, r.description), r.id]));
  const relationships = file.relationships.filter((r) => {
    const twin = said.get(wordsOf(r.source, r.target, r.description));
    const wanted = r.id !== undefined && open.has(r.id);
    if (wanted && (twin === undefined || twin === r.id)) return true;
    const there = r.id === undefined ? undefined : now.get(r.id);
    const name = `The relationship from "${r.source}" to "${r.target}"`;
    warnings.push({
      pointer: "",
      message: wanted
        ? `The label ${JSON.stringify(r.description)} for "${r.id}" is left out: "${twin}", from "${r.source}" to "${r.target}" too, has it now.`
        : there
          ? `${name} has a label now, ${JSON.stringify(there.description)}, so the suggested one, ${JSON.stringify(r.description)}, is left out.`
          : `${name} is no longer in the model, so its label is left out.`,
    });
    return false;
  });
  return { file: { ...file, relationships }, warnings };
}

/**
 * The file without the code paths and the key code that are gone: a folder can be moved after the part that named it was answered, and one
 * such path would refuse the draft of all parts. Each is said in a warning. `code`: null, or without a folder, checks nothing (as `checkImport`).
 */
export function withoutGonePaths(file: ImportFile, code: CodeSource | null): { file: ImportFile; warnings: FieldError[] } {
  const warnings: FieldError[] = [];
  if (!code?.hasRoot) return { file, warnings };
  const there = (field: "codePaths" | "keyCode", at: string, what: string) => (p: string) => {
    const clean = cleanRel(p);
    if (!clean || clean === "." || code.kind(clean)) return true;
    warnings.push({
      pointer: pointer(at, field),
      message: `The ${field === "keyCode" ? "key code file" : "code path"} ${JSON.stringify(p)} of ${what} is left out: it is no longer in ${code.label}.`,
    });
    return false;
  };
  return {
    file: {
      ...file,
      objects: file.objects.map((o, i) => {
        const [at, what] = [pointer("/objects", i), `"${o.id}"`];
        return withPaths(o, { codePaths: there("codePaths", at, what), keyCode: there("keyCode", at, what) });
      }),
      relationships: file.relationships.map((r, i) => withPaths(r, { codePaths: there("codePaths", pointer("/relationships", i), `the relationship from "${r.source}" to "${r.target}"`) })),
    },
    warnings,
  };
}

/** Which of its paths an object or a relationship keeps, by where they stand. */
interface KeepPaths {
  codePaths?: (p: string) => boolean;
  keyCode?: (p: string) => boolean;
  evidence?: (e: ImportEvidence) => boolean;
}

/** `x` with the paths that stay; a list with none left goes. The same object when nothing goes. */
function withPaths<T extends ImportObject | ImportRelationship>(x: T, keep: KeepPaths): T {
  const out: Partial<ImportObject> = { ...x };
  let changed = false;
  const put = <K extends "codePaths" | "keyCode" | "evidence">(k: K, all: ImportObject[K] & unknown[], stays: (v: never) => boolean): void => {
    const left = (all as never[]).filter(stays);
    if (left.length === all.length) return;
    changed = true;
    if (left.length) out[k] = left as unknown as ImportObject[K];
    else delete out[k];
  };
  const { codePaths, evidence } = x;
  const { keyCode } = x as Partial<ImportObject>;
  if (keep.codePaths && codePaths) put("codePaths", codePaths, keep.codePaths);
  if (keep.keyCode && keyCode) put("keyCode", keyCode, (k: KeyCodeEntry) => keep.keyCode!(k.path));
  if (keep.evidence && evidence) put("evidence", evidence, keep.evidence);
  return changed ? (out as T) : x;
}

/**
 * The file without the paths that are closed to BMO, and without the objects and relationships that have no other: a person's own agent can
 * read what dp would not send. One warning says how many, and never which. The one rule for the moment an answer is stored and for every look
 * at the page after it (interviewSuggest.ts), since a path can be closed later. `open`: whether dp may open a path for BMO, as `openPaths`
 * says it; `fact`: whether it may open the file a fact of the scan stands in, undefined for one no scan has, which says nothing.
 * `onMain`: what the model has is no secret of a closed folder, so only its paths go.
 */
export function withoutClosedPaths(
  file: ImportFile,
  open: { file: (rel: string) => boolean; folder: (rel: string) => boolean; fact?: (id: string) => boolean | undefined },
  onMain: (id: string, x: ImportObject | ImportRelationship) => boolean,
): { file: ImportFile; warnings: FieldError[] } {
  const gone = new Set<string>();
  const stays = (is: (rel: string) => boolean) => (p: string) => {
    const rel = cleanRel(p);
    if (rel !== null && is(rel)) return true;
    gone.add(rel ?? p);
    return false;
  };
  const fileStays = stays(open.file);
  /** Whether evidence stays; undefined: it names no path. */
  const evidence = (e: ImportEvidence): boolean | undefined => {
    if (e.kind !== "scan") return e.kind === "file" ? fileStays(e.path) : undefined;
    const is = open.fact?.(e.fact);
    if (is === false) gone.add(e.fact);
    return is;
  };
  const keep: KeepPaths = { codePaths: stays(open.folder), keyCode: fileStays, evidence: (e) => evidence(e) !== false };
  const paths = (x: ImportObject | ImportRelationship): number =>
    (x.codePaths?.length ?? 0) + ((x as Partial<ImportObject>).keyCode?.length ?? 0) + (x.evidence ?? []).filter((e) => evidence(e) !== undefined).length;
  /** Nothing is left of what it had. */
  const emptied = (was: ImportObject | ImportRelationship, now: typeof was): boolean => paths(was) > 0 && paths(now) === 0;
  const left = new Set<string>();
  const objects = file.objects.flatMap((o) => {
    const now = withPaths(o, keep);
    if (!emptied(o, now) || onMain(o.id, o)) return [now];
    left.add(o.id);
    return [];
  });
  const relationships = file.relationships.flatMap((r) => {
    const now = withPaths(r, keep);
    return [r.source, r.target, r.via].some((e) => e !== undefined && left.has(e)) || (emptied(r, now) && !(r.id !== undefined && onMain(r.id, r))) ? [] : [now];
  });
  if (!gone.size) return { file, warnings: [] };
  const message = `The answer names ${plural(gone.size, "file or folder", "files or folders")} that dp may not open for BMO. dp leaves out ${gone.size === 1 ? "that one" : "those"}, and what stands only there.`;
  return { file: { ...file, objects, relationships }, warnings: [{ pointer: "", message }] };
}

/** A part's answer in short, for the page. */
export const proposalOf = (file: ImportFile, warnings: readonly FieldError[]): BmoPartProposal => ({
  objects: file.objects.map(({ id, name, type }) => ({ id, name, type })),
  relationships: file.relationships.map(({ source, target, description }) => ({ source, target, description })),
  questions: [...(file.questions ?? [])],
  warnings: [...warnings],
});
