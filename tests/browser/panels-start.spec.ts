/** How a diagram opens for a person who was never here (CAN-05): the details panel and the Add list are folded, what a person chooses with their buttons is remembered, and what is only in the panel opens it for now. */

import type { Page } from "@playwright/test";
import { agent, newDraft, showDraft, WORK } from "./agentChangesHelpers.js";
import { api, expect, node, openDiagram, sizeTo, test } from "./fixtures.js";
import { openSite, test as siteTest } from "./exportSite.js";

const KEY = "containers-internet-banking-system";
const BOX = "payments-service";
const LINE = "edge-web-application--single-page-application";
const NEW_PERSON = { newPerson: true, viewport: { width: 1440, height: 900 } };

test.use(NEW_PERSON);

const id = (page: Page, testId: string) => page.getByTestId(testId);
const stored = (page: Page, key: string) => page.evaluate((k) => window.localStorage.getItem(k), key);
const addList = (page: Page) => id(page, "palette-toggle");
/** The rail with its button, and no panel. */
async function expectFolded(page: Page, what = "") {
  await expect(id(page, "panel-rail"), what).toBeVisible();
  await expect(id(page, "panel"), what).toBeHidden();
}
async function expectOpen(page: Page, what = "") {
  await expect(id(page, "panel"), what).toBeVisible();
  await expect(id(page, "panel-rail"), what).toHaveCount(0);
}
/** The panel is open and nothing was stored: after a reload it is folded again. */
async function expectOpenForNow(page: Page, what: string) {
  await expectOpen(page, what);
  expect(await stored(page, "dp.rightOpen"), what).toBeNull();
  await page.reload();
  await expectFolded(page, what);
}

test("a diagram opens with the details panel and the Add list folded, whatever the window's size, and is drawn larger than with both open", async ({ page }) => {
  for (const [w, h] of [
    [1024, 640],
    [1920, 1080],
    [1440, 900],
  ] as const) {
    await sizeTo(page, w, h);
    await page.reload();
    await openDiagram(page, KEY);
    await expectFolded(page, `${w} px`);
    await expect(addList(page), `${w} px`).toHaveAttribute("aria-expanded", "false");
    await expect(id(page, "add-container"), `${w} px`).toHaveCount(0);
  }
  // To start folded is no choice of the person: nothing is stored.
  expect([await stored(page, "dp.rightOpen"), await stored(page, "dp.paletteOpen")]).toEqual([null, null]);
  const width = async () => (await node(page, BOX).boundingBox())!.width;
  const before = await width();
  await addList(page).click();
  await id(page, "panel-open").click();
  await page.reload();
  await openDiagram(page, KEY);
  await expectOpen(page);
  await expect(id(page, "add-container")).toBeVisible();
  expect(before).toBeGreaterThan((await width()) * 1.1);
});

test("the Add button opens the list, and a reload keeps it as it was left", async ({ page }) => {
  await openDiagram(page, KEY);
  await addList(page).click();
  await expect(id(page, "add-container")).toBeVisible();
  await page.reload();
  await expect(addList(page)).toHaveAttribute("aria-expanded", "true");
  await expect(id(page, "add-container")).toBeVisible();
  await addList(page).click();
  await page.reload();
  await expect(addList(page)).toHaveAttribute("aria-expanded", "false");
  await expect(id(page, "add-container")).toHaveCount(0);
});

test("a click on a box marks the rail and does not open the panel; the button opens it, and a reload keeps it as it was left", async ({ page }) => {
  await openDiagram(page, KEY);
  const rail = id(page, "panel-open");
  await expect(rail).toHaveAccessibleName("Show the details panel");
  await node(page, BOX).click();
  await expect(id(page, "panel-selected")).toBeVisible();
  await expect(rail).toHaveAccessibleDescription("Something is selected: open the details panel to see it");
  await expectFolded(page);
  // The rail says what it opens, and its word is a part of the button.
  const word = id(page, "panel-rail").getByText("Details", { exact: true });
  await expect(word).toBeVisible();
  await word.click();
  await expectOpen(page);
  await expect(id(page, "object-panel")).toBeVisible();
  await expect(id(page, "field-name")).toHaveValue("Payments Service");
  await page.reload();
  await expectOpen(page);
  await id(page, "panel-close").click();
  await expectFolded(page);
  await page.reload();
  await expectFolded(page);
});

test("a screen reader hears what was selected while the panel is folded, and nothing of it when the panel shows it", async ({ page }) => {
  await openDiagram(page, KEY);
  const said = id(page, "selection-said");
  await expect(said).toHaveRole("status");
  await expect(said).toHaveText("");
  await page.locator(".react-flow__node", { has: node(page, BOX) }).focus();
  await page.keyboard.press("Enter");
  await expect(said).toHaveText("Payments Service is selected. The details panel is folded.");
  await id(page, LINE).click({ force: true });
  await expect(said).toHaveText(/^Web Application → Single-Page Application: .+ is selected\. The details panel is folded\.$/);
  await id(page, "panel-open").click();
  await expect(said).toHaveText("");
  await id(page, "panel-close").click();
  // A line that sums up lines of the parts inside is only on the diagram: it is named by its two ends.
  await openDiagram(page, "landscape");
  await page.locator('[data-testid^="edge-derived:"]').first().click({ force: true });
  await expect(said).toHaveText(/^.+ → .+ is selected\. The details panel is folded\.$/);
});

test("the keyboard: Tab reaches the button on the rail, Enter opens the panel and folds it, and the focus goes on at the other button", async ({ page }) => {
  await openDiagram(page, "landscape");
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? "");
  for (let i = 0; i < 200 && (await focused()) !== "panel-open"; i++) await page.keyboard.press("Tab");
  await expect(id(page, "panel-open")).toBeFocused();
  await page.keyboard.press("Enter");
  await expectOpen(page);
  await expect(id(page, "panel-close")).toBeFocused();
  await page.keyboard.press("Enter");
  await expectFolded(page);
  await expect(id(page, "panel-open")).toBeFocused();
});

test.describe("what is only in the panel opens it for now", () => {
  test.use({ sampleNotes: true });

  test("the name of a line (F2), which has the keyboard at once", async ({ page }) => {
    await openDiagram(page, KEY);
    await id(page, LINE).click({ force: true });
    await expect(id(page, "panel-selected")).toBeVisible();
    await expectFolded(page);
    await page.keyboard.press("F2");
    await expect(id(page, "field-rel-description")).toBeFocused();
    // Folded with its button and asked for again.
    await id(page, "panel-close").click();
    await expectFolded(page);
    await page.keyboard.press("F2");
    await expect(id(page, "field-rel-description")).toBeFocused();
    await expectOpen(page);
    expect(await stored(page, "dp.rightOpen")).toBe("0");
    await page.reload();
    await expectFolded(page);
  });

  test("a line just drawn: its name can be typed", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await node(page, "statement-job").hover();
    await node(page, "statement-job").locator(".connect-handle.h-r").dragTo(node(page, "web-application"), { force: true });
    await expect(id(page, "field-rel-description")).toBeFocused();
    await page.keyboard.type("Links to");
    await page.keyboard.press("Enter");
    await expect.poll(async () => ((await api(server, "/state")).relationships as { description: string }[]).some((r) => r.description === "Links to")).toBe(true);
    await expectOpenForNow(page, "a line just drawn");
  });

  test("a comment, a note on the diagram, the details in the menu and a part named on a page", async ({ page }) => {
    const ways: [string, () => Promise<unknown>][] = [
      [
        "Comment… in the menu",
        () =>
          node(page, BOX)
            .click({ button: "right" })
            .then(() => id(page, "ctx-comment").click()),
      ],
      [
        "Edit details… in the menu",
        () =>
          node(page, BOX)
            .click({ button: "right" })
            .then(() => id(page, "ctx-details").click()),
      ],
      ["the Comments button", () => id(page, "comments-open").click()],
      ["a note on the diagram", () => page.locator("[data-testid^=note-c-]").first().click()],
      [
        "a part on the Metrics page",
        async () => {
          await page.evaluate((k) => (window.location.hash = `#/d/${k}?p=metrics`), KEY);
          await page.locator("[data-testid^=metrics-open-]").first().click();
        },
      ],
      [
        "a part on the Characteristics page",
        async () => {
          await page.evaluate((k) => (window.location.hash = `#/d/${k}?p=characteristics`), KEY);
          await id(page, "characteristics-page").getByTitle("Show on the diagram").first().click();
        },
      ],
      [
        "a note on the Notes page",
        async () => {
          await page.evaluate((k) => (window.location.hash = `#/d/${k}?p=notes`), KEY);
          await id(page, "notes-page").locator('[data-testid^="notes-group-"]:not([data-testid="notes-group-stickies"]) .notes-show').first().click();
        },
      ],
      [
        "a line on the Data access page",
        async () => {
          await page.evaluate((k) => (window.location.hash = `#/d/${k}?p=access`), KEY);
          await id(page, "access-cell-personal-banking-customer-users-database").click();
          await id(page, "access-detail").locator('[data-testid^="access-show-"]').first().click();
        },
      ],
    ];
    for (const [what, go] of ways) {
      await openDiagram(page, KEY);
      await expectFolded(page, what);
      await go();
      await expectOpenForNow(page, what);
    }
  });

  test("the comment box has the keyboard at once", async ({ page }) => {
    await openDiagram(page, KEY);
    await node(page, BOX).click({ button: "right" });
    await id(page, "ctx-comment").click();
    await expect(id(page, "new-comment").locator("textarea")).toBeFocused();
  });

  test("what an agent changed in a draft", async ({ page, server }) => {
    const draft = await newDraft(server);
    agent(server, draft, WORK);
    await showDraft(page, draft);
    await expectFolded(page);
    await id(page, "strip-agent-open").click();
    await expect(id(page, "agent-title")).toBeFocused();
    await expectOpenForNow(page, "what the agent changed");
  });

  test("a trace that is picked in System Testing", async ({ page }) => {
    await openDiagram(page, "components-payments-service");
    await id(page, "testing-toggle").click();
    await expectFolded(page, "testing itself opens nothing");
    const pick = id(page, "testing-trace");
    await expect.poll(() => pick.locator("option").count()).toBeGreaterThan(1);
    // The panel shows a trace only while nothing is selected.
    await node(page, "payments-controller").click();
    await expect(id(page, "panel-selected")).toBeVisible();
    await pick.selectOption({ index: 1 });
    await expect(id(page, "observed-trace")).toBeVisible();
    await expectOpen(page);
    expect(await stored(page, "dp.rightOpen")).toBeNull();
  });

  test("the list of what a draft changes does not open the panel: a dot on the rail leads to it", async ({ page, server }) => {
    const draft = await newDraft(server);
    await showDraft(page, draft);
    await expect(id(page, "panel-open")).toBeVisible();
    // Nothing is changed in it yet, so there is nothing to look at.
    await expect(id(page, "panel-selected")).toHaveCount(0);
    agent(server, draft, WORK);
    await showDraft(page, draft);
    await expectFolded(page);
    await expect(id(page, "panel-open")).toHaveAccessibleDescription("The list of changes is in the details panel: open it to see them");
    await node(page, BOX).click();
    await expect(id(page, "panel-open")).toHaveAccessibleDescription("Something is selected: open the details panel to see it");
    await page.keyboard.press("Escape");
    await expect(id(page, "panel-open")).toHaveAccessibleDescription("The list of changes is in the details panel: open it to see them");
    await id(page, "panel-open").click();
    await expect(id(page, "change-list")).toBeVisible();
  });

  test("a sidebar that gave way comes back when the panel is folded, and one that was folded by hand stays folded", async ({ page }) => {
    await sizeTo(page, 840, 800);
    await openDiagram(page, KEY);
    const sidebar = page.locator(".sidebar");
    await id(page, "comments-open").click();
    await expect(sidebar).toHaveCount(0);
    await id(page, "panel-close").click();
    await expect(sidebar).toBeVisible();
    await expectFolded(page);
    expect(await stored(page, "dp.leftOpen")).toBeNull();
    // With the button of the panel the sidebar is folded for good: folding the panel does not bring it back.
    await id(page, "panel-open").click();
    await expect(sidebar).toHaveCount(0);
    await id(page, "panel-close").click();
    await expect(sidebar).toHaveCount(0);
  });

  test("in a window with no room for both, the sidebar gives way for now and is back after a reload", async ({ page }) => {
    await sizeTo(page, 840, 800);
    await openDiagram(page, KEY);
    await expect(page.locator(".sidebar")).toBeVisible();
    await id(page, "comments-open").click();
    await expectOpen(page);
    await expect(page.locator(".sidebar")).toHaveCount(0);
    expect([await stored(page, "dp.leftOpen"), await stored(page, "dp.rightOpen")]).toEqual([null, null]);
    await page.reload();
    await expect(page.locator(".sidebar")).toBeVisible();
    await expectFolded(page);
  });
});

test.describe("where nothing can be changed", () => {
  test.use({ readOnly: true });

  test("a read-only server starts the same way, and Show details in the menu opens the panel for now", async ({ page }) => {
    await openDiagram(page, KEY);
    await expectFolded(page);
    await expect(id(page, "palette")).toHaveCount(0);
    await node(page, BOX).click({ button: "right" });
    await expect(id(page, "ctx-details")).toHaveText("Show details");
    await id(page, "ctx-details").click();
    await expect(id(page, "object-panel")).toBeVisible();
    await expectOpenForNow(page, "Show details");
  });
});

test("an empty flow says where its steps are added, and the word on the rail leads there", async ({ page, server }) => {
  const made = await fetch(`${server.url}api/flows`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Close an account" }) });
  expect(made.ok).toBe(true);
  const { key } = (await made.json()) as { key: string };
  await page.reload();
  await openDiagram(page, key);
  await expect(id(page, "empty-hint")).toHaveText("This flow has no steps yet. Open Details, at the right, to add steps.");
  await expectFolded(page);
  await id(page, "panel-rail").getByText("Details", { exact: true }).click();
  await expect(id(page, "add-step")).toBeVisible();
});

siteTest.describe("a static export opened from disk", () => {
  siteTest.use(NEW_PERSON);

  siteTest("starts folded, marks a selection, remembers the button, and opens for now what is only in the panel", async ({ page, site }) => {
    await openSite(page, site, `#/d/${KEY}`);
    await expect(node(page, BOX)).toBeVisible();
    await expectFolded(page);
    await node(page, BOX).click();
    await expect(id(page, "panel-selected")).toBeVisible();
    await expectFolded(page);
    await node(page, BOX).click({ button: "right" });
    await id(page, "ctx-details").click();
    await expect(id(page, "object-panel")).toBeVisible();
    await expectOpenForNow(page, "Show details");
    await id(page, "panel-open").click();
    await expectOpen(page);
    await page.reload();
    await expectOpen(page);
    await id(page, "panel-close").click();
    await page.reload();
    await expectFolded(page);
  });
});
