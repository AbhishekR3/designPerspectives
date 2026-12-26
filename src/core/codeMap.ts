/**
 * Code level (C4): the files behind a component or connector, and the imports between them.
 *
 * An element or relationship lists code paths (`dp.code.paths`, relative to the code root; a path may be
 * a file or a folder). The code diagram shows one box per source file and one line per import that the pattern
 * reader finds (importReader.ts: "Found by pattern", approximate by design; which languages it reads is in
 * languagePacks/). Only imports that lead to another file in the same diagram are drawn. An import is judged
 * against every file of the code folder: one that several files match gives no line and is listed instead.
 *
 * The diagram of an element also shows how its parent level connects to it: every relationship between the
 * element (or something inside it) and an element outside is drawn as a line between that outside element's
 * box (faded) and the FILE where the call leaves, or arrives. The file is `dp.code.from` / `dp.code.to` on the
 * relationship when set (a solid line), else guessed from imports (a file only of one element that imports
 * a file of the other; a dashed line), else not known: the line ends at the element's own box (dotted).
 *
 * Files are read through a `CodeSource` (codeFiles.ts): the code folder on disk, a draft's planned edits
 * over it, or a git commit. Disk read/write is restricted to the code root: paths are resolved
 * (symlinks included) and must stay inside it. A hidden path (a segment starting with ".") is never
 * written, and is read only where the source's rule covers it (dotPaths.ts). A dot name below a code path
 * is not one of its files: a code path names it itself (`.github/workflows`, `.gitlab-ci.yml`).
 */

import fs from "node:fs";
import path from "node:path";
import { blankNode } from "./connectors.js";
import { drillKey, keyFor, scopeName, titleOf, type DiagramRef, type RawDiagram, type RawEdge, type RawNode } from "./diagrams.js";
import { checkSize, cleanRel, DiskCode, MAX_BYTES, readPath, safePath, sha1, shownRel, SKIP_DIRS, tooLargeMessage, type CodeAt, type CodeSource } from "./codeFiles.js";
import { NO_DOTS } from "./dotPaths.js";
import { definitionsIn, type FoundDefinition } from "./codeReader.js";
import { SHOWN_EXT } from "./fileTypes.js";
import { ImportReader } from "./importReader.js";
import { CODE_FROM_KEY, CODE_KEY, CODE_TO_KEY, elementSummary, getJson, getProps, ModelError, relationshipSummary, type Index } from "./modelEdits.js";
import { edgeConditions } from "../shared/conditions.js";
import { AMBIGUOUS_MAX } from "../shared/types.js";

// SKIP_DIRS lives in codeFiles.ts (Wave 5a: the file listings there skip it too); re-exported for the modules that import it from here.
export { MAX_BYTES, safePath, SKIP_DIRS };

const posix = path.posix;

/** The files of a folder that a code diagram shows, by extension. */
export const SOURCE_EXT = SHOWN_EXT;
export const MAX_FILES = 60;
/** Where a connection between two elements is checked against the code, at most this many files of each end are looked at. */
export const END_FILES_MAX = 5000;

/** A code folder's path or a code source. A project gives its source (`diskCodeOf`), so that the folder is held to the one that was checked. */
export type CodeInput = CodeSource | string | null;
export const asSource = (c: CodeInput): CodeSource => (c === null || typeof c === "string" ? new DiskCode(c) : c);

/** All files under a folder of the source, as paths relative to the code root, without the dot names in it (`.github/` sorts first and would fill a diagram). */
function walkFiles(src: CodeSource, dir: string, out: string[], most: number, depth = 0): void {
  // Depth and size limits also stop symlink loops inside the code folder.
  if (depth > 25 || out.length > most) return;
  for (const e of src.list(dir)) {
    if (e.name.startsWith(".")) continue;
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.type === "dir") {
      if (!SKIP_DIRS.has(e.name)) walkFiles(src, rel, out, most, depth + 1);
    } else out.push(rel);
  }
}

function isFileOn(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Sort as Python sorts paths: part by part. */
function byParts(a: string, b: string): number {
  const pa = a.split("/");
  const pb = b.split("/");
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    if (pa[i] !== pb[i]) return pa[i]! < pb[i]! ? -1 : 1;
  }
  return pa.length - pb.length;
}

/** Files for a list of paths (folders expanded), at most MAX_FILES. Returns [files, missing paths]. */
export function expandPaths(code: CodeInput, paths: string[]): [string[], string[]] {
  const { files, missing } = filesBehind(code, paths, MAX_FILES);
  return [files, missing];
}

/** What a code path names in the source, and its clean form: a file, a folder (the root itself is one), or nothing. */
function pathAt(src: CodeSource, p: string): { rel: string; kind: "file" | "dir" } | null {
  const rel = cleanRel(p);
  const kind = rel === null ? null : src.kind(rel);
  return rel === null || kind === null || (kind === "file" && rel === "") ? null : { rel, kind };
}

/** The paths of a list that are missing: what `expandPaths` gives as its second part, without a look into any folder. */
export function missingPaths(code: CodeInput, paths: readonly string[]): string[] {
  const src = asSource(code);
  return src.hasRoot ? paths.filter((p) => pathAt(src, p) === null) : [...paths];
}

/** The files for a list of paths (folders expanded), at most `max`, and the paths that are missing. `more`: there are more files than that. */
export function filesBehind(code: CodeInput, paths: readonly string[], max: number): { files: string[]; missing: string[]; more: boolean } {
  const src = asSource(code);
  const files: string[] = [];
  const missing: string[] = [];
  if (!src.hasRoot) return { files, missing: [...paths], more: false };
  /** Of a folder at most this many files of any kind are listed. */
  const listed = max * 50;
  let more = false;
  for (const p of paths) {
    const at = pathAt(src, p);
    if (!at) missing.push(p);
    else if (at.kind === "file") files.push(at.rel);
    else {
      const found: string[] = [];
      walkFiles(src, at.rel, found, listed);
      if (found.length > listed) more = true;
      found.sort(byParts);
      for (const f of found) {
        if (f.split("/").some((part) => SKIP_DIRS.has(part))) continue;
        if (SOURCE_EXT.has(posix.extname(f))) files.push(f);
      }
    }
  }
  const all = [...new Set(files)];
  return { files: all.slice(0, max), missing, more: more || all.length > max };
}

// --------------------------------------------------------------------------- imports

/** The imports from one of `files` to another, [importing file, imported file], each pair once: in the order of `files`, then of the text. */
export function importsAmong(reader: ImportReader, files: readonly string[]): [string, string][] {
  if (!files.length) return []; // nothing to list the source for
  const among = new Set(files);
  return reader.scan(files).edges.flatMap((e): [string, string][] => (among.has(e.to) ? [[e.from, e.to]] : []));
}

/** `importsAmong` with a reader of its own. More than one question about the same code should share a reader: each lists the source. */
export const scanImports = (code: CodeInput, files: readonly string[]): [string, string][] => importsAmong(new ImportReader(asSource(code)), files);

function countLines(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  if (text.length && !text.endsWith("\n")) n++;
  return n;
}

export function fileNode(rel: string, code: CodeInput): RawNode {
  const src = asSource(code);
  const text = src.hasRoot ? src.read(rel) : null;
  const folder = posix.dirname(rel);
  return {
    ...blankNode(),
    id: `file:${rel}`,
    kind: "file",
    name: posix.basename(rel),
    description: folder === "." ? "" : folder,
    archType: "document",
    codePaths: [rel],
    filePath: rel,
    lineCount: text === null ? null : countLines(text),
    contentHash: text === null ? undefined : sha1(text),
  };
}

const edgeBase = () => ({
  technology: "",
  technologies: [] as string[],
  kind: "",
  sensitivityLevel: null,
  hasNotes: false,
  stageCount: 0,
  derived: false,
  relationshipIds: [] as string[],
  detailKey: null,
  drillTargets: [],
  conditions: edgeConditions([]), // an import between two files stands for no relationship
});

/** The file of `files` that `wanted` names: the file itself, or the first file under it when it is a folder. */
function fileFor(files: string[], wanted: string | undefined): string | null {
  if (!wanted) return null;
  let end = wanted.length;
  while (end > 0 && wanted[end - 1] === "/") end--; // the slashes at the end, as `/\/+$/` took them, in linear time
  const w = wanted.slice(0, end);
  return files.find((f) => f === w) ?? files.find((f) => f.startsWith(`${w}/`)) ?? null;
}

/**
 * Guess the file at the code end (E) of a relationship from imports. `outgoing`: E is the caller, so a file only E
 * has imports a file O has, and the line leaves from the importing file. Otherwise O calls E, and the line arrives
 * at the imported file of E. Files both elements map count only when O's (or E's) own files do not use them
 * (a shared helper such as a types file is used by both sides and tells nothing). `hint`: the file set on the other
 * end, which narrows the choice. Returns null when no import links the two.
 */
function guessFile(edges: [string, string][], eFiles: string[], oFiles: string[], outgoing: boolean, hint: string | undefined): string | null {
  const eSet = new Set(eFiles);
  const oSet = new Set(oFiles);
  const caller = outgoing ? eSet : oSet;
  const callee = outgoing ? oSet : eSet;
  const other = outgoing ? oSet : eSet; // the side that is not E
  const calleeOnly = new Set([...callee].filter((f) => !caller.has(f)));
  const callerOnly = new Set([...caller].filter((f) => !callee.has(f)));
  const linked = edges.filter(([a, b]) => callerOnly.has(a) && callee.has(b));
  let found = linked.filter(([, b]) => calleeOnly.has(b));
  if (!found.length) {
    // The called file is mapped by both: accept it when none of the callee's other files imports it (a helper used inside is not the way in).
    found = linked.filter(([, b]) => !edges.some(([x, y]) => y === b && callee.has(x)));
  }
  if (!found.length) return null;
  const hintFile = fileFor([...other], hint);
  const pick = (hintFile && found.find(([a, b]) => (outgoing ? b : a) === hintFile)) || found[0]!;
  return outgoing ? pick[0] : pick[1];
}

/** Boxes and lines for the relationships between the element (or what is inside it) and the elements outside it. `reader`: over `src`. */
function neighbourParts(idx: Index, scope: string, files: string[], src: CodeSource, reader: ImportReader): { nodes: RawNode[]; edges: RawEdge[] } {
  const inside = new Set([scope, ...idx.descendants(scope)]);
  const rels = [...idx.relationships.values()].filter((r) => inside.has(r.sourceId) !== inside.has(r.destinationId));
  const out: { nodes: RawNode[]; edges: RawEdge[] } = { nodes: [], edges: [] };
  if (!rels.length) return out;

  const fileSet = new Set(files);
  const cache = new Map<string, string[]>();
  const filesOf = (id: string): string[] => {
    if (!cache.has(id)) cache.set(id, expandPaths(src, getJson<string>(idx.el(id), CODE_KEY))[0]);
    return cache.get(id)!;
  };
  // One scan over the files of the diagram and of every neighbour; guesses read the result.
  const all = new Set(files);
  for (const r of rels) for (const f of filesOf(inside.has(r.sourceId) ? r.destinationId : r.sourceId)) all.add(f);
  const imports = importsAmong(reader, [...all]);

  const nodeIds = new Set<string>();
  let needScopeBox = false;
  for (const r of rels) {
    const outgoing = inside.has(r.sourceId);
    const near = outgoing ? r.sourceId : r.destinationId; // the end inside
    const far = outgoing ? r.destinationId : r.sourceId; // the end outside
    const props = getProps(r);
    const nearFiles = filesOf(near).filter((f) => fileSet.has(f));
    const farFiles = filesOf(far);
    let file = fileFor(nearFiles, outgoing ? props[CODE_FROM_KEY] : props[CODE_TO_KEY]);
    let codeEnd: NonNullable<RawEdge["codeEnd"]> = "set";
    if (!file) {
      file = guessFile(imports, nearFiles, farFiles, outgoing, outgoing ? props[CODE_TO_KEY] : props[CODE_FROM_KEY]);
      codeEnd = file ? "guessed" : "unknown";
    }
    if (!file) needScopeBox = true;
    const here = file ? `file:${file}` : scope;
    if (!nodeIds.has(far)) {
      nodeIds.add(far);
      out.nodes.push({ ...elementSummary(idx, far), inScope: false, outside: true, position: null, drillKey: drillKey(idx, far) });
    }
    const summ = relationshipSummary(r);
    out.edges.push({
      ...edgeBase(),
      id: r.id,
      source: outgoing ? here : far,
      target: outgoing ? far : here,
      description: r.description || "",
      technology: summ.technology,
      technologies: summ.technologies,
      kind: summ.kind,
      sensitivityLevel: summ.sensitivityLevel,
      hasNotes: Boolean(summ.notes),
      stageCount: summ.stages.length,
      relationshipIds: [r.id],
      detailKey: keyFor("connector", r.id),
      codeEnd,
      conditions: edgeConditions([summ.condition]),
    });
  }
  // A line with no file ends at the element's own box (a boundary around the files cannot take a line).
  if (needScopeBox) {
    out.nodes.push({ ...elementSummary(idx, scope), description: "File not set: lines that end here have no file chosen yet.", inScope: true, position: null, drillKey: null });
  }
  return out;
}

export function codeDiagram(idx: Index, ref: DiagramRef, code: CodeInput): RawDiagram {
  const src = asSource(code);
  const owner = idx.elements.get(ref.scope!) ?? idx.relationships.get(ref.scope!);
  const paths = getJson<string>(owner, CODE_KEY);
  const [files, missing] = expandPaths(src, paths);
  const nodes = files.map((f) => fileNode(f, src));
  const edges: RawEdge[] = [];
  const reader = new ImportReader(src);
  const ambiguous = src.hasRoot && files.length ? reader.scan(files).ambiguous : [];
  if (src.hasRoot) {
    for (const [a, b] of importsAmong(reader, files)) {
      edges.push({ ...edgeBase(), id: `file:${a}->${b}`, source: `file:${a}`, target: `file:${b}`, description: "imports" });
    }
  }
  // Relationships to what is outside the element: only for an element, and only when it has files to attach them to.
  if (idx.elements.has(ref.scope!) && files.length) {
    const around = neighbourParts(idx, ref.scope!, files, src, reader);
    nodes.push(...around.nodes);
    edges.push(...around.edges);
  }
  return {
    key: ref.key,
    level: "code",
    scope: ref.scope,
    title: titleOf(idx, ref),
    boundary: null,
    nodes,
    edges,
    code: {
      ownerName: scopeName(idx, ref),
      paths,
      // With no code to read, no path can be called missing: `off` says why. (A static export holds no code and gives no reason.)
      missing: src.off === undefined ? missing : [],
      hasRoot: src.hasRoot,
      ...(src.off === undefined ? {} : { off: src.off }),
      truncated: files.length >= MAX_FILES,
      ...(ambiguous.length ? { ambiguous: ambiguous.slice(0, AMBIGUOUS_MAX) } : {}),
      ...(ambiguous.length > AMBIGUOUS_MAX ? { ambiguousMore: ambiguous.length - AMBIGUOUS_MAX } : {}),
    },
  };
}

// --------------------------------------------------------------------------- file API

export interface TreeEntry {
  name: string;
  path: string;
  type: "dir" | "file";
}

/** Entries of one folder under the code root, for the path picker: of its dot names, those the source's rule covers. */
export function listTree(code: CodeInput, rel = ""): TreeEntry[] {
  const src = asSource(code);
  const dots = src.dots ?? NO_DOTS;
  if (typeof code === "string" || code === null) readPath(code, rel, dots); // explain a missing code folder or an escape
  const dir = shownRel(rel, src);
  if (src.kind(dir) !== "dir") throw new ModelError("That is not a folder.");
  const out: TreeEntry[] = [];
  for (const e of src.list(dir)) {
    const at = dir ? `${dir}/${e.name}` : e.name;
    if (SKIP_DIRS.has(e.name) || !(e.type === "dir" ? dots.folder(at) : dots.file(at))) continue;
    out.push({ name: e.name, path: at, type: e.type });
  }
  out.sort((a, b) => (a.type === b.type ? (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0) : a.type === "dir" ? -1 : 1));
  return out;
}

const mtimeOf = (p: string) => fs.statSync(p).mtimeMs / 1000;

export function readCodeFile(code: CodeAt, rel: string): { path: string; content: string; mtime: number } {
  const target = safePath(code, rel);
  if (!isFileOn(target)) throw new ModelError("No such file.");
  const size = fs.statSync(target).size;
  if (size > MAX_BYTES) throw new ModelError(tooLargeMessage(size));
  const data = fs.readFileSync(target);
  if (data.includes(0)) throw new ModelError("This looks like a binary file.");
  return { path: rel, content: data.toString("utf-8"), mtime: mtimeOf(target) };
}

export function writeCodeFile(code: CodeAt, rel: string, content: string, expectedMtime?: number | null): { path: string; mtime: number } {
  const target = safePath(code, rel);
  checkSize(content);
  if (!isFileOn(target)) throw new ModelError("No such file. New files cannot be created from here.");
  if (expectedMtime !== null && expectedMtime !== undefined && Math.abs(mtimeOf(target) - expectedMtime) > 0.001) {
    throw new ModelError("The file changed on disk since you opened it. Reopen it to see the new version.");
  }
  // Write to a temporary file next to it, keep the file's permissions, then swap it in, so a
  // crash or a full disk never leaves a half-written source file.
  const before = mtimeOf(target);
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmp, content, "utf-8");
    fs.chmodSync(tmp, fs.statSync(target).mode & 0o7777);
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  // The modification time is the version the editor sends back. Two saves within the same
  // millisecond would share it, so a stale editor could overwrite newer content: move it on.
  if (Math.abs(mtimeOf(target) - before) <= 0.002) {
    const t = new Date((before + 0.01) * 1000);
    fs.utimesSync(target, t, t);
  }
  return { path: rel, mtime: mtimeOf(target) };
}

// ---- Functions, methods and classes in a source file ----
// Used by backtracking to list the code behind a step and to say which functions changed recently.

export type FoundFunction = Omit<FoundDefinition, "kind"> & { kind: Exclude<FoundDefinition["kind"], "type"> };

/** The functions, methods and classes of a file, found by pattern, each with the lines of its body: those of a class hold its methods. A type is none. */
export function findFunctions(file: string, text: string): FoundFunction[] {
  return definitionsIn(file, text).flatMap(({ kind, ...rest }) => (kind === "type" ? [] : [{ ...rest, kind }]));
}
