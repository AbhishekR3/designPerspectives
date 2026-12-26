/**
 * Which stored files a person with a rule may know of (Wave 19, SEC-04): those that something they see refers to, and those they uploaded
 * since the server started, which nothing refers to until the comment, note or decision they are for is saved. Any other file is not there.
 */

import type { Context } from "hono";
import type { AttachmentStore } from "../core/attachments.js";
import { filesSeen } from "../core/attachmentRefs.js";
import type { AttachOptions } from "../core/modelEdits.js";
import { itemsFor } from "./checklistRequest.js";
import type { Ctx } from "./routeContext.js";
import { placesOf } from "./seenPlaces.js";

/** Uploads remembered for one person; the oldest go first. */
const UPLOADS_KEPT = 500;
const uploads = new WeakMap<AttachmentStore, Map<string, Set<string>>>();

const nameOf = (ctx: Ctx, c: Context): string => ctx.who(c).user?.name.toLowerCase() ?? "";

/** The request's person uploaded this file: they have it, so it is theirs to attach and to look at. */
export function uploadedBy(ctx: Ctx, c: Context, hash: string): void {
  const all = uploads.get(ctx.attachments) ?? new Map<string, Set<string>>();
  uploads.set(ctx.attachments, all);
  const own = all.get(nameOf(ctx, c)) ?? new Set<string>();
  all.set(nameOf(ctx, c), own);
  own.delete(hash);
  own.add(hash);
  for (const oldest of own) {
    if (own.size <= UPLOADS_KEPT) break;
    own.delete(oldest);
  }
}

export interface SeenFiles {
  /** Whether the person may know of the file: something they see refers to it, or they uploaded it. */
  knows(hash: string): boolean;
  /** Whether something they see refers to it. */
  refers(hash: string): boolean;
  /** Their upload is as if it had never been. For one they remove that something hidden refers to: the store keeps it, and to them it is gone. */
  forget(hash: string): void;
}

/** Null: they see everything. */
export function filesOf(ctx: Ctx, c: Context): SeenFiles | null {
  const places = placesOf(ctx);
  if (!places) return null;
  const { cmp } = ctx.sel();
  const versions = function* () {
    yield* places.versions();
    if (cmp) yield cmp;
  };
  const texts = () => itemsFor(ctx, places).flatMap((i) => [i.text, i.answer ?? ""]);
  const refers = filesSeen(versions(), ctx, texts);
  const own = uploads.get(ctx.attachments)?.get(nameOf(ctx, c));
  return { knows: (hash) => own?.has(hash) === true || refers(hash), refers, forget: (hash) => void own?.delete(hash) };
}

/** `ctx.attachOptions`, for whom a file they may not know of is not in the store. */
export function attachOptionsOf(ctx: Ctx, c: Context): AttachOptions {
  const opts = ctx.attachOptions(c);
  const seen = filesOf(ctx, c);
  return seen ? { ...opts, lookup: (hash) => (seen.knows(hash) ? opts.lookup(hash) : null) } : opts;
}
