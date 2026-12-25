/**
 * Object notes and sticky notes as context-pack items (Wave 2b, REC-03, COD-11). BMO reads every note and sticky note in
 * the scope it is given, whatever the lens shows (★Q2.2: the lens hides notes on screen, never from BMO). Each note and
 * each sticky is one whole item: its full text with its line breaks, never cut (the pack drops a whole item under the
 * budget and names it in the manifest). The pack redacts the text and places it in a data block, never in system text.
 *
 * - A note (`dp.notes`) is cited as `note:<object ID>`; a sticky note as `sticky:<sticky ID>`.
 * - A diagram's pack holds that diagram's stickies; an object's pack holds the stickies stuck to it on any diagram.
 *
 * Pure functions of a workspace: no files, no dates, model order.
 */

import { parseKey, relLabel, titleOf, validRef } from "../core/diagrams.js";
import { buildIndex, NOTES_KEY, type Index } from "../core/modelEdits.js";
import { readStickies } from "../core/stickyData.js";
import { VIEW_LISTS, type Workspace } from "../core/workspace.js";
import type { PackItem } from "./contextPack.js";
import { oneRow } from "./modelText.js";

const KIND_WORD: Record<string, string> = { person: "person", softwareSystem: "system", container: "container", component: "component" };
const q = (s: string): string => JSON.stringify(s);

/** A person's text as placed: Windows line breaks made plain, trailing blank lines and spaces gone; nothing else changes. */
const asWritten = (s: string): string => s.replace(/\r\n?/g, "\n").trimEnd();

/** "container api \"API Application\"", "relationship r1 \"A → B: Reads\"", or the ID alone when the model does not have it. */
export function objectWords(idx: Index, id: string): string {
  const el = idx.elements.get(id);
  if (el) return `${KIND_WORD[idx.kindOf(id)] ?? "element"} ${id} ${q(el.name)}`;
  const r = idx.relationships.get(id);
  if (r && idx.elements.has(r.sourceId) && idx.elements.has(r.destinationId)) return `relationship ${id} ${q(`${relLabel(idx, id)}${r.description ? `: ${r.description}` : ""}`)}`;
  return id;
}

/** The note of each object in `ids` that has one (in the order given, each once): one item per note. */
export function noteItems(ws: Workspace, ids: readonly string[]): PackItem[] {
  const idx = buildIndex(ws);
  const out: PackItem[] = [];
  for (const id of [...new Set(ids)]) {
    const obj = idx.elements.get(id) ?? idx.relationships.get(id);
    const text = obj?.properties?.[NOTES_KEY];
    if (!text?.trim()) continue;
    out.push({ key: `note:${id}`, what: `the note of ${id}`, text: `${oneRow(`### Note on ${objectWords(idx, id)}`)}\n${asWritten(text)}\n`, kind: "note", id, ids: [id] });
  }
  return out;
}

/** One sticky note with the diagram that holds it. */
export interface PlacedSticky {
  diagram: string;
  title: string;
  id: string;
  text: string;
  on?: string;
}

/** Every sticky note of the version, view by view in model order (only views whose key names a diagram that can hold them, or a flow). */
export function allStickies(ws: Workspace): PlacedSticky[] {
  const idx = buildIndex(ws);
  const out: PlacedSticky[] = [];
  for (const list of VIEW_LISTS) {
    for (const v of ws.views[list]) {
      const found = readStickies(v);
      if (!found.length) continue;
      let title: string;
      if (list === "dynamicViews") title = v.title || v.description || v.key;
      else {
        const r = parseKey(v.key);
        if (!r || r.level === "connector" || r.level === "code" || !validRef(idx, r)) continue;
        title = titleOf(idx, r);
      }
      for (const s of found) out.push({ diagram: v.key, title, id: s.id, text: s.text, ...(s.on ? { on: s.on } : {}) });
    }
  }
  return out;
}

function stickyItem(idx: Index, s: PlacedSticky): PackItem {
  const on = s.on ? `, stuck to ${objectWords(idx, s.on)}` : ", stuck to the diagram";
  return {
    key: `sticky:${s.id}`,
    what: `the sticky note ${s.id}`,
    text: `${oneRow(`### Sticky note ${s.id} on the diagram ${q(s.title)} (key ${s.diagram})${on}`)}\n${asWritten(s.text)}\n`,
    kind: "sticky",
    id: s.id,
    diagram: s.diagram,
    ids: s.on ? [s.on] : [],
  };
}

/** The sticky notes of one diagram (by its key), in stored order. */
export function diagramStickyItems(ws: Workspace, key: string): PackItem[] {
  const idx = buildIndex(ws);
  return allStickies(ws)
    .filter((s) => s.diagram === key)
    .map((s) => stickyItem(idx, s));
}

/** The sticky notes stuck to any of `ids`, on any diagram (view order, then stored order). */
export function objectStickyItems(ws: Workspace, ids: readonly string[]): PackItem[] {
  const idx = buildIndex(ws);
  const want = new Set(ids);
  return allStickies(ws)
    .filter((s) => s.on !== undefined && want.has(s.on))
    .map((s) => stickyItem(idx, s));
}
