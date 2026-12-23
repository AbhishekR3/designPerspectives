/**
 * The deterministic scan behind the import (Stage B, COD-02): what a code folder shows about its own
 * architecture, with no model and no network. `scanRepo` walks the code through a `CodeSource` only
 * (so it stays inside the code root and resolves symlinks). Of the hidden paths (SEC-02) it reads
 * `.github/CODEOWNERS` and the files whose name is on dp's built-in list, such as `.env.example`, and
 * nothing else in a dot folder. It writes down facts, each with a file path, per C4 level:
 *
 * - C1: `service-dependency` (a dependency in a manifest that is in the known-services list), `service-host` /
 *   `external-host` (a host in a URL of a configuration sample), `env-var` (a variable NAME in a sample or
 *   a compose `environment:`), `webhook-route` (a path string with "webhook"), `codeowner`.
 * - C2: `dockerfile`, `compose-service`, `datastore` and `queue` (compose services whose image is a known
 *   infrastructure product), `k8s-workload`, `package-entry` (a package.json with something to start, or a Java module that is a war, names a
 *   main class or has an entry point: manifests.ts), `python-script`, `serverless-function`.
 * - C3: `component-dir` (a folder under a container's source root with enough source files, at most
 *   `componentDepth` folders deep; a folder that only leads to one other folder is not counted); the import
 *   edges between those folders are in `imports`, found by pattern (importReader.ts). An import that several
 *   files match gives no edge and is listed in `ambiguous`.
 * - C4: `source-file` (every source file; mapped to a component by path prefix later).
 *
 * Readers are narrow, line-level readers (no YAML or TOML library). What a reader cannot parse is listed in
 * `notParsed`, never guessed. Secret VALUES never enter the evidence: only variable names and host names.
 * The result is deterministic: sorted, POSIX paths relative to the code root, no timestamps.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SKIP_DIRS, type CodeSource } from "../core/codeFiles.js";
import { READER_VERSION } from "../core/codePatterns.js";
import { entryPointIn, IMPORT_CHARS_MAX, isTestFile } from "../core/codeReader.js";
import { isCodeFile, languageOf, packOf } from "../core/fileTypes.js";
import { ImportReader, readsImports } from "../core/importReader.js";
import { secretIn } from "../assistant/redact.js";
import { atomicWrite, isHidden, isObj, stableJson, trimSlashes, withRealpathMemo } from "../core/util.js";
import { SECRET_FIELD } from "../shared/secretFields.js";
import { AMBIGUOUS_MAX, type AmbiguousImport, type EvidenceAdditions, type ScanFact, type ScanInputs, type ScanLevel, type ScanLimit } from "../shared/types.js";
import { COMPONENT_DEPTH_MAX, importDir, type Intake } from "./intake.js";
import { compileGlob, globCouldMatchUnder, globMatches } from "./globs.js";
import { INFRA_CATEGORIES, matchService, type KnownService, type ServiceKind } from "./knownServices.js";
import {
  catalogDeps,
  containerDetail,
  javaModules,
  moduleEntries,
  moduleName,
  moduleOf,
  readCargo,
  readComposerJson,
  readDotnetProject,
  readGemfile,
  readGradleBuild,
  readPom,
  readRootProjectName,
  readVersionCatalog,
  type CatalogRef,
  type EntryHit,
  type ManifestDep,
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

export interface ScanOptions {
  /** Source roots of accepted containers (relative to the code root); used for the components instead of the roots the scan found. */
  containerRoots?: string[];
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

const BINARY_EXT = new Set([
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
  if (!/^[a-z0-9.-]+$/.test(h)) return null;
  return h;
}

// ---------------------------------------------------------------- readers

interface Dep {
  name: string;
  line?: number;
}

/** Dependency names in a package.json, or null if it is not valid JSON. */
function readPackageJson(text: string): { name: string; deps: Dep[]; entry: string[] } | null {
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
    if (isObj(o)) for (const name of Object.keys(o)) deps.push({ name, line: lines.get(JSON.stringify(name)) });
  }
  const entry: string[] = [];
  if (data.bin !== undefined && data.bin !== null && data.bin !== "") entry.push("bin");
  if (typeof data.main === "string" && data.main) entry.push(`main=${data.main}`);
  const scripts = data.scripts;
  if (isObj(scripts) && typeof scripts.start === "string") entry.push("scripts.start");
  return { name: typeof data.name === "string" ? data.name : "", deps, entry };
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

/** Dependencies and scripts of a pyproject.toml by section and line (no TOML library). */
function readPyproject(text: string): { deps: Dep[]; scripts: { name: string; target: string; line: number }[]; dynamicDeps: boolean } {
  const deps: Dep[] = [];
  const scripts: { name: string; target: string; line: number }[] = [];
  let dynamicDeps = false;
  let section = "";
  let inArray = false;
  const addSpecs = (line: string, n: number) => {
    for (const q of quoted(line)) {
      const name = requirementName(q);
      if (name) deps.push({ name, line: n });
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
    if (arrays && rest.startsWith("[")) {
      addSpecs(rest, n);
      if (!rest.replace(/"[^"]*"|'[^']*'/g, "").includes("]")) inArray = true;
    } else if (/^tool\.poetry\.(group\.[^.]+\.)?(dev-)?dependencies$/.test(section)) {
      if (key !== "python" && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(key)) deps.push({ name: key, line: n });
    } else if (section === "project.scripts" || section === "project.gui-scripts" || section === "tool.poetry.scripts") {
      scripts.push({ name: key, target: unq(rest), line: n });
    }
  });
  return { deps, scripts, dynamicDeps };
}

function readGoMod(text: string): Dep[] {
  const out: Dep[] = [];
  let block = false;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/\/\/.*$/, "").trim();
    if (!line) return;
    if (block) {
      if (line === ")") block = false;
      else {
        const name = line.split(/\s+/)[0]!;
        if (name) out.push({ name, line: i + 1 });
      }
      return;
    }
    if (/^require\s*\($/.test(line)) block = true;
    else {
      const m = /^require\s+(\S+)\s+\S+/.exec(line);
      if (m) out.push({ name: m[1]!, line: i + 1 });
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
    const svc: ComposeService = { name: m[1]!, line: head.line, image: "", build: "", ports: [], dependsOn: [], env: [] };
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
        svc.dependsOn = flowList(value) ?? direct.map((x) => (x.text.startsWith("- ") ? unq(x.text.slice(2)) : (/^([\w.-]+):/.exec(x.text)?.[1] ?? ""))).filter(Boolean);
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

/** Kubernetes workloads (Deployment, StatefulSet, CronJob) by line pattern: [kind, name, line]. */
function readKubernetes(text: string): { workloads: [string, string, number][]; unnamed: number } | null {
  if (!/^apiVersion:/m.test(text) || !/^kind:/m.test(text)) return null;
  const workloads: [string, string, number][] = [];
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
      if (name && !name.includes("{{")) workloads.push([kind[1]!, name, docLine(kind)]);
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
    for (const o of owners) if (o.startsWith("@") || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o)) out.push({ owner: o, pattern: pattern!, line: i + 1 });
  });
  return out;
}

/** A quoted path with "webhook" in it. The runs are bounded: a route longer than 200 characters is not kept anyway. */
const WEBHOOK = /(["'`])([A-Za-z0-9_\-./:{}$<>*]{0,200}webhook[A-Za-z0-9_\-./:{}$<>*?=&%]{0,300})\1/gi;

function webhookRoutes(text: string): { route: string; line: number }[] {
  const out: { route: string; line: number }[] = [];
  text.split(/\r?\n/).forEach((l, i) => {
    if (!/webhook/i.test(l)) return;
    for (const m of l.matchAll(WEBHOOK)) {
      const route = m[2]!.split(/[?#]/)[0]!;
      if (route.includes("/") && !route.includes("://") && route.length <= 200) out.push({ route, line: i + 1 });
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
      notParsed.push({ path: dir || ".", reason: "the folder could not be listed" });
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
        notParsed.push({ path: rel, reason: "not readable: a link that leaves the code folder, a broken link or a protected path" });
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
      notParsed.push({ path: rel, reason: "could not be read" });
      return null;
    }
    if (text.slice(0, 8192).includes("\u0000")) {
      binary++;
      return null;
    }
    const bytes = Buffer.byteLength(text, "utf-8");
    if (parse && bytes > st.maxFileBytes) {
      limit("file-too-large", rel, `${bytes} bytes is over ${st.maxFileBytes}: not parsed`);
      return { big: bytes };
    }
    return { text, bytes };
  };
  const bad = (rel: string, reason: string) => notParsed.push({ path: rel, reason });
  const service = (kind: Exclude<ServiceKind, "image" | "host">, d: Dep, rel: string) => {
    const svc = matchService(kind, d.name, extra);
    if (svc) add({ level: "c1", kind: "service-dependency", name: d.name, path: rel, line: d.line, detail: `${svc.category}; ${kind} dependency`, system: svc.system });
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
        for (const n of pom.notes) bad(rel, n);
      };
    if (name === "build.gradle" || name === "build.gradle.kts")
      return (text) => {
        const g = readGradleBuild(text);
        builds.set(rel, { war: g.war, mainClass: g.mainClass, artifactId: "" });
        services("maven", g.deps, rel);
        if (g.catalogRefs.length) fromCatalog.push({ rel, refs: g.catalogRefs });
      };
    if ((name === "settings.gradle" || name === "settings.gradle.kts") && dirOf(rel) === "")
      return (text) => {
        rootName = readRootProjectName(text);
      };
    if (name === "libs.versions.toml" && posix.basename(dirOf(rel)) === "gradle")
      return (text) => {
        catalogs.set(dirOf(dirOf(rel)), readVersionCatalog(text));
      };
    if (lower === "cargo.toml") return (text) => services("cargo", readCargo(text), rel);
    if (lower === "gemfile") return (text) => services("gem", readGemfile(text), rel);
    if (lower === "composer.json")
      return (text) => {
        const deps = readComposerJson(text);
        if (deps) services("composer", deps, rel);
        else bad(rel, "not valid JSON");
      };
    if (/\.(cs|fs|vb)proj$/.test(lower))
      return (text) => {
        const project = readDotnetProject(text);
        services("nuget", project.deps, rel);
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
    if (BINARY_EXT.has(ext)) {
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
        for (const w of webhookRoutes(r.text)) add({ level: "c1", kind: "webhook-route", name: w.route, path: rel, line: w.line });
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
      if (pkg.entry.length) {
        add({ level: "c2", kind: "package-entry", name: pkg.name || dirOf(rel) || ".", path: rel, detail: pkg.entry.join("; ") });
        roots.add(dirOf(rel));
      }
    } else if (lower === "pyproject.toml") {
      const r = read(rel, true);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      const py = readPyproject(r.text);
      for (const d of py.deps) service("pypi", d, rel);
      if (py.dynamicDeps) bad(rel, "dependencies are dynamic (set by a build tool): not read");
      for (const s of py.scripts) {
        add({ level: "c2", kind: "python-script", name: s.name, path: rel, line: s.line, detail: s.target });
        roots.add(dirOf(rel));
      }
    } else if (isRequirements(rel)) {
      const r = read(rel, true);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      for (const d of readRequirements(r.text)) service("pypi", d, rel);
    } else if (lower === "go.mod") {
      const r = read(rel, true);
      if (!r || "big" in r) continue;
      sizes.push([rel, r.bytes]);
      for (const d of readGoMod(r.text)) service("go", d, rel);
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
      add({ level: "c2", kind: "dockerfile", name: dirOf(rel) || ".", path: rel, detail: [d.from && `from=${d.from}`, d.expose.length && `expose=${d.expose.join(",")}`].filter(Boolean).join("; ") });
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
        for (const s of c.services) {
          const svc = s.image ? matchService("image", s.image, extra) : null;
          const infra = svc && INFRA_CATEGORIES.has(svc.category) ? svc : null;
          const detail = [s.image && `image=${s.image}`, s.build && `build=${s.build}`, s.ports.length && `ports=${s.ports.join(",")}`, s.dependsOn.length && `depends_on=${s.dependsOn.join(",")}`]
            .filter(Boolean)
            .join("; ");
          const kind = infra ? (infra.category === "queue" ? "queue" : "datastore") : "compose-service";
          add({ level: "c2", kind, name: s.name, path: rel, line: s.line, detail, system: infra?.system });
          if (s.build) {
            const d = resolveDir(dirOf(rel), s.build);
            if (d !== null) roots.add(d);
          }
          for (const e of s.env) {
            envFact(rel, e.name, hostOf(e.value), e.line, `compose service ${s.name}`);
          }
        }
      } else if (/^serverless\.ya?ml$/i.test(name)) {
        const fns = readServerless(r.text);
        if (fns === null) bad(rel, "no functions: section, or it comes from another file: not read");
        else
          for (const [fn, handler, line] of fns) {
            add({ level: "c2", kind: "serverless-function", name: fn, path: rel, line, detail: handler && `handler=${handler}` });
            roots.add(dirOf(rel));
          }
      } else {
        const k8s = /^kind:/m.test(r.text) && /^apiVersion:/m.test(r.text) ? readKubernetes(r.text) : null;
        if (k8s) {
          for (const [kind, n, line] of k8s.workloads) add({ level: "c2", kind: "k8s-workload", name: n, path: rel, line, detail: `kind=${kind}` });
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
      for (const o of readCodeowners(r.text)) add({ level: "c1", kind: "codeowner", name: o.owner, path: rel, line: o.line, detail: `owns ${o.pattern}` });
    } else if (lang === "markdown") {
      const r = read(rel, false);
      if (r && "text" in r) sizes.push([rel, r.bytes]);
    }
  }

  function envFact(rel: string, name: string, host: string | null, line: number, from: string) {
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
    add({ level: "c2", kind: "package-entry", name: moduleName(m.dir, build.artifactId, rootName), path: m.buildFile, detail });
    roots.add(m.dir);
  }

  // ---- C4 and C3
  const parsedSources = sources.filter((s) => s.parsed);
  for (const s of sources) add({ level: "c4", kind: "source-file", name: posix.basename(s.rel), path: s.rel, detail: `${s.bytes} bytes; ${s.lang}` });

  const containerRoots = options.containerRoots?.length ? options.containerRoots.map(trimSlashes) : [...roots];
  let fallback = false;
  if (!containerRoots.length) {
    containerRoots.push("");
    fallback = true;
  }
  containerRoots.sort((a, b) => cmp(a, b));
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
  const comps = new Map<string, string>();
  const segs = (p: string) => (p ? p.split("/").length : 0);
  /** How many folders `d` lies under the container root `r`, without those that only lead on to one other. A folder of tests alone: all of them, so that no deep one comes in. */
  const depthUnder = (d: string, r: string): number => {
    if (!untested.has(d)) return segs(d) - segs(r);
    let n = 0;
    for (let at = d; segs(at) > segs(r); at = dirOf(at)) if (at === d || !leadsOn(at)) n++;
    return n;
  };
  for (const [d, n] of [...direct].sort((a, b) => cmp(a[0], b[0]))) {
    if (n < st.componentMinFiles || d === "") continue;
    for (const r of containerRoots) {
      const under = r === "" || d.startsWith(r + "/");
      if (!under || d === r || (comps.has(d) && segs(r) <= segs(comps.get(d)!))) continue;
      if (depthUnder(d, r) <= st.componentDepth) comps.set(d, r);
    }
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
  const owner = (rel: string): string | null => {
    for (let d = dirOf(rel); d; d = dirOf(d)) if (comps.has(d)) return d;
    return null;
  };
  // Folders that have enough source files, tests aside, lie too deep below every container root to be component candidates, and are in none.
  const tooDeep: string[] = [];
  const deepRoots = new Set<string>();
  for (const [d, n] of untested) {
    // `owner` looks in the folders above what it is given, so this asks whether a component above `d` already covers its files.
    if (n < st.componentMinFiles || d === "" || owner(d) !== null) continue;
    // The nearest container root that holds the folder.
    let root: string | null = null;
    for (const r of containerRoots) if ((r === "" || d === r || d.startsWith(r + "/")) && (root === null || segs(r) > segs(root))) root = r;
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
  let ambiguous: Evidence["ambiguous"] = { count: 0, imports: [] };
  const importers = parsedSources
    .filter((s) => owner(s.rel) && readsImports(s.rel))
    .map((s) => s.rel)
    .sort(cmp);
  if (importers.length) {
    // The walk's files are all that may be read, matched or named.
    const walked = new Set(files);
    const found = new ImportReader(code, { files, allows: (f) => walked.has(f) }).scan(importers);
    const named = new Set<string>();
    for (const e of found.edges) {
      const from = owner(e.from);
      const to = owner(e.to);
      if (!from || !to || from === to) continue;
      if (e.folder !== undefined) {
        const once = `${e.from}\u0000${e.folder}\u0000${to}`;
        if (named.has(once)) continue;
        named.add(once);
      }
      edgeCounts.set(`${from}\u0000${to}`, (edgeCounts.get(`${from}\u0000${to}`) ?? 0) + 1);
    }
    ambiguous = { count: found.ambiguous.length, imports: found.ambiguous.slice(0, AMBIGUOUS_MAX).map((x) => ({ ...x, spec: storedSpec(x.spec) })) };
    for (const { file, why } of found.notRead) {
      const lang = langOf(posix.basename(file));
      notAnalysable[lang] = (notAnalysable[lang] ?? 0) + 1;
      bad(file, `imports not read: ${why}`);
    }
  }
  const imports: [string, string, number][] = [...edgeCounts].map(([k, n]) => [...k.split("\u0000"), n] as [string, string, number]).sort((a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]));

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
  };
}

/**
 * What a scan with this intake would be made with, to compare with `additionsOf(ev).inputs` ("" as the base: evidence of
 * before Wave 15a). `base` leaves out `services` and `secondsPerItem`: they change no fact a build rests on, so "Know it in
 * every scan" never asks for a new scan.
 */
export function scanInputs(intake: Intake, roots: readonly string[], addBack: readonly string[]): ScanInputs {
  const settings: Partial<Intake["settings"]> = { ...intake.settings };
  delete settings.secondsPerItem;
  const base = createHash("sha1")
    .update(stableJson({ scope: intake.scope, mustNotOpen: intake.mustNotOpen, settings }))
    .digest("hex");
  const sorted = (l: readonly string[]) => [...new Set(l)].sort(cmp);
  return { base, roots: sorted(roots), addBack: sorted(addBack) };
}

// ---------------------------------------------------------------- storage

export const evidencePath = (projectDir: string): string => path.join(importDir(projectDir), "evidence.json");

/** Write `architecture/import/evidence.json` (atomic, stable formatting). */
export function writeEvidence(projectDir: string, ev: Evidence): void {
  atomicWrite(evidencePath(projectDir), stableJson(ev));
}

/**
 * The text of an import statement as the evidence, a committed file, may keep it: "" when it is longer than
 * IMPORT_CHARS_MAX, holds an address or an "@", or looks like it holds a secret.
 */
export function storedSpec(spec: string): string {
  return spec.length > IMPORT_CHARS_MAX || spec.includes("://") || spec.includes("@") || secretIn(spec) !== null ? "" : spec;
}

/** The parts that evidence of both versions has. The facts and lists are dp's own and are not checked item by item. */
type StoredParts = Omit<Evidence, "schemaVersion" | "reader" | "ambiguous"> & { schemaVersion: unknown; reader?: unknown; ambiguous?: unknown };

const hasStoredParts = (data: unknown): data is StoredParts =>
  isObj(data) && isObj(data.files) && Array.isArray(data.facts) && Array.isArray(data.imports) && Array.isArray(data.notParsed) && Array.isArray(data.limits);

const isAmbiguous = (v: unknown): v is Evidence["ambiguous"] => isObj(v) && typeof v.count === "number" && Array.isArray(v.imports);

/** The stored evidence, or null if there is none (or it is not evidence of version 1 or 2). Version 1 gets `reader: 0`, so it is stale. */
export function readEvidence(projectDir: string): Evidence | null {
  try {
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
