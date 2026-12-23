/**
 * Who owns a folder by the CODEOWNERS file (COD-17). Pure. The patterns come from the repository, so they are matched by
 * `namesMatch` of globs.ts, never with a regular expression made of them, and one over 300 characters is not matched.
 */

import { ONE_LINE_BAD, trimEndSlashes, trimSlashes } from "../core/util.js";
import type { OwnerRule } from "../shared/types.js";
import { namesMatch } from "./globs.js";

export const OWNER_PATTERN_MAX = 300;
/** An owner is a team, a person or an email address: nothing longer is one. */
const OWNER_MAX = 320;

/** Whether a word of a CODEOWNERS line names an owner: `@person`, `@org/team` or an email address. */
export const isOwner = (word: string): boolean => word.length <= OWNER_MAX && !ONE_LINE_BAD.test(word) && (word.startsWith("@") || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(word));

/** The heading of a section, `[Docs]`, `^[Docs]` or `[Docs][2]`, and whoever owns the lines below it that name nobody. */
const SECTION = /^\^?\[[^\]]{1,200}\](?:\[\d{1,3}\])?(?=\s|$)/;

/**
 * The rules of a CODEOWNERS file in file order; `tooLong` are the lines whose pattern is over OWNER_PATTERN_MAX. A line with a
 * pattern alone takes the owners away (`owners: []`), except in a section whose heading names some: they own it. A line that names someone in a form dp cannot read is left out, as the
 * hosts do, and so is one whose pattern holds a character that hides or turns text: the page shows the pattern.
 */
export function readOwnerRules(text: string, path: string): { rules: OwnerRule[]; tooLong: number[] } {
  const rules: OwnerRule[] = [];
  const tooLong: number[] = [];
  let ofSection: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const heading = SECTION.exec(raw.trim());
    if (heading) {
      const said = raw.trim().slice(heading[0].length).split(/\s+/);
      const end = said.findIndex((w) => w.startsWith("#"));
      ofSection = said.slice(0, end < 0 ? undefined : end).filter(isOwner);
      return;
    }
    const words = raw.trim().split(/(?<!\\)\s+/); // "\ " is a blank of the path
    const pattern = words[0]!;
    if (!pattern || pattern.startsWith("#") || ONE_LINE_BAD.test(pattern)) return;
    const comment = words.findIndex((w, k) => k > 0 && w.startsWith("#"));
    const named = words.slice(1, comment < 0 ? undefined : comment);
    const owners = named.filter(isOwner);
    if (named.length && !owners.length) return;
    if (pattern.length > OWNER_PATTERN_MAX) tooLong.push(i + 1);
    else rules.push({ path, line: i + 1, pattern, owners: named.length ? owners : ofSection });
  });
  return { rules, tooLong };
}

/** The rule that decides: the last one that matches. */
export interface OwnerMatch {
  owners: string[];
  path: string;
  line: number;
  pattern: string;
}

/**
 * The parts of a pattern (`namesMatch`), turned from files to folders: they match the folders in which the pattern names a file
 * whatever that file is called. null: a pattern that names nothing.
 */
function folderParts(pattern: string): string[] | null {
  const plain = pattern.replace(/\\(.)/g, "$1");
  const text = trimSlashes(plain);
  if (!text || pattern.length > OWNER_PATTERN_MAX) return null;
  // "**" stands for folders only as a whole name; inside one it is a "*".
  const parts = text.split("/").map((n) => (n === "**" ? n : n.replace(/\*{2,}/g, "*")));
  // A "/" before the end, the first one included, ties the pattern to the code folder.
  if (!trimEndSlashes(plain).includes("/")) parts.unshift("**");
  // "docs/*" is the files right in docs, not those of its folders; "*" alone is every file. Anything else that matches a folder means all it holds.
  if (parts[parts.length - 1] === "*" && !plain.endsWith("/")) parts.pop();
  else parts.push("**");
  return parts;
}

/** A rule is asked for every folder of a plan, so its pattern is taken apart once. */
const partsOf = new WeakMap<OwnerRule, string[] | null>();

function decides(rule: OwnerRule, names: readonly string[]): boolean {
  let parts = partsOf.get(rule);
  if (parts === undefined) partsOf.set(rule, (parts = folderParts(rule.pattern)));
  return parts !== null && namesMatch(parts, names);
}

/**
 * The owners of `folder` ("." = the code folder), or null when no rule matches or the last match names nobody. A leading "/"
 * anchors, a pattern with no "/" inside matches at any depth, a trailing "/" means everything below, and "*" stops at "/".
 * A folder's owner is who owns a file right in it that no rule names: `*.sql` says nothing about a folder.
 */
export function ownersOf(rules: readonly OwnerRule[], folder: string): OwnerMatch | null {
  const path = folder === "." ? "" : trimSlashes(folder);
  const names = path ? path.split("/") : [];
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i]!;
    if (!decides(rule, names)) continue;
    return rule.owners.length ? { owners: rule.owners, path: rule.path, line: rule.line, pattern: rule.pattern } : null;
  }
  return null;
}
