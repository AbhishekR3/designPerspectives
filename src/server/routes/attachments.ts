/**
 * Attachment routes (Wave 16a): the raw upload, a stored file, the store's usage, removing files nothing refers to, and the
 * files attached to an element, a relationship or a diagram.
 *
 *   POST   /api/attachments                    attach         the file's bytes as the body -> UploadAnswer
 *   GET    /api/attachments                    open           AttachmentUsage
 *   GET    /api/attachments/open-types         open           OpenTypes: what a file on this computer opens as here
 *   PUT    /api/attachments/open-types         people.manage  {added} (OpenTypesInput) -> OpenTypes; only where opening is
 *                                                             possible (openLocal.ts); never on a read-only server
 *   POST   /api/open-local                     open           {path} (OpenLocalInput), header X-DP-Open: 1 -> {ok}
 *   GET    /api/attachments/:hash              open           the stored file
 *   DELETE /api/attachments/:hash              edit, on main  refused while something refers to the file -> {ok}
 *   POST   /api/attachments/remove-unused      edit, on main  removes every unused stored file -> RemoveUnusedAnswer
 *   POST   /api/elements/:id/attachments       edit           {add?, remove?} (AttachmentChange) -> AttachmentsAnswer
 *   POST   /api/relationships/:id/attachments  edit           the same
 *   POST   /api/diagrams/:key/attachments      edit           the same, on a diagram's or a flow's view (not a connector or
 *                                                             code diagram: they have no view)
 *
 * The last three change the model of the version shown (a draft: `draft.edit`), as one undo step; attaching a stored file
 * (an `add` entry with a hash) also needs `attach`. Who attaches and when are set here (`ctx.attachOptions`), never taken
 * from the request; a stored file must be in the store (upload it first).
 *
 * The upload. Its cross-site rule (requestProtection.ts `uploadRefusal`) runs before the body is read and before sign-in
 * is looked at, in place of the 5 MB limit and the JSON-only rule: `Content-Type: application/octet-stream`, the header
 * `X-DP-Upload: 1` (another site's page cannot send it without a preflight, which dp never answers with CORS headers),
 * and a Content-Length of at most 10 MB. The Host, cross-site and Origin checks apply as to every change. This route runs
 * the same rule again, then reads the file name (`X-DP-Name`, URL-encoded; refused by its extension before the body is
 * read), counts the upload (UPLOADS_PER_MINUTE per person: the signed-in name, and with sign-in off one count for the
 * server, since a name the client sends could be changed at will), and streams the body into the store, which cuts it
 * off at 10 MB + 1 byte and works out the type from the bytes.
 *
 * A stored file is sent with the type the server worked out (never one a client sent), `X-Content-Type-Options: nosniff`,
 * `Content-Security-Policy: sandbox; default-src 'none'` (kept over the app's policy: requestProtection.ts `ownCsp`), and
 * - images: inline;
 * - a PDF: inline, as `<hash>.pdf`;
 * - text (.txt, .md, .csv, .json): `text/plain; charset=utf-8`, as a download;
 * - Office files: as a download.
 * `Cache-Control: private, no-cache` with the hash as the ETag: the browser asks each time (a 304 when it has the bytes),
 * so sign-in, the person's access and the hub's project are checked on every request, and a removed file is not shown
 * from a cache. It works on a read-only server and for anyone who can open the project.
 *
 * The store is the project's, whatever version a request shows: removing a file is decided on main (auth.ts
 * STORE_ROUTES) and needs `edit` there, and a file something refers to (`ctx.referencedHashes`) is never removed. An
 * unused file is one nothing refers to that is older than UNUSED_GRACE_MS (attachments.ts): a file just uploaded for a
 * comment, a note or a decision not saved yet is not unused. DELETE removes the one file a person picked, whatever its age.
 * A route added later under /api/attachments/<word> (GET or DELETE) must be registered before `/:hash`.
 *
 * For a person whose role has a "Cannot see" list the store holds only the files of seenFiles.ts (Wave 19): any other is not there (404,
 * before the ETag is looked at), no answer says that a file was stored already or counts one, and they remove none. What only something hidden
 * refers to is still never removed: a file of their own that they take away is gone to them, and stays in the store.
 *
 * Opening a file on this computer (Wave 16b, SEC-03). POST /api/open-local opens, in its default app, a file a local
 * reference names: the path exactly as an attachment of an element, a relationship, a view, a decision, a comment or a
 * reply stores it, or a decision's `local:` link, in the version the request shows ("That path is not referenced here."
 * otherwise). Before anything starts: the request must be allowed to open at all (openLocal.ts `openRefusal`, 403); the
 * path is resolved (`~/` is the home folder, every link followed) to a plain file (a folder, an .app bundle or a missing
 * file is refused with the reason); neither the stored nor the real name may end in a type dp never opens, the real one
 * must be built in or an accepted added type, and what the file holds must not be a program or a script (openTypes.ts
 * `openProblem`); on macOS the file may carry no app of its own and be no alias (openLocal.ts `macInspect`). Then the
 * system's opener is started with the real path as its one argument, and the answer is {ok: true}.
 * The added types are kept in `.dp/open-types.json` and count only while this machine's record of what dp saved there
 * matches (openTypes.ts); saving them, like opening, is possible only where dp runs on this computer, from a browser there.
 */

import type { Context, Hono } from "hono";
import { gitUserName } from "../../core/git.js";
import { addsStoredFile, attachmentChange, ModelError } from "../../core/modelEdits.js";
import { ATTACHMENT_TYPE_INFO, cleanAttachmentName, isAttachmentHash, MAX_PROJECT_BYTES, nearCap, typeOfFileName, UPLOADS_PER_MINUTE } from "../../core/attachments.js";
import { attachTo, localPathsInThreads, localPathsInVersion, versionRefs, type AttachTarget } from "../../core/attachmentRefs.js";
import { acceptedAddedTypes, CHANGED_WHILE_CHECKED, localTarget, openProblem, openTypesState, parseAddedTypes, realLocalFile, saveOpenTypes, stillSameFile } from "../../core/openTypes.js";
import type { AttachmentsAnswer, AttachmentUsage, OpenTypes, RemoveUnusedAnswer, UploadAnswer } from "../../shared/types.js";
import { decide } from "../auth.js";
import { canOpenHere, openRefusal, startOpener } from "../openLocal.js";
import { ownCsp, SANDBOX_CSP, uploadRefusal } from "../requestProtection.js";
import { HttpError, objBody, type Ctx } from "../routeContext.js";
import { attachOptionsOf, filesOf, uploadedBy, type SeenFiles } from "../seenFiles.js";

const NO_SUCH = "There is no such attachment in this project.";
/** The refusal of a path no reference in the version shown holds. */
export const NOT_REFERENCED = "That path is not referenced here.";
/** The refusal of a change to the added open types where opening is not possible. */
export const OPEN_TYPES_NOT_HERE = "The types that open are set on the computer that runs dp, from a browser there (one project, not a hub).";

/** The file name of an upload: the `X-DP-Name` header, URL-decoded, as `cleanAttachmentName` takes it. */
function uploadName(raw: string | undefined): string {
  if (raw === undefined || raw.trim() === "") throw new HttpError(422, "An upload needs the file's name in the X-DP-Name header (URL-encoded).");
  let name: string;
  try {
    name = decodeURIComponent(raw);
  } catch {
    throw new HttpError(422, "The X-DP-Name header must be the file's name, URL-encoded.");
  }
  return cleanAttachmentName(name);
}

/** True when an If-None-Match header names `etag` (or is "*"). */
function matches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(",").some((t) => {
    const v = t.trim();
    return v === "*" || v.replace(/^W\//, "") === etag;
  });
}

export function registerAttachments(app: Hono, ctx: Ctx): void {
  const { attachments } = ctx;
  const gitName = gitUserName(ctx.project.dir);

  /** Whose count an upload goes on: the signed-in person, else the whole server (one person on a local server). */
  const rateKey = (c: Context): string => {
    const user = ctx.who(c).user;
    return user ? `person:${user.name.toLowerCase()}` : `server:${gitName ?? "anonymous"}`;
  };

  /** The store's changes act on main (auth.ts STORE_ROUTES decides them there too): `edit` on main. */
  const needEditOnMain = (c: Context): void => {
    const why = decide("edit", ctx.who(c), "main");
    if (why) throw new HttpError(403, why);
  };

  /** The usage of the files the person may know of. */
  const usageOf = (seen: SeenFiles | null): Omit<AttachmentUsage, "unused" | "missing"> => {
    const usage = attachments.usage();
    if (!seen) return usage;
    const files = usage.files.filter((f) => seen.knows(f.hash));
    const totalBytes = files.reduce((n, f) => n + f.size, 0);
    return { ...usage, files, totalBytes, nearCap: nearCap(totalBytes), partial: true };
  };

  app.post("/api/attachments", async (c) => {
    const refused = uploadRefusal(c); // installProtection ran it already; kept here so the route never runs without it
    if (refused) return c.json({ detail: refused.detail }, refused.status);
    const name = uploadName(c.req.header("x-dp-name"));
    typeOfFileName(name); // refused by its extension: nothing is read, nothing is counted
    const wait = attachments.uploads.take(rateKey(c));
    if (wait > 0) {
      const s = Math.ceil(wait / 1000);
      throw new HttpError(429, `Too many uploads: at most ${UPLOADS_PER_MINUTE} a minute. Try again in ${s} second${s === 1 ? "" : "s"}.`);
    }
    const stored = await attachments.put(c.req.raw.body ?? new Uint8Array(0), name);
    if (ctx.sel().sight) {
      uploadedBy(ctx, c, stored.hash);
      const { totalBytes, capBytes, nearCap } = usageOf(filesOf(ctx, c));
      return c.json({ ...stored, existed: false, projectBytes: totalBytes, capBytes, nearCap } satisfies UploadAnswer);
    }
    const projectBytes = attachments.totalBytes();
    return c.json({ ...stored, projectBytes, capBytes: MAX_PROJECT_BYTES, nearCap: nearCap(projectBytes) } satisfies UploadAnswer);
  });

  /** The unused files; for a person with a rule, of those they may know of, the ones that nothing they see refers to. */
  const unusedOf = (seen: SeenFiles | null): string[] => (seen ? attachments.unused(new Set()).filter((hash) => seen.knows(hash) && !seen.refers(hash)) : attachments.unused(ctx.referencedHashes()));

  /** Remove a file that nothing they see refers to. To say that it is still in use would tell that something hidden has it, so the store keeps it and they are not told. */
  const removeFor = (seen: SeenFiles, hash: string): boolean => {
    const kept = ctx.referencedHashes().has(hash);
    seen.forget(hash);
    return kept || attachments.remove(hash);
  };

  /** The store's usage, with the unused files (nothing refers to them and they are past their grace: what remove-unused
   *  removes) and the files the version shown, the comments or the reference notes refer to that the store does not hold. */
  app.get("/api/attachments", (c) => {
    const seen = filesOf(ctx, c);
    const usage = usageOf(seen);
    const held = new Set((seen ? attachments.list() : usage.files).map((f) => f.hash));
    const unused = unusedOf(seen);
    const missing = [...new Set(versionRefs(ctx.sel().src, ctx.refSources()).map((r) => r.hash))].filter((h) => !held.has(h));
    return c.json({ ...usage, unused, missing } satisfies AttachmentUsage);
  });

  // ------------------------------------------------------------ opening a file on this computer (Wave 16b)

  app.get("/api/attachments/open-types", (c) => {
    const canOpen = canOpenHere(ctx.opener, c);
    const canSave = canOpen && decide("people.manage", ctx.who(c), ctx.sel().ref) === null;
    return c.json({ ...openTypesState(ctx.project.root), canOpen, canSave } satisfies OpenTypes);
  });

  app.put("/api/attachments/open-types", async (c) => {
    if (!canOpenHere(ctx.opener, c)) throw new HttpError(403, OPEN_TYPES_NOT_HERE);
    const b = await objBody(c);
    const extra = Object.keys(b).find((k) => k !== "added");
    if (extra !== undefined) throw new HttpError(422, `"${extra}" is not part of the open types: send "added", the whole list of added types.`);
    return c.json({ ...saveOpenTypes(ctx.project.root, parseAddedTypes(b.added)), canOpen: true, canSave: true } satisfies OpenTypes);
  });

  app.post("/api/open-local", async (c) => {
    const why = openRefusal(ctx.opener, c);
    if (why) throw new HttpError(403, why);
    const b = await objBody(c);
    const extra = Object.keys(b).find((k) => k !== "path");
    if (extra !== undefined) throw new HttpError(422, `"${extra}" is not part of an open request: send "path" only.`);
    if (typeof b.path !== "string" || !b.path) throw new HttpError(422, '"path" is required: the path of the file exactly as it is attached or linked.');
    const stored = b.path;
    const src = ctx.sel().src;
    if (!localPathsInVersion(src.workspace, src.decisions).has(stored) && !localPathsInThreads(ctx.comments.list()).has(stored)) throw new ModelError(NOT_REFERENCED);
    const { real, stat } = realLocalFile(stored);
    const opener = ctx.opener!;
    const problem = openProblem(stored, real, stat, { added: acceptedAddedTypes(ctx.project.root), platform: opener.platform }) ?? (await opener.inspect(real));
    if (problem) throw new ModelError(problem);
    if (!stillSameFile(localTarget(stored), real, stat)) throw new ModelError(CHANGED_WHILE_CHECKED);
    await startOpener(opener, real);
    return ctx.ok(c);
  });

  app.get("/api/attachments/:hash", (c) => {
    const hash = c.req.param("hash");
    const info = isAttachmentHash(hash) ? attachments.info(hash) : null;
    if (!info || filesOf(ctx, c)?.knows(hash) === false) return c.json({ detail: NO_SUCH }, 404);
    const t = ATTACHMENT_TYPE_INFO[info.type];
    const disposition = t.opens === "image" ? "inline" : t.opens === "pdf" ? `inline; filename="${hash}.${t.ext}"` : `attachment; filename="${hash}.${t.ext}"`;
    const etag = `"${hash}"`;
    const headers = {
      "Content-Type": t.mime,
      "Content-Disposition": disposition,
      "Content-Security-Policy": SANDBOX_CSP,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-cache",
      ETag: etag,
    };
    ownCsp(c, SANDBOX_CSP);
    if (matches(c.req.header("if-none-match"), etag)) return c.body(null, 304, headers);
    const file = attachments.read(hash); // checked again: an AttachmentError when it was changed outside dp
    if (!file) return c.json({ detail: NO_SUCH }, 404);
    return c.body(new Uint8Array(file.bytes), 200, headers);
  });

  app.delete("/api/attachments/:hash", (c) => {
    needEditOnMain(c);
    const hash = c.req.param("hash");
    const seen = filesOf(ctx, c);
    if (!isAttachmentHash(hash) || !attachments.has(hash) || seen?.knows(hash) === false) return c.json({ detail: NO_SUCH }, 404);
    if (seen ? seen.refers(hash) : ctx.referencedHashes().has(hash)) throw new ModelError("This file is still attached to something, so it cannot be removed. Take it off there first.");
    if (seen) removeFor(seen, hash);
    else attachments.remove(hash);
    return ctx.ok(c);
  });

  app.post("/api/attachments/remove-unused", (c) => {
    needEditOnMain(c);
    const seen = filesOf(ctx, c);
    const removed = seen ? unusedOf(seen).filter((hash) => removeFor(seen, hash)) : attachments.removeExcept(ctx.referencedHashes());
    return c.json({ removed } satisfies RemoveUnusedAnswer);
  });

  // ------------------------------------------------------------ the files attached to an object or a diagram

  /** `{add?, remove?}` and nothing else; `attach` on top of the route's `edit` when a stored file is added. */
  const changeOf = async (c: Context) => {
    const b = await objBody(c);
    const extra = Object.keys(b).find((k) => k !== "add" && k !== "remove");
    if (extra !== undefined) throw new HttpError(422, `"${extra}" is not part of a change of attachments: send "add" and "remove".`);
    const change = attachmentChange(b);
    if (addsStoredFile(change)) ctx.needAttach(c);
    return change;
  };
  const attachRoute = (target: (c: Context) => AttachTarget) => async (c: Context) => {
    const change = await changeOf(c);
    const t = target(c);
    const opts = attachOptionsOf(ctx, c);
    const files = ctx.edit((ws) => attachTo(ws, t, change, opts));
    return c.json({ ok: true, attachments: files } satisfies AttachmentsAnswer);
  };
  app.post(
    "/api/elements/:id/attachments",
    attachRoute((c) => ({ type: "element", id: c.req.param("id")! })),
  );
  app.post(
    "/api/relationships/:id/attachments",
    attachRoute((c) => ({ type: "relationship", id: c.req.param("id")! })),
  );
  app.post(
    "/api/diagrams/:key/attachments",
    attachRoute((c) => ({ type: "diagram", id: c.req.param("key")! })),
  );
}
