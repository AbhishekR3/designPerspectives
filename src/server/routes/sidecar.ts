/** Sidecar routes: tag groups, characteristics, cost settings, rules settings, lenses, diagram layout, pinned diagrams and styles. */

import type { Hono } from "hono";
import * as diagrams from "../../core/diagrams.js";
import { isObj, type Obj } from "../../core/util.js";
import * as ops from "../../core/modelEdits.js";
import { buildIndex, ModelError, slugify, unique } from "../../core/modelEdits.js";
import { changeRules } from "../../core/rules/settings.js";
import { diagramNamed } from "../../core/pins.js";
import { hidingRoleNames } from "../../core/roles.js";
import { HiddenPart } from "../../core/visibleEdit.js";
import type { Workspace } from "../../core/workspace.js";
import {
  BUILTIN_LENSES,
  edgeLayoutData,
  emptyLayout,
  isLineShape,
  knownSections,
  lensesOf,
  lensNameTaken,
  LINE_SHAPES,
  makeLens,
  readPins,
  SECTIONS,
  type Sidecar,
} from "../../core/designPerspectivesFile.js";
import type { CostBand, CostSettings, EdgeLayout, Lens, Level, TagGroup } from "../../shared/types.js";
import { body, HttpError, needStr, num, objBody, optStr, point, setSizes, strList, updateList, type Ctx } from "../routeContext.js";

const ROUTINGS: readonly string[] = LINE_SHAPES;
/** Most corners a line may have set by hand. */
const MAX_LINE_POINTS = 50;

/** A line's hand-set corners: a list of at most 50 points with finite numbers (rounded to 0.1 px); an empty list is none. */
function linePoints(v: unknown): { x: number; y: number }[] | undefined {
  if (!Array.isArray(v)) throw new HttpError(422, "points must be a list of points.");
  if (v.length > MAX_LINE_POINTS) throw new HttpError(422, `A line can have at most ${MAX_LINE_POINTS} points.`);
  const round = (n: number) => Math.round(n * 10) / 10;
  const out = v.map((p, i) => {
    if (!isObj(p) || typeof p.x !== "number" || typeof p.y !== "number" || !Number.isFinite(p.x) || !Number.isFinite(p.y))
      throw new HttpError(422, `points[${i}] must be an object with numbers x and y.`);
    return { x: round(p.x), y: round(p.y) };
  });
  return out.length ? out : undefined;
}

function edgeLayout(v: unknown): EdgeLayout {
  if (!isObj(v)) throw new HttpError(422, "An edge layout must be an object.");
  const out: Obj = { ...v };
  for (const k of ["sourceAnchor", "targetAnchor", "control"]) {
    if (v[k] === null || v[k] === undefined) delete out[k];
    else out[k] = point(v[k], k);
  }
  const points = v.points === null || v.points === undefined ? undefined : linePoints(v.points);
  if (points) out.points = points;
  else delete out.points;
  for (const k of ["labelT", "labelOffset"]) {
    if (v[k] === null || v[k] === undefined) delete out[k];
    else out[k] = num(v[k], k);
  }
  if (v.routing === null || v.routing === undefined) delete out.routing;
  else if (!ROUTINGS.includes(v.routing as string)) throw new HttpError(422, `Line shape must be one of: ${ROUTINGS.join(", ")}.`);
  return edgeLayoutData(out as EdgeLayout) as EdgeLayout;
}

export function registerSidecar(app: Hono, ctx: Ctx): void {
  const { edit, ok } = ctx;

  // ------------------------------------------------------------ tag groups

  interface TagValueIn {
    name: string;
    color: string;
    previousName: string | null;
  }
  /** `description` is the text sent, not yet cleaned (undefined: not sent): a change is checked against the stored one. */
  const tagGroupIn = (b: Obj): { name: string; description: unknown; values: TagValueIn[] } => {
    const name = needStr(b, "name");
    const values = (Array.isArray(b.values) ? b.values : []).map((v) => {
      if (!isObj(v)) throw new HttpError(422, "Every tag value must be an object.");
      return { name: needStr(v, "name"), color: needStr(v, "color"), previousName: optStr(v, "previousName") };
    });
    return { name, description: b.description, values };
  };
  const groupValues = (values: TagValueIn[]) => values.filter((v) => v.name.trim()).map((v) => ({ name: v.name.trim(), color: v.color }));

  /**
   * Refuse to rename or remove a tag group or a value that this may not be done with (Wave 19): for a person who does not see the whole
   * project any, because hidden elements may have it, and whether one does is not said; for everybody one that a role's "Cannot see" list
   * names, because the elements would be shown again to people with that role. `to`: the group afterwards, null when it is removed.
   */
  const needMayRename = (name: string, to: TagGroup | null, renames: ReadonlyMap<string, string> = new Map()): void => {
    const { sight, real } = ctx.sel();
    real.reloadIfChanged();
    const group = real.sidecar.tagGroups.find((g) => g.name === name);
    if (!group) return; // the edit says so
    if (sight) {
      const kept = new Set(to?.values.map((v) => v.name));
      if (to?.name !== name || renames.size || group.values.some((v) => !kept.has(v.name))) throw new HiddenPart();
      return;
    }
    const why = hidingRoleNames(ctx.project.root, real.workspace, group, to, renames);
    if (why) throw new ModelError(why);
  };

  app.post("/api/tag-groups", async (c) => {
    const b = tagGroupIn(await objBody(c));
    const description = b.description === undefined ? "" : ops.cleanTagGroupDescription(b.description);
    edit((_ws, sc) => {
      const name = b.name.trim();
      if (!name) throw new ModelError("A tag group needs a name.");
      if (sc.tagGroups.some((g) => g.name === name)) throw new ModelError(`A tag group named "${name}" already exists.`);
      sc.tagGroups.push({ name, ...(description ? { description } : {}), values: groupValues(b.values) });
    });
    return ok(c);
  });

  app.put("/api/tag-groups/:name", async (c) => {
    const name = c.req.param("name");
    const b = tagGroupIn(await objBody(c));
    const newName = b.name.trim();
    const values = groupValues(b.values);
    const renames = new Map<string, string>();
    for (const v of b.values) if (v.previousName && v.name.trim() && v.previousName !== v.name.trim()) renames.set(v.previousName, v.name.trim());
    if (newName) needMayRename(name, { name: newName, values }, renames);
    edit((ws, sc) => {
      const group = sc.tagGroups.find((g) => g.name === name);
      if (!group) throw new ModelError(`No tag group named "${name}".`);
      if (!newName) throw new ModelError("A tag group needs a name.");
      if (newName !== name) {
        if (sc.tagGroups.some((g) => g.name === newName)) throw new ModelError(`A tag group named "${newName}" already exists.`);
        ops.renameTagGroupEverywhere(ws, sc, name, newName);
      }
      ops.rewriteTagValues(ws, newName, renames, new Set(values.map((v) => v.name)));
      group.name = newName;
      if (b.description !== undefined) {
        const description = ops.cleanTagGroupDescription(b.description, group.description);
        if (description) group.description = description;
        else delete group.description;
      }
      group.values = values;
    });
    return ok(c);
  });

  app.delete("/api/tag-groups/:name", (c) => {
    const name = c.req.param("name");
    needMayRename(name, null);
    edit((ws, sc) => {
      if (!sc.tagGroups.some((g) => g.name === name)) throw new ModelError(`No tag group named "${name}".`);
      ops.removeTagGroupEverywhere(ws, sc, name);
      sc.tagGroups = sc.tagGroups.filter((g) => g.name !== name);
    });
    return ok(c);
  });

  // ------------------------------------------------------------ characteristics and cost settings

  /** Replace the list of characteristics (`replaceCharacteristics`). Of an entry only the fields below can be set; what is not sent, and what dp does not know, stays as stored. */
  app.put("/api/characteristics", async (c) => {
    const b = await body(c);
    if (!Array.isArray(b)) throw new HttpError(422, "Expected a list of characteristics.");
    const entries = b.map((x): ops.CharacteristicEntry => {
      if (!isObj(x)) throw new HttpError(422, "Every characteristic must be an object.");
      const text = (key: string): string | undefined => (x[key] === undefined ? undefined : (optStr(x, key) ?? ""));
      return { name: needStr(x, "name"), previousName: optStr(x, "previousName"), description: text("description"), category: text("category"), measure: text("measure") };
    });
    const { sight, src } = ctx.sel();
    if (sight) {
      // Hidden elements may have stars on any of them, and whether one does is not said: none is renamed or removed.
      const kept = new Set(entries.map((e) => e.name.trim()));
      const isRenamed = entries.some((e) => e.previousName && e.previousName !== e.name.trim());
      if (isRenamed || src.sidecar.characteristics.some((x) => !kept.has(x.name))) throw new HiddenPart();
    }
    edit((ws, sc, decisions) => ops.replaceCharacteristics(ws, sc, decisions, entries));
    return ok(c);
  });

  app.put("/api/cost-settings", async (c) => {
    const b = await objBody(c);
    edit((_ws, sc) => {
      const currency = (typeof b.currency === "string" ? b.currency : "USD").trim() || "USD";
      if (!Array.isArray(b.bands)) throw new ModelError("Cost settings are not valid: bands must be a list.");
      const bands: CostBand[] = b.bands.map((x) => {
        if (!isObj(x) || typeof x.name !== "string" || typeof x.color !== "string") {
          throw new ModelError("Cost settings are not valid: every band needs a name and a colour.");
        }
        const max = x.max === null || x.max === undefined ? null : Number(x.max);
        if (max !== null && !Number.isFinite(max)) throw new ModelError("Cost settings are not valid: band limits must be numbers.");
        return { name: x.name.trim(), max, color: x.color };
      });
      if (!bands.length) throw new ModelError("Cost settings need at least one band.");
      const limits = bands.map((x) => x.max);
      if (limits.slice(0, -1).some((x) => x === null) || limits[limits.length - 1] !== null) {
        throw new ModelError("Only the last cost band can be open-ended, and it must be.");
      }
      const closed = limits.slice(0, -1) as number[];
      if (closed.some((x, i) => i > 0 && x <= closed[i - 1]!)) throw new ModelError("Cost band limits must increase from band to band.");
      if (bands.some((x) => !x.name)) throw new ModelError("Every cost band needs a name.");
      sc.cost = { currency, bands } satisfies CostSettings;
    });
    return ok(c);
  });

  // ------------------------------------------------------------ rules

  /** Switch presets on or off and change single rules (`RulesChange` in shared/rules.ts; `changeRules` checks every field). Only what is sent changes, so two people at two rules do not undo each other's work. */
  app.patch("/api/rules-settings", async (c) => {
    const b = await objBody(c);
    edit((_ws, sc) => changeRules(sc, b));
    return ok(c);
  });

  // ------------------------------------------------------------ lenses

  /** Whether the ID is that of a built-in lens in the version shown: a project's own lens with the ID of a newer one is listed instead of it, and can be changed and deleted. */
  const isBuiltin = (lensId: string): boolean => lensesOf(ctx.sel().src.sidecar).some((l) => l.builtin && l.id === lensId);
  const lensIn = (b: Obj, id: string): Lens => {
    const name = needStr(b, "name").trim();
    if (!name) throw new ModelError("A lens needs a name.");
    const visibleLevels = (b.visibleLevels === undefined ? ["landscape", "context", "container", "component"] : strList(b.visibleLevels, "visibleLevels")) as Level[];
    if (!visibleLevels.length) throw new ModelError("A lens must show at least one level.");
    return makeLens({
      id,
      name,
      visibleLevels,
      defaultOverlay: optStr(b, "defaultOverlay") || null,
      hiddenTagGroups: b.hiddenTagGroups === undefined ? [] : strList(b.hiddenTagGroups, "hiddenTagGroups"),
      showTechnology: b.showTechnology === undefined ? true : Boolean(b.showTechnology),
      showDescriptions: b.showDescriptions === undefined ? true : Boolean(b.showDescriptions),
      visibleSections: b.visibleSections === undefined ? [...SECTIONS] : knownSections(strList(b.visibleSections, "visibleSections")),
    });
  };

  app.post("/api/lenses", async (c) => {
    const b = await objBody(c);
    const id = edit((_ws, sc) => {
      const name = needStr(b, "name");
      const lensId = unique(slugify(name), new Set([...BUILTIN_LENSES, ...sc.lenses].map((l) => l.id)));
      if (lensNameTaken(sc, name.trim())) throw new ModelError(`A lens named "${name.trim()}" already exists.`);
      sc.lenses.push(lensIn(b, lensId));
      return lensId;
    });
    return c.json({ id });
  });

  app.put("/api/lenses/:id", async (c) => {
    const lensId = c.req.param("id");
    if (isBuiltin(lensId)) throw new HttpError(403, "Built-in lenses cannot be changed. Duplicate it instead.");
    const b = await objBody(c);
    edit((_ws, sc) => {
      const i = sc.lenses.findIndex((l) => l.id === lensId);
      if (i < 0) throw new ModelError(`No lens with ID "${lensId}".`);
      const name = needStr(b, "name").trim();
      if (lensNameTaken(sc, name, lensId)) throw new ModelError(`A lens named "${name}" already exists.`);
      const old = sc.lenses[i]!;
      sc.lenses[i] = lensIn(b, lensId);
      if (old.rawSections) sc.lenses[i]!.rawSections = old.rawSections;
    });
    return ok(c);
  });

  app.delete("/api/lenses/:id", (c) => {
    const lensId = c.req.param("id");
    if (isBuiltin(lensId)) throw new HttpError(403, "Built-in lenses cannot be deleted.");
    edit((_ws, sc) => {
      if (!sc.lenses.some((l) => l.id === lensId)) throw new ModelError(`No lens with ID "${lensId}".`);
      sc.lenses = sc.lenses.filter((l) => l.id !== lensId);
    });
    return ok(c);
  });

  // ------------------------------------------------------------ layout, styles, history

  /** Merge the default line shape / sizes / edge geometry / positions (connector and code diagrams)
   *  into the sidecar. A null value removes that entry (`lineShape: null` goes back to rounded right angles).
   *  `lineTechnology: false` hides the technology on this diagram's lines; true or null shows it again (the key is removed). */
  app.put("/api/diagrams/:key/layout", async (c) => {
    const key = c.req.param("key");
    const patch = await objBody(c);
    // auto=true: a detail saved together with the edit before it (such as which side a new line leaves from); not a separate undo step.
    const auto = ["true", "1", "yes", "on"].includes((c.req.query("auto") ?? "").toLowerCase());
    if (patch.lineShape !== undefined && patch.lineShape !== null && !isLineShape(patch.lineShape)) {
      throw new HttpError(422, `Line shape must be one of: ${LINE_SHAPES.join(", ")}.`);
    }
    const tech = patch.lineTechnology;
    if (tech !== undefined && tech !== null && typeof tech !== "boolean") throw new HttpError(422, "lineTechnology must be true, false or null.");
    // As for the positions of a diagram (routes/model.ts): what the layout placed without the hidden boxes is not stored.
    if (auto && ctx.sel().sight) {
      delete patch.positions;
      if (!Object.keys(patch).length) return ok(c);
    }
    edit((ws, sc) => {
      if (!diagrams.keyIsValid(ws, buildIndex(ws), key)) throw new HttpError(404, `No diagram ${key}`);
      const lay = (sc.layouts[key] ??= emptyLayout());
      if (tech === false) lay.lineTechnology = false;
      else if (tech === true || tech === null) delete lay.lineTechnology;
      if (patch.lineShape === null) delete lay.lineShape;
      else if (isLineShape(patch.lineShape)) lay.lineShape = patch.lineShape;
      if (isObj(patch.sizes)) setSizes(lay, patch.sizes);
      for (const [id, v] of Object.entries(isObj(patch.edges) ? patch.edges : {})) {
        if (v === null) delete lay.edges[id];
        else lay.edges[id] = edgeLayout(v);
      }
      for (const [id, v] of Object.entries(isObj(patch.positions) ? patch.positions : {})) {
        if (v === null) delete lay.positions[id];
        else lay.positions[id] = point(v, "position");
      }
    }, !auto);
    return ok(c);
  });

  /**
   * Pin a diagram or a flow for everybody, or take the pin out (HUB-03): `{pinned: true}` or `{pinned: false}`. A diagram that the person does
   * not see is answered as one that is not there. A pin that is so already is no change and no undo step.
   */
  app.put("/api/diagrams/:key/pin", async (c) => {
    const key = c.req.param("key");
    const { pinned } = await objBody(c);
    if (typeof pinned !== "boolean") throw new HttpError(422, "pinned must be true or false.");
    /** Whether this version has it so already. */
    const isSo = (ws: Workspace, sc: Sidecar): boolean => {
      if (!diagramNamed(ws, buildIndex(ws), key)) throw new HttpError(404, `No diagram ${key}`);
      return readPins(sc).keys.includes(key) === pinned;
    };
    ctx.writable();
    const { src } = ctx.sel();
    if (isSo(src.workspace, src.sidecar)) return ok(c);
    edit((ws, sc) => {
      if (!isSo(ws, sc)) ops.setPinned(sc, key, pinned);
    });
    return ok(c);
  });

  /** Change the style of several objects as one edit (one undo step): each patch sets a key, removes it (null) or leaves it, and a null patch clears the style. Any bad target or value refuses the whole request. */
  app.post("/api/styles", async (c) => {
    const b = await objBody(c);
    const updates = updateList(b, { idKey: "target", idWhat: "an ID", patchWhat: "a style object or null", nullPatch: true, listedTwice: (id) => `"${id}" is listed twice.` }).map((u) => ({
      target: u.id,
      patch: u.patch,
    }));
    edit((ws, sc) => ops.setStyles(ws, sc, updates));
    return c.json({ ok: true, updated: updates.map((u) => u.target) });
  });

  app.put("/api/styles/:target{.+}", async (c) => {
    const target = c.req.param("target");
    const b = await body(c);
    if (b !== null && !isObj(b)) throw new HttpError(422, "A style must be an object or null.");
    edit((ws, sc) => ops.setStyle(ws, sc, target, b as Obj | null));
    return ok(c);
  });
}
