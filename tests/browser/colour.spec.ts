/** Colours a diagram has by itself: lines coloured by connection kind (or technology), a pipeline's own hue inside it, the Key that says what is drawn (on every level), and the switch that turns the colours off, and what Escape closes while it is open. */

import { api, clickEmptyCanvas, expect, node, openDiagram, test } from "./fixtures.js";

const strokeOf = (page: import("@playwright/test").Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => getComputedStyle(el).stroke);

test("lines are coloured by kind, the Key lists them, and the switch turns the colour off", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  // The demo's web calls have the technology JSON/HTTPS and no kind: they are drawn as a synchronous API.
  const web = page.locator("path.react-flow__edge-path.c4-edge");
  await web.first().waitFor({ state: "attached" });
  const colours = await web.evaluateAll((els) => [...new Set(els.map((e) => getComputedStyle(e).stroke))]);
  expect(colours.length).toBeGreaterThan(2);

  await page.getByTestId("key-toggle").click();
  await expect(page.getByTestId("key-row-line-sync-api")).toBeVisible();
  await expect(page.getByTestId("key-row-line-pipeline")).toBeVisible();

  await page.getByTestId("colour-switch").uncheck();
  await expect(page.getByTestId("key-row-line-sync-api")).toHaveCount(0);
  const plain = await web.evaluateAll((els) => [...new Set(els.map((e) => getComputedStyle(e).stroke))]);
  expect(plain.length).toBeLessThanOrEqual(2); // grey and derived grey (and the one selected/flow colour, none here)

  // The choice is remembered by the browser.
  await page.reload();
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("key-toggle").click();
  await expect(page.getByTestId("colour-switch")).not.toBeChecked();
});

test("inside a pipeline its stages and lines share one hue", async ({ page }) => {
  await openDiagram(page, "connector-mainframe-banking-system--statement-store");
  await page.locator("path.react-flow__edge-path.c4-edge").first().waitFor({ state: "attached" });
  const line = await strokeOf(page, "path.react-flow__edge-path.c4-edge");
  expect(line).not.toBe("rgb(107, 114, 124)"); // not the plain grey
  await expect(node(page, "mainframe-banking-system")).toBeVisible();
  await page.getByTestId("key-toggle").click();
  await expect(page.getByTestId("key-row-line-pipeline")).toBeVisible();
});

test("the Key of a container diagram names its boxes, symbols, lines and marks, and follows an overlay", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const key = page.getByTestId("diagram-key");
  await expect(key.getByRole("dialog")).toHaveCount(0);
  await page.getByTestId("key-toggle").click();
  const card = key.getByRole("dialog", { name: "Key of this diagram" });
  await expect(card.getByRole("heading")).toHaveText(["Boxes", "Symbols", "Lines", "Marks"]);
  for (const id of ["kind-person", "kind-softwareSystem", "kind-container", "external", "symbol-database", "line-derived", "line-arrow", "mark-cost"])
    await expect(page.getByTestId(`key-row-${id}`)).toHaveCount(1);
  // Only what is on this diagram: it has no component.
  await expect(page.getByTestId("key-row-kind-component")).toHaveCount(0);

  // An overlay adds its values. The Key stays open beside the dock: closing would move the dock away from under the click.
  await page.getByTestId("dock-tags").click();
  await page.getByTestId("overlay-Tier").click();
  await expect(card.getByRole("heading")).toHaveText(["Boxes", "Symbols", "Colours", "Lines", "Marks"]);
  await expect(page.getByTestId("key-row-overlay-Tier 1")).toContainText("Tier: Tier 1");
  await expect(page.getByTestId("key-row-overlay-__none")).toContainText("No value");

  // A press on the diagram closes it.
  await clickEmptyCanvas(page);
  await expect(card).toHaveCount(0);
});

test("the Key opens and closes with the keyboard, and gives the focus back to its button", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const button = page.getByTestId("key-toggle");
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("colour-switch")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("focus-switch")).toBeFocused();
  await page.keyboard.press("Tab");
  const rows = page.getByTestId("key-rows");
  await expect(rows).toBeFocused();
  await page.keyboard.press("End");
  await expect.poll(() => rows.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("the number beside a row says what it counts, and the switch is large enough to press", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const frame = page.getByTestId("canvas").locator("xpath=..");
  const higher = () => frame.evaluate((el) => el.scrollHeight - el.clientHeight);
  const before = await higher();
  await page.getByTestId("dock-tags").click();
  await page.getByTestId("overlay-Tier").click();
  await page.getByTestId("key-toggle").click();
  await expect(page.getByTestId("key-row-line-sync-api")).toHaveText(/^Synchronous API \d+ lines$/);
  await expect(page.getByTestId("key-row-line-pipeline")).toHaveText(/ 1 line$/);
  await expect(page.getByTestId("key-row-overlay-Tier 1")).toHaveText(/^Tier: Tier 1 \d+ boxes$/);
  // The words are for a screen reader only, and make nothing of the page longer than it was.
  expect((await page.getByTestId("key-row-line-sync-api").locator(".visually-hidden").boundingBox())!.width).toBeLessThanOrEqual(1);
  expect(await higher()).toBe(before);
  // Safari takes a list with no bullets for no list, unless it says that it is one.
  for (const list of await page.getByTestId("key-rows").locator("ul").all()) await expect(list).toHaveAttribute("role", "list");
  for (const label of await page.getByTestId("diagram-key").locator("label").all()) expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(24);
});

test("Escape in the name of a box just added is for the name, and the Key stays open", async ({ page, server }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const names = async () => ((await api(server, "/state")).elements as { name: string }[]).map((e) => e.name).filter((n) => /foo|New container/.test(n));
  await page.getByTestId("key-toggle").click();
  await page.getByTestId("add-container").click();
  const field = page.getByTestId("inline-name");
  await expect(field).toBeFocused();
  await page.keyboard.type("foo");
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(page.getByTestId("key-rows")).toBeVisible();
  await clickEmptyCanvas(page);
  await expect(page.getByTestId("key-rows")).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await names()).toEqual(["New container"]);
});

test("Escape closes a menu or a page that is open beside the Key first, and the Key with the next one", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const button = page.getByTestId("key-toggle");
  const rows = page.getByTestId("key-rows");
  const escape = () => page.keyboard.press("Escape");
  await page.getByTestId("dock-tags").click();
  await page.getByTestId("overlay-Tier").click();
  await button.click();
  // The menu of a value: the focus is on the value, not in the menu. Whichever of the two was opened first.
  const menu = page.getByTestId("filter-focus");
  await page.getByTestId("chip-Tier 1").click();
  await expect(menu).toBeVisible();
  await escape();
  await expect(menu).toHaveCount(0);
  await expect(rows).toBeVisible();
  await escape();
  await expect(rows).toHaveCount(0);
  await page.getByTestId("chip-Tier 1").click();
  await button.press("Enter");
  await page.getByTestId("chip-Tier 1").focus();
  await escape();
  await expect(menu).toHaveCount(0);
  await expect(rows).toBeVisible();
  // A page over the diagram and the right-click menu, both opened with the keyboard.
  await page.getByTestId("open-decisions").press("Enter");
  await expect(page.locator(".page h1")).toBeFocused();
  await escape();
  await expect(page.locator(".page")).toHaveCount(0);
  await expect(rows).toBeVisible();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByTestId("context-menu")).toBeFocused();
  await escape();
  await expect(page.getByTestId("context-menu")).toHaveCount(0);
  await expect(rows).toBeVisible();
  // With the focus on nothing the key is for the Key, whose button takes the focus.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await escape();
  await expect(rows).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("one Escape closes one thing: a menu before the help, the help before a page and before the Key, a value's menu and the list of flows, each opened beside the Key with the keyboard", async ({
  page,
}) => {
  await openDiagram(page, "containers-internet-banking-system");
  const button = page.getByTestId("key-toggle");
  const rows = page.getByTestId("key-rows");
  const help = page.getByTestId("help-card");
  const escape = () => page.keyboard.press("Escape");
  await button.press("Enter");
  await page.keyboard.press("?");
  await expect(help).toBeVisible();
  // The help lies over a page, which covers the Key. A menu was opened after the help.
  await page.getByTestId("open-decisions").press("Enter");
  await expect(page.locator(".page h1")).toBeFocused();
  await escape();
  await expect(help).toHaveCount(0);
  await expect(page.locator(".page h1")).toBeVisible();
  await escape();
  await expect(page.locator(".page")).toHaveCount(0);
  await expect(rows).toBeVisible();
  await page.keyboard.press("?");
  await expect(help).toBeVisible();
  await page.getByTestId("export").press("Enter");
  await expect(page.getByTestId("export-svg")).toBeVisible();
  await escape();
  await expect(page.getByTestId("export-svg")).toHaveCount(0);
  await expect(help).toBeVisible();
  // With the focus in the Key, and on nothing.
  await button.focus();
  await escape();
  await expect(help).toHaveCount(0);
  await expect(rows).toBeVisible();
  await page.keyboard.press("?");
  await expect(help).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await escape();
  await expect(help).toHaveCount(0);
  await expect(rows).toBeVisible();
  await escape();
  await expect(rows).toHaveCount(0);

  // From the menu of a value on to the Key, with the menu still open.
  await page.getByTestId("dock-tags").click();
  await page.getByTestId("overlay-Tier").click();
  await page.getByTestId("chip-Tier 1").press("Enter");
  await expect(page.getByTestId("filter-focus")).toBeVisible();
  await button.press("Enter");
  await expect(rows).toBeVisible();
  await escape();
  expect((await page.getByTestId("filter-focus").count()) + (await rows.count())).toBe(1);
  await escape();
  await expect(page.getByTestId("filter-focus")).toHaveCount(0);
  await expect(rows).toHaveCount(0);

  await button.press("Enter");
  const flows = page.getByTestId("flows-menu");
  await flows.press("Enter");
  await expect(page.getByTestId("flow-list")).toBeVisible();
  await expect(rows).toBeVisible();
  await escape();
  await expect(page.getByTestId("flow-list")).toHaveCount(0);
  await expect(flows).toBeFocused();
  await expect(rows).toBeVisible();
});

for (const palette of ["closed", "open"])
  test(`in a low window with the palette ${palette} a row of the Key is left to scroll, and nothing covers the values of the dock or leaves the window`, async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 400 }); // a window of 1280 x 800 with the browser at 200%
    await openDiagram(page, "containers-internet-banking-system");
    if (palette === "closed") await page.getByTestId("palette-toggle").click();
    await expect(page.locator(".palette.closed")).toHaveCount(palette === "closed" ? 1 : 0);
    await page.getByTestId("dock-cost").click();
    await page.getByTestId("key-toggle").click();
    expect((await page.getByTestId("key-rows").boundingBox())!.height).toBeGreaterThanOrEqual(24);
    await expect(page.locator(".dock-panel")).toBeInViewport({ ratio: 1 });
    const [above, card] = [await page.locator(".dock-panel").boundingBox(), await page.locator(".diagram-key-card").boundingBox()];
    expect(above!.height).toBeGreaterThanOrEqual(32);
    expect(above!.y + above!.height).toBeLessThanOrEqual(card!.y);
    for (const height of [400, 340, 300]) {
      await page.setViewportSize({ width: 640, height });
      await expect(page.getByTestId("key-toggle")).toBeInViewport({ ratio: 1 });
    }
  });

test("where the system sets the colours the dots of the Key and of the dock keep theirs", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("dock-tags").click();
  await page.getByTestId("overlay-Tier").click();
  const painted = (within: string) =>
    page
      .getByTestId(within)
      .locator(".dot:not(.none)")
      .evaluateAll((all) => new Set(all.map((d) => getComputedStyle(d).backgroundColor)).size);
  expect(await painted("key-toggle")).toBe(4);
  expect(await painted("dock")).toBe(3);
});

test("the Key of a flow says which step is shown and what is faded, only while a step is played", async ({ page }) => {
  await openDiagram(page, "flow-sign-in");
  await page.getByTestId("key-toggle").click();
  await expect(page.getByTestId("key-row-kind-component")).toBeVisible();
  await expect(page.locator("[data-testid^='key-row-flow-']")).toHaveCount(0);
  await page.getByTestId("step-next").click();
  await page.getByTestId("step-next").click();
  if (!(await page.getByTestId("key-rows").isVisible())) await page.getByTestId("key-toggle").click();
  for (const id of ["flow-current", "flow-past", "flow-faded"]) await expect(page.getByTestId(`key-row-${id}`)).toHaveCount(1);
});

test("the Key of a code diagram says what a guessed, an unclear and an import line are", async ({ page }) => {
  await openDiagram(page, "code-accounts-summary-controller");
  await page.getByTestId("key-toggle").click();
  for (const id of ["kind-file", "outside", "line-import", "line-guessed", "line-unknown"]) await expect(page.getByTestId(`key-row-${id}`)).toHaveCount(1);
  // The samples are drawings, so a screen reader gets the words only.
  await expect(page.getByTestId("key-row-kind-file").locator("svg").first()).toHaveAttribute("aria-hidden", "true");
});
