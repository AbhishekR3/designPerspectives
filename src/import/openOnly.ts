/**
 * The evidence without what the intake closes now (SEC-02, COD-17). A path closed after a scan is still in evidence.json, so
 * everything that shows or sends evidence (the analysis, the cards, BMO's digest) reads it through this one filter, and closing
 * a path takes effect at once, before the next scan.
 */

import path from "node:path";
import { compileGlob, globCouldMatchUnder, globMatches } from "./globs.js";
import type { Intake } from "./intake.js";
import type { Evidence, Fact } from "./scan.js";

/** No path on a disk is longer. A glob is held against every folder of a path, so a crafted one could take long: it counts as closed. */
const PATH_MAX = 4096;

/** The folder of a path, "" at the top. */
const dirOf = (rel: string): string => {
  const d = path.posix.dirname(rel);
  return d === "." || d === "/" ? "" : d;
};

/** The top of the code folder: it is never closed as a whole. */
const top = (rel: string): boolean => rel === "" || rel === ".";

/**
 * The rule of this file for one path: whether the intake leaves it open. `file` for a file; `folder` for a folder, and for a path that
 * can be either (a code path): it is entered when something below it can still be in the scope. For whatever names paths and is no
 * scan, as an answer of BMO's that was stored before a path was closed. `ignore`: the import's ignore list, which closes its paths for
 * BMO too (`fileGate`). Each path is judged once.
 */
export function openPaths(intake: Pick<Intake, "mustNotOpen" | "scope">, ignore: readonly string[] = []): { file: (rel: string) => boolean; folder: (rel: string) => boolean } {
  // An entry with a colon is the ID of a candidate ("c2:redis").
  return pathRule([...intake.mustNotOpen, ...intake.scope.exclude, ...ignore.filter((x) => !x.includes(":"))], intake.scope.include);
}

/** The same for the place of a fact of the scan: only its component folders are folders. */
export const isFactOpen = (rule: ReturnType<typeof openPaths>, f: Pick<Fact, "kind" | "path">): boolean => (f.kind === "component-dir" ? rule.folder(f.path) : rule.file(f.path));

function pathRule(closes: readonly string[], includes: readonly string[]): ReturnType<typeof openPaths> {
  const closed = closes.map((g) => compileGlob(g));
  const include = includes.map((g) => compileGlob(g));
  // Many facts name one file, so each path is judged once.
  const once = (judge: (rel: string) => boolean): ((rel: string) => boolean) => {
    const known = new Map<string, boolean>();
    return (rel) => {
      let is = known.get(rel);
      if (is === undefined) known.set(rel, (is = rel.length <= PATH_MAX && judge(rel)));
      return is;
    };
  };
  return {
    file: once((rel) => !closed.some((g) => globMatches(g, rel)) && (!include.length || include.some((g) => globMatches(g, rel)))),
    // As in the walk: a folder is entered when something below it can still be in the scope.
    folder: once((rel) => top(rel) || (!closed.some((g) => globMatches(g, rel)) && (!include.length || include.some((g) => globMatches(g, rel) || globCouldMatchUnder(g, rel))))),
  };
}

/** The last answer for each scan: one look at the page asks several times with the same globs, and a scan can have 20,000 paths. Nobody changes a scan. */
const last = new WeakMap<Evidence, { closes: string; open: Evidence }>();

/**
 * `evidence` with no fact, file, import edge, note or entry of `EvidenceAdditions` whose path `mustNotOpen` or `scope.exclude`
 * closes, or that `scope.include` leaves out (the rules of the scan's walk: a closed folder closes all below it). A component
 * folder goes too when each of its source files does. Pure; the same object when nothing is closed.
 *
 * What stays as the scan wrote it: the counts of files (they say what was scanned) and `files.skipped` (it says what was not).
 * A link is judged by its own name here: where it leads is known only to the scan and to the file gate, which both ask the disk.
 */
export function openOnly(evidence: Evidence, intake: Pick<Intake, "mustNotOpen" | "scope">): Evidence {
  const { exclude, include } = intake.scope;
  if (!intake.mustNotOpen.length && !exclude.length && !include.length) return evidence;
  const closes = JSON.stringify([intake.mustNotOpen, exclude, include]);
  const known = last.get(evidence);
  if (known?.closes === closes) return known.open;
  const open = filtered(evidence, [...intake.mustNotOpen, ...exclude], include);
  for (const e of [evidence, open]) last.set(e, { closes, open }); // what is open stays so
  return open;
}

function filtered(evidence: Evidence, closes: readonly string[], includes: readonly string[]): Evidence {
  const { file, folder } = pathRule(closes, includes);

  /** Folders with source files right in them, and those that still have one. */
  const [had, has] = [new Set<string>(), new Set<string>()];
  for (const f of evidence.facts) {
    if (f.kind !== "source-file") continue;
    had.add(dirOf(f.path));
    if (file(f.path)) has.add(dirOf(f.path));
  }
  const component = (rel: string) => folder(rel) && (!had.has(rel) || has.has(rel));

  let dropped = false;
  const keep = <T>(list: T[], open: (x: T) => boolean): T[] => {
    const out = list.filter(open);
    if (out.length === list.length) return list;
    dropped = true;
    return out;
  };
  const at = (x: { path: string }) => file(x.path);
  // A note can be about a folder ("could not be listed"), which looks like a file here: the wider rule, so none is lost.
  const note = (x: { path?: string }) => x.path === undefined || folder(x.path);
  const ambiguous = keep(evidence.ambiguous.imports, (x) => file(x.file) && x.candidates.every(file));
  const out: Evidence = {
    ...evidence,
    facts: keep(evidence.facts, (f) => (f.kind === "component-dir" ? component(f.path) : file(f.path))),
    files: { ...evidence.files, sizes: keep(evidence.files.sizes, ([p]) => file(p)) },
    imports: keep(evidence.imports, ([from, to]) => component(from) && component(to)),
    ambiguous: { count: evidence.ambiguous.count - (evidence.ambiguous.imports.length - ambiguous.length), imports: ambiguous },
    notParsed: keep(evidence.notParsed, note),
    limits: keep(evidence.limits, note),
  };
  if (Array.isArray(evidence.unknownDependencies)) out.unknownDependencies = keep(evidence.unknownDependencies, at);
  if (Array.isArray(evidence.composeParts)) out.composeParts = keep(evidence.composeParts, at);
  if (Array.isArray(evidence.composeLinks)) out.composeLinks = keep(evidence.composeLinks, at);
  if (Array.isArray(evidence.ownerRules)) out.ownerRules = keep(evidence.ownerRules, at);
  if (Array.isArray(evidence.packages)) out.packages = keep(evidence.packages, at);
  if (Array.isArray(evidence.readmes)) out.readmes = keep(evidence.readmes, at);
  if (Array.isArray(evidence.skippedComponents)) out.skippedComponents = keep(evidence.skippedComponents, (s) => component(s.path));
  if (Array.isArray(evidence.importExamples)) out.importExamples = keep(evidence.importExamples, ([from, to, rel]) => component(from) && component(to) && file(rel));
  // An end is a component folder, which has source files right in it, or a file.
  const end = (rel: string) => (had.has(rel) ? component(rel) : file(rel));
  if (Array.isArray(evidence.fileImports)) out.fileImports = keep(evidence.fileImports, ([from, to, rel]) => end(from) && end(to) && file(rel));
  if (Array.isArray(evidence.workloads)) out.workloads = keep(evidence.workloads, at);
  return dropped ? out : evidence;
}
