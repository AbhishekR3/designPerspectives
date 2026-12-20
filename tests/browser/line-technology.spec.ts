/** Technology on lines (CAN-06): a per-diagram setting in the diagram panel, on by default and stored in the layout only when off; off, the labels carry no technology and are shorter; reached by keyboard; not offered read-only (the stored setting is still drawn); the exported landscape has none. */

import fs from "node:fs";
import path from "node:path";
import { api, clickEmptyCanvas, expect, openDiagram, test as serverTest, waitUntil, type Server } from "./fixtures.js";
import { openSite, test as siteTest, watch } from "./exportSite.js";

const test = serverTest;

const KEY = "containers-internet-banking-system";
/** A line of that diagram that has a technology. */
const LINE = "personal-banking-customer--web-application";

const sidecar = (server: Server) => JSON.parse(fs.readFileSync(path.join(server.root, "architecture", "designperspectives.json"), "utf-8"));
const techCount = (page: import("@playwright/test").Page) => page.locator(".edge-tech").count();
const labelHeight = async (page: import("@playwright/test").Page, id: string) => (await page.getByTestId(`edge-${id}`).boundingBox())!.height;

test("technology on lines can be turned off per diagram: labels lose it, shrink, and the layout holds the setting only while off", async ({ page, server }) => {
  await openDiagram(page, KEY);
  expect(await techCount(page)).toBeGreaterThan(3);
  const tallBefore = await labelHeight(page, LINE);
  expect(sidecar(server).layouts?.[KEY]?.lineTechnology).toBeUndefined();

  await clickEmptyCanvas(page);
  const box = page.getByTestId("diagram-line-technology");
  await expect(box).toBeChecked();
  await box.click();
  await expect(page.locator(".edge-tech")).toHaveCount(0);
  await waitUntil(async () => sidecar(server).layouts?.[KEY]?.lineTechnology === false);
  expect((await api(server, `/diagrams/${KEY}`)).lineTechnology).toBe(false);
  await expect.poll(() => labelHeight(page, LINE)).toBeLessThan(tallBefore);
  await expect(box).not.toBeChecked();

  // It is a setting of the diagram: another one keeps its technology.
  await openDiagram(page, "containers-mainframe-banking-system");
  await expect(page.getByTestId("diagram-line-technology")).toBeChecked();

  await openDiagram(page, KEY);
  await clickEmptyCanvas(page);
  await page.getByTestId("diagram-line-technology").click();
  await expect.poll(() => techCount(page)).toBeGreaterThan(3);
  await waitUntil(async () => sidecar(server).layouts?.[KEY]?.lineTechnology === undefined);
  await expect.poll(() => labelHeight(page, LINE)).toBeGreaterThan(tallBefore - 2);
});

test("the demo's landscape starts with technology off and another diagram with it on", async ({ page, server }) => {
  expect((await api(server, "/diagrams/landscape")).lineTechnology).toBe(false);
  expect(sidecar(server).layouts.landscape.lineTechnology).toBe(false);
  await openDiagram(page, "landscape");
  await expect(page.locator(".react-flow__edge").first()).toBeAttached();
  await expect(page.locator(".edge-tech")).toHaveCount(0);
  await clickEmptyCanvas(page);
  await expect(page.getByTestId("diagram-line-technology")).not.toBeChecked();

  await openDiagram(page, KEY);
  expect(await techCount(page)).toBeGreaterThan(3);
});

test("the checkbox is reached by Tab and toggled by Space", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await clickEmptyCanvas(page);
  const box = page.getByTestId("diagram-line-technology");
  await box.focus();
  await expect(box).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.locator(".edge-tech")).toHaveCount(0);
  await waitUntil(async () => sidecar(server).layouts?.[KEY]?.lineTechnology === false);
  // Tab reaches it from the control before it: Shift+Tab then Tab comes back to the box.
  await page.keyboard.press("Shift+Tab");
  await expect(box).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(box).toBeFocused();
  await page.keyboard.press("Space");
  await expect.poll(() => techCount(page)).toBeGreaterThan(3);
  await waitUntil(async () => sidecar(server).layouts?.[KEY]?.lineTechnology === undefined);
});

test.describe("read-only", () => {
  test.use({ readOnly: true });

  test("the checkbox is not offered, and a stored setting is still drawn", async ({ page }) => {
    await openDiagram(page, "landscape");
    await clickEmptyCanvas(page);
    await expect(page.getByTestId("diagram-line-technology")).toHaveCount(0);
    await expect(page.locator(".edge-tech")).toHaveCount(0); // the demo's landscape stores "off"
    await openDiagram(page, KEY);
    await clickEmptyCanvas(page);
    await expect(page.getByTestId("diagram-line-technology")).toHaveCount(0);
    expect(await techCount(page)).toBeGreaterThan(3);
  });
});

siteTest.describe("an exported page", () => {
  siteTest("the landscape draws no technology on its lines, and a diagram that stores nothing does", async ({ page, site }) => {
    const w = watch(page);
    await openSite(page, site, "#/d/landscape");
    await expect(page.locator(".react-flow__edge").first()).toBeAttached();
    await expect(page.locator(".edge-tech")).toHaveCount(0);
    await page.evaluate(() => (window.location.hash = "#/d/containers-internet-banking-system"));
    await expect.poll(() => page.locator(".edge-tech").count()).toBeGreaterThan(3);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });
});
