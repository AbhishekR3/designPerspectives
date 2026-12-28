/**
 * A code source with some paths taken out (Wave 5a, owner answer 5): the project's own folders (`ownFolders`: its model folder,
 * the handoff folder and `.dp/`) are not code, so the code viewer, the tree, the code diagram, code search and BMO's reads do not
 * see them, and an import's checks and review do not either (evidence that quotes a file says whether the words are in it, and a
 * handoff prompt there can be another person's). Under `hideFolders` a hidden path, and everything below it, does not exist for `kind`, `list`, `read`, `sizeOf`,
 * `resolved`, `files` and `readMany`. Pure: no server imports. Writes do not go through a CodeSource, so they are unchanged.
 *
 * `closedCode` also takes out the files that only parts of the model hold which the person cannot see (Wave 19, SEC-04).
 */

import path from "node:path";
import { cleanRel, inFolders, realCodeRoot, type CodeEntry, type CodePlace, type CodeSource, type FileListOptions, type SkipTest } from "./codeFiles.js";
import { ownFolders } from "./project.js";
import { realLoose } from "./util.js";
import { closesPlace, sameFile, type HiddenSet } from "./visibility.js";

/** The test each `hideFolders` source hides by. */
const HIDDEN = new WeakMap<CodeSource, SkipTest>();

/** The sources of `closedCode`, each with the part of its test that is about the project's own folders. */
const CLOSED = new WeakMap<CodeSource, SkipTest>();

/**
 * The test a `hideFolders` source hides by, or undefined for any other source. A rule over such a source cannot see where a
 * link into a hidden folder leads (`resolved` answers null for it), so a rule about the hidden folders asks this test, which
 * was made over the source it wraps.
 */
export const hiddenBy = (source: CodeSource): SkipTest | undefined => HIDDEN.get(source);

/** The test of what is not there for the person in a `closedCode` source, or undefined for any other source: that one is for a person who sees everything. */
export const closedIn = (source: CodeSource): SkipTest | undefined => (CLOSED.has(source) ? HIDDEN.get(source) : undefined);

const join = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name);

/** `source` without the paths `hidden` names. `hidden` takes a path relative to the code root and answers for it and everything below it. */
export function hideFolders(source: CodeSource, hidden: SkipTest): CodeSource {
  const inner = source;

  const out: CodeSource = {
    get hasRoot() {
      return inner.hasRoot;
    },
    get label() {
      return inner.label;
    },
    get off() {
      return inner.off;
    },
    get dots() {
      return inner.dots;
    },
    kind: (rel) => (hidden(rel) ? null : inner.kind(rel)),
    list: (rel): CodeEntry[] => (hidden(rel) ? [] : inner.list(rel).filter((e) => !hidden(join(rel, e.name)))),
    read: (rel) => (hidden(rel) ? null : inner.read(rel)),
  };
  const dotName = inner.dotName?.bind(inner);
  if (dotName) out.dotName = (name) => !hidden(name) && dotName(name);
  const sizeOf = inner.sizeOf?.bind(inner);
  if (sizeOf) out.sizeOf = (rel) => (hidden(rel) ? null : sizeOf(rel));
  const resolved = inner.resolved?.bind(inner);
  if (resolved) out.resolved = (rel) => (hidden(rel) ? null : resolved(rel));
  const files = inner.files?.bind(inner);
  if (files) {
    // The inner listing leaves the hidden paths out as it walks (`skip`): a hidden folder is not walked, and `max` counts shown files only.
    out.files = (opts: FileListOptions = {}) => {
      const also = opts.skip;
      return files({ ...opts, skip: also ? (rel, real) => hidden(rel, real) || also(rel, real) : hidden });
    };
  }
  const readMany = inner.readMany?.bind(inner);
  if (readMany) {
    out.readMany = (rels, maxBytes) => {
      const open = rels.filter((r) => !hidden(r));
      return (function* () {
        // Lazy, like the inner listing: it may end early (its size cap), and then no later path is given.
        const it = readMany(open, maxBytes)[Symbol.iterator]();
        for (const r of rels) {
          if (hidden(r)) {
            yield [r, null] as [string, string | null];
            continue;
          }
          const next = it.next();
          if (next.done) return;
          yield next.value;
        }
      })();
    };
  }
  HIDDEN.set(out, hidden);
  return out;
}

/** A project's folder and its code folder. */
export interface ProjectFolders extends CodePlace {
  readonly root: string;
}

/**
 * Whether a path of `code` (relative to the code root) lies in the project's own folders. Without a code folder nothing does. For a
 * `closedCode` source only that: a file closed to the person must not be told from one that is not there.
 */
export function ownFolderTest(project: ProjectFolders, code: CodeSource): SkipTest {
  const hidden = CLOSED.get(code) ?? hiddenBy(code);
  if (hidden) return hidden;
  const codeRoot = realCodeRoot(project);
  if (codeRoot === null) return () => false;
  const folders = ownFolders(realLoose(project.root), codeRoot);
  // Where a folder really is, asked of the disk too: a source says nothing about a link into a dot folder, which its rule may open.
  const real = folders.map((f) => path.relative(codeRoot, realLoose(path.join(codeRoot, f))));
  return inFolders(code, [...folders, ...real]);
}

/** `code` without the project's own folders. Made for each use: a folder made since still counts. */
export const withoutOwnFolders = (project: ProjectFolders, code: CodeSource): CodeSource => (hiddenBy(code) ? code : hideFolders(code, ownFolderTest(project, code)));

// ------------------------------------------------------------------ what is closed to a person

/** The folders that have a path of a hidden part somewhere below them, in the form names are compared in. */
function foldersAround(hidden: HiddenSet): Set<string> {
  const out = new Set<string>();
  for (const given of hidden.code.hidden) {
    const p = cleanRel(given) ?? "";
    for (let i = p.lastIndexOf("/"); i > 0; i = p.lastIndexOf("/", i - 1)) out.add(sameFile(p.slice(0, i)));
  }
  return out;
}

/**
 * `source` for a person who does not see the whole model: without the project's own folders, and without the files that only parts hold
 * which the person cannot see (`closesPlace`). Such a file is not there: the person gets the answers of a code folder that does not have it.
 *
 * - By every name: a link is judged by the file it leads to as well (`resolved`, `leadsTo`) and by the places it leads through, and one
 *   that dp cannot follow is closed.
 * - A folder that such files are the whole content of is not there either, also when a visible part holds it: an empty folder would say
 *   that something was taken out of it (git has no empty folders), and its name can say what.
 *
 * `hidden` is asked at each look, since an edit in the same request can change it.
 */
export function closedCode(project: ProjectFolders, source: CodeSource, hidden: () => HiddenSet): CodeSource {
  if (CLOSED.has(source)) return source;
  const own = ownFolderTest(project, source);
  let of: HiddenSet | null = null;
  let around: ReadonlySet<string> = new Set();
  const closes = (rel: string): boolean => {
    const now = hidden();
    if (now !== of) [of, around] = [now, foldersAround(now)];
    return closesPlace(now)(rel) || (around.has(sameFile(rel)) && nothingIn(rel));
  };
  const nothingIn = (dir: string): boolean => {
    if (source.kind(dir) === "file") return false;
    try {
      return source.list(dir).every((e) => shut(join(dir, e.name)));
    } catch {
      return true; // a folder that cannot be listed: not known
    }
  };
  /** Whether a folder or a link on the way to `at` is closed, by the name the disk has for the folder it is in. */
  const passesClosed = (at: string): boolean => {
    const closesName = closesPlace(hidden());
    for (let i = at.indexOf("/"); i > 0; i = at.indexOf("/", i + 1)) {
      const dir = leadsTo(source, at.slice(0, i));
      const [next = ""] = at.slice(i + 1).split("/", 1);
      if (dir === null || (dir !== undefined && (closesName(dir) || closesName(join(dir, next))))) return true;
    }
    return false;
  };
  const closed: SkipTest = (rel, known) => {
    const at = cleanRel(rel);
    if (at === null || closes(at)) return true;
    const real = known ?? leadsTo(source, at);
    if (real === undefined || real === at) return false;
    // A link, or a name in other letters. What gives the real path (`known`) came to it folder by folder, and asked at each.
    return real === null || closes(real) || (known === undefined && passesClosed(at));
  };
  const shut: SkipTest = (rel, known) => closed(rel, known) || own(rel, known);
  const out = hideFolders(source, shut);
  CLOSED.set(out, own);
  return out;
}

/** What `rel` really is in the source: null when that cannot be told, undefined for a source that holds no links. */
function leadsTo(source: CodeSource, rel: string): string | null | undefined {
  const leads = source.leadsTo?.(rel);
  return leads === undefined ? source.resolved?.(rel) : leads;
}
