/** What a box leads to (Wave 38a): the menu of its corner badge, its quick bar button and its right-click row, with flows, connectors, code and decisions; by keyboard, for a person, under a "Cannot see" list, read-only and in an export. */

import { mergeTests, type Locator, type Page } from "@playwright/test";
import { callAs, expect, node, openDiagram, test as served, type Server } from "./fixtures.js";
import { openSite, test as exported, watch } from "./exportSite.js";
import { HIDDEN, makePartner, openAs, PEOPLE, tagHidden } from "./hidingHelpers.js";

const test = mergeTests(served, exported);

const KEY = "containers-internet-banking-system";
const API = "api-application";
const CONNECTOR = "connector-mainframe-banking-system--statement-store";

const menu = (page: Page) => page.getByTestId("context-menu");
/** The menu that the badge or the quick bar opens, by its name. */
const menuOf = (page: Page, name: string) => page.getByRole("menu", { name: `What ${name} leads to` });
const badge = (page: Page, id: string) => page.getByTestId(`drill-mark-${id}`);
const box = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const onDiagram = (page: Page, key: string) => expect(page).toHaveURL(new RegExp(`#/d/${key}(?![\\w-])`));

/** The rows of a menu: what each does, what it says and the number at its end. */
const rows = (of: Locator) =>
  of.locator(":scope > button").evaluateAll((all) => all.map((b) => [b.getAttribute("data-testid")!, b.querySelector(".ctx-label")!.textContent!, b.querySelector(".ctx-key")?.textContent ?? ""]));
/** The names of the rows of a submenu. */
const namesIn = (page: Page, name: string) => page.getByRole("menu", { name, exact: true }).locator(".ctx-label").allTextContents();

/** Move the highlight of the open menu to a row, by the arrow keys. */
async function arrowTo(page: Page, testId: string): Promise<void> {
  const row = page.getByTestId(testId);
  for (let i = 0; i < 40 && !(await row.evaluate((e) => e.classList.contains("on"))); i++) await page.keyboard.press("ArrowDown");
  await expect(row).toHaveClass(/\bon\b/);
}

async function decide(server: Server, title: string, affects: string[]): Promise<void> {
  const r = await fetch(`${server.url}api/decisions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, affects }) });
  expect(r.ok, `POST /decisions: ${r.status}`).toBe(true);
}

test("the badge opens a menu of what is behind the box, with the diagram inside first so that Enter opens it", async ({ page }) => {
  await openDiagram(page, KEY);
  // A button, and no stop of the Tab key.
  await expect(badge(page, API)).toHaveAttribute("tabindex", "-1");
  await expect(badge(page, API)).toHaveAccessibleName("What API Application leads to, 6 inside");
  await badge(page, API).click();
  const m = menuOf(page, "API Application");
  await expect(m).toBeFocused();
  expect(await rows(m)).toEqual([
    ["leads-inside", "Diagram inside", "6"],
    ["leads-flows", "Flows", "3"],
    ["leads-code", "Code", "6"],
    ["leads-decisions", "Decisions", "3"],
  ]);
  await expect(page.getByTestId("leads-inside")).toHaveClass(/\bon\b/);
  await onDiagram(page, KEY);
  // Several of a kind open beside the row.
  await page.getByTestId("leads-flows").click();
  expect(await namesIn(page, "Flows")).toEqual(["Publish usage event", "Sign in", "View account balances"]);
  // Escape closes the submenu, and pressed again the menu.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "Flows" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);

  await badge(page, API).click();
  await expect(m).toBeFocused();
  await page.keyboard.press("Enter");
  await onDiagram(page, "components-api-application");

  // A box with a connector behind it names it, and one with nothing but its diagram has no button and no quick bar entry.
  await openDiagram(page, KEY);
  await expect(page.getByTestId("open-mark-e-mail-system")).toHaveJSProperty("tagName", "DIV");
  await node(page, "e-mail-system").click();
  await expect(page.getByTestId("qb-open")).toBeVisible();
  await expect(page.getByTestId("qb-leads")).toHaveCount(0);
  await node(page, "statement-store").hover();
  await page.getByTestId("open-mark-statement-store").click();
  await expect(page.getByTestId("leads-connectors")).toHaveText("Connector: Mainframe Banking System → Statement Store");
  await page.getByTestId("leads-connectors").click();
  await expect(menu(page)).toHaveCount(0);
  await onDiagram(page, CONNECTOR);
});

test("the badge of a selected box can be pressed when the diagram is drawn small, where the resize corner lies over it", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, API).click();
  await expect(page.getByTestId("qb-leads")).toBeVisible();
  const height = () => badge(page, API).evaluate((b) => b.getBoundingClientRect().height);
  // Smaller step by step, by the key, until the badge is about half as tall as the corner.
  for (let last = Infinity; (await height()) > 5;) {
    await page.keyboard.press("ControlOrMeta+-");
    await expect.poll(height).toBeLessThan(last);
    last = await height();
  }
  await expect(page.locator(".react-flow__resize-control.handle.top.left")).toBeVisible();
  await badge(page, API).click();
  await expect(menuOf(page, "API Application")).toBeFocused();
});

test("a double-click on the badge still opens the diagram inside, and leaves no menu behind", async ({ page }) => {
  for (const [mark, to] of [
    [`drill-mark-${API}`, "components-api-application"],
    ["open-mark-database", "components-database"],
  ] as const) {
    await openDiagram(page, KEY);
    if (mark === "open-mark-database") await node(page, "database").hover();
    await expect(page.getByTestId(mark)).toHaveJSProperty("tagName", "BUTTON");
    await page.getByTestId(mark).dblclick();
    await onDiagram(page, to);
    await expect(menu(page)).toHaveCount(0);
  }
});

test("by keyboard alone: the quick bar and the right-click menu lead into a flow and a decision, and Escape gives the focus back", async ({ page }) => {
  await openDiagram(page, KEY);
  await box(page, API).focus();
  await page.keyboard.press("Enter");
  const button = page.getByTestId("qb-leads");
  await expect(button).toBeVisible();
  await button.focus();
  await page.keyboard.press("Enter");
  const m = menuOf(page, "API Application");
  await expect(m).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(button).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(m).toBeFocused();
  await arrowTo(page, "leads-flows");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menu", { name: "Flows" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu(page)).toHaveCount(0);
  await onDiagram(page, "flow-sign-in");

  await openDiagram(page, KEY);
  await box(page, API).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+F10");
  await expect(menu(page)).toBeFocused();
  await arrowTo(page, "ctx-leads");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menu", { name: "Leads to" })).toBeFocused();
  await arrowTo(page, "leads-decisions");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menu", { name: "Decisions" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("decisions-page")).toBeVisible();
  await expect(page).toHaveURL(/p=decisions\/0001/);

  // "Open" is a row of its own there, so a box with only its diagram has no "Leads to".
  await openDiagram(page, KEY);
  await node(page, "e-mail-system").click({ button: "right" });
  await expect(page.getByTestId("ctx-open")).toBeVisible();
  await expect(page.getByTestId("ctx-leads")).toHaveCount(0);
});

test("a person with a decision about them gets a badge on hover, which leads to that decision", async ({ page, server }) => {
  const person = "personal-banking-customer";
  await openDiagram(page, "landscape");
  await node(page, person).click();
  await expect(box(page, person)).toHaveClass(/selected/);
  await expect(page.getByTestId(`leads-mark-${person}`)).toHaveCount(0);
  await expect(page.getByTestId("qb-leads")).toHaveCount(0);

  await decide(server, "Ask customers to confirm a new device", [person]);
  await page.reload();
  await openDiagram(page, "landscape");
  const mark = page.getByTestId(`leads-mark-${person}`);
  await expect(mark).toHaveCSS("opacity", "0");
  await node(page, person).hover();
  await expect(mark).toHaveCSS("opacity", "1");
  await mark.click();
  const m = menuOf(page, "Personal Banking Customer");
  expect(await rows(m)).toEqual([["leads-decisions", expect.stringMatching(/^Decision: \d{4} Ask customers to confirm a new device$/), ""]]);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("decisions-page")).toContainText("Ask customers to confirm a new device");
  await expect(page).toHaveURL(/p=decisions\/\d{4}/);
});

test.describe("a role with a Cannot see list", () => {
  test.use({ users: { list: PEOPLE } });

  test("is told that the menu shows visible parts only, and is neither told the names nor counted the things behind hidden parts", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server);
    // A decision about the hidden part and a shown one, and a flow of which every step is on a line to the hidden part.
    const call = async (method: string, path: string, body: unknown) => {
      const r = await callAs(server, "architect", method, path, { body });
      expect(r.status, `${path}: ${JSON.stringify(r.json)}`).toBe(200);
      return r.json;
    };
    await call("POST", "/decisions", { title: "Evict sessions after a day", affects: [HIDDEN.id, API] });
    const { key } = await call("POST", "/flows", { title: "Warm the cache" });
    await call("PUT", `/flows/${key}`, { steps: [{ relationshipId: "payments-controller--session-cache", description: "Reads" }] });

    const look = async (name: string) => {
      const who = await openAs(browser, server, name);
      await openDiagram(who.page, KEY);
      return who;
    };
    /** The rows of one box's menu and of every submenu of it. */
    const everything = async (page: Page, id: string, name: string) => {
      await badge(page, id).click();
      const m = menuOf(page, name);
      await expect(m).toBeFocused();
      const top = await rows(m);
      const inner: string[] = [];
      for (const row of await m.locator(":scope > button[aria-haspopup=menu]").all()) {
        await row.hover();
        await expect(row).toHaveAttribute("aria-expanded", "true");
        inner.push(...(await page.getByRole("menu").nth(1).locator(".ctx-label").allTextContents()));
      }
      const text = [...(await page.getByRole("menu").allTextContents()), ...inner].join(" ");
      await page.mouse.click(5, 5);
      await expect(menu(page)).toHaveCount(0);
      return { top, inner, text };
    };
    const count = (top: string[][], id: string) => Number(top.find((r) => r[0] === id)?.[2] || 0);

    const a = await look("architect");
    const all = { api: await everything(a.page, API, "API Application"), pay: await everything(a.page, "payments-service", "Payments Service") };
    expect(count(all.api.top, "leads-decisions")).toBe(4);
    expect(count(all.pay.top, "leads-flows")).toBe(3);
    expect(all.api.text).toContain("Evict sessions after a day");
    expect(all.pay.text).toContain("Warm the cache");
    expect(all.api.text).not.toContain("visible parts only");
    await a.context.close();

    const p = await look("pat");
    await expect(badge(p.page, API)).toHaveAccessibleName("What API Application leads to, 6 inside, visible parts only");
    const seen = { api: await everything(p.page, API, "API Application"), pay: await everything(p.page, "payments-service", "Payments Service") };
    for (const menus of [seen.api, seen.pay]) {
      expect(menus.text).toContain("visible parts only");
      expect(menus.text).not.toMatch(/Session Cache|session-cache|Evict sessions|Keep sessions in the shared Redis|Warm the cache/);
    }
    // The two decisions about the hidden part are not counted, and neither is the flow of which nothing is left.
    expect(count(seen.api.top, "leads-decisions")).toBe(2);
    expect(count(seen.pay.top, "leads-flows")).toBe(2);
    await p.context.close();
  });
});

test.describe("read-only", () => {
  test.use({ readOnly: true });

  test("the badge and the right-click menu lead on; there is no quick bar", async ({ page }) => {
    await openDiagram(page, KEY);
    await node(page, API).click();
    await expect(box(page, API)).toHaveClass(/selected/);
    await expect(page.locator(".quick-bar")).toHaveCount(0);
    await badge(page, API).click();
    await expect(menuOf(page, "API Application")).toBeFocused();
    await page.keyboard.press("Escape");
    await node(page, API).click({ button: "right" });
    await page.getByTestId("ctx-leads").hover();
    await page.getByTestId("leads-code").hover();
    await page.getByRole("menuitem", { name: "Security Component" }).click();
    await onDiagram(page, "code-security-component");
  });
});

test("an export has the menu too, and asks nothing of a server", async ({ page: live, site }) => {
  const page = await live.context().newPage();
  const seen = watch(page);
  await openSite(page, site, `#/d/${KEY}`);
  await badge(page, API).click();
  expect((await rows(menuOf(page, "API Application"))).map((r) => r[0])).toEqual(["leads-inside", "leads-flows", "leads-code", "leads-decisions"]);
  await page.getByTestId("leads-flows").click();
  await page.getByRole("menuitem", { name: "Sign in" }).click();
  await onDiagram(page, "flow-sign-in");
  expect([seen.bad, seen.errors]).toEqual([[], []]);
});
