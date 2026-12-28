/** What the tests of downloaded pictures share (Wave 37): taking one, reading the SVG file as a browser opens it, decoding the PNG, and the rows of the Key on the screen. */

import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { expect, type Page, test } from "@playwright/test";

export type Format = "svg" | "png";

/** Download with `start`, and keep the file under its own name. */
export async function downloaded(page: Page, start: () => Promise<unknown>): Promise<string> {
  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), start()]);
  const to = test.info().outputPath(String(files++), file.suggestedFilename());
  await file.saveAs(to);
  return to;
}
let files = 0;

/** A picture from the Download menu of the toolbar. */
export async function take(page: Page, format: Format): Promise<string> {
  await page.getByTestId("export").click();
  return downloaded(page, () => page.getByTestId(`export-${format}`).click());
}

export const sameFile = (a: string, b: string): boolean => fs.readFileSync(a).equals(fs.readFileSync(b));

/** A rectangle in the picture, in its own units. */
export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface KeyShown {
  groups: string[];
  rows: { id: string; label: string; sample: string }[];
}
export interface SvgPicture {
  w: number;
  h: number;
  /** The name of the picture for a screen reader. */
  name: string;
  /** The title and the lines under it; null: the picture has no such part. */
  title: string | null;
  about: string[];
  titleArea: Area | null;
  key: KeyShown | null;
  keyArea: Area | null;
  /** The boxes by the ID of what they stand for, with their texts, and the lines by their ID. */
  boxes: Record<string, Area & { text: string }>;
  lines: Record<string, Area & { stroke: string; ends: string[]; tip: { x: number; y: number }; before: { x: number; y: number } }>;
  labels: string[];
  /** Every arrowhead in the file by its ID, with the colours it is drawn in. */
  heads: Record<string, string[]>;
  /** Everything of the diagram's part of the page that is in the file: the classes, and each text on its own. */
  classes: string[];
  texts: string[];
  looks: Record<string, unknown>;
}

/** How each box and each label of a line is drawn: the size of its texts, which says where they break, and the frame. The same on the screen and in a picture. */
export const looksOf = (page: Page): Promise<Record<string, unknown>> =>
  page.evaluate(() => {
    const size = (e: Element | null) => e instanceof HTMLElement && [e.offsetWidth, e.offsetHeight];
    const style = (e: Element | null, ...names: string[]) => e && names.map((n) => getComputedStyle(e).getPropertyValue(n));
    return Object.fromEntries(
      [...document.querySelectorAll(".c4-node, .edge-label")].map((e) => [
        e.getAttribute("data-testid"),
        {
          texts: [e, ...e.querySelectorAll(".c4-name, .c4-desc, .c4-type, .edge-text, .badge")].map(size),
          opacity: style(e, "opacity"),
          card: style(e.querySelector(".card-bg"), "background-color", "border-top-color", "border-top-style", "border-top-width", "border-top-left-radius"),
          name: style(e.querySelector(".c4-name, .edge-text"), "font-size", "font-weight", "color"),
        },
      ]),
    );
  });

/** The file as a browser opens it: fails when it is not whole XML. */
export async function readSvg(page: Page, file: string): Promise<SvgPicture> {
  const tab = await page.context().newPage();
  await tab.goto(pathToFileURL(file).href);
  const picture = await tab.evaluate(() => {
    const root = document.documentElement;
    const broken = root.localName === "svg" ? document.querySelector("parsererror") : root;
    if (broken) throw new Error(`Not a whole SVG: ${broken.textContent?.slice(0, 300)}`);
    const all = (selector: string, of: ParentNode = document) => [...of.querySelectorAll(selector)];
    const area = (e: Element) => {
      const r = e.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const xml = new XMLSerializer();
    const sampleOf = (svg: Element) => [...svg.children].map((c) => xml.serializeToString(c).replace(/ xmlns="[^"]*"/g, "")).join("");
    // A part with nothing in it is no part.
    const title = document.querySelector('[data-picture="title"]:not(:empty)');
    const key = document.querySelector('[data-picture="key"]');
    const diagram = document.querySelector("foreignObject")!;
    const words = document.createTreeWalker(diagram, NodeFilter.SHOW_TEXT);
    const texts: string[] = [];
    while (words.nextNode()) texts.push(words.currentNode.textContent!.trim());
    return {
      w: Number(root.getAttribute("width")),
      h: Number(root.getAttribute("height")),
      name: document.querySelector("svg > title")?.textContent ?? "",
      title: title && title.children[0]!.textContent,
      about: title ? [...title.children].slice(1).map((t) => t.textContent!) : [],
      titleArea: title && area(title),
      key: key && {
        // The first text is the word "Key".
        groups: all(":scope > text", key).map((t) => t.textContent!),
        rows: all("[data-key-row]", key).map((r) => ({ id: r.getAttribute("data-key-row")!, label: r.querySelector(":scope > text")!.textContent!, sample: sampleOf(r.querySelector("svg")!) })),
      },
      keyArea: key && area(key),
      boxes: Object.fromEntries(all('[data-testid^="node-"].c4-node').map((n) => [n.getAttribute("data-testid")!.slice("node-".length), { ...area(n), text: n.textContent! }])),
      lines: Object.fromEntries(
        (all("path.react-flow__edge-path") as SVGPathElement[]).map((p) => {
          // Where the line ends in the picture, and a point a little before that.
          const at = (length: number) => {
            const m = p.getScreenCTM()!;
            const { x, y } = new DOMPoint(p.getPointAtLength(length).x, p.getPointAtLength(length).y).matrixTransform(m);
            return { x, y };
          };
          const long = p.getTotalLength();
          const ends = [p.getAttribute("marker-start"), p.getAttribute("marker-end")].flatMap((v) => /^url\(["']?#(.+?)["']?\)$/.exec(v ?? "")?.[1] ?? []);
          return [p.id, { ...area(p), stroke: getComputedStyle(p).stroke, ends, tip: at(long), before: at(long - 8) }];
        }),
      ),
      labels: all(".edge-label").map((l) => l.getAttribute("data-testid")!.slice("edge-".length)),
      heads: Object.fromEntries(all("marker").map((m) => [m.id, [...new Set([...m.children].flatMap((c) => [getComputedStyle(c).stroke, getComputedStyle(c).fill]))].filter((c) => c !== "none")])),
      classes: [...new Set(all("*", diagram).flatMap((e) => [...e.classList]))],
      texts,
    };
  });
  const looks = await looksOf(tab);
  await tab.close();
  return { ...picture, looks };
}

/** The Key as the screen shows it, without the counts, which a picture does not have. Closed again afterwards. */
export async function keyOnScreen(page: Page): Promise<KeyShown> {
  const rows = page.getByTestId("key-rows");
  if (!(await rows.isVisible())) await page.getByTestId("key-toggle").click();
  await expect(rows).toBeVisible();
  const key = await rows.evaluate((list) => {
    const xml = new XMLSerializer();
    return {
      groups: ["Key", ...[...list.querySelectorAll("h3")].map((h) => h.textContent!)],
      rows: [...list.querySelectorAll("li")].map((li) => {
        const label = li.querySelector(":scope > span")!.cloneNode(true) as Element;
        label.querySelector(".n")?.remove();
        const sample = [...li.querySelector("svg")!.children].map((c) => xml.serializeToString(c).replace(/ xmlns="[^"]*"/g, "")).join("");
        return { id: li.dataset.testid!.slice("key-row-".length), label: label.textContent!.trim(), sample };
      }),
    };
  });
  await page.getByTestId("key-toggle").click();
  await expect(rows).toHaveCount(0);
  return key;
}

export interface PngPicture {
  w: number;
  h: number;
  /** The colours of the four corners, as #rrggbbaa. */
  corners: string[];
  /** How many colours each area asked for has. */
  colours: number[];
}

/** The PNG decoded by the page. `areas` are in the units of the SVG, and `ratio` is the pixels for each of them. */
export async function readPng(page: Page, file: string, areas: readonly Area[] = [], ratio = 2): Promise<PngPicture> {
  const bytes = fs.readFileSync(file).toString("base64");
  return page.evaluate(
    async ({ bytes, areas, ratio }) => {
      const img = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: "image/png" }));
      const canvas = new OffscreenCanvas(img.width, img.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      const at = (x: number, y: number) => `#${[...ctx.getImageData(x, y, 1, 1).data].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
      const coloursIn = (a: Area) => {
        const { data } = ctx.getImageData(Math.round(a.x * ratio), Math.round(a.y * ratio), Math.max(1, Math.round(a.w * ratio)), Math.max(1, Math.round(a.h * ratio)));
        return new Set(new Uint32Array(data.buffer)).size;
      };
      const [r, b] = [img.width - 1, img.height - 1];
      return { w: img.width, h: img.height, corners: [at(0, 0), at(r, 0), at(0, b), at(r, b)], colours: areas.map(coloursIn) };
    },
    { bytes, areas: [...areas], ratio },
  );
}
