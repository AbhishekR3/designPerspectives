/**
 * Which paths with a name that starts with a dot dp may read (SEC-02). dp never writes, plans or opens such a path, and it
 * reads only what a `DotRule` covers. Pure: it looks at the text of a path, never at the disk.
 *
 * A dot segment is a part of a path that starts with "." (not "." or ".."). A path with none is ordinary: the rule says yes
 * and changes nothing. A path with dot segments is read only when an entry covers each of them and no part of it is on the
 * never-list. An entry is one of:
 * - a folder from the code root (it ends in "/"): it covers the dot segments of its own path, so the ordinary names below it
 *   are open and another dot name below it is not;
 * - a file from the code root: it covers its own path and nothing else;
 * - a built-in file name: it covers the last part of a path, in any folder.
 *
 * With the built-in list, `.github/workflows/ci.yml`, `.github/.editorconfig` and `services/api/.env.example` are open;
 * `.github/.envrc`, `.github/.hidden/x`, `vendor/x/.github/y` and `.hidden/.env.example` are closed.
 *
 * Two lists, chosen by what a read feeds:
 * - the built-in list, the same on every computer: whatever checks the model or writes a file that can be committed (the
 *   model's own rules, `dp check`, `dp scan`, the import, the coding plan, `dp diff`);
 * - the built-in list and what the project adds on this computer (dotPathList.ts): what a person sees here (the code tree and
 *   viewer, code diagrams, code search, key code, what BMO reads).
 */

import { isHidden } from "./util.js";

export interface DotRule {
  /** Names the list, for caches: two rules with the same entries have the same key. */
  readonly key: string;
  /** May a file at `rel` be read? True for a path with no dot segment. */
  file(rel: string): boolean;
  /**
   * May a folder at `rel` be listed? True for a path with no dot segment, a covered folder, and a folder on the way to an
   * entry (its listing then shows only what is covered or leads to an entry).
   */
  folder(rel: string): boolean;
}

// ------------------------------------------------------------------ the never-list

/** Names no list opens, by the reason. A "*" stands for any text at that end of the name. */
const NEVER: readonly { why: string; names: readonly string[] }[] = [
  { why: "the folders of dp and of version control hold settings, accounts and keys", names: [".git", ".hg", ".svn", ".dp"] },
  { why: "an environment file holds real values", names: [".env", ".env.*", ".envrc"] },
  {
    why: "it holds keys, passwords or sign-in details",
    names: [
      ...[".ssh", ".aws", ".azure", ".gnupg", ".kube", ".docker", ".dockercfg", ".password-store", ".npmrc", ".pypirc", ".netrc", ".git-credentials", ".gitconfig", ".pgpass", ".my.cnf"],
      ...[".htpasswd", ".s3cfg", ".boto", ".terraformrc", ".vault-token", ".vault_pass", ".vault_pass.*", ".yarnrc", ".yarnrc.*"],
    ],
  },
  { why: "it holds the settings of programs on this computer, tokens included", names: [".config", ".local", ".terraform.d", ".m2", ".gradle", ".cargo", ".idea"] },
  { why: "a history file holds what was typed", names: ["*_history", ".viminfo"] },
];

/** The two names of the pattern `.env.*` that are samples: exactly these, in this letter case. */
const ENV_SAMPLES: readonly string[] = [".env.example", ".env.sample"];

const fits = (pattern: string, name: string): boolean => (pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : pattern.startsWith("*") ? name.endsWith(pattern.slice(1)) : name === pattern);

/** Why dp never reads a dot path with `name` in it (a sentence), or null. Letter case is ignored: `.GIT` and `.git` are one folder on a disk that ignores it. */
export function neverDot(name: string): string | null {
  if (ENV_SAMPLES.includes(name)) return null;
  const lower = name.toLowerCase();
  const group = NEVER.find((g) => g.names.some((n) => fits(n, lower)));
  return group ? `dp never reads ${name}: ${group.why}.` : null;
}

/** The never-list in words, for the answer of GET /api/code/dot-paths. */
export const NEVER_DOTS: readonly string[] = NEVER.flatMap((g) => g.names).map((n) =>
  n === ".env.*" ? `${n} (but ${ENV_SAMPLES.join(" and ")})` : n.startsWith("*") ? `any name that ends in ${n.slice(1)}` : n,
);

// ------------------------------------------------------------------ the rule

/** Built in: one folder, at the code root only, and file names that count in any folder. */
const BUILT_IN_FOLDER = ".github/";
const BUILT_IN_NAMES: readonly string[] = [".gitlab-ci.yml", ...ENV_SAMPLES, ".dockerignore", ".editorconfig"];
export const BUILT_IN_ENTRIES: readonly string[] = [BUILT_IN_FOLDER, ...BUILT_IN_NAMES];

const isDot = (part: string): boolean => part.startsWith(".") && part !== "." && part !== "..";

/** The parts of a path with a dot segment, or null when no entry can open it: a never-listed name, a "\", or an empty, "." or ".." part. */
function partsOf(rel: string): string[] | null {
  if (rel.includes("\\")) return null;
  const parts = rel.split("/");
  return parts.some((p) => p === "" || p === "." || p === ".." || neverDot(p) !== null) ? null : parts;
}

function ruleOf(key: string, entries: readonly string[], names: readonly string[]): DotRule {
  /** How many parts at the start of a path the folder entries cover (`at`: a file's path, or a folder's with "/" after it). */
  const covered = (at: string): number => Math.max(0, ...entries.filter((e) => e.endsWith("/") && at.startsWith(e)).map((e) => e.split("/").length - 1));
  return {
    key,
    file(rel) {
      if (!isHidden(rel)) return true;
      const parts = partsOf(rel);
      if (!parts) return false;
      if (entries.includes(rel)) return true; // a folder entry ends in "/", which no path here does
      const rest = parts.slice(covered(rel));
      const name = rest.pop();
      return name !== undefined && !rest.some(isDot) && (!isDot(name) || names.includes(name));
    },
    folder(rel) {
      if (!isHidden(rel)) return true;
      const parts = partsOf(rel);
      if (!parts) return false;
      const at = `${rel}/`;
      return !parts.slice(covered(at)).some(isDot) || entries.some((e) => e.startsWith(at));
    },
  };
}

/** Every dot path is closed: writes and opens, and a source without a rule. */
export const NO_DOTS: DotRule = { key: "none", file: (rel) => !isHidden(rel), folder: (rel) => !isHidden(rel) };

/** The built-in list alone. */
export const BUILT_IN_DOTS: DotRule = ruleOf("built-in", [BUILT_IN_FOLDER], BUILT_IN_NAMES);

/** The built-in list and `added`. An entry that is not one (`entryProblem`) opens nothing. */
export function dotRule(added: readonly string[]): DotRule {
  const own = usefulEntries(added.filter((e) => entryProblem(e) === null));
  return own.length ? ruleOf(`built-in and ${JSON.stringify(own)}`, [BUILT_IN_FOLDER, ...own], BUILT_IN_NAMES) : BUILT_IN_DOTS;
}

/**
 * Whether the built-in list closes a code path of the model, a file or a folder: what the model's own rules and `dp check` go
 * by, so a model means the same on every computer.
 */
export const closedInModel = (rel: string): boolean => !BUILT_IN_DOTS.file(rel) && !BUILT_IN_DOTS.folder(rel);

/** The refusal of a code path of the model, given as `path`, that the built-in list closes. */
export const hiddenInModel = (path: string): string => `"${path}" is a hidden path (a name starting with a dot), so it cannot be mapped. These can be mapped: ${BUILT_IN_ENTRIES.join(", ")}.`;

// ------------------------------------------------------------------ added entries

/** Longest added entry, and the most a project adds. */
export const DOT_ENTRY_CHARS_MAX = 200;
export const ADDED_DOTS_MAX = 50;

/** Why `entry` cannot be added (a sentence), or null. A trailing "/" means a folder. */
export function entryProblem(entry: string): string | null {
  if (entry === "") return 'An entry cannot be empty: give a folder, such as ".vscode/", or a file, such as ".circleci/config.yml".';
  if (entry.length > DOT_ENTRY_CHARS_MAX) return `An entry can be at most ${DOT_ENTRY_CHARS_MAX} characters.`;
  // Some disks leave invisible characters out of a name, so ".g<invisible>it" would be ".git".
  if (!/^[\x20-\x7e]+$/.test(entry)) return "An entry can hold only plain letters, digits and signs (printable ASCII): no accents, other scripts or invisible characters.";
  if (entry.includes("\\")) return `"${entry}" holds a "\\": put "/" between the names of a path.`;
  if (/[*?[\]{}]/.test(entry)) return `"${entry}" holds a wildcard: name one folder (it ends in "/") or one file.`;
  const parts = entry.replace(/\/$/, "").split("/");
  if (!isDot(parts[0] ?? "")) return `"${entry}" is not a dot path: its first name must start with a dot, and it is relative to the code folder.`;
  if (parts.some((p) => p === "" || p === "." || p === "..")) return `"${entry}" has an empty name, "." or ".." in it: write the path from the code folder.`;
  if (parts.some((p) => p.startsWith(" ") || /[. ]$/.test(p))) return `"${entry}" has a name that starts with a space, or ends with a space or a dot.`;
  for (const p of parts) {
    const never = neverDot(p);
    if (never) return never;
  }
  return null;
}

/** `entries` without what the built-in list covers and without repeats, sorted. */
export function usefulEntries(entries: readonly string[]): string[] {
  const builtIn = (e: string): boolean => (e.endsWith("/") ? BUILT_IN_DOTS.folder(e.slice(0, -1)) : BUILT_IN_DOTS.file(e));
  return [...new Set(entries.filter((e) => !builtIn(e)))].sort();
}
