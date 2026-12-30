/** The small pin at the end of the path above the diagram (Wave 38b, HUB-03): what it says and does by pointer and by keyboard, in step with the switch in the panel, the menu, undo and the version shown; a pin that is refused; not in System Testing; and that at every width it takes no row, and room from the diagram's own name last of all. Who has no way to pin is in pinned-diagrams.spec.ts. */

import fs from "node:fs";
import path from "node:path";
import type { Page, Route } from "@playwright/test";
import { expect, openDiagram, sizeTo, test, waitUntil } from "./fixtures.js";
import { call, mark, setPins } from "./searchHelpers.js";

const KEY = "containers-internet-banking-system";
const FLOW = "flow-make-a-payment";

const pin = (page: Page) => page.getByTestId("diagram-pin");
const pinSwitch = (page: Page) => page.getByTestId("diagram-pinned");
const FINDS = "everybody finds it on the home page, and first in the search";
/** What the switch says under the pointer. */
const switchSays = (page: Page, text: string) => expect(page.locator("label", { has: pinSwitch(page) })).toHaveAttribute("title", text);
/** The pins in the file of the main model, or of a draft. */
const stored = (root: string, draft = ""): string[] =>
  JSON.parse(fs.readFileSync(path.join(root, "architecture", ...(draft ? ["drafts", draft] : []), "designperspectives.json"), "utf-8")).pinned ?? [];

/** The pin says that the diagram on screen is pinned, or that it is not: to a screen reader, in its picture and in what it says under the pointer. */
async function expectPinned(page: Page, pinned: boolean, draft = false): Promise<void> {
  await expect(pin(page)).toHaveAttribute("aria-pressed", String(pinned));
  // The name stays: "pressed" says the rest.
  await expect(pin(page)).toHaveAccessibleName("Pin this diagram");
  const finds = `${FINDS}${draft ? ", once this draft is applied" : ""}`;
  await expect(pin(page)).toHaveAttribute("title", pinned ? `Pinned: ${finds}. Click to unpin it` : `Pin this diagram: ${finds}`);
  expect(await pin(page).evaluate((b) => [...b.querySelectorAll("svg, svg *")].some((e) => getComputedStyle(e).fill !== "none"))).toBe(pinned);
}

test.beforeEach(async ({ page, server }) => {
  setPins(server.root, []);
  await page.reload();
});

test("a press pins the diagram on screen and another takes the pin out; the switch in the panel, the list and the menu say the same, and each diagram and flow has its own", async ({
  page,
  server,
}) => {
  await openDiagram(page, KEY);
  await expectPinned(page, false);
  await pin(page).click();
  await expect(mark(page, KEY)).toBeVisible();
  await expectPinned(page, true);
  await expect(pinSwitch(page)).toBeChecked();
  expect(stored(server.root)).toEqual([KEY]);
  await pinSwitch(page).click();
  await expect(mark(page, KEY)).toHaveCount(0);
  await expectPinned(page, false);
  expect(stored(server.root)).toEqual([]);
  // The menu of the empty canvas, at its right edge.
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.getByTestId("canvas").click({ button: "right", position: { x: box.width - 15, y: box.height / 2 } });
  await page.getByTestId("ctx-pin").click();
  await expect(mark(page, KEY)).toBeVisible();
  await expectPinned(page, true);

  await openDiagram(page, FLOW);
  await expectPinned(page, false);
  await pin(page).click();
  await waitUntil(async () => stored(server.root).includes(FLOW)); // a flow has no mark in the list
  await expectPinned(page, true);
  await openDiagram(page, KEY);
  await expectPinned(page, true);
  await pin(page).click();
  await expect(mark(page, KEY)).toHaveCount(0);
  await expectPinned(page, false);
  await expect(pinSwitch(page)).not.toBeChecked();
  expect(stored(server.root)).toEqual([FLOW]);
});

test("by keyboard: Tab leads from the last name of the path to it, Enter and Space press it, it keeps the focus, and undo and redo work from there", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await page.getByTestId(`crumb-${KEY}`).focus();
  await page.keyboard.press("Tab");
  await expect(pin(page)).toBeFocused();
  // The ring is there, and all of it inside the bar.
  const ring = await pin(page).evaluate((b) => {
    const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(b);
    return [outlineStyle !== "none", parseFloat(outlineWidth) >= 2, parseFloat(outlineWidth) + parseFloat(outlineOffset) <= 0];
  });
  expect(ring).toEqual([true, true, true]);
  await page.keyboard.press("Enter");
  await expect(mark(page, KEY)).toBeVisible();
  await expectPinned(page, true);
  await expect(pin(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(mark(page, KEY)).toHaveCount(0);
  await expectPinned(page, false);
  await expect(pin(page)).toBeFocused();
  expect(stored(server.root)).toEqual([]);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(mark(page, KEY)).toBeVisible();
  await expectPinned(page, true);
  await page.keyboard.press("Space");
  await expect(mark(page, KEY)).toHaveCount(0);
  await expectPinned(page, false);
  await expect(pin(page)).toBeFocused();
});

test("in a draft it pins in the draft alone, and says that everybody finds it once the draft is applied; on main it says nothing of that", async ({ page, server }) => {
  const { id } = await call(server.url, "POST", "/drafts", { title: "Plan" });
  await page.reload();
  await openDiagram(page, KEY);
  await page.getByTestId(`draft-${id}`).click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await expectPinned(page, false, true);
  await switchSays(page, `A pinned diagram: ${FINDS}, once this draft is applied`);
  await pin(page).click();
  await expect(mark(page, KEY)).toBeVisible();
  await expectPinned(page, true, true);
  expect([stored(server.root, id), stored(server.root)]).toEqual([[KEY], []]);
  await page.getByTestId("draft-main").click();
  await expect(page.getByTestId("draft-banner")).toHaveCount(0);
  await expectPinned(page, false);
  await switchSays(page, `A pinned diagram: ${FINDS}`);
  await page.getByTestId(`draft-${id}`).click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await expectPinned(page, true, true);
});

test("it is filled at once, and takes that back when the server refuses the pin; the page says why", async ({ page, server }) => {
  await openDiagram(page, KEY);
  let refuse!: () => void;
  const held = new Promise<void>((done) => (refuse = done));
  await page.route("**/api/diagrams/*/pin", async (route: Route) => {
    await held;
    await route.fulfill({ status: 500, json: { detail: "The disk is full." } });
  });
  await pin(page).click();
  await expectPinned(page, true);
  refuse();
  await expect(page.getByText("The disk is full.")).toBeVisible();
  await expectPinned(page, false);
  await expect(mark(page, KEY)).toHaveCount(0);
  expect(stored(server.root)).toEqual([]);
  await page.unroute("**/api/diagrams/*/pin");
  await pin(page).click();
  await expect(mark(page, KEY)).toBeVisible();
  await expectPinned(page, true);
});

test("it is not there in System Testing, where nothing of the model is changed, and is back after it", async ({ page }) => {
  await openDiagram(page, KEY);
  await expect(pin(page)).toBeVisible();
  await page.getByTestId("testing-toggle").click();
  await expect(page.getByTestId("testing-strip")).toBeVisible();
  await expect(page.getByTestId(`crumb-${KEY}`)).toBeVisible();
  await expect(pin(page)).toHaveCount(0);
  await page.getByTestId("testing-toggle").click();
  await expect(page.getByTestId("testing-strip")).toHaveCount(0);
  await expect(pin(page)).toBeVisible();
});

test.describe("on a first visit, with the panel folded", () => {
  test.use({ newPerson: true });

  test("it pins without the panel", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await expect(pinSwitch(page)).toBeHidden();
    await pin(page).click();
    await expect(mark(page, KEY)).toBeVisible();
    await expectPinned(page, true);
    expect(stored(server.root)).toEqual([KEY]);
  });
});

test("at every width it stands behind the last name inside the bar and can be pressed; it takes no second row, and letters of the diagram's own name only where nothing before that can give way", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const wrong: string[] = [];
  /** In how many places the path had a row of its own, and in how many it stood beside the buttons: both have to be seen. */
  const rows = { own: 0, beside: 0 };
  for (const key of ["landscape", "context-internet-banking-system", KEY, "components-api-application", FLOW]) {
    await openDiagram(page, key);
    // Between 1420 and 1500 the path of the landscape comes to stand beside the buttons: there a few pixels of the pin would keep it below them.
    const close = key === "landscape" ? [1428, 1436, 1444, 1452, 1460, 1468, 1476, 1484, 1492] : [];
    for (const width of [1024, 1060, 1100, 1140, 1180, 1240, 1300, 1360, 1420, ...close, 1500, 1600, 1720, 1920, 2200]) {
      await sizeTo(page, width, 800);
      // The page measures its canvas itself and draws the bar for that size.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const seen = await page.evaluate(() => {
        const by = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
        const [bar, button, crumbs] = [by("bar-nav"), by("diagram-pin"), by("breadcrumb")];
        const last = crumbs.querySelector<HTMLElement>(".crumb.last .crumb-label")!;
        const look = () => ({
          height: bar.getBoundingClientRect().height,
          top: crumbs.getBoundingClientRect().top,
          cut: last.scrollWidth - last.clientWidth,
          // What gives way before the last name does: the names in the middle, down to a few letters, and the picture at the start.
          spare: [...crumbs.querySelectorAll<HTMLElement>(".crumb:not(.last)"), crumbs.querySelector(".icon-svg")!]
            .map((e) => e.getBoundingClientRect().width - (parseFloat(getComputedStyle(e).minWidth) || 0))
            .filter((w) => w > 1).length,
        });
        const withPin = look();
        const [at, name, frame] = [button.getBoundingClientRect(), last.getBoundingClientRect(), bar.getBoundingClientRect()];
        const problems = [
          // In the narrowest bar there is no room for the name of a deep diagram, with the pin or without it.
          ...(name.width > 0 && at.left < name.right - 0.5 ? ["lies over the name"] : []),
          ...(at.right > frame.right + 0.5 || at.top < frame.top - 0.5 || at.bottom > frame.bottom + 0.5 ? ["sticks out of the bar"] : []),
          ...(at.width < 24 || at.height < 24 ? [`is ${at.width} x ${at.height}`] : []),
          ...(button.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)) ? [] : ["is covered"]),
          ...(Math.abs(at.top + at.height / 2 - (name.top + name.height / 2)) > 3 ? ["is not on the row of the name"] : []),
        ];
        button.style.display = "none";
        const without = look();
        button.style.display = "";
        if (withPin.height !== without.height || withPin.top !== without.top) problems.push(`takes a row: ${withPin.height} px instead of ${without.height}`);
        const taken = withPin.cut - without.cut;
        if (taken > 0 && withPin.spare > 0) problems.push(`takes ${taken} px of the name, though something before it can give way`);
        if (taken > 14) problems.push(`takes ${taken} px of the name`);
        const beside = Math.abs(crumbs.getBoundingClientRect().top - bar.querySelector(".nav-controls")!.getBoundingClientRect().top) < 4;
        return { problems, beside };
      });
      rows[seen.beside ? "beside" : "own"]++;
      wrong.push(...seen.problems.map((p) => `${key} at ${width}: ${p}`));
    }
  }
  expect(wrong).toEqual([]);
  expect([rows.own > 5, rows.beside > 0]).toEqual([true, true]);
});
