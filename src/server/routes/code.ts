/**
 * Code routes: the code tree and files, planned code edits in drafts, and opening a code folder's file in the text editor.
 *
 * Code files are never changed on main (Wave 16b, item 13): a code edit is planned in a draft and written to the code folder
 * when the draft is applied (drafts.ts). On main, GET /api/code/file answers `readOnly: true` and PUT is refused (403,
 * CODE_ON_MAIN). In a draft, a file with a planned edit also carries `original`: the code folder's file as it is now.
 * A file over 1 MB is refused (422, `tooLargeMessage`: its size in bytes, "Edit it outside dp."), to open in any version
 * (the code folder, a draft's planned file, a git version) and to save (SEC-02).
 *
 * Dot paths (SEC-02, src/core/dotPaths.ts): the tree, the files, the search and the key code show the few hidden paths the rule
 * of the version shown covers: dp's built-in list and what the project adds on this computer. A file at one is answered only
 * through BMO's file gate, with its secret values masked (`masked: true`), read only in every version; one that cannot be
 * masked is refused. No route writes, plans, reverts or opens a dot path.
 *
 *   GET  /api/code/dot-paths    open           DotPaths: the two lists, the added entries and whether they count here
 *   PUT  /api/code/dot-paths    people.manage  {added} (DotPathsInput) -> DotPaths: the whole list of added entries, kept in
 *                                      `.dp/dot-paths.json` and counted on this computer only (src/core/dotPathList.ts)
 *
 *   GET  /api/code/search      q, scope?, limit?: the files that hold a name (code search, Wave 5a): see src/core/codeSearch.ts. Reads the
 *                                      version shown (main, a draft's planned code, a git version) through BMO's file gate, so what
 *                                      BMO may not open is not searched. 422 for an empty or long query, a bad limit, a gate
 *                                      problem or a scope element with no code paths; 404 for an unknown scope element.
 *   GET  /api/code/key         owner, hints?: an element's key code (`dp.code.key`, COD-15) checked against the version shown,
 *                                      and with `hints=1` dp's hints (src/core/keyCode.ts), which read the element's code up to the
 *                                      search caps, so only when asked. Through the same gate: a closed file is "not checked" and
 *                                      gets no hint. 404 for an unknown element. Code reads stay out of /api/state.
 *
 * The project's own folders (its `architecture/` and the handoff folder) are not code: the tree, the files, the code diagram and
 * the search skip them in every version, and a read of a file in them is a 404 (`hideFolders`, src/core/codeView.ts).
 *
 * For a person whose role has a "Cannot see" list, a file that only hidden parts hold is not there (Wave 19, SEC-04; `closedCode`,
 * src/core/codeView.ts, says which paths that is): every route answers for it what it answers for a path that has nothing, and looks at
 * nothing on the disk before it asks. Only a new file cannot be planned at such a path (PARTS_HIDDEN), whether something is there or not.
 *
 *   POST /api/code/open-local   open   {path} relative to the code root, header X-DP-Open: 1: opens the code folder's file in
 *                                      the text editor of the computer that runs dp (macOS `open -t`; Linux `xdg-open`), only
 *                                      where opening a file is possible (openLocal.ts), whatever version is shown. The file must
 *                                      be inside the code root with links followed, a plain file, with no hidden part in the
 *                                      path given or the real one, and a source or data file (openTypes.ts SOURCE_TEXT).
 */

import fs from "node:fs";
import type { Hono } from "hono";
import * as codemod from "../../core/codeMap.js";
import path from "node:path";
import {
  checkSize,
  cleanRel,
  codeFolderNow,
  codeRel,
  inProtectedFolder,
  MAX_BYTES,
  OUTSIDE_MESSAGE,
  PROTECTED_MESSAGE,
  readPath,
  safePath,
  shownRel,
  tooLargeMessage,
  type CodeSource,
} from "../../core/codeFiles.js";
import { closedCode, closedIn } from "../../core/codeView.js";
import { noCodeToSearch, searchCode, searchQuery } from "../../core/codeSearch.js";
import { parseAddedDots } from "../../core/dotPathList.js";
import { NO_DOTS } from "../../core/dotPaths.js";
import { keyCodeEntriesOf, keyCodeResponse } from "../../core/keyCode.js";
import { ownFolderTest, searchGate } from "../../assistant/fileGate.js";
import { isHidden, str } from "../../core/util.js";
import { addCodePath, buildIndex, codePathCovered, ModelError, storedCodePaths } from "../../core/modelEdits.js";
import { A_FOLDER, CHANGED_WHILE_CHECKED, NO_FILE, NOT_PLAIN, sourceOpenProblem, stillSameFile } from "../../core/openTypes.js";
import { HiddenPart } from "../../core/visibleEdit.js";
import { CODE_SEARCH_LIMIT, CODE_SEARCH_LIMIT_MAX, type CodeFile, type CodeSearchResult, type DotPaths, type KeyCodeResponse } from "../../shared/types.js";
import { decide } from "../auth.js";
import { openRefusal, startOpener } from "../openLocal.js";
import { HttpError, num, objBody, type Ctx } from "../routeContext.js";

/** The refusal of a change to a code file on main (Wave 16b). */
export const CODE_ON_MAIN = "dP no longer changes code files on main: open a draft and plan the change there; it is written when the draft is applied.";

export function registerCode(app: Hono, ctx: Ctx): void {
  const { project, drafts, disk, ok, sel, draftId, writable } = ctx;

  // In a draft, code files are read from and saved to the draft's planned edits; the code folder
  // is only written when the draft is applied. A git version's code is read-only.
  // `gone`: for a person with a rule, whether a path is not there for them; undefined for everyone else.
  const view = () => {
    const s = sel();
    const { code } = s;
    return { draft: s.ref.startsWith("draft:") ? draftId(s.ref) : null, git: s.ref.startsWith("ref:"), code, gone: closedIn(code) };
  };
  const inRoot = (rel: string): string => {
    if (!rel) throw new ModelError(OUTSIDE_MESSAGE);
    const off = codeFolderNow(project);
    if (off !== null) throw new ModelError(off);
    return rel;
  };
  /** The path of a request that writes, plans, reverts or opens a file: never a hidden one. */
  const relOf = (p: unknown): string => inRoot(codeRel(str(p)));
  /** The path of a request that only shows a file of `code`: a dot path its rule covers passes too. */
  const shownRelOf = (p: unknown, code: CodeSource): string => inRoot(shownRel(str(p), code));
  /** A path that a code edit (planned or direct) may write: not in the project's own folders. `refusal`: the answer for a path that is not there for the person. */
  const writeRel = (p: unknown, refusal: () => Error): string => {
    const rel = relOf(p);
    const { gone } = view();
    if (gone?.(rel)) throw ownByName(rel) ? new ModelError(PROTECTED_MESSAGE) : refusal();
    if (inProtectedFolder(project, rel, [project.dir, path.join(project.root, ".dp")])) throw new ModelError(PROTECTED_MESSAGE);
    return rel;
  };
  const noFile = (): Error => new ModelError("No such file.");
  const draftOnly = (what: string): string => {
    const v = view();
    if (v.git) throw new HttpError(403, "This version of the model is read-only.");
    if (!v.draft) throw new ModelError(`${what} can only be planned in a draft. Open or start a draft first.`);
    return v.draft;
  };

  /** Whether a path lies in the project's own folders (on its real path too): not code, so it is not there for a reader. `shown`: the source it is read from, asked as well as the code folder. */
  const own = (rel: string, shown?: CodeSource): boolean =>
    shown !== undefined && closedIn(shown) ? ownByName(rel) : ownFolderTest(project, disk)(rel) || (shown !== undefined && ownFolderTest(project, shown)(rel));
  /** The same by the name alone, for a person with a rule: where a link leads could be something a hidden folder holds. */
  const ownByName = (rel: string): boolean => ownFolderTest(project, disk)(rel, rel);

  app.get("/api/code/tree", (c) => {
    const v = view();
    const at = c.req.query("path") ?? "";
    if (v.code.off !== undefined) throw new ModelError(v.code.off);
    if (own(at, v.code)) throw new HttpError(404, "No such folder.");
    // On main the code folder's path is checked first, for its messages (no code folder, a path outside it); the listing is of the shown source.
    // For a person with a rule only the folder itself is: what a link leads to is looked at by the source, which says nothing of a closed one.
    if (!v.draft && !v.git) readPath(project, v.gone ? "" : at, v.code.dots ?? NO_DOTS);
    if (v.gone?.("") && cleanRel(at) === "") return c.json({ entries: [] });
    return c.json({ entries: codemod.listTree(v.code, at) });
  });

  app.get("/api/code/dot-paths", (c) => {
    const canSave = decide("people.manage", ctx.who(c), sel().ref) === null;
    return c.json({ ...ctx.dotPaths.state(), canSave } satisfies DotPaths);
  });

  app.put("/api/code/dot-paths", async (c) => {
    const b = await objBody(c);
    const extra = Object.keys(b).find((k) => k !== "added");
    if (extra !== undefined) throw new HttpError(422, `"${extra}" is not part of the dot paths: send "added", the whole list of added entries.`);
    return c.json({ ...ctx.dotPaths.save(parseAddedDots(b.added)), canSave: true } satisfies DotPaths);
  });

  app.get("/api/code/search", (c) => {
    const q = searchQuery(c.req.query("q") ?? "");
    const rawLimit = c.req.query("limit");
    let limit = CODE_SEARCH_LIMIT;
    if (rawLimit !== undefined && rawLimit !== "") {
      limit = /^\d{1,6}$/.test(rawLimit) ? Number(rawLimit) : 0;
      if (limit < 1 || limit > CODE_SEARCH_LIMIT_MAX) throw new HttpError(422, `"limit" must be a whole number from 1 to ${CODE_SEARCH_LIMIT_MAX}.`);
    }
    const s = sel();
    const scopeId = c.req.query("scope");
    let scope: { id: string; paths: string[] } | null = null;
    if (scopeId !== undefined && scopeId !== "") {
      const el = buildIndex(s.src.workspace).elements.get(scopeId);
      if (!el) throw new HttpError(404, `No element ${scopeId}`);
      scope = { id: scopeId, paths: storedCodePaths(el) };
      if (!scope.paths.length) throw new HttpError(422, noCodeToSearch(el.name));
    }
    const { code } = s;
    const gate = searchGate({ project, view: { code, src: s.src } });
    if ("problem" in gate) throw new HttpError(422, `The code cannot be searched: ${gate.problem}`);
    return c.json(searchCode(code, gate, q, { scope, limit }) satisfies CodeSearchResult);
  });

  // The files behind an element's code paths (folders expanded), for the "leaves from / arrives at file" choices.
  app.get("/api/code/files", (c) => {
    const id = c.req.query("owner") ?? "";
    const v = view();
    const el = buildIndex(sel().src.workspace).elements.get(id);
    if (!el) throw new HttpError(404, `No element ${id}`);
    const [files] = codemod.expandPaths(v.code, storedCodePaths(el));
    return c.json({ files });
  });

  // An element's key code checked against the version shown, with dp's hints (COD-15).
  app.get("/api/code/key", (c) => {
    const id = c.req.query("owner") ?? "";
    const s = sel();
    const { code } = s;
    const el = buildIndex(s.src.workspace).elements.get(id);
    if (!el) throw new HttpError(404, `No element ${id}`);
    const codePaths = storedCodePaths(el);
    // The element's code paths that are not there, or closed (a source gives no kind for a dot path its rule closes): dp check
    // warns about those, so their key code is not checked again.
    const missingPaths = codePaths.filter((p) => {
      const rel = cleanRel(p);
      return rel === null || code.kind(rel) === null;
    });
    const gate = searchGate({ project, view: { code, src: s.src } });
    const hints = c.req.query("hints") === "1";
    const response = keyCodeResponse(code, gate, id, { name: el.name, codePaths, keyCode: keyCodeEntriesOf(el) }, { missingPaths, hints });
    return c.json(response satisfies KeyCodeResponse);
  });

  /** The code folder's file as it is now, or null (not there, or not readable as text here). */
  const originalOf = (rel: string): CodeFile["original"] => {
    try {
      const f = codemod.readCodeFile(project, rel);
      return { content: f.content, mtime: f.mtime };
    } catch {
      return null;
    }
  };

  // A file over MAX_BYTES is refused with its size in every version, as readCodeFile refuses the code folder's: never
  // shown cut (SEC-02). The size is found without reading the file (`git cat-file -s`, the planned file's length).
  const refuseLarge = (size: number | null) => {
    if (size !== null && size > MAX_BYTES) throw new ModelError(tooLargeMessage(size));
  };

  /**
   * A file at a dot path the rule covers, in any version: opened only where BMO's file gate opens it, and always with its
   * secret values masked. It is never saved from here, so it has no planned edit, no original and no file time.
   */
  const dotFile = (rel: string, code: CodeSource): CodeFile => {
    const gate = searchGate({ project, view: { code, src: sel().src } });
    if ("problem" in gate) throw new HttpError(422, `This file cannot be shown: ${gate.problem}`);
    const closed = gate.closed(rel);
    if (closed !== null) throw new ModelError(`This file is not shown: ${closed}.`);
    refuseLarge(code.sizeOf?.(rel) ?? null);
    const text = gate.allows(rel) ? code.read(rel) : null;
    if (text === null) throw new ModelError("No such file.");
    if (text.includes("\u0000")) throw new ModelError("This looks like a binary file.");
    const content = gate.mask(rel, text);
    if (content === null) throw new ModelError("This file is not shown: dP could not hide the secret values in it.");
    return { path: rel, content, mtime: 0, planned: null, readOnly: true, masked: true };
  };

  app.get("/api/code/file", (c) => {
    const p = c.req.query("path");
    if (p === undefined) throw new HttpError(422, '"path" is required.');
    const v = view();
    // What a draft plans is in the draft: it is shown, and can be taken out, while there is no code folder too.
    if (v.draft && codeFolderNow(project) !== null) {
      const rel = codeRel(p);
      const plan = drafts.codePlan(v.draft);
      const planned = rel ? plan.files().get(rel) : undefined;
      if (rel && planned && !v.gone?.(rel)) {
        refuseLarge(plan.size(rel));
        return c.json({
          path: rel,
          content: plan.content(rel) ?? "",
          mtime: plan.mtime(rel) ?? 0,
          planned: planned.change,
          readOnly: !ctx.access(c).can.editThis,
          original: null,
        } satisfies CodeFile);
      }
    }
    // The path is made clean first (inside the code root, no hidden part the rule closes, never absolute), so the own-folder
    // test sees the path that is read: an absolute path to architecture/ would otherwise pass the test and be read on main.
    const rel = shownRelOf(p, v.code);
    if (own(rel, v.code)) throw new HttpError(404, "No such file.");
    if (isHidden(rel)) return c.json(dotFile(rel, v.code) satisfies CodeFile);
    if (v.gone?.(rel)) throw v.git ? new ModelError("No such file in this version.") : noFile();
    if (v.git) {
      refuseLarge(v.code.sizeOf?.(rel) ?? null);
      const content = v.code.read(rel);
      if (content === null) throw new ModelError("No such file in this version.");
      return c.json({ path: rel, content, mtime: 0, planned: null, readOnly: true } satisfies CodeFile);
    }
    if (v.draft) {
      const plan = drafts.codePlan(v.draft);
      const planned = plan.files().get(rel);
      const readOnly = !ctx.access(c).can.editThis;
      if (planned && planned.change !== "deleted") {
        refuseLarge(plan.size(rel));
        return c.json({ path: rel, content: plan.content(rel) ?? "", mtime: plan.mtime(rel) ?? 0, planned: planned.change, readOnly, original: originalOf(rel) } satisfies CodeFile);
      }
      const onDisk = codemod.readCodeFile(project, rel);
      return c.json({ ...onDisk, planned: planned?.change ?? null, readOnly, ...(planned ? { original: { content: onDisk.content, mtime: onDisk.mtime } } : {}) } satisfies CodeFile);
    }
    // Main: the code folder's file, never saved from here (CODE_ON_MAIN).
    return c.json({ ...codemod.readCodeFile(project, rel), planned: null, readOnly: true } satisfies CodeFile);
  });

  app.put("/api/code/file", async (c) => {
    const b = await objBody(c);
    const mtime = b.mtime === null || b.mtime === undefined ? null : num(b.mtime, "mtime");
    const v = view();
    if (v.git) throw new HttpError(403, "This version of the model is read-only.");
    if (!v.draft) throw new HttpError(403, CODE_ON_MAIN);
    const nothing = (): Error => new ModelError("No such file. Use New file to plan a new one.");
    const rel = writeRel(b.path, nothing);
    const plan = drafts.codePlan(v.draft);
    const current = disk.read(rel);
    // In one lock, so that no other dp process plans another content between the look at the time and the write.
    drafts.saving(() => {
      const planned = plan.files().get(rel);
      if (!planned && current === null) throw nothing();
      const curMtime = planned && planned.change !== "deleted" ? plan.mtime(rel) : current === null ? null : codemod.readCodeFile(project, rel).mtime;
      if (mtime !== null && curMtime !== null && Math.abs(curMtime - mtime) > 0.001) {
        throw new ModelError("The file changed since you opened it. Reopen it to see the new version.");
      }
      plan.write(rel, str(b.content), current);
    });
    return c.json({ path: rel, mtime: plan.mtime(rel) ?? (current === null ? 0 : codemod.readCodeFile(project, rel).mtime) });
  });

  /** Plan a new file (drafts only). */
  app.post("/api/code/file", async (c) => {
    const b = await objBody(c);
    const id = draftOnly("New files");
    const rel = writeRel(b.path, () => new HiddenPart());
    // `mapTo`: also add the path to that element's (or relationship's) code paths. Both or neither:
    // the model edit validates first (it can refuse), the planned file is written last, and a
    // failed write puts the model back. In one lock, so the step that is taken back then is this one.
    const mapTo = b.mapTo === undefined || b.mapTo === null ? null : str(b.mapTo);
    drafts.saving(() => {
      if (drafts.code(id).kind(rel) !== null) throw new ModelError(`${rel} already exists.`);
      const plan = drafts.codePlan(id);
      const content = str(b.content);
      if (mapTo === null) return plan.write(rel, content, null);
      checkSize(content);
      const draft = writable();
      draft.reloadIfChanged();
      // A path inside a folder the object already maps needs no new code path.
      const mapped = codePathCovered(sel().src.workspace, mapTo, rel);
      if (!mapped) ctx.edit((ws) => addCodePath(ws, mapTo, rel));
      try {
        plan.write(rel, content, null);
      } catch (e) {
        if (!mapped) draft.undo();
        throw e;
      }
    });
    return c.json({ path: rel });
  });

  /** Plan the removal of a file (drafts only). */
  app.delete("/api/code/file", (c) => {
    const id = draftOnly("Removing files");
    const rel = writeRel(c.req.query("path"), noFile);
    drafts.saving(() => {
      if (drafts.code(id).kind(rel) !== "file") throw noFile();
      drafts.codePlan(id).remove(rel, disk.read(rel));
    });
    return ok(c);
  });

  /** Drop the draft's planned edit of one file. */
  app.post("/api/code/revert", async (c) => {
    const b = await objBody(c);
    const id = draftOnly("Reverting files");
    // Only the draft is touched, so this works while there is no code folder too.
    const rel = codeRel(str(b.path));
    if (!rel) throw new ModelError(OUTSIDE_MESSAGE);
    const plan = drafts.codePlan(id);
    const { gone } = view();
    // Which files are closed to a person with a rule cannot be told without the code folder, so nothing is reverted then, whatever the path.
    if (gone) inRoot(rel);
    // A planned edit of a closed file stays, and the answer is the one for a path that nothing is planned at.
    if (!(gone?.(rel) && plan.files().has(rel))) plan.revert(rel);
    return ok(c);
  });

  /** Whether a file of the code folder is not there for the request's person, whatever version is shown. */
  const isGone = (rel: string): boolean => sel().sight !== null && closedIn(closedCode(project, disk, () => sel().hidden))!(rel);

  /** Open a code folder's file in the text editor of this computer (Wave 16b, item 14; see the file's header). */
  app.post("/api/code/open-local", async (c) => {
    const why = openRefusal(ctx.opener, c);
    if (why) throw new HttpError(403, why);
    const b = await objBody(c);
    const extra = Object.keys(b).find((k) => k !== "path");
    if (extra !== undefined) throw new HttpError(422, `"${extra}" is not part of an open request: send "path" only.`);
    if (typeof b.path !== "string" || !b.path) throw new HttpError(422, '"path" is required: the file\'s path in the code folder.');
    const rel = relOf(b.path); // inside the code root, no hidden part
    // The project's own folders are not code (owner answer 5): the viewer does not show their files, so none opens here either.
    if (own(rel) || isGone(rel)) throw new ModelError(NO_FILE);
    const target = safePath(project, rel); // inside the code root with links followed, no hidden part there either
    let real: string;
    let stat: fs.Stats;
    try {
      real = fs.realpathSync.native(target);
      stat = fs.statSync(real);
    } catch {
      throw new ModelError(NO_FILE);
    }
    if (stat.isDirectory()) throw new ModelError(A_FOLDER);
    if (!stat.isFile()) throw new ModelError(NOT_PLAIN);
    const opener = ctx.opener!;
    const problem = sourceOpenProblem(rel, real, stat, opener.platform) ?? (await opener.inspect(real));
    if (problem) throw new ModelError(problem);
    if (!stillSameFile(target, real, stat)) throw new ModelError(CHANGED_WHILE_CHECKED);
    await startOpener(opener, real, true);
    return ok(c);
  });
}
