/** Browser tests of the page Model, the search and the cards of the home page by keyboard and for a screen reader (Wave 38b): what is said while a person types, where the keyboard goes on, that what it is on is in sight, and the pencil on a touch screen. */

import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import type { Locator, Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { contrast } from "../../ui/src/colours.js";
import { expect, openDiagram, sizeTo, test } from "./fixtures.js";
import { cell, DIAGRAM, edit, elementOf, openPage, pageAt } from "./tablesHelpers.js";

/** From here on, everything that a live region of the page comes to say, in its order. One that is switched off (`aria-live="off"`) says nothing. */
async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const said: string[] = [];
    (window as unknown as { said: string[] }).said = said;
    const regions = '[role="status"], [role="alert"], [aria-live]';
    const last = new Map<Element, string>();
    const look = (first: boolean) => {
      for (const e of document.querySelectorAll(regions)) {
        const text = e.textContent!.trim();
        if (e.getAttribute("aria-live") === "off" || last.get(e) === text) continue;
        last.set(e, text);
        if (text && !first) said.push(text);
      }
    };
    look(true);
    new MutationObserver(() => look(false)).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  return () => page.evaluate(() => (window as unknown as { said: string[] }).said.splice(0));
}
/** Longer than the pause after which a text is said, so that one that should not come would have come. */
const settle = (page: Page) => page.waitForTimeout(1600);

/** Press a control as the keyboard does: it has the focus, then Enter. */
async function press(what: Locator): Promise<void> {
  await what.focus();
  await what.press("Enter");
}

test.describe("what is said on the page Model", () => {
  test("the number of rows is said once the typing has stopped, not for each letter", async ({ page }) => {
    await openPage(page, "model");
    const said = await listen(page);
    await page.getByTestId("model-search").pressSequentially("bank", { delay: 250 });
    await expect(page.getByTestId("model-count")).toHaveText(/^\d+ of 56 elements$/);
    const count = await page.getByTestId("model-count").innerText();
    await settle(page);
    expect(await said()).toEqual([`${count}, not sorted`]);
    // Another text with as many rows is said too: silence would leave open whether anything happened.
    await page.getByTestId("model-search").fill("BANK");
    await settle(page);
    expect(await said()).toEqual([`${count}, not sorted`]);
  });

  test("a header that is pressed says how the table is sorted now", async ({ page }) => {
    await openPage(page, "model");
    const said = await listen(page);
    for (const words of ["sorted by Owner, A first", "sorted by Owner, Z first", "not sorted"]) {
      await press(page.getByTestId("model-sort-owner"));
      await settle(page);
      expect(await said()).toEqual([`56 elements, ${words}`]);
    }
    await press(page.getByTestId("model-sort-lines"));
    await settle(page);
    expect(await said()).toEqual(["56 elements, sorted by Lines, highest first"]);
  });
});

test.describe("a cell that is edited", () => {
  test("the field says what it is about and of which row", async ({ page }) => {
    await openPage(page, "model");
    for (const [column, name] of [
      ["name", "Name of Mobile App"],
      ["technology", "Technology of Mobile App"],
      ["owner", "Owner of Mobile App"],
      ["description", "Description of Mobile App"],
    ] as const) {
      const field = await edit(page, column, "mobile-app");
      await expect(field).toHaveAccessibleName(name);
      await field.press("Escape");
    }
    await openPage(page, "model/lines");
    const line = "security-component--database";
    await expect(await edit(page, "label", line)).toHaveAccessibleName('Label of the line "Reads from and writes to" from Security Component to Database');
  });

  test("a technology that is taken away with a key leaves the keyboard in the field, and Escape then closes the field and not the page", async ({ page, server }) => {
    await openPage(page, "model");
    const id = "single-page-application";
    const [first, ...rest] = (await elementOf(server, id)).technologies;
    const field = await edit(page, "technology", id);
    await press(page.getByRole("button", { name: `Remove ${first}`, exact: true }));
    await expect(field).toBeFocused();
    await expect.poll(async () => (await elementOf(server, id)).technologies).toEqual(rest);
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(cell(page, "technology", id)).toBeFocused();
    expect(await pageAt(page)).toBe("model");
  });

  test("the same field in the panel of an element keeps the keyboard too", async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    await page.getByTestId("node-single-page-application").click();
    const field = page.getByTestId("field-technology");
    await press(field.getByRole("button", { name: /^Remove / }).first());
    await expect(field.getByTestId("field-technology-input")).toBeFocused();
  });
});

test("what the keyboard goes to is in sight whole, also in a table that is wider than its box and with the page zoomed to 200%", async ({ page }) => {
  for (const [width, height] of [
    [1024, 700],
    [720, 450],
  ] as const) {
    await sizeTo(page, width, height);
    for (const name of ["model", "model/lines"]) {
      await openPage(page, name);
      const box = page.locator(".model-wrap .table-wrap");
      await box.focus();
      const cut: string[] = [];
      let cells = 0;
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press("Tab");
        // Its ring is 3px around it.
        const at = await box.evaluate((wrap) => {
          const [e, b] = [document.activeElement!.getBoundingClientRect(), wrap.getBoundingClientRect()];
          return { id: document.activeElement!.getAttribute("data-testid"), inside: wrap.contains(document.activeElement), whole: e.left >= b.left + 3 && e.right <= b.right - 3 };
        });
        if (!at.inside) break;
        cells++;
        if (!at.whole) cut.push(`${width} ${name}: ${at.id}`);
      }
      expect(cells).toBeGreaterThan(20);
      expect(cut).toEqual([]);
    }
  }
});

test.describe("the pencil beside a name", () => {
  const pencil = (page: Page) => cell(page, "name", "mobile-app");

  test("shows in the row under the pointer and with the focus", async ({ page }) => {
    await openPage(page, "model");
    await page.getByRole("heading", { name: "Model", level: 1 }).hover();
    await expect(pencil(page)).toHaveCSS("opacity", "0");
    await pencil(page).focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(pencil(page)).toBeFocused();
    await expect(pencil(page)).toHaveCSS("opacity", "1");
  });

  test.describe("on a touch screen", () => {
    test.use({ hasTouch: true, isMobile: true });
    test("shows always: nothing hovers there", async ({ page }) => {
      await openPage(page, "model");
      await expect(pencil(page)).toHaveCSS("opacity", "1");
      await pencil(page).tap();
      await expect(page.getByTestId("model-name-mobile-app-field")).toBeFocused();
    });
  });
});

test.describe("the search", () => {
  const open = async (page: Page): Promise<Locator> => {
    await openDiagram(page, DIAGRAM);
    await page.keyboard.press("ControlOrMeta+k");
    const field = page.getByTestId("search-input");
    await expect(field).toBeFocused();
    return field;
  };

  test("typed slowly, the number of results is said once and at the end", async ({ page }) => {
    const field = await open(page);
    const said = await listen(page);
    // Slower than the pause after which the server is asked: each letter gets an answer of its own.
    await field.pressSequentially("payment", { delay: 500 });
    await expect(page.getByTestId("search-status")).toHaveText(/^\d+ results$/);
    await settle(page);
    const count = await page.getByTestId("search-status").textContent();
    // A search of the files that takes longer than the pause says so before.
    expect((await said()).filter((s) => s !== "Still searching…")).toEqual([count]);
  });

  test("that nothing was found is said", async ({ page }) => {
    const field = await open(page);
    const said = await listen(page);
    await field.fill("zzqqzz");
    await expect(page.getByTestId("search-empty")).toBeVisible();
    await settle(page);
    expect((await said()).filter((s) => s !== "Still searching…")).toEqual(["Nothing matches “zzqqzz”."]);
  });

  test("the row that Enter opens has a bar beside it that stands out in both themes, and with the high contrast colours of a system only that row has it", async ({ page }) => {
    const field = await open(page);
    await field.fill("payment");
    await field.press("ArrowDown");
    const row = page.getByTestId("search-results").getByRole("option", { selected: true });
    const other = page.getByTestId("search-results").getByRole("option", { selected: false }).first();
    const hex = (rgb: string) => `#${rgb.match(/\d+/g)!.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`; // prettier-ignore
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      const [bar, ground] = await row.evaluate((e) => [getComputedStyle(e).borderLeftColor, getComputedStyle(e.closest(".search-box")!).backgroundColor]);
      await expect(row).toHaveCSS("border-left-width", "3px");
      expect(contrast(hex(bar!), hex(ground!))!, colorScheme).toBeGreaterThanOrEqual(3);
    }
    await page.emulateMedia({ forcedColors: "active" });
    await expect(row).toHaveCSS("border-left-width", "3px");
    await expect(other).toHaveCSS("border-left-width", "0px");
  });
});

test("on a card of a hub with pins, Tab goes from the project to the buttons at its top and then to the pins below them", async ({ page }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-hub-"));
  copyDemoHub(root);
  const { app } = createHubApp(root, { keys: fixedKey("e2e-test-key") });
  const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
  });
  try {
    await page.goto(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/#/home`);
    const card = page.locator(".p-card-wrap", { has: page.getByRole("list", { name: /^Pinned diagrams of / }) }).first();
    await card.locator("a.p-card").focus();
    const reached: string[] = [];
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Tab");
      reached.push(await page.evaluate(() => document.activeElement!.getAttribute("data-testid")!.replace(/^(project-remove|project-settings|pins)-.*/, "$1")));
    }
    expect(reached).toEqual(["project-remove", "project-settings", "pins"]);
  } finally {
    await page.goto("about:blank");
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
