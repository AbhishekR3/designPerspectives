/** What the tests of downloaded pictures share (Wave 37): taking one, reading the SVG file as a browser opens it, decoding the PNG, and the rows of the Key on the screen. */

import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";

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
  /** Where each logo of a technology stands, in the boxes, on the lines and in the key. */
  logos: Area[];
  /** Every arrowhead in the file by its ID, with the colours it is drawn in. */
  heads: Record<string, string[]>;
  /** Each text of the diagram's part of the page that is in the file, on its own. */
  texts: string[];
  /** The names of the attributes on that part. */
  attributes: string[];
  looks: Looks;
}
/** How a box or a label is drawn: a row for each element in it, with its size, which says where a text breaks, its frame and its font. */
export type Looks = Record<string, string[]>;

/** What belongs to the app, by the class that draws it on the screen. */
const OF_THE_APP = [
  ".drill-mark", // the count of what is inside, and "open"
  ".comment-pin",
  ".react-flow__handle", // a connect dot
  ".react-flow__resize-control",
  ".node-testing", // the marks of the testing mode on a box
].join(", ");

/** Where everything is on the screen: a file has no IDs, so its parts are known by their place. */
const placesOf = (page: Page) =>
  page.evaluate(() => {
    const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
    // The middle: the mark of a comment makes a label wider on the screen.
    const at = (e: HTMLElement) => {
      const { e: x, f: y } = new DOMMatrix(getComputedStyle(e).transform);
      return { x: x + e.offsetWidth / 2, y: y + e.offsetHeight / 2 };
    };
    return {
      boxes: all(".react-flow__node").map((n) => ({ id: n.dataset.id!, at: at(n) })),
      lines: all("path.react-flow__edge-path").map((p) => ({ id: p.id, at: p.getAttribute("d")! })),
      labels: all(".edge-label").map((l) => ({ id: l.dataset.testid!.slice("edge-".length), at: at(l) })),
    };
  });

/** Looks at the diagram as it is drawn near, which is how a picture always shows it: on the page a diagram says less when it is zoomed out (Wave 38c). */
export async function asNear<T>(page: Page, look: () => Promise<T>): Promise<T> {
  const set = (level: string | null) =>
    page.evaluate((level) => {
      const canvas = document.querySelector<HTMLElement>(".canvas[data-detail]");
      const was = canvas?.dataset.detail ?? null;
      if (canvas && level) canvas.dataset.detail = level;
      return was;
    }, level);
  const was = await set("near");
  const seen = await look();
  await set(was);
  return seen;
}

/** How each box and each label of a line is drawn on the page near, without what belongs to the app and what has no room to be drawn. */
export const looksOf = (page: Page): Promise<Looks> => asNear(page, () => looksNow(page));
const looksNow = (page: Page): Promise<Looks> =>
  page.evaluate((app) => {
    const styles = ["opacity", "color", "font-size", "font-weight", "background-color", "border-top-color", "border-top-style", "border-top-width", "border-top-left-radius"];
    const look = (root: HTMLElement) =>
      [root, ...root.querySelectorAll("*")].flatMap((e) => {
        if (!(e instanceof HTMLElement) || e.closest(app)) return [];
        for (let up: HTMLElement | null = e; up && up !== root; up = up.parentElement) if (!up.offsetHeight) return [];
        const s = getComputedStyle(e);
        return [[e.offsetWidth, e.offsetHeight, ...styles.map((n) => s.getPropertyValue(n))].join(" ")];
      });
    const of = (selector: string, id: (e: HTMLElement) => string) => [...document.querySelectorAll<HTMLElement>(selector)].map((e) => [id(e), look(e)] as const);
    return Object.fromEntries([...of(".react-flow__node", (e) => `node-${e.dataset.id!}`), ...of(".edge-label", (e) => e.dataset.testid!)]);
  }, OF_THE_APP);

/**
 * The file as a browser opens it: fails when it is not whole XML, and when it has a box, a line or a label that is not on the screen. `page` still
 * shows what the picture was taken of.
 */
export async function readSvg(page: Page, file: string): Promise<SvgPicture> {
  const screen = await placesOf(page);
  const tab = await page.context().newPage();
  await tab.goto(pathToFileURL(file).href);
  const picture = await tab.evaluate((screen) => {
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
    const attributes = [...new Set(all("*", diagram).flatMap((e) => e.getAttributeNames()))].sort();

    /** The parts of one kind lie beside each other in the page: from the first one that is found, all of them with the IDs they have on the screen. */
    const known = <T extends Element, At>(some: Element[], onScreen: { id: string; at: At }[], is: (e: T, at: At) => boolean, siblings: (first: T) => Element[]) => {
      const first = (some as T[]).find((e) => onScreen.some((s) => is(e, s.at)));
      return ((first ? siblings(first) : []) as T[]).map((e): [string, T] => {
        const there = onScreen.find((s) => is(e, s.at));
        if (!there) throw new Error(`Not on the screen, but in the file: ${e.outerHTML.slice(0, 300)}`);
        return [there.id, e];
      });
    };
    const inPlace = (e: HTMLElement, at: { x: number; y: number }) => {
      const s = getComputedStyle(e);
      if (s.position !== "absolute" || s.transform === "none") return false;
      const { e: x, f: y } = new DOMMatrix(s.transform);
      return Math.abs(x + e.offsetWidth / 2 - at.x) < 2 && Math.abs(y + e.offsetHeight / 2 - at.y) < 2;
    };
    const beside = (e: Element) => [...e.parentElement!.children];
    const nodes = known(all("div", diagram), screen.boxes, inPlace, beside);
    const labels = known(all("div", diagram), screen.labels, inPlace, beside);
    const paths = known(
      all("path", diagram),
      screen.lines,
      (p: SVGPathElement, d) => p.getAttribute("d") === d,
      (p) => all(":scope > svg > g", p.closest("div")!).map((g) => g.querySelector("path")!),
    );
    // Named as on the screen from here on, for `looksOf`.
    for (const [id, n] of nodes) {
      n.setAttribute("class", "react-flow__node");
      n.setAttribute("data-id", id);
    }
    for (const [id, l] of labels) {
      l.setAttribute("class", "edge-label");
      l.setAttribute("data-testid", `edge-${id}`);
    }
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
      // The frame around the diagram is none of the model's boxes.
      boxes: Object.fromEntries(nodes.filter(([id]) => !id.startsWith("boundary:")).map(([id, n]) => [id, { ...area(n), text: n.textContent! }])),
      lines: Object.fromEntries(
        paths.map(([id, p]) => {
          // Where the line ends in the picture, and a point a little before that.
          const at = (length: number) => {
            const m = p.getScreenCTM()!;
            const { x, y } = new DOMPoint(p.getPointAtLength(length).x, p.getPointAtLength(length).y).matrixTransform(m);
            return { x, y };
          };
          const long = p.getTotalLength();
          const ends = [p.getAttribute("marker-start"), p.getAttribute("marker-end")].flatMap((v) => /^url\(["']?#(.+?)["']?\)$/.exec(v ?? "")?.[1] ?? []);
          return [id, { ...area(p), stroke: getComputedStyle(p).stroke, ends, tip: at(long), before: at(long - 8) }];
        }),
      ),
      labels: labels.map(([id]) => id),
      logos: all('[src^="data:image/svg+xml,"], [href^="data:image/svg+xml,"]').map(area),
      heads: Object.fromEntries(all("marker").map((m) => [m.id, [...new Set([...m.children].flatMap((c) => [getComputedStyle(c).stroke, getComputedStyle(c).fill]))].filter((c) => c !== "none")])),
      texts,
      attributes,
    };
  }, screen);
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

/** How many pixels of two PNGs differ so much that a person can see it. */
export const differentPixels = (page: Page, a: string, b: string): Promise<number> =>
  page.evaluate(
    async (files) => {
      const [x, y] = (await Promise.all(
        files.map(async (bytes) => {
          const img = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: "image/png" }));
          const ctx = new OffscreenCanvas(img.width, img.height).getContext("2d", { willReadFrequently: true })!;
          ctx.drawImage(img, 0, 0);
          return ctx.getImageData(0, 0, img.width, img.height);
        }),
      )) as [ImageData, ImageData];
      if (x.width !== y.width || x.height !== y.height) return Infinity;
      let n = 0;
      for (let i = 0; i < x.data.length; i += 4) if ([0, 1, 2].some((k) => Math.abs(x.data[i + k]! - y.data[i + k]!) > 16)) n++;
      return n;
    },
    [a, b].map((f) => fs.readFileSync(f).toString("base64")),
  );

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

/** The logos inside `of`, once they are drawn: which technology each stands before, by the word behind it, and what is wrong with it. A logo of which no part shows may be cut off with its name. */
export async function logosIn(of: Locator): Promise<string[]> {
  await expect(of.locator(".tech-logo").first()).toBeAttached();
  await expect(of.locator("span.tech-logo")).toHaveCount(0);
  return of.locator("img.tech-logo").evaluateAll(async (all) => {
    await Promise.all((all as HTMLImageElement[]).map((i) => i.decode()));
    return (all as HTMLImageElement[]).map((i) => {
      const { left, right, top, bottom, height } = i.getBoundingClientRect();
      const cut = (e: Element | null): boolean => {
        if (!e) return false;
        const r = e.getBoundingClientRect();
        // Below or beside what is seen of a list that can be scrolled: that is no cut.
        const scrolls = /auto|scroll/.test(getComputedStyle(e).overflowY);
        const part = left < r.right && right > r.left && (top < r.top - height * 0.03 || bottom > r.bottom + height * 0.03);
        return (getComputedStyle(e).overflowY !== "visible" && !scrolls && part) || cut(e.parentElement);
      };
      return `${i.parentElement!.textContent}${i.alt === "" && i.naturalWidth > 0 ? "" : " (not drawn, or named)"}${cut(i.parentElement) ? " (cut through)" : ""}`;
    });
  });
}

/** The addresses of the logos in the text of a downloaded SVG, in its order. Each is a whole drawing. */
export const logoAddressesIn = (svg: string): string[] => [...svg.matchAll(/(?:src|href)="(data:image\/svg\+xml,[^"]+)"/g)].map((m) => m[1]!);
