/** The small globs of the intake, the ignore list, the closed file names and CODEOWNERS: `*`, `**` and `?`, never matched in exponential time. */

import { trimEndSlashes } from "../core/util.js";

/** Something that says whether a whole string matches (a regular expression for simple globs, `Nfa` for the rest). */
interface Test {
  test(s: string): boolean;
}

interface Glob {
  re: Test;
  /** No slash in the pattern: it matches a file or folder name at any depth. */
  anywhere: boolean;
  segs: string[];
}

// The parts of a glob. s: a star (no slash), q: a question mark, a: a double star (anything), pre: a leading folder
// double star and its slash (any folders, or nothing), suf: a closing slash and double star (anything below, or nothing).
type Tok = { k: "c"; c: string } | { k: "q" } | { k: "s" } | { k: "a" } | { k: "pre" } | { k: "suf" };

function tokens(p: string): Tok[] {
  const out: Tok[] = [];
  for (let i = 0; i < p.length;) {
    if (p.startsWith("**/", i)) {
      if (out[out.length - 1]?.k !== "pre") out.push({ k: "pre" });
      i += 3;
    } else if (p.startsWith("/**", i) && i + 3 === p.length) {
      out.push({ k: "suf" });
      i += 3;
    } else if (p.startsWith("**", i)) {
      if (out[out.length - 1]?.k !== "a") out.push({ k: "a" });
      i += 2;
    } else {
      const ch = p[i]!;
      if (ch === "*") {
        if (out[out.length - 1]?.k !== "s") out.push({ k: "s" });
      } else out.push(ch === "?" ? { k: "q" } : { k: "c", c: ch });
      i++;
    }
  }
  return out;
}

const WILD = new Set(["s", "q", "a", "pre", "suf"]);

/**
 * A pattern with three or more wildcards is matched by a small automaton, not a regular expression: a
 * backtracking engine takes exponential time on `*a*a*a*a*…` against a long name, and both the pattern (the
 * intake) and the names (the repository) come from outside. The automaton does at most (characters × parts) steps.
 */
class Nfa implements Test {
  constructor(private readonly toks: Tok[]) {}
  test(str: string): boolean {
    const toks = this.toks;
    const n = toks.length;
    // `cur[i]`: before token i. `inner[i]`: inside the folders of a `pre` (or the rest of a `suf`) at token i.
    let cur = new Uint8Array(n + 1);
    let inner = new Uint8Array(n + 1);
    const close = () => {
      for (let i = 0; i < n; i++) {
        const k = toks[i]!.k;
        if (cur[i] && (k === "s" || k === "a" || k === "pre" || k === "suf")) cur[i + 1] = 1;
        if (inner[i] && k === "suf") cur[i + 1] = 1;
      }
    };
    cur[0] = 1;
    close();
    for (const ch of str) {
      const next = new Uint8Array(n + 1);
      const nextInner = new Uint8Array(n + 1);
      for (let i = 0; i < n; i++) {
        const t = toks[i]!;
        if (cur[i]) {
          if (t.k === "c") {
            if (ch === t.c) next[i + 1] = 1;
          } else if (t.k === "q") {
            if (ch !== "/") next[i + 1] = 1;
          } else if (t.k === "s") {
            if (ch !== "/") next[i] = 1;
          } else if (t.k === "a") next[i] = 1;
          else if (t.k === "pre") {
            nextInner[i] = 1;
            if (ch === "/") next[i + 1] = 1;
          } else if (ch === "/") nextInner[i] = 1;
        }
        if (inner[i]) {
          if (t.k === "pre") {
            nextInner[i] = 1;
            if (ch === "/") next[i + 1] = 1;
          } else nextInner[i] = 1;
        }
      }
      cur = next;
      inner = nextInner;
      close();
    }
    return cur[n] === 1;
  }
}

const regexOf = (toks: Tok[]): RegExp => {
  let s = "";
  for (const t of toks) {
    if (t.k === "c") s += t.c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    else s += t.k === "q" ? "[^/]" : t.k === "s" ? "[^/]*" : t.k === "a" ? ".*" : t.k === "pre" ? "(?:.*/)?" : "(?:/.*)?";
  }
  return new RegExp(`^${s}$`);
};

function matcher(toks: Tok[]): Test {
  return toks.filter((t) => WILD.has(t.k)).length >= 3 ? new Nfa(toks) : regexOf(toks);
}

function segMatcher(seg: string): Test {
  return matcher(tokens(seg.replace(/\*\*/g, "*")).filter((t) => t.k !== "pre" && t.k !== "suf"));
}

/** A small glob: `*` (within a name), `**` (across folders) and `?`. A pattern without "/" matches names at any depth. */
export function compileGlob(pattern: string): Glob {
  let p = trimEndSlashes(pattern.trim().replace(/\\/g, "/").replace(/^\.\//, ""));
  const anywhere = !p.includes("/");
  p = p || "*";
  return { re: matcher(tokens(p)), anywhere, segs: p.split("/") };
}

/** Whether the glob matches `rel` itself or any folder above it. */
export function globMatches(g: Glob, rel: string): boolean {
  const parts = rel.split("/");
  for (let n = 1; n <= parts.length; n++) {
    const sub = parts.slice(0, n).join("/");
    if (g.anywhere ? g.re.test(parts[n - 1]!) : g.re.test(sub)) return true;
  }
  return false;
}

/** Whether something under folder `dir` could still match the glob (so the folder must be walked). */
export function globCouldMatchUnder(g: Glob, dir: string): boolean {
  if (g.anywhere) return true;
  const parts = dir.split("/");
  for (let i = 0; i < parts.length; i++) {
    const seg = g.segs[i];
    if (seg === undefined) return false;
    if (seg === "**") return true;
    if (!segMatcher(seg).test(parts[i]!)) return false;
  }
  return true;
}

/**
 * Whether `items` match `parts`, where `star` stands for any number of items. When something does not match, only the last star
 * is tried again: an earlier one that took more would leave less for the rest. So no star multiplies the work of another, as it
 * does in a backtracking regular expression.
 */
function matchRun(parts: ArrayLike<string>, items: ArrayLike<string>, star: string, same: (part: string, item: string) => boolean): boolean {
  let p = 0;
  let i = 0;
  let last = -1;
  let from = 0;
  while (i < items.length) {
    if (p < parts.length && parts[p] === star) {
      last = p++;
      from = i;
    } else if (p < parts.length && same(parts[p]!, items[i]!)) {
      p++;
      i++;
    } else if (last >= 0) {
      p = last + 1;
      i = ++from;
    } else return false;
  }
  while (p < parts.length && parts[p] === star) p++;
  return p === parts.length;
}

const nameMatches = (pattern: string, name: string): boolean => (/[*?]/.test(pattern) ? matchRun(pattern, name, "*", (p, c) => p === "?" || p === c) : pattern === name);

/**
 * Whether the names of a path match the parts of a pattern, one part for one name: `*` (within a name), `?`, and `**` as a whole
 * part for any number of names, none included. For patterns a repository holds by the thousand (CODEOWNERS): most end at the
 * first name, and the automaton above looks at every part for every letter.
 */
export const namesMatch = (parts: readonly string[], names: readonly string[]): boolean => matchRun(parts, names, "**", nameMatches);
