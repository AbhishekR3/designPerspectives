/**
 * The deterministic scan behind the import (Stage B, COD-02): what a code folder shows about its own
 * architecture, with no model and no network. `scanRepo` walks the code through a `CodeSource` only
 * (so it stays inside the code root and resolves symlinks). Of the hidden paths (SEC-02) it reads
 * `.github/CODEOWNERS` and the files whose name is on dp's built-in list, such as `.env.example`, and
 * nothing else in a dot folder. It writes down facts, each with a file path, per C4 level:
 *
 * - C1: `service-dependency` (a dependency in a manifest that is in the known-services list), `service-host` /
 *   `external-host` (a host in a URL of a configuration sample), `env-var` (a variable NAME in a sample or
 *   a compose `environment:`), `webhook-route` (a path string with "webhook", not in a comment), `codeowner`.
 * - C2: `dockerfile`, `compose-service`, `datastore` and `queue` (compose services whose image is a known
 *   infrastructure product), `k8s-workload`, `package-entry` (a package.json with something to start, or a Java module that is a war, names a
 *   main class or has an entry point: manifests.ts), `python-script`, `serverless-function`.
 * - C3: `component-dir` (a folder under a container's source root with enough source files, at most
 *   `componentDepth` folders deep; a folder that only leads to one other folder is not counted), but none whose name says it
 *   holds tests, docs or the like (COMPONENT_SKIP_DIRS; listed in `skippedComponents`, below no container too); the import
 *   edges between those folders are in `imports`, found by pattern (importReader.ts). An import that several
 *   files match gives no edge and is listed in `ambiguous`.
 * - C4: `source-file` (every source file; mapped to a component by path prefix later).
 *
 * Beside the facts stand the lists the guided interview reads (Wave 15a, `EvidenceAdditions`): packages no known service matches,
 * what compose services start and name each other, what a Kubernetes workload runs, who owns what, what manifests and READMEs
 * say, what was left out, and the imports of files that lie in no component folder. They are no facts because every C2 and C3
 * fact is a candidate.
 *
 * Readers are narrow, line-level readers (no YAML or TOML library). What a reader cannot parse is listed in
 * `notParsed`, never guessed. Secret VALUES never enter the evidence: only variable names and host names. A text that is kept
 * (an image, a script, a description) is checked for secrets as a whole before it is cut, and an address is never kept.
 * The result is deterministic: sorted, POSIX paths relative to the code root, no timestamps.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MAX_BYTES, SKIP_DIRS, type CodeSource } from "../core/codeFiles.js";
import { READER_VERSION } from "../core/codePatterns.js";
import { entryPointIn, IMPORT_CHARS_MAX, isTestFile } from "../core/codeReader.js";
import { maskCode } from "../core/codeMask.js";
import { isCodeFile, languageOf, packOf } from "../core/fileTypes.js";
import { ImportReader, readsImports } from "../core/importReader.js";
import { ModelError } from "../core/modelEdits.js";
import { secretIn } from "../assistant/redact.js";
import { atomicWrite, isHidden, isObj, ONE_LINE_BAD, stableJson, terminalLine, trimSlashes, withRealpathMemo } from "../core/util.js";
import { isSecretName, SECRET_FIELD } from "../shared/secretFields.js";
import {
  AMBIGUOUS_MAX,
  type AmbiguousImport,
  type ComposeLink,
  type ComposePart,
  type EvidenceAdditions,
  type ImportLineExample,
  type OwnerRule,
  type ReadmeText,
  type ScanEcosystem,
  type ScanFact,
  type ScanInputs,
  type ScanLevel,
  type ScanLimit,
  type ScanPackage,
  type ScanWorkload,
  type SkippedFolder,
  type UnknownDependency,
} from "../shared/types.js";
import { COMPONENT_DEPTH_MAX, importDir, leavesProject, type Intake } from "./intake.js";
import { compileGlob, globCouldMatchUnder, globMatches } from "./globs.js";
import { imageName, INFRA_CATEGORIES, isDevOnlyImage, matchService, normalisePypi, type KnownService, type ServiceKind } from "./knownServices.js";
import { isOwner, OWNER_PATTERN_MAX, readOwnerRules } from "./ownerRules.js";
import {
  catalogDeps,
  composerPackage,
  containerDetail,
  goModule,
  isDevGroup,
  javaModules,
  jsonPackage,
  moduleEntries,
  moduleName,
  moduleOf,
  readCargo,
  readComposerJson,
  readDotnetProject,
  readGemfile,
  readGradleBuild,
  readPom,
  readReadme,
  readRootProjectName,
  readVersionCatalog,
  tomlPackage,
  type CatalogRef,
  type EntryHit,
  type ManifestDep,
  type PackageText,
} from "./manifests.js";

const posix = path.posix;

export type Level = ScanLevel;
export const LEVELS: Level[] = ["c1", "c2", "c3", "c4"];

export type Fact = ScanFact;
export type Limit = ScanLimit;

/** The parts of `EvidenceAdditions` are optional in the file: older evidence has none. Read them through `additionsOf`. */
export interface Evidence extends Partial<EvidenceAdditions> {
  schemaVersion: 2;
  /** The version of the patterns and the component folder rule that made it (READER_VERSION). */
  reader: number;
  codeRoot: ".";
  facts: Fact[];
  files: {
    total: number;
    byLanguage: Record<string, number>;
    /** Source files in languages whose imports are not read, by language. */
    notAnalysable: Record<string, number>;
    binary: number;
    /** Folders and files left out by a rule (the rule is the reason). */
    skipped: { path: string; reason: string }[];
    /** Size in bytes of the non-source files that were read (manifests, samples, compose, markdown). Source file sizes are in the `source-file` facts. */
    sizes: [string, number][];
  };
  /** [from folder, to folder, number of file imports] between component folders. */
  imports: [string, string, number][];
  /** Imports in component folders that match several files, so no edge is counted: how many, and the first ones by file and line. */
  ambiguous: { count: number; imports: AmbiguousImport[] };
  notParsed: { path: string; reason: string }[];
  limits: Limit[];
}

/** Why a place of the code folder was not listed, as `notParsed` says it: its files are not in the scan. */
const NOT_LISTED = "the folder could not be listed";
const NOT_READABLE = "not readable: a link that leaves the code folder, a broken link or a protected path";
const NOT_READ = "could not be read";
const UNSCANNED: readonly string[] = [NOT_LISTED, NOT_READABLE, NOT_READ];

/**
 * The places of the code folder whose files the scan does not know: too deep, not readable, or closed by the intake when it ran. A
 * path "." stands for all of it. The folders dp never scans (`SKIP_DIRS` and the like) are not among them.
 */
export function unscannedPlaces(e: Evidence): string[] {
  return [
    ...e.limits.filter((l) => l.kind === "max-depth").map((l) => l.path ?? "."),
    ...e.notParsed.filter((n) => UNSCANNED.includes(n.reason)).map((n) => n.path),
    ...e.files.skipped.filter((s) => /^(mustNotOpen|scope\.exclude)/.test(s.reason)).map((s) => s.path),
  ];
}

export interface ScanOptions {
  /** Source roots of accepted containers (relative to the code root, "" for all of it); used for the components instead of the roots the scan found. */
  containerRoots?: string[];
  /**
   * The code paths of each accepted container (`containerRoots` holds them all, too): the files of one can lie under several
   * roots, and `fileImports` tells only of imports inside one container. A tie goes to the first. Left out: each root is a
   * container of its own.
   */
  containers?: string[][];
  /** Folders a person added back to the components although their name is on the skip list ("about:folders" in the interview). */
  addBack?: string[];
  /**
   * Whether a path is in the project's own folders (`ownFolderTest` in src/assistant/fileGate.ts: the model folder and BMO's
   * hand-off, as given or once links are resolved). Such a path is skipped, after the folder names skipped anyway (so the
   * model folder itself is still an "ignored folder"): a link under another name into them is not walked.
   */
  own?: (rel: string) => boolean;
}

// ---------------------------------------------------------------- languages

/** Types whose bytes are no text. */
export const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".svgz",
  ".pdf",
  ".zip",
  ".gz",
  ".tgz",
  ".tar",
  ".7z",
  ".jar",
  ".war",
  ".class",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".bin",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".mp3",
  ".mp4",
  ".mov",
  ".avi",
  ".wav",
  ".pyc",
  ".wasm",
  ".sqlite",
  ".db",
]);

const EXTRA_SKIP_DIRS = new Set(["architecture", "traces", "static", "coverage", "target", "vendor", "out"]);

/**
 * Folders that are no component, by name (lower case) and only below a container root. They are walked all the same: a
 * dependency of the tests or a compose file under `docs/` still counts as evidence.
 */
export const COMPONENT_SKIP_DIRS: ReadonlySet<string> = new Set([
  "test",
  "tests",
  "__tests__",
  "spec",
  "docs",
  "doc",
  "examples",
  "example",
  "script",
  "scripts",
  "migration",
  "migrations",
  "fixture",
  "fixtures",
  "__fixtures__",
  "generated",
  "third_party",
  "third-party",
  "thirdparty",
]);
/** `com/example/shop` is a package name, no example. */
const PACKAGE_STARTS = new Set(["com", "org", "net", "io"]);
/** How a `notParsed` reason starts when it is about the imports of a source file. */
export const IMPORTS_NOT_READ = "imports not read: ";
/** What the `detail` of a `source-file` fact says: the size (null when it gives none) and the language ID ("" when it gives none). */
export function sourceDetail(detail: string | undefined): { bytes: number | null; language: string } {
  const [, bytes, language = ""] = /^(\d+) bytes(?:; (.+))?/.exec(detail ?? "") ?? [];
  return { bytes: bytes === undefined ? null : Number(bytes), language };
}

/** The name of a folder itself, when that keeps it out of the components, or null. */
export function skippedName(folder: string): string | null {
  const name = posix.basename(folder);
  if (!COMPONENT_SKIP_DIRS.has(name.toLowerCase())) return null;
  return name.toLowerCase() === "example" && PACKAGE_STARTS.has(posix.basename(posix.dirname(folder))) ? null : name;
}

/** At most this many entries per list of `EvidenceAdditions`; a list that is cut says so in `limits`. */
const LIST_MAX = {
  unknownDependencies: 5_000,
  composeParts: 2_000,
  composeLinks: 5_000,
  ownerRules: 2_000,
  packages: 2_000,
  readmes: 500,
  skippedComponents: 1_000,
  fileImports: 5_000,
  workloads: 2_000,
} as const;
/** How a list is called in `limits`. */
const LIST_NAMES: Record<keyof typeof LIST_MAX, string> = {
  unknownDependencies: "packages dP does not know",
  composeParts: "compose services",
  composeLinks: "lines between compose services",
  ownerRules: "owner rules (the first ones)",
  packages: "package descriptions",
  readmes: "README files",
  skippedComponents: "folders left out by name",
  fileImports: "imports of files in no component folder",
  workloads: "Kubernetes workloads",
};

/** A file's language by the one table (fileTypes.ts), "dockerfile" or "other". */
const langOf = (name: string): string => languageOf(name) ?? (/^dockerfile/i.test(name) || /\.dockerfile$/i.test(name) ? "dockerfile" : "other");

/** The languages whose source files can make a Java module a container. */
const JVM_LANGS = new Set(["java", "kotlin", "scala"]);

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------- small text helpers

const unq = (v: string): string => v.trim().replace(/^(["'])(.*)\1$/, "$2");

/** `text` up to a comment that starts with `#` outside quotes. */
function stripComment(line: string): string {
  let q = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) {
      if (c === q) q = "";
    } else if (c === '"' || c === "'") q = c;
    else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]!))) return line.slice(0, i);
  }
  return line;
}

/** The line on which each string of a valid JSON text first appears, by the string as written, quotes included. One pass. */
function jsonStringLines(text: string): Map<string, number> {
  const out = new Map<string, number>();
  let line = 1;
  let counted = 0;
  for (const m of text.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"/g)) {
    if (out.has(m[0])) continue;
    for (; counted < m.index; counted++) if (text.charCodeAt(counted) === 10) line++;
    out.set(m[0], line);
  }
  return out;
}

/** The host of a URL value, or null: no credentials, no ports, only names with a dot that are not placeholders or addresses. */
export function hostOf(value: string): string | null {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@\s]*@)?([^/:?#\s]+)/i.exec(unq(value));
  if (!m) return null;
  const h = m[1]!.toLowerCase().replace(/\.$/, "");
  if (!h.includes(".") || /^[0-9.]+$/.test(h) || h === "localhost" || /(^|\.)example\.(com|org|net)$/.test(h) || h.endsWith(".localhost")) return null;
  if (!/^[a-z0-9.-]{1,253}$/.test(h)) return null;
  return h;
}

/** `text` on one line, without the characters a terminal acts on and those that turn text round. Not for a path: that has to name its file. */
const plainLine = (text: string): string => terminalLine(text).replace(/\s+/g, " ").trim();

/** What stands in a fact for a text that looks like it holds a secret. */
const NOT_KEPT = "(not kept)";
/** A text of the code folder as a fact may hold it: checked as a whole, then cut. */
const keptText = (text: string): string => (secretIn(text) === null ? plainLine(text).slice(0, 300) : NOT_KEPT);
/** The same for `module:function`: the ":" sets no value there, as it does in `token: abc123`. */
const keptTarget = (text: string): string => (/^[\w.-]{1,150}:[\w.-]{1,150}$/.test(text) && secretIn(text.replace(":", "\n")) === null ? text : keptText(text));
/**
 * A name a file gives, as a fact may hold it, or "": blank, too long (a card's ID holds it, so it could not be answered) or like
 * a secret. Never cut: two names would become one.
 */
function keptName(text: string): string {
  const name = plainLine(text);
  return name.length <= NAME_MAX && secretIn(name) === null ? name : "";
}
/** Why `keptName` has none, for `notParsed`. */
const NO_NAME = "is not listed: its name is blank, over 200 characters or looks like a secret";
/** Whether a compose `build:` is no plain path: a repository's address can carry a token. */
const isAddress = (build: string): boolean => build.includes("://") || build.includes("@") || secretIn(build) !== null;

/** `text` without its end, at most `max` characters: up to the end of a sentence when that keeps a third or more, else of a word. */
function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const start = text.slice(0, max + 1);
  const sentence = Math.max(...[". ", "! ", "? "].map((mark) => start.lastIndexOf(mark)));
  if (sentence >= max / 3) return start.slice(0, sentence + 1);
  const word = start.lastIndexOf(" ");
  return word > 0 ? start.slice(0, word) : start.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
}

/** A name or a description for a list of the evidence: on one line, or nothing when it is empty or looks like it holds a secret. */
function listedText(text: string | undefined, max: number): string | undefined {
  const line = plainLine(text ?? "");
  return line && secretIn(line) === null ? cutText(line, max) : undefined;
}

// ---------------------------------------------------------------- readers

interface Dep {
  name: string;
  line?: number;
  dev?: true;
}

/** What `service` keeps of a dependency no known service matches; `aside` as in `UnknownDependency`. */
type Aside = UnknownDependency["aside"];

/** Dependency names in a package.json, or null if it is not valid JSON. */
function readPackageJson(text: string): { name: string; deps: Dep[]; entry: string[]; said: PackageText } | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(data)) return null;
  const deps: Dep[] = [];
  const lines = jsonStringLines(text);
  for (const k of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    const o = data[k];
    const dev = k === "devDependencies" && { dev: true as const };
    if (isObj(o)) for (const name of Object.keys(o)) deps.push({ name, line: lines.get(JSON.stringify(name)), ...dev });
  }
  const entry: string[] = [];
  if (data.bin !== undefined && data.bin !== null && data.bin !== "") entry.push("bin");
  if (typeof data.main === "string" && data.main) entry.push(`main=${keptText(data.main)}`);
  const scripts = data.scripts;
  if (isObj(scripts) && typeof scripts.start === "string") entry.push("scripts.start");
  return { name: typeof data.name === "string" ? data.name : "", deps, entry, said: jsonPackage(data) };
}

function requirementName(spec: string): string | null {
  const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(spec);
  return m ? m[1]! : null;
}

function readRequirements(text: string): Dep[] {
  const out: Dep[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const hash = raw.search(/\s#/);
    const line = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
    if (!line || line.startsWith("#") || line.startsWith("-") || /^(git\+|https?:|\.|\/)/.test(line)) return;
    const name = requirementName(line);
    if (name) out.push({ name, line: i + 1 });
  });
  return out;
}

/** `s` without its `{...}` parts, each from a brace to the first closing brace after it. One pass. */
function withoutBraces(s: string): string {
  let out = "";
  let from = 0;
  for (;;) {
    const open = s.indexOf("{", from);
    const close = open < 0 ? -1 : s.indexOf("}", open + 1);
    if (close < 0) return out + s.slice(from);
    out += s.slice(from, open);
    from = close + 1;
  }
}

const quoted = (s: string): string[] => [...withoutBraces(s).matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? "");

/** Dependencies and scripts of a pyproject.toml by section and line (no TOML library); those of a group for development as dev. */
function readPyproject(text: string): { deps: Dep[]; scripts: { name: string; target: string; line: number }[]; dynamicDeps: boolean } {
  const deps: Dep[] = [];
  const scripts: { name: string; target: string; line: number }[] = [];
  let dynamicDeps = false;
  let section = "";
  let inArray = false;
  /** Of the array being read. */
  let dev: { dev?: true } = {};
  const devIf = (group: string): { dev?: true } => (isDevGroup(group) ? { dev: true } : {});
  const addSpecs = (line: string, n: number) => {
    for (const q of quoted(line)) {
      const name = requirementName(q);
      if (name) deps.push({ name, line: n, ...dev });
    }
  };
  text.split(/\r?\n/).forEach((raw, i) => {
    const n = i + 1;
    const line = stripComment(raw).trim();
    if (!line) return;
    const head = /^\[\[?([^\]]+)\]\]?$/.exec(line);
    if (!inArray && head) {
      section = head[1]!.replace(/\s+/g, "");
      return;
    }
    if (inArray) {
      addSpecs(line, n);
      if (line.replace(/"[^"]*"|'[^']*'/g, "").includes("]")) inArray = false;
      return;
    }
    const kv = /^("[^"]+"|'[^']+'|[A-Za-z0-9_.-]+)\s*=\s*(.*)$/.exec(line);
    if (!kv) return;
    const key = unq(kv[1]!);
    const rest = kv[2]!;
    const arrays = section === "project" ? key === "dependencies" : section === "project.optional-dependencies" || section === "dependency-groups";
    if (section === "project" && key === "dynamic" && /dependencies/.test(rest)) dynamicDeps = true;
    const poetry = /^tool\.poetry\.(?:group\.([^.]+)\.)?(dev-)?dependencies$/.exec(section);
    if (arrays && rest.startsWith("[")) {
      dev = section === "project" ? {} : devIf(key);
      addSpecs(rest, n);
      if (!rest.replace(/"[^"]*"|'[^']*'/g, "").includes("]")) inArray = true;
    } else if (poetry) {
      if (key !== "python" && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(key)) deps.push({ name: key, line: n, ...devIf(poetry[1] ?? poetry[2] ?? "") });
    } else if (section === "project.scripts" || section === "project.gui-scripts" || section === "tool.poetry.scripts") {
      scripts.push({ name: key, target: unq(rest), line: n });
    }
  });
  return { deps, scripts, dynamicDeps };
}

function readGoMod(text: string): (Dep & { indirect: boolean })[] {
  const out: (Dep & { indirect: boolean })[] = [];
  let block = false;
  text.split(/\r?\n/).forEach((raw, i) => {
    const indirect = /\/\/ {0,5}indirect(?!\w)/.test(raw);
    const line = raw.replace(/\/\/.*$/, "").trim();
    if (!line) return;
    if (block) {
      if (line === ")") block = false;
      else {
        const name = line.split(/\s+/)[0]!;
        if (name) out.push({ name, line: i + 1, indirect });
      }
      return;
    }
    if (/^require\s*\($/.test(line)) block = true;
    else {
      const m = /^require\s+(\S+)\s+\S+/.exec(line);
      if (m) out.push({ name: m[1]!, line: i + 1, indirect });
    }
  });
  return out;
}

interface Entry {
  indent: number;
  text: string;
  line: number;
}

function entriesOf(text: string): Entry[] {
  const out: Entry[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const t = stripComment(raw).trimEnd();
    if (!t.trim()) return;
    out.push({ indent: t.length - t.trimStart().length, text: t.trim(), line: i + 1 });
  });
  return out;
}

export interface ComposeService {
  name: string;
  line: number;
  image: string;
  build: string;
  ports: string[];
  dependsOn: string[];
  /** The line of each entry of `dependsOn`. */
  dependsOnAt: number[];
  profiles: string[];
  env: { name: string; value: string; line: number }[];
}

const ANCHOR = /(^|:\s+)[&*][A-Za-z_][\w-]*|^<<:|^-\s+\*[\w-]+/;
const flowList = (v: string): string[] | null => (/^\[.*\]$/.test(v) ? v.slice(1, -1).split(",").map(unq).filter(Boolean) : null);

/** Services of a compose file by indentation; `problem` when the shape is outside what the reader supports. */
export function readCompose(text: string): { services: ComposeService[]; problem?: string; notes: string[] } {
  const notes: string[] = [];
  if (/^[ ]*\t/m.test(text)) return { services: [], problem: "tab indentation", notes };
  const all = entriesOf(text);
  const start = all.findIndex((e) => e.indent === 0 && e.text === "services:");
  if (start < 0) return { services: [], problem: "no top-level services: section", notes };
  const block: Entry[] = [];
  for (let i = start + 1; i < all.length && all[i]!.indent > 0; i++) block.push(all[i]!);
  if (!block.length) return { services: [], problem: "services: is empty or not a block", notes };
  if (block.some((e) => ANCHOR.test(e.text))) return { services: [], problem: "uses YAML anchors, aliases or merge keys", notes };
  const s1 = block[0]!.indent;
  if (block.some((e) => e.indent < s1)) return { services: [], problem: "inconsistent indentation", notes };
  const services: ComposeService[] = [];
  let i = 0;
  while (i < block.length) {
    const head = block[i]!;
    const m = /^([A-Za-z0-9._-]+):$/.exec(head.text);
    if (head.indent !== s1 || !m) return { services: [], problem: `line ${head.line} is not a service name`, notes };
    let j = i + 1;
    while (j < block.length && block[j]!.indent > s1) j++;
    const body = block.slice(i + 1, j);
    const svc: ComposeService = { name: m[1]!, line: head.line, image: "", build: "", ports: [], dependsOn: [], dependsOnAt: [], profiles: [], env: [] };
    const s2 = body.length ? body[0]!.indent : 0;
    for (let k = 0; k < body.length; k++) {
      const e = body[k]!;
      if (e.indent !== s2) continue;
      const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(e.text);
      if (!kv) continue;
      let c = k + 1;
      while (c < body.length && body[c]!.indent > s2) c++;
      const kids = body.slice(k + 1, c);
      const key = kv[1]!;
      const value = kv[2]!.trim();
      const kidIndent = kids.length ? kids[0]!.indent : 0;
      const direct = kids.filter((x) => x.indent === kidIndent);
      if (key === "image") svc.image = unq(value);
      else if (key === "build") {
        if (value) svc.build = unq(value);
        else {
          const ctx = direct.map((x) => /^context:\s*(.+)$/.exec(x.text)).find(Boolean);
          if (ctx) svc.build = unq(ctx[1]!);
        }
      } else if (key === "ports") {
        svc.ports = flowList(value) ?? direct.filter((x) => x.text.startsWith("- ")).map((x) => unq(x.text.slice(2)));
      } else if (key === "depends_on") {
        const named =
          flowList(value)?.map((name) => ({ name, line: e.line })) ??
          direct.map((x) => ({ name: x.text.startsWith("- ") ? unq(x.text.slice(2)) : (/^([\w.-]+):/.exec(x.text)?.[1] ?? ""), line: x.line })).filter((x) => x.name);
        svc.dependsOn = named.map((x) => x.name);
        svc.dependsOnAt = named.map((x) => x.line);
      } else if (key === "profiles") {
        svc.profiles = flowList(value) ?? direct.filter((x) => x.text.startsWith("- ")).map((x) => unq(x.text.slice(2)));
      } else if (key === "environment") {
        if (value.startsWith("{")) notes.push(`${svc.name}: environment given as a flow map, not read`);
        for (const x of direct) {
          const item = x.text.startsWith("- ") ? x.text.slice(2) : x.text;
          const em = x.text.startsWith("- ") ? /^([A-Za-z_][A-Za-z0-9_]*)(?:=(.*))?$/.exec(item) : /^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(item);
          if (em) svc.env.push({ name: em[1]!, value: unq(em[2] ?? ""), line: x.line });
        }
      }
    }
    services.push(svc);
    i = j;
  }
  return { services, notes };
}

const DEV_PROFILES = new Set(["dev", "development", "debug", "test", "tests", "tools", "local"]);
const DEV_FILES = new Set(["dev", "development", "test", "tests", "local", "override"]);

/**
 * Why a compose service looks like a local test tool: by its image, by profiles that are all for development, or by the name of
 * its file (`compose.dev.yml`). A known database, cache or queue is none by the last two: that a developer starts it from
 * such a file says that the system uses one.
 */
function devOnlyWhy(service: ComposeService, file: string, infrastructure: boolean): ComposePart["devOnly"] {
  if (service.image && isDevOnlyImage(imageName(service.image))) return "image";
  if (infrastructure) return undefined;
  if (service.profiles.length && service.profiles.every((p) => DEV_PROFILES.has(p.toLowerCase()))) return "profile";
  return posix
    .basename(file)
    .toLowerCase()
    .split(/[^a-z]+/)
    .some((w) => DEV_FILES.has(w))
    ? "file"
    : undefined;
}

/** An image without its tag; one whose variables would be cut apart by that stays whole. */
function plainImage(image: string): string {
  const name = imageName(image);
  return name.split("{").length === name.split("}").length ? name : image.trim().toLowerCase();
}

/** `scheme://[credentials@]host...`, also behind `jdbc:`. */
const ADDRESS = /^(?:[a-z][a-z0-9+.-]{0,30}:)?([a-z][a-z0-9+.-]{0,30}):\/\/(?:[^/?#\s]*@)?([^/:?#@\s]+)/i;
const HOST_PORT = /^([A-Za-z0-9][A-Za-z0-9._-]{0,200}):\d{1,5}(?:[/?]|$)/;
/** Variable names that say their value is a host, so a word alone can be one. */
const HOST_NAME = /(?:HOST|URL|ADDR|SERVER)$/i;

/**
 * The services of the same file that a variable's value leads to, with the scheme of the address. The value itself goes no
 * further: a password that is also a service's name must not draw a line, so a word alone counts only where the variable's name
 * asks for a host, and never where it asks for a secret.
 */
function servicesNamed(variable: string, value: string, services: ReadonlySet<string>): { to: string; scheme?: string }[] {
  const out = new Map<string, { to: string; scheme?: string }>();
  let scheme: string | undefined;
  for (const part of value.split(",")) {
    const text = part.trim();
    const address = ADDRESS.exec(text);
    if (address) scheme = address[1]!.toLowerCase();
    const word = HOST_NAME.test(variable) && !isSecretName(variable) ? text : undefined;
    const to = address?.[2] ?? HOST_PORT.exec(text)?.[1] ?? word;
    // "mongodb://a:1,b:2": the scheme holds for the whole list.
    if (to && services.has(to) && !out.has(to)) out.set(to, { to, ...(scheme && { scheme }) });
  }
  return [...out.values()];
}

/** Which services of a compose file name each other, each pair once for `depends_on` and once for a variable. */
function composeLinksOf(file: string, services: readonly ComposeService[]): ComposeLink[] {
  const names = new Set(services.map((s) => s.name));
  const out = new Map<string, ComposeLink>();
  const link = (l: ComposeLink) => {
    const key = `${l.from}\u0000${l.to}\u0000${l.variable ?? ""}`;
    if (l.from !== l.to && names.has(l.to) && !out.has(key)) out.set(key, l);
  };
  for (const s of services) {
    s.dependsOn.forEach((to, i) => link({ path: file, line: s.dependsOnAt[i]!, from: s.name, to, by: "depends_on" }));
    for (const e of s.env)
      for (const found of servicesNamed(e.name, e.value, names))
        link({ path: file, line: e.line, from: s.name, to: found.to, by: "env", variable: e.name, ...(found.scheme && { scheme: found.scheme }) });
  }
  return [...out.values()];
}

/**
 * The image a workload runs, as its file has it, or "": that of the container with the workload's own name, else of the first
 * one, which is the one Kubernetes itself takes when nobody says which. Never that of an init container, and nothing that a
 * template or an alias fills in.
 */
function workloadImage(doc: string, workload: string): string {
  const all = entriesOf(doc).filter((e) => !e.text.startsWith("{{"));
  const key = all.findIndex((e) => e.text === "containers:");
  const list = key < 0 ? [] : all.slice(key + 1);
  const indent = list[0]?.indent ?? 0;
  const containers: { name: string; image: string }[] = [];
  let column = -1; // of the keys of the container being read
  for (const e of list) {
    const mark = e.indent === indent ? (/^-(?:\s+|$)/.exec(e.text)?.[0].length ?? 0) : 0;
    if (e.indent < indent || (e.indent === indent && !mark)) break;
    const at = e.indent + mark;
    if (mark) containers.push({ name: "", image: "" });
    if (mark || column < 0) column = e.text.length > mark ? at : -1;
    const said = at === column ? /^(name|image):\s+([^\s*&{][^\s{]*)$/.exec(e.text.slice(mark)) : null;
    if (said) containers[containers.length - 1]![said[1] as "name" | "image"] = unq(said[2]!);
  }
  return (containers.find((c) => c.name === workload) ?? containers[0])?.image ?? "";
}

/** Kubernetes workloads (Deployment, StatefulSet, CronJob) by line pattern: [kind, name, line, image]. */
function readKubernetes(text: string): { workloads: [string, string, number, string][]; unnamed: number } | null {
  if (!/^apiVersion:/m.test(text) || !/^kind:/m.test(text)) return null;
  const workloads: [string, string, number, string][] = [];
  let unnamed = 0;
  let offset = 0;
  for (const doc of text.split(/^---[ \t]*$/m)) {
    const kind = /^kind:\s*(\S+)/m.exec(doc);
    const docLine = (needle: RegExpExecArray) => offset + doc.slice(0, needle.index).split("\n").length;
    if (kind && ["Deployment", "StatefulSet", "CronJob"].includes(kind[1]!)) {
      const lines = doc.split("\n");
      const mi = lines.findIndex((l) => /^metadata:\s*$/.test(l));
      let name = "";
      if (mi >= 0) {
        let base = -1;
        for (let k = mi + 1; k < lines.length; k++) {
          const l = lines[k]!;
          if (!l.trim() || l.trim().startsWith("#")) continue;
          const ind = l.length - l.trimStart().length;
          if (ind === 0) break;
          if (base < 0) base = ind;
          const nm = ind === base ? /^\s*name:\s*(\S+)/.exec(l) : null;
          if (nm) {
            name = unq(nm[1]!);
            break;
          }
        }
      }
      if (name && !name.includes("{{")) workloads.push([kind[1]!, name, docLine(kind), workloadImage(doc, name)]);
      else unnamed++;
    }
    offset += doc.split("\n").length - 1;
  }
  return { workloads, unnamed };
}

/** Function names of a serverless.yml: [name, handler, line], or null when `functions:` is missing or comes from elsewhere. */
function readServerless(text: string): [string, string, number][] | null {
  const all = entriesOf(text);
  const at = all.findIndex((e) => e.indent === 0 && /^functions:\s*$/.test(e.text));
  if (at < 0) return null;
  const block: Entry[] = [];
  for (let i = at + 1; i < all.length && all[i]!.indent > 0; i++) block.push(all[i]!);
  if (!block.length) return [];
  const s1 = block[0]!.indent;
  const out: [string, string, number][] = [];
  block.forEach((e, k) => {
    if (e.indent !== s1) return;
    const m = /^([A-Za-z0-9_.-]+):$/.exec(e.text);
    if (!m) return;
    let handler = "";
    for (let c = k + 1; c < block.length && block[c]!.indent > s1; c++) {
      const h = /^handler:\s*(\S+)/.exec(block[c]!.text);
      if (h) {
        handler = unq(h[1]!);
        break;
      }
    }
    out.push([m[1]!, handler, e.line]);
  });
  return out;
}

function readDockerfile(text: string): { from: string; expose: string[] } {
  let from = "";
  const expose: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    const f = /^FROM\s+(?:--\S+\s+)*(\S+)/i.exec(l);
    if (f) from = f[1]!;
    const x = /^EXPOSE\s+(.+)$/i.exec(l);
    if (x) expose.push(...x[1]!.split(/\s+/));
  }
  return { from, expose };
}

/** Variable NAMES and URL hosts of a `.env`-style sample; values are read only to find a host and are dropped. */
function readEnvSample(text: string): { name: string; host: string | null; line: number }[] {
  const out: { name: string; host: string | null; line: number }[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(raw);
    if (m) out.push({ name: m[1]!, host: hostOf(m[2]!), line: i + 1 });
  });
  return out;
}

function readCodeowners(text: string): { owner: string; pattern: string; line: number }[] {
  const out: { owner: string; pattern: string; line: number }[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const hash = raw.search(/\s#/);
    const l = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
    if (!l || l.startsWith("#")) return;
    const [pattern, ...owners] = l.split(/\s+/);
    for (const o of owners) if (isOwner(o)) out.push({ owner: o, pattern: pattern!, line: i + 1 });
  });
  return out;
}

/** A quoted path with "webhook" in it. The runs are bounded: a route longer than 200 characters is not kept anyway. */
const WEBHOOK = /(["'`])([A-Za-z0-9_\-./:{}$<>*]{0,200}webhook[A-Za-z0-9_\-./:{}$<>*?=&%]{0,300})\1/gi;

/**
 * Whether a path may be the address of a route. A file ("./webhooks/stripe", "src/webhooks.ts") and a package
 * ("github.com/acme/webhooks") have a dot at their start or their end, and a colon inside a word is a label
 * ("routes.ts:/webhooks"), not a parameter ("/webhooks/:id", "{id:int}", "<int:id>"). One that starts with a slash is only held
 * to the colon.
 */
function isRoute(route: string): boolean {
  if (/[^/]:/.test(route.replace(/\{[^{}]*\}|<[^<>]*>/g, "x"))) return false;
  if (route.startsWith("/")) return true;
  const [first, last] = [route.slice(0, route.indexOf("/")), route.slice(route.lastIndexOf("/") + 1)];
  return !first.includes(".") && !last.includes(".");
}

/**
 * Which offsets of a code file are in a comment, by the marks of its language's pack. A comment becomes spaces when masked, while
 * the marks of a string stay and its content becomes dots. None, where dp cannot mask the text.
 */
function commentsOf(rel: string, text: string): (at: number) => boolean {
  const rules = packOf(rel)?.mask;
  const masked = rules && maskCode(rules, text)?.text;
  if (!masked) return () => false;
  // Where code stands between marks in a page, the rest of the page is masked like a comment and is none.
  const page = rules.codeBetween && maskCode({ codeBetween: rules.codeBetween }, text)?.text;
  return (at) => masked[at] === " " && page?.[at] !== " ";
}

/** The webhook addresses in the strings of a code file. One in a comment is an example, or a route that is gone. */
function webhookRoutes(rel: string, text: string): { route: string; line: number }[] {
  const out: { route: string; line: number }[] = [];
  let commented: ((at: number) => boolean) | null = null;
  let start = 0;
  text.split("\n").forEach((l, i) => {
    const from = start;
    start += l.length + 1;
    if (!/webhook/i.test(l)) return;
    for (const m of l.matchAll(WEBHOOK)) {
      const route = m[2]!.split(/[?#]/)[0]!;
      if (!route.includes("/") || route.includes("://") || route.length > 200 || !isRoute(route)) continue;
      if (/\b(from|import|require)\s?\(?\s?$/.test(l.slice(Math.max(0, m.index - 12), m.index))) continue;
      // Only a file with an address is masked.
      commented ??= commentsOf(rel, text);
      if (!commented(from + m.index)) out.push({ route, line: i + 1 });
    }
  });
  return out;
}

// ---------------------------------------------------------------- the scan

const isEnvSample = (name: string): boolean => /env/i.test(name) && /(example|sample|template)/i.test(name) && !isCodeFile(name) && !["markdown", "json"].includes(langOf(name));
const isDockerfile = (name: string): boolean => /^dockerfile(\.|$)/i.test(name) || /\.dockerfile$/i.test(name);
const isCompose = (name: string): boolean => /^(docker-)?compose([.-][\w.-]+)?\.ya?ml$/i.test(name);
const isRequirements = (rel: string): boolean => /^requirements[\w.-]*\.txt$/i.test(posix.basename(rel)) || (posix.basename(posix.dirname(rel)) === "requirements" && rel.endsWith(".txt"));
const dirOf = (rel: string): string => (posix.dirname(rel) === "." ? "" : posix.dirname(rel));

/** Resolve a path written in a file at `from` (e.g. a compose build context) to a folder below the code root, or null. */
function resolveDir(from: string, ref: string): string | null {
  if (!ref || ref.includes("${") || /^[a-z]+:/i.test(ref) || ref.startsWith("/")) return null;
  const p = posix.normalize(posix.join(from || ".", ref));
  if (p.startsWith("..")) return null;
  return p === "." ? "" : p;
}

/** What a package's name in the lists of the evidence may look like. */
const PACKAGE_NAME = /^[@A-Za-z0-9][\w@/.:+~-]{0,199}$/;
/** The most a description or a README text of the evidence holds. */
const TEXT_MAX = 300;
/** The most a name from a file has: such a name is part of a fact's and a card's ID (`INTERVIEW_LIMITS.cardId`). */
const NAME_MAX = 200;
const REASON_MAX = 500;

/** A package's name as its registry compares it. */
const sameName = (ecosystem: ScanEcosystem, name: string): string => (ecosystem === "pypi" ? normalisePypi(name) : ecosystem === "nuget" || ecosystem === "composer" ? name.toLowerCase() : name);

/** `f` with each answer kept. */
function keep<T>(f: (key: string) => T): (key: string) => T {
  const kept = new Map<string, T>();
  return (key) => {
    if (kept.has(key)) return kept.get(key)!;
    const value = f(key);
    kept.set(key, value);
    return value;
  };
}

export function scanRepo(code: CodeSource, intake: Intake, options: ScanOptions = {}): Evidence {
  const st = intake.settings;
  const extra: KnownService[] = intake.services;
  const facts = new Map<string, Fact>();
  const notParsed: { path: string; reason: string }[] = [];
  const skipped: { path: string; reason: string }[] = [];
  const sizes: [string, number][] = [];
  const limitCounts = new Map<string, number>();
  const limits: Limit[] = [];
  let binary = 0;

  const limit = (kind: string, p: string | undefined, detail: string) => {
    const n = (limitCounts.get(kind) ?? 0) + 1;
    limitCounts.set(kind, n);
    if (n <= 100) limits.push(p === undefined ? { kind, detail } : { kind, path: p, detail });
  };
  const add = (f: Omit<Fact, "id">) => {
    const id = `${f.kind}:${f.path}:${f.name}`;
    const prev = facts.get(id);
    if (prev && (prev.line ?? 0) <= (f.line ?? 0)) return;
    const out: Fact = { id, level: f.level, kind: f.kind, name: f.name, path: f.path };
    if (f.line !== undefined) out.line = f.line;
    if (f.detail) out.detail = f.detail;
    if (f.system) out.system = f.system;
    facts.set(id, out);
  };

  /** What the caller gave, as folders: "" is the code folder. */
  const asFolder = (p: string): string => (p === "." ? "" : trimSlashes(p));
  const asListed = (folder: string): string => folder || ".";
  const addBack = (options.addBack ?? []).map(asFolder);

  if (!code.hasRoot) {
    return {
      schemaVersion: 2,
      reader: READER_VERSION,
      codeRoot: ".",
      facts: [],
      files: { total: 0, byLanguage: {}, notAnalysable: {}, binary: 0, skipped: [], sizes: [] },
      imports: [],
      ambiguous: { count: 0, imports: [] },
      notParsed: [{ path: ".", reason: "there is no code folder to read" }],
      limits: [],
      ...additionsOf({ inputs: scanInputs(intake, [], addBack.map(asListed)) }),
    };
  }

  // ---- walk
  const exclude = [...intake.scope.exclude].map((g) => ["scope.exclude", compileGlob(g)] as const);
  const never = intake.mustNotOpen.map((g) => ["mustNotOpen", compileGlob(g)] as const);
  const include = intake.scope.include.map((g) => compileGlob(g));
  const files: string[] = [];
  let stopped = false;

  const walk = (dir: string, depth: number): void => {
    if (stopped) return;
    let list: ReturnType<CodeSource["list"]>;
    try {
      list = [...code.list(dir)].sort((a, b) => cmp(a.name, b.name));
    } catch {
      notParsed.push({ path: dir || ".", reason: NOT_LISTED });
      return;
    }
    for (const e of list) {
      if (stopped) return;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      // Of a dot folder, only the owners file is read: nothing else in it is walked, counted or listed.
      if (isHidden(e.type === "dir" ? rel : dir) && rel !== ".github" && rel !== ".github/CODEOWNERS") continue;
      if (e.type === "dir" && (SKIP_DIRS.has(e.name) || EXTRA_SKIP_DIRS.has(e.name))) {
        skipped.push({ path: rel, reason: "ignored folder" });
        continue;
      }
      if (options.own?.(rel)) {
        skipped.push({ path: rel, reason: "the project's own folders" });
        continue;
      }
      const hit = [...never, ...exclude].find(([, g]) => globMatches(g, rel));
      if (hit) {
        skipped.push({ path: rel, reason: hit[0] });
        continue;
      }
      if (include.length && !include.some((g) => globMatches(g, rel) || (e.type === "dir" && globCouldMatchUnder(g, rel)))) continue;
      // `kind` resolves symlinks and refuses what leaves the code root, so a link to the outside is neither listed nor followed.
      const kind = code.kind(rel);
      if (kind === null) {
        notParsed.push({ path: rel, reason: NOT_READABLE });
        continue;
      }
      // A link into a place the intake closes opens nothing: the rules hold for where it really is.
      const real = code.resolved?.(rel);
      if (real !== undefined && real !== null && real !== rel) {
        const viaLink = [...never, ...exclude].find(([, g]) => globMatches(g, real));
        if (viaLink) {
          skipped.push({ path: rel, reason: `${viaLink[0]} (a link to ${real})` });
          continue;
        }
      }
      if (kind === "dir") {
        if (depth + 1 > st.maxDepth) limit("max-depth", rel, `not entered: deeper than ${st.maxDepth} folders`);
        else walk(rel, depth + 1);
      } else if (files.length >= st.maxFiles) {
        limit("max-files", undefined, `stopped after ${st.maxFiles} files; the rest of the tree was not scanned`);
        stopped = true;
      } else files.push(rel);
    }
  };
  // Each entry's real path is asked for more than once; a read of a file resolves its path again.
  withRealpathMemo(() => walk("", 0));

  // ---- read helpers
  type Read = { text: string; bytes: number } | { big: number } | null;
  const read = (rel: string, parse: boolean): Read => {
    const text = code.read(rel);
    if (text === null) {
      notParsed.push({ path: rel, reason: NOT_READ });
      return null;
    }
    if (text.slice(0, 8192).includes("\u0000")) {
      binary++;
      return null;
    }
    const bytes = Buffer.byteLength(text, "utf-8");
    // A source gives at most MAX_BYTES characters of a file, and a file that is not UTF-8 has more bytes as text than on the
    // disk: only the source knows the size of these. It is asked no sooner, because a git version starts git for each answer.
    const cut = text.length >= MAX_BYTES;
    const size = parse && (cut || bytes > st.maxFileBytes) ? (code.sizeOf?.(rel) ?? null) : bytes;
    if (parse && (size ?? bytes) > st.maxFileBytes) {
      limit("file-too-large", rel, `${size ?? (cut ? `more than ${MAX_BYTES.toLocaleString("en-US")}` : bytes)} bytes is over ${st.maxFileBytes}: not parsed`);
      return { big: bytes };
    }
    return { text, bytes };
  };
  // Some reasons name what a file holds.
  const bad = (rel: string, reason: string) => notParsed.push({ path: rel, reason: cutText(plainLine(reason), REASON_MAX) });
  /** The packages no known service matches, by ecosystem and name. */
  const unknown = new Map<string, UnknownDependency & { manifests: Set<string> }>();
  const unknownDependency = (ecosystem: ScanEcosystem, d: Dep, rel: string, aside: Aside) => {
    const key = `${ecosystem}\u0000${sameName(ecosystem, d.name)}`;
    const known = unknown.get(key);
    if (!known) return void unknown.set(key, { ecosystem, name: d.name, path: rel, line: d.line, aside, manifests: new Set([rel]) });
    known.manifests.add(rel);
    // Used normally anywhere: no longer set aside.
    if (!aside) known.aside = undefined;
    if ((cmp(rel, known.path) || (d.line ?? 0) - (known.line ?? 0)) < 0) Object.assign(known, { name: d.name, path: rel, line: d.line });
  };
  const service = (kind: Exclude<ServiceKind, "image" | "host">, d: Dep, rel: string, aside: Aside = d.dev && "dev") => {
    const svc = matchService(kind, d.name, extra);
    if (!svc) unknownDependency(kind, d, rel, aside);
    else add({ level: "c1", kind: "service-dependency", name: keptName(d.name) || svc.system, path: rel, line: d.line, detail: `${svc.category}; ${kind} dependency`, system: svc.system });
  };

  // ---- what the interview reads
  const composeParts: ComposePart[] = [];
  const composeLinks: ComposeLink[] = [];
  const workloads: ScanWorkload[] = [];
  const packages: ScanPackage[] = [];
  const readmes: ReadmeText[] = [];
  let ownerRules: OwnerRule[] = [];
  /** The one file whose rules count, as at the hosts. */
  const ownersPath = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"].find((p) => files.includes(p));
  /** The names of the code folder's own packages as a dependency gives them (`sameName`), by ecosystem. */
  const own = new Map<ScanEcosystem, Set<string>>();
  /** `as`: the name a dependency would give, when it is another one than the manifest's. */
  const packageAt = (path: string, ecosystem: ScanEcosystem, said: PackageText, as = said.name) => {
    if (as) own.set(ecosystem, (own.get(ecosystem) ?? new Set()).add(sameName(ecosystem, as)));
    const name = keptName(said.name ?? "");
    const description = listedText(said.description, TEXT_MAX);
    if (name || description) packages.push({ path, ecosystem, ...(name && { name }), ...(description && { description }) });
  };

  const byLanguage: Record<string, number> = {};
  const notAnalysable: Record<string, number> = {};
  const sources: { rel: string; bytes: number; lang: string; parsed: boolean; build: boolean }[] = [];
  const roots = new Set<string>();

  // ---- the manifests of the JVM, Rust, Ruby, PHP and .NET
  const modules = javaModules(files);
  /** What the build files that were read say, by path. */
  const builds = new Map<string, { war: boolean; mainClass: string; artifactId: string }>();
  /** The version catalogs, by the folder above their `gradle` folder. */
  const catalogs = new Map<string, Map<string, string>>();
  const fromCatalog: { rel: string; refs: CatalogRef[] }[] = [];
  const entryHits: EntryHit[] = [];
  let rootName = "";

  const services = (kind: "maven" | "cargo" | "gem" | "composer" | "nuget", deps: ManifestDep[], rel: string) => {
    for (const d of deps) service(kind, d, rel);
  };
  /** What reads the file, or null when it is none of these manifests. */
  const manifestReader = (rel: string, name: string): ((text: string) => void) | null => {
    const lower = name.toLowerCase();
    if (name === "pom.xml")
      return (text) => {
        const pom = readPom(text);
        if (!pom) return void bad(rel, "no <project> element: not read");
        builds.set(rel, pom);
        services("maven", pom.deps, rel);
        // Without a plain group any package of that artifact name can be this one.
        packageAt(rel, "maven", { name: pom.artifactId, description: pom.description }, pom.artifactId && `${pom.group || "*"}:${pom.artifactId}`);
        for (const n of pom.notes) bad(rel, n);
      };
    if (name === "build.gradle" || name === "build.gradle.kts")
      return (text) => {
        const g = readGradleBuild(text);
        builds.set(rel, { war: g.war, mainClass: g.mainClass, artifactId: "" });
        services("maven", g.deps, rel);
        packageAt(rel, "maven", { description: g.description });
        if (g.catalogRefs.length) fromCatalog.push({ rel, refs: g.catalogRefs });
      };
    if ((name === "settings.gradle" || name === "settings.gradle.kts") && dirOf(rel) === "")
      return (text) => {
        rootName = readRootProjectName(text);
        packageAt(rel, "maven", { name: rootName }, "");
      };
    if (name === "libs.versions.toml" && posix.basename(dirOf(rel)) === "gradle")
      return (text) => {
        catalogs.set(dirOf(dirOf(rel)), readVersionCatalog(text));
      };
    if (lower === "cargo.toml")
      return (text) => {
        services("cargo", readCargo(text), rel);
        packageAt(rel, "cargo", tomlPackage(text, ["package"]));
      };
    if (lower === "gemfile") return (text) => services("gem", readGemfile(text), rel);
    if (lower === "composer.json")
      return (text) => {
        const deps = readComposerJson(text);
        if (!deps) return void bad(rel, "not valid JSON");
        const { dev, ...said } = composerPackage(text);
        for (const d of deps) service("composer", d, rel, dev.has(d.name) ? "dev" : undefined);
        packageAt(rel, "composer", said);
      };
    if (/\.(cs|fs|vb)proj$/.test(lower))
      return (text) => {
        const project = readDotnetProject(text);
        // Both are its rules: the assembly has the file's name when nothing else is said, and tests are a project of their own.
        const file = name.slice(0, name.lastIndexOf("."));
        const tests = /(?:^|[._-])(?:Unit|Integration)?Tests?$/i.test(file);
        for (const d of project.deps) service("nuget", d, rel, tests || d.dev ? "dev" : undefined);
        packageAt(rel, "nuget", { name: project.name ?? file, description: project.description });
        for (const n of project.notes) bad(rel, n);
      };
    return null;
  };

  // ---- the files
  for (const rel of files) {
    const name = posix.basename(rel);
    const ext = posix.extname(name).toLowerCase();
    const lang = langOf(name);
    byLanguage[lang] = (byLanguage[lang] ?? 0) + 1;
    if (BINARY_EXTENSIONS.has(ext)) {
      binary++;
      continue;
    }
    const lower = name.toLowerCase();
    const manifest = manifestReader(rel, name);

    if (isCodeFile(name)) {
      const r = read(rel, true);
      if (!r) continue;
      const bytes = "big" in r ? r.big : r.bytes;
      sources.push({ rel, bytes, lang, parsed: !("big" in r), build: /\.gradle\.kts$/.test(lower) });
      if (!packOf(name)?.imports) notAnalysable[lang] = (notAnalysable[lang] ?? 0) + 1;
      if ("text" in r) {
        // A test calls an address; that says nothing of who does when it runs.
        if (!isTestFile(rel)) for (const w of webhookRoutes(rel, r.text)) if (secretIn(w.route) === null) add({ level: "c1", kind: "webhook-route", name: w.route, path: rel, line: w.line });
        if (JVM_LANGS.has(lang) && moduleOf(rel, modules)) {
          const reason = entryPointIn(rel, r.text);
          if (reason) entryHits.push({ path: rel, reason });
        }
        // A Gradle file in Kotlin is a source file and a build file.
        manifest?.(r.text);
      }
      continue;
    }

    if (lower === "package.json") {
      const r = read(rel, true);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      const pkg = readPackageJson(r.text);
      if (!pkg) {
        bad(rel, "not valid JSON");
        continue;
      }
      for (const d of pkg.deps) service("npm", d, rel);
      packageAt(rel, "npm", pkg.said);
      if (pkg.entry.length) {
        add({ level: "c2", kind: "package-entry", name: keptName(pkg.name) || dirOf(rel) || ".", path: rel, detail: pkg.entry.join("; ") });
        roots.add(dirOf(rel));
      }
    } else if (lower === "pyproject.toml") {
      const r = read(rel, true);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      const py = readPyproject(r.text);
      for (const d of py.deps) service("pypi", d, rel);
      packageAt(rel, "pypi", tomlPackage(r.text, ["project", "tool.poetry"]));
      if (py.dynamicDeps) bad(rel, "dependencies are dynamic (set by a build tool): not read");
      for (const s of py.scripts) {
        const script = keptName(s.name);
        if (script) add({ level: "c2", kind: "python-script", name: script, path: rel, line: s.line, detail: keptTarget(s.target) });
        else bad(rel, `a script ${NO_NAME} (line ${s.line})`);
        roots.add(dirOf(rel));
      }
    } else if (isRequirements(rel)) {
      const r = read(rel, true);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      const aside: Aside = isDevGroup(name.slice(0, -4)) ? "dev" : undefined;
      for (const d of readRequirements(r.text)) service("pypi", d, rel, aside);
    } else if (lower === "go.mod") {
      const r = read(rel, true);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      for (const d of readGoMod(r.text)) service("go", d, rel, d.indirect ? "indirect" : undefined);
      packageAt(rel, "go", { name: goModule(r.text) });
    } else if (manifest) {
      const r = read(rel, true);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      manifest(r.text);
    } else if (isDockerfile(name)) {
      const r = read(rel, true);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      const d = readDockerfile(r.text);
      add({
        level: "c2",
        kind: "dockerfile",
        name: dirOf(rel) || ".",
        path: rel,
        detail: [d.from && `from=${keptText(d.from)}`, d.expose.length && `expose=${keptText(d.expose.join(","))}`].filter(Boolean).join("; "),
      });
      roots.add(dirOf(rel));
    } else if (lang === "yaml") {
      const r = read(rel, true);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      if (isCompose(name)) {
        const c = readCompose(r.text);
        if (c.problem) {
          bad(rel, `compose file not parsed: ${c.problem}`);
          continue;
        }
        for (const n of c.notes) bad(rel, n);
        const services = c.services.filter((s) => {
          if (keptName(s.name)) return true;
          bad(rel, `a compose service ${NO_NAME} (line ${s.line})`);
          return false;
        });
        for (const s of services) {
          const svc = s.image ? matchService("image", s.image, extra) : null;
          const infra = svc && INFRA_CATEGORIES.has(svc.category) ? svc : null;
          const image = s.image && keptText(s.image);
          const build = s.build && !isAddress(s.build) ? s.build : "";
          const list = (items: string[]) => keptText(items.join(","));
          const detail = [
            image && `image=${image}`,
            s.build && `build=${build ? keptText(build) : "(an address, not kept)"}`,
            s.ports.length && `ports=${list(s.ports)}`,
            s.dependsOn.length && `depends_on=${list(s.dependsOn)}`,
          ]
            .filter(Boolean)
            .join("; ");
          const kind = infra ? (infra.category === "queue" ? "queue" : "datastore") : "compose-service";
          add({ level: "c2", kind, name: s.name, path: rel, line: s.line, detail, system: infra?.system });
          const folder = build ? resolveDir(dirOf(rel), build) : null;
          if (folder !== null) roots.add(folder);
          for (const e of s.env) {
            envFact(rel, e.name, hostOf(e.value), e.line, `compose service ${s.name}`);
          }
          const devOnly = devOnlyWhy(s, rel, infra !== null);
          composeParts.push({
            path: rel,
            name: s.name,
            line: s.line,
            // A folder that is not there (another repository, a submodule) can be no code path.
            ...(folder !== null && code.kind(folder) === "dir" && { folder: asListed(folder) }),
            ...(image && image !== NOT_KEPT && { image: plainImage(image) }),
            ...(s.ports.length > 0 && { ports: true as const }),
            ...(devOnly && { devOnly }),
          });
        }
        for (const l of composeLinksOf(rel, services)) composeLinks.push(l);
      } else if (/^serverless\.ya?ml$/i.test(name)) {
        const fns = readServerless(r.text);
        if (fns === null) bad(rel, "no functions: section, or it comes from another file: not read");
        else
          for (const [fn, handler, line] of fns) {
            if (keptName(fn)) add({ level: "c2", kind: "serverless-function", name: fn, path: rel, line, detail: handler && `handler=${keptTarget(handler)}` });
            else bad(rel, `a function ${NO_NAME} (line ${line})`);
            roots.add(dirOf(rel));
          }
      } else {
        const k8s = /^kind:/m.test(r.text) && /^apiVersion:/m.test(r.text) ? readKubernetes(r.text) : null;
        if (k8s) {
          for (const [kind, said, line, runs] of k8s.workloads) {
            const workload = keptName(said);
            if (!workload) {
              bad(rel, `a workload ${NO_NAME} (line ${line})`);
              continue;
            }
            add({ level: "c2", kind: "k8s-workload", name: workload, path: rel, line, detail: `kind=${kind}` });
            const image = runs && keptText(runs);
            workloads.push({ path: rel, line, name: workload, kind, ...(image && image !== NOT_KEPT && { image: plainImage(image) }) });
          }
          if (k8s.unnamed) bad(rel, `${k8s.unnamed} workload(s) without a plain metadata.name (a template?): not read`);
        }
      }
    } else if (isEnvSample(name)) {
      const r = read(rel, true);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      for (const v of readEnvSample(r.text)) envFact(rel, v.name, v.host, v.line, "");
    } else if (name === "CODEOWNERS" && [".github", "", "docs"].includes(dirOf(rel))) {
      const r = read(rel, true);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      if (rel === ownersPath) ownerRules = ownersFile(rel, r.text);
      // A line that looks like it holds a secret is in no fact either.
      for (const o of readCodeowners(r.text))
        if (secretIn(`${o.pattern} ${o.owner}`) === null) add({ level: "c1", kind: "codeowner", name: plainLine(o.owner), path: rel, line: o.line, detail: `owns ${keptText(o.pattern)}` });
    } else if (lang === "markdown" || lower === "readme.markdown") {
      const r = read(rel, false);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      const said = /^readme\.(?:md|markdown)$/.test(lower) ? readReadme(r.text) : null;
      const text = listedText(said?.text, TEXT_MAX);
      if (said && text) readmes.push({ path: rel, line: said.line, text });
    }
  }

  /** The rules of the owners file. All or none for a secret, and the last ones of too many: with a later rule missing, an earlier one would name the wrong owner. */
  function ownersFile(rel: string, text: string): OwnerRule[] {
    const { rules, tooLong } = readOwnerRules(text, rel);
    if (secretIn(rules.map((r) => `${r.pattern} ${r.owners.join(" ")}`).join("\n")) !== null) {
      bad(rel, "the rules of the owners are not kept: a line looks like it holds a secret");
      return [];
    }
    if (tooLong.length)
      bad(
        rel,
        `not read: ${tooLong.length === 1 ? "a pattern" : `${tooLong.length} patterns`} over ${OWNER_PATTERN_MAX} characters (line ${tooLong.slice(0, 5).join(", ")}${tooLong.length > 5 ? ", ..." : ""})`,
      );
    overLimit("ownerRules", rules.length);
    return rules.slice(-LIST_MAX.ownerRules);
  }

  function envFact(rel: string, variable: string, host: string | null, line: number, from: string) {
    const name = keptName(variable);
    if (!name) return void bad(rel, `a variable ${NO_NAME} (line ${line})`);
    add({ level: "c1", kind: "env-var", name, path: rel, line, detail: [from, SECRET_FIELD.test(name) && "secret-like name, value not kept"].filter(Boolean).join("; ") || undefined });
    if (host) {
      const svc = matchService("host", host, extra);
      add({ level: "c1", kind: svc ? "service-host" : "external-host", name: host, path: rel, line, detail: `from ${name}`, system: svc?.system });
    }
  }

  // ---- libraries from a version catalog, and the Java containers
  const catalogFor = (rel: string): ReadonlyMap<string, string> => {
    let dir = dirOf(rel);
    while (dir && !catalogs.has(dir)) dir = dirOf(dir);
    return catalogs.get(dir) ?? new Map();
  };
  for (const { rel, refs } of fromCatalog) {
    const { deps, missing } = catalogDeps(refs, catalogFor(rel));
    services("maven", deps, rel);
    if (missing.length) {
      const shown = missing.slice(0, 5).map((m) => `libs.${m}`);
      const what = missing.length === 1 ? "1 library" : `${missing.length} libraries`;
      bad(rel, `not read: ${what} the version catalog does not give (${shown.join(", ")}${missing.length > shown.length ? ", ..." : ""})`);
    }
  }
  const entries = moduleEntries(entryHits, modules, isTestFile);
  for (const m of modules.values()) {
    const build = builds.get(m.buildFile);
    const detail = build && containerDetail(m.tool, build, entries.get(m.dir) ?? null);
    if (!build || !detail) continue;
    add({ level: "c2", kind: "package-entry", name: moduleName(m.dir, keptName(build.artifactId), keptName(rootName)), path: m.buildFile, detail });
    roots.add(m.dir);
  }

  // ---- C4 and C3
  const parsedSources = sources.filter((s) => s.parsed);
  for (const s of sources) add({ level: "c4", kind: "source-file", name: posix.basename(s.rel), path: s.rel, detail: `${s.bytes} bytes; ${s.lang}` }); // read by `sourceDetail`

  const containerRoots = options.containerRoots?.length ? [...new Set(options.containerRoots.map(asFolder))] : [...roots];
  let fallback = false;
  if (!containerRoots.length) {
    containerRoots.push("");
    fallback = true;
  }
  containerRoots.sort((a, b) => cmp(a, b));
  const isRoot = new Set(containerRoots);
  /** The nearest container root above a folder, or null. */
  const rootAbove = (d: string): string | null => {
    for (let at = d; at;) if (isRoot.has((at = dirOf(at)))) return at;
    return null;
  };
  /** The source files directly in each folder, and how many of each language. */
  const direct = new Map<string, number>();
  const languages = new Map<string, Map<string, number>>();
  for (const s of sources) {
    const d = dirOf(s.rel);
    direct.set(d, (direct.get(d) ?? 0) + 1);
    const of = languages.get(d) ?? new Map<string, number>();
    languages.set(d, of.set(s.lang, (of.get(s.lang) ?? 0) + 1));
  }
  const languagesOf = (d: string): string => {
    const list = [...(languages.get(d) ?? [])].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]));
    return list.length === 1 ? list[0]![0] : list.map(([lang, n]) => `${n} ${lang}`).join(", "); // the length was checked
  };
  /** How many source files lie directly in each folder, tests and build files (`build.gradle.kts`) aside. */
  const untested = new Map<string, number>();
  for (const s of sources) if (!s.build && !isTestFile(s.rel)) untested.set(dirOf(s.rel), (untested.get(dirOf(s.rel)) ?? 0) + 1);
  /** The folders in each folder that hold such files at any depth: a folder of tests or of data alone is none of them. */
  const within = new Map<string, Set<string>>();
  for (let d of untested.keys())
    for (; d; d = dirOf(d)) {
      const up = within.get(dirOf(d)) ?? new Set<string>();
      if (up.has(d)) break; // and so are the folders above it
      within.set(dirOf(d), up.add(d));
    }
  /** A folder with no source file of its own that leads to one other folder only, such as `com` in `com/acme/shop`. */
  const leadsOn = (d: string) => !untested.has(d) && within.get(d)?.size === 1;
  /** The components: folder and container root. */
  const comps = new Map<string, string>();
  const segs = (p: string) => (p ? p.split("/").length : 0);
  /** How many folders `d` lies under the container root `r`, without those that only lead on to one other. A folder of tests alone: all of them, so that no deep one comes in. */
  const depthUnder = (d: string, r: string): number => {
    if (!untested.has(d)) return segs(d) - segs(r);
    let n = 0;
    for (let at = d; segs(at) > segs(r); at = dirOf(at)) if (at === d || !leadsOn(at)) n++;
    return n;
  };
  const isBack = (d: string) => addBack.some((b) => b === "" || d === b || d.startsWith(b + "/"));
  /** The part of a folder's path below its container root that keeps it out of the components (the first one), or null. Kept: it is asked for the folder of every source file. */
  const skippedBy = keep((d: string): string | null => {
    if (d === "" || isRoot.has(d) || isBack(d)) return null;
    const above = dirOf(d);
    return (above && skippedBy(above)) || skippedName(d);
  });
  const skippedComponents: SkippedFolder[] = [];
  for (const [d, n] of [...direct].sort((a, b) => cmp(a[0], b[0]))) {
    // The root of another container is a part of its own, not one inside this container.
    if (n < st.componentMinFiles || d === "" || isRoot.has(d)) continue;
    const root = rootAbove(d);
    const segment = skippedBy(d);
    // One that its name keeps out is listed below no container too, counted from the code folder: it was listed while no container
    // was known, and nothing else would say why nobody is asked about it.
    if ((root === null && segment === null) || depthUnder(d, root ?? "") > st.componentDepth) continue;
    if (segment === null) comps.set(d, root ?? "");
    else skippedComponents.push({ path: d, segment, root: asListed(root ?? ""), files: n });
  }
  for (const [d, r] of comps) {
    add({
      level: "c3",
      kind: "component-dir",
      name: d,
      path: d,
      detail: `${direct.get(d)} source files (${languagesOf(d)}); ${r ? `container root ${r}` : fallback ? "no container found, code root used" : "container root ."}`,
    });
  }
  /** The component that holds a folder's files: none for tests and the like, and none beyond the root of the container they are in. */
  const ownerOf = keep((d: string): string | null => {
    if (comps.has(d)) return d;
    if (d === "" || isRoot.has(d) || skippedBy(d) !== null) return null;
    return ownerOf(dirOf(d));
  });
  const owner = (rel: string): string | null => ownerOf(dirOf(rel));
  // Folders that have enough source files, tests aside, lie too deep below every container root to be component candidates, and are in none.
  const tooDeep: string[] = [];
  const deepRoots = new Set<string>();
  for (const [d, n] of untested) {
    if (n < st.componentMinFiles || d === "" || isRoot.has(d) || skippedBy(d) !== null || ownerOf(d) !== null) continue;
    const root = rootAbove(d);
    if (root === null || depthUnder(d, root) <= st.componentDepth) continue;
    tooDeep.push(d);
    deepRoots.add(root);
  }
  if (tooDeep.length) {
    const one = tooDeep.length === 1;
    const under = fallback ? "the code folder" : "a container";
    const depth = `${st.componentDepth} folder${st.componentDepth === 1 ? "" : "s"}`;
    const advice =
      st.componentDepth < COMPONENT_DEPTH_MAX ? ` To include ${one ? "it" : "them"}, raise settings.componentDepth (at most ${COMPONENT_DEPTH_MAX}) in architecture/import/intake.json.` : "";
    limit(
      "component-depth",
      (deepRoots.size === 1 && [...deepRoots][0]) || undefined,
      `${tooDeep.length} ${one ? "folder with source files lies" : "folders with source files lie"} deeper than ${depth} under ${under}, so no component candidate holds ${one ? "it" : "them"}. A folder that only leads to one other folder is not counted.${advice}`,
    );
  }
  // Each importing file counts once for a file it leads to, and once for a folder it names, however many files that reaches.
  const edgeCounts = new Map<string, number>();
  /** Where each edge can be seen: the lowest file, then the lowest line. `to`: the file it leads to there. */
  type Seen = { file: string; line: number; to: string };
  const seenAt = new Map<string, Seen>();
  const see = (map: Map<string, Seen>, from: string, to: string, e: { from: string; to: string; line: number }): string => {
    const edge = `${from}\u0000${to}`;
    const seen = map.get(edge);
    if (!seen || (cmp(e.from, seen.file) || e.line - seen.line) < 0) map.set(edge, { file: e.from, line: e.line, to: e.to });
    return edge;
  };
  let ambiguous: Evidence["ambiguous"] = { count: 0, imports: [] };
  const importing = parsedSources
    .filter((s) => readsImports(s.rel))
    .map((s) => s.rel)
    .sort(cmp);
  const importers = importing.filter((rel) => owner(rel));
  // The walk's files are all that may be read, matched or named.
  const walked = new Set(files);
  const reader = new ImportReader(code, { files, allows: (f) => walked.has(f) });
  if (importers.length) {
    const found = reader.scan(importers);
    const named = new Set<string>();
    for (const e of found.edges) {
      const from = owner(e.from);
      const to = owner(e.to);
      if (!from || !to || from === to) continue;
      const edge = see(seenAt, from, to, e);
      if (e.folder !== undefined) {
        const once = `${e.from}\u0000${e.folder}\u0000${to}`;
        if (named.has(once)) continue;
        named.add(once);
      }
      edgeCounts.set(edge, (edgeCounts.get(edge) ?? 0) + 1);
    }
    ambiguous = { count: found.ambiguous.length, imports: found.ambiguous.slice(0, AMBIGUOUS_MAX).map((x) => ({ ...x, spec: storedSpec(x.spec) })) };
    for (const { file, why } of found.notRead) {
      const lang = langOf(posix.basename(file));
      notAnalysable[lang] = (notAnalysable[lang] ?? 0) + 1;
      bad(file, `${IMPORTS_NOT_READ}${why}`);
    }
  }
  const imports: [string, string, number][] = [...edgeCounts].map(([k, n]) => [...k.split("\u0000"), n] as [string, string, number]).sort((a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]));

  // ---- the imports of the files in no component folder: a person can say that such a file is a part of its own
  const groups = new Map<string, number>();
  (options.containers?.length ? options.containers : containerRoots.map((r) => [r])).forEach((paths, n) => {
    for (const p of paths.map(asFolder)) if (!groups.has(p)) groups.set(p, n);
  });
  /** The container a file is in: the one with the longest code path above it. */
  const groupOf = keep((at: string): number | undefined => groups.get(at) ?? (at ? groupOf(dirOf(at)) : undefined));
  /** The source files that can be a part, tests aside, in a container. */
  const parts = new Set(sources.filter((s) => !isTestFile(s.rel) && groupOf(s.rel) !== undefined).map((s) => s.rel));
  const looseAt = new Map<string, Seen>();
  const loose = importing.filter((rel) => parts.has(rel) && !owner(rel));
  // Read once more for those in a component folder: what was found is kept.
  if (parts.size)
    for (const e of reader.scan([...importers.filter((rel) => parts.has(rel)), ...loose]).edges) {
      const [from, to] = [owner(e.from), owner(e.to)];
      if ((from && to) || !parts.has(e.to) || groupOf(e.from) !== groupOf(e.to)) continue;
      see(looseAt, from ?? e.from, to ?? e.to, e);
    }

  const specs = specsOf(code, reader, [...seenAt.values(), ...looseAt.values()]);
  const example = ([edge, seen]: [string, Seen]): ImportLineExample => {
    const [from, to] = edge.split("\u0000") as [string, string];
    const spec = specs.get(seen);
    return spec ? [from, to, seen.file, seen.line, spec] : [from, to, seen.file, seen.line];
  };
  const byEnds = (a: ImportLineExample, b: ImportLineExample) => cmp(a[0], b[0]) || cmp(a[1], b[1]);
  const importExamples = [...seenAt].map(example).sort(byEnds);

  // ---- the lists of the interview: sorted, and cut where the folders lie deepest
  function overLimit(list: keyof typeof LIST_MAX, n: number): void {
    const more = n - LIST_MAX[list];
    if (more > 0) limit(list, undefined, `${LIST_NAMES[list]}: ${more} more ${more === 1 ? "is" : "are"} not listed`);
  }
  const listed = <T extends { path: string; line?: number }>(list: keyof typeof LIST_MAX, items: T[], name: (x: T) => string): T[] => {
    const order = (a: T, b: T) => cmp(a.path, b.path) || (a.line ?? 0) - (b.line ?? 0) || cmp(name(a), name(b));
    overLimit(list, items.length);
    const nearest = items.length <= LIST_MAX[list] ? items : [...items].sort((a, b) => segs(a.path) - segs(b.path) || order(a, b)).slice(0, LIST_MAX[list]);
    return nearest.sort(order);
  };
  const isOwn = ({ ecosystem, name }: UnknownDependency): boolean => {
    const names = own.get(ecosystem);
    if (!names) return false;
    const n = sameName(ecosystem, name);
    if (names.has(n)) return true;
    if (ecosystem === "maven") return names.has(`*${n.slice(n.indexOf(":"))}`);
    // A Go module holds the packages below its path.
    for (let up = ecosystem === "go" ? dirOf(n) : ""; up; up = dirOf(up)) if (names.has(up)) return true;
    return false;
  };
  const unknownDependencies = listed("unknownDependencies", withoutSecrets([...unknown.values()].filter((u) => PACKAGE_NAME.test(u.name) && !u.name.includes("://") && !isOwn(u))), (u) => u.name).map(
    (u): UnknownDependency => ({
      ecosystem: u.ecosystem,
      name: u.name,
      path: u.path,
      ...(u.line !== undefined && { line: u.line }),
      ...(u.aside && { aside: u.aside }),
      ...(u.manifests.size > 1 && { more: u.manifests.size - 1 }),
    }),
  );
  /** The packages whose names do not look like a secret. They are looked at together first: there can be thousands. */
  function withoutSecrets<T extends { name: string; path: string }>(items: T[]): T[] {
    // "io.jsonwebtoken:jjwt" gives no value to a token.
    const plain = (x: T) => x.name.replaceAll(":", "\n");
    if (secretIn(items.map(plain).join("\n")) === null) return items;
    return items.filter((x) => {
      if (secretIn(plain(x)) === null) return true;
      bad(x.path, "a package is not listed: its name looks like a secret");
      return false;
    });
  }
  const additions: EvidenceAdditions = {
    inputs: scanInputs(intake, containerRoots.map(asListed), addBack.map(asListed)),
    unknownDependencies,
    composeParts: listed("composeParts", composeParts, (p) => p.name),
    composeLinks: listed("composeLinks", composeLinks, (l) => `${l.from}\u0000${l.to}\u0000${l.variable ?? ""}`),
    ownerRules,
    packages: listed("packages", packages, (p) => p.name ?? ""),
    readmes: listed("readmes", readmes, () => ""),
    skippedComponents: listed("skippedComponents", skippedComponents, () => ""),
    importExamples,
    fileImports: listed(
      "fileImports",
      [...looseAt].map((e) => ({ path: e[1].file, line: e[1].line, e: example(e) })),
      (x) => x.e.join("\u0000"),
    )
      .map((x) => x.e)
      .sort(byEnds),
    workloads: listed("workloads", workloads, (w) => w.name),
  };

  // ---- result, sorted
  const order = (l: Level) => LEVELS.indexOf(l);
  const sortedFacts = [...facts.values()].sort((a, b) => order(a.level) - order(b.level) || cmp(a.kind, b.kind) || cmp(a.path, b.path) || (a.line ?? 0) - (b.line ?? 0) || cmp(a.name, b.name));
  for (const [kind, n] of [...limitCounts].sort((a, b) => cmp(a[0], b[0]))) if (n > 100) limits.push({ kind, detail: `${n - 100} more not listed` });
  const sortRec = (r: Record<string, number>) => Object.fromEntries(Object.entries(r).sort((a, b) => cmp(a[0], b[0])));
  const byPath = (a: { path: string; reason: string }, b: { path: string; reason: string }) => cmp(a.path, b.path) || cmp(a.reason, b.reason);
  return {
    schemaVersion: 2,
    reader: READER_VERSION,
    codeRoot: ".",
    facts: sortedFacts,
    files: { total: files.length, byLanguage: sortRec(byLanguage), notAnalysable: sortRec(notAnalysable), binary, skipped: skipped.sort(byPath), sizes: sizes.sort((a, b) => cmp(a[0], b[0])) },
    imports,
    ambiguous,
    notParsed: notParsed.sort(byPath),
    limits: limits.sort((a, b) => cmp(a.kind, b.kind) || cmp(a.path ?? "", b.path ?? "") || cmp(a.detail, b.detail)),
    ...additions,
  };
}

// ---------------------------------------------------------------- what the interview reads

/** The lists of Wave 15a; empty for evidence that has none, or something else in their place. */
export function additionsOf(ev: Partial<EvidenceAdditions>): EvidenceAdditions {
  const list = <T>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);
  const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const i: unknown = ev.inputs;
  return {
    inputs: isObj(i) ? { base: typeof i.base === "string" ? i.base : "", roots: texts(i.roots), addBack: texts(i.addBack) } : { base: "", roots: [], addBack: [] },
    unknownDependencies: list(ev.unknownDependencies),
    composeParts: list(ev.composeParts),
    composeLinks: list(ev.composeLinks),
    ownerRules: list(ev.ownerRules),
    packages: list(ev.packages),
    readmes: list(ev.readmes),
    skippedComponents: list(ev.skippedComponents),
    importExamples: list(ev.importExamples),
    fileImports: list(ev.fileImports),
    workloads: list(ev.workloads),
  };
}

/**
 * What a scan with this intake would be made with, to compare with `additionsOf(ev).inputs` ("" as the base: evidence of
 * before Wave 15a). `base` leaves out `services`, `secondsPerItem` and `scope.otherRepos`: they change no fact a build rests on,
 * so "Know it in every scan" and the names of other repositories never ask for a new scan.
 */
export function scanInputs(intake: Intake, roots: readonly string[], addBack: readonly string[]): ScanInputs {
  const settings: Partial<Intake["settings"]> = { ...intake.settings };
  delete settings.secondsPerItem;
  const base = createHash("sha1")
    .update(stableJson({ scope: { include: intake.scope.include, exclude: intake.scope.exclude }, mustNotOpen: intake.mustNotOpen, settings }))
    .digest("hex");
  const sorted = (l: readonly string[]) => [...new Set(l)].sort(cmp);
  return { base, roots: sorted(roots), addBack: sorted(addBack) };
}

// ---------------------------------------------------------------- storage

export const evidencePath = (projectDir: string): string => path.join(importDir(projectDir), "evidence.json");

/** Write `architecture/import/evidence.json` (atomic, stable formatting). Never outside the project, where a link can lead. */
export function writeEvidence(projectDir: string, ev: Evidence): void {
  if (leavesProject(evidencePath(projectDir)))
    throw new ModelError("architecture/import/evidence.json leads out of the project through a link, so dP does not write the scan there. Remove that link, then scan again.");
  atomicWrite(evidencePath(projectDir), stableJson(ev));
}

/**
 * The text of an import statement as the evidence, a committed file, may keep it: "" when it is longer than
 * IMPORT_CHARS_MAX, holds an address, an "@" or a control character, or looks like it holds a secret.
 */
export function storedSpec(spec: string): string {
  return spec.length > IMPORT_CHARS_MAX || spec.includes("://") || spec.includes("@") || ONE_LINE_BAD.test(spec) || secretIn(spec) !== null ? "" : spec;
}

/**
 * The part of an import's text that stands in its line: a name of a list stands there without the start it shares
 * ("orders.models" is `models` in `from orders import models`). "" for one that a committed file must not repeat.
 */
function quoteIn(line: string, spec: string): string {
  for (let i = 0; i < spec.length; i++) {
    if (i > 0 && /[\w$]/.test(spec[i - 1]!)) continue; // only whole names
    const text = spec.slice(i);
    if (line.includes(text)) return text.length > IMPORT_CHARS_MAX || text.includes("://") || ONE_LINE_BAD.test(text) || secretIn(text) !== null ? "" : text;
  }
  return "";
}

/** What the import at each place says, as it stands in that line. A place with nothing to quote is left out. */
function specsOf<T extends { file: string; line: number; to: string }>(code: CodeSource, reader: ImportReader, places: readonly T[]): Map<T, string> {
  const inFile = new Map<string, T[]>();
  for (const p of places) inFile.set(p.file, [...(inFile.get(p.file) ?? []), p]);
  const out = new Map<T, string>();
  for (const [file, seen] of inFile) {
    const lines = (code.read(file) ?? "").split("\n");
    for (const p of seen) {
      // The first import that leads to the file is the one whose line was kept.
      const [spec] = reader.textsTo(file, p.to);
      const quote = spec === undefined ? "" : quoteIn(lines[p.line - 1] ?? "", spec);
      if (quote) out.set(p, quote);
    }
  }
  return out;
}

/** The parts that evidence of both versions has. */
type StoredParts = Omit<Evidence, "schemaVersion" | "reader" | "ambiguous"> & { schemaVersion: unknown; reader?: unknown; ambiguous?: unknown };

/** The texts each entry of a list has; after the bar, those it may have. */
const ENTRIES: readonly (readonly [list: string, texts: readonly string[], maybe: readonly string[]])[] = Object.entries({
  facts: "id kind name path | detail system",
  notParsed: "path reason |",
  limits: "kind detail | path",
  unknownDependencies: "ecosystem name path | aside",
  composeParts: "path name | folder image devOnly",
  composeLinks: "path from to by | variable scheme",
  ownerRules: "path pattern |",
  packages: "path ecosystem | name description",
  readmes: "path text |",
  skippedComponents: "path segment root |",
  workloads: "path name kind | image",
}).map(([list, said]) => {
  const [texts, maybe] = said.split("|").map((part) => part.split(" ").filter(Boolean));
  return [list, texts!, maybe!];
});

/**
 * Whether evidence is what a scan writes, entry by entry: everything that shows or sends it takes that for granted, and with one
 * bad entry in a file that was edited, merged or cloned every look at the page would fail until the next scan.
 */
function hasStoredParts(data: unknown): data is StoredParts {
  if (!isObj(data) || !isObj(data.files) || ![data.facts, data.imports, data.notParsed, data.limits].every(Array.isArray)) return false;
  const text = (v: unknown): boolean => typeof v === "string";
  /** Something else than a list counts as none (`additionsOf`). */
  const each = (list: unknown, ok: (x: unknown) => boolean): boolean => !Array.isArray(list) || list.every(ok);
  const tuple = (texts: number) => (x: unknown) => Array.isArray(x) && x.length === texts + 1 && x.slice(0, texts).every(text) && typeof x[texts] === "number";
  /** The last one, the import's own text, may be missing. */
  const example = (x: unknown) => Array.isArray(x) && tuple(3)(x.slice(0, 4)) && (x.length === 4 || (x.length === 5 && text(x[4])));
  return (
    ENTRIES.every(([list, texts, maybe]) => each(data[list], (x) => isObj(x) && texts.every((k) => text(x[k])) && maybe.every((k) => x[k] === undefined || text(x[k])))) &&
    each(data.facts, (f) => LEVELS.includes((f as Fact).level)) &&
    each(data.ownerRules, (r) => Array.isArray((r as OwnerRule).owners) && (r as OwnerRule).owners.every(text)) &&
    each(data.imports, tuple(2)) &&
    each(data.importExamples, example) &&
    each(data.fileImports, example) &&
    Array.isArray(data.files.sizes) &&
    each(data.files.sizes, tuple(1)) &&
    Array.isArray(data.files.skipped)
  );
}

const isAmbiguous = (v: unknown): v is Evidence["ambiguous"] =>
  isObj(v) &&
  typeof v.count === "number" &&
  Array.isArray(v.imports) &&
  v.imports.every((x) => isObj(x) && typeof x.file === "string" && Array.isArray(x.candidates) && x.candidates.every((c) => typeof c === "string"));

/** The stored evidence, or null if there is none (or it is not evidence of version 1 or 2). Version 1 gets `reader: 0`, so it is stale. */
export function readEvidence(projectDir: string): Evidence | null {
  try {
    if (leavesProject(evidencePath(projectDir))) return null;
    const data: unknown = JSON.parse(fs.readFileSync(evidencePath(projectDir), "utf-8"));
    if (!hasStoredParts(data)) return null;
    if (data.schemaVersion === 1) return { ...data, schemaVersion: 2, reader: 0, ambiguous: { count: 0, imports: [] } };
    const { reader, ambiguous } = data;
    return data.schemaVersion === 2 && typeof reader === "number" && isAmbiguous(ambiguous) ? { ...data, schemaVersion: 2, reader, ambiguous } : null;
  } catch {
    return null;
  }
}

/** Whether the evidence was written by an earlier dp, with earlier code patterns or an earlier component folder rule: a new scan may find more. */
export const isStale = (ev: Evidence): boolean => ev.reader !== READER_VERSION;
