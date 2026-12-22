/**
 * Where an imported text leads (Wave 5b, COD-06): from the text of an import to the files it means, by a rule of the language's
 * pack (`ResolveRule` in codePatterns.ts says which places are tried, and in which order). Nothing here knows a language.
 *
 * It works on a list of paths. An answer is always one of them, so whatever a text or a project file says, it leads nowhere
 * outside the list. It reads nothing itself: the caller gives the texts of the project files and the names a file defines.
 *
 * Speed: the code is not trusted, so the work for one import does not grow with the number of files that could match it.
 * - A text is looked for by its end in a sorted list of the paths turned round, and what was found is kept for the next text
 *   with that end; step 4 then only asks which of the importing file's folders stands before one of the matches.
 * - What is read of the project files has a limit (PROJECT_FILES_MAX, PREFIXES_MAX), and so has the number of folders tried for
 *   one text (PREFIX_FOLDERS_MAX, TAIL_FOLDERS_MAX), and the length and depth of a path that counts at all. A text that leads
 *   nowhere because of such a number is told as unknown, not as a library.
 * - The files of a folder are listed once; the importing file is left out of a list when it is looked at, not by a list of its own.
 */

import path from "node:path";
import { cleanRel } from "./codeFiles.js";
import { SHORTEST_TAIL, type LanguagePack, type ProjectFile, type ResolveRule } from "./codePatterns.js";
import { isTestFile, matchesStar } from "./codeReader.js";
import { isCodeFile } from "./fileTypes.js";
import { isHidden } from "./util.js";

const posix = path.posix;

/** Of the files of a folder that an import names, at most this many are given one by one. */
export const FOLDER_FILES_MAX = 20;
/** At most this many project files are read for one rule, those nearest to the code folder first. */
export const PROJECT_FILES_MAX = 200;
/** At most this many prefixes are taken from them. */
export const PREFIXES_MAX = 1000;
/** Of the folders that the prefixes of one text stand for, at most this many are tried. */
export const PREFIX_FOLDERS_MAX = 20;
/** Of the folders whose path ends in a text, at most this many are looked at. With more, a definition in one of them says nothing. */
export const TAIL_FOLDERS_MAX = 50;
/** A path that is longer, or has more segments, is not known: no project has one, and each folder above a file is tried. */
const PATH_CHARS_MAX = 1000;
const PATH_DEPTH_MAX = 64;
/** With `member`, how many segments at the end of a text may be inside a file: something in it, or in a type there. */
const MEMBER_DEPTH_MAX = 2;
/** At most this many answers to "which paths end in this?" are kept. */
const TAILS_KEPT_MAX = 100_000;

/** Whether a path can be one that an import leads to: clean, inside the code folder, and with no dot segment. */
export const canBeNamed = (file: string): boolean => file.length <= PATH_CHARS_MAX && file !== "" && cleanRel(file) === file && !isHidden(file) && file.split("/").length <= PATH_DEPTH_MAX;

/** Where an import leads. */
export type Target =
  | { kind: "one"; file: string }
  /**
   * The files of a folder that count for the importing file, in path order, at most FOLDER_FILES_MAX. The code folder is "".
   * `all`: given when there are more: every one of them, and the importing file if it is in the folder.
   */
  | { kind: "folder"; folder: string; files: readonly string[]; all?: readonly string[] }
  /**
   * Several files match, in one or more lists. The importing file may be in a list, and is not counted. `text`: what matched them.
   * `more`: a limit left places out, so there may be others.
   */
  | { kind: "several"; text: string; lists: readonly (readonly string[])[]; matches: number; more?: true }
  /** Nothing matches, but a limit left places out: it is a library, or any file. */
  | { kind: "unknown" };

/** The names a file defines. A method is in a class, so a name of its own comes first. */
export interface DefinedNames {
  own: readonly string[];
  methods: readonly string[];
}

/** What the resolver asks of its caller. */
export interface ResolverSource {
  /** The texts of project files: null for one that cannot be read. */
  texts(files: readonly string[]): Iterable<readonly [string, string | null]>;
  /** Undefined when the file was not read for that yet (see `Resolver.waiting`). */
  names(file: string): DefinedNames | undefined;
}

const join = (folder: string, rest: string): string => (folder && rest ? `${folder}/${rest}` : folder || rest);
const folderOf = (file: string): string => file.slice(0, Math.max(0, file.lastIndexOf("/")));
const baseOf = (file: string): string => file.slice(file.lastIndexOf("/") + 1);
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The extensions of the files that count in a folder: those of the pack's languages, and those that the rule puts behind a text. */
export function extensionsOf(pack: LanguagePack, rule: ResolveRule): ReadonlySet<string> {
  return new Set([...pack.languages.flatMap((l) => l.extensions), ...rule.endings.filter((e) => /^\.\w+$/.test(e))]);
}

// ------------------------------------------------------------------ paths by their end

/** The paths that end in a text. */
interface Tail {
  /** In path order. */
  paths: readonly string[];
  /** What stands before the text in each: a folder ("" for the code folder). */
  before: ReadonlySet<string>;
}

/** A list of paths that can be asked for one of them, and for those that end in some segments. */
class Paths {
  private readonly all: ReadonlySet<string>;
  /** Each path with its segments in the other order and a slash behind each, sorted: those with the same end stand together. */
  private turned: { ends: string[]; paths: string[] } | null = null;
  private readonly tails = new Map<string, Tail | null>();

  constructor(private readonly list: readonly string[]) {
    this.all = new Set(list);
  }

  has(p: string): boolean {
    return this.all.has(p);
  }

  endingIn(tail: string): Tail | null {
    let found = this.tails.get(tail);
    if (found === undefined) {
      found = this.search(tail);
      if (this.tails.size < TAILS_KEPT_MAX) this.tails.set(tail, found);
    }
    return found;
  }

  private search(tail: string): Tail | null {
    const { ends, paths } = (this.turned ??= this.turn());
    const start = turn(tail);
    const from = firstAtLeast(ends, start);
    if (!ends[from]?.startsWith(start)) return null;
    // "0" is the character behind "/": the first path that no longer starts with these segments.
    const found = paths.slice(from, firstAtLeast(ends, `${start.slice(0, -1)}0`));
    return { paths: found.sort(), before: new Set(found.map((p) => p.slice(0, Math.max(0, p.length - tail.length - 1)))) };
  }

  private turn(): { ends: string[]; paths: string[] } {
    const all = this.list.map((path) => ({ end: turn(path), path })).sort((a, b) => byText(a.end, b.end));
    return { ends: all.map((x) => x.end), paths: all.map((x) => x.path) };
  }
}

const turn = (p: string): string => `${p.split("/").reverse().join("/")}/`;

/** The index of the first entry of a sorted list that is not before `text`. */
function firstAtLeast(sorted: readonly string[], text: string): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((sorted[mid] ?? "") < text) low = mid + 1;
    else high = mid;
  }
  return low;
}

// ------------------------------------------------------------------ project files

/** A folder that a prefix stands for, and the folder of the project file that says so. */
interface PrefixFolder {
  folder: string;
  project: string;
}

/** What the project files of a rule say. */
interface Projects {
  /** The folders that hold one, with the folder the project's code starts in. */
  roots: ReadonlyMap<string, string>;
  /** By prefix, without the separator at its end. */
  prefixes: ReadonlyMap<string, readonly PrefixFolder[]>;
  /** The most segments of a prefix. */
  longest: number;
  /** A limit left some out, or one could not be read: there may be other prefixes. */
  cut: boolean;
}

// ------------------------------------------------------------------ the resolver

/** Files of a folder, in path order. The importing file may be one. */
interface FolderFiles {
  all: readonly string[];
  /** Without the test files. */
  code: readonly string[];
}
const NO_FILES: FolderFiles = { all: [], code: [] };

/** The files of a folder by the names they define. */
type Definers = Readonly<Record<keyof DefinedNames, ReadonlyMap<string, FolderFiles>>>;

/** An imported text, taken apart. */
interface Asked {
  /** The folders it starts from when it starts at the importing file, in the order to try; null when it does not. */
  starts: readonly string[] | null;
  /** Whether the other places are tried. */
  elsewhere: boolean;
  segments: readonly string[];
  /** It ends in the separator, so it names a folder. */
  inside: boolean;
}

/** Folders that a text names: those of the steps before the last, in order, and those whose path ends in it (`more`: not all of them). */
interface Folders {
  near: readonly string[];
  far: readonly string[];
  more?: boolean;
  /** A limit left places out: `more`, or of the prefixes. */
  cut: boolean;
}

/** Finds the files of imports among a fixed list of paths. One serves many importing files, one after the other. */
export class Resolver {
  private readonly files: Paths;
  private readonly folders: Paths;
  private readonly inFolder = new Map<string, string[]>();
  private readonly projectFiles = new Map<string, readonly string[]>();
  private readonly projects = new Map<ResolveRule, Projects>();
  private readonly folderFiles = new Map<ResolveRule, Map<string, FolderFiles>>();
  /** For a rule and a folder, the files that define a name; null while the names of its files are waited for. */
  private readonly definers = new Map<ResolveRule, Map<string, Definers | null>>();
  private readonly wanted = new Set<string>();

  /** `list`: every path an import may lead to (`canBeNamed`), each once. */
  constructor(
    private readonly list: readonly string[],
    private readonly source: ResolverSource,
  ) {
    const withCode = new Set<string>();
    for (const file of [...list].sort()) {
      const folder = folderOf(file);
      const there = this.inFolder.get(folder);
      if (there) there.push(file);
      else this.inFolder.set(folder, [file]);
      if (isCodeFile(file)) withCode.add(folder);
    }
    this.files = new Paths(list);
    this.folders = new Paths([...withCode]);
  }

  /** The imports of one file: gives what tells where a text of the file leads by one of the rules of its pack. */
  from(file: string, pack: LanguagePack): (spec: string, rule: string) => Target | null {
    const sites = new Map<string, Site | null>();
    return (spec, name) => {
      let site = sites.get(name);
      if (site === undefined) {
        const rule = pack.resolve?.[name];
        sites.set(name, (site = rule ? new Site(this, file, pack, rule) : null));
      }
      return site?.target(spec) ?? null;
    };
  }

  /**
   * The files whose names (`ResolverSource.names`) an answer had to do without. The caller reads them and asks for the target
   * again: until then, it is as if they defined nothing.
   */
  waiting(): string[] {
    const files = [...this.wanted];
    this.wanted.clear();
    for (const folders of this.definers.values()) for (const [folder, byName] of folders) if (byName === null) folders.delete(folder);
    return files;
  }

  hasFile(file: string): boolean {
    return this.files.has(file);
  }
  hasFolder(folder: string): boolean {
    return this.folders.has(folder);
  }
  filesEndingIn(tail: string): Tail | null {
    return this.files.endingIn(tail);
  }
  foldersEndingIn(tail: string): Tail | null {
    return this.folders.endingIn(tail);
  }

  /** The files directly in a folder that count for a rule. */
  filesIn(folder: string, pack: LanguagePack, rule: ResolveRule): FolderFiles {
    const kept = keptMap(this.folderFiles, rule);
    let files = kept.get(folder);
    if (!files) {
      const counts = extensionsOf(pack, rule);
      const all = (this.inFolder.get(folder) ?? []).filter((f) => counts.has(posix.extname(f).toLowerCase()));
      kept.set(folder, (files = { all, code: all.filter((f) => !isTestFile(f)) }));
    }
    return files;
  }

  /** Those of them that define `name`, as one of their own or as a method. */
  definersOf(name: string, as: keyof DefinedNames, folder: string, pack: LanguagePack, rule: ResolveRule): FolderFiles {
    const kept = keptMap(this.definers, rule);
    let byName = kept.get(folder);
    if (byName === undefined) {
      const { all } = this.filesIn(folder, pack, rule);
      const missing = all.filter((f) => this.source.names(f) === undefined);
      for (const f of missing) this.wanted.add(f);
      kept.set(folder, (byName = missing.length ? null : { own: namesOf(all, "own", this.source), methods: namesOf(all, "methods", this.source) }));
    }
    return byName?.[as].get(name) ?? NO_FILES;
  }

  projectsOf(rule: ResolveRule): Projects {
    let projects = this.projects.get(rule);
    if (!projects) this.projects.set(rule, (projects = this.readProjects(rule)));
    return projects;
  }

  private readProjects(rule: ResolveRule): Projects {
    const roots = new Map<string, string>();
    const prefixes = new Map<string, PrefixFolder[]>();
    let longest = 0;
    let cut = false;
    const left = { prefixes: PREFIXES_MAX };
    const add = (prefix: string, folder: string | null, project: string): void => {
      const text = prefix.replaceAll("\\\\", "\\");
      const clean = text.endsWith(rule.separator) ? text.slice(0, -rule.separator.length) : text;
      if (!clean || folder === null) return;
      if (left.prefixes-- <= 0) {
        cut = true;
        return;
      }
      for (const p of new Set([clean, clean.replaceAll("-", "_")])) {
        const there = prefixes.get(p);
        if (there) there.push({ folder, project });
        else prefixes.set(p, [{ folder, project }]);
        longest = Math.max(longest, p.split(rule.separator).length);
      }
    };
    // Each file is read once, whatever number of entries is about it.
    const found = new Map<string, ProjectFile[]>();
    for (const entry of rule.projectFiles ?? []) {
      for (const file of this.namedLike(entry.file)) {
        const project = folderOf(file);
        if (!roots.has(project)) roots.set(project, cleanRel(join(project, entry.dir ?? "")) ?? project);
        const entries = found.get(file);
        if (entries) entries.push(entry);
        else found.set(file, [entry]);
      }
    }
    const depth = (file: string): number => file.split("/").length;
    const files = [...found.keys()].sort((a, b) => depth(a) - depth(b) || byText(a, b)).slice(0, PROJECT_FILES_MAX);
    if (found.size > files.length) cut = true;
    const read = files.filter((f) => found.get(f)?.some((e) => e.pattern));
    const texts = new Map(read.length ? this.source.texts(read) : []);
    for (const file of files) {
      const project = folderOf(file);
      for (const entry of found.get(file) ?? []) {
        const own = entry.dir ?? "";
        if (!entry.pattern) {
          const star = entry.file.indexOf("*");
          const name = baseOf(file);
          add(star < 0 ? name : name.slice(star, name.length - (entry.file.length - star - 1)), cleanRel(join(project, own)), project);
          continue;
        }
        const text = texts.get(file) ?? null;
        if (text === null) cut = true;
        for (const m of (text ?? "").matchAll(new RegExp(entry.pattern.source, "gm"))) {
          if (cut && left.prefixes <= 0) break;
          add(m.groups?.prefix ?? "", cleanRel(join(project, m.groups?.dir ?? own)), project);
        }
      }
    }
    return { roots, prefixes, longest, cut };
  }

  /** The files with a name like that of a project file (one `*` for any text). */
  private namedLike(name: string): readonly string[] {
    let files = this.projectFiles.get(name);
    if (!files) this.projectFiles.set(name, (files = this.list.filter((f) => matchesStar(name, baseOf(f)))));
    return files;
  }
}

function keptMap<V>(all: Map<ResolveRule, Map<string, V>>, rule: ResolveRule): Map<string, V> {
  let kept = all.get(rule);
  if (!kept) all.set(rule, (kept = new Map()));
  return kept;
}

function namesOf(files: readonly string[], as: keyof DefinedNames, source: ResolverSource): Map<string, FolderFiles> {
  const byName = new Map<string, { all: string[]; code: string[] }>();
  for (const file of files) {
    const test = isTestFile(file);
    for (const name of new Set(source.names(file)?.[as])) {
      let there = byName.get(name);
      if (!there) byName.set(name, (there = { all: [], code: [] }));
      there.all.push(file);
      if (!test) there.code.push(file);
    }
  }
  return byName;
}

// ------------------------------------------------------------------ one importing file and one rule

/** Nothing to import: the text names the importing file itself, so no other place is tried. */
const ITSELF = "itself";

class Site {
  /** The folder of the file, and each folder above it up to the code folder (""). */
  private readonly above: readonly string[];
  private readonly test: boolean;
  private readonly shortest: number;
  private readonly outside: RegExp | null;
  /** The folders of step 4, in order; made when the first text comes that far. */
  private places: readonly string[] | null = null;
  /** The folders of a text that starts at the root; made for the first one. */
  private roots: readonly string[] | null = null;
  private readonly prefixFolders = new Map<string, readonly string[]>();
  private readonly folders = new Map<string, Folders>();
  private readonly answers = new Map<string, Target | null>();
  /** Set when a limit left out a place where the text being looked for could be. */
  private cut = false;

  constructor(
    private readonly all: Resolver,
    private readonly file: string,
    private readonly pack: LanguagePack,
    private readonly rule: ResolveRule,
  ) {
    const above: string[] = [];
    for (let folder = folderOf(file); folder; folder = folderOf(folder)) above.push(folder);
    above.push("");
    this.above = above;
    this.test = isTestFile(file);
    this.shortest = rule.shortestTail ?? SHORTEST_TAIL;
    this.outside = rule.outside ? new RegExp(rule.outside.source, "y") : null;
  }

  target(spec: string): Target | null {
    let answer = this.answers.get(spec);
    if (answer === undefined) this.answers.set(spec, (answer = this.answer(spec)));
    return answer;
  }

  private answer(spec: string): Target | null {
    this.cut = false;
    const found = this.find(spec);
    if (found === ITSELF) return null;
    if (!this.cut) return found;
    if (!found) return { kind: "unknown" };
    return found.kind === "several" ? { ...found, more: true } : found;
  }

  private find(spec: string): Target | typeof ITSELF | null {
    const { rule } = this;
    const asked = this.take(spec);
    if (!asked) return null;
    const { segments } = asked;
    if (rule.folder) return this.folderTarget(this.foldersOf(asked), segments);
    const last = segments[segments.length - 1];
    const all = last !== undefined && rule.wildcards?.includes(last) === true;
    const named: Asked = all ? { ...asked, segments: segments.slice(0, -1) } : asked;
    if (!named.segments.length && !named.starts) return null;
    const whole = this.fileOf(named);
    if (whole) return whole;
    if (all && !rule.endings.some((e) => e.startsWith("/"))) {
      const folder = this.folderTarget(this.foldersOf(named), named.segments);
      if (folder) return folder;
    }
    if (!rule.member) return null;
    for (let depth = 1; depth <= MEMBER_DEPTH_MAX; depth++) {
      const member = named.segments[named.segments.length - depth];
      if (member === undefined) return null;
      const rest: Asked = { ...named, segments: named.segments.slice(0, -depth), inside: false };
      const holder = this.fileOf(rest);
      if (holder) return holder;
      if (rule.member !== "folder") continue;
      const folders = this.foldersOf(rest, named.segments.length);
      const definer = this.memberTarget(folders, member, named.segments);
      if (definer) return definer;
      // Nothing but its name speaks for the folder: a single common one would be there by chance.
      const folder = depth === 1 && (rest.starts || rest.segments.length >= this.shortest) ? this.folderTarget(folders, named.segments) : null;
      if (folder) return folder;
    }
    return null;
  }

  /** Takes a text apart; null when it can lead nowhere. */
  private take(spec: string): Asked | null {
    const { rule, above } = this;
    const { relative, separator } = rule;
    let text = spec;
    for (const drop of rule.drops ?? []) text = text.replaceAll(drop, "");
    if (text.includes("\0") || (separator !== "\\" && text.includes("\\"))) return null;
    /** How many folders up from the importing file's own it starts; null when it does not start there. */
    let up: number | "root" | null = null;
    let fromTop = false;
    if (relative === "dots") {
      let dots = 0;
      while (text[dots] === ".") dots++;
      if (dots) up = dots - 1;
      text = text.slice(dots);
    }
    const segments = text ? text.split(separator) : [];
    if (typeof relative === "object") {
      if (segments[0] === relative.root) {
        up = "root";
        segments.shift();
      } else {
        if (segments[0] === relative.here) {
          up = 0;
          segments.shift();
        }
        for (; segments[0] === relative.up; segments.shift()) up = (up ?? 0) + 1;
      }
    } else if (relative && relative !== "dots") {
      if (relative !== "path") {
        up = 0;
        fromTop = segments.length > 1 && segments[0] === "";
        if (fromTop) segments.shift();
      }
      for (; segments[0] === "." || segments[0] === ".."; segments.shift()) up = (up ?? 0) + (segments[0] === ".." ? 1 : 0);
    }
    const inside = segments[segments.length - 1] === "";
    if (inside) segments.pop();
    if (segments.some((s) => s === "" || s === "." || s === "..")) return null;
    let starts: readonly string[] | null = null;
    if (up === "root") {
      starts = this.roots ??= this.rootFolders();
    } else if (up !== null) {
      const folders = this.ownFolders();
      const start = folders[up];
      if (start === undefined) return null; // above the code folder
      starts = up === 0 && folders.length > above.length ? folders.slice(0, 2) : [start];
    }
    if (this.outside) this.outside.lastIndex = 0;
    const elsewhere = (up === null || (relative === "first" && up === 0 && !fromTop)) && !this.outside?.test(text);
    return starts || (elsewhere && segments.length) ? { starts, elsewhere, segments, inside } : null;
  }

  /** The folder a text of the file starts from when it goes no folder up, and those above it. */
  private ownFolders(): readonly string[] {
    const { rule, above, file } = this;
    if (!rule.folderFiles) return above;
    const own = file.slice(0, file.length - posix.extname(file).length);
    return rule.folderFiles.includes(baseOf(own)) ? above : [own, ...above];
  }

  /**
   * Where a text of the file starts when it starts at the root: the folder that the code of the nearest project starts in. A file
   * outside that folder belongs to code that starts elsewhere in the project, and nothing says where: the folder directly in the
   * project's is tried, and the topmost folder that has a file of its own, the higher of the two first.
   */
  private rootFolders(): readonly string[] {
    const { above } = this;
    const { roots } = this.all.projectsOf(this.rule);
    const at = above.findIndex((folder) => roots.has(folder));
    const root = roots.get(above[at] ?? "") ?? "";
    if (above.includes(root)) return [root];
    const inside = above.slice(0, at + 1).reverse(); // from the project's folder down to the file's
    const own = inside.find((folder) => this.ends("", true).some((end) => this.all.hasFile(join(folder, end))));
    const starts = new Set([inside[1] ?? inside[0] ?? "", ...(own === undefined ? [] : [own])]);
    return [...starts].sort((a, b) => a.length - b.length);
  }

  /** The paths that a text without its ending (`stem`, "" for a folder's own file) can stand for, from the folder it starts in. */
  private ends(stem: string, inside: boolean): string[] {
    const { endings, swaps } = this.rule;
    if (inside || !stem) return endings.filter((e) => e.startsWith("/")).map((e) => join(stem, e.slice(1)));
    const out = endings.map((e) => stem + e);
    for (const [ending, others] of Object.entries(swaps ?? {})) if (stem.endsWith(ending)) for (const other of others) out.push(stem.slice(0, -ending.length) + other);
    return out;
  }

  /** The first file that a stem leads to from a folder. Only a folder's own file can be the importing one. */
  private fileFrom(folder: string, stem: string, inside: boolean): Target | typeof ITSELF | null {
    // A folder whose own file can stand beside it: the folder's name is then a segment like any other.
    const beside = !stem && folder !== "" && this.rule.folderFiles !== undefined;
    const base = beside ? folderOf(folder) : folder;
    const files = this.ends(beside ? baseOf(folder) : stem, inside && !beside).map((end) => join(base, end));
    if (!stem && files.includes(this.file)) return ITSELF;
    const file = files.find((f) => f !== this.file && this.all.hasFile(f));
    return file === undefined ? null : { kind: "one", file };
  }

  /** The file, or the files, that a text names. */
  private fileOf(asked: Asked): Target | typeof ITSELF | null {
    const { segments, inside } = asked;
    const stem = segments.join("/");
    for (const start of asked.starts ?? []) {
      const found = this.fileFrom(start, stem, inside);
      if (found) return found;
    }
    if (!asked.elsewhere || !segments.length) return null;
    const fromProject = this.eachPrefix(segments, stem, (folder, rest) => this.fileFrom(folder, rest, inside));
    if (fromProject.cut) this.cut = true;
    if (fromProject.found || fromProject.library) return fromProject.found;

    const ends = this.ends(stem, inside).flatMap((end) => {
      const tail = this.all.filesEndingIn(end);
      return tail ? [{ end, tail }] : [];
    });
    if (!ends.length) return null;
    for (const place of this.placesOf()) {
      for (const { end, tail } of ends) if (tail.before.has(place) && join(place, end) !== this.file) return { kind: "one", file: join(place, end) };
    }
    if (segments.length < this.shortest) return null;
    const lists = ends.map(({ tail }) => tail.paths);
    const own = ends.filter(({ end }) => this.file === end || this.file.endsWith(`/${end}`)).length;
    const matches = lists.reduce((n, l) => n + l.length, 0) - own;
    return matches ? this.among(lists, matches, segments) : ITSELF;
  }

  /** One file or several, of lists that may hold the importing file (not counted in `matches`). */
  private among(lists: readonly (readonly string[])[], matches: number, segments: readonly string[]): Target {
    const only = matches === 1 ? lists.flat().find((f) => f !== this.file) : undefined;
    return only !== undefined ? { kind: "one", file: only } : { kind: "several", text: segments.join(this.rule.separator), lists, matches };
  }

  /**
   * Tries `look` with each folder that a prefix of the text stands for, and the path behind the prefix, the longest prefix first,
   * until it finds something. `stem`: the segments as a path.
   * `library`: the text has no prefix, and where the importing file is that makes it a library. `cut`: a limit left folders out.
   */
  private eachPrefix<T>(segments: readonly string[], stem: string, look: (folder: string, rest: string) => T | null): { found: T | null; library: boolean; cut: boolean } {
    if (!this.rule.projectFiles) return { found: null, library: false, cut: false };
    const projects = this.all.projectsOf(this.rule);
    let known = false;
    let left = PREFIX_FOLDERS_MAX;
    const most = Math.min(segments.length, projects.longest);
    let prefix = segments.slice(0, most).join(this.rule.separator);
    let from = segments.slice(0, most).join("/").length + 1; // where the rest starts in the path
    for (let n = most; n > 0 && left > 0; n--) {
      const next = segments[n];
      if (n < most && next !== undefined) {
        prefix = prefix.slice(0, -next.length - this.rule.separator.length);
        from -= next.length + 1;
      }
      const rest = stem.slice(from);
      for (const folder of this.foldersOfPrefix(prefix, projects).slice(0, left)) {
        known = true;
        left--;
        const found = look(folder, rest);
        if (found) return { found, library: false, cut: false };
      }
    }
    const library = !known && this.rule.projectsOnly === true && this.above.some((folder) => projects.roots.has(folder));
    return { found: null, library, cut: projects.cut || left <= 0 };
  }

  /** The folders of a prefix: first those that a project file above the importing file gives, the nearest first. */
  private foldersOfPrefix(prefix: string, projects: Projects): readonly string[] {
    const given = projects.prefixes.get(prefix);
    if (!given) return [];
    let folders = this.prefixFolders.get(prefix);
    if (!folders) {
      const far = this.above.length;
      const away = new Map(this.above.map((folder, i) => [folder, i]));
      const distance = (p: PrefixFolder): number => away.get(p.project) ?? far;
      const sorted = [...given].sort((a, b) => distance(a) - distance(b)).map((p) => p.folder);
      this.prefixFolders.set(prefix, (folders = [...new Set(sorted)].slice(0, PREFIX_FOLDERS_MAX)));
    }
    return folders;
  }

  /** The folders of step 4, in the order they are tried. */
  private placesOf(): readonly string[] {
    if (!this.places) {
      const { usualFolders = [], usualOnly } = this.rule;
      const bases = [...new Set(["", ...this.above])];
      const usual = bases.flatMap((base) => usualFolders.map((folder) => join(base, folder)));
      this.places = [...(usualOnly ? [""] : bases), ...usual];
    }
    return this.places;
  }

  /** The files of a folder that count for the importing file: test files only when it is one. The file itself may be in it. */
  private filesOf(folder: string): readonly string[] {
    const files = this.all.filesIn(folder, this.pack, this.rule);
    return this.test ? files.all : files.code;
  }

  /** How many files of a list in path order are not the importing one. */
  private others(files: readonly string[]): number {
    return files.length - (files[firstAtLeast(files, this.file)] === this.file ? 1 : 0);
  }

  /** The folders a text names, with files that count. `length`: the segments of all that speaks for them. */
  private foldersOf(asked: Asked, length = asked.segments.length): Folders {
    // Many imports of a file are from one folder.
    const key = asked.starts ? null : `${length >= this.shortest ? "" : "/"}${asked.segments.join("/")}`;
    const kept = key === null ? undefined : this.folders.get(key);
    const folders = kept ?? this.findFolders(asked, length);
    if (key !== null && !kept) this.folders.set(key, folders);
    if (folders.cut) this.cut = true;
    return folders;
  }

  private findFolders(asked: Asked, length: number): Folders {
    const { segments, starts, elsewhere } = asked;
    const near: string[] = [];
    const add = (folder: string): void => {
      if (this.all.hasFolder(folder) && !near.includes(folder) && this.others(this.filesOf(folder)) > 0) near.push(folder);
    };
    const name = segments.join("/");
    for (const start of starts ?? []) add(join(start, name));
    if (!elsewhere || !segments.length) return { near, far: [], cut: false };
    const { library, cut } = this.eachPrefix(segments, name, (folder, rest) => (add(join(folder, rest)), null));
    const tail = library ? null : this.all.foldersEndingIn(name);
    if (!tail) return { near, far: [], cut };
    for (const place of this.placesOf()) if (tail.before.has(place)) add(join(place, name));
    if (length < this.shortest) return { near, far: [], cut };
    const more = tail.paths.length > TAIL_FOLDERS_MAX;
    return { near, far: tail.paths.slice(0, TAIL_FOLDERS_MAX).filter((f) => this.others(this.filesOf(f)) > 0), more, cut: cut || more };
  }

  /** The import of a folder: the first one near, or the only one that ends in the text. */
  private folderTarget({ near, far, more }: Folders, segments: readonly string[]): Target | null {
    const only = !more && far.length === 1 ? far[0] : undefined;
    const folder = near[0] ?? only;
    if (folder !== undefined) {
      const all = this.filesOf(folder);
      const files = all.slice(0, FOLDER_FILES_MAX + 1).filter((f) => f !== this.file);
      return { kind: "folder", folder, files: files.slice(0, FOLDER_FILES_MAX), ...(this.others(all) > FOLDER_FILES_MAX ? { all } : {}) };
    }
    const lists = far.map((f) => this.filesOf(f));
    const matches = lists.reduce((n, l) => n + this.others(l), 0);
    return matches > (more ? 1 : 0) ? this.among(lists, matches, segments) : null;
  }

  /** The import of something that some file of a folder defines, whatever the file is called. */
  private memberTarget({ near, far, more }: Folders, name: string, segments: readonly string[]): Target | typeof ITSELF | null {
    for (const as of ["own", "methods"] as const) {
      for (const group of [...near.map((folder) => [folder]), more ? [] : far]) {
        const lists = group.flatMap((folder) => {
          const { all, code } = this.all.definersOf(name, as, folder, this.pack, this.rule);
          const files = this.test ? all : code;
          return files.length ? [files] : [];
        });
        const matches = lists.reduce((n, l) => n + this.others(l), 0);
        if (matches) return this.among(lists, matches, segments);
        if (lists.length) return ITSELF; // the importing file defines it
      }
    }
    return null;
  }
}
