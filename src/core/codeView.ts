/**
 * A code source with some paths taken out (Wave 5a, owner answer 5): the project's own folders (`ownFolders`: its model folder
 * and the handoff folder) are not code, so the code viewer, the tree, the code diagram, code search and BMO's reads do not
 * see them. Under `hideFolders` a hidden path, and everything below it, does not exist for `kind`, `list`, `read`, `sizeOf`,
 * `resolved`, `files` and `readMany`. Pure: no server imports. Writes do not go through a CodeSource, so they are unchanged.
 */

import { FILES_MAX, type CodeEntry, type CodeSource, type FileListOptions } from "./codeFiles.js";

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
    out.files = (opts: FileListOptions = {}) => {
      if (opts.under !== undefined && hidden(opts.under)) return [];
      const max = opts.max ?? FILES_MAX;
      // The inner listing stops at `max` paths, some of which are hidden: ask for more until `max` shown ones are there or it ends.
      for (let ask = max; ; ask *= 2) {
        const all = files({ ...opts, max: ask });
        const shown = all.filter((f) => !hidden(f));
        if (shown.length >= max || all.length < ask || ask >= 4 * FILES_MAX) return shown.slice(0, max);
      }
    };
  }
  const readMany = inner.readMany?.bind(inner);
  if (readMany) {
    out.readMany = (rels) => {
      const open = rels.filter((r) => !hidden(r));
      return (function* () {
        // Lazy, like the inner listing: it may end early (its size cap), and then no later path is given.
        const it = readMany(open)[Symbol.iterator]();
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
  return out;
}
