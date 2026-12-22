/**
 * BMO's key code proposals (Wave 5a, COD-15): the rows a person may pin, made from a checked answer of `propose-key-code`.
 * Pure and deterministic: nothing is read from disk. Everything is checked against what was SENT (the cite index holds the
 * masked excerpt lines as they were placed in the prompt), so a forged path or line, or a name that is not there, never
 * becomes a pinnable row. The text of the answer decides nothing but `why` (plain text, never copied into `note`).
 *
 * A row is verified only when all of these hold (the first that fails gives the `problem`):
 * - the cite holds (dp's citation check): the file and the lines were sent; a path the answer wrote is never used;
 * - the range is at most `RANGE_MAX` lines;
 * - the file lies under the element's code paths;
 * - with a quote: it is a key code name (`isKeyCodeName`), every part of it is a whole token (letter case kept) in the
 *   lines of that file as sent, and its last part is in the cited lines; `line` is the first cited line that holds the last
 *   part. These are the rules the key code check applies once it is pinned (`occurrences`, keyCode.ts), on the code sent.
 *   With no quote: a main file, no name and no line.
 * A row already pinned (same path and name) is left out. Rows are deduplicated by path and quote (the first statement
 * wins, except that a verified row takes the place of an unverified one) and at most `KEY_CODE_MAX` are kept.
 */

import { partsOf, wholePart } from "../core/keyCode.js";
import { isKeyCodeName, pathsCover } from "../core/modelEdits.js";
import { joinLines, terminalLine } from "../core/util.js";
import { KEY_CODE_MAX, type BmoCheckedCite, type BmoCitedAnswer, type KeyCodeEntry, type KeyCodeProposal } from "../shared/types.js";
import { parseFileRef, type CiteFile, type CiteIndex } from "./citations.js";

/** The most lines one proposal may cite. */
export const RANGE_MAX = 20;
/** The most characters of an unverified row's path (it is the answer's text, shown only). */
const SHOWN_PATH_MAX = 300;

/** What the rows are checked against: the element's code paths and what is pinned already. */
export interface KeyCodeSubject {
  codePaths: readonly string[];
  keyCode: readonly KeyCodeEntry[];
}

const lastLine = (f: CiteFile): number => f.first + Math.max(f.lines.length, 1) - 1;
const sameRow = (a: { path: string; name?: string | undefined }, b: { path: string; name?: string | undefined }): boolean => a.path === b.path && (a.name ?? "") === (b.name ?? "");

/** The first line number (from `first`) of `lines` that holds `part` as a whole token (letter case kept), or null. */
function lineOf(lines: readonly string[], first: number, part: string): number | null {
  const whole = wholePart(part);
  for (let i = 0; i < lines.length; i++) if (whole.test(lines[i] ?? "")) return first + i;
  return null;
}

/** The name of a quote that is a key code name, trimmed, else undefined (an empty or blank quote is none). */
const quotedName = (c: BmoCheckedCite): string | undefined => (typeof c.quote === "string" && c.quote.trim() ? c.quote.trim() : undefined);

/** The result for one cite: a row, or null to leave it out (already pinned). */
function rowOf(c: BmoCheckedCite, why: string, index: CiteIndex, el: KeyCodeSubject): KeyCodeProposal | null {
  const name = quotedName(c);
  if (!c.ok || c.target?.to !== "file") {
    // Shown, never pinnable: the path is the answer's own text.
    const shown = (parseFileRef(c.ref).path || c.ref).slice(0, SHOWN_PATH_MAX);
    const entry: KeyCodeEntry = { path: shown };
    if (name !== undefined && isKeyCodeName(name)) entry.name = name;
    return { entry, why, verified: false, problem: `The cite does not hold: ${c.problem ?? "it points at nothing that was sent"}.` };
  }
  const t = c.target;
  const valid = name === undefined || isKeyCodeName(name);
  const entry: KeyCodeEntry = { path: t.path, ...(name !== undefined && valid ? { name } : {}) };
  if (valid && el.keyCode.some((k) => sameRow(k, entry))) return null;
  const no = (problem: string): KeyCodeProposal => ({ entry, why, verified: false, problem });
  const size = t.to_ - t.from + 1;
  if (size > RANGE_MAX) return no(`The cite covers ${size} lines; cite at most ${RANGE_MAX} lines.`);
  if (!pathsCover(el.codePaths, t.path)) return no("The file is not under this element's code paths.");
  if (name === undefined) return { entry, why, verified: true };
  if (!valid) return no(`The quote "${name.slice(0, 80)}" is more than a name: dp pins a name given alone (letters, digits, _ and $, joined by ".", "::" or "#", at most 120 characters).`);
  // The lines as they were sent: the excerpt of this path that holds the whole range.
  const f = index.files.find((x) => !x.doc && x.path === t.path && x.first <= t.from && t.to_ <= lastLine(x));
  if (!f) return no("The cited lines were not in the code that was sent.");
  const parts = partsOf(name);
  const part = parts[parts.length - 1];
  // Every part as a whole token, letter case kept, as the check reads it once pinned: "eta::method" or "beta::method" is not "Beta::method".
  const qualifier = parts.slice(0, -1).find((p) => lineOf(f.lines, f.first, p) === null);
  if (qualifier !== undefined) return no(`The name "${name}" is not in the code that was sent: "${qualifier}" is not a whole name there.`);
  const line = part === undefined ? null : lineOf(f.lines.slice(t.from - f.first, t.to_ - f.first + 1), t.from, part);
  if (line === null) return no(`The name "${name}" is not in the cited lines.`);
  return { entry: { path: t.path, name, line }, why, verified: true };
}

/**
 * The proposals of a checked answer (`verifyAnswer`), in the order of the statements, from each statement's file cites.
 * `index` is the cite index of the pack that was sent; `el` the element the answer is about.
 */
export function proposalsFrom(answer: BmoCitedAnswer, index: CiteIndex, el: KeyCodeSubject): KeyCodeProposal[] {
  const out: KeyCodeProposal[] = [];
  /** Where each row is in `out`, by file and quote. */
  const at = new Map<string, number>();
  const statements = [...answer.shown, ...answer.heldBack].sort((a, b) => a.index - b.index);
  for (const s of statements) {
    const why = joinLines(s.text).trim();
    for (const c of s.cites) {
      if (c.kind !== "file") continue;
      const row = rowOf(c, why, index, el);
      if (!row) continue;
      // One row per file and quote (the quote as written, so a quote that is not a name does not hide the file's own row);
      // a later verified row takes the place of an unverified one, so a cite that cannot be pinned never hides one that can.
      const key = `${row.entry.path}\u0000${quotedName(c) ?? ""}`;
      const i = at.get(key);
      if (i !== undefined) {
        if (row.verified && !out[i]?.verified) out[i] = row;
        continue;
      }
      if (out.length >= KEY_CODE_MAX) continue;
      at.set(key, out.length);
      out.push(row);
    }
  }
  return out;
}

// ------------------------------------------------------------------ the key-code block of the prompt

const entryText = (e: KeyCodeEntry): string => `${terminalLine(e.path)}${e.name ? `: ${terminalLine(e.name)}${e.line ? ` (line ${e.line})` : ""}` : ""}`;

/**
 * The `key-code` block of the propose-key-code prompt, written by dp (fixed words, the stored entries without their notes,
 * dp's hints and what cut the hint search): what is pinned already, and dp's heuristics, labelled as such. It is inside the
 * prompt, so the preview's hash covers the hints. A path or name is written on one line with no control characters
 * (`terminalLine`): a file name with a line break cannot write lines that read like dp's own.
 */
export function keyCodeBlockText(pinned: readonly KeyCodeEntry[], hints: readonly { path: string; why: string }[], cut: string | null): string {
  const lines = ["Pinned already (never propose these again):"];
  if (pinned.length) for (const e of pinned) lines.push(`- ${entryText(e)}`);
  else lines.push("- (nothing is pinned yet)");
  lines.push("", "dp's hints (heuristics from file names, how often a name is used and file sizes; not facts, and each may be wrong):");
  if (hints.length) for (const h of hints) lines.push(`- ${terminalLine(h.path)}: ${terminalLine(h.why)}`);
  else lines.push("- (no hints)");
  if (cut) lines.push("", cut);
  return lines.join("\n") + "\n";
}
