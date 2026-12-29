/** Comparing versions on the characteristics table, and the gap overlay (Wave 9, MOD-14, DRF-04): two drafts, the pickers, a git version, a compared draft that goes, Apply's note, and the overlay in the dock and in a lens. */

import type { Page } from "@playwright/test";
import { expect, node, openDiagram, test, waitUntil, type Server } from "./fixtures.js";
import { APP, gapLine, gate, newDraft, openTable, quiet, rate, repo, send, setStars, storedRow } from "./characteristicsHelpers.js";

const KEY = "containers-internet-banking-system";

/** Two drafts that rate the API application's Scalability (3 on main): A says 5, B says 2. */
async function options(server: Server): Promise<{ a: string; b: string }> {
  const a = await newDraft(server, "Option A");
  const b = await newDraft(server, "Option B");
  await rate(server, APP, { name: "Scalability", rating: 5 }, a);
  await rate(server, APP, { name: "Scalability", rating: 2 }, b);
  await rate(server, APP, { name: "Testability", note: "Contract tests" }, a);
  return { a, b };
}

const values = (page: Page, testId: string) =>
  page
    .getByTestId(testId)
    .locator("option")
    .evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));

async function compareInMenu(page: Page, a: string, b: string): Promise<void> {
  await page.getByTestId(`draft-menu-${a}`).click();
  await page.getByTestId("draft-compare-with").click();
  await page.getByTestId(`draft-compare-${b}`).click();
}

test("Compare with… in the drafts menu compares two drafts, with marks, what it was and a summary", async ({ page, server }) => {
  const { a, b } = await options(server);
  await page.reload();
  await openDiagram(page, "landscape");
  await compareInMenu(page, a, b);
  await expect(page.getByTestId("compare-title")).toContainText("Option B");
  await expect(page.getByTestId("strip-title")).toContainText("Option A");
  await openTable(page, APP, `m=draft:${a}&c=draft:${b}&`);
  await expect(page.getByTestId("version-showing")).toHaveValue(`draft:${a}`);
  await expect(page.getByTestId("version-compared")).toHaveValue(`draft:${b}`);
  await expect(page.getByTestId("characteristics-compared")).toContainText("Option B");
  await expect(page.getByTestId("characteristics-compared")).toContainText("Scalability ▲3");
  const row = page.getByTestId("char-row-Scalability");
  await expect(row.locator(".char-mark")).toContainText("▲3");
  await expect(row).toContainText("was 2");
  await expect(page.getByTestId("char-row-Testability").locator(".char-mark")).toContainText("●");
  await expect(page.getByTestId("char-row-Security").locator(".char-mark")).toHaveCount(0);
});

test("the pickers choose the app's own version and comparison, and never offer a version against itself", async ({ page, server }) => {
  const { a, b } = await options(server);
  await page.reload();
  await openTable(page, APP);
  await expect(page.getByTestId("version-showing")).toHaveValue("main");
  expect(await values(page, "version-compared")).not.toContain("main");
  await page.getByTestId("version-showing").selectOption(`draft:${b}`);
  await expect(page.getByTestId("rating-value-Scalability")).toHaveText("2");
  expect(await values(page, "version-compared")).not.toContain(`draft:${b}`);
  await page.getByTestId("version-compared").selectOption(`draft:${a}`);
  await expect(page.getByTestId("characteristics-compared")).toContainText("Scalability ▼3");
  await expect(page.getByTestId("char-row-Scalability")).toContainText("was 5");
  // Showing what was compared with ends the comparison.
  await page.getByTestId("version-showing").selectOption(`draft:${a}`);
  await expect(page.getByTestId("version-compared")).toHaveValue("");
  await expect(page.getByTestId("characteristics-compared")).toHaveCount(0);
  await page.getByTestId("version-compared").selectOption("main");
  await expect(page.getByTestId("characteristics-compared")).toContainText("Scalability ▲2");
  // The diagram under the page shows the same.
  await page.getByTestId("characteristics-close").click();
  await expect(page.getByTestId("strip-title")).toContainText("Option A");
  await expect(page.getByTestId("compare-toggle").getByTestId("compare-main")).toHaveAttribute("aria-pressed", "true");
});

test("another comparison keeps the table and a value that is not set yet, and a save goes to the version shown", async ({ page, server }) => {
  const { a, b } = await options(server);
  await page.reload();
  await openTable(page, APP, `m=draft:${a}&`);
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/characteristics", async (route) => {
    if (route.request().headers()["x-dp-compare"]) await held;
    await route.continue();
  });
  await page.getByTestId("version-compared").selectOption(`draft:${b}`);
  const stars = page.getByTestId("rate-Elasticity");
  await stars.focus();
  for (const key of ["Home", "PageUp", "ArrowRight", "ArrowRight"]) await page.keyboard.press(key);
  release();
  await expect(page.getByTestId("characteristics-compared")).toContainText("Option B");
  await expect(page.getByTestId("rating-value-Elasticity")).toHaveText("2.5");
  await expect(stars).toBeFocused();
  await page.keyboard.press("Enter");
  await waitUntil(async () => storedRow(server, APP, "Elasticity", a)?.rating === 2.5);
  expect(storedRow(server, APP, "Elasticity", b)).toBeUndefined();
  expect(storedRow(server, APP, "Elasticity")).toBeUndefined();
});

test("while another version is being opened there is no star to click: none goes to the version that is left", async ({ page, server }) => {
  const { a } = await options(server);
  await page.reload();
  await openTable(page, APP, `m=draft:${a}&c=main&`);
  await quiet(page);
  const state = gate();
  await page.route("**/api/state", async (route) => {
    await state.until;
    await route.continue();
  });
  const picker = page.getByTestId("version-showing");
  await picker.selectOption("main");
  await picker.focus();
  await expect(page.getByTestId("characteristics-opening")).toHaveText("Opening the other version…");
  await expect(page.getByTestId("rate-Scalability")).toHaveCount(0);
  state.open();
  await expect(page.getByTestId("rating-value-Scalability")).toHaveText("3");
  await expect(picker).toBeFocused();
  await setStars(page, "rate-Scalability", 1);
  await waitUntil(async () => storedRow(server, APP, "Scalability")?.rating === 1);
  expect(storedRow(server, APP, "Scalability", a)?.rating).toBe(5);
});

test("a version that cannot be opened: the table is back as it was, with its sort", async ({ page, server }) => {
  const { a } = await options(server);
  await page.reload();
  await openTable(page);
  await page.getByTestId("characteristics-sort-name").click();
  const first = page.locator('[data-testid^="char-row-"]').first();
  await expect(first).toContainText("Availability");
  await page.route("**/api/state", (route) => (route.request().headers()["x-dp-model"] ? route.fulfill({ status: 500, json: { detail: "Not today" } }) : route.continue()));
  await page.getByTestId("version-showing").selectOption(`draft:${a}`);
  await expect(page.getByTestId("error")).toContainText("Not today");
  await expect(page.getByTestId("version-showing")).toHaveValue("main");
  await expect(first).toContainText("Availability");
});

test("a git version can be shown read-only, compared with, and typed under Other…", async ({ page, server }) => {
  repo(server);
  await rate(server, APP, { name: "Scalability", rating: 4 });
  await page.reload();
  await openTable(page, APP);
  await page.getByTestId("version-compared").selectOption("ref:main");
  await expect(page.getByTestId("characteristics-compared")).toContainText("Scalability ▲1");
  await page.getByTestId("version-compared").selectOption("");
  await expect(page.getByTestId("characteristics-compared")).toHaveCount(0);
  await page.getByTestId("version-showing").selectOption("ref:main");
  await expect(page.getByTestId("characteristics-table")).toContainText("3");
  await expect(page.getByTestId("rate-Scalability")).toHaveCount(0);
  await page.getByTestId("version-showing").selectOption("main");
  await expect(page.getByTestId("rating-value-Scalability")).toHaveText("4");
  await page.getByTestId("version-compared").selectOption("__other");
  await page.getByTestId("dialog-input").fill("HEAD");
  await page.getByTestId("dialog-confirm").click();
  await expect(page.getByTestId("characteristics-compared")).toContainText("Scalability ▲1");
  await expect(page.getByTestId("version-compared")).toHaveValue("ref:HEAD");
});

test.describe("a compared draft that goes", () => {
  async function comparing(page: Page, server: Server): Promise<{ a: string; b: string }> {
    const ids = await options(server);
    await page.reload();
    await openDiagram(page, KEY);
    await compareInMenu(page, ids.a, ids.b);
    await expect(page.getByTestId("compare-title")).toContainText("Option B");
    await node(page, APP).click();
    await expect(page.getByTestId("object-panel")).toBeVisible();
    return ids;
  }
  async function goesOn(page: Page, server: Server, a: string): Promise<void> {
    await expect(page.getByTestId("compare-title")).toHaveCount(0);
    await expect(page.getByTestId("strip-title")).toContainText("Option A");
    await page.getByTestId("field-description").fill("Still editable");
    await page.getByTestId("field-name").click();
    await waitUntil(
      async () => (await send<{ elements: { id: string; description: string }[] }>(server, "GET", "/state", undefined, a)).elements.find((e) => e.id === APP)!.description === "Still editable",
    );
    await page.getByTestId("dock-char").click();
    await openTable(page, APP, `m=draft:${a}&`);
    await expect(page.getByTestId("rating-value-Scalability")).toHaveText("5");
  }

  test("discarded in the app: the comparison ends with a message that names it, and the selection stays", async ({ page, server }) => {
    const { a, b } = await comparing(page, server);
    await page.getByTestId(`draft-menu-${b}`).click();
    await page.getByTestId(`draft-menu-popup-${b}`).getByTestId("draft-discard").click();
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("toast-success")).toContainText("Option B");
    await expect(page.getByTestId("object-panel")).toBeVisible();
    await expect(page.getByTestId("error")).toHaveCount(0);
    await goesOn(page, server, a);
  });

  test("discarded elsewhere: the message names it, and the selection and the text being typed stay", async ({ page, server }) => {
    const { a, b } = await comparing(page, server);
    const field = page.getByTestId("field-description");
    await field.fill("Half a sentence");
    await expect(field).toBeFocused();
    await send(server, "DELETE", `/drafts/${b}`);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByTestId("error")).toContainText('The draft "Option B" is gone');
    await expect(page.getByTestId("error")).toContainText("The comparison has ended");
    await expect(field).toHaveValue("Half a sentence");
    await expect(field).toBeFocused();
    await goesOn(page, server, a);
  });

  test("discarded elsewhere: a save on its way does not take the message away", async ({ page, server }) => {
    const { a, b } = await options(server);
    await page.reload();
    await openTable(page, APP, `m=draft:${a}&c=draft:${b}&`);
    await expect(page.getByTestId("characteristics-compared")).toContainText("Option B");
    const [state, save] = [gate(), gate()];
    let asked = false;
    await page.route("**/api/state", async (route) => {
      if (!route.request().headers()["x-dp-compare"]) {
        asked = true;
        await state.until;
      }
      await route.continue();
    });
    await page.route("**/api/elements/**", async (route) => {
      await save.until;
      await route.continue();
    });
    await send(server, "DELETE", `/drafts/${b}`);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await waitUntil(async () => asked);
    await setStars(page, "rate-Elasticity", 4);
    state.open();
    await expect(page.getByTestId("error")).toContainText('The draft "Option B" is gone');
    save.open();
    await waitUntil(async () => storedRow(server, APP, "Elasticity", a)?.rating === 4);
    await expect(await gapLine(page, "Elasticity")).toHaveText("Nothing needed");
    await expect(page.getByTestId("rating-value-Elasticity")).toHaveText("4");
    await expect(page.getByTestId("error")).toContainText('The draft "Option B" is gone');
  });

  test("discarded elsewhere, and the project was left before the answer came: Home stays as it is", async ({ page, server }) => {
    const { b } = await comparing(page, server);
    await quiet(page);
    const state = gate();
    let asked = 0;
    await page.route("**/api/state", async (route) => {
      asked++;
      await state.until;
      await route.continue();
    });
    await send(server, "DELETE", `/drafts/${b}`);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await waitUntil(async () => asked === 1);
    await page.evaluate(() => (window.location.hash = "#/home"));
    await expect(page.getByTestId("home-page")).toBeVisible();
    const answered = page.waitForResponse("**/api/state");
    state.open();
    expect((await answered).status()).toBe(404);
    await quiet(page);
    expect(await page.evaluate(() => window.location.hash)).toBe("#/home");
    await expect(page.getByTestId("error")).toHaveCount(0);
  });

  test("discarded elsewhere while the table is open: the next save ends the comparison and is kept", async ({ page, server }) => {
    const { a, b } = await options(server);
    await page.reload();
    await openTable(page, APP, `m=draft:${a}&c=draft:${b}&`);
    await expect(page.getByTestId("characteristics-compared")).toContainText("Option B");
    // Else a request that is still on its way finds the draft gone first, and the save takes that older message away.
    await quiet(page);
    await send(server, "DELETE", `/drafts/${b}`);
    await setStars(page, "rate-Elasticity", 4);
    await expect(page.getByTestId("error")).toContainText('The draft "Option B" is gone');
    await expect(page.getByTestId("characteristics-compared")).toHaveCount(0);
    await expect(page.getByTestId("version-showing")).toHaveValue(`draft:${a}`);
    await expect(page.getByTestId("rating-value-Elasticity")).toHaveText("4");
    await waitUntil(async () => storedRow(server, APP, "Elasticity", a)?.rating === 4);
    await expect(await gapLine(page, "Scalability")).toHaveText("1 over");
  });
});

test("a draft compared with another says which one Apply applies", async ({ page, server }) => {
  const { a, b } = await options(server);
  await page.reload();
  await openDiagram(page, "landscape");
  await compareInMenu(page, a, b);
  const says = 'Applies "Option A" to the main model. "Option B" does not change.';
  await expect(page.getByTestId("draft-apply-which")).toHaveText(says);
  await page.getByTestId("draft-apply").click();
  await expect(page.getByTestId("apply-which")).toHaveText(says);
});

test.describe("the gap overlay", () => {
  const badge = (page: Page, id: string) => page.getByTestId(`badge-${id}`);

  test("colours boxes by band, and Focus and Hide work", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("dock-char").click();
    await page.getByTestId("dock-reading-gap").click();
    await page.getByTestId("overlay-@gap:Scalability").click();
    await expect(page.getByTestId("overlay-@gap:Scalability")).toHaveAttribute("aria-pressed", "true");
    // The system needs 4: the database has 2, the API application 3, the single-page application 5.
    await expect(badge(page, "database")).toHaveText("2 short");
    await expect(badge(page, APP)).toHaveText("1 short");
    await expect(badge(page, "single-page-application")).toHaveText("1 over");
    await expect(page.getByTestId("chip-met")).toContainText("Met or above");
    await expect(page.getByTestId("chip-short-1")).toContainText("Short by up to 1");
    await expect(page.getByTestId("chip-short-2")).toContainText("Short by up to 2");
    await expect(page.getByTestId("chip-short-more")).toContainText("Short by more");
    const colour = (key: string) =>
      page
        .getByTestId(`chip-${key}`)
        .locator(".dot")
        .evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(new Set([await colour("met"), await colour("short-1"), await colour("short-2"), await colour("short-more")]).size).toBe(4);

    await page.getByTestId("chip-short-2").click();
    await page.getByTestId("filter-focus").click();
    await expect(node(page, APP)).toHaveClass(/dimmed/);
    await expect(node(page, "database")).not.toHaveClass(/dimmed/);
    await page.getByTestId("clear-filters").click();
    await page.getByTestId("chip-short-2").click();
    await page.getByTestId("filter-hide").click();
    await expect(node(page, "database")).toBeHidden();
    await expect(node(page, APP)).toBeVisible();
  });

  test("Current stars and Gap keep the characteristic", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("dock-char").click();
    await page.getByTestId("overlay-@char:Scalability").click();
    await page.getByTestId("dock-reading-gap").click();
    await expect(page.getByTestId("overlay-@gap:Scalability")).toHaveAttribute("aria-pressed", "true");
    await expect(badge(page, "database")).toHaveText("2 short");
    await page.getByTestId("dock-reading-char").click();
    await expect(page.getByTestId("overlay-@char:Scalability")).toHaveAttribute("aria-pressed", "true");
    await expect(badge(page, "database")).toHaveAttribute("title", "Scalability: 2");
    await expect(badge(page, "database")).not.toContainText("short");
  });

  test("a lens can be saved that starts on it, and it opens on it", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("new-lens").click();
    await page.getByTestId("lens-name").fill("Shortfalls");
    await page.getByTestId("lens-overlay").selectOption("@gap:Scalability");
    await page.getByTestId("lens-save").click();
    await expect(badge(page, "database")).toHaveText("2 short");
    await page.getByTestId("lens-select").selectOption({ index: 0 });
    await expect(badge(page, "database").filter({ hasText: "2 short" })).toHaveCount(0);
    await page.getByTestId("lens-select").selectOption({ label: "Shortfalls" });
    await expect(badge(page, "database")).toHaveText("2 short");
    await page.reload();
    await openDiagram(page, KEY);
    await expect(badge(page, "database")).toHaveText("2 short");
    // The dock opens by itself on the lens's overlay, with "Gap" chosen.
    await expect(page.getByTestId("overlay-@gap:Scalability")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("dock-reading-gap")).toHaveAttribute("aria-pressed", "true");
  });
});
