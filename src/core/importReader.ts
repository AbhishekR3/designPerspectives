/**
 * Which file imports which (Wave 5b, COD-06): the imports of code files (codeReader.ts) led to the files they mean
 * (codeResolve.ts), for one code source and one request or run. "Found by pattern": approximate by design.
 *
 * The source is listed once, and each file is read once, however often the reader is asked; what was found is kept, the texts
 * are not. A match is judged against every file of the source, not only the ones asked about: an import that several files
 * match gives no line, and is told as ambiguous. What does not lead to a file of the source is a library, and is not told.
 */

import { BINARY_PROBE } from "./codeSearch.js";
import { FILES_MAX, filesOf, MAX_BYTES, readFiles, type CodeSource } from "./codeFiles.js";
import type { LanguagePack } from "./codePatterns.js";
import { definitionsIn, IMPORTS_MAX, importsIn, type FoundImport } from "./codeReader.js";
import { canBeNamed, extensionsOf, Resolver, type DefinedNames, type Target } from "./codeResolve.js";
import { packOf } from "./fileTypes.js";
import { withRealpathMemo } from "./util.js";
import { AMBIGUOUS_CANDIDATES_MAX, type AmbiguousImport } from "../shared/types.js";

/** One file imports another. */
export interface ImportEdge {
  from: string;
  to: string;
  /** Of the first import of `from` that leads to `to`. */
  line: number;
  /**
   * Set when that import names a folder ("" is the code folder), such as a package: it gives a line to each of the folder's
   * first FOLDER_FILES_MAX files, and counts as one import.
   */
  folder?: string;
}

export interface ImportScan {
  /** Each pair of files once, in the order of the importing files, then of their imports. */
  edges: ImportEdge[];
  /** The imports that several files match, in the same order, each text once for a file. */
  ambiguous: AmbiguousImport[];
  /** The importing files whose imports were read. */
  read: ReadonlySet<string>;
  /** The files of a code language whose imports could not be read, and why, in words. A file that is no code is in neither. */
  notRead: { file: string; why: string }[];
  /** The files of `read` that may import more than is told here, and why, in words. */
  partly: { file: string; why: string }[];
}

/** Whether dp has patterns for the imports of a file's language. */
export const readsImports = (file: string): boolean => packOf(file)?.imports !== undefined;

/** What one read of a file gave. */
type FileImports = { imports: readonly FoundImport[]; cut: boolean } | { notRead: string };

/** An import that several files match. */
interface Several {
  line: number;
  spec: string;
  target: Extract<Target, { kind: "several" }>;
}

/** Where the imports of a file lead. */
interface FileLinks {
  edges: readonly ImportEdge[];
  several: readonly Several[];
  /** The imports of a folder with more files than have a line, with all of its files (see `Target`). */
  folders: readonly { line: number; folder: string; files: readonly string[] }[];
  /** Why the file may import more than this, in words; null when it does not. */
  cut: string | null;
}

export class ImportReader {
  private readonly allows: (file: string) => boolean;
  /** Every file an import may lead to; null until the source is listed. */
  private known: Set<string> | null = null;
  /** The listing had no room for every file. */
  private partial = false;
  private resolver: Resolver | null = null;
  /** The extensions of the files whose definitions an import may ask for. */
  private named = new Set<string>();
  private readonly imports = new Map<string, FileImports>();
  private readonly names = new Map<string, DefinedNames>();
  private readonly links = new Map<string, FileLinks>();
  private last: { file: string; resolver: Resolver | null; targets: { found: FoundImport; target: Target | null }[] } | null = null;

  /**
   * `files`: every file an import may lead to (default: the source's own listing, made on first use). `allows`: a file it
   * refuses is never read, matched or named; an import that leads only there is as one that leads to a library.
   */
  constructor(
    private readonly source: CodeSource,
    private readonly opts: { files?: readonly string[]; allows?: (file: string) => boolean } = {},
  ) {
    const asked = new Map<string, boolean>();
    this.allows = (file) => {
      let ok = asked.get(file);
      if (ok === undefined) asked.set(file, (ok = canBeNamed(file) && (opts.allows?.(file) ?? true)));
      return ok;
    };
  }

  /** The imports of these files. A file that is not in the listing counts as one that others can import, too. */
  scan(importers: readonly string[]): ImportScan {
    return withRealpathMemo(() => {
      const files = this.prepare(importers);
      const read = new Set<string>();
      const out: ImportScan = { edges: [], ambiguous: [], read, notRead: [], partly: [] };
      for (const file of files) {
        const imports = this.imports.get(file);
        const links = this.links.get(file);
        if (imports && "notRead" in imports) out.notRead.push({ file, why: imports.notRead });
        if (!links) continue;
        read.add(file);
        if (links.cut !== null) out.partly.push({ file, why: links.cut });
        for (const edge of links.edges) out.edges.push(edge);
        for (const { line, spec, target } of links.several) out.ambiguous.push({ file, line, spec, candidates: candidatesOf(target, file), matches: target.matches });
      }
      return out;
    });
  }

  /**
   * The first import from a file of `from` to a file of `to`; null when there is none. An import of a folder counts for each of
   * its files, also those that have no line. Undefined when dp cannot know: it found none, and an import that several files match
   * may mean one of `to`, or not every file, or not every import, could be read or followed.
   * A file in both lists counts for neither, or with `shared` for both.
   */
  between(from: readonly string[], to: readonly string[], shared = false): ImportEdge | null | undefined {
    return withRealpathMemo(() => {
      const sides = [new Set(from), new Set(to)] as const;
      const importers = shared ? from : from.filter((f) => !sides[1].has(f));
      const wanted = shared ? to : to.filter((f) => !sides[0].has(f));
      const targets = new Set(wanted);
      const files = this.prepare(importers);
      const read = files.flatMap((f) => this.links.get(f) ?? []);
      for (const { edges } of read) for (const edge of edges) if (targets.has(edge.to)) return edge;
      const inFolder = this.inFolder(files, targets);
      if (inFolder) return inFolder;
      const code = [...importers, ...wanted].filter((f) => packOf(f));
      const closed = code.some((f) => !this.allows(f)) || importers.some((f) => readFailed(this.imports.get(f)));
      if (!read.length || closed || this.partial || read.some((l) => l.cut !== null)) return undefined;
      // The same list can stand for many imports: it is looked through once.
      const lists = new Set(read.flatMap((l) => l.several.flatMap((s) => s.target.lists)));
      for (const list of lists) if (list.some((f) => targets.has(f))) return undefined;
      return null;
    });
  }

  /**
   * Whether `from` imports `to` here, or may: asked when another version of the code has that import, written as one of `texts`.
   * As `between`, but a limit leaves the answer open only for an import with such a text. Without that, a repository with more
   * project files than dp reads would never show an import that came or went.
   */
  mayImport(from: string, to: string, texts: ReadonlySet<string>): boolean {
    return withRealpathMemo(() => {
      const found = this.between([from], [to]);
      if (found !== undefined) return found !== null;
      const imports = this.imports.get(from);
      if (!imports || "notRead" in imports || !this.allows(to)) return true;
      if (this.links.get(from)?.several.some((s) => s.target.lists.some((list) => list.includes(to)))) return true;
      const same = this.targetsKept(from).filter(({ found: { spec } }) => texts.has(spec));
      if (same.some(({ target }) => (target === null ? this.partial : target.kind === "unknown" || (target.kind === "several" && target.more)))) return true;
      if (!imports.cut || same.length) return false;
      // Part of the file was not read: its text says whether the import could stand there.
      const text = this.source.read(from) ?? "";
      return [...texts].some((t) => text.includes(t));
    });
  }

  /** The texts of the imports of `from` that lead to `to`. */
  textsTo(from: string, to: string): Set<string> {
    return withRealpathMemo(() => {
      this.prepare([from]);
      const leads = (t: Target | null): boolean => (t?.kind === "one" ? t.file === to : t?.kind === "folder" && t.files.includes(to));
      return new Set(this.targetsKept(from).flatMap(({ found, target }) => (leads(target) ? [found.spec] : [])));
    });
  }

  /** `targets`, libraries (null) included, kept for the file asked about last: a comparison asks for each import of a file in turn. */
  private targetsKept(file: string): { found: FoundImport; target: Target | null }[] {
    if (this.last?.file !== file || this.last.resolver !== this.resolver) {
      this.last = { file, resolver: this.resolver, targets: this.resolver ? this.targets(this.resolver, file) : [] };
    }
    return this.last.targets;
  }

  /** The first import of a folder that has one of `targets` among the files without a line. */
  private inFolder(importers: readonly string[], targets: ReadonlySet<string>): ImportEdge | null {
    // Many imports can name the same folder: its list is looked through once. One of the two may be the importing file.
    const kept = new Map<readonly string[], readonly string[]>();
    for (const from of importers) {
      for (const { line, folder, files } of this.links.get(from)?.folders ?? []) {
        let found = kept.get(files);
        if (!found) kept.set(files, (found = files.filter((f) => targets.has(f)).slice(0, 2)));
        const to = found.find((f) => f !== from);
        if (to !== undefined) return { from, to, line, folder };
      }
    }
    return null;
  }

  /** Reads and resolves what is asked for the first time; gives the files that may be read, each once. */
  private prepare(importers: readonly string[]): string[] {
    const files = [...new Set(importers)].filter((f) => this.allows(f));
    const resolver = this.listed(files);
    this.read(files.filter((f) => packOf(f) && !this.imports.has(f)));
    const open = files.filter((f) => !this.links.has(f) && !readFailed(this.imports.get(f)) && this.imports.has(f));
    // Which definitions the imports ask for is found by resolving them once without; then those files are read together.
    for (const file of open) if (asksNames(packOf(file))) this.targets(resolver, file);
    this.read(resolver.waiting());
    for (const file of open) this.links.set(file, this.linksOf(resolver, file));
    return files;
  }

  /** The resolver over every known file. Files that are new to it make a new one: an import may lead to them. */
  private listed(importers: readonly string[]): Resolver {
    if (!this.known) {
      const files = this.opts.files ?? filesOf(this.source);
      this.partial = !this.opts.files && files.length >= FILES_MAX;
      this.known = new Set(files.filter((f) => this.allows(f)));
    }
    const before = this.known.size;
    for (const file of importers) this.known.add(file);
    if (this.resolver && this.known.size === before) return this.resolver;
    this.links.clear();
    this.named = new Set();
    for (const pack of new Set([...this.known].map(packOf))) {
      for (const rule of Object.values(pack?.resolve ?? {})) if (pack && rule.member === "folder") for (const ext of extensionsOf(pack, rule)) this.named.add(ext);
    }
    this.resolver = new Resolver([...this.known], { texts: (files) => this.texts(files), names: (file) => this.names.get(file) });
    return this.resolver;
  }

  /** Reads files, in as many rounds as the limit of one read asks for. */
  private *texts(files: readonly string[]): Generator<[string, string | null]> {
    for (let from = 0; from < files.length;) {
      const start = from;
      for (const entry of readFiles(this.source, files.slice(from))) {
        from++;
        yield entry;
      }
      if (from === start) return; // a source that gives nothing
    }
  }

  /** Keeps what files hold: the imports, and the names they define when an import may ask for them. */
  private read(files: readonly string[]): void {
    const open = files.filter((file) => {
      const pack = packOf(file);
      if (pack?.imports || this.isNamed(file)) return true;
      this.imports.set(file, importsIn(file, ""));
      return false;
    });
    const given = new Set<string>();
    for (const [file, text] of this.texts(open)) {
      given.add(file);
      this.keep(file, text);
    }
    for (const file of open) if (!given.has(file)) this.keep(file, null);
  }

  private keep(file: string, text: string | null): void {
    const why =
      text === null ? ((this.source.sizeOf?.(file) ?? 0) > MAX_BYTES ? "it is over 1 MB" : "it could not be read") : text.slice(0, BINARY_PROBE).includes("\0") ? "it is a binary file" : null;
    this.imports.set(file, why === null && text !== null ? importsIn(file, text) : { notRead: why ?? "" });
    if (!this.isNamed(file)) return;
    const defined = why === null && text !== null ? definitionsIn(file, text) : [];
    const names = (methods: boolean): string[] => defined.filter((d) => (d.kind === "method") === methods).map((d) => d.name);
    this.names.set(file, { own: names(false), methods: names(true) });
  }

  private isNamed(file: string): boolean {
    return this.named.has(file.slice(file.lastIndexOf(".")).toLowerCase());
  }

  /** The imports of a file with where each leads; null is a library. */
  private targets(resolver: Resolver, file: string): { found: FoundImport; target: Target | null }[] {
    const pack = packOf(file);
    const imports = this.imports.get(file);
    if (!pack || !imports || "notRead" in imports) return [];
    const targetOf = resolver.from(file, pack);
    return imports.imports.map((found) => ({ found, target: targetOf(found.spec, found.rule) }));
  }

  private linksOf(resolver: Resolver, file: string): FileLinks {
    const edges = new Map<string, ImportEdge>();
    const several = new Map<string, Several>();
    const folders = new Map<string, FileLinks["folders"][number]>();
    const imports = this.imports.get(file);
    let cut = imports !== undefined && "cut" in imports && imports.cut ? "it has more imports than dp reads, or code on a very long line" : null;
    for (const { found, target } of this.targets(resolver, file)) {
      const { line } = found;
      if (target === null) continue;
      switch (target.kind) {
        case "one":
          if (!edges.has(target.file)) edges.set(target.file, { from: file, to: target.file, line });
          break;
        case "folder":
          for (const to of target.files) if (!edges.has(to)) edges.set(to, { from: file, to, line, folder: target.folder });
          if (target.all && !folders.has(target.folder)) folders.set(target.folder, { line, folder: target.folder, files: target.all });
          break;
        case "several":
          // A name and what it is taken from can be matched by the same files: that is told once.
          if (!several.has(target.text)) several.set(target.text, { line, spec: found.spec, target });
          if (target.more) cut ??= placesLeft(line);
          break;
        case "unknown":
          cut ??= placesLeft(line);
          break;
        default: {
          const never: never = target;
          return never;
        }
      }
      if (edges.size > IMPORTS_MAX) {
        cut ??= `it imports more than ${IMPORTS_MAX} files`;
        break;
      }
    }
    return { edges: [...edges.values()].slice(0, IMPORTS_MAX), several: [...several.values()], folders: [...folders.values()], cut };
  }
}

const placesLeft = (line: number): string => `the import in line ${line} could lead to more places than dp looks in`;

const readFailed = (imports: FileImports | undefined): boolean => imports !== undefined && "notRead" in imports;

/** Whether an import of the language may lead to a file by a name that the file defines. */
const asksNames = (pack: LanguagePack | null): boolean => Object.values(pack?.resolve ?? {}).some((rule) => rule.member === "folder");

/** The first files that an import matches, sorted, without the importing file. */
function candidatesOf(target: Extract<Target, { kind: "several" }>, file: string): string[] {
  const most = AMBIGUOUS_CANDIDATES_MAX + 1; // one may be the importing file
  const first = new Set<string>();
  for (const list of target.lists) {
    for (const f of list.slice(0, most)) first.add(f);
    if (first.size > most * 10) break;
  }
  first.delete(file);
  return [...first].sort().slice(0, AMBIGUOUS_CANDIDATES_MAX);
}
