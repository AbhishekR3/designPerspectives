/**
 * Source files that sit under a mapped container but that no component maps (COD-02): the finding `code/unmapped`, a
 * warning of `dp check`, never an error. Read from the stored scan (`evidence.json`), so it needs no file walk, and only
 * once an import has been started (a scan exists) and only when the intake's depth reaches components (C3 or C4). Files
 * on the import ignore list do not count, and neither do files the intake closes now, before the next scan (`openOnly`).
 * Where files of a container are closed, or the scan did not get to them, dp cannot say that none is unmapped: the finding is
 * then skipped, not gone.
 */

import { buildIndex, storedCodePaths, type Index } from "../core/modelEdits.js";
import { linesOf, type FindingKey, type Found, type ProducerResult } from "../core/findings.js";
import { trimEndSlashes } from "../core/util.js";
import type { Workspace } from "../core/workspace.js";
import type { RuleId } from "../shared/rules.js";
import type { FindingEvidence, ObjectTarget } from "../shared/types.js";
import { readState } from "./analysis.js";
import { readIntake } from "./intake.js";
import { compileGlob, globMatches } from "./globs.js";
import { openOnly } from "./openOnly.js";
import { additionsOf, readEvidence, scanInputs, unscannedPlaces, type Evidence } from "./scan.js";

const RULES: readonly RuleId[] = ["code/unmapped"];

/** Files named in the text, and in the evidence (which says how many more there are). */
const NAMED = 3;
const LISTED = 20;

/** A stored code path as the scan names files, or null for one that covers nothing here ("." and an empty path). */
const cleaned = (codePath: string): string | null => {
  const c = trimEndSlashes(codePath.replace(/^\.\/+/, ""));
  return c === "" || c === "." ? null : c;
};

/** `rel` and every folder above it, the nearest first. */
function* withParents(rel: string): Generator<string> {
  for (let at = rel; ; at = at.slice(0, at.lastIndexOf("/"))) {
    yield at;
    if (!at.includes("/")) return;
  }
}

const sourceFiles = (e: Evidence): string[] => e.facts.filter((f) => f.level === "c4" && f.kind === "source-file").map((f) => f.path);

/**
 * The containers with source files that no component maps, one finding each. `idx`: the whole model of the version checked, so that a file
 * of a hidden component is mapped. `closed`: whether the reader may not see a file, which is then neither named nor counted.
 */
export function unmappedCode(projectRoot: string, idx: Index, closed?: (rel: string) => boolean): ProducerResult {
  const notRun: { rules: readonly RuleId[]; reason: string }[] = [];
  const cannot = (reason: string): void => void notRun.push({ rules: RULES, reason });
  const evidence = readEvidence(projectRoot);
  if (!evidence) {
    cannot("There is no scan of the code that dP can read, so it does not know which source files no component maps.");
    return { rules: RULES, found: [], notRun };
  }
  const { intake, errors } = readIntake(projectRoot);
  if (intake.depth !== "c3" && intake.depth !== "c4") {
    cannot("The import is set to stop above the components (its depth), so source files that no component maps are not looked for.");
    return { rules: RULES, found: [], notRun };
  }
  if (evidence.limits.some((l) => l.kind === "max-files")) cannot("The scan stopped at its limit of files, so source files after that are not known.");
  if (errors.length) cannot("The import's intake has problems, so dP cannot tell for sure which source files it closes.");
  let ignore: string[] = [];
  try {
    ignore = readState(projectRoot).ignore;
  } catch {
    // Nothing is ignored then, so files that a person said do not count are counted.
    cannot("The import's ignore list or its final levels cannot be read, so source files on the ignore list are counted as unmapped too.");
  }
  const globs = ignore.filter((g) => !/^c[1-4]:/.test(g)).map((g) => compileGlob(g));
  /** Each code path of a container, with the containers that have it; the code paths of the components; the files of a container that no component maps. */
  const containers = new Map<string, string[]>();
  const components = new Set<string>();
  const looseOf = new Map<string, string[]>();
  for (const [id, el] of idx.elements) {
    const kind = idx.kindOf(id);
    if (kind !== "container" && kind !== "component") continue;
    const paths = new Set(storedCodePaths(el).flatMap((p) => cleaned(p) ?? []));
    if (kind === "container" && paths.size) looseOf.set(id, []);
    for (const p of paths) {
      const ids = containers.get(p);
      if (kind === "component") components.add(p);
      else if (ids) ids.push(id);
      else containers.set(p, [id]);
    }
  }
  const files = sourceFiles(openOnly(evidence, intake));
  for (const f of files) {
    const ids = new Set<string>();
    let mapped = false;
    for (const at of withParents(f)) {
      if ((mapped = components.has(at))) break;
      for (const id of containers.get(at) ?? []) ids.add(id);
    }
    if (mapped || !ids.size || globs.some((g) => globMatches(g, f)) || closed?.(f)) continue;
    for (const id of ids) looseOf.get(id)!.push(f);
  }

  /** The scan ran with what the intake says now. If not, which files it left out for the intake of then is not known. */
  const sameIntake = additionsOf(evidence).inputs.base === scanInputs(intake, [], []).base;
  /** The places whose files the scan does not know, and with every folder above one. */
  const unseen = new Set(unscannedPlaces(evidence));
  const holdsUnseen = new Set([...unseen].flatMap((u) => [...withParents(u)]));
  const include = intake.scope.include.map((g) => compileGlob(g));
  const allSeen = (p: string): boolean =>
    sameIntake && !unseen.has(".") && !holdsUnseen.has(p) && ![...withParents(p)].some((at) => unseen.has(at)) && (!include.length || include.some((g) => globMatches(g, p)));
  const found: Found[] = [];
  const skipped: FindingKey[] = [];
  for (const [id, loose] of looseOf) {
    const target: ObjectTarget = { type: "element", id };
    if (!loose.length) {
      if (!storedCodePaths(idx.el(id)).every((p) => allSeen(cleaned(p) ?? "."))) skipped.push({ rule: "code/unmapped", target, facts: [] });
      continue;
    }
    const { name } = idx.el(id);
    const [n, one] = [loose.length, loose.length === 1];
    const shown = `${loose.slice(0, NAMED).join(", ")}${n > NAMED ? ", ..." : ""}`;
    const evidenceOf: FindingEvidence[] = loose.slice(0, LISTED).map((path) => ({ path }));
    if (n > LISTED) evidenceOf.push({ fact: `and ${n - LISTED} more files` });
    found.push({
      rule: "code/unmapped",
      target,
      facts: [],
      title: `${n} source ${one ? "file" : "files"} of "${name}" ${one ? "belongs" : "belong"} to no component`,
      detail: `No component in it maps ${shown}. Add ${one ? "it" : "them"} to a component's code paths, or put ${one ? "it" : "them"} on the import's ignore list.`,
      evidence: evidenceOf,
      line: `Container "${name}" has ${n} source file${one ? "" : "s"} that no component maps (unmapped code): ${shown}.`,
    });
  }
  return { rules: RULES, found, skipped, ...(notRun.length ? { notRun } : {}) };
}

/** The same as the lines of `dp check`, for the checklist's rule; none in a model where two objects share an ID (an error of its own). */
export function unmappedCodeWarnings(projectRoot: string, ws: Workspace): string[] {
  let idx: Index;
  try {
    idx = buildIndex(ws);
  } catch {
    return [];
  }
  return linesOf(unmappedCode(projectRoot, idx).found);
}
