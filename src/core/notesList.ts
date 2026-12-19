/** Every object note (`dp.notes`) and every sticky note of a model version, in model order (`GET /api/notes` and the BMO commands `find` and `notes`). Pure. */

import { parseKey, relLabel, titleOf, validRef } from "./diagrams.js";
import { buildIndex, NOTES_KEY } from "./modelEdits.js";
import { readStickies } from "./stickyData.js";
import { VIEW_LISTS, type Workspace } from "./workspace.js";
import type { NoteObject, NoteSticky, NotesResponse } from "../shared/types.js";

export function notesOf(ws: Workspace): NotesResponse {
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
  return out;
}
