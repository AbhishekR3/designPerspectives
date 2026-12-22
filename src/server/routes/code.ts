/**
 * Code routes: the code tree and files, planned code edits in drafts, and opening a code folder's file in the text editor.
 *
 * Code files are never changed on main (Wave 16b, item 13): a code edit is planned in a draft and written to the code folder
 * when the draft is applied (drafts.ts). On main, GET /api/code/file answers `readOnly: true` and PUT is refused (403,
 * CODE_ON_MAIN). In a draft, a file with a planned edit also carries `original`: the code folder's file as it is now.
 * A file over 1 MB is refused (422, `tooLargeMessage`: its size in bytes, "Edit it outside dp."), to open in any version
 * (the code folder, a draft's planned file, a git version) and to save (SEC-02).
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
import { checkSize, cleanRel, codeRel, inProtectedFolder, MAX_BYTES, PROTECTED_MESSAGE, safePath, tooLargeMessage } from "../../core/codeFiles.js";
import { noCodeToSearch, searchCode, searchQuery } from "../../core/codeSearch.js";
import { keyCodeEntriesOf, keyCodeResponse } from "../../core/keyCode.js";
import { ownFolderTest, searchGate } from "../../assistant/fileGate.js";
import { isHidden, str } from "../../core/util.js";
import { addCodePath, buildIndex, CODE_KEY, codePathCovered, getJson, ModelError } from "../../core/modelEdits.js";
import { A_FOLDER, CHANGED_WHILE_CHECKED, NO_FILE, NOT_PLAIN, sourceOpenProblem, stillSameFile } from "../../core/openTypes.js";
import { CODE_SEARCH_LIMIT, CODE_SEARCH_LIMIT_MAX, type CodeFile, type CodeSearchResult, type KeyCodeResponse } from "../../shared/types.js";
import { openRefusal, startOpener } from "../openLocal.js";
import { HttpError, num, objBody, type Ctx } from "../routeContext.js";

/** The refusal of a change to a code file on main (Wave 16b). */
export const CODE_ON_MAIN = "dp no longer changes code files on main: open a draft and plan the change there; it is written when the draft is applied.";

export function registerCode(app: Hono, ctx: Ctx): void {
  const { project, drafts, disk, ok, sel, draftId, writable } = ctx;

  // In a draft, code files are read from and saved to the draft's planned edits; the code folder
  // is only written when the draft is applied. A git version's code is read-only.
  const view = () => {
    const s = sel();
    return { draft: s.ref.startsWith("draft:") ? draftId(s.ref) : null, git: s.ref.startsWith("ref:"), code: s.code };
  };
  const relOf = (p: unknown): string => {
    const rel = codeRel(str(p));
    if (!rel) throw new ModelError("That path is outside the code folder.");
    if (project.codeRoot === null) throw new ModelError("No code folder is set. Start the app with --code-root <folder>.");
    return rel;
  };
  /** A path that a code edit (planned or direct) may write: not in the project's own folders. */
  const writeRel = (p: unknown): string => {
    const rel = relOf(p);
    if (inProtectedFolder(project.codeRoot, rel, [project.dir, path.join(project.root, ".dp")])) throw new ModelError(PROTECTED_MESSAGE);
    return rel;
  };
  const draftOnly = (what: string): string => {
    const v = view();
    if (v.git) throw new HttpError(403, "This version of the model is read-only.");
    if (!v.draft) throw new ModelError(`${what} can only be planned in a draft. Open or start a draft first.`);
    return v.draft;
  };

  /** Whether a path lies in the project's own folders (on its real path too): not code, so it is not there for a reader. */
  const own = (rel: string): boolean => ownFolderTest(project, disk)(rel);

  app.get("/api/code/tree", (c) => {
    const v = view();
    const at = c.req.query("path") ?? "";
    if (own(at)) throw new HttpError(404, "No such folder.");
    // On main the code folder's path is checked first, for its messages (no code folder, a path outside it); the listing is of the shown source.
    if (!v.draft && !v.git) safePath(project.codeRoot, at);
    return c.json({ entries: codemod.listTree(v.code, at) });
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
      scope = { id: scopeId, paths: getJson<string>(el, CODE_KEY) };
      if (!scope.paths.length) throw new HttpError(422, noCodeToSearch(el.name));
    }
    const gate = searchGate({ project, view: { code: s.code } });
    if ("problem" in gate) throw new HttpError(422, `The code cannot be searched: ${gate.problem}`);
    return c.json(searchCode(s.code, gate, q, { scope, limit }) satisfies CodeSearchResult);
  });

  // The files behind an element's code paths (folders expanded), for the "leaves from / arrives at file" choices.
  app.get("/api/code/files", (c) => {
    const id = c.req.query("owner") ?? "";
    const v = view();
    const el = buildIndex(sel().src.workspace).elements.get(id);
    if (!el) throw new HttpError(404, `No element ${id}`);
    const [files] = codemod.expandPaths(v.code, getJson<string>(el, CODE_KEY));
    return c.json({ files });
  });

  // An element's key code checked against the version shown, with dp's hints (COD-15).
  app.get("/api/code/key", (c) => {
    const id = c.req.query("owner") ?? "";
    const s = sel();
    const el = buildIndex(s.src.workspace).elements.get(id);
    if (!el) throw new HttpError(404, `No element ${id}`);
    const codePaths = getJson<string>(el, CODE_KEY);
    // The element's code paths that are hidden or not there: dp check warns about those, so their key code is not checked again.
    const missingPaths = codePaths.filter((p) => {
      const rel = cleanRel(p);
      return rel === null || isHidden(rel) || s.code.kind(rel) === null;
    });
    const gate = searchGate({ project, view: { code: s.code } });
    const hints = c.req.query("hints") === "1";
    const response = keyCodeResponse(s.code, gate, id, { name: el.name, codePaths, keyCode: keyCodeEntriesOf(el) }, { missingPaths, hints });
    return c.json(response satisfies KeyCodeResponse);
  });

  /** The code folder's file as it is now, or null (not there, or not readable as text here). */
  const originalOf = (rel: string): CodeFile["original"] => {
    try {
      const f = codemod.readCodeFile(project.codeRoot, rel);
      return { content: f.content, mtime: f.mtime };
    } catch {
      return null;
    }
  };

  app.get("/api/code/file", (c) => {
    const p = c.req.query("path");
    if (p === undefined) throw new HttpError(422, '"path" is required.');
    // The path is made clean first (inside the code root, no hidden part, never absolute), so the own-folder test sees the
    // path that is read: an absolute path to architecture/ would otherwise pass the test and be read on main.
    const rel = relOf(p);
    if (own(rel)) throw new HttpError(404, "No such file.");
    const v = view();
    // A file over MAX_BYTES is refused with its size in every version, as readCodeFile refuses the code folder's: never
    // shown cut (SEC-02). The size is found without reading the file (`git cat-file -s`, the planned file's length).
    const refuseLarge = (size: number | null) => {
      if (size !== null && size > MAX_BYTES) throw new ModelError(tooLargeMessage(size));
    };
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
      const onDisk = codemod.readCodeFile(project.codeRoot, rel);
      return c.json({ ...onDisk, planned: planned?.change ?? null, readOnly, ...(planned ? { original: { content: onDisk.content, mtime: onDisk.mtime } } : {}) } satisfies CodeFile);
    }
    // Main: the code folder's file, never saved from here (CODE_ON_MAIN).
    return c.json({ ...codemod.readCodeFile(project.codeRoot, rel), planned: null, readOnly: true } satisfies CodeFile);
  });

  app.put("/api/code/file", async (c) => {
    const b = await objBody(c);
    const mtime = b.mtime === null || b.mtime === undefined ? null : num(b.mtime, "mtime");
    const v = view();
    if (v.git) throw new HttpError(403, "This version of the model is read-only.");
    if (!v.draft) throw new HttpError(403, CODE_ON_MAIN);
    const rel = writeRel(b.path);
    const plan = drafts.codePlan(v.draft);
    const planned = plan.files().get(rel);
    const current = disk.read(rel);
    if (!planned && current === null) throw new ModelError("No such file. Use New file to plan a new one.");
    const curMtime = planned && planned.change !== "deleted" ? plan.mtime(rel) : current === null ? null : codemod.readCodeFile(project.codeRoot, rel).mtime;
    if (mtime !== null && curMtime !== null && Math.abs(curMtime - mtime) > 0.001) {
      throw new ModelError("The file changed since you opened it. Reopen it to see the new version.");
    }
    plan.write(rel, str(b.content), current);
    return c.json({ path: rel, mtime: plan.mtime(rel) ?? (current === null ? 0 : codemod.readCodeFile(project.codeRoot, rel).mtime) });
  });

  /** Plan a new file (drafts only). */
  app.post("/api/code/file", async (c) => {
    const b = await objBody(c);
    const id = draftOnly("New files");
    const rel = writeRel(b.path);
    if (drafts.code(id).kind(rel) !== null) throw new ModelError(`${rel} already exists.`);
    const plan = drafts.codePlan(id);
    // `mapTo`: also add the path to that element's (or relationship's) code paths. Both or neither:
    // the model edit validates first (it can refuse), the planned file is written last, and a
    // failed write puts the model back.
    const mapTo = b.mapTo === undefined || b.mapTo === null ? null : str(b.mapTo);
    if (mapTo === null) {
      plan.write(rel, str(b.content), null);
      return c.json({ path: rel });
    }
    const content = str(b.content);
    checkSize(content);
    const draft = writable();
    // A path inside a folder the object already maps needs no new code path.
    const mapped = codePathCovered(draft.workspace, mapTo, rel);
    if (!mapped) draft.edit((ws) => addCodePath(ws, mapTo, rel));
    try {
      plan.write(rel, content, null);
    } catch (e) {
      if (!mapped) draft.undo();
      throw e;
    }
    return c.json({ path: rel });
  });

  /** Plan the removal of a file (drafts only). */
  app.delete("/api/code/file", (c) => {
    const id = draftOnly("Removing files");
    const rel = writeRel(c.req.query("path"));
    if (drafts.code(id).kind(rel) !== "file") throw new ModelError("No such file.");
    drafts.codePlan(id).remove(rel, disk.read(rel));
    return ok(c);
  });

  /** Drop the draft's planned edit of one file. */
  app.post("/api/code/revert", async (c) => {
    const b = await objBody(c);
    const id = draftOnly("Reverting files");
    drafts.codePlan(id).revert(relOf(b.path));
    return ok(c);
  });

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
    if (own(rel)) throw new ModelError(NO_FILE);
    const target = safePath(project.codeRoot, rel); // inside the code root with links followed, no hidden part there either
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
