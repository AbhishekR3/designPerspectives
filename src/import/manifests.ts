/**
 * Readers for the build and package files of the JVM, Rust, Ruby, PHP and .NET (COD-02), for what a project says it is, and
 * for the first paragraph of a README: text in, data out, no disk. Each reads the common forms and leaves out what it cannot
 * read; what a person would miss is said in `notes`. A dependency name with a build variable in it (`${...}`, `$(...)`) is left out. The text
 * comes from a cloned repository, so every reader takes time linear in it: files are walked once, line by
 * line where the format allows, and every repetition in a pattern is bounded.
 */

import { isObj } from "../core/util.js";

export interface ManifestDep {
  name: string;
  line: number;
  /** The file asks for it only to build or test (a dev group, a test scope). */
  dev?: true;
}

/** What a manifest says its project is, as it stands there. */
export interface PackageText {
  name?: string;
  description?: string;
}

/** Names of dependency groups and of requirements files that serve only the people who work on the code. */
const DEV_WORDS = new Set(["dev", "devel", "develop", "development", "test", "tests", "testing", "lint", "linting", "debug", "docs", "doc", "typing", "ci"]);

/** Whether the name of a group or a file says "only for development": one of its words is in DEV_WORDS. */
export const isDevGroup = (name: string): boolean =>
  name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((w) => DEV_WORDS.has(w));

/** A line longer than this is not a line a person wrote: the line readers leave it out. */
const LINE_MAX = 2000;
const NAME = /^[A-Za-z0-9_.-]{1,200}$/;
const CLASS_NAME = /^[A-Za-z_][A-Za-z0-9_.$]{0,200}$/;

const hasVariable = (v: string): boolean => v.includes("${") || v.includes("$(");

/** `line` up to a `#` outside quotes. */
function withoutHash(line: string): string {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#") return line.slice(0, i);
  }
  return line;
}

/** The text of a TOML string that starts `value`, or null: basic and literal strings, on one line or over several (then `rest` gives the next lines). */
function tomlString(value: string, rest: () => string | undefined): string | null {
  const mark = /^(?:"""|'''|"|')/.exec(value)?.[0];
  if (!mark) return null;
  let body = value.slice(mark.length);
  if (mark.length === 3) {
    const parts: string[] = [];
    let size = 0;
    for (let line: string | undefined = body; ; line = rest()) {
      if (line === undefined || (size += line.length) > TOML_TEXT_MAX) return null;
      const end = line.indexOf(mark);
      parts.push(end < 0 ? line : line.slice(0, end));
      if (end >= 0) break;
    }
    body = parts.join("\n");
  } else {
    let end = 0;
    while (end < body.length && body[end] !== mark) end += mark === '"' && body[end] === "\\" ? 2 : 1;
    if (end >= body.length) return null;
    body = body.slice(0, end);
  }
  return mark.startsWith('"') ? body.replace(/\\(["\\nrt])/g, (_, c: string) => (/[nrt]/.test(c) ? " " : c)) : body;
}
const TOML_TEXT_MAX = 10_000;

/** `name` and `description` of the first of `sections` that gives them (`[package]` of a Cargo.toml, `[project]` of a pyproject.toml). */
export function tomlPackage(text: string, sections: readonly string[]): PackageText {
  const found = new Map<string, PackageText>();
  const lines = text.split(/\r?\n/);
  let at: PackageText | null = null;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.length > LINE_MAX) continue;
    const line = lines[i]!.trim();
    if (line.startsWith("[")) {
      const section = withoutHash(line)
        .trim()
        .replace(/^\[|\]$/g, "")
        .replace(/\s+/g, "");
      at = sections.includes(section) ? {} : null;
      if (at) found.set(section, at);
      continue;
    }
    const kv = at && /^(name|description)\s{0,20}=\s{0,20}/.exec(line);
    if (!at || !kv) continue;
    const value = tomlString(line.slice(kv[0].length), () => lines[++i]);
    if (value !== null) at[kv[1] as keyof PackageText] = value;
  }
  const all = sections.map((s) => found.get(s)).filter((p) => p !== undefined);
  return { name: all.find((p) => p.name)?.name, description: all.find((p) => p.description)?.description };
}

/** The module a go.mod names, or "". */
export const goModule = (text: string): string => /^module[ \t]{1,20}"?([^\s"]{1,200})/m.exec(text)?.[1] ?? "";

// ---------------------------------------------------------------- XML

/** Elements deeper than this end the reading of a file. */
const XML_DEPTH_MAX = 64;
const XML_TEXT_MAX = 1000;

const XML_ENTITIES: Readonly<Record<string, string>> = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&amp;": "&" };
const xmlText = (v: string): string => v.replace(/&(?:lt|gt|quot|apos|amp);/g, (e) => XML_ENTITIES[e]!);

/** `text` with comments and CDATA sections taken out; their line feeds stay, so line numbers hold. */
function withoutXmlComments(text: string): string {
  const out: string[] = [];
  let pos = 0;
  let comment = text.indexOf("<!--");
  let cdata = text.indexOf("<![CDATA[");
  while (comment >= 0 || cdata >= 0) {
    const isComment = cdata < 0 || (comment >= 0 && comment < cdata);
    const start = isComment ? comment : cdata;
    const close = isComment ? "-->" : "]]>";
    const found = text.indexOf(close, start + (isComment ? 4 : 9));
    const end = found < 0 ? text.length : found + close.length;
    out.push(text.slice(pos, start));
    for (let i = start; i < end; i++) if (text.charCodeAt(i) === 10) out.push("\n");
    pos = end;
    // Each search moves forward only, so the two together read the text once.
    if (comment >= 0 && comment < pos) comment = text.indexOf("<!--", pos);
    if (cdata >= 0 && cdata < pos) cdata = text.indexOf("<![CDATA[", pos);
  }
  out.push(text.slice(pos));
  return out.join("");
}

interface XmlVisitor {
  /** `path` is the element names from the root, joined by "/"; `attributes` is the text of the tag after its name. */
  open?: (path: string, attributes: string, line: number) => void;
  /** `text` is the content of an element without child elements, trimmed; "" for any other element. */
  close?: (path: string, text: string) => void;
}

/** Walk the elements of an XML text once. Returns why the reading stopped early, or null. */
function walkXml(raw: string, visit: XmlVisitor): string | null {
  const text = withoutXmlComments(raw);
  const names: string[] = [];
  const paths: string[] = [];
  let line = 1;
  let counted = 0;
  /** Where the content of the innermost element starts, while it has no child element; else -1. */
  let content = -1;
  let pos = 0;
  for (;;) {
    const at = text.indexOf("<", pos);
    if (at < 0) return names.length ? "an element is not closed" : null;
    if (!/^[A-Za-z_/?!]/.test(text.slice(at + 1, at + 2))) {
      pos = at + 1;
      continue;
    }
    let end = at + 1;
    for (let quote = ""; end < text.length; end++) {
      const c = text[end]!;
      if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
    }
    if (end >= text.length) return "a tag is not closed";
    pos = end + 1;
    const first = text[at + 1]!;
    if (first === "?" || first === "!") continue;
    const closing = first === "/";
    const tag = text.slice(at + (closing ? 2 : 1), end);
    const name = /^[A-Za-z_][A-Za-z0-9_.:-]{0,100}/.exec(tag)?.[0];
    if (!name) continue;
    if (closing) {
      const i = names.lastIndexOf(name);
      if (i < 0) continue;
      const leaf = content >= 0 && i === names.length - 1 && at - content <= XML_TEXT_MAX;
      visit.close?.(paths[i]!, leaf ? text.slice(content, at).trim() : "");
      names.length = i;
      paths.length = i;
      content = -1;
      continue;
    }
    for (; counted < at; counted++) if (text.charCodeAt(counted) === 10) line++;
    const path = paths.length ? `${paths[paths.length - 1]}/${name}` : name;
    const empty = tag.endsWith("/");
    visit.open?.(path, tag.slice(name.length, empty ? -1 : undefined), line);
    if (empty) {
      visit.close?.(path, "");
      content = -1;
      continue;
    }
    if (names.length >= XML_DEPTH_MAX) return `elements are nested more than ${XML_DEPTH_MAX} deep`;
    names.push(name);
    paths.push(path);
    content = pos;
  }
}

// ---------------------------------------------------------------- Maven

export interface PomRead {
  /** The project's own artifact ID (not the parent's), or "". */
  artifactId: string;
  /** The project's group, its parent's when it names none itself; "" when that is a property. */
  group: string;
  description: string;
  war: boolean;
  /** `<mainClass>` or the `start-class` property, when the project is not packaged as a pom; else "". */
  mainClass: string;
  /** `group:artifact` of the project's dependencies, those of its profiles included. */
  deps: ManifestDep[];
  notes: string[];
}

const POM_DEPENDENCY = /^project\/(?:profiles\/profile\/)?dependencies\/dependency$/;

/** A `pom.xml`, or null when it has no `<project>` element. Dependency management, plugins and exclusions are not dependencies. */
export function readPom(text: string): PomRead | null {
  const out: PomRead = { artifactId: "", group: "", description: "", war: false, mainClass: "", deps: [], notes: [] };
  let project = false;
  let packaging = "";
  let own = "";
  let inherited = "";
  let dep: { group: string; artifact: string; line: number; dev: boolean } | null = null;
  let unnamed = 0;
  const problem = walkXml(text, {
    open: (path, _attributes, line) => {
      if (path === "project") project = true;
      else if (POM_DEPENDENCY.test(path)) dep = { group: "", artifact: "", line, dev: false };
    },
    close: (path, value) => {
      if (dep && POM_DEPENDENCY.test(path)) {
        if (NAME.test(dep.group) && NAME.test(dep.artifact)) out.deps.push({ name: `${dep.group}:${dep.artifact}`, line: dep.line, ...(dep.dev && { dev: true }) });
        else unnamed++;
        dep = null;
      } else if (dep && path.endsWith("/dependencies/dependency/groupId")) dep.group = value;
      else if (dep && path.endsWith("/dependencies/dependency/artifactId")) dep.artifact = value;
      else if (dep && path.endsWith("/dependencies/dependency/scope")) dep.dev = value === "test";
      else if (path === "project/groupId") own = value;
      else if (path === "project/parent/groupId") inherited = value;
      else if (path === "project/description") out.description = xmlText(value);
      else if (path === "project/artifactId") out.artifactId = NAME.test(value) ? value : "";
      else if (path === "project/packaging") packaging = value;
      else if (!out.mainClass && (path.endsWith("/mainClass") || path === "project/properties/start-class")) {
        if (CLASS_NAME.test(value) && !hasVariable(value)) out.mainClass = value;
      }
    },
  });
  if (!project) return null;
  const group = own || inherited;
  out.group = NAME.test(group) ? group : "";
  out.war = packaging === "war";
  if (packaging === "pom") out.mainClass = "";
  if (problem) out.notes.push(`read in part: ${problem}`);
  if (unnamed) out.notes.push(`${unnamed} dependencies without a plain groupId and artifactId (a property?): not read`);
  return out;
}

// ---------------------------------------------------------------- Gradle

/** A statement longer than this is left out. */
const STATEMENT_MAX = 20_000;
const BLOCK_DEPTH_MAX = 64;

interface Statement {
  text: string;
  line: number;
  /** The first word of the innermost block, or "". */
  block: string;
  /** The first words of all the blocks around it. */
  within: (word: string) => boolean;
}

/**
 * The statements of a Gradle script: split at line ends, `;` and braces outside strings and comments. A line
 * that ends in a comma or inside parentheses goes on in the next.
 */
function gradleStatements(text: string, each: (s: Statement) => void): void {
  const blocks: string[] = [];
  const counts = new Map<string, number>();
  const within = (word: string): boolean => (counts.get(word) ?? 0) > 0;
  let deeper = 0;
  let buffer = "";
  let start = 1;
  let line = 1;
  let parens = 0;
  let last = "";
  let long = false;
  let quote = "";
  const take = (c: string) => {
    if (!buffer) {
      if (c === " " || c === "\t" || c === "\r") return;
      start = line;
    }
    if (buffer.length >= STATEMENT_MAX) long = true;
    else buffer += c;
    if (c !== " " && c !== "\t" && c !== "\r") last = c;
  };
  const flush = () => {
    if (buffer && !long) each({ text: buffer.trimEnd(), line: start, block: blocks[blocks.length - 1] ?? "", within });
    buffer = "";
    last = "";
    long = false;
    parens = 0;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\n") {
      quote = "";
      if (!long && (parens > 0 || last === ",")) take(" ");
      else flush();
      line++;
    } else if (quote) {
      take(c);
      if (c === "\\" && i + 1 < text.length && text[i + 1] !== "\n") take(text[++i]!);
      else if (c === quote) quote = "";
    } else if (c === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i);
      i = (end < 0 ? text.length : end) - 1;
    } else if (c === "/" && text[i + 1] === "*") {
      const found = text.indexOf("*/", i + 2);
      const end = found < 0 ? text.length : found + 2;
      for (let k = i; k < end; k++) if (text[k] === "\n") line++;
      i = end - 1;
    } else if (c === "{") {
      const word = /^[A-Za-z_][A-Za-z0-9_]{0,60}/.exec(buffer)?.[0] ?? "";
      flush();
      if (blocks.length >= BLOCK_DEPTH_MAX) deeper++;
      else {
        blocks.push(word);
        counts.set(word, (counts.get(word) ?? 0) + 1);
      }
    } else if (c === "}") {
      flush();
      if (deeper) deeper--;
      else {
        const word = blocks.pop();
        if (word !== undefined) counts.set(word, counts.get(word)! - 1); // every pushed word was counted
      }
    } else if (c === ";") flush();
    else {
      if (c === '"' || c === "'") quote = c;
      else if (c === "(") parens++;
      else if (c === ")") parens--;
      take(c);
    }
  }
  flush();
}

/** Whether a word names a dependency configuration (`implementation`, `testRuntimeOnly`, `kapt`...). */
const isConfiguration = (word: string): boolean => /(implementation|api|compileonly|runtimeonly|annotationprocessor|compile|runtime)$/i.test(word) || word === "kapt" || word === "ksp";

/** Whether a dependency configuration serves only tests, debugging or the compiler (`testImplementation`, `kapt`). */
const isDevConfiguration = (word: string): boolean => isDevGroup(word.replace(/([a-z])([A-Z])/g, "$1 $2")) || /annotationprocessor$/i.test(word) || /^(?:kapt|ksp)/.test(word);

/** A library taken from the version catalog: `libs.a.b` gives `a.b`. */
export interface CatalogRef {
  ref: string;
  line: number;
  dev?: true;
}

export interface GradleBuildRead {
  /** Whether the build file applies the `war` plugin to its own module. */
  war: boolean;
  mainClass: string;
  description: string;
  /** `group:artifact` of the dependencies written out. */
  deps: ManifestDep[];
  /** The dependencies taken from the version catalog; `catalogDeps` resolves them. */
  catalogRefs: CatalogRef[];
}

const quotedCoordinate = /^["']([A-Za-z0-9_.-]{1,100}):([A-Za-z0-9_.-]{1,100})(?=["':@])/;
const mapGroup = /(?:^|,)\s{0,20}group\s{0,20}[:=]\s{0,20}["']([A-Za-z0-9_.-]{1,100})["']/;
const mapName = /(?:^|,)\s{0,20}name\s{0,20}[:=]\s{0,20}["']([A-Za-z0-9_.-]{1,100})["']/;

/** `text` without the call `name(` at its start. */
function inside(text: string): string {
  return text.startsWith("(") ? text.slice(1).trimStart() : text;
}

/**
 * A `build.gradle` or `build.gradle.kts`. Read: one dependency per statement (a quoted coordinate, the
 * `group`/`name` form or a `libs.` name, also inside `platform(...)`), the `war` plugin and the main class.
 * Constraints, the build script's own classpath and `project(...)` are not dependencies; a plugin or main
 * class set for `subprojects` or `allprojects` is not this module's.
 */
export function readGradleBuild(text: string): GradleBuildRead {
  const out: GradleBuildRead = { war: false, mainClass: "", description: "", deps: [], catalogRefs: [] };
  gradleStatements(text, (s) => {
    const shared = s.within("subprojects") || s.within("allprojects");
    if (!shared) {
      const war = s.block === "plugins" ? /^(?:id[ (]{1,4}["']war["']|`?war`?$)/.test(s.text) : /^apply[ (]{1,4}plugin\s{0,5}[:=]\s{0,5}["']war["']/.test(s.text);
      if (war && !s.text.includes("apply false")) out.war = true;
      const main = /^(?:[A-Za-z]{1,30}\.){0,3}(?:mainClassName|mainClass)(?![A-Za-z0-9_])/.exec(s.text);
      if (main && !out.mainClass) {
        const value = s.text
          .slice(main[0].length)
          .trimStart()
          .replace(/^(?:\.set\(|=|\()/, "")
          .trimStart();
        const name = /^["']([^"']{1,200})["']/.exec(value)?.[1];
        if (name && CLASS_NAME.test(name) && !hasVariable(name)) out.mainClass = name;
      }
    }
    if (!s.block && !out.description) {
      const said = /^description\s{0,20}=?\s{0,20}(?:"([^"]{1,1000})"|'([^']{1,1000})')$/.exec(s.text);
      const words = said?.[1] ?? said?.[2] ?? "";
      if (!hasVariable(words)) out.description = words;
    }
    if (s.within("constraints") || s.within("buildscript") || s.within("dependencyManagement")) return;
    const word = /^[A-Za-z]{1,60}(?![A-Za-z0-9_.])/.exec(s.text)?.[0];
    if (!word || !isConfiguration(word)) return;
    const dev = isDevConfiguration(word) && { dev: true as const };
    let rest = inside(s.text.slice(word.length).trimStart());
    const platform = /^(?:enforcedPlatform|platform)\s{0,20}(?=\()/.exec(rest);
    if (platform) rest = inside(rest.slice(platform[0].length));
    const coordinate = quotedCoordinate.exec(rest);
    const catalog = /^libs\.([A-Za-z0-9_.-]{1,150})/.exec(rest);
    if (coordinate) out.deps.push({ name: `${coordinate[1]}:${coordinate[2]}`, line: s.line, ...dev });
    else if (catalog) {
      const ref = catalog[1]!.endsWith(".get") ? catalog[1]!.slice(0, -4) : catalog[1]!;
      if (!/^(?:bundles|plugins|versions)\./.test(ref)) out.catalogRefs.push({ ref, line: s.line, ...dev });
    } else {
      const group = mapGroup.exec(rest)?.[1];
      const name = mapName.exec(rest)?.[1];
      if (group && name) out.deps.push({ name: `${group}:${name}`, line: s.line, ...dev });
    }
  });
  return out;
}

/** The root project's name in a `settings.gradle(.kts)`, or "". */
export function readRootProjectName(text: string): string {
  let rootName = "";
  gradleStatements(text, (s) => {
    const name = /^rootProject\.name\s{0,20}=\s{0,20}["']([^"']{1,200})["']/.exec(s.text)?.[1];
    if (name && !hasVariable(name)) rootName = name;
  });
  return rootName;
}

/** `a-b`, `a_b` and `a.b` are one catalog alias. */
const alias = (key: string): string => key.replace(/[-_]/g, ".");

/** The `[libraries]` of a version catalog (`gradle/libs.versions.toml`): `group:artifact` by alias. */
export function readVersionCatalog(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let libraries = false;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.length > LINE_MAX) continue;
    const line = withoutHash(raw).trim();
    if (line.startsWith("[")) {
      libraries = line === "[libraries]";
      continue;
    }
    if (!libraries) continue;
    const kv = /^["']?([A-Za-z0-9_.-]{1,150})["']?\s{0,20}=/.exec(line);
    if (!kv) continue;
    const value = line.slice(kv[0].length).trimStart();
    let name: string | null = null;
    if (value.startsWith("{")) {
      const fields = new Map<string, string>();
      for (const f of value.matchAll(/[{,]\s{0,20}(module|group|name)\s{0,20}=\s{0,20}["']([^"']{0,200})["']/g)) fields.set(f[1]!, f[2]!);
      const module = fields.get("module") ?? (fields.has("group") && fields.has("name") ? `${fields.get("group")}:${fields.get("name")}` : "");
      const parts = module.split(":");
      if (parts.length === 2 && parts.every((p) => NAME.test(p))) name = module;
    } else {
      const c = quotedCoordinate.exec(value);
      if (c) name = `${c[1]}:${c[2]}`;
    }
    if (name) out.set(alias(kv[1]!), name);
  }
  return out;
}

/** The dependencies a build file takes from the catalog; `missing` are the names the catalog does not give. */
export function catalogDeps(refs: readonly CatalogRef[], catalog: ReadonlyMap<string, string>): { deps: ManifestDep[]; missing: string[] } {
  const deps: ManifestDep[] = [];
  const missing: string[] = [];
  for (const { ref, line, dev } of refs) {
    const name = catalog.get(alias(ref));
    if (name) deps.push({ name, line, ...(dev && { dev }) });
    else missing.push(ref);
  }
  return { deps, missing };
}

// ---------------------------------------------------------------- Java modules

export type JavaTool = "maven" | "gradle";

/** A folder with a Maven or Gradle build file. */
export interface JavaModule {
  /** Relative to the code root; "" for the root. */
  dir: string;
  buildFile: string;
  tool: JavaTool;
}

/** The build file names, the first one in a folder counting. */
const BUILD_FILES: readonly (readonly [string, JavaTool])[] = [
  ["pom.xml", "maven"],
  ["build.gradle.kts", "gradle"],
  ["build.gradle", "gradle"],
];

const folderOf = (rel: string): string => rel.slice(0, Math.max(rel.lastIndexOf("/"), 0));

/** The modules among `files` (POSIX paths relative to the code root), by folder. */
export function javaModules(files: readonly string[]): Map<string, JavaModule> {
  const found = new Set(files);
  const out = new Map<string, JavaModule>();
  for (const rel of files) {
    const dir = folderOf(rel);
    if (out.has(dir) || !BUILD_FILES.some(([name]) => name === rel.slice(dir ? dir.length + 1 : 0))) continue;
    for (const [name, tool] of BUILD_FILES) {
      const buildFile = dir ? `${dir}/${name}` : name;
      if (found.has(buildFile)) {
        out.set(dir, { dir, buildFile, tool });
        break;
      }
    }
  }
  return out;
}

/** The module a file belongs to: the one whose build file is nearest above it, or null. */
export function moduleOf(rel: string, modules: ReadonlyMap<string, JavaModule>): JavaModule | null {
  for (let dir = folderOf(rel); ; dir = folderOf(dir)) {
    const m = modules.get(dir);
    if (m || !dir) return m ?? null;
  }
}

/** A module's own name: the artifact ID, else its folder's name; for the root the root project's name, else ".". */
export function moduleName(dir: string, artifactId = "", rootName = ""): string {
  return artifactId || (dir ? dir.slice(dir.lastIndexOf("/") + 1) : rootName || ".");
}

/** A source file that looks like an entry point, and why ("has a main method"). */
export interface EntryHit {
  path: string;
  reason: string;
}

/** The entry point of each module (by its folder): of its hits that are not test files, the first in path order. */
export function moduleEntries(hits: readonly EntryHit[], modules: ReadonlyMap<string, JavaModule>, isTest: (path: string) => boolean): Map<string, EntryHit> {
  const out = new Map<string, EntryHit>();
  for (const hit of hits) {
    const m = moduleOf(hit.path, modules);
    if (!m || isTest(hit.path)) continue;
    const first = out.get(m.dir);
    if (!first || hit.path < first.path) out.set(m.dir, hit);
  }
  return out;
}

/**
 * The detail of a module's container fact, or null for a library: a module is a container when it is packaged
 * as a war, its build file names a main class, or one of its source files looks like an entry point.
 */
export function containerDetail(tool: JavaTool, build: { war: boolean; mainClass: string }, entry: EntryHit | null): string | null {
  const why = build.war ? "packaging war" : build.mainClass ? `main class ${build.mainClass}` : entry ? `${entry.path} ${entry.reason}` : "";
  return why ? `${tool} module; ${why}` : null;
}

// ---------------------------------------------------------------- Cargo, Bundler, Composer, .NET

/** The crates a `Cargo.toml` depends on; a renamed dependency by its `package` name. */
export function readCargo(text: string): ManifestDep[] {
  /** By section and key, so that `package` can replace the name. */
  const found = new Map<string, ManifestDep>();
  let section = "";
  let table = "";
  let inDependencies = false;
  let dev: { dev?: true } = {};
  text.split(/\r?\n/).forEach((raw, i) => {
    if (raw.length > LINE_MAX) return;
    const line = withoutHash(raw).trim();
    const n = i + 1;
    if (line.startsWith("[")) {
      inDependencies = false;
      table = "";
      if (!line.endsWith("]")) return;
      section = line.slice(line.startsWith("[[") ? 2 : 1, line.startsWith("[[") ? -2 : -1).trim();
      const m = /(?:^|\.)((?:dev-|build-)?dependencies)(?:\.["']?([A-Za-z0-9_-]{1,100})["']?)?$/.exec(section);
      if (!m) return;
      dev = m[1] === "dependencies" ? {} : { dev: true };
      const prefix = section.slice(0, m.index);
      if (prefix && !prefix.startsWith("target.") && !(prefix === "workspace" && m[1] === "dependencies")) return;
      if (m[2]) {
        table = `${section}\n${m[2]}`;
        found.set(table, { name: m[2], line: n, ...dev });
      } else inDependencies = true;
      return;
    }
    if (!inDependencies && !table) return;
    const kv = /^["']?([A-Za-z0-9_-]{1,100})["']?\s{0,20}([.=])/.exec(line);
    if (!kv) return;
    const key = kv[1]!;
    const rest = line.slice(kv[0].length).trimStart();
    const packageField = /^package\s{0,20}=\s{0,20}["']([A-Za-z0-9_-]{1,100})["']/;
    if (table) {
      const renamed = key === "package" && kv[2] === "=" ? /^["']([A-Za-z0-9_-]{1,100})["']/.exec(rest)?.[1] : undefined;
      if (renamed) found.set(table, { ...found.get(table)!, name: renamed }); // set with the table's header
      return;
    }
    const id = `${section}\n${key}`;
    const renamed = kv[2] === "." ? packageField.exec(rest)?.[1] : /[{,]\s{0,20}package\s{0,20}=\s{0,20}["']([A-Za-z0-9_-]{1,100})["']/.exec(rest)?.[1];
    if (renamed) found.set(id, { name: renamed, line: found.get(id)?.line ?? n, ...dev });
    else if (!found.has(id)) found.set(id, { name: key, line: n, ...dev });
  });
  return [...found.values()];
}

/** The names in `:development, :test` or `[:development, "test"]`. */
const gemGroups = (text: string): string[] => [...text.matchAll(/[:"']([A-Za-z_][A-Za-z0-9_]{0,60})/g)].map((m) => m[1]!);
const allDev = (groups: string[]): boolean => groups.length > 0 && groups.every(isDevGroup);
/** `group: :test`, `groups: [...]` and `:group => :test` behind a gem's name. */
const GEM_GROUP = /(?:(?<![A-Za-z0-9_])groups?:|:groups?\s{0,5}=>)\s{0,5}(\[[^\]]{0,200}\]|[:"'][A-Za-z0-9_]{1,60})/;

/** A line that opens a block with no `do`; `x = if …` opens one too. */
const RUBY_BLOCK = /^(?:[A-Za-z0-9_@$.]{1,100}\s{0,5}(?:\|\|)?=\s{0,5})?(?:if|unless|case|begin|while|until|def|class|module)(?![A-Za-z0-9_])/;

/** The gems a `Gemfile` names with `gem "x"`; those of a `group :development, :test do` block or with such a `group:` as dev. */
export function readGemfile(text: string): ManifestDep[] {
  const out: ManifestDep[] = [];
  /** The blocks around the line: whether each is a group for development only. */
  const blocks: boolean[] = [];
  let inDev = 0;
  let comment = false;
  text.split(/\r?\n/).forEach((raw, i) => {
    if (raw.startsWith("=begin")) comment = true;
    else if (raw.startsWith("=end")) comment = false;
    if (comment || raw.length > LINE_MAX) return;
    const line = withoutHash(raw).trim();
    if (/^end(?![A-Za-z0-9_])/.test(line)) {
      if (blocks.pop()) inDev--;
      return;
    }
    if (/(?<![A-Za-z0-9_])do(?:\s{0,5}\|[^|]{0,60}\|)?$/.test(line) || (RUBY_BLOCK.test(line) && !/(?<![A-Za-z0-9_])end$/.test(line))) {
      const dev = /^group[ \t(]/.test(line) && allDev(gemGroups(line));
      blocks.push(dev);
      if (dev) inDev++;
      return;
    }
    if (!/^gem[ \t(]/.test(line)) return;
    const name = /^["']([A-Za-z0-9_.-]{1,100})["']/.exec(inside(line.slice(3).trimStart()))?.[1];
    const dev = inDev > 0 || allDev(gemGroups(GEM_GROUP.exec(line)?.[1] ?? ""));
    if (name) out.push({ name, line: i + 1, ...(dev && { dev: true }) });
  });
  return out;
}

/** The packages of a `composer.json` (`vendor/name`; PHP itself and its extensions are not packages), or null if it is not a JSON object. */
export function readComposerJson(text: string): ManifestDep[] | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(data)) return null;
  // The first line of each key, found in one pass.
  const lines = new Map<string, number>();
  text.split(/\r?\n/).forEach((raw, i) => {
    for (const m of raw.replaceAll("\\/", "/").matchAll(/"([^"\\]{1,200})"\s{0,20}:/g)) if (!lines.has(m[1]!)) lines.set(m[1]!, i + 1);
  });
  const out: ManifestDep[] = [];
  for (const k of ["require", "require-dev"]) {
    const o = data[k];
    if (!isObj(o)) continue;
    for (const name of Object.keys(o)) if (/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(name)) out.push({ name, line: lines.get(name) ?? 1 });
  }
  return out;
}

/** What a `composer.json` says it is, and the packages it asks for only under `require-dev`. */
export function composerPackage(text: string): PackageText & { dev: ReadonlySet<string> } {
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    // Said by `readComposerJson`.
  }
  if (!isObj(data)) return { dev: new Set() };
  const used = isObj(data.require) ? data.require : {};
  const dev = isObj(data["require-dev"]) ? Object.keys(data["require-dev"]) : [];
  return { ...jsonPackage(data), dev: new Set(dev.filter((name) => !Object.hasOwn(used, name))) };
}

/** `name` and `description` of a `package.json` or a `composer.json`. */
export function jsonPackage(data: Readonly<Record<string, unknown>>): PackageText {
  const textOf = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
  return { name: textOf(data.name), description: textOf(data.description) };
}

/**
 * The `<PackageReference Include="...">` packages of a `.csproj`, `.fsproj` or `.vbproj`, and what the project says it is
 * (`PackageId`, else `AssemblyName`). `PrivateAssets="all"` marks a tool of the build.
 */
export function readDotnetProject(text: string): PackageText & { deps: ManifestDep[]; notes: string[] } {
  const deps: ManifestDep[] = [];
  const said = new Map<string, string>();
  const problem = walkXml(text, {
    open: (path, attributes, line) => {
      if (path !== "PackageReference" && !path.endsWith("/PackageReference")) return;
      if (attributes.length > LINE_MAX) return;
      const found = /(?:^|\s)Include\s{0,20}=\s{0,20}(?:"([^"]{1,200})"|'([^']{1,200})')/.exec(attributes);
      const name = found?.[1] ?? found?.[2];
      const dev = /(?:^|\s)PrivateAssets\s{0,20}=\s{0,20}["']all["']/i.test(attributes);
      if (name && NAME.test(name)) deps.push({ name, line, ...(dev && { dev: true }) });
    },
    close: (path, value) => {
      const key = /^Project\/PropertyGroup\/(PackageId|AssemblyName|Description)$/.exec(path)?.[1];
      if (key && value && !hasVariable(value) && !said.has(key)) said.set(key, xmlText(value));
    },
  });
  return { name: said.get("PackageId") ?? said.get("AssemblyName"), description: said.get("Description"), deps, notes: problem ? [`read in part: ${problem}`] : [] };
}

// ---------------------------------------------------------------- README

/** Only the start of a README is read. */
const README_READ = 64 * 1024;
/** `[text](target)` and `[text][ref]`. */
const MD_LINK = /\[[^[\]]*\](?:\([^()]*\)|\[[^[\]]*\])/g;
/** A heading, a list item, a table row, a rule, a link definition, a directive or a template line. */
const MD_BLOCK = /^(?:#{1,6}(?:\s|$)|[-*+]\s|\d{1,9}[.)]\s|\||(?:[-*_]\s*){3,}$|\[[^\]]*\]:|:::|\{[%{])/;
/** The line under a heading (`====`, `----`) or under the names of a table's columns. */
const MD_UNDERLINE = /^[-=|:\s]+$/;

/** A line of images (badges) or of links alone. */
function isDecoration(line: string): boolean {
  if (line.includes("![")) return true;
  const rest = line.replace(MD_LINK, "");
  return rest !== line && !/[\p{L}\p{N}]/u.test(rest);
}

/** Prose: three words or more (scripts without blanks: eight characters or more), no HTML, no table of contents. */
function isProse(text: string): boolean {
  if (/<(?!https?:|mailto:)[A-Za-z/!]/.test(text) || /^\W{0,10}table of contents(?!\w)/i.test(text)) return false;
  const words = text.split(" ").filter((w) => /\p{L}/u.test(w)).length;
  return words >= 3 || (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g)?.length ?? 0) >= 8;
}

/**
 * The first paragraph of prose of a README, on one line, and the line it starts on; null when there is none in the first
 * 64 KB. Its words stand as they are in the file, marks included, so that a person's evidence can be looked up there. Front
 * matter, headings, badges, lists, tables, quotes of several lines, code and HTML are passed over. Each line is looked at once.
 */
export function readReadme(text: string): { line: number; text: string } | null {
  const lines = text
    .slice(0, README_READ)
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/);
  const at = (i: number): string => (lines[i] ?? "").trim();
  const paragraph: string[] = [];
  let start = 0;
  let inList = false;
  /** The paragraph so far, when it is prose; it starts anew in any case. */
  const take = (): { line: number; text: string } | null => {
    const joined = paragraph.join(" ").replace(/\s+/g, " ").trim();
    paragraph.length = 0;
    return isProse(joined) ? { line: start, text: joined } : null;
  };
  let i = 0;
  if (at(0) === "---" || at(0) === "+++") {
    let end = 1;
    while (end < lines.length && at(end) !== at(0) && at(end) !== "...") end++;
    if (end < lines.length) i = end + 1;
  }
  const toBlank = () => {
    while (i + 1 < lines.length && at(i + 1)) i++;
  };
  const past = (mark: string) => {
    for (let from = 1; i < lines.length && !lines[i]!.slice(from).toLowerCase().includes(mark); from = 0) i++;
  };
  for (; i <= lines.length; i++) {
    const line = at(i);
    const raw = lines[i] ?? "";
    if (paragraph.length && MD_UNDERLINE.test(line)) {
      paragraph.length = 0;
      if (line.includes("|")) toBlank();
      continue;
    }
    const fence = /^(?:`{3,}|~{3,})/.exec(line)?.[0];
    const code = !paragraph.length && /^(?: {4}|\t)/.test(raw);
    const html = /^<(?!https?:|mailto:)[A-Za-z/!?]/.test(line);
    const quote = line.startsWith(">");
    const block = MD_BLOCK.test(line);
    if (line && !fence && !code && !html && !quote && !block && !isDecoration(line)) {
      // Behind a list an indented line still belongs to it.
      if (inList && !paragraph.length && /^\s{2}/.test(raw)) continue;
      inList = false;
      if (!paragraph.length) start = i + 1;
      paragraph.push(line);
      continue;
    }
    const found = paragraph.length ? take() : null;
    if (found) return found;
    if (fence) {
      do i++;
      while (i < lines.length && !(at(i).startsWith(fence) && !/[^`~]/.test(at(i))));
    } else if (html) {
      const tag = /^<(pre|script|style|textarea)(?![A-Za-z0-9])/i.exec(line)?.[1];
      if (line.startsWith("<!--")) past("-->");
      else if (tag) past(`</${tag.toLowerCase()}`);
      else toBlank();
    } else if (quote) {
      const said = line.replace(/^>\s?/, "").trim();
      const alone = !at(i + 1);
      if (alone && !said.startsWith("[!") && !MD_BLOCK.test(said) && !isDecoration(said) && isProse(said)) return { line: i + 1, text: said.replace(/\s+/g, " ") };
      toBlank();
    } else if (block && !line.startsWith("#")) {
      inList = /^(?:[-*+]|\d{1,9}[.)])\s/.test(line) && !/^(?:[-*]\s*){3,}$/.test(line);
      if (inList || line.startsWith("|")) toBlank();
    } else if (line) inList = false;
  }
  return null;
}
