/** The page Dependencies (Wave 38b, MOD-22): one element with what uses it and what it uses, walking from one to the next and back, the ways in and out, an element with nothing, many neighbours, the exported page, a person whose role hides something, and a small window. */

import type { Page } from "@playwright/test";
import { createElement, createRelationship } from "../../src/core/modelEdits.js";
import type { AppState } from "../../src/shared/types.js";
import { openSite, test as exported, watch } from "./exportSite.js";
import { api, expect, node, openDiagram, openTab, sizeTo, test } from "./fixtures.js";
import { HIDDEN, makePartner, openAs, PEOPLE, tagHidden } from "./hidingHelpers.js";
import { byHand, DIAGRAM, expectInside, openPage, pageAt, send } from "./tablesHelpers.js";

const middle = (page: Page) => page.locator("h2#deps-middle");
const side = (page: Page, which: "in" | "out") => page.getByTestId(`deps-${which}`);
const neighbour = (page: Page, which: "in" | "out", id: string) => page.getByTestId(`deps-${which}-${id}`);
const name = (page: Page, which: "in" | "out", id: string) => neighbour(page, which, id).locator(".deps-name");
const lines = (page: Page, which: "in" | "out", id: string) => neighbour(page, which, id).locator(".deps-lines");
/** The IDs of the neighbours on a side, in their order. */
const idsOn = (page: Page, which: "in" | "out"): Promise<string[]> =>
  side(page, which)
    .locator(":scope > ul > li")
    .evaluateAll((all, start) => all.map((li) => li.getAttribute("data-testid")!.slice(start)), `deps-${which}-`.length);

/** Who is at the other end of the lines of an element and of what is inside it, by the state alone. */
function around({ elements, relationships }: AppState, id: string): Record<"in" | "out", Map<string, number>> {
  const within = (end: string): boolean => {
    for (let at = elements.find((e) => e.id === end); at; at = elements.find((e) => e.id === at!.parentId)) if (at.id === id) return true;
    return false;
  };
  const out = { in: new Map<string, number>(), out: new Map<string, number>() };
  for (const r of relationships) {
    const [from, to] = [within(r.sourceId), within(r.destinationId)];
    if (from && !to) out.out.set(r.destinationId, (out.out.get(r.destinationId) ?? 0) + 1);
    if (to && !from) out.in.set(r.sourceId, (out.in.get(r.sourceId) ?? 0) + 1);
  }
  return out;
}

test("the number of lines in the table leads to it: each neighbour on the right side, and the lines are as many as the table said", async ({ page, server }) => {
  const state = (await api(server, "/state")) as AppState;
  await openPage(page, "model");
  for (const id of ["payments-service", "session-cache", "internet-banking-system"]) {
    const number = page.getByTestId(`model-lines-${id}`);
    const said = Number(await number.innerText());
    const element = state.elements.find((e) => e.id === id)!;
    await expect(number).toHaveAccessibleName(`${said} lines of ${element.name}: show its dependencies`);
    await number.click();
    await expect(middle(page)).toHaveText(element.name);
    expect(await pageAt(page)).toBe(`dependencies/${id}`);
    await expect(page).toHaveTitle(`Dependencies of ${element.name} · Big Bank plc · designPerspectives`);
    const expected = around(state, id);
    let total = 0;
    for (const which of ["in", "out"] as const) {
      expect((await idsOn(page, which)).sort(), `${id}, ${which}`).toEqual([...expected[which].keys()].sort());
      if (expected[which].size) await expect(side(page, which).locator("h2 .count")).toHaveText(String(expected[which].size));
      for (const [other, n] of expected[which]) {
        await expect(lines(page, which, other)).toContainText(new RegExp(`\\b${n} lines?\\b`));
        total += n;
      }
    }
    expect(total, id).toBe(said);
    // Back is the table, with the focus on the row that was left.
    await page.goBack();
    await expect(page.getByTestId("model-page")).toBeVisible();
    await expect(page.getByTestId(`model-open-${id}`)).toBeFocused();
  }
});

test("what uses it is on the left and what it uses on the right, in words too, with the lines of parts inside it said apart", async ({ page }) => {
  await openPage(page, "dependencies/payments-service");
  await expect(page.getByTestId("deps-middle")).toContainText("Container in Internet Banking System");
  await expect(side(page, "in").getByRole("heading")).toHaveText(/^What uses it 2$/);
  await expect(side(page, "out").getByRole("heading")).toHaveText(/^What it uses 5$/);
  expect(await idsOn(page, "in")).toEqual(["mobile-app", "single-page-application"]);
  expect(await idsOn(page, "out")).toEqual(["fraud-detection-system", "mainframe-banking-system", "monitoring-platform", "payment-events", "session-cache"]);
  await expect(neighbour(page, "in", "mobile-app")).toContainText("Container in Internet Banking System");
  await expect(lines(page, "in", "mobile-app")).toHaveAccessibleName("Mobile App, 1 line to a part inside Payments Service");
  await expect(lines(page, "out", "mainframe-banking-system")).toHaveAccessibleName("Mainframe Banking System, 2 lines from parts inside Payments Service");
  await expect(lines(page, "out", "monitoring-platform")).toHaveAccessibleName("Monitoring Platform, 1 line");
  const [left, mid, right] = await Promise.all([side(page, "in"), page.getByTestId("deps-middle"), side(page, "out")].map(async (s) => (await s.boundingBox())!));
  expect(left!.x + left!.width).toBeLessThanOrEqual(mid!.x);
  expect(mid!.x + mid!.width).toBeLessThanOrEqual(right!.x);

  await openPage(page, "dependencies/internet-banking-system");
  await expect(lines(page, "out", "e-mail-system")).toHaveAccessibleName("E-mail System, 3 lines: 1 direct, 2 from parts inside Internet Banking System");
  await expect(lines(page, "in", "personal-banking-customer")).toHaveAccessibleName("Personal Banking Customer, 4 lines: 1 direct, 3 to parts inside Internet Banking System");
});

test("a neighbour that is pressed goes to the middle, with an address and the focus on its name, and Back walks back", async ({ page }) => {
  await openDiagram(page, DIAGRAM);
  await page.getByTestId("model-btn").click();
  await page.getByTestId("model-lines-payments-service").click();
  await name(page, "out", "payment-events").click();
  await expect(middle(page)).toHaveText("Payment Events");
  await expect(middle(page)).toBeFocused();
  expect(await pageAt(page)).toBe("dependencies/payment-events");
  await expect(page).toHaveTitle(/^Dependencies of Payment Events · /);
  // By keyboard on to the next one.
  await name(page, "in", "event-listener").focus();
  await page.keyboard.press("Enter");
  await expect(middle(page)).toHaveText("Event Listener");
  await expect(middle(page)).toBeFocused();
  await page.reload();
  await expect(middle(page)).toHaveText("Event Listener");

  await page.goBack();
  await expect(middle(page)).toHaveText("Payment Events");
  await page.goBack();
  await expect(middle(page)).toHaveText("Payments Service");
  await page.goBack();
  await expect(page.getByTestId("model-page")).toBeVisible();
  await page.goBack();
  await expect(page.locator(".page")).toHaveCount(0);
  await expect(node(page, "payments-service")).toBeVisible();
});

test("the parent goes to the middle too, and the lines of a side open and lead to their diagram", async ({ page }) => {
  await openPage(page, "dependencies/payment-orchestrator");
  const button = lines(page, "out", "mainframe-banking-system");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  const line = page.getByTestId("deps-line-payment-orchestrator--mainframe-banking-system");
  await expect(line).toHaveText("Submits approved payments to");
  await expect(neighbour(page, "out", "mainframe-banking-system").locator(".deps-open li")).toContainText(["MQ"]);
  await line.click();
  await expect(page.locator(".page")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/d\/components-payments-service/);
  await expect(page.getByTestId("edge-panel")).toContainText("Payment Orchestrator → Mainframe Banking System");
  await page.goBack();
  await expect(middle(page)).toHaveText("Payment Orchestrator");
  await expect(name(page, "out", "mainframe-banking-system")).toBeFocused();

  await page.getByTestId("deps-parent").click();
  await expect(middle(page)).toHaveText("Payments Service");
  await expect(middle(page)).toBeFocused();
  // Which part inside it a line ends at.
  await lines(page, "out", "mainframe-banking-system").click();
  await expect(neighbour(page, "out", "mainframe-banking-system").locator(".deps-open li")).toContainText(["via Payment Orchestrator", "via Payment Validator"]);
  await lines(page, "out", "mainframe-banking-system").click();
  await expect(neighbour(page, "out", "mainframe-banking-system").locator(".deps-open")).toHaveCount(0);
});

test("it opens in the diagram from the middle, with the panel open, and the button at its top leads back to the diagram", async ({ page }) => {
  await openDiagram(page, "landscape");
  await page.getByTestId("panel-close").click();
  await openPage(page, "dependencies/record-parser");
  await page.getByTestId("deps-open").click();
  await expect(page.locator(".page")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/d\/components-statement-job/);
  await expect(page.getByTestId("field-name")).toHaveValue("Record Parser");
  await openPage(page, "dependencies/atm");
  await page.getByTestId("dependencies-close").click();
  await expect(page.locator(".page")).toHaveCount(0);
  await expect(page.getByTestId("model-btn")).toBeFocused();
});

test("an element with no line says so on both sides, and what is inside it alone does not count", async ({ page, server }) => {
  await send(server, "POST", "/relationships", { sourceId: "batch-fetcher", destinationId: "record-parser", description: "Hands over" });
  await openPage(page, "dependencies/statement-job");
  await expect(side(page, "in")).toContainText("Nothing uses it.");
  await expect(side(page, "out")).toContainText("It uses nothing.");
  await expect(page.locator(".deps-side li")).toHaveCount(0);
  await openPage(page, "dependencies/batch-fetcher");
  expect([await idsOn(page, "in"), await idsOn(page, "out")]).toEqual([[], ["record-parser"]]);
});

test("an address with an element that is not there, and one with none, say so and lead to the page Model", async ({ page, server }) => {
  for (const [address, title] of [
    ["dependencies/not-there", "This element is not in the version you are looking at"],
    ["dependencies", "No element is chosen"],
  ] as const) {
    await openPage(page, address);
    await expect(page.getByTestId("dependencies-empty")).toContainText(title);
    await expect(page).toHaveTitle(/^Dependencies · Big Bank plc/);
    await page.getByTestId("dependencies-to-model").click();
    await expect(page.getByTestId("model-page")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("dependencies-empty")).toContainText(title);
  }
  // One that another person deletes while it is in the middle.
  await openPage(page, "dependencies/atm");
  await expect(middle(page)).toHaveText("ATM");
  await send(server, "DELETE", "/elements/atm");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("dependencies-empty")).toContainText("This element is not in the version you are looking at");
});

test('it opens from the element panel ("Open as a page") and from the menu of a box, and Back returns to the diagram', async ({ page }) => {
  await openDiagram(page, DIAGRAM);
  await node(page, "database").click();
  await openTab(page, "connections");
  await page.getByTestId("open-dependencies").click();
  await expect(middle(page)).toHaveText("Database");
  expect(await idsOn(page, "in")).toEqual(["security-component"]);
  await page.goBack();
  await expect(page.locator(".page")).toHaveCount(0);
  await node(page, "session-cache").click({ button: "right" });
  await page.getByTestId("ctx-dependencies").click();
  await expect(middle(page)).toHaveText("Session Cache");
  expect(await pageAt(page)).toBe("dependencies/session-cache");
  await page.goBack();
  await expect(page.locator(".page")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#/d/${DIAGRAM}$`));
});

test("a line with an end that is gone is listed under its ID, and cannot be put in the middle", async ({ page, server }) => {
  byHand(server, (_, idx) => (idx.rel("atm--mainframe-banking-system").destinationId = "gone"));
  await page.reload();
  await openPage(page, "dependencies/atm");
  await expect(neighbour(page, "out", "gone")).toContainText("Not in the model");
  await expect(neighbour(page, "out", "gone").getByRole("button")).toHaveCount(1);
});

test("the search finds the page: for the selected element, and with none selected the page says how to choose one", async ({ page }) => {
  const search = async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("dependencies");
    await page.getByTestId("result-page-dependencies").click();
  };
  await openDiagram(page, "landscape");
  await search();
  await expect(page.getByTestId("dependencies-empty")).toContainText("No element is chosen");
  await page.goBack();
  await node(page, "fraud-detection-system").click();
  await search();
  await expect(middle(page)).toHaveText("Fraud Detection System");
});

test("a file edited by hand with a number in place of a description opens the page, as it does the other pages", async ({ page, server }) => {
  byHand(server, (_, idx) => ((idx.el("record-parser") as { description: unknown }).description = 5));
  await page.reload();
  await openPage(page, "dependencies/record-parser");
  await expect(middle(page)).toHaveText("Record Parser");
});

test('shows the first 50 neighbours of a side, and "Show all" gives the focus to the first one that it brings', async ({ page, server }) => {
  byHand(server, (ws) => {
    for (let i = 101; i <= 160; i++) {
      const id = createElement(ws, { kind: "softwareSystem", name: `Shop ${i}` });
      createRelationship(ws, { sourceId: id, destinationId: "database", description: "Reads" });
    }
  });
  await page.reload();
  await openPage(page, "dependencies/database");
  await expect(side(page, "in").locator("h2 .count")).toHaveText("61");
  const items = side(page, "in").locator(":scope > ul > li");
  await expect(items).toHaveCount(50);
  const all = page.getByTestId("deps-in-all");
  await expect(all).toHaveText("Show all 61");
  await all.click();
  await expect(items).toHaveCount(61);
  await expect(all).toHaveCount(0);
  await expect(items.nth(50).locator(".deps-name")).toBeFocused();
  // The next element starts with 50 again.
  await name(page, "in", "shop-101").click();
  await page.goBack();
  await expect(items).toHaveCount(50);
});

test("in a draft it shows the draft's lines", async ({ page, server }) => {
  const { id } = await send(server, "POST", "/drafts", { title: "Later" });
  await send(server, "POST", "/relationships", { sourceId: "atm", destinationId: "sms-gateway", description: "Sends codes" }, { "X-DP-Model": `draft:${id}` });
  await openPage(page, "dependencies/atm", `m=draft:${id}&c=base&`);
  await expect(page.locator(".page-sub")).toHaveText("Draft: Later");
  expect(await idsOn(page, "out")).toEqual(["mainframe-banking-system", "sms-gateway"]);
  await openPage(page, "dependencies/atm");
  await expect(page.locator(".page-sub")).toHaveText("Main model");
  expect(await idsOn(page, "out")).toEqual(["mainframe-banking-system"]);
});

exported("in an exported page it is there too, from the table to a neighbour, a line and back", async ({ page, site }) => {
  const seen = watch(page);
  await openSite(page, site, "#/d/landscape?p=model");
  await page.getByTestId("model-lines-database").click();
  await expect(middle(page)).toHaveText("Database");
  await name(page, "in", "security-component").click();
  await expect(middle(page)).toHaveText("Security Component");
  await expect(middle(page)).toBeFocused();
  await lines(page, "out", "database").click();
  await page.getByTestId("deps-line-security-component--database").click();
  await expect(page.locator(".page")).toHaveCount(0);
  await expect(page.getByTestId("edge-panel")).toContainText("Security Component → Database");
  await page.goBack();
  await expect(middle(page)).toHaveText("Security Component");
  expect([seen.bad, seen.errors]).toEqual([[], []]);
  expect(await page.evaluate(() => (window as unknown as { __DP_EXPORT_MISSES__?: string[] }).__DP_EXPORT_MISSES__ ?? [])).toEqual([]);
});

test.describe("a person whose role hides something", () => {
  test.use({ users: { list: PEOPLE } });

  test("finds no hidden name, and dp says that parts are hidden and not that there is nothing", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server);
    const { context, page } = await openAs(browser, server, "pat");
    const nothingHidden = async () => expect(await page.getByTestId("dependencies-page").innerHTML()).not.toMatch(new RegExp(`${HIDDEN.name}|${HIDDEN.id}`, "i"));

    await openPage(page, "dependencies/payments-controller");
    await expect(page.locator(".page-head")).toContainText("visible parts only");
    await expect(page.getByTestId("deps-hidden")).toHaveText(/connects to parts you cannot see/i);
    expect(await idsOn(page, "out")).toEqual(["payment-orchestrator"]);
    await nothingHidden();
    // Nobody says that there is nothing where something could be hidden.
    await openPage(page, "dependencies/statement-job");
    await expect(side(page, "in")).toContainText("Nothing that you can see uses it.");
    await expect(side(page, "out")).toContainText("It uses nothing that you can see.");
    await expect(page.getByTestId("deps-hidden")).toHaveCount(0);
    // The hidden element itself: the same words as for one that never was.
    await openPage(page, "dependencies/not-there");
    const never = await page.getByTestId("dependencies-page").innerText();
    await openPage(page, `dependencies/${HIDDEN.id}`);
    expect(await page.getByTestId("dependencies-page").innerText()).toBe(never);
    await nothingHidden();
    await context.close();
  });
});

test("at 1024 x 700 nothing is cut off and the page does not scroll sideways, also with the lines of a neighbour open", async ({ page }) => {
  await sizeTo(page, 1024, 700);
  await openPage(page, "dependencies/internet-banking-system");
  await expectInside(page);
  await lines(page, "in", "personal-banking-customer").click();
  await lines(page, "out", "mainframe-banking-system").click();
  await expect(page.locator(".deps-open")).toHaveCount(2);
  await expectInside(page);
});
