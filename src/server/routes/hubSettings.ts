/**
 * The settings of one project in a hub (HUB-04), for people with `hub.admin`: its code folder.
 *
 *   GET   /api/hub/projects/:id/settings                                HubProjectSettings
 *   PATCH /api/hub/projects/:id   {codeRoot, leadsTo?, shared?: true}   HubProjectSettings; null: the project's own folder
 *
 * dp shows the files of a code folder to everyone who may open the project, so a folder outside the hub is chosen only by a person at the
 * computer that runs dp: a connection from that computer, on a server that answers it alone (AppOptions `localAdmin`), with a header that
 * a page on another site cannot send. From anywhere else such a path is refused as it is written, in the same words whether the folder
 * is there or not. Two answers (409) ask the person before the folder is taken: the path leads to another folder (`LeadsToAnswer`), and
 * other projects read it too (`SharedCodeAnswer`). The rules for the folder are in core/codeFolder.ts; `POST /api/hub/projects` (server/hub.ts) takes a code folder too
 * and uses the helpers here.
 */

import type { Context, Hono } from "hono";
import { LeadsTo, OnlyInsideHub, SharedCode } from "../../core/codeFolder.js";
import type { HubProjectSettings, LeadsToAnswer, SharedCodeAnswer } from "../../shared/types.js";
import type { Hub } from "../hub.js";
import { fromThisMachine } from "../openLocal.js";
import { HttpError, objBody } from "../routeContext.js";
import { LOCAL_HEADER } from "./commit.js";
import { needAdmin, whoOf, type HubCtx } from "./hub.js";

/** Whether whoever asks sits at the computer that runs dp. Asked after `needAdmin`. */
export const atThisComputer = (localAdmin: boolean | undefined, c: Context): boolean => localAdmin === true && fromThisMachine(c) && c.req.header(LOCAL_HEADER) === "1";

/** The code folder in a request body, as it was typed, or null for the project's own folder; and what the person was asked about it. */
export function codeFolderAsked(b: Record<string, unknown>): { typed: string | null; leadsTo?: string; shared: boolean } {
  const { codeRoot = null, leadsTo, shared = false } = b;
  if (codeRoot !== null && typeof codeRoot !== "string") throw new HttpError(422, '"codeRoot" must be the path of a folder, or null for the project\'s own folder.');
  if (leadsTo !== undefined && typeof leadsTo !== "string") throw new HttpError(422, '"leadsTo" must be the folder that the answer about the path gave.');
  if (typeof shared !== "boolean") throw new HttpError(422, '"shared" must be true or false.');
  return { typed: codeRoot, leadsTo, shared };
}

/** The answer when a code folder was not taken; any other error is thrown again. */
export function codeFolderRefused(c: Context, e: unknown): Response {
  if (e instanceof OnlyInsideHub) throw new HttpError(403, e.message);
  // The page shows the folder to the person and sends the request again with `leadsTo`.
  if (e instanceof LeadsTo) return c.json({ detail: e.message, leadsTo: e.folder } satisfies LeadsToAnswer, 409);
  // ... names the projects to the person and sends the request again with `shared`.
  if (e instanceof SharedCode) return c.json({ detail: e.message, sharedWith: [...e.names] } satisfies SharedCodeAnswer, 409);
  throw e;
}

export function registerHubSettings(app: Hono, hubCtx: HubCtx, hub: Pick<Hub, "settings" | "setCodeFolder">, localAdmin: boolean): void {
  app.get("/api/hub/projects/:id/settings", async (c) => {
    needAdmin(hubCtx, c);
    return c.json((await hub.settings(c.req.param("id"), atThisComputer(localAdmin, c))) satisfies HubProjectSettings);
  });

  app.patch("/api/hub/projects/:id", async (c) => {
    needAdmin(hubCtx, c);
    const id = c.req.param("id");
    const b = await objBody(c);
    if (b.codeRoot === undefined) throw new HttpError(422, 'Say which code folder: "codeRoot" is its path, or null for the project\'s own folder.');
    const { typed, ...said } = codeFolderAsked(b);
    const here = atThisComputer(localAdmin, c);
    try {
      await hub.setCodeFolder(id, typed, { ...said, here, who: whoOf(hubCtx, c).user?.name ?? null });
    } catch (e) {
      return codeFolderRefused(c, e);
    }
    return c.json((await hub.settings(id, here)) satisfies HubProjectSettings);
  });
}
