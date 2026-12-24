/**
 * The figures of the Metrics page that come from the code scan (COD-12, Wave 7): the source files, their sizes and languages per
 * container root and component folder, and who imports whom between them. Pure: no disk. The evidence given is the one of
 * `openOnly`, so a path the intake closes now never shows. So the files and sizes are counted from the open `source-file` facts,
 * never from `files.total`, `files.byLanguage` or `files.notAnalysable`, which stay as scanned.
 *
 * The evidence can come from a cloned repository, so nothing here trusts it: a path may be absolute, very deep or very long. The
 * work is n log n in the facts and import lines, but for the walks up the folders of a path, which have a limit in all (`WALK_MAX`).
 */

import path from "node:path";
import { coupling, instabilityOf, type CouplingGraph } from "../core/metrics.js";
import { languageName } from "../core/fileTypes.js";
import { readsImports } from "../core/importReader.js";
import { SCAN_CYCLE_MAX, type LanguageCount, type ScanContainerMetrics, type ScanCoupling, type ScanFolderMetrics, type ScanMetricsResponse } from "../shared/types.js";
import { c2Groups } from "./analysis.js";
import { additionsOf, IMPORTS_NOT_READ, skippedName, sourceDetail, type Evidence, type Fact } from "./scan.js";

export type ScanFigures = Pick<ScanMetricsResponse, "containers" | "outside" | "withoutCode" | "ambiguousImports" | "importsNotRead">;

/** The facts of the container candidates that a compose file gives: they are at a root only when the service is built from it. */
const COMPOSE_KINDS: ReadonlySet<string> = new Set(["compose-service", "datastore", "queue"]);
/** The facts that say nothing about where the code is: a workload's file names an image. */
const CODE_ANYWHERE: ReadonlySet<string> = new Set(["k8s-workload"]);

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** As the scan has folders: "" is the code folder. */
const folderOf = (listed: string): string => (listed === "." ? "" : listed);
const listedAs = (folder: string): string => folder || ".";
/** The folder of a path, "" at the top. "/" is the top too: a walk up has to end. */
const dirOf = (rel: string): string => {
  const d = path.posix.dirname(rel);
  return /^\/+$/.test(d) ? "" : folderOf(d);
};
/** No folder of a scan is called this. */
const NO_FOLDER = "\u0000";
/** No path of a scan is longer. */
const PATH_MAX = 4_096;

/**
 * What the walks up may cost in all: each folder's characters, and `FOLDER_COST` for keeping it. 200,000 folders with paths of 60
 * characters cost less than half of it. A file made to stall dp, with thousands of paths that are thousands of folders deep, is
 * given up after about a second instead of minutes.
 */
const WALK_MAX = 500_000_000;
const FOLDER_COST = 200;

/** The evidence holds more folders than dp walks. */
export class TooManyFolders extends Error {}

/** What the nearest folder that has an answer says, walking up from a folder (itself first); `top` when none has one. Each folder is walked once, and `spend` is told of it. */
function nearest<T>(answer: (folder: string) => T | undefined, top: T, spend: (folder: string) => void): (folder: string) => T {
  const known = new Map<string, { is: T }>();
  return (folder) => {
    const passed: string[] = [];
    let found: { is: T } | undefined;
    for (let at = folder; !found; at = dirOf(at)) {
      found = known.get(at);
      if (found) break;
      spend(at);
      passed.push(at);
      const own = answer(at);
      if (own !== undefined) found = { is: own };
      else if (at === "") found = { is: top };
    }
    for (const p of passed) known.set(p, found);
    return found.is;
  };
}

/** The files counted in one root or folder. */
interface Tally {
  files: number;
  bytes: number;
  languages: Map<string, number>;
  /** Whether dp read the imports of one of its files at least, and recorded them: only those of a file in a listed folder are. */
  read: boolean;
}

const tally = (): Tally => ({ files: 0, bytes: 0, languages: new Map(), read: false });

function count(t: Tally, bytes: number, language: string, read: boolean): void {
  t.files++;
  t.bytes += bytes;
  if (language) t.languages.set(language, (t.languages.get(language) ?? 0) + 1);
  t.read ||= read;
}

const languagesOf = (t: Tally): LanguageCount[] => [...t.languages].map(([language, files]) => ({ language, files })).sort((a, b) => b.files - a.files || cmp(a.language, b.language));

/** The coupling of one node; every number null when dp reads the imports of none of its files. */
function couplingOf(graph: CouplingGraph, cycles: ReadonlyMap<string, string[]>, node: string, read: boolean, shown: (node: string) => string): ScanCoupling {
  const ca = read ? (graph.into.get(node)?.size ?? 0) : null;
  const ce = read ? (graph.outOf.get(node)?.size ?? 0) : null;
  return {
    ca,
    ce,
    instability: ca === null || ce === null ? null : instabilityOf(ca, ce),
    cycle: (cycles.get(node) ?? []).slice(0, SCAN_CYCLE_MAX).map(shown),
    cycleSize: cycles.get(node)?.length ?? 0,
  };
}

/** Node → the members of the cycle it is in, sorted: one list for all of them. */
const cyclesBy = (graph: CouplingGraph): Map<string, string[]> =>
  new Map(
    graph.cycles.flatMap((c) => {
      const members = [...c].sort(cmp);
      return members.map((node): [string, string[]] => [node, members]);
    }),
  );

/** `maxFileBytes`: the intake's limit for a file, over which the scan did not read it. Throws `TooManyFolders`. */
export function scanMetrics(open: Evidence, maxFileBytes = Infinity): ScanFigures {
  const additions = additionsOf(open);
  const roots = new Set(additions.inputs.roots.map(folderOf));
  const addBack = new Set(additions.inputs.addBack.map(folderOf));
  const facts = open.facts.filter((f) => f.path.length <= PATH_MAX);
  const folders = new Set(facts.filter((f) => f.kind === "component-dir").map((f) => f.path));

  let left = WALK_MAX;
  const spend = (folder: string): void => {
    left -= folder.length + FOLDER_COST;
    if (left < 0) throw new TooManyFolders();
  };
  /** The nearest root at or above a folder. */
  const rootOf = nearest<string | null>((d) => (roots.has(d) ? d : undefined), null, spend);
  const addedBack = nearest<boolean>((d) => (addBack.has(d) ? true : undefined), false, spend);
  /** The listed folder that holds the files of a folder, by the rule of the scan: none past a root, or past a name the scan leaves out. */
  const ownerOf = nearest<string | null>((d) => (folders.has(d) ? d : roots.has(d) || (skippedName(d) !== null && !addedBack(d)) ? null : undefined), null, spend);

  // ---- the container candidates: the folder of each one's code, where it is known
  const c2 = facts.filter((f) => f.level === "c2");
  const builtFrom = new Map(additions.composeParts.flatMap((p) => (p.folder === undefined ? [] : [[`${p.path}\u0000${p.name}`, folderOf(p.folder)] as const])));
  const homeOf = (f: Fact): string | undefined => (COMPOSE_KINDS.has(f.kind) ? builtFrom.get(`${f.path}\u0000${f.name}`) : CODE_ANYWHERE.has(f.kind) ? undefined : dirOf(f.path));
  const homes = new Set(c2.flatMap((f) => homeOf(f) ?? []));
  const homeAt = nearest<string | null>((d) => (homes.has(d) ? d : undefined), null, spend);
  /** Those with a source file somewhere in them. */
  const homesWithCode = new Set<string>();
  const seeCode = (dir: string): void => {
    for (let h = homeAt(dir); h !== null && !homesWithCode.has(h); h = h === "" ? null : homeAt(dirOf(h))) homesWithCode.add(h);
  };

  const ofRoot = new Map<string, { all: Tally; elsewhere: Tally }>();
  const ofFolder = new Map<string, Tally>();
  const outside = tally();
  /** Files whose imports are not read, by language: dp reads none of that language, or could not read this one's. */
  const importsNotRead = new Map<string, number>();
  const unread = new Set([
    ...open.notParsed.filter((n) => n.reason.startsWith(IMPORTS_NOT_READ)).map((n) => n.path),
    ...open.limits.filter((l) => l.kind === "file-too-large").map((l) => l.path), // the first 100; the size says the rest
  ]);
  for (const f of facts) {
    if (f.kind !== "source-file") continue;
    const dir = dirOf(f.path);
    seeCode(dir);
    const { bytes, language } = sourceDetail(f.detail);
    const size = bytes ?? 0;
    const name = language && languageName(language);
    const read = readsImports(f.path) && !unread.has(f.path) && size <= maxFileBytes;
    if (name && !read) importsNotRead.set(name, (importsNotRead.get(name) ?? 0) + 1);
    const root = rootOf(dir);
    if (root === null) {
      count(outside, size, name, read);
      continue;
    }
    const at = ofRoot.get(root) ?? { all: tally(), elsewhere: tally() };
    ofRoot.set(root, at);
    const folder = ownerOf(dir);
    count(at.all, size, name, read && folder !== null);
    if (folder === null) count(at.elsewhere, size, name, read);
    else {
      const t = ofFolder.get(folder) ?? tally();
      ofFolder.set(folder, t);
      count(t, size, name, read);
    }
  }

  // ---- who imports whom: [from, to] says that `from` depends on `to`
  const edges = open.imports.filter(([from, to]) => folders.has(from) && folders.has(to)).map(([from, to]): [string, string] => [from, to]);
  const rootEdges = edges.flatMap(([from, to]): [string, string][] => {
    const [a, b] = [rootOf(from), rootOf(to)];
    return a === null || b === null || a === b ? [] : [[a, b]];
  });
  const folderGraph = coupling(edges);
  const rootGraph = coupling(rootEdges);
  const folderCycles = cyclesBy(folderGraph);
  const rootCycles = cyclesBy(rootGraph);

  // ---- the names of the container candidates at each root
  const names = new Map<string, Set<string>>();
  const named = (root: string, name: string) => names.set(root, (names.get(root) ?? new Set<string>()).add(name));
  for (const f of c2) if (!COMPOSE_KINDS.has(f.kind) && roots.has(dirOf(f.path))) named(dirOf(f.path), f.name);
  for (const p of additions.composeParts) if (p.folder !== undefined && roots.has(folderOf(p.folder))) named(folderOf(p.folder), p.name);

  const foldersIn = new Map<string, ScanFolderMetrics[]>();
  for (const folder of [...folders].sort(cmp)) {
    const root = rootOf(folder);
    if (root === null) continue;
    const t = ofFolder.get(folder) ?? tally();
    const list = foldersIn.get(root) ?? [];
    foldersIn.set(root, list);
    list.push({ path: folder, files: t.files, bytes: t.bytes, languages: languagesOf(t), ...couplingOf(folderGraph, folderCycles, folder, t.read, (n) => n) });
  }

  const containers = [...ofRoot]
    .sort(([a], [b]) => cmp(listedAs(a), listedAs(b)))
    .map(([root, { all, elsewhere }]): ScanContainerMetrics => ({
      root: listedAs(root),
      // A Dockerfile is named after its folder, which `root` says already.
      names: [...(names.get(root) ?? [])].filter((name) => name !== listedAs(root)).sort(cmp),
      files: all.files,
      bytes: all.bytes,
      languages: languagesOf(all),
      ...couplingOf(rootGraph, rootCycles, root, all.read, listedAs),
      folders: foldersIn.get(root) ?? [],
      elsewhere: { files: elsewhere.files, bytes: elsewhere.bytes },
    }));

  // No source files were found for a candidate when none of the folders it is said to be in has one. Of a workload alone, dp does not know.
  const withoutCode = c2Groups(c2)
    .filter((g) => g.facts.some((f) => !CODE_ANYWHERE.has(f.kind)) && !g.facts.some((f) => homesWithCode.has(homeOf(f) ?? NO_FOLDER)))
    .map((g) => g.name);

  return {
    containers,
    outside: { files: outside.files, bytes: outside.bytes },
    withoutCode: [...new Set(withoutCode)].sort(cmp),
    ambiguousImports: open.ambiguous.count,
    importsNotRead: Object.fromEntries([...importsNotRead].sort(([a], [b]) => cmp(a, b))),
  };
}
