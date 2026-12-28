/** Model routes: diagram positions, workspace, elements and relationships, plus flows, linked catalog copies and `POST /api/notes`. */

import type { Context, Hono } from "hono";
import { emptyLayout } from "../../core/designPerspectivesFile.js";
import * as diagrams from "../../core/diagrams.js";
import * as flows from "../../core/flows.js";
import * as stickies from "../../core/stickies.js";
import { isObj, str, type Obj } from "../../core/util.js";
import * as ops from "../../core/modelEdits.js";
import { ModelError } from "../../core/modelEdits.js";
import { isoDay } from "../../shared/decisionAlerts.js";
import { body, HttpError, needStr, objBody, optStr, point, setSizes, updateList, type Ctx } from "../routeContext.js";

export function registerModel(app: Hono, ctx: Ctx): void {
  const { edit, ok } = ctx;

  /** Who changes ratings, and the day, for the rows whose stars these patches change (`by` and `date` of a `Rating`): never what a request says. Only worked out when there are ratings in them, since the name can come from git. */
  const stampFor = (c: Context, patches: readonly (Obj | null)[]): ops.RatingStamp | undefined =>
    patches.some((p) => p && ("characteristic" in p || "characteristics" in p)) ? { by: ctx.attachOptions(c).by, date: isoDay(new Date(ctx.now())) } : undefined;

  /** Where boxes stand. `sizes` (optional) are saved in the same edit: a box resized at its top or left side also moves, and that is one undo step. */
  app.put("/api/diagrams/:key/positions", async (c) => {
    const key = c.req.param("key");
    const b = await objBody(c);
    if (!isObj(b.positions)) throw new HttpError(422, '"positions" is required.');
    const positions: Record<string, { x: number; y: number }> = {};
    for (const [id, p] of Object.entries(b.positions)) positions[id] = point(p, `positions.${id}`);
    // auto=true: boxes placed by the automatic layout; these are not separate undo steps.
    const auto = ["true", "1", "yes", "on"].includes((c.req.query("auto") ?? "").toLowerCase());
    const sizes = b.sizes;
    if (sizes !== undefined && !isObj(sizes)) throw new HttpError(422, '"sizes" must be an object.');
    // A layout of a diagram without its hidden boxes would put boxes on top of them for everyone else: the person's page keeps it, nothing is stored.
    if (auto && ctx.sel().sight) return ok(c);
    edit((ws, sc) => {
      diagrams.setPositions(ws, key, positions);
      if (sizes) setSizes((sc.layouts[key] ??= emptyLayout()), sizes);
    }, !auto);
    return ok(c);
  });

  // ------------------------------------------------------------ sticky notes (Wave 2a)

  /** Only the fields a sticky note has; an `id` is never taken from a request. */
  const stickyFields = (b: Obj, allowed: string[]): void => {
    for (const k of Object.keys(b)) if (!allowed.includes(k)) throw new HttpError(422, `"${k}" is not a field of a sticky note.`);
  };

  app.post("/api/diagrams/:key/stickies", async (c) => {
    const key = c.req.param("key");
    const b = await objBody(c);
    stickyFields(b, ["text", "x", "y", "on"]);
    const id = edit((ws) => stickies.addSticky(ws, key, { text: b.text, x: b.x, y: b.y, on: b.on }));
    return c.json({ id });
  });

  app.patch("/api/diagrams/:key/stickies/:id", async (c) => {
    const key = c.req.param("key");
    const id = c.req.param("id");
    const b = await objBody(c);
    stickyFields(b, ["text", "x", "y", "on"]);
    const sticky = edit((ws) => stickies.updateSticky(ws, key, id, b));
    return c.json(sticky);
  });

  app.delete("/api/diagrams/:key/stickies/:id", (c) => {
    const key = c.req.param("key");
    const id = c.req.param("id");
    edit((ws) => stickies.deleteSticky(ws, key, id));
    return ok(c);
  });

  // ------------------------------------------------------------ workspace

  app.patch("/api/workspace", async (c) => {
    const patch = await objBody(c);
    edit((ws) => {
      if ("name" in patch) {
        const name = str(patch.name).trim();
        if (!name) throw new ModelError("The workspace needs a name.");
        ws.name = name;
      }
      if ("description" in patch) ws.description = str(patch.description) || null;
    });
    return ok(c);
  });

  // ------------------------------------------------------------ notes

  // `POST /api/notes` `{target: {type, id}, text}` (Wave 20): add to what the notes of an element or a relationship say, in one edit, so that
  // nobody's note is written over by a copy the page read earlier.
  app.post("/api/notes", async (c) => {
    const b = await objBody(c);
    const { target, text } = b;
    if (Object.keys(b).some((k) => k !== "target" && k !== "text") || typeof text !== "string" || !isObj(target) || Object.keys(target).some((k) => k !== "type" && k !== "id"))
      throw new HttpError(422, 'Send "target" ({"type", "id"}) and "text", and nothing else.');
    const { type } = target;
    if (type !== "element" && type !== "relationship") throw new HttpError(422, '"target.type" must be "element" or "relationship".');
    const id = needStr(target, "id");
    edit((ws) => ops.appendNote(ws, { type, id }, text));
    return ok(c);
  });

  // ------------------------------------------------------------ elements

  app.post("/api/elements", async (c) => {
    const b = await objBody(c);
    const kind = needStr(b, "kind");
    const diagramKey = optStr(b, "diagramKey");
    const position = b.position === null || b.position === undefined ? null : point(b.position, "position");
    // connectTo / connectFrom: also create a relationship from / to that element (same undo step),
    // so a person or system added on a context, container or component diagram shows there.
    const connect = { to: optStr(b, "connectTo"), from: optStr(b, "connectFrom"), description: optStr(b, "connectDescription") };
    const made = edit((ws) => {
      const r = ops.createConnectedElement(
        ws,
        {
          kind,
          name: optStr(b, "name"),
          parentId: optStr(b, "parentId"),
          description: optStr(b, "description"),
          technology: b.technology,
          external: Boolean(b.external),
          archType: optStr(b, "archType"),
          uniqueName: Boolean(b.uniqueName),
        },
        connect,
      );
      if (diagramKey && position) diagrams.setPositions(ws, diagramKey, { [r.id]: position });
      return r;
    });
    return c.json(made.relationshipId ? made : { id: made.id });
  });

  app.patch("/api/elements/:id", async (c) => {
    const { reslug, ...patch } = await objBody(c);
    const elementId = c.req.param("id");
    // reslug: the first rename right after creating the element; the ID follows the new name.
    // Never for an element that the main model (or, in a draft, the draft's base) already has:
    // there the new ID would show as a removal plus an addition.
    const { ref } = ctx.sel();
    const known =
      ref !== "main" &&
      (ops.buildIndex(ctx.project.workspace).elements.has(elementId) || (ref.startsWith("draft:") && ops.buildIndex(ctx.drafts.base(ctx.draftId(ref)).workspace).elements.has(elementId)));
    const stamp = stampFor(c, [patch]);
    const id = edit((ws, sc) => ops.updateElement(ws, sc, elementId, patch, { reslug: reslug === true && !known, stamp }));
    return c.json({ ok: true, id });
  });

  /** Move a container to another software system, or a component to another container. */
  app.post("/api/elements/:id/move", async (c) => {
    const b = await objBody(c);
    const parentId = needStr(b, "parentId");
    const elementId = c.req.param("id");
    edit((ws, sc) => diagrams.moveWithLayout(ws, sc, elementId, parentId));
    return c.json({ ok: true, id: elementId, parentId });
  });

  /**
   * Change several elements as one edit (one undo step): `{updates: [{id, patch}, ...]}`, each patch as in PATCH /api/elements/:id.
   * An error on any element (a name in use, a technology on a person) refuses the whole request: nothing is changed.
   * Never re-slugs: that is only for the first rename of a new element.
   */
  app.post("/api/elements/update", async (c) => {
    const b = await objBody(c);
    const updates = updateList(b, { idKey: "id", idWhat: "an element ID", patchWhat: "an object", nullPatch: false, listedTwice: (id) => `The element "${id}" is listed twice.` });
    const stamp = stampFor(
      c,
      updates.map((u) => u.patch),
    );
    edit((ws, sc) => {
      for (const u of updates) ops.updateElement(ws, sc, u.id, u.patch as Obj, { stamp });
    });
    return c.json({ ok: true, updated: updates.map((u) => u.id) });
  });

  /** Delete several elements as one edit (one undo step). An id that went with an earlier one (a child) is skipped. */
  app.post("/api/elements/delete", async (c) => {
    const b = await objBody(c);
    const ids = b.ids;
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every((x): x is string => typeof x === "string" && x !== "")) {
      throw new HttpError(422, '"ids" must be a non-empty list of element IDs.');
    }
    const gone = edit((ws) => {
      const idx = ops.buildIndex(ws);
      for (const id of ids) idx.el(id); // unknown ids are refused before anything is deleted
      const all = new Set<string>();
      for (const id of ids) {
        if (all.has(id)) continue;
        for (const g of ops.deleteElement(ws, id)) all.add(g);
      }
      return all;
    });
    return c.json({ deleted: [...gone].sort() });
  });

  app.delete("/api/elements/:id", (c) => {
    const gone = edit((ws) => ops.deleteElement(ws, c.req.param("id")));
    return c.json({ deleted: [...gone].sort() });
  });

  /** Copy an element; optionally place the copy on a diagram (paste at a point) in the same undo step. */
  app.post("/api/elements/:id/duplicate", async (c) => {
    const raw = await body(c);
    if (raw !== null && !isObj(raw)) throw new HttpError(422, "The request body must be a JSON object.");
    const b: Obj = raw ?? {};
    const diagramKey = optStr(b, "diagramKey");
    const position = b.position === null || b.position === undefined ? null : point(b.position, "position");
    const id = edit((ws, sc) => {
      const newId = ops.duplicateElement(ws, sc, c.req.param("id"));
      if (diagramKey && position) diagrams.setPositions(ws, diagramKey, { [newId]: position });
      return newId;
    });
    return c.json({ id });
  });

  // ------------------------------------------------------------ relationships

  app.post("/api/relationships", async (c) => {
    const b = await objBody(c);
    const spec = {
      sourceId: needStr(b, "sourceId"),
      destinationId: needStr(b, "destinationId"),
      description: optStr(b, "description"),
      technology: b.technology,
      kind: optStr(b, "kind"),
    };
    return c.json({ id: edit((ws) => ops.createRelationship(ws, spec)) });
  });

  app.patch("/api/relationships/:id", async (c) => {
    const patch = await objBody(c);
    edit((ws) => ops.updateRelationship(ws, c.req.param("id"), patch));
    return ok(c);
  });

  app.delete("/api/relationships/:id", (c) => {
    edit((ws) => ops.deleteRelationship(ws, c.req.param("id")));
    return ok(c);
  });
}

/** Linked copies of shared catalog elements in a project (HUB-06): add, link, update from the catalog, unlink. */
export function registerCatalog(app: Hono, ctx: Ctx): void {
  const { edit, ok } = ctx;
  const catalog = () => {
    const ws = ctx.catalog();
    if (!ws) throw new HttpError(422, "This project has no shared catalog: serve it in a hub with a catalog (dp serve --hub).");
    return ws;
  };

  app.post("/api/elements/from-catalog", async (c) => {
    const b = await objBody(c);
    const cat = catalog();
    return c.json({ id: edit((ws) => ops.addFromCatalog(ws, cat, needStr(b, "catalogId"), optStr(b, "parentId"))) });
  });

  app.post("/api/elements/:id/catalog", async (c) => {
    const b = await objBody(c);
    const src = ops.catalogSource(catalog(), needStr(b, "catalogId"));
    edit((ws) => ops.linkCatalog(ws, c.req.param("id"), src));
    return ok(c);
  });

  app.post("/api/elements/:id/catalog/sync", (c) => {
    const cat = catalog();
    edit((ws) => {
      const id = c.req.param("id");
      const linked = ops.getProps(ops.buildIndex(ws).el(id))[ops.CATALOG_KEY];
      if (!linked) throw new ops.ModelError("This element is not a copy of a catalog element.");
      ops.syncFromCatalog(ws, id, ops.catalogSource(cat, linked));
    });
    return ok(c);
  });

  app.delete("/api/elements/:id/catalog", (c) => {
    edit((ws) => ops.unlinkCatalog(ws, c.req.param("id")));
    return ok(c);
  });
}

/** Flow routes: create, update and delete flows, and make a variant of one. */
export function registerFlows(app: Hono, ctx: Ctx): void {
  const { edit, ok } = ctx;

  app.post("/api/flows", async (c) => {
    const b = await objBody(c);
    const title = needStr(b, "title");
    return c.json({ key: edit((ws) => flows.createFlow(ws, title, optStr(b, "description") ?? "")) });
  });

  app.put("/api/flows/:key", async (c) => {
    const patch = await objBody(c);
    edit((ws) => flows.updateFlow(ws, c.req.param("key"), patch));
    return ok(c);
  });

  // A variant of a flow (Wave 4): a copy labelled `label` in the flow's group, as one edit (one undo step). A flow with no
  // group yet becomes variant `sourceLabel` ("A") of the group `group` (its own name). Answer: the new flow's key.
  app.post("/api/flows/:key/variants", async (c) => {
    const b = await objBody(c);
    for (const k of Object.keys(b)) if (!["label", "group", "sourceLabel"].includes(k)) throw new HttpError(422, `"${k}" is not a field of a new variant: use label, group and sourceLabel.`);
    const label = needStr(b, "label");
    const group = optStr(b, "group");
    const sourceLabel = optStr(b, "sourceLabel");
    return c.json({ key: edit((ws, sc) => flows.makeVariant(ws, sc, c.req.param("key"), { label, group, sourceLabel })) });
  });

  app.delete("/api/flows/:key", (c) => {
    edit((ws) => flows.deleteFlow(ws, c.req.param("key")));
    return ok(c);
  });
}
