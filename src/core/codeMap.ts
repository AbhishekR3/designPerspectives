/**
 * Code level (C4): the files behind a component or connector, and the imports between them.
 *
 * An element or relationship lists code paths (`dp.code.paths`, relative to the code root; a path may be
 * a file or a folder). The code diagram shows one box per source file and one line per import found by a
 * deterministic scan: Python via a small tokenizer over `import` / `from ... import` statements (comments
 * and strings are skipped), JavaScript/TypeScript via a regex over import/require statements.
 * Only imports that resolve to another file in the same diagram are drawn.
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
import { checkSize, cleanRel, DiskCode, MAX_BYTES, readPath, safePath, sha1, shownRel, SKIP_DIRS, tooLargeMessage, type CodeSource } from "./codeFiles.js";
import { NO_DOTS } from "./dotPaths.js";
import { CODE_FROM_KEY, CODE_KEY, CODE_TO_KEY, elementSummary, getJson, getProps, ModelError, normpath, relationshipSummary, type Index } from "./modelEdits.js";
import { edgeConditions } from "../shared/conditions.js";
import { isLineEndCode, isSpaceCode } from "../shared/text.js";

// SKIP_DIRS lives in codeFiles.ts (Wave 5a: the file listings there skip it too); re-exported for the modules that import it from here.
export { MAX_BYTES, safePath, SKIP_DIRS };

const posix = path.posix;

export const SOURCE_EXT = new Set([".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".java", ".kt", ".go", ".rs", ".cs", ".sql", ".yaml", ".yml", ".json", ".md"]);
export const MAX_FILES = 60;

/** A code folder path or a code source. */
export type CodeInput = CodeSource | string | null;
export const asSource = (c: CodeInput): CodeSource => (c === null || typeof c === "string" ? new DiskCode(c) : c);

/** All files under a folder of the source, as paths relative to the code root, without the dot names in it (`.github/` sorts first and would fill a diagram). */
function walkFiles(src: CodeSource, dir: string, out: string[], depth = 0): void {
  // Depth and size limits also stop symlink loops inside the code folder.
  if (depth > 25 || out.length > MAX_FILES * 50) return;
  for (const e of src.list(dir)) {
    if (e.name.startsWith(".")) continue;
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.type === "dir") {
      if (!SKIP_DIRS.has(e.name)) walkFiles(src, rel, out, depth + 1);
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

/** Files for a list of paths (folders expanded). Returns [files, missing paths]. */
export function expandPaths(code: CodeInput, paths: string[]): [string[], string[]] {
  const src = asSource(code);
  const files: string[] = [];
  const missing: string[] = [];
  if (!src.hasRoot) return [files, [...paths]];
  for (const p of paths) {
    const rel = cleanRel(p);
    const kind = rel === null ? null : src.kind(rel);
    if (rel !== null && rel !== "" && kind === "file") files.push(rel);
    else if (rel !== null && kind === "dir") {
      const found: string[] = [];
      walkFiles(src, rel, found);
      found.sort(byParts);
      for (const f of found) {
        if (f.split("/").some((part) => SKIP_DIRS.has(part))) continue;
        if (SOURCE_EXT.has(posix.extname(f))) files.push(f);
      }
    } else missing.push(p);
  }
  return [[...new Set(files)].slice(0, MAX_FILES), missing];
}

// --------------------------------------------------------------------------- Python imports

/** Split Python source into logical statements, dropping comments and string literals. */
function pythonStatements(src: string): string[] {
  const stmts: string[] = [];
  let cur = "";
  let depth = 0;
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i]!;
    if (c === "#") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (c === "'" || c === '"') {
      const triple = src.startsWith(c.repeat(3), i);
      const q = triple ? c.repeat(3) : c;
      i += q.length;
      while (i < n) {
        if (src[i] === "\\") {
          i += 2;
          continue;
        }
        if (src.startsWith(q, i)) {
          i += q.length;
          break;
        }
        if (!triple && src[i] === "\n") break;
        i++;
      }
      cur += " _str_ ";
      continue;
    }
    if (c === "\\" && src[i + 1] === "\n") {
      i += 2;
      cur += " ";
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
    if ((c === "\n" && depth === 0) || c === ";") {
      stmts.push(cur);
      cur = "";
      i++;
      continue;
    }
    cur += c === "\n" ? " " : c;
    i++;
  }
  stmts.push(cur);
  // A string prefix (r, b, f, ...) directly before a quote leaves a stray letter; harmless here.
  return stmts.map((x) => x.trim()).filter(Boolean);
}

const IDENT = /^[A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*$/;

// The readers of an import statement below give exactly what the older patterns gave (each is named in its comment), in
// time linear in the statement: those patterns took time quadratic (cubic, for the `from` one) in a run of white space.

const spaceAt = (s: string, i: number): boolean => i < s.length && isSpaceCode(s.charCodeAt(i));
/** `[\w.]`: a letter, a digit, "_" or ".". */
const wordOrDot = (c: number): boolean => c === 46 || c === 95 || (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);

/**
 * `\s+(.+)$` from `at`: the text after one or more white space characters, if it holds no line break that `.` does not
 * cross; when nothing follows the white space, its last character (when there are two or more and that one is not such a
 * line break); else null.
 */
function textAfterSpace(s: string, at: number): string | null {
  let i = at;
  while (spaceAt(s, i)) i++;
  const run = i - at;
  if (run < 1) return null;
  if (i < s.length) {
    for (let j = i; j < s.length; j++) if (isLineEndCode(s.charCodeAt(j))) return null;
    return s.slice(i);
  }
  return run >= 2 && !isLineEndCode(s.charCodeAt(s.length - 1)) ? s.slice(-1) : null;
}

/** `import\s+(.+)$` at `at`: the names, or null. */
const importAt = (s: string, at: number): string | null => (s.startsWith("import", at) ? textAfterSpace(s, at + 6) : null);

/**
 * An `import a, b as c` statement's names (all after "import"), as `/^import\s+(.+)$/` read them, or null.
 */
const plainImport = (stmt: string): string | null => importAt(stmt, 0);

/**
 * A `from <dots><module> import <names>` statement as `/^from\s+(\.*)\s*([\w.]*)\s+import\s+(.+)$/` read it: [dots, module,
 * names], or null. Its greedy parts try, in this order: the module and then "import"; no module, "import" right after the
 * white space that follows the dots; no dots and no module, "import" inside the white space after "from" (two or more).
 */
function fromImport(stmt: string): [string, string, string] | null {
  if (!stmt.startsWith("from")) return null;
  let i = 4;
  while (spaceAt(stmt, i)) i++;
  const lead = i - 4;
  if (lead < 1) return null;
  const dotsAt = i;
  while (i < stmt.length && stmt.charCodeAt(i) === 46) i++;
  const dots = stmt.slice(dotsAt, i);
  const afterDots = i;
  while (spaceAt(stmt, i)) i++;
  const gap = i - afterDots;
  const baseAt = i;
  while (i < stmt.length && wordOrDot(stmt.charCodeAt(i))) i++;
  const base = stmt.slice(baseAt, i);
  if (base) {
    let j = i;
    while (spaceAt(stmt, j)) j++;
    const names = j > i ? importAt(stmt, j) : null;
    if (names !== null) return [dots, base, names];
  }
  if (gap >= 1) {
    const names = importAt(stmt, afterDots + gap);
    if (names !== null) return [dots, "", names];
  }
  if (lead >= 2) {
    const names = importAt(stmt, 4 + lead);
    if (names !== null) return ["", "", names];
  }
  return null;
}

/** The name before " as " (white space, "as", white space): `s.split(/\s+as\s+/)[0]`. */
function beforeAs(s: string): string {
  for (let i = 0; i < s.length;) {
    if (!spaceAt(s, i)) {
      i++;
      continue;
    }
    let end = i;
    while (spaceAt(s, end)) end++;
    if (s.startsWith("as", end) && spaceAt(s, end + 2)) return s.slice(0, i);
    i = end;
  }
  return s;
}

/** [dotted module, relative level] for each import in a Python file. */
export function pyModules(source: string): [string, number][] {
  const out: [string, number][] = [];
  for (const raw of pythonStatements(source)) {
    // Statements after a block opener on the same line ("if x: import y") are still imports.
    const stmt = raw.replace(/^.*:\s*(?=(?:import|from)\s)/, "");
    const plain = plainImport(stmt);
    if (plain !== null) {
      for (const part of plain.split(",")) {
        const name = beforeAs(part.trim()).trim();
        if (IDENT.test(name)) out.push([name, 0]);
      }
      continue;
    }
    const m = fromImport(stmt);
    if (m) {
      const level = m[0].length;
      const base = m[1];
      if (base && !IDENT.test(base)) continue;
      const names = m[2]
        .replace(/[()]/g, " ")
        .split(",")
        .map((p) => beforeAs(p.trim()).trim())
        .filter((x) => x === "*" || IDENT.test(x));
      if (level && !base) for (const a of names) out.push([a, level]);
      else {
        out.push([base, level]);
        for (const a of names) out.push([base ? `${base}.${a}` : a, level]);
      }
    }
  }
  return out;
}

function resolvePy(rel: string, module: string, level: number, files: Set<string>): string | null {
  const parts = module ? module.split(".") : [];
  const here = posix.dirname(rel) === "." ? "" : posix.dirname(rel);
  let bases: string[];
  if (level) {
    let base = here;
    for (let k = 0; k < level - 1; k++) base = posix.dirname(base) === "." ? "" : posix.dirname(base);
    bases = [base];
  } else {
    // absolute import: try from the code root and from every parent folder of this file
    bases = [""];
    let cur = here;
    while (cur) {
      bases.push(cur);
      const up = posix.dirname(cur);
      cur = up === "." ? "" : up;
    }
  }
  for (const base of bases) {
    const stem = parts.length ? posix.join(base || ".", ...parts) : base;
    for (const cand0 of [`${stem}.py`, posix.join(stem || ".", "__init__.py")]) {
      const cand = normpath(cand0);
      if (files.has(cand) && cand !== rel) return cand;
    }
  }
  return null;
}

const isQuoteCode = (c: number): boolean => c === 39 || c === 34; // ' or "

/**
 * The specifiers of a JavaScript or TypeScript file's imports, in order: `import ... from "x"`, `import "x"`, `require("x")`
 * and `export ... from "x"`, read from the raw text (comments and strings included). Exactly what the older pattern
 * `/(?:import\s[^'"]*?from\s*|import\s*|require\(\s*|export\s[^'"]*?from\s*)['"]([^'"]+)['"]/g` found, in linear time: it
 * scanned on to the next quote from every "import" and "export", quadratic in a file with many of them and few quotes.
 */
export function jsSpecifiers(src: string): string[] {
  const n = src.length;
  const next = new Int32Array(n + 1); // next[i]: the first quote at or after i (n: none)
  next[n] = n;
  for (let i = n - 1; i >= 0; i--) next[i] = isQuoteCode(src.charCodeAt(i)) ? i : next[i + 1]!;
  /** A specifier whose opening quote is at `q`: its text and the index after its closing quote (`['"]([^'"]+)['"]`). */
  const quoted = (q: number): [string, number] | null => {
    const close = next[q + 1]!;
    return close < n && close > q + 1 ? [src.slice(q + 1, close), close + 1] : null;
  };
  // Where the white space just before quote `q` starts. The quotes asked for only move on, so one is kept.
  let spaceQ = -1;
  let spaceFrom = 0;
  /** `<6-letter word>\s[^'"]*?from\s*` and a specifier, the word at `i`: "from" must end the text before the first quote. */
  const viaFrom = (i: number): [string, number] | null => {
    if (i + 6 >= n || !isSpaceCode(src.charCodeAt(i + 6))) return null;
    const q = next[i + 7]!;
    if (q >= n) return null;
    if (q !== spaceQ) {
      spaceQ = q;
      spaceFrom = q;
      while (spaceFrom > 0 && isSpaceCode(src.charCodeAt(spaceFrom - 1))) spaceFrom--;
    }
    const f = spaceFrom - 4;
    return f >= i + 7 && src.startsWith("from", f) ? quoted(q) : null;
  };
  /** `\s*` from `at` and a specifier. */
  const viaSpace = (at: number): [string, number] | null => {
    let q = at;
    while (q < n && isSpaceCode(src.charCodeAt(q))) q++;
    return q < n && isQuoteCode(src.charCodeAt(q)) ? quoted(q) : null;
  };
  const out: string[] = [];
  for (let i = 0; i < n;) {
    const c = src.charCodeAt(i);
    let m: [string, number] | null = null;
    if (c === 105 && src.startsWith("import", i)) m = viaFrom(i) ?? viaSpace(i + 6);
    else if (c === 114 && src.startsWith("require(", i)) m = viaSpace(i + 8);
    else if (c === 101 && src.startsWith("export", i)) m = viaFrom(i);
    if (m) {
      out.push(m[0]);
      i = m[1];
    } else i++;
  }
  return out;
}

function resolveJs(rel: string, spec: string, files: Set<string>): string | null {
  if (!spec.startsWith(".")) return null;
  const stem = normpath(posix.join(posix.dirname(rel), spec));
  const exts = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs"];
  for (const e of exts) if (files.has(stem + e) && stem + e !== rel) return stem + e;
  for (const e of exts.slice(1)) {
    const cand = posix.join(stem, "index" + e);
    if (files.has(cand)) return cand;
  }
  return null;
}

/** Import edges [from file, to file] among the given files. */
export function scanImports(code: CodeInput, files: string[]): [string, string][] {
  const src = asSource(code);
  const fileset = new Set(files);
  const edges = new Map<string, [string, string]>();
  for (const rel of files) {
    const ext = posix.extname(rel);
    if (![".py", ".js", ".jsx", ".ts", ".tsx", ".mjs"].includes(ext)) continue;
    const source = src.read(rel) ?? "";
    let targets: (string | null)[];
    if (ext === ".py") targets = pyModules(source).map(([m, lvl]) => resolvePy(rel, m, lvl, fileset));
    else targets = jsSpecifiers(source).map((spec) => resolveJs(rel, spec, fileset));
    for (const t of targets) if (t && t !== rel) edges.set(`${rel}\u0000${t}`, [rel, t]);
  }
  return [...edges.values()];
}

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

/** Boxes and lines for the relationships between the element (or what is inside it) and the elements outside it. */
function neighbourParts(idx: Index, scope: string, files: string[], src: CodeSource): { nodes: RawNode[]; edges: RawEdge[] } {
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
  const imports = scanImports(src, [...all]);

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
  if (src.hasRoot) {
    for (const [a, b] of scanImports(src, files)) {
      edges.push({ ...edgeBase(), id: `file:${a}->${b}`, source: `file:${a}`, target: `file:${b}`, description: "imports" });
    }
  }
  // Relationships to what is outside the element: only for an element, and only when it has files to attach them to.
  if (idx.elements.has(ref.scope!) && files.length) {
    const around = neighbourParts(idx, ref.scope!, files, src);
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
    code: { ownerName: scopeName(idx, ref), paths, missing, hasRoot: src.hasRoot, truncated: files.length >= MAX_FILES },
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

export function readCodeFile(codeRoot: string | null, rel: string): { path: string; content: string; mtime: number } {
  const target = safePath(codeRoot, rel);
  if (!isFileOn(target)) throw new ModelError("No such file.");
  const size = fs.statSync(target).size;
  if (size > MAX_BYTES) throw new ModelError(tooLargeMessage(size));
  const data = fs.readFileSync(target);
  if (data.includes(0)) throw new ModelError("This looks like a binary file.");
  return { path: rel, content: data.toString("utf-8"), mtime: mtimeOf(target) };
}

export function writeCodeFile(codeRoot: string | null, rel: string, content: string, expectedMtime?: number | null): { path: string; mtime: number } {
  const target = safePath(codeRoot, rel);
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
// Found line by line with patterns (no parser): TypeScript / JavaScript and Python. Used by backtracking to
// list the code behind a step and to say which functions changed recently. Each entry runs from its line to
// the line before the next entry (an approximation: nested functions end their parent's range).

export interface FoundFunction {
  name: string;
  kind: "function" | "method" | "class";
  line: number;
  end: number;
}

const KEYWORDS = new Set(["if", "for", "while", "switch", "catch", "return", "function", "constructor", "else", "do", "try", "with"]);

// No two white-space parts of a pattern may sit next to each other where both can match the same run of spaces
// (`\s*\*?\s*`, or `\s*` before a class that also takes spaces, like `[^=]+`): such a pair takes time quadratic in the
// run. Each pattern below is written so a run of spaces is read in one way only; they find exactly what the earlier
// forms found (`function\s*\*?\s*`, `:\s*[^=]+`, `:\s*[^{;]+`), because a space is already in `[^=]` and `[^{;]`.
const JS: [RegExp, FoundFunction["kind"]][] = [
  [/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*(?:\*\s*)?([A-Za-z_$][\w$]*)\s*[<(]/, "function"],
  [/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/, "function"],
  [/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, "class"],
  [/^\s+(?:(?:public|private|protected|static|async|readonly|override|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\([^)]*\)\s*(?::[^{;]+)?\{\s*$/, "method"],
];
const PY: [RegExp, FoundFunction["kind"]][] = [
  [/^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/, "function"],
  [/^(\s*)class\s+([A-Za-z_]\w*)/, "class"],
];
/**
 * The longest line the patterns above read. They take time linear in a line's length; a longer line (minified or generated
 * code, not a definition a person reads) is still skipped, so the work per file stays small. This is the one deliberate
 * change in what the code level finds; Wave 5 replaces this table.
 */
export const FUNCTION_LINE_MAX = 2000;

export function findFunctions(file: string, text: string): FoundFunction[] {
  const lines = text.split("\n");
  const py = /\.py$/i.test(file);
  const js = /\.(m?[jt]sx?|cjs|mts|cts)$/i.test(file);
  if (!py && !js) return [];
  const found: FoundFunction[] = [];
  lines.forEach((l, i) => {
    if (l.length > FUNCTION_LINE_MAX) return;
    for (const [re, kind] of py ? PY : JS) {
      const m = re.exec(l);
      if (!m) continue;
      const name = py ? m[2]! : m[1]!;
      if (KEYWORDS.has(name)) continue;
      const nested = py ? m[1]!.length > 0 : kind === "method";
      found.push({ name, kind: py && kind === "function" && nested ? "method" : kind, line: i + 1, end: lines.length });
      break;
    }
  });
  for (let i = 0; i < found.length - 1; i++) found[i]!.end = Math.max(found[i]!.line, found[i + 1]!.line - 1);
  return found;
}
