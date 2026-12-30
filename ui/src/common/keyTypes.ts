/**
 * The rows of a diagram's key and the heading of a downloaded picture, as data: made by diagramKey.ts from what a
 * diagram draws, shown by canvas/DiagramKey.tsx on the screen and by canvas/PictureFrame.tsx in a picture.
 */

/** The parts of a key, in the order they are shown. */
export const KEY_GROUPS = ["boxes", "symbols", "colours", "lines", "flow", "changes", "marks"] as const;
export type KeyGroup = (typeof KEY_GROUPS)[number];
export const KEY_GROUP_TITLE: Record<KeyGroup, string> = {
  boxes: "Boxes",
  symbols: "Symbols",
  colours: "Colours",
  lines: "Lines",
  flow: "Flow",
  changes: "Changes",
  marks: "Marks",
};

/** The end of a line, as `Style.arrowHead` names it. */
export type KeyHead = "filled" | "open" | "diamond" | "diamond-open" | "circle" | "bar";

/** What stands before the words of a row: a small drawing of the thing the row explains, with the colours the diagram uses. */
export type KeySampleData =
  /** A box: its card, with the icon of its kind (`icon` is the kind, as `NodeKind` names it). `outline`: the symbol whose outline it is drawn with instead of a card. */
  | { type: "box"; fill: string; stroke: string; strokeWidth: number; dash?: string; icon?: string; iconColor?: string; opacity?: number; struck?: boolean; outline?: string }
  /** A symbol: the outline or the icon that a type of box is drawn with (`DiagramNode.archType`). */
  | { type: "symbol"; archType: string }
  /** A line. More than one colour: a kind of line that is drawn in several (a colour for each pipeline). */
  | { type: "line"; colors: readonly string[]; width: number; dash?: string; head?: KeyHead; opacity?: number; backwards?: boolean }
  /** A value of an overlay. Null: the dashed ring of "no value". `logo`: the technology whose logo stands beside it. */
  | { type: "dot"; color: string | null; logo?: string }
  /** A mark on a box or a line: its frame, with an icon or a short text. */
  | { type: "mark"; icon?: string; text?: string; color: string; border: string; fill?: string; dashed?: boolean };

export interface KeyRow {
  /** Unique in a key, and the same for the same thing on every diagram: "kind-container", "line-sync-api", "overlay-<value>". */
  id: string;
  group: KeyGroup;
  /** What it means, in plain words. */
  label: string;
  sample: KeySampleData;
  /** How many boxes or lines of the diagram have it, where a count says something (shown on the screen only). */
  n?: number;
}

/** What stands above the diagram in a downloaded picture. */
export interface PictureHeading {
  /** What kind of diagram it is, and of what: "Container diagram of Internet Banking System". */
  title: string;
  /** What else a reader away from dp has to know, one sentence or list each: the level, the version, the day, what is left out. */
  lines: string[];
}
