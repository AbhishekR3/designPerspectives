/**
 * The help corpus (Wave 2b, Q2.4): the text `dp help`, the help card's search box and BMO's help answers search. No network and no model.
 * Sections are `{ id, file, heading, text }` from README.md, docs/user-guide.md, docs/planned-change.md, the "Security model" part of docs/CONTRIBUTING.md,
 * docs/CHANGELOG.md and docs/decisions.md (split at `##` and `###` headings), the generated CLI help (one section per `dp` command) and the
 * help card's hints. Planned features, open questions, the wave reviews and the book notes are not in it.
 *
 * Ids: `<repo-relative file>#<github-style slug of the heading>` (a repeated slug in one file gets `-2`, `-3`), `cli#dp-<command path>`,
 * `ui#<hint id>`. `loadCorpus()` reads `dist/help/corpus.json` (written by `npm run build`, src/helpBuild.ts) when running compiled, and builds in
 * memory from the repo files when running from source, so `npm run dp` never reads a stale corpus.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import { program } from "../cli.js";
import { buildIndex, search, type WordIndex } from "../core/wordIndex.js";
import { HELP_HINTS, SHORTCUT_HINTS, TESTING_SHORTCUT_HINTS } from "../shared/helpHints.js";
import { isLineEndCode, isSpaceCode } from "../shared/text.js";
import type { HelpNewsResponse } from "../shared/types.js";

export interface HelpSection {
  id: string;
  file: string;
  heading: string;
  text: string;
}

/** Repo-relative files in the corpus (CONTRIBUTING is cut to its security model). */
export const HELP_FILES = ["README.md", "docs/user-guide.md", "docs/planned-change.md", "docs/CONTRIBUTING.md", "docs/CHANGELOG.md", "docs/decisions.md"] as const;

/** What a person who uses dp reads of the corpus: the README, the user guide, the how-to for drafts, the commands and the help card. The rest is about how dp is made. */
const FOR_USE: ReadonlySet<string> = new Set<string>(["README.md", "docs/user-guide.md", "docs/planned-change.md", "cli", "ui"]);
export const helpForUse = (corpus: readonly HelpSection[]): HelpSection[] => corpus.filter((s) => FOR_USE.has(s.file));

/** GitHub-style heading slug: lowercase, punctuation removed (letters, digits, "-" and "_" kept), spaces to "-". */
export function slugify(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\- ]/gu, "")
    .replace(/ /g, "-");
}

/** The part of a Markdown file from the "# Security model" heading to the next top-level heading (or the end). */
export function securityModelSlice(md: string): string {
  const lines = md.split("\n");
  const start = lines.findIndex((l) => /^# Security model\s*$/.test(l));
  if (start < 0) return "";
  let end = lines.length;
  let fence = false;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i]!)) fence = !fence;
    if (!fence && /^# /.test(lines[i]!)) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

/**
 * A heading line as `/^(#{1,6}) +(.+?)\s*#*\s*$/` read it: the number of `#` and the heading (closing `#`s and the white space
 * around them dropped, at least one character kept: "## ###" is the heading "#"), or null. The same results in time linear
 * in the line; that pattern took time worse than quadratic in a run of spaces inside the heading.
 */
export function headingOf(line: string): { level: number; text: string } | null {
  const n = line.length;
  let h = 0;
  while (h < n && line.charCodeAt(h) === 35) h++; // "#"
  if (h < 1 || h > 6) return null;
  let s = h;
  while (s < n && line.charCodeAt(s) === 32) s++;
  const spaces = s - h;
  if (spaces < 1) return null;
  // The shortest text that leaves `\s*#*\s*` after it: white space, then `#`s, then white space taken off the end.
  let z = n;
  while (z > s && isSpaceCode(line.charCodeAt(z - 1))) z--;
  while (z > s && line.charCodeAt(z - 1) === 35) z--;
  while (z > s && isSpaceCode(line.charCodeAt(z - 1))) z--;
  if (z > s) {
    for (let i = s; i < z; i++) if (isLineEndCode(line.charCodeAt(i))) return null; // `.` does not cross it
    return { level: h, text: line.slice(s, z) };
  }
  // Nothing is left for the text: it is still one character, the first after the spaces, else the last of the spaces.
  if (s < n && !isLineEndCode(line.charCodeAt(s))) return { level: h, text: line[s]! };
  return spaces >= 2 ? { level: h, text: " " } : null;
}

/** Splits Markdown at `#`, `##` and `###` headings (outside code fences); text before the first heading is kept under the file's name. */
function splitMarkdown(file: string, md: string, splitLevels: number, used: Set<string>): HelpSection[] {
  const out: HelpSection[] = [];
  let heading = file;
  let body: string[] = [];
  let first = true;
  const flush = () => {
    const text = body.join("\n").trim();
    if (!text && first) return;
    const base = `${file}#${slugify(heading === file ? "top" : heading)}`;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    out.push({ id, file, heading, text });
  };
  let fence = false;
  for (const line of md.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = !fence ? headingOf(line) : null;
    if (m && m.level <= splitLevels) {
      flush();
      first = false;
      heading = m.text;
      body = [];
    } else body.push(line);
  }
  flush();
  return out;
}

/** The text of a hint for the index: "{MOD}" is written as Ctrl. */
const plain = (t: string) => t.replaceAll("{MOD}", "Ctrl");

/** Builds the corpus from file text (`readFile` gets a repo-relative path and returns null when the file is missing) and the CLI help. Pure. */
export function buildCorpus(readFile: (relPath: string) => string | null, cliHelp: { path: string; text: string }[]): HelpSection[] {
  const sections: HelpSection[] = [];
  for (const file of HELP_FILES) {
    let md = readFile(file);
    if (md === null) continue;
    if (file === "docs/CONTRIBUTING.md") md = securityModelSlice(md);
    if (!md.trim()) continue;
    sections.push(...splitMarkdown(file, md, 3, new Set()));
  }
  const cli = [...cliHelp].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const c of cli) {
    const cmd = c.path.trim().replace(/^dp\s*/, "");
    const slug = ["dp", ...cmd.split(/\s+/).filter(Boolean)].join("-").toLowerCase();
    sections.push({ id: `cli#${slug}`, file: "cli", heading: `dp ${cmd}`.trim(), text: c.text.trim() });
  }
  for (const h of HELP_HINTS) sections.push({ id: `ui#${h.id}`, file: "ui", heading: "Help card", text: plain(h.text) });
  for (const h of [...SHORTCUT_HINTS, ...TESTING_SHORTCUT_HINTS]) sections.push({ id: `ui#${h.id}`, file: "ui", heading: "Keyboard", text: `${plain(h.keys)}: ${h.text}` });
  return sections;
}

/** The help text of every `dp` command (the root and each sub-command, nested ones with their full path), at a fixed width. */
export function cliHelpOf(root: Command = program()): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const walk = (cmd: Command, trail: string[]) => {
    cmd.configureHelp({ helpWidth: 100 });
    out.push({ path: trail.join(" "), text: cmd.helpInformation() });
    for (const sub of cmd.commands) walk(sub, [...trail, sub.name()]);
  };
  walk(root, ["dp"]);
  return out;
}

/** The repo root: two levels up from src/assistant/ and from dist/assistant/. */
export function repoRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
}

/** Reads the repo files of the corpus from a repo root. */
export function repoReader(root: string): (relPath: string) => string | null {
  return (rel) => {
    try {
      return fs.readFileSync(path.join(root, rel), "utf8");
    } catch {
      return null;
    }
  };
}

/** The corpus as the repo files give it now (the CLI help from the real program). */
export function buildRepoCorpus(root: string = repoRoot()): HelpSection[] {
  return buildCorpus(repoReader(root), cliHelpOf());
}

/** Compiled: the corpus written at build time. From source: built in memory. */
export function loadCorpus(): HelpSection[] {
  const here = fileURLToPath(import.meta.url);
  if (here.endsWith(".js")) {
    const file = path.join(repoRoot(), "dist", "help", "corpus.json");
    return (JSON.parse(fs.readFileSync(file, "utf8")) as { sections: HelpSection[] }).sections;
  }
  return buildRepoCorpus();
}

const CHANGELOG = "docs/CHANGELOG.md";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The heading of a version in the changelog, "[1.2.3] - January - 05 - 2027": the version, and the day when it is written like that. Or null. */
function versionHeading(heading: string): { version: string; date: string | null } | null {
  const [, version, rest = ""] = /^\[(\d+\.\d+\.\d+[^\]]*)\](.*)$/.exec(heading) ?? [];
  if (!version) return null;
  const [, month = "", day = "", year = ""] = /^ - ([A-Za-z]+) - (\d{1,2}) - (\d{4})$/.exec(rest) ?? [];
  const m = MONTHS.indexOf(month) + 1;
  return { version, date: m > 0 ? `${year}-${String(m).padStart(2, "0")}-${day.padStart(2, "0")}` : null };
}

/**
 * What the changelog says of `version`, or of its newest version when it says nothing of that one (a build between two releases); null when
 * the corpus has no version at all. The corpus cuts the changelog at every heading, so a version is an empty section and its "Added",
 * "Fixed" and so on are the ones behind it, up to the next version: they are put together again here. Pure.
 */
export function newsOf(corpus: readonly HelpSection[], version: string): HelpNewsResponse | null {
  const sections = corpus.filter((s) => s.file === CHANGELOG);
  const versions = sections.flatMap((s, i) => {
    const v = versionHeading(s.heading);
    return v ? [{ ...v, at: i }] : [];
  });
  const found = Math.max(
    versions.findIndex((v) => v.version === version),
    0,
  );
  const shown = versions[found];
  if (!shown) return null;
  const below = sections.slice(shown.at + 1, versions[found + 1]?.at);
  const text = [sections[shown.at]!.text, ...below.map((s) => `### ${s.heading}\n${s.text}`)].filter(Boolean).join("\n\n");
  return { version: shown.version, date: shown.date, text };
}

/** Ranks sections for a query (the heading counts three times as much as the body). */
export function searchHelp(corpus: HelpSection[], query: string, limit = 10): { section: HelpSection; score: number }[] {
  const index: WordIndex = buildIndex(
    corpus.map((s) => ({
      id: s.id,
      fields: [
        { name: "heading", text: s.heading, weight: 3 },
        { name: "text", text: s.text },
      ],
    })),
  );
  const byId = new Map(corpus.map((s) => [s.id, s]));
  return search(index, query, { limit }).map((h) => ({ section: byId.get(h.id)!, score: h.score }));
}
