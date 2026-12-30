/**
 * The logo of a technology as one picture (MOD-23): which form of it is seen on the ground it stands on, and that form as an address that holds
 * the whole drawing (`data:`). Pure: no React and no DOM.
 *
 * An address, and not an SVG in the page: each drawing is then a document of its own. The names that its parts have for each other never meet those
 * of another logo (a gradient would go away when the box that brought it does), nothing in it can run or load anything, and the page policy of
 * the app and of an export lets such pictures through as it is.
 */
import type { LogoNeeds } from "../../../src/shared/logoTable.js";
import type { LogoDrawing } from "../../../src/shared/logos.js";
import type { Theme } from "../colours.js";

/** The tiles that stand behind a logo which cannot be seen on its ground: as dark as the darkest ground of the app is light, and the other way round. */
export const TILE: Readonly<Record<Theme, string>> = { dark: "#24282e", light: "#f3f4f6" };
/** How much of a tile the logo takes, and how round its corners are. */
const ON_TILE = 0.8;
const CORNER = 0.2;

/** How a logo is drawn: in its colours for a dark or a light ground, and on a tile of that tone or straight on what is behind it. */
export interface LogoForm {
  tone: Theme;
  tile: boolean;
}

/** `onFill`: the ground is no colour of the theme but one that a person set, or that an overlay gives. A logo stands on a tile there, because nobody can say how it looks. */
export function logoForm(needs: LogoNeeds, theme: Theme, onFill = false): LogoForm {
  if (needs[theme] === "tile") return { tone: theme === "dark" ? "light" : "dark", tile: true };
  return { tone: theme, tile: onFill };
}

/** The whole picture, square: a logo that is wide or high stands in the middle. */
export function logoSvg(drawing: LogoDrawing, { tone, tile }: LogoForm): string {
  const [x = 0, y = 0, w = 0, h = 0] = drawing.box.split(" ").map(Number);
  const side = Math.max(w, h) / (tile ? ON_TILE : 1);
  const [left, top] = [x - (side - w) / 2, y - (side - h) / 2];
  const behind = tile ? `<rect x="${left}" y="${top}" width="${side}" height="${side}" rx="${side * CORNER}" fill="${TILE[tone]}"/>` : "";
  // With a size of its own: a program that opens a downloaded picture may not take it from the box.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="${left} ${top} ${side} ${side}">${behind}${drawing[tone] ?? drawing.art}</svg>`;
}

export const logoAddress = (drawing: LogoDrawing, form: LogoForm): string => `data:image/svg+xml,${encodeURIComponent(logoSvg(drawing, form))}`;
