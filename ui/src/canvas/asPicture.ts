import type { Edge, Node } from "@xyflow/react";
import type { Colours } from "../colours";
import type { C4EdgeData } from "./BoxesAndLines";
import { CUSTOM_HEADS, lineLook } from "./looks";
import { cleanDeep, pictureHeadId, type PictureHead } from "./picture";

// The boxes and lines of the canvas as a downloaded picture shows them. The canvas draws them like this for the moment of the capture: a line is
// copied with what is written on it, so nothing can be taken off it later. Made from what is drawn: nothing is planned again and no line moves.

/** What of the diagram's own part of the page stays out of a picture: the connect dots, the grips of a line, the layers of notes, the marks on boxes that are for working in the app, and the icons that stand for words only where the diagram is zoomed out. */
const LEFT_OUT = ["react-flow__handle", "edge-grip", "canvas-notes", "canvas-stickies", "edge-lights", "drill-mark", "comment-pin", "node-testing", "mark-icon"];
export const inPicture = (el: HTMLElement): boolean => !LEFT_OUT.some((c) => el.classList?.contains(c)); // a text has no classes

/** No box is selected or marked by the focus of a selection, and no text holds a character that a picture cannot. A box that is like this already stays the same object. */
export const pictureNodes = (nodes: readonly Node[]): Node[] =>
  nodes.map((n) => {
    const data = cleanDeep(n.data.focus ? { ...n.data, focus: null } : n.data);
    const ariaLabel = cleanDeep(n.ariaLabel);
    return data === n.data && ariaLabel === n.ariaLabel && !n.selected ? n : { ...n, data, ariaLabel, selected: false };
  });

/** The same for the lines, without the focus of a selection, the count of comments and the marks of the testing mode; and the arrowheads of dp's own that they need. */
export function pictureLines(edges: readonly Edge[], colours: Colours): { edges: Edge[]; heads: PictureHead[] } {
  const heads: PictureHead[] = [];
  const lines = edges.map((drawn): Edge => {
    const e = (drawn.data as C4EdgeData).untested ?? drawn;
    // The geometry has no texts, and every line holds all the boxes of the diagram.
    const { obstacles, route, ports, focus: _focus, ...rest } = e.data as C4EdgeData;
    const data: C4EdgeData = { ...cleanDeep(rest), obstacles, route, ports, comments: null, hasDetail: false, editable: false };
    const head = CUSTOM_HEADS.find((h) => h === data.style.arrowHead);
    const color = lineLook(data, colours).stroke;
    const marker = (m: Edge["markerEnd"]): Edge["markerEnd"] => {
      if (!m || !head) return m;
      heads.push({ head, color });
      return pictureHeadId(head, color);
    };
    return { ...e, data, selected: false, ariaLabel: undefined, markerEnd: marker(e.markerEnd), markerStart: marker(e.markerStart) };
  });
  return { edges: lines, heads };
}
