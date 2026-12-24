/**
 * Source files that sit under a mapped container but that no component maps (COD-02): the finding `code/unmapped`, a
 * warning of `dp check`, never an error. Read from the stored scan (`evidence.json`), so it needs no file walk, and only
 * once an import has been started (a scan exists) and only when the intake's depth reaches components (C3 or C4). Files
 * on the import ignore list do not count, and neither do files the intake closes now, before the next scan (`openOnly`).
 */

import { buildIndex, storedCodePaths, type Index } from "../core/modelEdits.js";
import { linesOf, type Found, type ProducerResult, type RuleId } from "../core/findings.js";
import { trimEndSlashes } from "../core/util.js";
import type { Workspace } from "../core/workspace.js";
import type { FindingEvidence } from "../shared/types.js";
import { readState } from "./analysis.js";
import { readIntake } from "./intake.js";
import { compileGlob, globMatches } from "./globs.js";
import { openOnly } from "./openOnly.js";
import { readEvidence } from "./scan.js";

const RULES: readonly RuleId[] = ["code/unmapped"];

/** Files named in the text, and in the evidence (which says how many more there are). */
const NAMED = 3;
const LISTED = 20;

const covers = (codePath: string, rel: string): boolean => {
  const c = trimEndSlashes(codePath.replace(/^\.\/+/, ""));
  return c !== "" && c !== "." && (rel === c || rel.startsWith(`${c}/`));
};

/** The containers with source files that no component maps, one finding each. `idx`: the model of the version checked. */
export function unmappedCode(projectRoot: string, idx: Index): ProducerResult {
  const notRun: { rules: readonly RuleId[]; reason: string }[] = [];
  const cannot = (reason: string): void => void notRun.push({ rules: RULES, reason });
  const evidence = readEvidence(projectRoot);
  if (!evidence) {
    cannot("There is no scan of the code that dp can read, so it does not know which source files no component maps.");
    return { rules: RULES, found: [], notRun };
  }
  const { intake, errors } = readIntake(projectRoot);
  if (intake.depth !== "c3" && intake.depth !== "c4") {
    cannot("The import is set to stop above the components (its depth), so source files that no component maps are not looked for.");
    return { rules: RULES, found: [], notRun };
  }
  if (evidence.limits.some((l) => l.kind === "max-files")) cannot("The scan stopped at its limit of files, so source files after that are not known.");
  if (errors.length) cannot("The import's intake has problems, so dp cannot tell for sure which source files it closes.");
  let ignore: string[] = [];
  try {
    ignore = readState(projectRoot).ignore;
  } catch {
    // Nothing is ignored then, so files that a person said do not count are counted.
    cannot("The import's ignore list or its final levels cannot be read, so source files on the ignore list are counted as unmapped too.");
  }
  const globs = ignore.filter((g) => !/^c[1-4]:/.test(g)).map((g) => compileGlob(g));
  const pathsOf = (id: string): string[] => storedCodePaths(idx.el(id));
  const containers = [...idx.elements.keys()].filter((id) => idx.kindOf(id) === "container").filter((id) => pathsOf(id).length);
  const components = [...idx.elements.keys()].filter((id) => idx.kindOf(id) === "component").flatMap(pathsOf);
  const files = openOnly(evidence, intake)
    .facts.filter((f) => f.level === "c4" && f.kind === "source-file")
    .map((f) => f.path);
  const found: Found[] = [];
  for (const id of containers) {
    const own = pathsOf(id);
    const loose = files.filter((f) => own.some((p) => covers(p, f)) && !components.some((p) => covers(p, f)) && !globs.some((g) => globMatches(g, f)));
    if (!loose.length) continue;
    const { name } = idx.el(id);
    const [n, one] = [loose.length, loose.length === 1];
    const shown = `${loose.slice(0, NAMED).join(", ")}${n > NAMED ? ", ..." : ""}`;
    const evidenceOf: FindingEvidence[] = loose.slice(0, LISTED).map((path) => ({ path }));
    if (n > LISTED) evidenceOf.push({ fact: `and ${n - LISTED} more files` });
    found.push({
      rule: "code/unmapped",
      target: { type: "element", id },
      facts: [],
      title: `${n} source ${one ? "file" : "files"} of "${name}" ${one ? "belongs" : "belong"} to no component`,
      detail: `No component in it maps ${shown}. Add ${one ? "it" : "them"} to a component's code paths, or put ${one ? "it" : "them"} on the import's ignore list.`,
      evidence: evidenceOf,
      line: `Container "${name}" has ${n} source file${one ? "" : "s"} that no component maps (unmapped code): ${shown}.`,
    });
  }
  return { rules: RULES, found, ...(notRun.length ? { notRun } : {}) };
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
