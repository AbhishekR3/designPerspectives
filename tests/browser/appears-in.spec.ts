/** "Appears in" (MOD-08): the element and relationship panels list the diagrams that show the object; an entry opens that diagram with the object selected, by mouse or by keyboard; levels the lens hides are counted, not listed; "Show all N" past 10 entries. */

import type { Page } from "@playwright/test";
import { clickEmptyCanvas, expect, node, openDiagram, openTab, test } from "./fixtures.js";

/** In the demo the Mainframe Banking System is drawn on 12 diagrams of the architect lens (landscape, 4 contexts, a container diagram, 2 component diagrams, a connector and 3 flows); no other element is drawn on more than 10. */
const MAINFRAME = "mainframe-banking-system";
const REL = "personal-banking-customer--internet-banking-system";

/** The lens is chosen on purpose: the demo opens in the Engineer lens, which leaves out the landscape and the context diagrams. */
async function useLens(page: Page, id: string): Promise<void> {
  await page.getByTestId("breadcrumb").waitFor();
  await page.getByTestId("lens-select").selectOption(id);
}

const selected = (page: Page) => page.locator(".react-flow__node.selected");

test("an element's panel lists its diagrams; an entry opens that diagram with the element selected", async ({ page }) => {
  await openDiagram(page, "landscape");
  await useLens(page, "architect");
  await node(page, "atm").click();
  await openTab(page, "appears-in");
  const section = page.getByTestId("appears-in");
  await expect(section).toBeVisible();
  await expect(page.getByTestId("appears-in-landscape")).toContainText("System landscape");
  await expect(page.getByTestId("appears-in-landscape").locator("xpath=..")).toContainText("(open)");
  await expect(page.getByTestId("appears-in-context-atm")).toBeVisible();

  await page.getByTestId("appears-in-context-atm").click();
  await expect(page).toHaveURL(/#\/d\/context-atm/);
  await expect(selected(page)).toHaveCount(1);
  await expect(selected(page).getByTestId("node-atm")).toBeVisible();
  await expect(page.getByTestId("field-name")).toHaveValue("ATM");
});

test("an entry is reached by Tab and opened by Enter", async ({ page }) => {
  await openDiagram(page, "landscape");
  await useLens(page, "architect");
  await node(page, "atm").click();
  await openTab(page, "appears-in");
  const entry = page.getByTestId("appears-in-context-atm");
  await entry.focus();
  await expect(entry).toBeFocused();
  // Tab walks the entries in order: the next one is a button of the same list.
  await page.keyboard.press("Tab");
  await expect(page.locator("[data-testid^=appears-in-]:focus")).toHaveCount(1);
  await page.keyboard.press("Shift+Tab");
  await expect(entry).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/d\/context-atm/);
  await expect(selected(page).getByTestId("node-atm")).toBeVisible();
});

test("a relationship's panel lists the diagrams that draw it; an entry opens that diagram with the line selected", async ({ page }) => {
  await openDiagram(page, "landscape");
  await useLens(page, "architect");
  await page.getByTestId(`edge-${REL}`).click();
  await expect(page.getByTestId("edge-panel")).toBeVisible();
  await expect(page.getByTestId("appears-in")).toBeVisible();
  await expect(page.getByTestId("appears-in-landscape")).toBeVisible();
  const entry = page.getByTestId("appears-in-context-internet-banking-system");
  await entry.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/d\/context-internet-banking-system/);
  await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
  await expect(page.getByTestId("edge-panel")).toBeVisible();
  await expect(page.getByTestId("field-rel-description")).toHaveValue("Views account balances, and makes payments using");
});

test('past 10 entries only 10 are listed until "Show all N"; the Mainframe Banking System has 12 in the architect lens', async ({ page }) => {
  await openDiagram(page, "landscape");
  await useLens(page, "architect");
  await node(page, MAINFRAME).click();
  await openTab(page, "appears-in");
  const entries = page.locator("[data-testid=appears-in] [data-testid^=appears-in-]:not([data-testid=appears-in-all]):not([data-testid=appears-in-hidden])");
  await expect(page.getByTestId("appears-in-all")).toHaveText("Show all 12");
  await expect(entries).toHaveCount(10);
  await page.getByTestId("appears-in-all").click();
  await expect(entries).toHaveCount(12);
  await expect(page.getByTestId("appears-in-all")).toHaveCount(0);
  // An element on ten or fewer has no such button.
  await clickEmptyCanvas(page);
  await node(page, "atm").click();
  await expect(page.getByTestId("appears-in-all")).toHaveCount(0);
});

test('with ten or more diagrams the flows wait for "Show all": no empty list of flows before it', async ({ page, server }) => {
  const add = async (path: string, body: object) => {
    const r = await fetch(`${server.url}api${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect(r.status).toBeLessThan(300);
    return (await r.json()) as { id: string };
  };
  for (const name of ["Ledger", "Archive"]) {
    const { id } = await add("/elements", { kind: "softwareSystem", name });
    await add("/relationships", { sourceId: id, destinationId: MAINFRAME, description: "Reads bookings from" });
  }
  await page.reload();
  await openDiagram(page, "landscape");
  await useLens(page, "architect");
  await node(page, MAINFRAME).click();
  await openTab(page, "appears-in");
  const flows = page.locator('[data-testid="appears-in"] [data-testid^="appears-in-flow-"]');
  const heading = page.getByTestId("appears-in").getByRole("button", { name: /^Flows/ });
  await expect(page.getByTestId("appears-in-all")).toHaveText(/Show all 1[34]/);
  await expect(flows).toHaveCount(0);
  await expect(heading).toHaveCount(0);
  await page.getByTestId("appears-in-all").click();
  await expect(flows).toHaveCount(3);
  await expect(heading).toBeVisible();
});

test("the Engineer lens leaves out the landscape and the contexts and says how many", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  await useLens(page, "engineer");
  await node(page, MAINFRAME).click();
  await openTab(page, "appears-in");
  await expect(page.getByTestId("appears-in")).toBeVisible();
  await expect(page.getByTestId("appears-in-landscape")).toHaveCount(0);
  await expect(page.getByTestId("appears-in-context-atm")).toHaveCount(0);
  // The landscape and the four context diagrams are the five it hides.
  await expect(page.getByTestId("appears-in-hidden")).toHaveText("5 more on levels this lens hides.");
  await expect(page.getByTestId("appears-in-containers-internet-banking-system")).toBeVisible();
  await expect(page.getByTestId("appears-in-all")).toHaveCount(0);
});

test("after an entry opened its diagram the focus is on the same entry, or on the panel's heading where there is none", async ({ page }) => {
  await openDiagram(page, "landscape");
  await useLens(page, "architect");
  await node(page, "atm").click();
  await openTab(page, "appears-in");
  await page.getByTestId("appears-in-context-atm").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/d\/context-atm/);
  await expect(page.getByTestId("appears-in-context-atm")).toBeFocused();

  // A connector's panel has no "Appears in": its heading takes the focus.
  await openDiagram(page, "containers-analytics-platform");
  await page.getByTestId("edge-event-stream--data-warehouse").click();
  const connector = page.locator('[data-testid^="appears-in-connector-"]');
  await connector.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/d\/connector-/);
  await expect(page.getByTestId("connector-panel").locator(".panel-title")).toBeFocused();
});
