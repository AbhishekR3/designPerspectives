/**
 * Attachment routes (Wave 16a): the raw upload, a stored file, the store's usage, removing files nothing refers to, and the
 * files attached to an element, a relationship or a diagram.
 *
 *   POST   /api/attachments                    attach         the file's bytes as the body -> UploadAnswer
 *   GET    /api/attachments                    open           AttachmentUsage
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
 */

import type { Context, Hono } from "hono";
import { gitUserName } from "../../core/git.js";
import { addsStoredFile, attachmentChange, ModelError } from "../../core/modelEdits.js";
import { ATTACHMENT_TYPE_INFO, cleanAttachmentName, isAttachmentHash, MAX_PROJECT_BYTES, nearCap, typeOfFileName, UPLOADS_PER_MINUTE } from "../../core/attachments.js";
import { attachTo, versionRefs, type AttachTarget } from "../../core/attachmentRefs.js";
import type { AttachmentsAnswer, AttachmentUsage, RemoveUnusedAnswer, UploadAnswer } from "../../shared/types.js";
import { decide } from "../auth.js";
import { ownCsp, SANDBOX_CSP, uploadRefusal } from "../requestProtection.js";
import { HttpError, objBody, type Ctx } from "../routeContext.js";

const NO_SUCH = "There is no such attachment in this project.";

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
    const projectBytes = attachments.totalBytes();
    return c.json({ ...stored, projectBytes, capBytes: MAX_PROJECT_BYTES, nearCap: nearCap(projectBytes) } satisfies UploadAnswer);
  });

  /** The store's usage, with the unused files (nothing refers to them and they are past their grace: what remove-unused
   *  removes) and the files the version shown, the comments or the reference notes refer to that the store does not hold. */
  app.get("/api/attachments", (c) => {
    const usage = attachments.usage();
    const held = new Set(usage.files.map((f) => f.hash));
    const unused = attachments.unused(ctx.referencedHashes());
    const missing = [...new Set(versionRefs(ctx.sel().src, ctx.refSources()).map((r) => r.hash))].filter((h) => !held.has(h));
    return c.json({ ...usage, unused, missing } satisfies AttachmentUsage);
  });

  app.get("/api/attachments/:hash", (c) => {
    const hash = c.req.param("hash");
    const info = isAttachmentHash(hash) ? attachments.info(hash) : null;
    if (!info) return c.json({ detail: NO_SUCH }, 404);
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
    if (!isAttachmentHash(hash) || !attachments.has(hash)) return c.json({ detail: NO_SUCH }, 404);
    if (ctx.referencedHashes().has(hash)) throw new ModelError("This file is still attached to something, so it cannot be removed. Take it off there first.");
    attachments.remove(hash);
    return ctx.ok(c);
  });

  app.post("/api/attachments/remove-unused", (c) => {
    needEditOnMain(c);
    return c.json({ removed: attachments.removeExcept(ctx.referencedHashes()) } satisfies RemoveUnusedAnswer);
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
    const opts = ctx.attachOptions(c);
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
