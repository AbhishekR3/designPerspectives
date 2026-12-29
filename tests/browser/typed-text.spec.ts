/** Text a person typed is not lost without a word (Wave 32b, CAN-11): a new decision's title, an assumption that was not added yet, and what a refused save of a row, a table cell, a name on the diagram or the workspace's name held. */

import type { Page } from "@playwright/test";
import { api, expect, node, openDiagram, ROLE_USERS, signIn, test, waitUntil } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const BOX = "web-application";

/** The server refuses each change of an element (or of what `url` names), as for a part that somebody else is changing. */
const refuse = (page: Page, url = "**/api/elements/**") =>
  page.route(url, (r) => (["GET"].includes(r.request().method()) ? r.fallback() : r.fulfill({ status: 422, json: { detail: "Not now: somebody else is saving." } })));

/** Open a fold of the element panel, when it is not open already. */
async function openSection(page: Page, id: string): Promise<void> {
  const head = page.getByTestId(id).locator(".p-section-head");
  if ((await head.getAttribute("aria-expanded")) === "false") await head.click();
}

/** What the button of the message copies, read from the notice that shows it where there is no clipboard. */
async function offered(page: Page): Promise<string> {
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("no")) } }));
  await expect(page.getByTestId("error")).toContainText("somebody else is saving");
  await page.getByTestId("error").getByRole("button", { name: "Copy what you typed" }).click();
  return (await page.getByTestId("toast-report").innerText()).split("What you typed:")[1]!.trim();
}

test("the title of a new decision is asked about by each way out of the form, and goes with the decision when it is made", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await page.getByTestId("open-decisions").click();
  await page.getByTestId("decision-new").click();
  const title = page.getByTestId("decision-new-title");
  await title.fill("Keep the queue");
  const ways: [string, () => Promise<void>][] = [
    ["Cancel", () => page.getByTestId("decision-new-cancel").click()],
    ["a decision of the list", () => page.getByTestId("decision-0002").click()],
    ["the diagram", () => page.getByTestId("decisions-close").click()],
    ["Back", () => page.evaluate(() => window.history.back())],
  ];
  for (const [way, leave] of ways) {
    await leave();
    await expect(page.getByTestId("dialog"), way).toContainText("The new decision is not made yet.");
    await page.getByTestId("dialog-cancel").click();
    await expect(title, way).toHaveValue("Keep the queue");
  }
  // Made: nothing is asked, and the new decision is open.
  await page.getByTestId("decision-new-create").click();
  await expect(page.getByTestId("decision-editor")).toBeVisible();
  await expect(page.getByTestId("decision-title")).toHaveValue("Keep the queue");
  await page.getByTestId("decision-cancel").click();
  // Discarded, the form goes and the decision that was picked is there. With no title nothing is asked.
  await page.getByTestId("decision-new").click();
  await title.fill("Not this one");
  await page.getByTestId("decision-0002").click();
  await page.getByTestId("dialog-confirm").click();
  await expect(page.getByTestId("decision-new-form")).toHaveCount(0);
  await expect(page.getByTestId("decision-record")).toBeVisible();
  await page.getByTestId("decision-new").click();
  await page.getByTestId("decision-new-cancel").click();
  await expect(page.getByTestId("dialog")).toHaveCount(0);
  await expect(page.getByTestId("decision-record")).toBeVisible();
  const titles = ((await api(server, "/decisions")) as { title: string }[]).map((d) => d.title);
  expect(titles).toContain("Keep the queue");
  expect(titles).not.toContain("Not this one");
});

test("Save takes along an assumption that is typed and not added yet; one that cannot be added stops the save and stays", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await page.getByTestId("open-decisions").click();
  await page.getByTestId("decision-0002").click();
  await page.getByTestId("decision-edit").click();
  const typed = page.getByTestId("decision-assumption-new");
  await typed.fill("One region is enough");
  await page.route("**/api/checklist", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 422, json: { detail: "The checklist is full." } }) : r.fallback()));
  await page.getByTestId("decision-save").click();
  await expect(page.getByTestId("decision-editor").getByRole("alert")).toHaveText("The checklist is full.");
  await expect(typed).toHaveValue("One region is enough");
  await page.unroute("**/api/checklist");
  await page.getByTestId("decision-save").click();
  await expect(page.getByTestId("decision-editor")).toHaveCount(0);
  await expect(page.getByTestId("decision-record")).toContainText("One region is enough");
  const items = ((await api(server, "/checklist")).items as { text: string; id: string }[]).filter((x) => x.text === "One region is enough");
  expect(items, "added once").toHaveLength(1);
  const decision = ((await api(server, "/decisions")) as { id: string; assumptions: string[] }[]).find((d) => d.id === "0002")!;
  expect(decision.assumptions).toContain(items[0]!.id);
});

test("what a refused save held can be copied from the message: a row of a list, a cell of a table", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await node(page, BOX).click();
  // The table is there before the server refuses: a table that is refused itself goes away again.
  await openSection(page, "sec-details");
  await page.getByTestId("detail-template").selectOption("Blank table");
  await waitUntil(async () => (await api(server, "/state")).elements.find((e: { id: string }) => e.id === BOX).details.length > 0);
  await refuse(page);
  await openSection(page, "sec-tradeoffs");
  await page.getByTestId("tradeoffs-add").click();
  const text = page.getByTestId("tradeoffs").locator("input").last();
  await text.fill("Costs one more hop");
  await text.press("Tab");
  expect(await offered(page)).toBe("Costs one more hop");

  await page.getByTestId("detail-0-add-row").click();
  const cell = page.getByTestId("details").getByRole("textbox", { name: "Name, row 1" });
  await expect(cell).toBeVisible();
  await cell.fill("Port 8443");
  await cell.press("Tab");
  await expect.poll(() => offered(page)).toContain("Port 8443");
});

test("what a refused save held can be copied from the message: a name typed on the diagram, and the workspace's", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await node(page, BOX).click();
  await refuse(page);
  await page.keyboard.press("F2");
  await page.getByTestId("inline-name").fill("Shop front");
  await page.getByTestId("inline-name").press("Enter");
  expect(await offered(page)).toBe("Shop front");
  await expect(node(page, BOX)).not.toContainText("Shop front");
  await page.unroute("**/api/elements/**");

  await refuse(page, "**/api/workspace");
  await page.getByTestId("ws-name").click();
  await page.getByTestId("dialog").locator("input").fill("Bank of tomorrow");
  await page.getByTestId("dialog-confirm").click();
  await expect.poll(() => offered(page)).toBe("Bank of tomorrow");
  await waitUntil(async () => (await api(server, "/state")).workspace.name !== "Bank of tomorrow");
});

test.describe("with sign-in", () => {
  test.use({ users: { list: ROLE_USERS } });

  test("what one person typed and could not save is gone when the next one signs in to the same tab", async ({ page }) => {
    await signIn(page, "architect");
    await openDiagram(page, KEY);
    await node(page, BOX).click();
    await refuse(page);
    await page.keyboard.press("F2");
    await page.getByTestId("inline-name").fill("Shop front");
    await page.getByTestId("inline-name").press("Enter");
    expect(await offered(page)).toBe("Shop front");
    await page.getByTestId("user-chip").click();
    await page.getByTestId("sign-out").click();
    await signIn(page, "engineer");
    await expect(page.getByTestId("breadcrumb")).toBeVisible();
    await expect(page.getByTestId("toast-report")).toHaveCount(0);
    await expect(page.getByTestId("error")).toHaveCount(0);
    await page.getByTestId("notifications").click();
    await expect(page.getByTestId("notifications-panel")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Shop front");
  });
});
