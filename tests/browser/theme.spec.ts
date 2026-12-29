/** The dark and the light theme (MOD-14): it follows the computer, the switch at the foot of the sidebar and of the hub pages keeps a choice in this browser, boxes and pictures take the theme on screen, a colour chosen on the dark canvas shows on the light one, and nothing flashes before the app starts. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { COLOURS, contrast, shownColour } from "../../ui/src/colours.js";
import { api, expect, node, openDiagram, test } from "./fixtures.js";
import { looksOf, readSvg, take } from "./pictureHelpers.js";

const KEY = "containers-internet-banking-system";
const { dark, light } = COLOURS;

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
const ground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const cardOf = (page: Page, id: string) =>
  node(page, id)
    .locator(".card-bg")
    .evaluate((e) => ({ fill: getComputedStyle(e).backgroundColor, border: getComputedStyle(e).borderTopColor }));
const hex = (value: string) => `#${(value.match(/\d+/g) ?? []).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`; // prettier-ignore

test("the app has the theme of the computer, and changes with it while it is open", async ({ page }) => {
  await openDiagram(page, KEY);
  expect([await theme(page), await ground(page)]).toEqual(["dark", rgb(dark.ground)]);
  const before = await cardOf(page, "web-application");
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => theme(page)).toBe("light");
  expect(await ground(page)).toBe(rgb(light.ground));
  // The boxes are drawn with values, not by the stylesheet: they change too, without a reload.
  const after = await cardOf(page, "web-application");
  expect(contrast(hex(before.fill), dark.boxText)!).toBeGreaterThan(7);
  expect(contrast(hex(after.fill), light.boxText)!).toBeGreaterThan(7);
  expect(after.fill).not.toBe(before.fill);
});

test("a choice in the switch wins over the computer, is kept in this browser, and is the same on the hub pages", async ({ page }) => {
  await openDiagram(page, "landscape");
  const choose = page.getByTestId("theme-switch");
  await expect(choose).toHaveValue("system");
  await choose.selectOption({ label: "Light" });
  await expect.poll(() => theme(page)).toBe("light");
  await page.reload();
  await expect(page.getByTestId("canvas")).toBeVisible();
  expect(await theme(page)).toBe("light");
  await page.getByTestId("go-home").click();
  await expect(page.getByTestId("hub-shell")).toBeVisible();
  await expect(page.getByTestId("theme-switch")).toHaveValue("light");
  await page.getByTestId("theme-switch").selectOption({ label: "Computer" });
  await expect.poll(() => theme(page)).toBe("dark");
  expect(await page.evaluate(() => localStorage.getItem("dp.theme"))).toBeNull();
});

test.describe("light", () => {
  test.use({ colorScheme: "light" });

  test("a downloaded picture has the light colours that are on the screen", async ({ page }) => {
    await openDiagram(page, KEY);
    const file = await take(page, "svg");
    expect(fs.readFileSync(file, "utf-8")).toContain(`<rect width="100%" height="100%" fill="${light.ground}"/>`);
    expect(path.basename(file)).toBe(`${KEY}.svg`);
    expect((await readSvg(page, file)).looks).toEqual(await looksOf(page));
    // The title and the key stand on the same background.
    const text = fs.readFileSync(file, "utf-8");
    expect(text).toContain(light.muted);
    for (const other of [dark.ground, dark.boxText, dark.muted]) expect(text).not.toContain(other);
  });

  test("a border that was chosen on the dark canvas shows on the light one, and the file keeps the colour", async ({ page, server }) => {
    const pale = "#fef9c3";
    await fetch(`${server.url}api/styles/web-application`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stroke: pale }) });
    await page.reload();
    await openDiagram(page, KEY);
    expect((await cardOf(page, "web-application")).border).toBe(rgb(shownColour(pale, light)));
    expect(contrast(shownColour(pale, light), light.ground)!).toBeGreaterThanOrEqual(3);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(async () => (await cardOf(page, "web-application")).border).toBe(rgb(pale));
    const { nodes } = (await api(server, `/diagrams/${KEY}`)) as { nodes: { id: string; style: { stroke?: string } }[] };
    expect(nodes.find((n) => n.id === "web-application")!.style.stroke).toBe(pale);
  });

  test("before the app has started, the page is not dark", async ({ browser, server }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, colorScheme: "light" });
    const page = await context.newPage();
    await page.goto(server.url);
    const shown = await page.screenshot({ clip: { x: 0, y: 0, width: 4, height: 4 } });
    const probe = await (await browser.newContext()).newPage();
    const pixel = await probe.evaluate(
      async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const g = document.createElement("canvas").getContext("2d")!;
        g.drawImage(img, 0, 0);
        return [...g.getImageData(1, 1, 1, 1).data].slice(0, 3);
      },
      `data:image/png;base64,${shown.toString("base64")}`,
    );
    expect(Math.min(...pixel)).toBeGreaterThan(230);
    await probe.context().close();
    await context.close();
  });
});
