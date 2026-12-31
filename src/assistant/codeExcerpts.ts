/**
 * The evidence digest (plan section 5, "Budgeting"): what BMO is given to read for one C4 level, when it
 * cannot read the repository itself. It holds the scan's facts for the level (each with its ID, so BMO can
 * cite it as `{"kind": "scan", "fact": "<id>"}`) and excerpts of files, ranked:
 *
 * 1. manifests and configuration the level's facts come from (package.json, Dockerfiles, compose, env samples),
 *    plus a README at the top of the scope;
 * 2. entry points (`main.*`, `index.*`, `app.*`, `server.*`, `__main__.py`, ...), shallow ones first;
 * 3. files of the most-imported folders (from `evidence.imports`);
 * 4. at C3, the other files of the container's component folders.
 *
 * Every excerpt goes through `selectFiles` (must-not-open, deny-list, hidden paths) and `redactText`. The text
 * is cut at the budget (tokens ≈ bytes ÷ 4): files that do not fit are listed under "Left out", with the
 * reason. At C3 the digest is for one container: only facts and files under its code paths.
 *
 * A level asked in parts (Wave 33, `importParts.ts`): `scope` keeps the facts, files and import lines of one part, in the same
 * order, with the files the part must hold right after the manifests.
 *
 * Deterministic: the same evidence, code, intake and options give the same text.
 */

import path from "node:path";
import type { CodeSource } from "../core/codeFiles.js";
import { trimSlashes } from "../core/util.js";
import { MASK } from "../shared/secretFields.js";
import type { Intake } from "../import/intake.js";
import { isFactOpen, openOnly, openPaths } from "../import/openOnly.js";
import type { Evidence, Fact } from "../import/scan.js";
import { estimateTokens } from "./backend.js";
import { isContextFile } from "./contextFile.js";
import { oneRow } from "./modelText.js";
import { selectFiles, type FileSelector } from "./redact.js";

const posix = path.posix;

/** One file excerpt included in a prompt: shown to the person before anything is sent. */
export interface Sent {
  path: string;
  /** The line of the file the excerpt starts at (a doc section); absent: 1. */
  first?: number;
  /** Bytes of the excerpt as sent (after redaction and cutting). */
  bytes: number;
  lines: number;
  /** Values replaced by the mask in this excerpt. */
  redactions: number;
  /** Wave 14b: the words of the question found it (retrieval/forPrompt.ts): its place in that ranking, from 1, and the words, as the question says them. */
  found?: { rank: number; words: readonly string[] };
}

/** A piece of a file that a search by words found for a prompt (Wave 14b), best first. Only where it is: what is sent is read from the file again, through the gate. */
export interface FoundPiece {
  path: string;
  /** Its lines in the file, from 1. */
  first: number;
  last: number;
  /** The line that fits best: what is kept when there is no room for all of it. */
  line: number;
  words: readonly string[];
}

/** How many of them one prompt gets at most. */
export const FOUND_PIECES_MAX = 12;

export interface LeftOut {
  path: string;
  reason: string;
  /** It was left out for its size (and not because a rule closed it). */
  bySize?: true;
  /** It is one the level is about: behind a fact, a README at the top, or read first for a part. The others only fill the room. */
  main?: true;
}

/** What of a level one part of it reads (Wave 33, `importParts.ts`): the rest is another part's, and not listed as left out. */
export interface DigestScope {
  fact(f: Fact): boolean;
  file(rel: string): boolean;
  /** An import line between two component folders. */
  edge(from: string, to: string): boolean;
  /** Files read right after the manifests, before those that only fill the room. */
  first: readonly string[];
}

export interface DigestOptions {
  level: "c1" | "c2" | "c3";
  /** Tokens the digest may use (bytes ÷ 4). */
  budgetTokens: number;
  /** C3: the container the digest is for; only its code paths are read. */
  container?: { id: string; name: string; codePaths: string[] };
  /** The import ignore list (globs of paths not part of the system). */
  ignore?: string[];
  /** Whether a path lies in the project's own folders, which are never read (`ownFolderTest` in fileGate.ts). */
  own?: (rel: string) => boolean;
  /** Bytes of one file that are included at most (default DIGEST_FILE_BYTES); the rest of the file is cut. */
  maxFileBytes?: number;
  /** One part of the level. */
  scope?: DigestScope;
}

/** Bytes of one file in a digest at most, when the caller gives no other number. */
export const DIGEST_FILE_BYTES = 24_000;

export interface Digest {
  level: "c1" | "c2" | "c3";
  text: string;
  attachments: Sent[];
  leftOut: LeftOut[];
  /** The files of `attachments` that hold more than what was taken of one file, with their number of lines. */
  cut: { path: string; sent: number; lines: number }[];
  estTokens: number;
  budgetTokens: number;
  /** Facts written / facts for the level that did not fit. */
  facts: { shown: number; leftOut: number };
  /** C3: import lines between component folders, in the same way. */
  edges: { shown: number; leftOut: number };
}

const LEVEL_TITLE = { c1: "C1, system context", c2: "C2, containers", c3: "C3, components" } as const;
export const ENTRY = /^(main|index|app|server|cli|__main__|manage|wsgi|asgi|handler|lambda_function|program|bootstrap|start)\.[a-z]+$/i;
const README = /^readme(\.[a-z]+)?$/i;
const MAX_LEFT_OUT_LINES = 60;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const dirOf = (rel: string): string => (posix.dirname(rel) === "." ? "" : posix.dirname(rel));
const depthOf = (rel: string): number => rel.split("/").length;
const bytesOf = (s: string): number => Buffer.byteLength(s, "utf-8");

/** The gate, without the file that `dp context --write` made: the prompt has the model already, and as code the file would look like a second source that agrees with it. */
const sourcesOnly = (gate: FileSelector): FileSelector => ({
  ...gate,
  read(rel) {
    const r = gate.read(rel);
    return "refused" in r || !isContextFile(r.text) ? r : { refused: "dP made it from the model, which is here already" };
  },
});

export function factLine(f: Fact): string {
  const at = f.line ? `${f.path}:${f.line}` : f.path;
  return oneRow(`- ${f.id} | ${f.kind} ${JSON.stringify(f.name)} at ${at}${f.detail ? ` (${f.detail})` : ""}${f.system ? ` -> known service ${JSON.stringify(f.system)}` : ""}`);
}

/** Cut `text` to at most `max` bytes at a line end; returns the kept lines and the total line count. */
function cutLines(text: string, max: number): { lines: string[]; total: number } {
  const all = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  const lines: string[] = [];
  let used = 0;
  for (const l of all) {
    const b = bytesOf(l) + 1;
    if (used + b > max && lines.length) break;
    if (used + b > max) {
      lines.push(l.slice(0, Math.max(0, max - 1)));
      break;
    }
    lines.push(l);
    used += b;
  }
  return { lines, total: all.length };
}

/** Build the digest for one level. A path that the intake or the ignore list closed since the scan is in none of it. */
export function buildDigest(scanned: Evidence, code: CodeSource, intake: Pick<Intake, "mustNotOpen" | "scope">, opts: DigestOptions): Digest {
  const evidence = openOnly(scanned, intake);
  const level = opts.level;
  const budgetBytes = Math.max(0, Math.floor(opts.budgetTokens * 4));
  const maxFile = opts.maxFileBytes ?? DIGEST_FILE_BYTES;
  const gate = sourcesOnly(selectFiles(code, intake, opts.ignore ?? [], opts.own));
  const roots = level === "c3" ? (opts.container?.codePaths ?? []).map(trimSlashes).map((p) => (p === "." ? "" : p)) : [];
  const inScope = (rel: string) => level !== "c3" || roots.some((r) => r === "" || rel === r || rel.startsWith(`${r}/`));

  // ---- facts
  const { scope } = opts;
  const open = openPaths(intake, opts.ignore);
  const all = evidence.facts.filter((f) => {
    if (!isFactOpen(open, f)) return false;
    if (level === "c3") return (f.level === "c3" || f.level === "c2") && inScope(f.path);
    return f.level === level;
  });
  const facts = scope ? all.filter((f) => scope.fact(f)) : all;
  const head: string[] = [`# Evidence digest: ${LEVEL_TITLE[level]}`];
  if (level === "c3") {
    if (opts.container) head.push(oneRow(`Container: ${opts.container.id} ${JSON.stringify(opts.container.name)}; code paths: ${roots.length ? roots.join(", ") : "(none mapped)"}`));
    else head.push("No container given: there is nothing to read at C3 without one.");
  }
  const f = evidence.files;
  head.push(
    `Files scanned: ${f.total}; by language: ${
      Object.entries(f.byLanguage)
        .map(([k, n]) => `${k} ${n}`)
        .join(", ") || "none"
    }.`,
  );
  const na = Object.entries(f.notAnalysable);
  if (na.length) head.push(`Languages whose imports dP does not read: ${na.map(([k, n]) => `${k} ${n}`).join(", ")}.`);
  head.push("", `## Scan facts (${facts.length}); cite one as {"kind": "scan", "fact": "<id>"}`);
  const factLines = facts.map(factLine);
  let edgeLines = 0;
  if (level === "c3") {
    const dirs = new Set(all.filter((x) => x.kind === "component-dir").map((x) => x.path));
    const edges = evidence.imports.filter(([a, b]) => dirs.has(a) && dirs.has(b) && (!scope || scope.edge(a, b)));
    edgeLines = edges.length;
    if (edges.length) factLines.push("", "## Imports between component folders (from -> to: number of file imports)", ...edges.map(([a, b, n]) => `- ${a} -> ${b}: ${n}`));
  }
  // Facts take at most half the budget; the rest is for file excerpts.
  const factBudget = Math.floor(budgetBytes / 2) - bytesOf(head.join("\n"));
  const keptFacts: string[] = [];
  let factBytes = 0;
  for (const l of factLines) {
    if (factBytes + bytesOf(l) + 1 > factBudget) break;
    keptFacts.push(l);
    factBytes += bytesOf(l) + 1;
  }
  const factsLeft = factLines.length - keptFacts.length;
  const factsShown = Math.min(keptFacts.length, facts.length);
  const edgesShown = Math.max(0, keptFacts.length - (factLines.length - edgeLines));
  if (factsLeft) keptFacts.push(`- (${factsLeft} more lines of facts did not fit in the budget)`);

  // ---- ranked files
  const ranked: string[] = [];
  const seen = new Set<string>();
  const push = (rel: string) => {
    if (seen.has(rel) || !inScope(rel) || (scope && !scope.file(rel))) return;
    seen.add(rel);
    ranked.push(rel);
  };
  const sources = evidence.facts.filter((x) => x.kind === "source-file").map((x) => x.path);
  // 1. manifests and configuration behind the level's facts, then a README at the top of the scope.
  const manifestFacts = level === "c3" ? facts.filter((x) => x.level === "c2") : facts;
  [...new Set(manifestFacts.filter((x) => x.kind !== "component-dir").map((x) => x.path))].sort(cmp).forEach(push);
  const readmes = evidence.files.sizes
    .map(([p]) => p)
    .filter((p) => README.test(posix.basename(p)) && (level === "c3" ? roots.includes(dirOf(p)) : dirOf(p) === ""))
    .sort(cmp);
  readmes.forEach(push);
  scope?.first.forEach(push);
  const main = new Set(ranked);
  // 2. entry points, shallow first.
  sources
    .filter((p) => ENTRY.test(posix.basename(p)))
    .sort((a, b) => depthOf(a) - depthOf(b) || cmp(a, b))
    .forEach(push);
  // 3. files of the most-imported folders.
  const incoming = new Map<string, number>();
  for (const [, to, n] of evidence.imports) incoming.set(to, (incoming.get(to) ?? 0) + n);
  const byDir = new Map<string, string[]>();
  for (const p of sources) byDir.set(dirOf(p), [...(byDir.get(dirOf(p)) ?? []), p]);
  for (const [dir] of [...incoming].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]))) (byDir.get(dir) ?? []).sort(cmp).forEach(push);
  // 4. at C3, the other files of the component folders.
  if (level === "c3") {
    const dirs = facts
      .filter((x) => x.kind === "component-dir")
      .map((x) => x.path)
      .sort(cmp);
    for (const d of dirs) (byDir.get(d) ?? []).sort(cmp).forEach(push);
  }

  // ---- excerpts within the budget
  type Ex = { sent: Sent; block: string; total: number };
  const included: Ex[] = [];
  const leftOut: LeftOut[] = [];
  const assemble = (): string => {
    const parts = [...head, ...keptFacts];
    if (included.length) parts.push("", `## File excerpts (${included.length}); values that looked secret are shown as •••`, ...included.map((e) => e.block));
    if (leftOut.length) {
      parts.push("", `## Left out (${leftOut.length})`);
      leftOut.slice(0, MAX_LEFT_OUT_LINES).forEach((l) => parts.push(oneRow(`- ${l.path} (${l.reason})`)));
      if (leftOut.length > MAX_LEFT_OUT_LINES) parts.push(`- and ${leftOut.length - MAX_LEFT_OUT_LINES} more`);
    }
    return parts.join("\n") + "\n";
  };
  let used = bytesOf(assemble());
  const tooMuch = (rel: string): LeftOut => ({ path: rel, reason: `did not fit in the budget of ${opts.budgetTokens} tokens`, bySize: true, ...(main.has(rel) ? { main: true as const } : {}) });
  for (const rel of ranked) {
    const r = gate.read(rel);
    if ("refused" in r) {
      leftOut.push({ path: rel, reason: `not opened: ${r.refused}` });
      continue;
    }
    const { lines, total } = cutLines(r.text, maxFile);
    const cut = lines.length < total;
    const body = lines.map((l, i) => `${i + 1}: ${l}`).join("\n");
    const title = `### ${rel} (${cut ? `first ${lines.length} of ${total} lines` : `${total} lines`}${r.redactions ? `; ${r.redactions} value${r.redactions === 1 ? "" : "s"} hidden` : ""})`;
    const block = `\n${title}\n\`\`\`\n${body}\n\`\`\``;
    const add = bytesOf(block) + 1 + (included.length ? 0 : 80);
    if (used + add > budgetBytes) {
      leftOut.push(tooMuch(rel));
      continue;
    }
    const excerpt = lines.join("\n");
    included.push({ sent: { path: rel, bytes: bytesOf(excerpt), lines: lines.length, redactions: r.redactions }, block, total });
    used += add;
  }
  // The "Left out" list takes room too: drop the last excerpts until the whole fits.
  let text = assemble();
  while (bytesOf(text) > budgetBytes && included.length) {
    const last = included.pop()!;
    leftOut.push(tooMuch(last.sent.path));
    text = assemble();
  }
  return {
    level,
    text,
    attachments: included.map((e) => e.sent),
    leftOut,
    cut: included.filter((e) => e.sent.lines < e.total).map((e) => ({ path: e.sent.path, sent: e.sent.lines, lines: e.total })),
    estTokens: estimateTokens(text),
    budgetTokens: opts.budgetTokens,
    facts: { shown: factsShown, leftOut: facts.length - factsShown },
    edges: { shown: edgesShown, leftOut: edgeLines - edgesShown },
  };
}

// ------------------------------------------------------------------ excerpts of one object's code (the ask task)

/** One excerpt of `objectExcerpts`: what the preview lists, and its text as placed in the code block. */
export interface ObjectExcerpt {
  sent: Sent;
  block: string;
  /**
   * On one excerpt of a file of which lines are not sent: those lines, as runs, and the line its first part ends at (0: the
   * first part did not fit). `found`: the file itself did not go in, for the budget or the number of files, only what a search found of it.
   */
  unsent?: { after: number; ranges: [number, number][]; found?: "cap" | "files" };
}

/** How many of its hidden values some lines of a text show, at most all of them, since a text can hold the mask itself. A key of many lines is one value, with a mask on each. */
function hiddenIn(lines: readonly string[], all: number): number {
  let count = 0;
  let open = false;
  for (const l of lines) {
    count += l.split(MASK).length - 1 - Number(open && l.trimStart().startsWith(MASK));
    open = l.trimEnd().endsWith(MASK);
  }
  return Math.min(all, count);
}

/** One excerpt: its lines, the first one's number (absent: 1), the title's note and what a search says of it. `size`: what it takes, `around`: that without its lines. */
function excerpt(rel: string, lines: readonly string[], note: string, redactions: number, first?: number, found?: Sent["found"]): { entry: ObjectExcerpt; size: number; around: number } {
  const body = lines.map((l, i) => `${(first ?? 1) + i}: ${l}`).join("\n");
  const title = `### ${rel} (${note}${redactions ? `; ${redactions} value${redactions === 1 ? "" : "s"} hidden` : ""}${found ? "; found by search" : ""})`;
  const block = `${title}\n\`\`\`\n${body}\n\`\`\``;
  const entry: ObjectExcerpt = {
    sent: { path: rel, ...(first === undefined ? {} : { first }), bytes: bytesOf(lines.join("\n")), lines: lines.length, redactions, ...(found ? { found } : {}) },
    block,
  };
  return { entry, size: bytesOf(block) + 2, around: bytesOf(block) + 2 - bytesOf(body) };
}

/** What a search found of a file: its lines `from` to `to`. `hidden`: how many values are hidden in all of the file. */
const piece = (rel: string, all: readonly string[], from: number, to: number, hidden: number, found: NonNullable<Sent["found"]>) => {
  const lines = all.slice(from - 1, to);
  return excerpt(rel, lines, `lines ${from}-${to} of ${all.length}`, hiddenIn(lines, hidden), from, found);
};

/** The lines an excerpt shows, first and last. */
export const linesOf = ({ first = 1, lines }: Pick<Sent, "first" | "lines">): [number, number] => [first, first + lines - 1];

/** The runs of lines that are in `ranges` and in none of `sent`. */
export function notIn(ranges: readonly [number, number][], sent: readonly [number, number][]): [number, number][] {
  const runs = [...sent].sort((a, b) => a[0] - b[0]);
  return ranges.flatMap(([from, to]) => {
    const out: [number, number][] = [];
    let next = from;
    for (const [a, b] of runs) {
      if (b < next || a > to) continue;
      if (a > next) out.push([next, a - 1]);
      next = b + 1;
    }
    if (next <= to) out.push([next, to]);
    return out;
  });
}

/** A found piece without the lines that `sent` shows already: what is left of it, none or several. */
export function pieceWithout(e: ObjectExcerpt, sent: readonly [number, number][]): ObjectExcerpt[] {
  const [first, last] = linesOf(e.sent);
  const left = notIn([[first, last]], sent);
  if (left.length === 1 && left[0]![0] === first && left[0]![1] === last) return [e];
  const [title = "", , ...rest] = e.block.split("\n");
  const total = / of (\d+)(?:; [^()]*)?\)$/.exec(title)?.[1] ?? "";
  const lines = rest.slice(0, -1).map((l) => l.slice(l.indexOf(": ") + 2));
  return left.map(([from, to]) => {
    const mine = lines.slice(from - first, to - first + 1);
    return excerpt(e.sent.path, mine, `lines ${from}-${to} of ${total}`, hiddenIn(mine, e.sent.redactions), from, e.sent.found).entry;
  });
}

export interface ObjectExcerpts {
  /** The excerpts that fit, in rank order (the last ones are dropped first when the prompt is too large). */
  entries: ObjectExcerpt[];
  /** Files under the code paths that were not opened or did not fit, with the reason. */
  leftOut: LeftOut[];
}

export interface ObjectExcerptOptions {
  /** Tokens the excerpts may use together (bytes ÷ 4). */
  budgetTokens: number;
  /** The import ignore list (globs of paths not part of the system). */
  ignore?: string[];
  /** Whether a path lies in the project's own folders, which are never read (`ownFolderTest` in fileGate.ts). */
  own?: (rel: string) => boolean;
  /** Bytes of one file that are included at most from its start (default 16,000); a function gives each file its own. */
  maxFileBytes?: number | ((rel: string) => number);
  /**
   * Lines of a file that are sent also where the file is cut before them, each with `KEEP_AROUND` lines around it, as
   * further excerpts of the same file. `text` is the file as it may be sent (masked).
   */
  keep?: (rel: string, text: string) => readonly number[];
  /** Files read at most (default OBJECT_FILES); folders are walked at most this many entries deep in total (8 × this). */
  maxFiles?: number;
  /**
   * Wave 33: files that go in whatever the budget and the number of files say, first and whole (at most MUST_FILE_BYTES each):
   * what a person asked for by name after it was left out. They pass the same gate, and take nothing from the budget.
   */
  must?: readonly string[];
  /** Wave 33: files and folders under the code paths that are another part's (a split question): not looked into, not listed. */
  skip?: (rel: string) => boolean;
  /**
   * Wave 14b: pieces that a search found, best first, and the tokens they may take of the budget together. They go in before the other
   * files, each as an excerpt of its own. Where a file is sent from its start as well, what that shows of a piece is not sent twice.
   */
  found?: { pieces: readonly FoundPiece[]; tokens: number };
}

/** Files read for one question at most, when the caller gives no other number. */
export const OBJECT_FILES = 24;
/** Bytes of a file that was asked for by name (`must`): the whole of nearly every source file. */
export const MUST_FILE_BYTES = 200_000;

/** Bytes of one file that are included at most from its start, when the caller gives no other number. */
export const OBJECT_FILE_BYTES = 16_000;
/** The lines sent before and after each line of `ObjectExcerptOptions.keep`. */
const KEEP_AROUND = 3;
/** A found piece that is cut for its size keeps this many lines at least, or it is left out. */
const FOUND_LINES_LEAST = 5;

/** The runs of lines around `lines` that lie after line `after` of a file of `total` lines, in order, overlapping ones joined. */
function windowsOf(lines: readonly number[], after: number, total: number): [number, number][] {
  const out: [number, number][] = [];
  for (const n of [...lines].sort((a, b) => a - b)) {
    if (n <= after || n > total) continue;
    const from = Math.max(after + 1, n - KEEP_AROUND);
    const to = Math.min(total, n + KEEP_AROUND);
    const last = out[out.length - 1];
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/** The runs of lines of a file of `total` lines that are in none of `sent` (runs in order, not overlapping). */
function gapsOf(sent: readonly [number, number][], total: number): [number, number][] {
  const out: [number, number][] = [];
  let next = 1;
  for (const [from, to] of sent) {
    if (from > next) out.push([next, from - 1]);
    next = to + 1;
  }
  if (next <= total) out.push([next, total]);
  return out;
}

/** The lines around `best` of a piece (lines `from` to `to`) that take at most `max` bytes with their numbers: as many after it as before it. Null: hardly any. */
function around(all: readonly string[], from: number, to: number, best: number, max: number): [number, number] | null {
  const size = (n: number): number => bytesOf(all[n - 1]!) + String(n).length + 3;
  let [a, b] = [best, best];
  let used = size(best);
  for (let grew = true; grew;) {
    grew = false;
    for (const n of [b + 1, a - 1]) {
      if (n < from || n > to || used + size(n) > max) continue;
      used += size(n);
      [a, b] = [Math.min(a, n), Math.max(b, n)];
      grew = true;
    }
  }
  return used <= max && b - a + 1 >= Math.min(FOUND_LINES_LEAST, to - from + 1) ? [a, b] : null;
}

/**
 * Excerpts of the files under some code paths (the code paths of the objects a person asked about), read through the
 * same gate as the evidence digest (`selectFiles`: must-not-open, scope, the ignore list, hidden paths, the deny-list,
 * binary files, links) and redacted. Ranked: the files the paths name themselves (in the order given), then a README of a named folder, then
 * entry points (shallow first), then the other files (shallow first, by path). Pieces that a search found stand before all of
 * them (`found`). Cut at the budget; what does not fit is listed with the reason. Deterministic for the same code and paths.
 */
export function objectExcerpts(code: CodeSource, intake: Pick<Intake, "mustNotOpen" | "scope">, paths: string[], opts: ObjectExcerptOptions): ObjectExcerpts {
  const gate = sourcesOnly(selectFiles(code, intake, opts.ignore ?? [], opts.own));
  const maxFiles = opts.maxFiles ?? OBJECT_FILES;
  const maxFile = opts.maxFileBytes ?? OBJECT_FILE_BYTES;
  const skip = opts.skip ?? (() => false);
  const budgetBytes = Math.max(0, Math.floor(opts.budgetTokens * 4));
  // In the order given (an object's code paths are in the order a person listed them).
  const roots = [...new Set(paths.map((p) => trimSlashes(p.replace(/\\/g, "/"))).filter((p) => p && p !== "."))];
  const named: string[] = [];
  const found: string[] = [];
  const dirs: string[] = [];
  let walked = 0;
  const walkLimit = maxFiles * 8;
  for (const r of roots) {
    if (skip(r)) continue;
    const k = code.hasRoot ? code.kind(r) : null;
    if (k === "file") named.push(r);
    else if (k === "dir") dirs.push(r);
  }
  // Breadth first, so shallow files come before deep ones; hidden names are never walked into.
  const queue = [...dirs];
  while (queue.length && walked < walkLimit) {
    const d = queue.shift()!;
    for (const e of [...code.list(d)].sort((a, b) => cmp(a.name, b.name))) {
      if (e.name.startsWith(".")) continue;
      const rel = d ? `${d}/${e.name}` : e.name;
      if (skip(rel)) continue;
      if (++walked > walkLimit) break;
      if (e.type === "dir") queue.push(rel);
      else found.push(rel);
    }
  }
  const must = [...new Set(opts.must ?? [])];
  const ranked: string[] = [];
  const seen = new Set<string>(must);
  const push = (rel: string) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    ranked.push(rel);
  };
  named.forEach(push);
  found.filter((p) => README.test(posix.basename(p)) && dirs.includes(dirOf(p))).forEach(push);
  found
    .filter((p) => ENTRY.test(posix.basename(p)))
    .sort((a, b) => depthOf(a) - depthOf(b) || cmp(a, b))
    .forEach(push);
  [...found].sort((a, b) => depthOf(a) - depthOf(b) || cmp(a, b)).forEach(push);

  const entries: ObjectExcerpt[] = [];
  const leftOut: LeftOut[] = [];
  let used = 0;
  const budgetNote = `did not fit in the budget of ${opts.budgetTokens} tokens`;
  let files = 0;
  /** One excerpt into `entries` when it fits (or must go in). */
  const add = (rel: string, lines: string[], note: string, redactions: number, first?: number, forced = false): boolean => {
    const { entry, size } = excerpt(rel, lines, note, redactions, first);
    if (!forced && used + size > budgetBytes) return false;
    entries.push(entry);
    if (!forced) used += size;
    return true;
  };
  for (const rel of must) {
    const r = gate.read(rel);
    if ("refused" in r) {
      leftOut.push({ path: rel, reason: `not opened: ${r.refused}` });
      continue;
    }
    const { lines, total } = cutLines(r.text, MUST_FILE_BYTES);
    const cut = lines.length < total;
    add(rel, lines, cut ? `first ${lines.length} of ${total} lines` : `${total} lines`, cut ? hiddenIn(lines, r.redactions) : r.redactions, undefined, true);
    if (cut) entries[entries.length - 1]!.unsent = { after: lines.length, ranges: gapsOf([[1, lines.length]], total) };
  }

  const asked = entries.length;

  // What a search found, in its order.
  const slots: { rel: string; from: number; to: number; total: number; entry: ObjectExcerpt; size: number }[] = [];
  let foundRoom = Math.max(0, Math.floor((opts.found?.tokens ?? 0) * 4));
  for (const [n, p] of (opts.found?.pieces ?? []).entries()) {
    if (must.includes(p.path) || skip(p.path)) continue;
    const r = gate.read(p.path);
    if ("refused" in r) continue; // closed since the search
    const all = cutLines(r.text, Infinity).lines;
    let [from, to] = [p.first, Math.min(p.last, all.length)];
    if (from < 1 || from > to) continue;
    const found = { rank: n + 1, words: p.words };
    const room = Math.min(foundRoom, budgetBytes - used);
    let made = piece(p.path, all, from, to, r.redactions, found);
    if (made.size > room) {
      // In a small context window the best piece is cut to what there is room for; the others are not worth a few lines each.
      const lines = slots.length ? null : around(all, from, to, Math.min(Math.max(p.line, from), to), room - made.around);
      if (!lines) continue;
      [from, to] = lines;
      made = piece(p.path, all, from, to, r.redactions, found);
      if (made.size > room) continue;
    }
    slots.push({ rel: p.path, from, to, total: all.length, entry: made.entry, size: made.size });
    foundRoom -= made.size;
    used += made.size;
  }
  const foundIn = (rel: string) => slots.filter((x) => x.rel === rel);
  /** Of a file that does not go in itself: what was found of it is sent, and the rest is named. */
  const onlyFound = (rel: string, by: "cap" | "files"): boolean => {
    const [best, ...more] = foundIn(rel);
    if (!best) return false;
    const runs = [best, ...more].map((x): [number, number] => [x.from, x.to]).sort((x, y) => x[0] - y[0]);
    const ranges = gapsOf(runs, best.total);
    if (ranges.length) best.entry.unsent = { after: 0, ranges, found: by };
    return true;
  };

  for (const rel of ranked) {
    if (files >= maxFiles) {
      if (!onlyFound(rel, "files")) leftOut.push({ path: rel, reason: `only ${maxFiles} files are read for one question` });
      continue;
    }
    const r = gate.read(rel);
    if ("refused" in r) {
      leftOut.push({ path: rel, reason: `not opened: ${r.refused}` });
      continue;
    }
    const { lines, total } = cutLines(r.text, typeof maxFile === "number" ? maxFile : maxFile(rel));
    const cut = lines.length < total;
    const windows = cut && opts.keep ? windowsOf(opts.keep(rel, r.text), lines.length, total) : [];
    const note = windows.length ? `lines 1-${lines.length} of ${total}` : cut ? `first ${lines.length} of ${total} lines` : `${total} lines`;
    const redactions = cut ? hiddenIn(lines, r.redactions) : r.redactions;
    const mine = foundIn(rel);
    if (mine.length) {
      // From its start the file shows some of what was found of it: those lines are not sent twice, and their room is the file's.
      const all = cutLines(r.text, Infinity).lines;
      const whole = excerpt(rel, lines, note, redactions);
      const left = mine.map((x) => {
        if (x.to <= lines.length) return null;
        if (x.from > lines.length) return x;
        const rest = piece(rel, all, lines.length + 1, x.to, r.redactions, x.entry.sent.found!);
        return { ...x, from: lines.length + 1, entry: rest.entry, size: rest.size };
      });
      const kept = left.filter((x) => x !== null);
      const sum = (l: readonly { size: number }[]): number => l.reduce((n, x) => n + x.size, 0);
      const now = used - sum(mine) + sum(kept) + whole.size;
      if (now > budgetBytes) {
        onlyFound(rel, "cap");
        continue;
      }
      used = now;
      files++;
      const ranges = gapsOf([[1, lines.length], ...kept.map((x): [number, number] => [x.from, x.to]).sort((x, y) => x[0] - y[0])], total);
      if (ranges.length) whole.entry.unsent = { after: lines.length, ranges };
      // It stands where the best piece stood that it shows, so that it is as safe as that one was.
      const head = { ...mine[0]!, from: 1, to: lines.length, entry: whole.entry, size: whole.size };
      const shown = left.indexOf(null);
      if (shown < 0) entries.push(whole.entry);
      for (const [i, x] of mine.entries()) slots.splice(slots.indexOf(x), 1, ...(i === shown ? [head] : []), ...(left[i] ? [left[i]] : []));
      continue;
    }
    const before = entries.length;
    const after = add(rel, lines, note, redactions) ? lines.length : 0;
    /** The runs of lines sent, in order. */
    const sent: [number, number][] = after ? [[1, after]] : [];
    if (windows.length) {
      const all = cutLines(r.text, Infinity).lines;
      for (const [from, to] of windows) {
        const part = all.slice(from - 1, to);
        if (add(rel, part, `lines ${from}-${to} of ${total}`, hiddenIn(part, r.redactions), from)) sent.push([from, to]);
      }
    }
    const first = entries[before];
    if (!first) {
      leftOut.push({ path: rel, reason: budgetNote });
      continue;
    }
    files++;
    const ranges = gapsOf(sent, total);
    if (ranges.length) first.unsent = { after, ranges };
  }
  if (walked > walkLimit) leftOut.push({ path: "(more files)", reason: `the folders hold more than ${walkLimit} entries; only the first were looked at` });
  // What was asked for by name, then what a search found (file by file, by the best piece of each, and in a file from top to bottom), then the
  // others in the order of their rank.
  const byFile = [...new Set(slots.map((x) => x.rel))].flatMap((rel) => foundIn(rel).sort((x, y) => x.from - y.from));
  entries.splice(asked, 0, ...byFile.map((x) => x.entry));
  return { entries, leftOut };
}

/** The code block text for some excerpts, with what was left out. */
export function objectExcerptText(entries: ObjectExcerpt[], leftOut: LeftOut[]): string {
  const parts = [`File excerpts (${entries.length}); values that looked secret are shown as •••`, ...entries.map((e) => `\n${e.block}`)];
  if (leftOut.length) {
    parts.push("", `Left out (${leftOut.length}):`);
    leftOut.slice(0, MAX_LEFT_OUT_LINES).forEach((l) => parts.push(oneRow(`- ${l.path} (${l.reason})`)));
    if (leftOut.length > MAX_LEFT_OUT_LINES) parts.push(`- and ${leftOut.length - MAX_LEFT_OUT_LINES} more`);
  }
  return parts.join("\n") + "\n";
}
