/**
 * A code source with some paths taken out (Wave 5a, owner answer 5): the project's own folders (`ownFolders`: its model folder,
 * the handoff folder and `.dp/`) are not code, so the code viewer, the tree, the code diagram, code search and BMO's reads do not
 * see them. Under `hideFolders` a hidden path, and everything below it, does not exist for `kind`, `list`, `read`, `sizeOf`,
 * `resolved`, `files` and `readMany`. Pure: no server imports. Writes do not go through a CodeSource, so they are unchanged.
 */

import type { CodeEntry, CodeSource, FileListOptions } from "./codeFiles.js";

/** The test each `hideFolders` source hides by. */
const HIDDEN = new WeakMap<CodeSource, (rel: string) => boolean>();

/**
 * The test a `hideFolders` source hides by, or undefined for any other source. A rule over such a source cannot see where a
 * link into a hidden folder leads (`resolved` answers null for it), so a rule about the hidden folders asks this test, which
 * was made over the source it wraps.
 */
export const hiddenBy = (source: CodeSource): ((rel: string) => boolean) | undefined => HIDDEN.get(source);

/** `source` without the paths `hidden` names. `hidden` takes a path relative to the code root and answers for it and everything below it. */
export function hideFolders(source: CodeSource, hidden: (rel: string) => boolean): CodeSource {
  const inner = source;
  const join = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name);

  const out: CodeSource = {
    get hasRoot() {
      return inner.hasRoot;
    },
    get label() {
      return inner.label;
    },
    get dots() {
      return inner.dots;
    },
    kind: (rel) => (hidden(rel) ? null : inner.kind(rel)),
    list: (rel): CodeEntry[] => (hidden(rel) ? [] : inner.list(rel).filter((e) => !hidden(join(rel, e.name)))),
    read: (rel) => (hidden(rel) ? null : inner.read(rel)),
  };
  const sizeOf = inner.sizeOf?.bind(inner);
  if (sizeOf) out.sizeOf = (rel) => (hidden(rel) ? null : sizeOf(rel));
  const resolved = inner.resolved?.bind(inner);
  if (resolved) out.resolved = (rel) => (hidden(rel) ? null : resolved(rel));
  const files = inner.files?.bind(inner);
  if (files) {
    // The inner listing leaves the hidden paths out as it walks (`skip`): a hidden folder is not walked, and `max` counts shown files only.
    out.files = (opts: FileListOptions = {}) => {
      const also = opts.skip;
      return files({ ...opts, skip: also ? (rel) => hidden(rel) || also(rel) : hidden });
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
