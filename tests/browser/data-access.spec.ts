/** The Data access page and the letters on a line: the page by keyboard, its filters, the CSV download, the letters in the relationship panel, and the page in read-only and signed-in setups. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { api, callAs, expect, openDiagram, ROLE_USERS, signIn, test, waitUntil, type Server } from "./fixtures.js";

const WS = (s: Server) => path.join(s.root, "architecture", "workspace.json");
const rel = async (s: Server, id: string) => (await api(s, "/state")).relationships.find((r: { id: string }) => r.id === id);
const REL = "security-component--database";
/** The stored line of workspace.json that holds the data access of the line from the Security Component (the `dp.data.access` property), as written. */
const storedAccess = (s: Server): string =>
  fs
    .readFileSync(WS(s), "utf-8")
    .split("\n")
    .find((l) => l.includes('"dp.data.access"') && l.includes("access_log")) ?? "";

async function openAccess(page: Page) {
  await page.getByTestId("access-btn").click();
  await expect(page.getByTestId("access-page")).toBeVisible();
}

async function selectRelationship(page: Page, _server: Server, diagram: string, edge: string) {
  await openDiagram(page, diagram);
  await page.getByTestId(`edge-${edge}`).click({ force: true });
  await expect(page.getByTestId("sec-data-access")).toBeVisible();
}

test.describe("the Data access page", () => {
  test("by keyboard: tabs, arrows, Home and End, the cell detail, Show on the diagram", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openAccess(page);
    await expect(page.getByTestId("access-tab-person")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("access-grid")).toHaveAttribute("role", "grid");

    // One tab stop: exactly one cell is in the tab order.
    await expect(page.locator('[data-testid="access-grid"] td[tabindex="0"]')).toHaveCount(1);
    const first = page.locator('td[data-pos="0,0"]');
    await first.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator('td[data-pos="0,1"]')).toBeFocused();
    await expect(page.locator('[data-testid="access-grid"] td[tabindex="0"]')).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await expect(page.locator('td[data-pos="1,1"]')).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator('td[data-pos="1,0"]')).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(page.locator('td[data-pos="0,0"]')).toBeFocused();
    const cols = await page.locator('td[data-pos^="0,"]').count();
    const rows = await page.locator('td[data-pos$=",0"]').count();
    await page.keyboard.press("End");
    await expect(page.locator(`td[data-pos="0,${cols - 1}"]`)).toBeFocused();
    await page.keyboard.press("Home");
    await expect(page.locator('td[data-pos="0,0"]')).toBeFocused();
    await page.keyboard.press("Control+End");
    await expect(page.locator(`td[data-pos="${rows - 1},${cols - 1}"]`)).toBeFocused();
    await page.keyboard.press("Control+Home");
    await expect(page.locator('td[data-pos="0,0"]')).toBeFocused();

    // The customer has no letters of its own: greyed letters that can be reached, and a cell detail that names the line.
    const customer = page.getByTestId("access-cell-personal-banking-customer-users-database");
    await expect(customer.locator(".access-own")).toHaveCount(0);
    await expect(customer.locator(".access-reach")).toHaveCount(1);
    await expect(customer).toHaveAttribute("aria-label", /can reach/);
    await customer.focus();
    await page.keyboard.press("Enter");
    const detail = page.getByTestId("access-detail");
    await expect(detail).toBeVisible();
    await expect(detail).toContainText("Personal Banking Customer");
    await expect(detail.locator('[data-testid^="access-example-reach-"]').first()).toBeVisible();
    await expect(detail.locator('[data-testid^="access-example-own-"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
    await expect(page.getByTestId("access-page")).toBeVisible();

    // Show on the diagram: the page closes and the diagram of the line opens.
    await customer.focus();
    await page.keyboard.press("Enter");
    await page.getByTestId("access-detail").locator('[data-testid^="access-show-"]').first().click();
    await expect(page.getByTestId("access-page")).toHaveCount(0);
    await expect(page.getByTestId("canvas")).toBeVisible();
  });

  test("Escape inside the cell detail closes the detail first, the page on the second", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openAccess(page);
    const customer = page.getByTestId("access-cell-personal-banking-customer-users-database");
    await customer.focus();
    await page.keyboard.press("Enter");
    const detail = page.getByTestId("access-detail");
    await expect(detail).toBeVisible();
    await detail.getByRole("button").first().focus();
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
    await expect(page.getByTestId("access-page")).toBeVisible();
    await expect(customer).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("access-page")).toHaveCount(0);
  });

  test("containers: own letters of the API Application, the old write marker, and the two links", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openAccess(page);
    await page.getByTestId("access-tab-container").click();
    await expect(page.getByTestId("access-tab-container")).toHaveAttribute("aria-selected", "true");
    const users = page.getByTestId("access-cell-api-application-users-database");
    await expect(users.locator(".access-own")).toHaveText("CRU");
    const log = page.getByTestId("access-cell-api-application-access_log-database");
    await expect(log.locator(".access-legacy-mark")).toContainText("old write");
    await log.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("access-detail")).toContainText("letters not chosen");
    // The people tab has the same marker for the people that reach it.
    await expect(page.getByTestId("access-link-people")).toHaveAttribute("href", /#\/people/);
    await expect(page.getByTestId("access-link-data")).toHaveAttribute("href", "#/catalog");
    await expect(page.getByTestId("access-legend")).toContainText("How to read this");
  });

  test("Show on the diagram selects the line that has the letters", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openAccess(page);
    await page.getByTestId("access-tab-container").click();
    await page.getByTestId("access-cell-api-application-access_log-database").focus();
    await page.keyboard.press("Enter");
    await page.getByTestId("access-detail").locator('[data-testid^="access-show-"]').first().click();
    await expect(page.getByTestId("access-page")).toHaveCount(0);
    await expect(page.getByTestId("edge-panel")).toBeVisible();
    await expect(page.getByTestId("access-access_log")).toBeVisible();
  });

  test("Sensitive data only and Held by narrow the grid", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openAccess(page);
    await page.getByTestId("access-tab-container").click();
    const all = await page.locator('thead th[data-testid^="access-col-"]').count();
    expect(all).toBeGreaterThan(3);
    await expect(page.getByTestId("access-col-database-access_log")).toBeVisible();
    await page.getByTestId("access-sensitive").check();
    await expect(page.getByTestId("access-col-database-access_log")).toHaveCount(0);
    await expect(page.getByTestId("access-col-database-users")).toBeVisible();
    await expect(page.getByTestId("access-col-payment-events-payment.outcomes")).toHaveCount(0);
    await page.getByTestId("access-sensitive").uncheck();
    await expect(page.locator('thead th[data-testid^="access-col-"]')).toHaveCount(all);
    await page.getByTestId("access-holder").selectOption("payment-events");
    await expect(page.locator('thead th[data-testid^="access-col-"]')).toHaveCount(1);
    await expect(page.getByTestId("access-col-payment-events-payment.outcomes")).toBeVisible();
    await expect(page.getByTestId("access-cell-payments-service-payment.outcomes-payment-events").locator(".access-own")).toHaveText("C");
    await expect(page.getByTestId("access-cell-notification-service-payment.outcomes-payment-events").locator(".access-own")).toHaveText("R");
    // A filter that leaves nothing says so.
    await page.getByTestId("access-sensitive").check();
    await expect(page.getByTestId("access-empty")).toBeVisible();
  });

  test("the help card has the link to People and permissions", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.keyboard.press("?");
    await page.getByTestId("help-entry-work").click();
    await expect(page.getByTestId("help-link-hint-data-access-page")).toBeVisible();
    await expect(page.getByTestId("help-link-hint-data-access-page")).toHaveAttribute("href", /#\/people/);
  });
});

test.describe("the CSV", () => {
  test("downloads what the filters show, with a BOM, CRLF lines and the header", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openAccess(page);
    await page.getByTestId("access-tab-container").click();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("access-csv").click()]);
    expect(dl.suggestedFilename()).toBe("data-access-containers.csv");
    const bytes = fs.readFileSync((await dl.path())!);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = bytes.toString("utf-8");
    expect(text.startsWith("﻿Row type,Row ID,Row,Held by ID,Held by,Data,Sensitive,Own letters,Can reach,Legacy write\r\n")).toBe(true);
    expect(text.endsWith("\r\n")).toBe(true);
    expect(text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    const lines = text.split("\r\n").filter(Boolean);
    expect(lines.length).toBeGreaterThan(3);
    expect(lines.some((l) => l.startsWith("Container,api-application,API Application,database,Database,access_log,,CUD,,yes"))).toBe(true);

    // The filters narrow the file: Sensitive data only drops access_log and the topic.
    await page.getByTestId("access-sensitive").check();
    const [dl2] = await Promise.all([page.waitForEvent("download"), page.getByTestId("access-csv").click()]);
    const narrow = fs.readFileSync((await dl2.path())!, "utf-8");
    expect(narrow).not.toContain("access_log");
    expect(narrow).not.toContain("payment.outcomes");
    expect(narrow).toContain("users");
    expect(narrow.split("\r\n").length).toBeLessThan(text.split("\r\n").length);
  });

  test("a name that starts with = comes out with a leading apostrophe", async ({ page, server }) => {
    const r = await fetch(`${server.url}api/elements/api-application`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "=HYPERLINK(1)" }) });
    expect(r.status).toBe(200);
    await page.reload();
    await openDiagram(page, "landscape");
    await openAccess(page);
    await page.getByTestId("access-tab-container").click();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("access-csv").click()]);
    const text = fs.readFileSync((await dl.path())!, "utf-8");
    expect(text).toContain("'=HYPERLINK(1)");
    expect(text.split("\r\n").some((l) => l.split(",").some((c) => c.startsWith("=")))).toBe(false);
  });
});

test.describe("letters on a line", () => {
  test("tick and untick letters; each change saves at once and a sibling row stays as it was", async ({ page, server }) => {
    await selectRelationship(page, server, "components-api-application", REL);
    const before = storedAccess(server);
    expect(before).toContain("access_log");
    const usersBefore = (await rel(server, REL)).dataAccess.find((x: { asset: string }) => x.asset === "users");
    expect(usersBefore.ops).toBe("CRU");
    await page.getByTestId("access-logins-D").click();
    await waitUntil(async () => (await rel(server, REL)).dataAccess.find((x: { asset: string }) => x.asset === "logins").ops === "CRUD");
    await expect(page.getByTestId("access-words-logins")).toBeVisible();
    await page.getByTestId("access-logins-C").click();
    await waitUntil(async () => (await rel(server, REL)).dataAccess.find((x: { asset: string }) => x.asset === "logins").ops === "RUD");
    // The order of the rows is kept, and the other rows have the same letters.
    const dataAccess = (await rel(server, REL)).dataAccess as { asset: string; ops: string; legacy?: boolean }[];
    expect(dataAccess.map((x) => x.asset)).toEqual(["users", "logins", "access_log"]);
    expect(dataAccess[0]!.ops).toBe("CRU");
    expect(dataAccess[2]!.legacy).toBe(true);
    // The stored text of the old write row is byte for byte what it was; the logins row changed.
    const after = storedAccess(server);
    const rowOf = (line: string, asset: string) => line.match(new RegExp(`\\{[^{}]*\\\\"${asset}\\\\"[^{}]*\\}`))?.[0];
    expect(rowOf(after, "access_log")).toBe(rowOf(before, "access_log"));
    expect(rowOf(after, "users")).toBe(rowOf(before, "users"));
    expect(rowOf(after, "logins")).not.toBe(rowOf(before, "logins"));
    // Untick the last letter of a row: the row goes away.
    await page.getByTestId("access-logins-R").click();
    await page.getByTestId("access-logins-U").click();
    await page.getByTestId("access-logins-D").click();
    await waitUntil(async () => !(await rel(server, REL)).dataAccess.some((x: { asset: string }) => x.asset === "logins"));
  });

  test("the old write marker, and Keep C, U and D turns it into explicit letters", async ({ page, server }) => {
    await selectRelationship(page, server, "components-api-application", REL);
    await expect(page.getByTestId("access-legacy-access_log")).toBeVisible();
    await expect(page.getByTestId("access-words-access_log")).toHaveCount(0);
    await page.getByTestId("access-keep-access_log").click();
    await waitUntil(async () => {
      const row = (await rel(server, REL)).dataAccess.find((x: { asset: string }) => x.asset === "access_log");
      return row && row.ops === "CUD" && !row.legacy;
    });
    await expect(page.getByTestId("access-legacy-access_log")).toHaveCount(0);
    for (const l of ["C", "U", "D"]) await expect(page.getByTestId(`access-access_log-${l}`)).toBeChecked();
    await expect(page.getByTestId("access-access_log-R")).not.toBeChecked();
    // The stored row has the letters, in place, and no "write" without letters.
    const stored = storedAccess(server);
    expect(stored).toContain('\\"ops\\": \\"CUD\\"');
    expect(stored.indexOf("users")).toBeLessThan(stored.indexOf("access_log"));
  });

  test("a change of one row leaves the legacy row alone", async ({ page, server }) => {
    await selectRelationship(page, server, "components-api-application", REL);
    await page.getByTestId("access-users-D").click();
    await waitUntil(async () => (await rel(server, REL)).dataAccess.find((x: { asset: string }) => x.asset === "users").ops === "CRUD");
    const log = (await rel(server, REL)).dataAccess.find((x: { asset: string }) => x.asset === "access_log");
    expect(log.legacy).toBe(true);
    await expect(page.getByTestId("access-legacy-access_log")).toBeVisible();
  });
});

test.describe("read-only and viewers", () => {
  test.describe("a read-only server", () => {
    test.use({ readOnly: true });
    test("no letter checkboxes can be changed; the page works", async ({ page, server }) => {
      await selectRelationship(page, server, "components-api-application", REL);
      for (const l of ["C", "R", "U", "D"]) await expect(page.getByTestId(`access-users-${l}`)).toBeDisabled();
      await expect(page.getByTestId("access-keep-access_log")).toBeHidden();
      await page.getByTestId("access-btn").click();
      await expect(page.getByTestId("access-page")).toBeVisible();
      await page.getByTestId("access-tab-container").click();
      await expect(page.getByTestId("access-cell-api-application-users-database").locator(".access-own")).toHaveText("CRU");
      const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("access-csv").click()]);
      expect(fs.readFileSync((await dl.path())!, "utf-8")).toContain("api-application");
    });
  });

  test.describe("a signed-in person without edit", () => {
    test.use({ users: { list: ROLE_USERS } });
    test("the letters are not changeable and the page opens", async ({ page, server }) => {
      await signIn(page, "viewer");
      await selectRelationship(page, server, "components-api-application", REL);
      for (const l of ["C", "R", "U", "D"]) await expect(page.getByTestId(`access-users-${l}`)).toBeDisabled();
      await expect(page.getByTestId("access-keep-access_log")).toBeHidden();
      await page.getByTestId("access-btn").click();
      await expect(page.getByTestId("access-page")).toBeVisible();
      await expect(page.getByTestId("access-cell-personal-banking-customer-users-database")).toBeVisible();
      // The server refuses the same change from this person.
      const r = await callAs(server, "viewer", "PATCH", `/relationships/${REL}`, { body: { dataAccess: [{ asset: "users", ops: "R" }] } });
      expect(r.status).toBe(403);
    });
  });
});
