/**
 * The digests of a project (COD-13, Wave 22): a short description of the code of each container and component of the main model, made from the files
 * by fixed rules, with no LLM and no network, and kept beside the model as review data (`architecture/import/digests/`, digestStore.ts).
 *
 *   buildDigests(project, ...)     reads the code and writes the digests; only when somebody asks for it
 *   digestStates(project, ...)     which of them are up to date, and why not; writes nothing
 *   DigestShelf                    the digests as they are stored, each read once: for a prompt or a page that needs some of them
 *   readPartDigest, partMarkdown, partLines, mapText   one digest, as data and as text
 *
 * **Whose a file is**: the part's with the longest code path above it. Two parts with the same code path both have it. So a container's own record
 * holds only what no component inside has, and what is shown of the container is put together from its record and theirs. One changed file makes one
 * record out of date, and with it the container around it and the map.
 *
 * **Which files count**: code (`classOf`). Tests, samples, docs, data and files of types dp does not know are only counted. That is judged below the part's code path, so a part whose
 * code path itself lies in `examples/` keeps its files. What dp may not open (`fileGate`, with dp's built-in dot paths only, since the digests are
 * shared), and what git ignores, is as if it were not there.
 *
 * **Closed later**: a record that names a path which dp may not open any more, wherever it names it, is not shown and not sent (`closed`), until it
 * is built again.
 *
 * **Work.** Reading and masking a few thousand files takes seconds. It is done in slices, so that a server answers others meanwhile; one build at a
 * time runs for a project. The result depends on the files, the scan and the model, never on the time or on the order of the disk.
 */

import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { factLine } from "../assistant/codeExcerpts.js";
import { codeGateOf, fileGate } from "../assistant/fileGate.js";
import { codeOf } from "../assistant/localKey.js";
import { namesClosed } from "../assistant/openNow.js";
import { redactText, secretIn } from "../assistant/redact.js";
import { classOf, type FileClass } from "../assistant/retrieval/files.js";
import { cleanRel, codeFolderNow, diskCodeOf, FILES_MAX, MAX_BYTES, NO_CODE_FOLDER, realCodeRoot, type CodeGate, type CodeSource } from "../core/codeFiles.js";
import { READER_VERSION } from "../core/codePatterns.js";
import { definitionsIn, entryPointIn } from "../core/codeReader.js";
import { BINARY_PROBE, pathsOf } from "../core/codeSearch.js";
import { hideFolders } from "../core/codeView.js";
import { NO_DOTS } from "../core/dotPaths.js";
import { isCodeFile, languageOf, unknownEnding } from "../core/fileTypes.js";
import { gitIgnored } from "../core/gitIgnored.js";
import { ImportReader, readsImports } from "../core/importReader.js";
import { logError } from "../core/logContext.js";
import { buildIndex, ModelError, storedCodePaths, storedKeyCode } from "../core/modelEdits.js";
import type { Project } from "../core/project.js";
import { deepEqual, realLoose, withRealpathMemo } from "../core/util.js";
import type { Workspace } from "../core/workspace.js";
import * as words from "../shared/digestWords.js";
import type {
  DigestBuildResult,
  DigestChange,
  DigestLevel,
  DigestMapState,
  DigestResponse,
  DigestRow,
  DigestsResponse,
  DigestState,
  DigestSummaryText,
  GoneDigest,
  KeyCodeEntry,
} from "../shared/types.js";
import {
  canName,
  compareFiles,
  digestLines,
  digestMarkdown,
  factsHash,
  fileCount,
  filesNamed,
  joinedFingerprint,
  makeRecord,
  MAP_DEPTH,
  MAP_STEM,
  mapMark,
  mapMarkdown,
  markOf,
  namesOf,
  unknownIn,
  othersCount,
  othersOf,
  parseRecord,
  RECORD_MAX_BYTES,
  recordHash,
  recordText,
  stemOf,
  textHash,
  withMark,
  type DigestFact,
  type DigestLine,
  type DigestRecord,
  type FileFinds,
  type FileRow,
  type LivePart,
  type MapInput,
  type OtherFiles,
  type PartImport,
  type PartView,
} from "./digestFacts.js";
import { digestFile, leftoverOf, mapFile, openDigestFolder, readBuilt, readRecord, readText, removeFiles, strayNames, textInPlace, writeBuilt, writeIfNew, type Leftover } from "./digestStore.js";
import { acceptedFile, acceptedIn, readProposal, sameSummary, summaryHash } from "./digestSummaries.js";
import type { Intake } from "./intake.js";
import { cmp, lastName, pathIndex, push, TOP } from "./interviewGround.js";
import { openOnly, openPaths } from "./openOnly.js";
import { readEvidence } from "./scan.js";

/** A build runs already: for a route, 409. */
export class DigestsBusy extends ModelError {
  constructor() {
    super(words.BUILD_RUNS);
  }
}
/** Why no digest can be built or looked at, in words for a person. */
export class DigestsRefused extends ModelError {}

/** How long one slice of work may hold the server. */
const SLICE_MS = 15;
/** Paths judged, and files whose imports are followed, before the clock is looked at. */
const PATHS_AT_ONCE = 200;
const IMPORTERS_AT_ONCE = 16;
const IMPORTERS_AT_ONCE_CHARS = 200_000;
/** Files git is asked about at once: nobody else is served meanwhile, and each question starts git and goes through the repository's whole index. */
const IGNORED_AT_ONCE = 2_000;
/** How long a look that a page asked for reads files. */
export const LOOK_BUDGET_MS = 2_000;
/** Records of one look, together: no real project comes near it. */
const RECORDS_MAX_BYTES = 64 * 1024 * 1024;
/** And what is read of the files of parts that are gone. */
const LEFTOVERS_MAX_BYTES = 64 * 1024 * 1024;
/** Files, and facts of a scan, counted once for each part that has them: many parts with one code path have all of it each. */
const SHARES_MAX = 1_000_000;

/** Work in slices: `breathe` lets others be served when this slice was long enough. */
class Slices {
  #end = performance.now() + SLICE_MS;
  constructor(private readonly signal?: AbortSignal) {}
  async breathe(): Promise<void> {
    if (performance.now() > this.#end) {
      await new Promise((r) => setImmediate(r));
      this.#end = performance.now() + SLICE_MS;
    }
    if (this.signal?.aborted) throw new DigestsRefused(words.NOBODY_WAITS);
  }
}

// ------------------------------------------------------------------ the parts of the model

/** A container or component with code paths, or a container that has such a component inside. */
interface Part {
  id: string;
  name: string;
  level: DigestLevel;
  parent: string;
  parentName: string;
  /** Its code paths, clean, in order; "." is the whole code folder. */
  paths: readonly string[];
  keyCode: readonly KeyCodeEntry[];
  /** The IDs of the components inside that have code paths. */
  inside: readonly string[];
}

interface Parts {
  /** In the order of the model, each container before what is inside. */
  all: ReadonlyMap<string, Part>;
  systems: readonly { id: string; name: string; containers: readonly string[] }[];
  /** Containers and components that are not in `all`. */
  noCode: number;
  /** The parts a file belongs to, each with the code path it has it by. */
  ownersOf: (file: string) => readonly { part: Part; path: string }[];
}

const NO_PARTS: Parts = { all: new Map(), systems: [], noCode: 0, ownersOf: () => [] };

const cleanPaths = (paths: readonly string[]): string[] =>
  [
    ...new Set(
      paths.flatMap((p) => {
        const clean = cleanRel(p);
        return clean === null ? [] : [clean || TOP];
      }),
    ),
  ].sort(cmp);

function partsOf(ws: Workspace): Parts {
  const idx = buildIndex(ws);
  const all = new Map<string, Part>();
  const systems: { id: string; name: string; containers: string[] }[] = [];
  let noCode = 0;
  const partOf = (id: string, level: DigestLevel, parent: { id: string; name: string }, inside: readonly string[]): Part => {
    const el = idx.el(id);
    return { id, name: el.name, level, parent: parent.id, parentName: parent.name, paths: cleanPaths(storedCodePaths(el)), keyCode: storedKeyCode(el), inside };
  };
  for (const s of ws.model.softwareSystems) {
    const containers: string[] = [];
    for (const c of s.containers ?? []) {
      const components = (c.components ?? []).map((k) => partOf(k.id, "c3", c, [])).filter((k) => k.paths.length || (noCode++, false));
      const container = partOf(
        c.id,
        "c2",
        s,
        components.map((k) => k.id),
      );
      if (!container.paths.length && !components.length) {
        noCode++;
        continue;
      }
      containers.push(c.id);
      for (const p of [container, ...components]) all.set(p.id, p);
    }
    if (containers.length) systems.push({ id: s.id, name: s.name, containers });
  }
  const held = [...all.values()].flatMap((part) => part.paths.map((path) => ({ part, path })));
  return { all, systems, noCode, ownersOf: pathIndex(held, (h) => [h.path]) };
}

/** Whether a file is code, one of the others that are counted, or nothing (`classOf`), as the part sees it that has it by the code path `path`. */
function classIn(file: string, codePath: string): FileClass | null {
  const cls = classOf(file);
  if (cls !== "late" || codePath === TOP) return cls;
  // What makes it a test or a sample can lie in the code path itself: then the part is about just that.
  const last = lastName(codePath);
  const below = file === codePath ? last : file.slice(codePath.length + 1);
  const inside = classOf(below);
  if (inside !== "late") return inside;
  // "com" at the end of the code path makes the "example" behind it a part of a package name.
  const withLast = file === codePath ? "late" : classOf(`${last}/${below}`);
  if (withLast !== "late") return withLast;
  return file === codePath && isCodeFile(file) ? "code" : "late";
}

/** What a file is counted as (`othersOf`). `classOf` calls everything data that is neither code nor text. */
const kindOf = (file: string, cls: FileClass): string => (cls === "data" ? (unknownEnding(file) ?? cls) : cls);
const addOne = (kinds: Map<string, number>, kind: string): void => void kinds.set(kind, (kinds.get(kind) ?? 0) + 1);

// ------------------------------------------------------------------ what dp may open

interface Rules {
  gate: CodeGate;
  intake: Intake;
  /** The rule for a path that can be a folder: a code path, a component folder of the scan. */
  places: ReturnType<typeof openPaths>;
  /** Whether a path lies in the project's own folders. */
  own: (rel: string) => boolean;
  /** What the project closes, to tell whether it changed meanwhile. */
  closes: string;
  /** Whether a text that dp did not make itself names a closed path. */
  inText: (text: string) => boolean;
}

function rulesOf(project: Project, source: CodeSource): Rules | { problem: string } {
  const files = fileGate({ project, view: { code: source } });
  if ("problem" in files) return files;
  const { intake, ignore, own } = files;
  const ignored = ignore.filter((x) => !x.includes(":")); // the ID of a candidate, no path
  return {
    gate: codeGateOf(files.gate),
    intake,
    places: openPaths(intake, ignore),
    own,
    closes: recordHash(JSON.stringify([intake.mustNotOpen, intake.scope.exclude, intake.scope.include, ignored])),
    inText: (text) => withRealpathMemo(() => namesClosed(source, files)(text)),
  };
}

/** What the project closes at this moment: another text than that of a shelf means that something was closed or opened since. Null: dp cannot tell. */
export function closesNow(project: Project, source: CodeSource): string | null {
  const now = rulesOf(project, source);
  return "problem" in now ? null : now.closes;
}

const placeOpen = (rules: Rules, source: CodeSource, rel: string): boolean => {
  const dots = source.dots ?? NO_DOTS;
  return rel === TOP || (rules.places.folder(rel) && (dots.folder(rel) || dots.file(rel)));
};
const folderOpen = (rules: Rules, source: CodeSource, rel: string): boolean => rel === TOP || (rules.places.folder(rel) && (source.dots ?? NO_DOTS).folder(rel));

/** The code paths of a part that a record names: only those dp may open, or a part with a closed one could never be up to date. */
const openPathsOf = (part: Part, rules: Rules, source: CodeSource): string[] => part.paths.filter((p) => (p === TOP || canName(p)) && placeOpen(rules, source, p));

// ------------------------------------------------------------------ the files

/** The files of a part. */
interface Owned {
  code: string[];
  others: OtherFiles;
}
interface Listed {
  /** Every file there is, open or not, in path order. */
  names: readonly string[];
  /** Every file that dp may open and git does not ignore, in path order. */
  files: readonly string[];
  owned: ReadonlyMap<string, Owned>;
  /** By the code files of parts: what says that a file is as it was (`stampOf`), or null when that cannot be told yet. */
  stamps: ReadonlyMap<string, string | null>;
  /** The code folder has more files than dp lists: only those below code paths are here. */
  cut: boolean;
  /** There is a code file at all, of whatever part, open or not; the project's own folders do not count. */
  hasCode: boolean;
}

/** Whether something in `names` (in order) is `p` or lies below it. */
function hasBelow(names: readonly string[], p: string): boolean {
  const from = (x: string): string | undefined => {
    let [lo, hi] = [0, names.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (names[mid]! < x) lo = mid + 1;
      else hi = mid;
    }
    return names[lo];
  };
  return from(p) === p || !!from(`${p}/`)?.startsWith(`${p}/`);
}

/**
 * The names of the files. A build and a look have to go by the same list, whichever parts they are about, so it is always made the same way: the
 * whole code folder, and a code path that is not in that by itself: one behind a link, or in a folder no listing goes into, such as `build/`.
 */
function namesOfFiles(source: CodeSource, parts: Parts): { names: string[]; cut: boolean } {
  return withRealpathMemo(() => {
    const whole = pathsOf(source, null);
    const codePaths = [...new Set([...parts.all.values()].flatMap((p) => p.paths))];
    const also = whole.cut ? codePaths : codePaths.filter((p) => p !== TOP && !hasBelow(whole.paths, p));
    const below = also.length ? pathsOf(source, { id: "", paths: also }) : { paths: [], cut: false };
    if (below.cut) throw new DigestsRefused(words.tooManyFiles(FILES_MAX));
    const names = whole.cut ? below.paths : below.paths.length ? [...new Set([...whole.paths, ...below.paths])].sort(cmp) : whole.paths;
    // A name that `cleanRel` changes would be judged as another file than the one that is read.
    return { names: names.filter((n) => cleanRel(n) === n), cut: whole.cut };
  });
}

/** `only`: the files of these parts alone. */
async function listCode(project: Project, source: CodeSource, rules: Rules, parts: Parts, only: ReadonlySet<string> | null, slices: Slices): Promise<Listed> {
  const root = realCodeRoot(project);
  const { names, cut } = namesOfFiles(source, parts);
  await slices.breathe();
  const mine = only ? names.filter((n) => parts.ownersOf(n).some((o) => only.has(o.part.id))) : names;
  const allowed: string[] = [];
  const stamps = new Map<string, string | null>();
  for (let at = 0; at < mine.length; at += PATHS_AT_ONCE) {
    withRealpathMemo(() => {
      for (const rel of mine.slice(at, at + PATHS_AT_ONCE)) {
        if (!rules.gate.allows(rel)) continue;
        allowed.push(rel);
        const real = parts.ownersOf(rel).length && root !== null ? source.resolved?.(rel) : null;
        if (typeof real === "string") stamps.set(rel, stampOf(path.join(root!, real)));
      }
    });
    await slices.breathe();
  }
  const ignored = await ignoredOf(project, allowed, slices);
  const files = ignored.size ? allowed.filter((f) => !ignored.has(f)) : allowed;
  const tally = new Map<string, { code: string[]; kinds: Map<string, number> }>();
  let shares = 0;
  for (const file of files) {
    const owners = parts.ownersOf(file);
    if ((shares += owners.length) > SHARES_MAX) throw new DigestsRefused(words.TOO_MUCH_SHARED);
    for (const { part, path: by } of owners) {
      const cls = classIn(file, by);
      if (cls === null) continue;
      const of = tally.get(part.id) ?? { code: [], kinds: new Map<string, number>() };
      tally.set(part.id, of);
      if (cls === "code") of.code.push(file);
      else addOne(of.kinds, kindOf(file, cls));
    }
  }
  const owned = new Map<string, Owned>([...tally].map(([id, { code, kinds }]) => [id, { code, others: othersOf(kinds) }]));
  await slices.breathe();
  // Then a build would write empty digests over good ones.
  const isCode = (f: string): boolean => parts.ownersOf(f).some((o) => classIn(f, o.path) === "code");
  if (ignored.size && ![...owned.values()].some((o) => o.code.length) && allowed.some(isCode)) {
    if (!only) throw new DigestsRefused(words.ALL_IGNORED);
    // Of these parts git ignores all: whether it does of every part, only the whole list says.
    await listCode(project, source, rules, parts, null, slices);
  }
  return { names, files, owned, stamps, cut, hasCode: withRealpathMemo(() => names.some((n) => isCodeFile(n) && !rules.own(n))) };
}

/** Those of `paths` that git ignores. */
async function ignoredOf(project: Project, paths: readonly string[], slices: Slices): Promise<ReadonlySet<string>> {
  const ignored = new Set<string>();
  for (let at = 0; at < paths.length; at += IGNORED_AT_ONCE) {
    try {
      for (const f of gitIgnored(project.codeRoot!, paths.slice(at, at + IGNORED_AT_ONCE))) ignored.add(f);
    } catch (e) {
      logError("Git could not say which files it ignores, so dp cannot tell which files belong into the digests", e);
      throw new DigestsRefused(words.GIT_CANNOT_SAY);
    }
    await slices.breathe();
  }
  return ignored;
}

/**
 * What the last scan found, by part, without what is closed by now or what git ignores; null when there is no scan. A fact for each source file would
 * only repeat the list of files. `only`: for these parts alone.
 */
async function factsByPart(
  { project, parts, rules, source }: { project: Project; parts: Parts; rules: Rules; source: CodeSource },
  listed: Listed,
  only: ReadonlySet<string> | null,
  slices: Slices,
): Promise<ReadonlyMap<string, DigestFact[]> | null> {
  const evidence = readEvidence(project.root);
  if (!evidence) return null;
  const all = openOnly(evidence, rules.intake).facts.filter((f) => f.level !== "c4" && parts.ownersOf(f.path).some((o) => !only || only.has(o.part.id)));
  const open: DigestFact[] = [];
  for (let at = 0; at < all.length; at += PATHS_AT_ONCE) {
    withRealpathMemo(() => {
      for (const f of all.slice(at, at + PATHS_AT_ONCE)) {
        const folder = f.kind === "component-dir";
        // The path and the ID go into the record as they are.
        if ((f.path !== TOP && !canName(f.path)) || secretIn(f.id) !== null) continue;
        if (f.path !== TOP && !(folder ? folderOpen(rules, source, f.path) : rules.gate.closed(f.path) === null)) continue;
        // The record has a hash over all facts, so what looks like a secret has to be out of them before.
        const line = redactText(factLine(f));
        if (!line.failed) open.push({ id: f.id, path: f.path, ...(folder ? { folder: true as const } : {}), line: line.text });
      }
    });
    await slices.breathe();
  }
  // What the listing has, git was asked about already.
  const known = new Set(listed.files);
  const ask = [...new Set(open.flatMap((f) => (f.path === TOP || known.has(f.path) || (f.folder && hasBelow(listed.files, f.path)) ? [] : [f.path])))];
  const ignored = await ignoredOf(project, ask, slices);
  const shut = await foldersShut(
    open.flatMap((f) => (f.folder && f.path !== TOP ? [f.path] : [])),
    { project, rules, whole: !only },
    listed,
    slices,
  );
  const out = new Map<string, DigestFact[]>();
  let shares = 0;
  for (const f of open) {
    const owners = ignored.has(f.path) || (f.folder && shut.has(f.path)) ? [] : parts.ownersOf(f.path);
    if ((shares += owners.length) > SHARES_MAX) throw new DigestsRefused(words.TOO_MUCH_SHARED);
    for (const { part } of owners) push(out, part.id, f);
  }
  for (const list of out.values()) list.sort((a, b) => cmp(a.id, b.id) || cmp(a.line, b.line));
  return out;
}

/** Those of `folders` that hold files, and none that dp may open and git does not ignore: a pattern such as `gen/*` ignores the files and not the folder. */
async function foldersShut(folders: readonly string[], o: { project: Project; rules: Rules; whole: boolean }, listed: Listed, slices: Slices): Promise<ReadonlySet<string>> {
  const shut = new Set(folders.filter((p) => !hasBelow(listed.files, p) && hasBelow(listed.names, p)));
  if (!shut.size || o.whole) return shut;
  // The list of open files is of some parts only: what other parts have in these folders is asked for here.
  const above = (file: string): string[] => {
    const out: string[] = [];
    for (let at = file.lastIndexOf("/"); at > 0; at = file.lastIndexOf("/", at - 1)) if (shut.has(file.slice(0, at))) out.push(file.slice(0, at));
    return out;
  };
  const rest = listed.names.filter((n) => above(n).length);
  const allowed: string[] = [];
  for (let at = 0; at < rest.length; at += PATHS_AT_ONCE) {
    allowed.push(...withRealpathMemo(() => rest.slice(at, at + PATHS_AT_ONCE).filter((n) => o.rules.gate.allows(n))));
    await slices.breathe();
  }
  const ignored = await ignoredOf(o.project, allowed, slices);
  for (const n of allowed) if (!ignored.has(n)) for (const p of above(n)) shut.delete(p);
  return shut;
}

const NOTHING: Owned = { code: [], others: { docs: 0, data: 0, late: 0 } };
const hasFiles = ({ code, others }: Owned): boolean => code.length + othersCount(others) > 0;

/** A file written in the last moments can be written again with the same times, on a disk that keeps them roughly. */
const SETTLED_NS = 2_000_000_000n;

/** What of a file changes when its text does, or null for one that changed just now or is not there. The change time counts too: the other one can be set to anything. */
function stampOf(file: string): string | null {
  const st = fs.statSync(file, { bigint: true, throwIfNoEntry: false });
  if (!st) return null;
  const last = st.mtimeNs > st.ctimeNs ? st.mtimeNs : st.ctimeNs;
  return BigInt(Date.now()) * 1_000_000n - last < SETTLED_NS ? null : [st.size, st.mtimeNs, st.ctimeNs, st.ino, st.dev].join(":");
}

/**
 * The rows of files that were read, by code folder and path, each with the file's stamp: a second look reads only what changed. In memory only.
 * A row depends on the file's bytes and on how dp masks, and the masking has no setting that applies here (`redactText`), so it is the same as long as
 * the process runs.
 */
const remembered = new Map<string, Map<string, { stamp: string; row: FileRow }>>();
const REMEMBERED_MAX = 2 * FILES_MAX;

/** What is remembered of a project's code folder, which becomes the one used last. */
function rowsKnown(project: Project): Map<string, { stamp: string; row: FileRow }> {
  const root = realCodeRoot(project) ?? "";
  const known = remembered.get(root) ?? new Map();
  remembered.delete(root);
  remembered.set(root, known);
  let all = [...remembered.values()].reduce((n, m) => n + m.size, 0);
  for (const [oldest, rows] of remembered) {
    if (all <= REMEMBERED_MAX) break;
    all -= rows.size;
    if (rows === known) rows.clear();
    else remembered.delete(oldest);
  }
  return known;
}

/** Reads one file: its row, and its masked text when it has one. Null: it is gone, or closed by now. The gate is asked in the same breath as the file is read. */
function readFile(source: CodeSource, gate: CodeGate, rel: string): { row: FileRow; masked: string | null } | null {
  return withRealpathMemo(() => {
    const size = gate.allows(rel) ? (source.sizeOf?.(rel) ?? null) : null;
    if (size === null) return null;
    const not = (why: Exclude<words.NotReadWhy, "imports">): { row: FileRow; masked: null } => ({ row: [rel, null, size, why], masked: null });
    if (size > MAX_BYTES) return not("large");
    const text = source.read(rel);
    if (text === null) return not("refused");
    if (text.slice(0, BINARY_PROBE).includes("\u0000")) return not("binary");
    const masked = gate.mask(rel, text);
    return masked === null ? not("unmasked") : { row: [rel, textHash(masked)], masked };
  });
}

// ------------------------------------------------------------------ the digests as they are stored

/** What is stored of one part itself. */
type Own = { record: DigestRecord; hash: string } | { problem: words.RecordProblem } | "none";

/** A digest as it is stored, for whoever shows or sends it. */
export interface StoredDigest {
  id: string;
  name: string;
  level: DigestLevel;
  /** `ready`: it can be shown. Whether it is up to date is another question (`digestStates`). */
  state: "ready" | Exclude<DigestState, "current" | "changed">;
  /** Why it cannot be shown, in words; "" when it can. */
  why: string;
  /** Its own record: null unless it is `ready`, and for a container all of whose code belongs to the parts inside. */
  record: DigestRecord | null;
  /** The records of the parts inside a container. */
  inside: readonly { id: string; record: DigestRecord }[];
  /** Every record it is made from was built on this computer. */
  builtHere: boolean;
  /** The same as long as all of them say the same (of a container: over its record and theirs); null unless it is `ready`. */
  fingerprint: string | null;
}

/**
 * The stored digests of a project, each read once and judged once: whoever needs several of them for one answer takes them all from one shelf, so that
 * they fit together. It reads the main model, the rules of what is closed and the records, never the code. Making one never throws: `problem` says why
 * it has nothing.
 */
export class DigestShelf {
  readonly source: CodeSource;
  readonly parts: Parts;
  readonly rules: Rules | null;
  readonly dir: string | null;
  readonly problem: string | null;
  readonly #own = new Map<string, Own>();
  readonly #open = new Map<string, boolean>();
  readonly #closed = new Map<DigestRecord, boolean>();
  #built: ReadonlyMap<string, string> | null = null;
  #bytes = 0;

  constructor(readonly project: Project) {
    this.source = diskCodeOf(project);
    let [parts, rules, dir, problem]: [Parts, Rules | null, string | null, string | null] = [NO_PARTS, null, null, null];
    try {
      parts = partsOf(project.workspace);
      const got = rulesOf(project, this.source);
      if ("problem" in got) problem = `No code file may be opened: ${got.problem}`;
      else rules = got;
      dir = openDigestFolder(project.root, false);
    } catch (e) {
      problem = e instanceof ModelError ? e.message : words.cannotRead(codeOf(e));
    }
    [this.parts, this.rules, this.dir, this.problem] = [parts, rules, dir, problem];
  }

  /** The record of a part itself, as it is stored. */
  own(id: string): Own {
    let own = this.#own.get(id);
    if (own === undefined) {
      const got = this.dir === null ? "none" : this.#bytes > RECORDS_MAX_BYTES ? ({ problem: "room", bytes: 0 } as const) : readRecord(this.dir, id);
      if (got !== "none") this.#bytes += got.bytes;
      this.#own.set(id, (own = got));
    }
    return own;
  }
  record(id: string): DigestRecord | null {
    const own = this.own(id);
    return own !== "none" && "record" in own ? own.record : null;
  }

  /** These files may be opened: they were just asked for. */
  knowOpen(files: Iterable<string>): void {
    for (const f of files) this.#open.set(f, true);
  }

  /** Nothing of this record is shown any more. */
  close(record: DigestRecord): void {
    this.#closed.set(record, true);
  }
  /** Whether a record names a path that is closed now, or that nobody can judge. */
  isClosed(record: DigestRecord): boolean {
    let closed = this.#closed.get(record);
    if (closed === undefined) {
      const { rules, source } = this;
      closed =
        !rules ||
        withRealpathMemo(
          () =>
            !record.paths.every((p) => placeOpen(rules, source, p)) ||
            !record.facts.every((f) => !f.folder || folderOpen(rules, source, f.path)) ||
            ![...filesNamed(record)].every((f) => this.#isOpen(rules, f)),
        );
      this.#closed.set(record, closed);
    }
    return closed;
  }
  #isOpen(rules: Rules, file: string): boolean {
    let open = this.#open.get(file);
    if (open === undefined) this.#open.set(file, (open = rules.gate.closed(file) === null));
    return open;
  }
  /** Asks about the files of a record in slices, so that `isClosed` has its answers. */
  private async judge(record: DigestRecord, slices: Slices): Promise<void> {
    const { rules } = this;
    const ask = rules ? [...filesNamed(record)].filter((f) => !this.#open.has(f)) : [];
    for (let at = 0; at < ask.length; at += PATHS_AT_ONCE) {
      withRealpathMemo(() => {
        for (const f of ask.slice(at, at + PATHS_AT_ONCE)) this.#isOpen(rules!, f);
      });
      await slices.breathe();
    }
  }

  /**
   * Reads and judges, in slices, what these digests are made from. `digest`, `partLines` and `partMarkdown` judge a record that was not judged in one
   * go, which for a few containers of a large code folder holds everybody else up for a quarter of a second: a server calls this first.
   */
  async ready(ids: Iterable<string>, signal?: AbortSignal, slices: Slices = new Slices(signal)): Promise<void> {
    for (const id of new Set([...ids].flatMap((x) => [x, ...(this.parts.all.get(x)?.inside ?? [])]))) {
      const record = this.record(id);
      if (record) await this.judge(record, slices);
      await slices.breathe();
    }
  }

  /** The records a digest is put together from: its own, and those of the parts inside a container. */
  records(id: string): DigestRecord[] {
    return [id, ...(this.parts.all.get(id)?.inside ?? [])].flatMap((x) => this.record(x) ?? []);
  }

  builtHere(id: string): boolean {
    this.#built ??= readBuilt(this.project.root);
    const mine = [id, ...(this.parts.all.get(id)?.inside ?? [])].flatMap((x) => {
      const own = this.own(x);
      return own !== "none" && "record" in own ? [this.#built!.get(x) === own.hash] : [];
    });
    return mine.length > 0 && mine.every(Boolean);
  }

  /** Whether a text that an LLM or a person wrote names a path that dp may not open now. */
  namesClosed(text: string): boolean {
    return !this.rules || this.rules.inText(text);
  }

  /** What is told of a part from the model. */
  live(part: Part): LivePart {
    const { rules } = this;
    const { id, name, level, parentName } = part;
    return { id, name, level, parentName, keyCode: rules ? withRealpathMemo(() => part.keyCode.filter((k) => rules.gate.closed(k.path) === null)) : [] };
  }

  readonly ownersOf: PartView["ownersOf"] = (file) => this.parts.ownersOf(file).map((o) => o.part);

  /** What the text of a part is made from. `recordOf`: other records than the stored ones, for a build. */
  view(part: Part, recordOf: (id: string) => DigestRecord | null = (id) => this.record(id)): PartView {
    const inside = part.inside.flatMap((id) => {
      const record = recordOf(id);
      return record ? [{ part: this.live(this.parts.all.get(id)!), record }] : [];
    });
    return { part: this.live(part), record: recordOf(part.id), inside, missing: part.inside.length - inside.length, contains: new Set([part.id, ...part.inside]), ownersOf: this.ownersOf };
  }

  digest(id: string): StoredDigest {
    const part = this.parts.all.get(id);
    const { name, level } = part ?? { name: id, level: "c3" as const };
    const not = (state: Exclude<StoredDigest["state"], "ready">, why: string): StoredDigest => ({ id, name, level, state, why, record: null, inside: [], builtHere: false, fingerprint: null });
    if (this.problem !== null) return not("not-checked", this.problem);
    if (!part) return not("none", noPart(buildIndex(this.project.workspace), id));
    const own = this.own(id);
    const records = this.records(id);
    if (records.some((r) => this.isClosed(r))) return not("closed", words.NAMES_CLOSED);
    if (own !== "none" && "problem" in own) return not("unreadable", words.problemText(own.problem));
    if (!records.length) return not("none", words.NOT_BUILT);
    const inside = part.inside.flatMap((x) => {
      const record = this.record(x);
      return record ? [{ id: x, record }] : [];
    });
    const record = this.record(id);
    const fingerprint =
      part.level === "c3"
        ? record!.fingerprint
        : joinedFingerprint([...(record ? [{ id, fingerprint: record.fingerprint }] : []), ...inside.map((x) => ({ id: x.id, fingerprint: x.record.fingerprint }))]);
    return { id, name, level, state: "ready", why: "", record, inside, builtHere: this.builtHere(id), fingerprint };
  }
}

/** One digest as it is stored. It reads no code file. */
export const readPartDigest = (project: Project, id: string, shelf = new DigestShelf(project)): StoredDigest => shelf.digest(id);

/** What stands for the state of a digest in something that is made from it: the same as long as its code, scan facts and code paths are. */
export const partFingerprint = (project: Project, id: string, shelf = new DigestShelf(project)): string | null => shelf.digest(id).fingerprint;

/** A digest as Markdown, from its record and the model as it is now. Null where nothing may be shown (`readPartDigest` says why). */
export function partMarkdown(project: Project, id: string, shelf = new DigestShelf(project)): string | null {
  const part = shelf.digest(id).state === "ready" ? shelf.parts.all.get(id) : undefined;
  return part ? masked(digestMarkdown(shelf.view(part))) : null;
}

/** The short form for a prompt: lines with IDs, at most `max` characters (default 3,000). */
export function partLines(project: Project, id: string, max?: number, shelf = new DigestShelf(project)): DigestLine[] | null {
  const part = shelf.digest(id).state === "ready" ? shelf.parts.all.get(id) : undefined;
  if (!part) return null;
  return digestLines(shelf.view(part), max).flatMap((l) => {
    const text = masked(l.text);
    if (text === null || masked(l.id) !== l.id) return [];
    // A value that was hidden in it can reach over the end of the piece: then nothing says where that ends.
    const code = l.code === undefined || text.startsWith(l.code) ? {} : { from: "model" as const, code: undefined };
    return [{ ...l, text, ...code }];
  });
}

/** The last net: what looks like a secret is masked in any text that is made here. */
const masked = (text: string): string | null => {
  const marked = withMark("text", text);
  return marked === null ? null : marked.slice(0, marked.lastIndexOf("\n<!--"));
};

// ------------------------------------------------------------------ the map

/** What the map says, from the records that may be shown and the listing. */
function mapInput(shelf: DigestShelf, listed: Listed, recordOf: (id: string) => DigestRecord | null): MapInput {
  const { parts } = shelf;
  let missing = 0;
  const shown = (id: string): DigestRecord | null => {
    const record = recordOf(id);
    return record && !shelf.isClosed(record) ? record : null;
  };
  const systems = [...parts.systems]
    .sort((a, b) => cmp(a.id, b.id))
    .map((s) => ({
      id: s.id,
      name: s.name,
      containers: [...s.containers].sort(cmp).map((id) => {
        const part = parts.all.get(id)!;
        const record = shown(id);
        const inside = [...part.inside].sort(cmp).map((x) => ({ part: shelf.live(parts.all.get(x)!), record: shown(x) }));
        const due = !record && ownRecordDue(part, listed);
        missing += inside.filter((x) => !x.record).length + Number(due);
        return { part: shelf.live(part), record, due, inside };
      }),
    }));
  const folders = new Map<string, { code: number; kinds: Map<string, number> }>();
  const loose = new Map<string, number>();
  for (const file of listed.files) {
    const owners = parts.ownersOf(file);
    const cls = owners.length ? classIn(file, owners[0]!.path) : classOf(file);
    if (cls === null) continue;
    const segments = file.split("/").slice(0, -1);
    for (let depth = 0; depth <= Math.min(MAP_DEPTH, segments.length); depth++) {
      const folder = segments.slice(0, depth).join("/") || TOP;
      const at = folders.get(folder) ?? { code: 0, kinds: new Map<string, number>() };
      folders.set(folder, at);
      if (cls === "code") at.code++;
      else addOne(at.kinds, kindOf(file, cls));
    }
    const place = segments.slice(0, MAP_DEPTH).join("/") || TOP;
    if (cls === "code" && !owners.length) loose.set(place, (loose.get(place) ?? 0) + 1);
  }
  const inOrder = <T>(m: ReadonlyMap<string, T>): [string, T][] => [...m].sort(([a], [b]) => cmp(a === TOP ? "" : a, b === TOP ? "" : b));
  return {
    systems,
    folders: inOrder(folders).map(([p, { code, kinds }]) => ({ path: p, code, others: othersOf(kinds) })),
    loose: inOrder(loose).map(([p, files]) => ({ path: p, files })),
    missing,
    cut: listed.cut,
    ownersOf: shelf.ownersOf,
  };
}

/** The map as Markdown, from the stored digests, the model and the code folder as they are now. Null when dp cannot look at them. */
export async function mapText(project: Project, shelf = new DigestShelf(project), signal?: AbortSignal, had?: DigestListing): Promise<string | null> {
  if (shelf.problem !== null || !shelf.rules || !shelf.source.hasRoot) return null;
  const slices = new Slices(signal);
  try {
    // Listing and judging the whole code folder takes about a second for a large one, so the listing of a look that was just made is used.
    const listed = had?.listed ?? (await listCode(project, shelf.source, shelf.rules, shelf.parts, null, slices));
    shelf.knowOpen(listed.files);
    for (const id of shelf.parts.all.keys()) {
      shelf.own(id);
      await slices.breathe();
    }
    return masked(mapMarkdown(mapInput(shelf, listed, (id) => shelf.record(id))));
  } catch (e) {
    if (e instanceof ModelError) return null;
    throw e;
  }
}

/**
 * Whether a part has a record of its own: a container only when some file is its own, or when nothing inside has code. All of it is told by the parts
 * inside otherwise.
 */
const ownRecordDue = (part: Part, listed: Pick<Listed, "owned">): boolean => part.level === "c3" || !part.inside.length || hasFiles(listed.owned.get(part.id) ?? NOTHING);

// ------------------------------------------------------------------ which are up to date

/** The listing of the whole code folder that a look made (a look without `ids`), for the map that is made right after it. */
export interface DigestListing {
  listed?: Listed;
}

export interface LookOptions {
  listing?: DigestListing;
  /** Only these parts (a container with what is inside); default: all, with the map and the files of parts that are gone. */
  ids?: readonly string[];
  /** Milliseconds for reading files; null: as long as it takes. Default `LOOK_BUDGET_MS`. What was not reached is `not-checked`, and the next look goes on from there. */
  budgetMs?: number | null;
  signal?: AbortSignal | undefined;
  /** The digests that were read before for the same answer. */
  shelf?: DigestShelf;
  /** Also the summaries that nobody accepted yet (default: yes): false for a person who may neither keep nor accept one. */
  proposals?: boolean;
}

/** Where one record stands. */
interface Standing {
  state: DigestState;
  why: string;
  /** What else there is to say, whatever the state: a sentence. */
  also?: string;
  change?: DigestChange;
}

const SAME: Readonly<DigestChange> = {
  changed: 0,
  added: 0,
  gone: 0,
  moved: 0,
  left: 0,
  paths: [],
  counted: true,
  unnamed: false,
  others: false,
  codePaths: false,
  facts: false,
  reader: false,
  inside: 0,
  missing: 0,
};
const PATHS_SHOWN = 10;

/**
 * Where the digests stand against the code as it is now. It writes nothing, and it does not throw: `problem` says why dp cannot look. What is closed is
 * judged first and always; only reading files takes from the budget.
 */
export async function digestStates(project: Project, o: LookOptions = {}): Promise<DigestsResponse> {
  const shelf = o.shelf ?? new DigestShelf(project);
  const { parts } = shelf;
  const asked = o.ids ? [...new Set(o.ids)].filter((id) => parts.all.has(id)) : [...parts.all.keys()];
  const slices = new Slices(o.signal);
  let problem = shelf.problem;
  const standings = new Map<string, Standing>();
  let map: DigestMapState = { state: "not-checked", why: "" };
  let gone: GoneDigest[] = [];
  let rows: DigestRow[] = [];
  const rowAt = (id: string): DigestRow => rowOf(shelf, parts.all.get(id)!, standings.get(id) ?? { state: "not-checked", why: problem ?? words.NOT_REACHED }, o.proposals ?? true);
  try {
    if (problem === null) {
      const involved = new Set(asked.flatMap((id) => [id, ...parts.all.get(id)!.inside]));
      await shelf.ready(involved, o.signal, slices);
      if (!o.ids && shelf.dir !== null) gone = (await leftovers(shelf.dir, parts, slices)).map(goneOf);
      const look = shelf.source.hasRoot ? await lookAtCode(shelf, involved, o.ids ? involved : null, slices) : null;
      if (o.listing && !o.ids && look && !("problem" in look)) o.listing.listed = look.listed;
      problem = !look ? words.NO_CODE_HERE : "problem" in look ? look.problem : null;
      const files = look && !("problem" in look) ? look : null;
      const now = new RowsNow(shelf, o.budgetMs === undefined ? LOOK_BUDGET_MS : o.budgetMs, slices);
      for (const id of involved) standings.set(id, await standingOf(shelf, parts.all.get(id)!, files, problem ?? "", now));
      for (const id of asked) {
        const part = parts.all.get(id)!;
        if (part.inside.length) standings.set(id, together(shelf, part, standings));
      }
      if (!o.ids) map = mapState(shelf, files, [...standings.values()]);
      // Each row reads the text of its digest.
      const made: DigestRow[] = [];
      for (const id of asked) {
        made.push(rowAt(id));
        await slices.breathe();
      }
      rows = made;
    }
  } catch (e) {
    // A look has no answer to give when nobody waits, and one sentence when something on the disk is not as it should be.
    problem = e instanceof ModelError ? e.message : words.cannotRead(codeOf(e));
    if (!(e instanceof ModelError)) logError("dp could not look at the digests", e);
  }
  if (rows.length < asked.length) rows = asked.map(rowAt);
  return {
    rows,
    map: map.why || map.state !== "not-checked" ? map : { ...map, why: problem ?? words.MAP_NOT_ASKED },
    gone,
    noCode: parts.noCode,
    changed: rows.filter((r) => r.state === "changed").length,
    notChecked: rows.filter((r) => r.state === "not-checked").length,
    ...(problem === null ? {} : { problem }),
  };
}

/** What is left of parts that are gone. */
async function leftovers(dir: string, parts: Parts, slices: Slices): Promise<Leftover[]> {
  const out: Leftover[] = [];
  let bytes = 0;
  for (const [stem, endings] of strayNames(dir, parts.all.keys())) {
    if (bytes > LEFTOVERS_MAX_BYTES) break;
    const got = leftoverOf(dir, stem, endings);
    bytes += got.bytes;
    if (got.left) out.push(got.left);
    await slices.breathe();
  }
  return out;
}

const goneOf = (l: Leftover): GoneDigest => ({ id: l.id, files: [...l.own, ...l.kept].sort(cmp), summary: l.summary });

function rowOf(shelf: DigestShelf, part: Part, { state, why, also, change }: Standing, proposals: boolean): DigestRow {
  // Nothing of a closed digest is told, not even its numbers.
  const records = state === "closed" || state === "unreadable" ? [] : shelf.records(part.id);
  const { accepted, proposal, hiddenSummary }: SummariesOf = records.length ? summariesOf(shelf, part.id, proposals) : NO_SUMMARIES;
  const summary = proposal ?? accepted;
  const unknown = unknownIn(records);
  const place = records.length && shelf.dir !== null ? textInPlace(digestFile(shelf.dir, part.id, "text"), stemOf(part.id)) : "own";
  return {
    id: part.id,
    name: part.name,
    level: part.level,
    parent: part.parent,
    paths: [...part.paths],
    files: records.length ? fileCount(records) : null,
    ...(unknown ? { unknown } : {}),
    built: records.map((r) => r.built).sort(cmp)[0] ?? null,
    here: records.length > 0 && shelf.builtHere(part.id),
    state,
    why: [why, also].filter(Boolean).join(" "),
    ...(change ? { changed: change } : {}),
    ...(place === "own" ? {} : { textProblem: words.textProblem(place, path.basename(digestFile("", part.id, "text"))) }),
    summary: summary && {
      state: summary === proposal ? "proposed" : "accepted",
      ...(summary.by === null ? {} : { by: summary.by }),
      at: summary.at,
      ...(summary.outOfDate ? { outOfDate: true } : {}),
    },
    ...(hiddenSummary ? { hiddenSummary } : {}),
  };
}

type SummariesOf = Pick<DigestResponse, "accepted" | "proposal" | "hiddenSummary">;
const NO_SUMMARIES = { accepted: null, proposal: null } as const;

/**
 * The summaries of a digest that may be shown itself. Ask for its state first (`digestStates` with this shelf): that closes a digest of a file that git
 * ignores by now, and with it what was written about it. A summary that names a path of its own that is closed by now is not shown either: of an
 * accepted one, which is a file of the project, `hiddenSummary` says so.
 */
export function summariesOf(shelf: DigestShelf, id: string, proposals = true): SummariesOf {
  const { state, fingerprint } = shelf.digest(id);
  if (state !== "ready" || shelf.dir === null) return NO_SUMMARIES;
  const there = acceptedIn(shelf.dir, id);
  const had = typeof there === "string" ? null : there;
  const shown = (which: "proposed" | "accepted", s: { text: string; by: string | null; at: string; fingerprint: string }): DigestSummaryText | null =>
    shelf.namesClosed(s.text) ? null : { text: s.text, by: s.by, at: s.at, outOfDate: s.fingerprint !== fingerprint, hash: summaryHash(which, s, which === "proposed" ? had : null) };
  const kept = proposals ? readProposal(shelf.project.root, id) : null;
  // One that was accepted and could not be removed is no proposal any more.
  const proposal = kept && !(had && sameSummary(kept, had)) ? shown("proposed", kept) : null;
  const accepted = had && shown("accepted", had);
  const hidden = there !== "none" && !accepted;
  return {
    accepted,
    proposal: proposal && { ...proposal, model: kept!.model },
    ...(hidden ? { hiddenSummary: { why: words.hiddenSummaries(had !== null, [acceptedFile(id)]), ...(had ? { hash: summaryHash("accepted", had) } : {}) } } : {}),
  };
}

/** The names of the accepted summaries of these parts that are not shown (`summariesOf`): those that name a closed path, and what is not in the form that dp writes. */
async function hiddenOnes(shelf: DigestShelf, ids: Iterable<string>, slices: Slices): Promise<{ closed: string[]; notDps: string[] }> {
  const out = { closed: [] as string[], notDps: [] as string[] };
  for (const id of shelf.dir === null ? [] : ids) {
    const there = acceptedIn(shelf.dir!, id);
    if (there === "not dp's") out.notDps.push(acceptedFile(id));
    else if (there !== "none" && shelf.namesClosed(there.text)) out.closed.push(acceptedFile(id));
    await slices.breathe();
  }
  return out;
}

interface Look {
  listed: Listed;
  facts: ReadonlyMap<string, DigestFact[]> | null;
  /** What the digests name, is still on the disk, and is not among the files listed. */
  there: ReadonlySet<string>;
  /** Of these, what git ignores by now. */
  ignored: ReadonlySet<string>;
}

/** Paths a record names that git may ignore by now. */
const pathsNamed = (r: DigestRecord): Set<string> => {
  const out = filesNamed(r);
  for (const f of r.facts) if (f.path !== TOP) out.add(f.path);
  return out;
};

/** `involved`: the parts that are looked at. */
async function lookAtCode(shelf: DigestShelf, involved: ReadonlySet<string>, only: ReadonlySet<string> | null, slices: Slices): Promise<Look | { problem: string }> {
  const { project, source, parts } = shelf;
  const rules = shelf.rules!;
  try {
    const listed = await listCode(project, source, rules, parts, only, slices);
    const facts = await factsByPart({ project, parts, rules, source }, listed, only, slices);
    // The files listed are none of them. Asked once for all digests: each time git goes through its whole index.
    const known = new Set(listed.files);
    const ask = new Set<string>();
    for (const id of involved) {
      const record = shelf.record(id);
      if (record) for (const p of pathsNamed(record)) if (!known.has(p)) ask.add(p);
    }
    const there: string[] = [];
    const all = [...ask];
    for (let at = 0; at < all.length; at += PATHS_AT_ONCE) {
      there.push(...withRealpathMemo(() => all.slice(at, at + PATHS_AT_ONCE).filter((p) => source.kind(p) !== null)));
      await slices.breathe();
    }
    return { listed, facts, there: new Set(there), ignored: await ignoredOf(project, there, slices) };
  } catch (e) {
    if (e instanceof DigestsRefused && e.message !== words.NOBODY_WAITS) return { problem: e.message };
    throw e;
  }
}

/** The rows of files as they are now, within the time a look has. */
class RowsNow {
  readonly #known: ReturnType<typeof rowsKnown>;
  readonly #seen = new Map<string, FileRow | null | undefined>();
  #left: number;
  constructor(
    private readonly shelf: DigestShelf,
    budgetMs: number | null,
    private readonly slices: Slices,
  ) {
    this.#known = rowsKnown(shelf.project);
    this.#left = budgetMs ?? Infinity;
  }

  /** The rows of files that are there, in the same order; null for one that dp did not get to. */
  async of(files: readonly string[], stamps: Listed["stamps"]): Promise<[string, FileRow | null][]> {
    const out: [string, FileRow | null][] = [];
    for (const file of files) {
      const row = this.#seen.has(file) ? this.#seen.get(file) : this.#row(file, stamps.get(file) ?? null);
      this.#seen.set(file, row);
      if (row !== undefined) out.push([file, row]);
      await this.slices.breathe();
    }
    return out;
  }

  /** Undefined: the file is gone meanwhile. */
  #row(file: string, stamp: string | null): FileRow | null | undefined {
    const known = this.#known.get(file);
    if (known && known.stamp === stamp) return known.row;
    if (this.#left <= 0) return null;
    const start = performance.now();
    const read = readFile(this.shelf.source, this.shelf.rules!.gate, file);
    this.#left -= performance.now() - start;
    if (read && stamp !== null) this.#known.set(file, { stamp, row: read.row });
    return read?.row;
  }
}

/**
 * Whether the code that a record is about is not on this computer: a checkout without the code, a repository beside this one. Then nobody can say here
 * whether it is up to date, and a build would only write an empty digest over what the others have. As long as some file lies below one of its code
 * paths, the code is here, and files that are not there any more are gone. An empty folder says nothing: git leaves one where a submodule belongs.
 */
function codeIsElsewhere(shelf: DigestShelf, part: Part, record: DigestRecord, listed: Listed): boolean {
  if (!record.files.length || listed.owned.get(part.id)?.code.length || !deepEqual(record.paths, openPathsOf(part, shelf.rules!, shelf.source))) return false;
  return record.paths.every((p) => (p === TOP ? !listed.hasCode : !hasBelow(listed.names, p)));
}

/** Where the record of one part stands, and which of its code paths lead to nothing: its digest is up to date then, and says nothing of them. */
async function standingOf(shelf: DigestShelf, part: Part, look: Look | null, noLook: string, rows: RowsNow): Promise<Standing> {
  const at = await recordStands(shelf, part, look, noLook, rows);
  if (!look || at.state === "closed" || at.why === words.NOT_HERE) return at;
  const empty = part.paths.filter((p) => p !== TOP && !hasBelow(look.listed.names, p));
  return empty.length ? { ...at, also: words.noFileAt(empty) } : at;
}

/** A container that is told by the parts inside alone, and has no record, is `current` here. */
async function recordStands(shelf: DigestShelf, part: Part, look: Look | null, noLook: string, rows: RowsNow): Promise<Standing> {
  const own = shelf.own(part.id);
  if (own !== "none" && "problem" in own) return { state: "unreadable", why: words.problemText(own.problem) };
  if (own === "none") {
    // Without a look at the code nobody can say whether a container has files of its own, which would be missing.
    if (!look && part.inside.length) return { state: "not-checked", why: noLook };
    return look && !ownRecordDue(part, look.listed) ? { state: "current", why: "" } : { state: "none", why: words.NOT_BUILT };
  }
  const { record } = own;
  if (shelf.isClosed(record)) return { state: "closed", why: words.NAMES_CLOSED };
  if (!look) return { state: "not-checked", why: noLook };
  if (look.ignored.size && [...pathsNamed(record)].some((p) => look.ignored.has(p))) {
    shelf.close(record);
    return { state: "closed", why: words.NAMES_IGNORED };
  }
  if (codeIsElsewhere(shelf, part, record, look.listed)) return { state: "not-checked", why: words.NOT_HERE };
  const { code, others } = look.listed.owned.get(part.id) ?? NOTHING;
  const files = compareFiles(record, await rows.of(code, look.listed.stamps));
  // A disk that ignores letter case still finds a file under its old name after a renaming in case only: the old name is gone all the same.
  const renamed = new Set(files.added.map((f) => f.toLowerCase()));
  const there = files.gone.filter((f) => hasBelow(look.listed.names, f) || (look.there.has(f) && !renamed.has(f.toLowerCase())));
  const moved = there.filter((f) => shelf.ownersOf(f).length && !shelf.ownersOf(f).some((o) => o.id === part.id)).length;
  const change: DigestChange = {
    ...SAME,
    changed: files.changed.length,
    added: files.added.length,
    gone: files.gone.length - there.length,
    moved,
    left: there.length - moved,
    paths: [...files.changed, ...files.added, ...files.gone].sort(cmp).slice(0, PATHS_SHOWN),
    counted: files.counted,
    unnamed: files.unnamed,
    others: !deepEqual(record.others, others),
    codePaths: !deepEqual(record.paths, openPathsOf(part, shelf.rules!, shelf.source)),
    // Without a scan here nobody can say that its facts are others now.
    facts: look.facts !== null && factsHash(look.facts.get(part.id) ?? []) !== record.factsHash,
    reader: record.reader !== READER_VERSION,
  };
  if (!isSame(change)) return { state: "changed", why: words.changedText(change), change };
  return files.counted ? { state: "current", why: "" } : { state: "not-checked", why: words.NOT_REACHED };
}

const isSame = (c: DigestChange): boolean => !(c.changed || c.added || c.gone || c.moved || c.left || c.unnamed || c.others || c.codePaths || c.facts || c.reader || c.inside || c.missing);

/** A container: where its own record and those of the parts inside stand, together. */
function together(shelf: DigestShelf, part: Part, standings: ReadonlyMap<string, Standing>): Standing {
  const own = standings.get(part.id)!;
  const at = allStand(shelf, part, own, standings);
  return own.also === undefined || at.state === "closed" ? at : { ...at, also: own.also };
}

function allStand(shelf: DigestShelf, part: Part, own: Standing, standings: ReadonlyMap<string, Standing>): Standing {
  const inside = part.inside.map((id) => standings.get(id)!);
  const all = [own, ...inside];
  const closed = all.find((s) => s.state === "closed");
  if (closed) return closed;
  if (own.state === "unreadable") return own;
  if (!shelf.records(part.id).length) return { state: "none", why: words.NOT_BUILT };
  const change: DigestChange = {
    ...(own.change ?? SAME),
    inside: inside.filter((s) => s.state === "changed").length,
    missing: inside.filter((s) => s.state === "none" || s.state === "unreadable").length + Number(own.state === "none"),
  };
  if (!isSame(change)) return { state: "changed", why: words.changedText(change), change };
  if (own.state === "not-checked") return own;
  const unknown = inside.filter((s) => s.state === "not-checked");
  if (!unknown.length) return { state: "current", why: "" };
  return { state: "not-checked", why: unknown.every((s) => s.why === unknown[0]!.why) ? unknown[0]!.why : words.INSIDE_NOT_CHECKED };
}

function mapState(shelf: DigestShelf, look: Look | null, standings: readonly Standing[]): DigestMapState {
  const file = shelf.dir === null ? null : mapFile(shelf.dir);
  const text = file && readText(file);
  if (!file || !text) return { state: "none", why: words.MAP_NOT_BUILT };
  if (textInPlace(file, MAP_STEM) === "other") return { state: "changed", why: words.textProblem("other", path.basename(file)) };
  if (standings.some((s) => s.state === "changed")) return { state: "changed", why: words.MAP_OLD_DIGESTS };
  if (!look) return { state: "not-checked", why: "" }; // the answer says why
  if (standings.some((s) => s.why === words.NOT_HERE)) return { state: "not-checked", why: words.MAP_NOT_HERE };
  const mark = markOf(text);
  if (mark?.what !== MAP_STEM || mark.hash !== mapMark(mapInput(shelf, look.listed, (id) => shelf.record(id)))) return { state: "changed", why: words.MAP_CHANGED };
  return standings.some((s) => s.state === "not-checked") ? { state: "not-checked", why: words.MAP_NOT_CHECKED } : { state: "current", why: "" };
}

// ------------------------------------------------------------------ building

export interface BuildOptions {
  /** Which parts: these (a container with what is inside), or those of a level; default: all. Only a build of all removes the files of parts that are gone. */
  ids?: readonly string[];
  level?: DigestLevel;
  /** YYYY-MM-DD, written into a digest that is new or says something else. */
  today: string;
  /** Throws when the one who asked may not build any more: asked right before anything is written. */
  again?: () => void;
  /** The one who asked is gone. */
  signal?: AbortSignal | undefined;
}

/** The projects that are being built. */
const running = new Set<string>();

/**
 * Builds digests and writes them. `DigestsBusy` while another build of the project runs, `DigestsRefused` when nothing can be built; then nothing is written. A part whose
 * file dp may not write over is refused alone. Building again with nothing changed changes no byte.
 */
export async function buildDigests(project: Project, o: BuildOptions): Promise<DigestBuildResult> {
  const root = realLoose(project.root);
  if (running.has(root)) throw new DigestsBusy();
  running.add(root);
  try {
    return await build(project, o);
  } finally {
    running.delete(root);
  }
}

async function build(project: Project, o: BuildOptions): Promise<DigestBuildResult> {
  const slices = new Slices(o.signal);
  const whole = !o.ids && !o.level;
  const before = new DigestShelf(project);
  if (before.problem !== null || !before.rules) throw new DigestsRefused(before.problem ?? NO_CODE_FOLDER);
  const { parts, source, rules } = before;
  const result: DigestBuildResult = { built: [], unchanged: [], removed: [], refused: [], gone: [], notRead: 0, notes: [] };
  // With no part left, what is there of parts that are gone still has to go.
  if (!parts.all.size && (!whole || before.dir === null)) throw new DigestsRefused(words.NO_PARTS);
  if (!source.hasRoot) throw new DigestsRefused(codeFolderNow(project) ?? source.off ?? NO_CODE_FOLDER);

  const chosen = new Set<string>();
  const index = buildIndex(project.workspace);
  for (const id of o.ids ?? []) {
    const part = parts.all.get(id);
    if (part) for (const x of [id, ...part.inside]) chosen.add(x);
    else result.refused.push({ id, why: noPart(index, id) });
  }
  if (!o.ids) for (const p of parts.all.values()) if (!o.level || p.level === o.level) chosen.add(p.id);
  if (!chosen.size && !whole) return result;

  const listed = await listCode(project, source, rules, parts, null, slices);
  // A container all of whose code belongs to the parts inside has a digest only through theirs: a build of containers builds those too.
  for (const id of [...chosen]) {
    const part = parts.all.get(id)!;
    if (!ownRecordDue(part, listed)) for (const x of part.inside) chosen.add(x);
  }
  const away: string[] = [];
  for (const [id, part] of parts.all) {
    const record = before.record(id);
    if (record && codeIsElsewhere(before, part, record, listed)) away.push(id);
    await slices.breathe();
  }
  const elsewhere = away.filter((id) => chosen.has(id));
  for (const id of elsewhere) {
    chosen.delete(id);
    result.refused.push({ id, why: words.NOT_HERE_KEPT });
  }
  // Not one part has its code here: then the map would only lose what it says.
  if (elsewhere.length && ![...listed.owned.values()].some((o) => o.code.length)) throw new DigestsRefused(words.NO_CODE_OF_PARTS);
  const made = await makeRecords(project, before, listed, chosen, o.today, slices);
  result.notRead = made.notRead;

  // The model and the stored digests as they are now: reading the code took a while.
  if (!fs.existsSync(project.wsPath)) throw new DigestsRefused(words.MODEL_GONE);
  project.reloadIfChanged();
  const shelf = new DigestShelf(project);
  if (shelf.problem !== null || !shelf.rules) throw new DigestsRefused(shelf.problem ?? NO_CODE_FOLDER);
  shelf.knowOpen(listed.files);
  const records = new Map<string, { record: DigestRecord; text: string }>();
  for (const [id, record] of made.records) {
    if (!shelf.parts.all.has(id)) {
      result.refused.push({ id, why: noPart(buildIndex(project.workspace), id) });
      continue;
    }
    const had = shelf.own(id);
    const not = cannotReplace(had);
    if (not !== null) {
      result.refused.push({ id, why: not });
      continue;
    }
    // The day of the build that made it say what it says.
    const asBefore = had !== "none" && "record" in had && { ...record, built: had.record.built };
    const next = asBefore && recordHash(recordText(asBefore)) === had.hash ? asBefore : record;
    const text = recordText(next);
    // What dp could not read back is not written: more code paths than a record holds, an ID of thousands of characters.
    if (Buffer.byteLength(text, "utf-8") > RECORD_MAX_BYTES || "problem" in parseRecord(text)) result.refused.push({ id, why: words.TOO_LARGE });
    else records.set(id, { record: next, text });
    await slices.breathe();
  }
  /** Containers that have a record of an earlier build, also one that dp cannot read, and no file of their own any more. */
  const over = new Set(
    [...chosen].filter((id) => {
      const had = shelf.own(id);
      return !made.records.has(id) && had !== "none" && !cannotReplace(had);
    }),
  );
  const recordOf = (id: string): DigestRecord | null => {
    if (over.has(id)) return null;
    const record = records.get(id)?.record ?? shelf.record(id);
    return record && !shelf.isClosed(record) ? record : null;
  };
  const texts = new Map<string, string>();
  const around = new Set([...chosen].flatMap((id) => [id, ...(parts.all.get(id)!.level === "c3" ? [parts.all.get(id)!.parent] : [])]));
  for (const id of around) {
    const part = shelf.parts.all.get(id);
    const view = part && shelf.view(part, recordOf);
    const own = shelf.own(id);
    // With a record that dp may not write over, its text stays too: dp does not know what it has to say.
    if (!view || !(view.record || view.inside.length) || (!records.has(id) && !over.has(id) && own !== "none" && "problem" in own)) continue;
    const text = withMark(stemOf(id), toFile(digestMarkdown(view)));
    if (text !== null) texts.set(id, text);
    await slices.breathe();
  }
  const input = mapInput(shelf, listed, recordOf);
  // Also when only a part that was not asked for has its code elsewhere: the map is of all of them.
  const map = away.length && readText(mapFile(shelf.dir!)) !== null ? null : withMark(MAP_STEM, toFile(mapMarkdown(input)), mapMark(input));
  const left = whole && shelf.dir !== null ? await leftovers(shelf.dir, shelf.parts, slices) : [];
  const hidden = await hiddenOnes(shelf, chosen, slices);
  await slices.breathe();

  // From here on nothing waits: what is asked holds for all that is written.
  o.again?.();
  const off = codeFolderNow(project);
  if (off !== null) throw new DigestsRefused(off);
  if (!fs.existsSync(project.wsPath)) throw new DigestsRefused(words.MODEL_GONE);
  const now = rulesOf(project, source);
  if ("problem" in now || now.closes !== rules.closes) throw new DigestsRefused(words.CLOSED_MEANWHILE);
  const dir = folderToWrite(project);
  const built = new Map([...readBuilt(project.root)].filter(([id]) => !whole || shelf.parts.all.has(id)));
  const wrote = new Set<string>();
  for (const [id, { text }] of records) {
    // Asked again: a newer digest, or a link, can have come with a pull meanwhile.
    const why = cannotReplace(readRecord(dir, id)) ?? tried(() => writeIfNew(digestFile(dir, id, "record"), text) && wrote.add(id));
    if (why !== null) {
      result.refused.push({ id, why });
      texts.delete(id);
    } else built.set(id, recordHash(text));
  }
  for (const id of over) {
    const why = cannotReplace(readRecord(dir, id)) ?? tried(() => fs.rmSync(digestFile(dir, id, "record"), { force: true }));
    if (why !== null) {
      result.refused.push({ id, why });
      texts.delete(id);
      continue;
    }
    built.delete(id);
    wrote.add(id);
  }
  const anew: string[] = [];
  /** Null, or why not. A file that dp did not write is somebody's: it stays. */
  const put = (file: string, what: string, text: string): { why: string | null; wrote: boolean } => {
    const there = textInPlace(file, what);
    if (there === "other") return { why: words.NOT_DPS, wrote: false };
    let wrote = false;
    const why = tried(() => (wrote = writeIfNew(file, text)));
    if (wrote && there === "changed") anew.push(path.basename(file));
    return { why, wrote };
  };
  for (const [id, text] of texts) {
    const file = digestFile(dir, id, "text");
    const { why, wrote: now } = put(file, stemOf(id), text);
    if (now) wrote.add(id);
    if (why !== null && chosen.has(id)) result.refused.push({ id, why });
    else if (why !== null) result.notes.push(`${path.basename(file)}: ${why}`);
  }
  const mapWhy = map === null ? null : put(mapFile(dir), MAP_STEM, map).why;
  if (map === null) result.notes.push(away.length ? words.MAP_KEPT : words.MAP_NOT_MADE);
  if (mapWhy !== null) result.notes.push(`${path.basename(mapFile(dir))}: ${mapWhy}`);
  if (anew.length) result.notes.push(words.writtenAnew(anew));
  if (hidden.closed.length) result.notes.push(words.hiddenSummaries(true, hidden.closed));
  if (hidden.notDps.length) result.notes.push(words.hiddenSummaries(false, hidden.notDps));
  for (const was of left) {
    const l = was.own.length ? leftoverOf(dir, was.stem, was.endings).left : was; // what can go, as it is now
    const why = l && tried(() => removeFiles(dir, l.own));
    if (l && why !== null) result.notes.push(words.notRemoved(l.id, why));
    else if (l?.own.length) result.removed.push(l.id);
    if (l?.kept.length) result.gone.push({ id: l.id, files: l.kept, summary: l.summary });
  }
  const notCounted = writeBuilt(project.root, built);
  if (notCounted !== null) result.notes.push(words.notCounted(notCounted));
  const refused = new Set(result.refused.map((r) => r.id));
  for (const id of chosen) if (!refused.has(id)) (wrote.has(id) ? result.built : result.unchanged).push(id);
  return result;
}

/** What a build may write over: a plain file that is no digest dp can read, since digests can always be made again. Not a newer one, and nothing that is no plain file. */
const MAY_REPLACE: ReadonlySet<words.RecordProblem> = new Set(["broken", "other", "large"]);
/** Null, or why a build may not write over this record or remove it. */
const cannotReplace = (had: Own): string | null => (had !== "none" && "problem" in had && !MAY_REPLACE.has(had.problem) ? words.problemText(had.problem) : null);

/** A text as it is written into its file. */
const toFile = (text: string): string => `${text}\n${words.DO_NOT_CHANGE}\n`;

function folderToWrite(project: Project): string {
  try {
    return openDigestFolder(project.root, true)!;
  } catch (e) {
    throw e instanceof ModelError ? e : new DigestsRefused(words.cannotMake(codeOf(e)));
  }
}

/** Null, or why it could not be done. */
function tried(what: () => unknown): string | null {
  try {
    what();
    return null;
  } catch (e) {
    return e instanceof ModelError ? e.message : words.cannotWrite(codeOf(e));
  }
}

/** Why there is no digest of `id`. */
const noPart = (idx: ReturnType<typeof buildIndex>, id: string): string => {
  return idx.elements.has(id) && ["container", "component"].includes(idx.kindOf(id)) ? words.NO_CODE_PATHS : words.noSuchPart(id);
};
export const whyNoDigest = (project: Project, id: string): string => noPart(buildIndex(project.workspace), id);

/** The records of the parts in `chosen` that have one, from their files. */
async function makeRecords(
  project: Project,
  shelf: DigestShelf,
  listed: Listed,
  chosen: ReadonlySet<string>,
  today: string,
  slices: Slices,
): Promise<{ records: Map<string, DigestRecord>; notRead: number }> {
  const { parts, source } = shelf;
  const rules = shelf.rules!;
  const due = [...chosen].map((id) => parts.all.get(id)!).filter((p) => ownRecordDue(p, listed));
  const files = [...new Set(due.flatMap((p) => listed.owned.get(p.id)?.code ?? []))].sort(cmp);

  const rows = new Map<string, FileRow>();
  const finds = new Map<string, FileFinds>();
  const lengths = new Map<string, number>();
  const known = rowsKnown(project);
  for (const file of files) {
    const read = readFile(source, rules.gate, file);
    if (read) {
      rows.set(file, read.row);
      const stamp = listed.stamps.get(file);
      if (stamp) known.set(file, { stamp, row: read.row });
      const text = read.masked ?? "";
      lengths.set(file, text.length);
      finds.set(file, { language: languageOf(file), entry: entryPointIn(file, text), ...namesOf(definitionsIn(file, text)) });
    }
    await slices.breathe();
  }

  /** By part: the imports that lead out of it, how many of its files import each of its own, and the files that may import more. */
  const outside = new Map<string, PartImport[]>();
  const within = new Map<string, Map<string, number>>();
  const partly = new Set<string>();
  const open = new Set(listed.files);
  // The gate is asked again with each read, as for the rows above.
  const reader = new ImportReader(
    hideFolders(source, (rel) => !rules.gate.allows(rel)),
    { files: listed.files, allows: (f) => open.has(f) },
  );
  const importers = files.filter((f) => rows.get(f)?.[1] && readsImports(f));
  reader.scan([]); // reads nothing: it makes the index of all names
  await slices.breathe();
  for (let at = 0; at < importers.length;) {
    const batch: string[] = [];
    for (let chars = 0; at < importers.length && batch.length < IMPORTERS_AT_ONCE && chars < IMPORTERS_AT_ONCE_CHARS; at++) {
      batch.push(importers[at]!);
      chars += lengths.get(importers[at]!) ?? 0;
    }
    const scan = reader.scan(batch);
    for (const x of [...scan.partly, ...scan.ambiguous, ...scan.notRead]) partly.add(x.file);
    /** An import of a folder leads to each of its files, and is one import. */
    const targets = new Map<string, { from: string; line: number; folder: boolean; to: string[] }>();
    for (const e of scan.edges) {
      const key = JSON.stringify([e.from, e.folder === undefined ? e.to : null, e.folder ?? null]);
      const had = targets.get(key);
      if (had) had.to.push(e.to);
      else targets.set(key, { from: e.from, line: e.line, folder: e.folder !== undefined, to: [e.to] });
    }
    for (const { from, line, folder, to } of targets.values())
      for (const { part } of parts.ownersOf(from)) {
        if (!chosen.has(part.id)) continue;
        const own = to.filter((t) => parts.ownersOf(t).some((x) => x.part.id === part.id));
        if (!own.length) push(outside, part.id, { from, to: to[0]!, line, ...(folder ? { folder: true as const } : {}) });
        const counts = within.get(part.id) ?? new Map<string, number>();
        within.set(part.id, counts);
        for (const t of own) if (t !== from) counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    await slices.breathe();
  }

  const facts = await factsByPart({ project, parts, rules, source }, listed, null, slices);
  const records = new Map<string, DigestRecord>();
  for (const part of due) {
    const { code, others } = listed.owned.get(part.id) ?? NOTHING;
    const mine = code.filter((f) => rows.has(f));
    const record = makeRecord({
      id: part.id,
      level: part.level,
      built: today,
      paths: openPathsOf(part, rules, source),
      rows: mine.map((f) => rows.get(f)!),
      others,
      facts: facts?.get(part.id) ?? [],
      finds: new Map(mine.map((f) => [f, finds.get(f)!])),
      outside: outside.get(part.id) ?? [],
      within: within.get(part.id) ?? new Map(),
      partly: mine.filter((f) => partly.has(f)),
    });
    records.set(part.id, record);
    await slices.breathe();
  }
  return { records, notRead: [...rows.values()].filter((r) => r[1] === null).length };
}
