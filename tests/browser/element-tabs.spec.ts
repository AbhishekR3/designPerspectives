/** The tabs of the element panel (Wave 38a): Details, Connections with each neighbour once, Appears in with what points at the element; by keyboard, from box to box, with text not yet saved, and read-only. */

import type { Page } from "@playwright/test";
import { api, expect, node, openDiagram, openTab, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const API = "api-application";
type Tab = "details" | "connections" | "appears-in";
/** The neighbours of the API Application in the demo, by name: itself and the parts inside it, against everything outside. */
const NEIGHBOURS = ["database", "e-mail-system", "event-stream", "mainframe-banking-system", "mobile-app", "monitoring-platform", "session-cache", "single-page-application", "statement-store"];

const tab = (page: Page, id: Tab) => page.getByTestId(`tab-${id}`);
const selected = (page: Page, id: Tab) => expect(tab(page, id)).toHaveAttribute("aria-selected", "true");
const panel = (page: Page) => page.getByTestId("object-panel");

async function post(server: Server, path: string, body: unknown): Promise<any> {
  const r = await fetch(`${server.url}api${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(r.ok, `POST ${path}: ${r.status}`).toBe(true);
  return r.json();
}

/** Where the name and the row of tabs are on the screen. */
const headAt = async (page: Page) => [(await panel(page).locator(".panel-title").boundingBox())!.y, (await tab(page, "details").boundingBox())!.y];

async function select(page: Page, id: string): Promise<void> {
  await openDiagram(page, KEY);
  await node(page, id).click();
  await expect(panel(page)).toBeVisible();
}

test("Connections lists each neighbour once, its lines open and are edited there; the tab stays from box to box and the head stays put", async ({ page, server }) => {
  await select(page, API);
  await selected(page, "details");
  const head = await headAt(page);
  await openTab(page, "connections");
  await expect(tab(page, "connections")).toHaveAccessibleName(new RegExp(`^Connections, ${NEIGHBOURS.length} neighbours$`));
  const rows = panel(page).locator("[data-testid^=neighbour-]:not([data-testid=neighbour-add]):not([data-testid=neighbours-empty])");
  expect((await rows.evaluateAll((all) => all.map((e) => e.getAttribute("data-testid")!.slice("neighbour-".length)))).filter((id) => id !== "add").sort()).toEqual([...NEIGHBOURS].sort());
  // One line needs no count; three do.
  await expect(page.getByTestId("neighbour-event-stream")).toContainText("Event Stream");
  await expect(page.getByTestId("neighbour-event-stream")).not.toContainText("1 direct");
  const mobile = page.getByTestId("neighbour-mobile-app");
  await expect(mobile).toContainText("3 from parts inside");
  await expect(mobile).toContainText("in");
  await expect(mobile.getByRole("listitem")).toHaveCount(0);
  await mobile.getByRole("button", { name: "Show 3 lines with Mobile App" }).click();
  await expect(mobile.getByRole("listitem")).toHaveCount(3);

  // A line is changed here as anywhere else.
  const line = "mobile-app--sign-in-controller";
  await page.getByTestId(`edit-connection-${line}`).click();
  await page.getByTestId(`connection-description-${line}`).fill("Signs a person in");
  await page.getByTestId(`connection-description-${line}`).press("Enter");
  await waitUntil(async () => (await api(server, "/state")).relationships.find((r: any) => r.id === line).description === "Signs a person in");
  await page.getByTestId(`connection-done-${line}`).click();
  await expect(mobile.getByRole("listitem")).toHaveCount(3);
  await expect(mobile).toContainText("Signs a person in");

  expect(await headAt(page)).toEqual(head);
  await openTab(page, "appears-in");
  expect(await headAt(page)).toEqual(head);

  await openTab(page, "connections");
  await node(page, "database").click();
  await expect(panel(page).locator(".panel-title")).toHaveText("Database");
  await selected(page, "connections");
  await expect(page.getByTestId("neighbour-security-component")).toBeVisible();

  // "Edit details…" of the menu asks for Details.
  await node(page, API).click({ button: "right" });
  await page.getByTestId("ctx-details").click();
  await selected(page, "details");
  await expect(page.getByTestId("field-name")).toBeFocused();
});

test("Appears in counts what points at the element, and each entry goes there", async ({ page, server }) => {
  const sticky = (await post(server, `/diagrams/${KEY}/stickies`, { text: "Watch the limit", x: 0, y: 260, on: API })).id as string;
  const task = (await post(server, "/checklist", { text: "Rate limit this API", target: { type: "element", id: API } })).id as string;
  await select(page, API);
  await openTab(page, "appears-in");
  const links = panel(page).locator("[data-testid^=appears-in-]:not([data-testid=appears-in-all]):not([data-testid=appears-in-hidden]), [data-testid^=panel-decision-], [data-testid^=appears-sticky-], [data-testid^=appears-task-]"); // prettier-ignore
  const listed = await links.evaluateAll((els) => els.filter((e) => e.tagName === "BUTTON").length);
  await expect(tab(page, "appears-in")).toHaveAccessibleName(new RegExp(`^Appears in ?, ${listed} places$`));
  await expect(page.getByTestId("appears-in-flow-publish-usage-event")).toBeVisible();
  await expect(page.locator("[data-testid^=panel-decision-]")).toHaveCount(3);

  // The sticky note takes the focus on the diagram, the item on the checklist card, a flow opens with its panel.
  await page.getByTestId(`appears-sticky-${sticky}`).click();
  await expect(page.getByTestId(`sticky-${sticky}`)).toBeFocused();
  await page.getByTestId(`appears-task-${task}`).click();
  await expect(page.getByTestId(`checklist-item-${task}`)).toBeFocused();
  await page.locator("[data-testid^=panel-decision-]").first().click();
  await expect(page.getByTestId("decisions-page")).toBeVisible();
  await select(page, API);
  await selected(page, "appears-in");
  await page.getByTestId("appears-in-flow-publish-usage-event").click();
  await expect(page).toHaveURL(/#\/d\/flow-publish-usage-event/);
  await expect(page.getByTestId("crumb-flow-publish-usage-event")).toBeVisible();
  // The element is selected there too, and the tab is the same.
  await selected(page, "appears-in");
});

test("by keyboard alone the tabs are one stop, the arrows, Home and End go between them and the selected box does not move", async ({ page }) => {
  await openDiagram(page, KEY);
  const box = page.locator(`.react-flow__node[data-id="${API}"]`);
  await box.focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  const place = () => box.evaluate((n: HTMLElement) => n.style.transform);
  const before = await place();
  const written: string[] = [];
  page.on("request", (r) => r.method() !== "GET" && written.push(`${r.method()} ${r.url()}`));
  await tab(page, "details").focus();
  // Up and Down stay in the row and do nothing; without that they would move the box.
  for (const [key, to] of [
    ["ArrowRight", "connections"],
    ["ArrowDown", "connections"],
    ["ArrowRight", "appears-in"],
    ["ArrowRight", "details"],
    ["ArrowLeft", "appears-in"],
    ["ArrowUp", "appears-in"],
    ["Home", "details"],
    ["End", "appears-in"],
    ["ArrowLeft", "connections"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(tab(page, to)).toBeFocused();
    await selected(page, to);
  }
  // Tab leaves the row for what the tab shows, and not for the next tab.
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest('[role="tabpanel"]:not([hidden])'))).toBe(true);
  await page.keyboard.press("Shift+Tab");
  await expect(tab(page, "connections")).toBeFocused();
  expect(await place()).toBe(before);
  expect(written).toEqual([]);
});

test("text that is typed stays when another tab is shown, and a form with unsaved changes comes forward before it could be lost", async ({ page, server }) => {
  await post(server, "/comments", { kind: "question", target: { type: "element", id: API }, text: "Is this behind the gateway?", author: "Sam" });
  const thread = (await api(server, "/comments")).threads[0].id as string;
  await select(page, API);
  // The form that adds a line has no guard: its text stays by being left in place.
  await openTab(page, "connections");
  await page.getByTestId("add-incoming").click();
  await page.getByTestId("add-incoming-description").fill("Asks for balances");
  await openTab(page, "details");
  await openTab(page, "connections");
  await expect(page.getByTestId("add-incoming-description")).toHaveValue("Asks for balances");
  await page.getByTestId("add-incoming-cancel").click();

  // An edit of a comment that is not saved: no question for a change of tab, and Ctrl/Cmd+S brings its tab forward.
  await openTab(page, "details");
  await page.getByTestId(`edit-${thread}`).click();
  const edit = page.getByTestId(`edit-${thread}-text`);
  await edit.fill("Is this behind the gateway, or beside it?");
  await openTab(page, "connections");
  await expect(page.getByTestId("dialog")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+s");
  await selected(page, "details");

  await openTab(page, "appears-in");
  await node(page, "database").click();
  await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
  await page.getByTestId("dialog-cancel").click();
  await expect(panel(page).locator(".panel-title")).toHaveText("API Application");
  await selected(page, "details");
  await expect(edit).toHaveValue("Is this behind the gateway, or beside it?");
  expect((await api(server, "/comments")).threads[0].text).toBe("Is this behind the gateway?");
});

test.describe("read-only", () => {
  test.use({ readOnly: true });

  test("the three tabs show the same things, with nothing to change them with", async ({ page }) => {
    await select(page, API);
    await expect(page.getByTestId("field-name")).toBeDisabled();
    await openTab(page, "connections");
    const mobile = page.getByTestId("neighbour-mobile-app");
    await mobile.getByRole("button", { name: "Show 3 lines with Mobile App" }).click();
    await expect(mobile.getByRole("listitem")).toHaveCount(3);
    await expect(panel(page).locator("[data-testid^=edit-connection-], [data-testid^=delete-connection-], [data-testid=add-incoming], [data-testid=add-outgoing]")).toHaveCount(0);
    await openTab(page, "appears-in");
    await expect(page.getByTestId("appears-in-flow-publish-usage-event")).toBeVisible();
    await expect(page.locator("[data-testid^=panel-decision-]")).toHaveCount(3);
    await expect(page.getByTestId("decision-record-here")).toHaveCount(0);
  });
});
