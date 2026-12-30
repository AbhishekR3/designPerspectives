/** Used by (MOD-02): a shared resource, with three or more users, wears a "Used by N" badge on its box (under the lens's usage section) and lists its users as buttons above the neighbours on the Connections tab of its panel; one or two users show nothing. */

import type { Page } from "@playwright/test";
import { api, expect, node, openDiagram, openTab, test } from "./fixtures.js";

const TIP = (n: number) => `Used by ${n} elements: a shared resource (a library or a service)`;

async function useLens(page: Page, id: string): Promise<void> {
  await page.getByTestId("breadcrumb").waitFor();
  await page.getByTestId("lens-select").selectOption(id);
}

test("on the landscape the Mainframe Banking System shows Used by 6, the E-mail System and the Monitoring Platform Used by 3, and no other box has one", async ({ page, server }) => {
  await openDiagram(page, "landscape");
  await useLens(page, "architect");
  const mainframe = page.getByTestId("used-by-mainframe-banking-system");
  await expect(mainframe).toHaveText("Used by 6");
  await expect(mainframe).toHaveAttribute("aria-label", TIP(6));
  await expect(page.getByTestId("used-by-e-mail-system")).toHaveText("Used by 3");
  await expect(page.getByTestId("used-by-e-mail-system")).toHaveAttribute("aria-label", TIP(3));
  // The cloud of the Monitoring Platform has no room for it: the count of what is left out says it.
  await expect(page.getByTestId("more-marks-monitoring-platform")).toHaveAttribute("aria-label", /^\d more: .*Used by 3 elements/);
  // Exactly the shared resources the demo has: the landscape draws these three of them and nothing else is marked.
  await expect(page.locator('[data-testid^="used-by-"], [data-testid^="more-marks-"][aria-label*="Used by"]')).toHaveCount(3);
  // The badge is on the box.
  await expect(node(page, "mainframe-banking-system").locator("[data-testid=used-by-mainframe-banking-system]")).toBeVisible();
  expect((await api(server, "/state")).elements.length).toBeGreaterThan(50);
});

test("the panel lists the users above its neighbours as buttons; one selects that element", async ({ page }) => {
  await openDiagram(page, "landscape");
  await useLens(page, "architect");
  await node(page, "mainframe-banking-system").click();
  await openTab(page, "connections");
  const list = page.getByTestId("used-by-list");
  await expect(list).toContainText("Used by 6");
  for (const id of ["atm", "internet-banking-system", "payment-network", "mainframe-banking-system-facade", "payment-orchestrator", "payment-validator"])
    await expect(page.getByTestId(`used-by-user-${id}`)).toBeVisible();
  await expect(page.locator("[data-testid^=used-by-user-]")).toHaveCount(6);
  // Above the list of neighbours.
  const above = await page.evaluate(() => {
    const l = document.querySelector('[data-testid="used-by-list"]')!;
    const inc = document.querySelector('[data-testid="object-panel"] .neighbours');
    return !!inc && !!(l.compareDocumentPosition(inc) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(above).toBe(true);

  await page.getByTestId("used-by-user-atm").click();
  await expect(page.getByTestId("field-name")).toHaveValue("ATM");
  await expect(page.locator(".react-flow__node.selected").getByTestId("node-atm")).toBeVisible();
});

test("a user is reached and pressed by keyboard", async ({ page }) => {
  await openDiagram(page, "landscape");
  await useLens(page, "architect");
  await node(page, "e-mail-system").click();
  await openTab(page, "connections");
  await expect(page.locator("[data-testid^=used-by-user-]")).toHaveCount(3);
  const first = page.locator("[data-testid^=used-by-user-]").first();
  await first.focus();
  await expect(first).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("used-by-list")).toHaveCount(0); // the user is not a shared resource: its panel has no list
});

test("an element with fewer than three users has no badge and no list", async ({ page }) => {
  await openDiagram(page, "landscape");
  await useLens(page, "architect");
  await node(page, "payment-network").click();
  await expect(page.getByTestId("object-panel")).toBeVisible();
  await openTab(page, "connections");
  await expect(page.getByTestId("used-by-list")).toHaveCount(0);
  await expect(page.getByTestId("used-by-payment-network")).toHaveCount(0);
});

test("a lens whose sections leave out usage hides the badge", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  await useLens(page, "architect");
  await expect(page.getByTestId("used-by-mainframe-banking-system")).toHaveText("Used by 6");
  await page.getByTestId("lens-select").selectOption("security-review");
  await expect(page.getByTestId("node-mainframe-banking-system")).toBeVisible();
  await expect(page.getByTestId("used-by-mainframe-banking-system")).toHaveCount(0);
  await page.getByTestId("lens-select").selectOption("architect");
  await expect(page.getByTestId("used-by-mainframe-banking-system")).toHaveText("Used by 6");
});
