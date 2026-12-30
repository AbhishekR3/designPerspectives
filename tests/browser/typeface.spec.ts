/** The typeface Inter that dp ships (Wave 38c), in the browser: a page asks only for the parts its texts need, shows everything where the font cannot be read, draws both forms of an export in it with no request, and brings it into a downloaded picture. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Page } from "@playwright/test";
import { exportHtml, writeResult } from "../../src/export/exportHtml.js";
import { watch } from "./exportSite.js";
import { expect, node, openDiagram, test, waitUntil } from "./fixtures.js";
import { take } from "./pictureHelpers.js";

const KEY = "containers-internet-banking-system";
const BOX = "web-application";
const nameOf = (page: Page, id = BOX) => node(page, id).locator(".c4-name");

/** The names of the font files that the page asks for from now on, each time it does. */
function fontsAsked(page: Page): string[] {
  const asked: string[] = [];
  page.on("request", (r) => {
    const name = /\/assets\/(.+)\.woff2$/.exec(new URL(r.url()).pathname)?.[1];
    if (name) asked.push(name);
  });
  return asked;
}

/** The fonts in which the browser draws the text of an element: its own answer, not the one of the style. `own` is a font that came with the page. */
async function drawnIn(page: Page, selector: string): Promise<{ name: string; own: boolean }[]> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  await cdp.detach();
  return fonts.map((f) => ({ name: f.familyName, own: f.isCustomFont }));
}
const INTER = [{ name: "Inter", own: true }];
const boxName = `[data-testid="node-${BOX}"] .c4-name`;

const rename = (url: string, name: string, id = BOX) =>
  fetch(`${url}api/elements/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }).then((r) => expect(r.ok).toBe(true));

test("a page in English asks for the file with the Latin letters and for no other, once, on each page", async ({ page, server }) => {
  const asked = fontsAsked(page);
  await page.reload();
  await openDiagram(page, KEY);
  expect(await drawnIn(page, boxName)).toEqual(INTER);
  await node(page, BOX).click();
  await page.keyboard.press("?");
  await page.getByTestId("help-entry-keys").click();
  for (const p of ["model", "decisions/0002", "findings", "rules", "characteristics", "metrics", "access", "review", "notes", "import", "reference"]) {
    await page.goto(`${server.url}#/d/${KEY}?p=${p}`);
    await expect(page.locator(".page h2, .page h1").first(), p).toBeVisible();
    await page.waitForTimeout(150);
  }
  expect(asked).toEqual(["inter-latin"]);
});

for (const [language, name, part] of [
  ["Greek", "Τραπεζική εφαρμογή", "inter-greek"],
  ["Cyrillic", "Веб приложение", "inter-cyrillic"],
  ["Polish", "Aplikacja główna żółć", "inter-latin-ext"],
  ["Vietnamese", "Ứng dụng ngân hàng", "inter-vietnamese"],
] as const)
  test(`a name in ${language} brings the part of the font that has its letters, and is drawn in Inter`, async ({ page, server }) => {
    await rename(server.url, name);
    const asked = fontsAsked(page);
    await page.reload();
    await openDiagram(page, KEY);
    await expect(nameOf(page)).toHaveText(name);
    await waitUntil(async () => asked.includes(part));
    await page.evaluate(() => document.fonts.ready);
    expect(await drawnIn(page, boxName)).toEqual(INTER);
    expect([...asked].sort()).toEqual(["inter-latin", part].sort());
  });

test("letters that Inter does not have are drawn in a font of the computer, and ask for nothing", async ({ page, server }) => {
  await rename(server.url, "銀行→★");
  const asked = fontsAsked(page);
  await page.reload();
  await openDiagram(page, KEY);
  await expect(nameOf(page)).toHaveText("銀行→★");
  expect((await drawnIn(page, boxName)).every((f) => !f.own)).toBe(true);
  expect(asked).toEqual(["inter-latin"]);
});

test.describe("where the font cannot be read", () => {
  for (const [how, stop] of [
    ["the file is refused", (page: Page) => page.route("**/*.woff2", (r) => r.abort())],
    ["the file never comes", (page: Page) => page.route("**/*.woff2", () => undefined)],
  ] as const)
    test(`${how}: every name is there in a font of the computer, and the page works`, async ({ page }) => {
      await stop(page);
      const since = Date.now();
      await page.reload({ waitUntil: "commit" });
      await openDiagram(page, KEY);
      await expect(nameOf(page)).toBeVisible();
      expect(Date.now() - since, "the page does not wait for the font").toBeLessThan(8000);
      const fonts = await drawnIn(page, boxName);
      expect(fonts.length).toBeGreaterThan(0);
      expect(fonts.filter((f) => f.own)).toEqual([]);
      // Nothing is without its letters: each name takes room in its box.
      const widths = await page.locator(".c4-node .c4-name").evaluateAll((all) => all.map((e) => e.getBoundingClientRect().width));
      expect(widths.length).toBeGreaterThan(5);
      expect(Math.min(...widths)).toBeGreaterThan(5);
      await node(page, BOX).click();
      await expect(page.getByTestId("field-name")).toHaveValue("Web Application");
    });

  // The page came with the font; its bytes are read once more for the first picture, and by then the server is gone or does not answer.
  for (const [how, stop] of [
    ["is refused", (page: Page) => page.route("**/*.woff2", (r) => r.abort())],
    ["never comes", (page: Page) => page.route("**/*.woff2", () => undefined)],
  ] as const)
    test(`a picture is still made when the file ${how}, without the font`, async ({ page }) => {
      await openDiagram(page, KEY);
      await stop(page);
      const svg = fs.readFileSync(await take(page, "svg"), "utf-8");
      expect(svg).toContain("Web");
      expect(svg).not.toContain("@font-face");
    });
});

test("both forms of an export draw in Inter: no request, nothing stopped by the policy of the page, and a name in Greek is there in another font", async ({ browser, server }) => {
  await rename(server.url, "Τραπεζική", "mobile-app");
  await rename(server.url, "Aplikacja żółć");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-letters-"));
  const o = { root: server.root, date: "2026-12-01" };
  const forms = { "a folder": path.join(dir, "site"), "one file": path.join(dir, "snapshot.html") };
  writeResult(await exportHtml({ ...o, out: forms["a folder"] }));
  writeResult(await exportHtml({ ...o, out: forms["one file"], singleFile: true }));
  expect(fs.readdirSync(forms["a folder"], { recursive: true }).filter((f) => /woff/.test(String(f)))).toEqual([]);
  const addresses = { "a folder": path.join(forms["a folder"], "index.html"), "one file": forms["one file"] };
  for (const [form, file] of Object.entries(addresses)) {
    const page = await browser.newPage();
    await page.addInitScript(() => {
      const w = window as unknown as { stopped: string[] };
      w.stopped = [];
      document.addEventListener("securitypolicyviolation", (e) => w.stopped.push(`${e.effectiveDirective} ${e.blockedURI}`));
    });
    const seen = watch(page);
    const said: string[] = [];
    page.on("console", (m) => m.type() === "error" && said.push(m.text()));
    await page.goto(`${pathToFileURL(file).href}#/d/${KEY}`);
    await expect(nameOf(page), form).toHaveText("Aplikacja żółć");
    await page.evaluate(() => document.fonts.ready);
    expect(await drawnIn(page, boxName), form).toEqual(INTER);
    expect(await drawnIn(page, ".page h2, h1, h2"), form).toEqual(INTER);
    await expect(nameOf(page, "mobile-app")).toHaveText("Τραπεζική");
    expect((await drawnIn(page, '[data-testid="node-mobile-app"] .c4-name')).every((f) => !f.own)).toBe(true);
    // The bytes come with the script: nothing that is asked for is a font.
    expect(seen.bad, form).toEqual([]);
    expect(seen.seen.filter((r) => /woff|font/i.test(r))).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { stopped: string[] }).stopped), form).toEqual([]);
    expect([...seen.errors, ...said], form).toEqual([]);
    // A picture from an export carries the font as well.
    const svg = fs.readFileSync(await take(page, "svg"), "utf-8");
    expect(svg.match(/@font-face/g), form).toHaveLength(2);
    await page.close();
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Draws an SVG file as large as the PNG, with and without the font it holds, and counts the pixels in which each differs from the PNG. */
async function differs(page: Page, png: string, svg: string): Promise<{ asItIs: number; withoutFont: number }> {
  const text = fs.readFileSync(svg, "utf-8");
  const bare = text.replace(/<style>@font-face.*?<\/style>/s, "");
  expect(bare.length).toBeLessThan(text.length - 60_000);
  return page.evaluate(
    async ([file, ...drawings]) => {
      const pixels = async (src: string, w?: number, h?: number) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const c = document.createElement("canvas");
        [c.width, c.height] = [w ?? image.naturalWidth, h ?? image.naturalHeight];
        const x = c.getContext("2d")!;
        x.drawImage(image, 0, 0, c.width, c.height);
        return x.getImageData(0, 0, c.width, c.height);
      };
      const a = await pixels(`data:image/png;base64,${file}`);
      const counts = [];
      for (const d of drawings) {
        const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(d)}`;
        await pixels(src, a.width, a.height); // the font of an image is there from the second time on
        await new Promise((done) => setTimeout(done, 200));
        const b = await pixels(src, a.width, a.height);
        let n = 0;
        for (let i = 0; i < a.data.length; i += 4) if ([0, 1, 2].some((k) => Math.abs(a.data[i + k]! - b.data[i + k]!) > 24)) n++;
        counts.push(n);
      }
      return { asItIs: counts[0]!, withoutFont: counts[1]! };
    },
    [fs.readFileSync(png).toString("base64"), text, bare] as const,
  );
}

test("a downloaded SVG holds the parts that its texts need and no address, and opens alone in Inter", async ({ page, browser, server }) => {
  await openDiagram(page, KEY);
  const plain = fs.readFileSync(await take(page, "svg"), "utf-8");
  expect(plain.match(/@font-face\{[^}]*\}/g)).toHaveLength(1);
  // A logo is an image inside the file, and names its own parts as "%23a".
  expect([...new Set(plain.match(/url\([^)]{0,12}/g))].filter((u) => !/^url\((&quot;|["'])?(data:|#|%23)/.test(u))).toEqual([]);

  await rename(server.url, "Τραπεζική");
  await page.reload();
  await openDiagram(page, KEY);
  await expect(nameOf(page)).toHaveText("Τραπεζική");
  const file = await take(page, "svg");
  expect(fs.readFileSync(file, "utf-8").match(/@font-face/g)).toHaveLength(2);
  const alone = await browser.newPage();
  await alone.goto(pathToFileURL(file).href);
  await alone.evaluate(() => document.fonts.ready);
  const names = await alone.evaluate(() => {
    const found = [...document.querySelectorAll("*")].filter((e) => e.childElementCount === 0 && ["Τραπεζική", "Database"].includes(e.textContent!.trim()));
    found.forEach((e, i) => e.setAttribute("data-read", String(i)));
    return found.length;
  });
  expect(names).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < names; i++) expect(await drawnIn(alone, `[data-read="${i}"]`)).toEqual(INTER);
  await alone.close();
});

for (const [language, name] of [
  ["English", "Web Application"],
  ["Polish", "Aplikacja główna żółć"],
  ["Greek", "Τραπεζική"],
] as const)
  test(`the first PNG of a diagram with a name in ${language} has all its texts, in Inter`, async ({ page, browser, server }) => {
    await rename(server.url, name);
    await page.reload();
    await openDiagram(page, KEY);
    await expect(nameOf(page)).toHaveText(name);
    // The PNG first: a picture that was drawn once is drawn whole the next time.
    const png = await take(page, "png");
    const svg = await take(page, "svg");
    const other = await browser.newPage();
    const { asItIs, withoutFont } = await differs(other, png, svg);
    await other.close();
    expect(withoutFont).toBeGreaterThan(5000);
    expect(asItIs, "pixels of the PNG that are not those of the SVG").toBeLessThan(withoutFont / 20);
  });
