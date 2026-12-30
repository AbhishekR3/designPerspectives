/**
 * Writes ui/public/assets/logos.json: the drawings of the logos of technologies (MOD-23), one line for each. Run it from the top of the repository
 * after a change of the table (src/shared/logoTable.ts) or of a collection's version in package.json:  npm run make-logos
 * Then build the page, which copies the file into static/. CI fails when running this changes the file. Same input, same bytes.
 *
 * The drawings come out of three collections of logos, each a package that only this script reads:
 *   logos    @iconify-json/logos (SVG Logos, CC0 1.0): whole logos in their colours
 *   devicon  @iconify-json/devicon (Devicon, MIT): the same
 *   simple   simple-icons (Simple Icons, CC0 1.0): one shape for each, which gets the official colour that the package names beside it
 *
 * What a collection holds is data from outside. `cleanDrawing` lets only drawing elements and their attributes through, each with a value of its
 * kind: no script, no text, no address, no style, no link but to a part of the same drawing. Anything else stops the script, so that somebody
 * looks. Nothing of a shape or a colour is changed, but where the table says "white" or "black".
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LOGO_ROWS, type LogoNeed, type LogoRow } from "../src/shared/logoTable.js";
import { LOGOS_FILE, nameKey, type LogoDrawing, type LogoDrawings } from "../src/shared/logos.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** Vite copies what is in ui/public beside the page that it builds. */
export const DRAWINGS_FILE = path.join(ROOT, "ui/public", LOGOS_FILE);
/** The most that one drawing may take, in letters. The largest are one shape with much detail, of which the collections have no smaller drawing. */
const LARGEST = 12 * 1024;

// ---------------------------------------------------------------- what a drawing may hold

const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?%?$/i;
const NUMBERS = /^[-\d.,\se]*$/i;
const PATH = /^[MmZzLlHhVvCcSsQqTtAa\d\s.,eE+-]*$/;
const COLOUR = /^(?:none|currentColor|#[\da-f]{3,8}|white|black|red|url\(#[\w-]+\))$/i;
const TRANSFORM = /^(?:\s*(?:matrix|translate|scale|rotate|skewX|skewY)\([-\d.,\se]*\))+\s*$/i;
const ID = /^[\w-]+$/;
/** "none" is no rule, and browsers pass over it; one drawing has it. */
const RULE = /^(?:nonzero|evenodd|none)$/;
const UNITS = /^(?:userSpaceOnUse|objectBoundingBox)$/;

/** The elements that may stand in a drawing, and the attributes of any of them with the form of their values. */
const ELEMENTS: ReadonlySet<string> = new Set("g path rect circle ellipse polygon polyline line defs use linearGradient radialGradient stop clipPath mask".split(" "));
const ATTRIBUTES: Readonly<Record<string, RegExp>> = {
  id: ID,
  d: PATH,
  points: NUMBERS,
  fill: COLOUR,
  stroke: COLOUR,
  "stop-color": COLOUR,
  "fill-rule": RULE,
  "clip-rule": RULE,
  "stroke-linecap": /^(?:butt|round|square)$/,
  "stroke-linejoin": /^(?:miter|round|bevel)$/,
  "stroke-dasharray": NUMBERS,
  transform: TRANSFORM,
  gradientTransform: TRANSFORM,
  gradientUnits: UNITS,
  maskUnits: UNITS,
  clipPathUnits: UNITS,
  spreadMethod: /^(?:pad|reflect|repeat)$/,
  "clip-path": /^url\(#[\w-]+\)$/,
  mask: /^url\(#[\w-]+\)$/,
  // Only to a part of the same drawing.
  href: /^#[\w-]+$/,
  ...Object.fromEntries(
    "x y x1 y1 x2 y2 cx cy r rx ry fx fy width height offset opacity fill-opacity stroke-opacity stop-opacity stroke-width stroke-miterlimit stroke-dashoffset"
      .split(" ")
      .map((name) => [name, NUMBER]),
  ),
};

/** A tag with nothing around it: its name, its attributes, and whether it has no content. */
const TAG = /<(\/?)([A-Za-z]+)((?:\s+[A-Za-z][\w-]*="[^"<>&]*")*)\s*(\/?)>/y;
const ATTRIBUTE = /([A-Za-z][\w-]*)="([^"]*)"/g;

/**
 * A drawing with nothing in it but drawing elements, their attributes and values of the right form; an error for anything else. The names that
 * its parts have for each other (a gradient, a mask) become short ones: each drawing is a picture of its own on the page, so they never meet.
 */
export function cleanDrawing(body: string): string {
  const names = new Map<string, string>();
  const short = (id: string): string => {
    if (!names.has(id)) names.set(id, `p${names.size}`);
    return names.get(id)!;
  };
  const defined = new Set<string>();
  const used = new Set<string>();
  const open: string[] = [];
  let out = "";
  TAG.lastIndex = 0;
  while (TAG.lastIndex < body.length) {
    const at = TAG.lastIndex;
    const m = TAG.exec(body);
    if (!m) {
      const space = /\s+/y;
      space.lastIndex = at;
      if (!space.test(body)) throw new Error(`not a drawing at "${body.slice(at, at + 40)}"`);
      TAG.lastIndex = space.lastIndex;
      continue;
    }
    const [, close, name = "", attributes = "", empty] = m;
    if (!ELEMENTS.has(name)) throw new Error(`<${name}> may not stand in a drawing`);
    if (close) {
      if (open.pop() !== name || attributes) throw new Error(`</${name}> closes nothing`);
      out += `</${name}>`;
      continue;
    }
    if (!empty) open.push(name);
    out += `<${name}`;
    for (const [, attribute = "", value = ""] of attributes.matchAll(ATTRIBUTE)) {
      if (!Object.hasOwn(ATTRIBUTES, attribute) || !ATTRIBUTES[attribute]!.test(value)) throw new Error(`${attribute}="${value.slice(0, 40)}" may not stand in a drawing`);
      let as = value;
      if (attribute === "id") {
        defined.add(value);
        as = short(value);
      } else if (attribute === "href" || value.startsWith("url(#")) {
        const id = value.replace(/^url\(|\)$/g, "").slice(1);
        used.add(id);
        as = value.replace(id, () => short(id));
      }
      out += ` ${attribute}="${as}"`;
    }
    out += empty ? "/>" : ">";
  }
  if (open.length) throw new Error(`<${open.pop()}> is not closed`);
  for (const id of used) if (!defined.has(id)) throw new Error(`the part "${id}" is not in the drawing`);
  return out;
}

// ---------------------------------------------------------------- one colour

/** The attributes that give a colour. */
const PAINT = /\b(fill|stroke|stop-color)="([^"]+)"/g;
const rgb = (colour: string): [number, number, number] | null => {
  const named = { white: "#fff", black: "#000", currentcolor: "#000" }[colour.toLowerCase()] ?? colour;
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(named)?.[1];
  if (!hex) return null;
  const pair = (i: number) => parseInt(hex.length === 3 ? hex[i]!.repeat(2) : hex.slice(i * 2, i * 2 + 2), 16);
  return [pair(0), pair(1), pair(2)];
};
/** Black or white, or so near to it that it is meant as such. */
const isBlack = ([r, g, b]: [number, number, number]): boolean => Math.max(r, g, b) <= 0x40 && Math.max(r, g, b) - Math.min(r, g, b) <= 0x1c;
const isWhite = ([r, g, b]: [number, number, number]): boolean => Math.min(r, g, b) >= 0xf0;

/** A drawing that has no colour but black (or white) in the other one. Its owner's own colours are never replaced: an error then. */
export function inOneColour(art: string, to: "white" | "black"): string {
  const from = to === "white" ? isBlack : isWhite;
  const paint = to === "white" ? "#fff" : "#000";
  const swapped = art.replace(PAINT, (whole, attribute: string, colour: string) => {
    if (colour === "none") return whole;
    const c = rgb(colour);
    if (!c || !from(c)) throw new Error(`it has the colour ${colour}, so it cannot be drawn in ${to}`);
    return `${attribute}="${paint}"`;
  });
  // What names no colour is black.
  if (to === "white") return `<g fill="#fff">${swapped}</g>`;
  if (!/^<(?:path|g)\b[^>]*fill="#000"/.test(swapped)) throw new Error("a part of it is black already");
  return swapped;
}

// ---------------------------------------------------------------- the collections

const require = createRequire(import.meta.url);
interface IconSet {
  width?: number;
  height?: number;
  icons: Record<string, { body: string; width?: number; height?: number; left?: number; top?: number }>;
}
const sets = new Map<string, IconSet>();
function iconSet(name: "logos" | "devicon"): IconSet {
  let set = sets.get(name);
  if (!set) sets.set(name, (set = JSON.parse(fs.readFileSync(require.resolve(`@iconify-json/${name}/icons.json`), "utf8")) as IconSet));
  return set;
}

let colours: Map<string, string> | null = null;
/** The official colour of each drawing of Simple Icons, by its name there. */
async function officialColours(): Promise<Map<string, string>> {
  if (!colours) {
    const { getIconsData, getIconSlug } = await import("simple-icons/sdk");
    colours = new Map((await getIconsData()).map((icon) => [getIconSlug(icon), icon.hex.toLowerCase()]));
  }
  return colours;
}

/** The drawing that a row of the table names, as the collection holds it. */
async function drawingOf(ref: string): Promise<{ box: string; body: string }> {
  const [collection, name = ""] = ref.split(":");
  if (collection === "simple") {
    const colour = (await officialColours()).get(name);
    const svg = colour && fs.readFileSync(require.resolve(`simple-icons/icons/${name}.svg`), "utf8");
    const d = svg && / d="([^"]+)"/.exec(svg)?.[1];
    if (!d) throw new Error(`Simple Icons has no ${name}`);
    return { box: "0 0 24 24", body: `<path fill="#${colour}" d="${d}"/>` };
  }
  if (collection !== "logos" && collection !== "devicon") throw new Error(`no collection is called ${collection}`);
  const set = iconSet(collection);
  const icon = Object.hasOwn(set.icons, name) ? set.icons[name] : undefined;
  if (!icon) throw new Error(`${collection} has no ${name}`);
  return { box: [icon.left ?? 0, icon.top ?? 0, icon.width ?? set.width ?? 16, icon.height ?? set.height ?? 16].join(" "), body: icon.body };
}

async function drawn([name, ref, , needs]: LogoRow): Promise<LogoDrawing> {
  try {
    const { box, body } = await drawingOf(ref);
    const art = cleanDrawing(body);
    if (art.length > LARGEST) throw new Error(`it is too large (${art.length} letters)`);
    const other = (need: LogoNeed | undefined) => (need && need !== "tile" ? inOneColour(art, need) : undefined);
    const [dark, light] = [other(needs?.dark), other(needs?.light)];
    return { box, art, ...(dark ? { dark } : {}), ...(light ? { light } : {}) };
  } catch (e) {
    throw new Error(`The logo of ${name} (${ref}): ${(e as Error).message}`, { cause: e });
  }
}

/** The text of the file: one line for each logo, in the order of their IDs. */
export async function logosText(rows: readonly LogoRow[] = LOGO_ROWS): Promise<string> {
  const all: LogoDrawings = {};
  for (const row of rows) all[nameKey(row[0])] = await drawn(row);
  const lines = Object.keys(all)
    .sort()
    .map((id) => `${JSON.stringify(id)}:${JSON.stringify(all[id])}`);
  return `{\n${lines.join(",\n")}\n}\n`;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const text = await logosText();
  fs.mkdirSync(path.dirname(DRAWINGS_FILE), { recursive: true });
  fs.writeFileSync(DRAWINGS_FILE, text);
  console.log(`Wrote ${DRAWINGS_FILE}: ${LOGO_ROWS.length} logos, ${Math.round(Buffer.byteLength(text) / 1024)} KB`);
}
