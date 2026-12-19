/** Read routes: health, state, diagrams and changes, plus undo / redo and backtracking. */

import type { Hono } from "hono";
import { backtrack } from "../../core/backtrack.js";
import { compareDiagram, diagramOf, diffModels } from "../../core/diff.js";
import { parseKey, relLabel, titleOf, validRef } from "../../core/diagrams.js";
import { buildIndex, NOTES_KEY } from "../../core/modelEdits.js";
import { version } from "../../core/project.js";
import { readStickies } from "../../core/stickyData.js";
import { VIEW_LISTS } from "../../core/workspace.js";
import type { ChangeSet, NoteObject, NoteSticky, NotesResponse } from "../../shared/types.js";
import { codePair, HttpError, state, type Ctx } from "../routeContext.js";

export function registerRead(app: Hono, ctx: Ctx): void {
  const { project, drafts, gitModels, readOnly, sel } = ctx;

  /** For process monitors: the server is up and the model files load. */
  app.get("/api/health", (c) => c.json({ ok: true, version: version(), loadErrors: project.loadErrors.length }));

  app.get("/api/state", (c) => c.json(state(project, readOnly, sel(), drafts, gitModels, ctx.access(c))));

  /** The changes between the shown model and the one it is compared with. */
  const changes = (): ChangeSet => {
    const { src: s, cmp, cmpRef } = sel();
    if (!cmp || !cmpRef) throw new HttpError(422, "Nothing to compare with: send the X-DP-Compare header.");
    return diffModels(cmp, s, cmpRef, codePair(sel()));
  };

  app.get("/api/diagrams/:key", (c) => {
    const key = c.req.param("key");
    const { src: s, cmp, code, cmpCode } = sel();
    const d = cmp ? compareDiagram(s, cmp, key, changes(), code, cmpCode ?? code) : diagramOf(s, key, code);
    if (!d) throw new HttpError(404, `No diagram ${key}`);
    return c.json(d);
  });

  app.get("/api/changes", (c) => c.json(changes()));

  /** Every object note (dp.notes) and every sticky note of the version shown, in model order. */
  app.get("/api/notes", (c) => {
    const ws = sel().src.workspace;
    const idx = buildIndex(ws);
    const out: NotesResponse = { objects: [], stickies: [] };
    for (const [id, el] of idx.elements) {
      const text = el.properties?.[NOTES_KEY];
      if (!text) continue;
      const kind = idx.kind.get(id)!;
      const parent = idx.parent.get(id);
      const o: NoteObject = { id, name: el.name, kind, level: kind === "person" || kind === "softwareSystem" ? "landscape" : kind, text };
      if (parent) o.parent = parent;
      out.objects.push(o);
    }
    for (const [id, rel] of idx.relationships) {
      const text = rel.properties?.[NOTES_KEY];
      if (!text) continue;
      out.objects.push({ id, name: relLabel(idx, id), kind: "relationship", level: "relationship", parent: rel.sourceId, text });
    }
    const nameOf = (id: string) => idx.elements.get(id)?.name ?? (idx.relationships.has(id) ? relLabel(idx, id) : undefined);
    for (const list of VIEW_LISTS) {
      for (const v of ws.views[list]) {
        const found = readStickies(v);
        if (!found.length) continue;
        let title: string;
        let level: NoteSticky["level"];
        if (list === "dynamicViews") {
          title = v.title || v.description || v.key;
          level = "flow";
        } else {
          const r = parseKey(v.key);
          if (!r || r.level === "connector" || r.level === "code" || !validRef(idx, r)) continue;
          title = titleOf(idx, r);
          level = r.level;
        }
        for (const s of found) {
          const sticky: NoteSticky["sticky"] = { id: s.id, text: s.text, x: s.x, y: s.y };
          if (s.on) sticky.on = s.on;
          const n: NoteSticky = { diagram: v.key, title, level, sticky };
          const onName = s.on ? nameOf(s.on) : undefined;
          if (onName) n.onName = onName;
          out.stickies.push(n);
        }
      }
    }
    return c.json(out);
  });
}

/** Undo and redo of the selected (editable) model. */
export function registerHistory(app: Hono, ctx: Ctx): void {
  const { writable } = ctx;

  app.post("/api/undo", (c) => c.json({ ok: writable().undo() }));
  app.post("/api/redo", (c) => c.json({ ok: writable().redo() }));
}

/** Backtracking route: from a pipeline stage or flow step back to where its data came from, with code and history. */
export function registerBacktrack(app: Hono, ctx: Ctx): void {
  const { sel, project, gitModels } = ctx;

  app.get("/api/backtrack", (c) => {
    const q = c.req.query();
    const num = (k: string): number | undefined => {
      if (q[k] === undefined || q[k] === "") return undefined;
      const n = Number(q[k]);
      if (!Number.isInteger(n)) throw new HttpError(422, `"${k}" must be a whole number.`);
      return n;
    };
    // "days" goes to the core as typed: backtrack() holds the 1 to 365 rule and its message.
    const s = sel();
    return c.json(
      backtrack(
        s.src.workspace,
        s.code,
        { codeDir: project.codeRoot, modelDir: project.dir, modelAt: gitModels.get() ? (sha) => gitModels.at(sha).workspace : null },
        { connector: q.connector || undefined, stage: num("stage"), flow: q.flow || undefined, step: num("step"), days: q.days === undefined || q.days === "" ? undefined : Number(q.days) },
      ),
    );
  });
}
