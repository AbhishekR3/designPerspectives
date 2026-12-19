/** Reference note routes (Wave 3): the project's notes with the hub's, and the hub's own (`/api/hub/reference*`, hub app only). */

import type { Context, Hono } from "hono";
import { mergedGet, mergedList, referenceSummary, type ReferenceStore } from "../../core/reference.js";
import { REFERENCE_STARTERS } from "../../core/referenceStarters.js";
import type { ReferenceEntry, ReferenceEntryInput, ReferenceListResponse } from "../../shared/types.js";
import { decide } from "../auth.js";
import { HttpError, objBody, type Ctx } from "../routeContext.js";
import { needAdmin, visibleEntries, whoOf, type HubCtx } from "./hub.js";

/** The fields of a request body that make or change an entry (the store checks each one). */
function inputOf(b: Record<string, unknown>): ReferenceEntryInput {
  const keys = ["slug", "title", "kind", "tags", "characteristics", "rules", "sources", "check", "intro", "summary", "signs", "why", "whyHeading", "instead", "example", "notes"] as const;
  const out: Record<string, unknown> = {};
  for (const k of keys) if (b[k] !== undefined) out[k] = b[k];
  return out as ReferenceEntryInput;
}

const starterInfo = (own: ReferenceStore) => ({ total: REFERENCE_STARTERS.length, added: own.countStarters(REFERENCE_STARTERS) });

export function registerReference(app: Hono, ctx: Ctx): void {
  const { reference, hubReference, who } = ctx;
  const canEdit = (c: Context) => decide("reference", who(c), "main") === null;
  const canEditHub = (c: Context) => !!hubReference && decide("hub.admin", who(c), "main") === null;

  const response = (c: Context): ReferenceListResponse => {
    const unreadable = reference.problems();
    const hubUnreadable = hubReference?.problems() ?? [];
    return {
      entries: mergedList(reference, hubReference).map(referenceSummary),
      ...(unreadable.length ? { unreadable } : {}),
      ...(hubUnreadable.length ? { hubUnreadable } : {}),
      starters: starterInfo(reference),
      canEdit: canEdit(c),
      canEditHub: canEditHub(c),
      inHub: !!hubReference,
    };
  };

  app.get("/api/reference", (c) => c.json(response(c)));

  app.get("/api/reference/:slug", (c) => {
    const scope = c.req.query("scope");
    if (scope !== undefined && scope !== "hub" && scope !== "project") throw new HttpError(422, 'scope must be "hub" or "project".');
    const e = mergedGet(c.req.param("slug"), reference, hubReference, scope);
    if (!e) throw new HttpError(404, `There is no reference note called "${c.req.param("slug")}".`);
    return c.json(e satisfies ReferenceEntry);
  });

  app.post("/api/reference", async (c) => c.json(reference.add(inputOf(await objBody(c)))));

  /** Add the starter notes that are not here yet; answers the list. */
  app.post("/api/reference/starters", (c) => {
    reference.addStarters(REFERENCE_STARTERS);
    return c.json(response(c));
  });

  /** Copy the hub's entry into this project's folder as it is (text, links and all). */
  app.post("/api/reference/:slug/copy-from-hub", (c) => {
    const slug = c.req.param("slug");
    if (!hubReference) throw new HttpError(409, "This project is not in a hub with reference notes.");
    const text = hubReference.rawText(slug);
    if (text === undefined) throw new HttpError(404, `The hub has no reference note called "${slug}".`);
    return c.json(reference.addRaw(slug, text));
  });

  app.put("/api/reference/:slug", async (c) => c.json(reference.update(c.req.param("slug"), inputOf(await objBody(c)))));

  app.delete("/api/reference/:slug", (c) => {
    reference.remove(c.req.param("slug"));
    return ctx.ok(c);
  });
}

/** The hub's own routes, on the hub app only: reading needs a person who can open a project (or sign-in off); changes need `hub.admin`. */
export function registerHubReference(app: Hono, hub: HubCtx, store: ReferenceStore, off: () => string | null = () => null): void {
  const canRead = (c: Context): void => {
    if (!hub.auth.loginRequired) return;
    if (!whoOf(hub, c).user || visibleEntries(hub, c).length === 0) throw new HttpError(403, "You need access to a project in this hub to read its reference notes.");
  };
  const canEdit = (c: Context) => decide("hub.admin", whoOf(hub, c), "main") === null;
  const response = (c: Context): ReferenceListResponse => {
    const unreadable = store.problems();
    return {
      entries: mergedList(store, null).map(referenceSummary),
      ...(unreadable.length ? { unreadable } : {}),
      starters: starterInfo(store),
      canEdit: canEdit(c),
      canEditHub: canEdit(c),
      inHub: true,
    };
  };

  /** Writes: refused with the reason while the notes are off. */
  const needOn = (): void => {
    const why = off();
    if (why) throw new HttpError(409, why);
  };
  app.get("/api/hub/reference", (c) => {
    canRead(c);
    const why = off();
    if (why) return c.json({ entries: [], starters: { total: 0, added: 0 }, canEdit: false, canEditHub: false, inHub: true, off: why } satisfies ReferenceListResponse);
    return c.json(response(c));
  });
  app.get("/api/hub/reference/:slug", (c) => {
    canRead(c);
    needOn();
    const e = store.get(c.req.param("slug"));
    if (!e) throw new HttpError(404, `There is no reference note called "${c.req.param("slug")}".`);
    return c.json(e);
  });
  app.post("/api/hub/reference", async (c) => {
    needAdmin(hub, c);
    needOn();
    return c.json(store.add(inputOf(await objBody(c))));
  });
  app.post("/api/hub/reference/starters", (c) => {
    needAdmin(hub, c);
    needOn();
    store.addStarters(REFERENCE_STARTERS);
    return c.json(response(c));
  });
  app.put("/api/hub/reference/:slug", async (c) => {
    needAdmin(hub, c);
    needOn();
    return c.json(store.update(c.req.param("slug"), inputOf(await objBody(c))));
  });
  app.delete("/api/hub/reference/:slug", (c) => {
    needAdmin(hub, c);
    needOn();
    store.remove(c.req.param("slug"));
    return c.json({ ok: true });
  });
}
