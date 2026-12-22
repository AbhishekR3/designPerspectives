/**
 * BMO's answer about imports that match several files (Wave 5b, `resolve-imports`): the block of the prompt that lists
 * them, what of the code is sent for them, and the rows made from a checked answer. Pure and deterministic: nothing is
 * read from disk. The rows are shown only: nothing is saved and no line is drawn from them.
 *
 * A row is verified only when all of these hold (the first that fails gives the `problem`):
 * - the statement cites exactly two places in files, and dp's citation check holds both (the files and lines were sent);
 * - one of them covers, in at most `IMPORT_RANGE_MAX` lines, the line of exactly one listed import of its file (two
 *   imports of one line are told apart by the other cite);
 * - the other is in another file, and that file is one of the import's candidates.
 * `file`, `line` and `spec` come from the listed import and `target` from its candidates, never from the answer's text.
 * The candidates are those listed, at most `AMBIGUOUS_CANDIDATES_MAX` of an import: a file that matches it beyond that
 * limit is not listed, not sent and never a verified target.
 * A statement whose cites tell no listed import makes no row. One row per import: the first verified one wins (it takes
 * the place of an unverified one), and two verified ones that name different files leave the row not verified.
 */

import { definitionsIn } from "../core/codeReader.js";
import { joinLines, terminalLine } from "../core/util.js";
import { AMBIGUOUS_CANDIDATES_MAX, type AmbiguousImport, type BmoCheckedCite, type BmoCitedAnswer, type ImportChoice } from "../shared/types.js";
import { parseFileRef } from "./citations.js";
import type { ObjectExcerptOptions } from "./codeExcerpts.js";

/** The most lines the cite of an import's line may cover. */
export const IMPORT_RANGE_MAX = 20;

/** The `imports` block of the prompt, written by dp. `more`: how many imports with several matches are not listed. */
export function importsBlockText(listed: readonly AmbiguousImport[], more: number): string {
  const out = ["Imports that match several files. Each entry: the file and line of the import, what it imports, and the files it matches."];
  listed.forEach((imp, i) => {
    const shown = imp.candidates.slice(0, AMBIGUOUS_CANDIDATES_MAX);
    out.push("", `${i + 1}. ${terminalLine(imp.file)}:${imp.line}`, `   import: ${terminalLine(imp.spec)}`, "   candidate files:", ...shown.map((c) => `   - ${terminalLine(c)}`));
    const rest = Math.max(imp.matches, imp.candidates.length) - shown.length;
    if (rest > 0) out.push(`   (${rest} more file${rest === 1 ? " matches" : "s match"}; dp does not list ${rest === 1 ? "it" : "them"})`);
  });
  if (more > 0) out.push("", `(${more} more import${more === 1 ? " matches" : "s match"} several files; dp does not list ${more === 1 ? "it" : "them"}.)`);
  return out.join("\n") + "\n";
}

// ------------------------------------------------------------------ the code that is sent

/** The most files whose excerpts one run holds. */
const FILES_MAX = 120;
/** The definitions of a candidate that are sent also where the file is cut before them. */
const DEFINITIONS_KEPT = 8;

const clamp = (n: number, min: number, max: number): number => Math.max(min, Math.min(max, Math.floor(n)));

/**
 * The files whose excerpts the prompt holds: the importing files first, then the candidates, one of each import in turn, so
 * a small budget leaves every import some of its candidates.
 */
export function importFiles(listed: readonly AmbiguousImport[]): string[] {
  const out = new Set(listed.map((i) => i.file));
  const lists = listed.map((i) => i.candidates.slice(0, AMBIGUOUS_CANDIDATES_MAX));
  for (let n = 0; n < AMBIGUOUS_CANDIDATES_MAX; n++) for (const l of lists) if (l[n] !== undefined) out.add(l[n]!); // checked just before
  return [...out].slice(0, FILES_MAX);
}

/**
 * How `objectExcerpts` cuts those files: each gets a part of the budget from its start, and the lines of the imports (of a
 * candidate, its first definitions) are sent also where that part ends before them.
 */
export function importExcerptOptions(listed: readonly AmbiguousImport[], budgetTokens: number): Pick<ObjectExcerptOptions, "maxFiles" | "maxFileBytes" | "keep"> {
  const files = importFiles(listed);
  const lines = new Map<string, number[]>();
  for (const i of listed) lines.set(i.file, [...(lines.get(i.file) ?? []), i.line]);
  const bytes = budgetTokens * 4;
  const importers = clamp((bytes * 0.4) / Math.max(lines.size, 1), 600, 16_000);
  const candidates = clamp((bytes * 0.4) / Math.max(files.length - lines.size, 1), 600, 6_000);
  return {
    maxFiles: files.length,
    maxFileBytes: (rel) => (lines.has(rel) ? importers : candidates),
    keep: (rel, text) =>
      lines.get(rel) ??
      definitionsIn(rel, text)
        .slice(0, DEFINITIONS_KEPT)
        .map((d) => d.line),
  };
}

// ------------------------------------------------------------------ the rows

/** One cite of a statement, as the rows read it: the file and lines it names, held or not. */
interface Place {
  cite: BmoCheckedCite;
  path: string;
  range: [number, number] | null;
}

function placeOf(cite: BmoCheckedCite): Place {
  if (cite.ok && cite.target?.to === "file") return { cite, path: cite.target.path, range: [cite.target.from, cite.target.to_] };
  const ref = parseFileRef(cite.ref);
  const m = /^(\d{1,6})(?:\s*[-–]\s*(\d{1,6}))?$/.exec((cite.lines ?? ref.lines ?? "").trim());
  return { cite, path: ref.path, range: m ? [Number(m[1]), Number(m[2] ?? m[1])] : null };
}

const coveredBy = (p: Place, listed: readonly AmbiguousImport[]): AmbiguousImport[] => listed.filter((i) => i.file === p.path && p.range !== null && p.range[0] <= i.line && i.line <= p.range[1]);

/** The row of one statement's file cites, with the import it is about, or null when they tell no listed import. */
function rowOf(places: readonly Place[], why: string, listed: readonly AmbiguousImport[]): { imp: AmbiguousImport; row: ImportChoice } | null {
  const covering = places.map((place) => ({ place, imports: coveredBy(place, listed) }));
  // A cite of a candidate file may hold another listed import: of the cites that tell one import, the one whose import may
  // mean another cited file is the import's, else the first (the system text asks for the import's line first).
  const single = covering.filter((c) => c.imports.length === 1);
  const fits = (c: (typeof covering)[number]) => places.some((o) => o !== c.place && c.imports[0]?.candidates.includes(o.path));
  const at = single.find(fits) ?? single[0] ?? covering.find((c) => c.imports.length > 1);
  if (!at) return null;
  const others = places.filter((p) => p !== at.place);
  const fitting = at.imports.filter((i) => others.some((o) => i.candidates.includes(o.path)));
  const imp = at.imports.length === 1 ? at.imports[0] : fitting.length === 1 ? fitting[0] : undefined;
  if (!imp) return null;
  const no = (problem: string) => ({ imp, row: { file: imp.file, line: imp.line, spec: imp.spec, target: null, why, verified: false, problem } });
  if (places.length !== 2) return no("A statement must cite two places in files: the import's line and the file it means.");
  const broken = places.find((p) => !p.cite.ok);
  if (broken) return no(`A cite does not hold: ${broken.cite.problem ?? "it points at nothing that was sent"}.`);
  const [from, to] = at.place.range ?? [0, 0];
  if (to - from + 1 > IMPORT_RANGE_MAX) return no(`The cite of the import covers ${to - from + 1} lines; cite at most ${IMPORT_RANGE_MAX} lines.`);
  if (at.imports.some((i) => i.line !== imp.line)) return no(`The cite covers ${at.imports.length} listed imports; cite the line of one import.`);
  const other = others[0]!; // two places, and one of them is `at.place`
  if (other.path === imp.file) return no("Both cites are in the importing file: one must be in the file the import means.");
  const target = imp.candidates.find((c) => c === other.path);
  if (target === undefined) return no("The file of the other cite is not one of the files this import matches.");
  return { imp, row: { file: imp.file, line: imp.line, spec: imp.spec, target, why, verified: true } };
}

/** The rows of a checked answer (`verifyAnswer`), in the order of the statements. `listed`: the imports the prompt was built from. */
export function choicesFrom(answer: BmoCitedAnswer, listed: readonly AmbiguousImport[]): ImportChoice[] {
  const rows = new Map<AmbiguousImport, ImportChoice>();
  /** The imports the answer names two files for: nothing later changes their row. */
  const split = new Set<AmbiguousImport>();
  for (const s of [...answer.shown, ...answer.heldBack].sort((a, b) => a.index - b.index)) {
    const found = rowOf(s.cites.filter((c) => c.kind === "file").map(placeOf), joinLines(s.text).trim(), listed);
    if (!found || split.has(found.imp)) continue;
    const { imp, row } = found;
    const had = rows.get(imp);
    if (!had || (row.verified && !had.verified)) rows.set(imp, row);
    else if (row.verified && had.target !== row.target) {
      split.add(imp);
      rows.set(imp, { ...had, target: null, verified: false, problem: "The answer names two files for this import." });
    }
  }
  return [...rows.values()];
}
