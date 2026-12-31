/** The page Model (Wave 38b, MOD-22): ways in and addresses, sorting, search and filters, editing in a cell, what it leads to and Back, who gets no field, the exported page, a person whose role hides something, and a small window. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import type { Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace } from "../../src/core/workspace.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { HIDDEN_NOT_CHECKED } from "../../src/shared/hidingWords.js";
import { largeWorkspace, SIZE_M } from "../unit/largeModel.js";
import { api, callAs, expect, node, openDiagram, plain, ROLE_USERS, sizeTo, test } from "./fixtures.js";
import { openSite, test as exported, watch } from "./exportSite.js";
import { HIDDEN, makePartner, openAs, PEOPLE, tagHidden } from "./hidingHelpers.js";
import { byHand, cell, DIAGRAM, edit, elementOf, expectInside, lineOf, openPage, pageAt, rowIds, send } from "./tablesHelpers.js";

const count = (page: Page) => page.getByTestId("model-count");
const filter = (page: Page, id: string) => page.getByTestId(`model-filter-${id}`);
const sortBy = (page: Page, column: string) => page.getByTestId(`model-sort-${column}`).click();

test.describe("ways in", () => {
  test("the toolbar button opens it, and Back and the button at its top lead to the diagram", async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    const button = page.getByTestId("model-btn");
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await button.click();
    await expect(page.getByTestId("model-page")).toBeVisible();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveTitle("Model · Big Bank plc · designPerspectives");
    expect(await pageAt(page)).toBe("model");
    await expect(page.locator(".page h1")).toBeFocused();
    await page.goBack();
    await expect(page.getByTestId("model-page")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`#/d/${DIAGRAM}$`));
    await expect(page).toHaveTitle("Internet Banking System — containers · Big Bank plc · designPerspectives");
    await button.click();
    await page.getByTestId("model-close").click();
    await expect(page.getByTestId("model-page")).toHaveCount(0);
    await expect(node(page, "api-application")).toBeVisible();
    await expect(button).toBeFocused();
  });

  test("the search finds it", async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("technologies");
    await page.getByTestId("result-page-model").click();
    await expect(page.getByTestId("model-page")).toBeVisible();
    expect(await pageAt(page)).toBe("model");
  });

  test("each tab has an address of its own, by a press, by the keyboard and from a link; Back leads to the diagram from each", async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    await page.getByTestId("model-btn").click();
    const tab = (name: string) => page.getByTestId(`model-tab-${name}`);
    const shows = async (name: string, address: string, rows: number) => {
      await expect(tab(name)).toHaveAttribute("aria-selected", "true");
      expect(await pageAt(page)).toBe(address);
      await expect(page.locator('[role="tab"][aria-selected="true"]')).toHaveCount(1);
      await expect(page.getByTestId("model-table").locator("tbody tr")).toHaveCount(rows);
      await expect(tab(name).locator(".count")).toHaveText(String(rows));
    };
    await shows("elements", "model", 56);
    await tab("lines").click();
    await shows("lines", "model/lines", 58);
    await page.keyboard.press("ArrowRight");
    await expect(tab("technologies")).toBeFocused();
    await shows("technologies", "model/technologies", 32);
    await page.keyboard.press("End");
    await shows("flows", "model/flows", 6);
    await page.keyboard.press("ArrowRight");
    await shows("elements", "model", 56);
    await page.keyboard.press("ArrowLeft");
    await expect(tab("flows")).toBeFocused();
    await page.keyboard.press("Home");
    await shows("elements", "model", 56);
    await tab("technologies").click();
    await page.goBack();
    await expect(page.getByTestId("model-page")).toHaveCount(0);

    await openPage(page, "model/flows");
    await page.reload();
    await shows("flows", "model/flows", 6);
    await openPage(page, "model/nothing");
    await expect(tab("elements")).toHaveAttribute("aria-selected", "true");
  });
});

test.describe("sorting, searching and filtering", () => {
  test("a header sorts one way, the other way, and back to the order of the model", async ({ page, server }) => {
    const { elements } = await api(server, "/state");
    const asTheModel = elements.map((e: { id: string }) => e.id);
    await openPage(page, "model");
    expect(await rowIds(page)).toEqual(asTheModel);
    const head = (column: string) => page.locator(`th.col-${column}[aria-sort]`);
    const texts = (column: string) => page.locator(`[data-testid="model-table"] tbody .col-${column}`).allInnerTexts();

    await sortBy(page, "lines");
    await expect(head("lines")).toHaveAttribute("aria-sort", "descending");
    expect((await rowIds(page)).slice(0, 3)).toEqual(["internet-banking-system", "api-application", "mainframe-banking-system"]);
    const falling = (await texts("lines")).map(Number);
    expect(falling).toEqual([...falling].sort((a, b) => b - a));
    await sortBy(page, "lines");
    await expect(head("lines")).toHaveAttribute("aria-sort", "ascending");
    expect((await texts("lines")).map(Number)).toEqual([...falling].sort((a, b) => a - b));
    await sortBy(page, "lines");
    await expect(page.locator("th[aria-sort]")).toHaveCount(0);
    expect(await rowIds(page)).toEqual(asTheModel);

    // By text: what has none is last both ways.
    await sortBy(page, "inside");
    const up = await texts("inside");
    const [named, bare] = [up.filter((t) => t.trim()), up.filter((t) => !t.trim())];
    expect([named.length, bare.length]).toEqual([41, 15]);
    expect(up).toEqual([...[...named].sort((a, b) => a.localeCompare(b)), ...bare]);
    await sortBy(page, "inside");
    await expect(head("inside")).toHaveAttribute("aria-sort", "descending");
    expect(await texts("inside")).toEqual([...[...named].sort((a, b) => b.localeCompare(a)), ...bare]);
    // Another column starts anew.
    await sortBy(page, "name");
    await expect(head("name")).toHaveAttribute("aria-sort", "ascending");
    await expect(page.locator("th[aria-sort]")).toHaveCount(1);
    expect((await rowIds(page))[0]).toBe("account-enricher");
  });

  test("the search looks in the name, the description, the technology, the owner and what it is inside, and says how many there are", async ({ page }) => {
    await openPage(page, "model");
    await expect(count(page)).toHaveText("56 elements");
    const search = page.getByTestId("model-search");
    for (const [words, rows] of [
      ["pdf rend", ["pdf-renderer"]],
      ["  XAMARIN ", ["mobile-app"]],
      ["branch and atm", ["atm"]],
      ["pipeline worker", ["pipeline-worker", "event-consumer", "pii-masker", "warehouse-loader"]],
    ] as const) {
      await search.fill(words);
      await expect(count(page)).toHaveText(`${rows.length} of 56 elements`);
      expect(await rowIds(page)).toEqual(rows);
    }
    await search.fill("no such thing");
    await expect(count(page)).toHaveText("0 of 56 elements");
    await expect(page.locator("#model-panel")).toContainText("Nothing matches “no such thing”.");
    await search.fill("");
    await expect(count(page)).toHaveText("56 elements");
    // The lines: by their label and by both ends.
    await page.getByTestId("model-tab-lines").click();
    await search.fill("sms gateway");
    await expect(count(page)).toHaveText("2 of 58 lines");
    expect(await rowIds(page)).toEqual(["channel-router--sms-gateway", "sms-gateway--personal-banking-customer"]);
    // The flows: by the names of what they pass.
    await page.getByTestId("model-tab-flows").click();
    await search.fill("data warehouse");
    expect(await rowIds(page)).toEqual(["flow-publish-usage-event"]);
  });

  test("a filter says how many rows it keeps, two together keep what both keep, and one that finds nothing is not offered", async ({ page, server }) => {
    for (const id of ["atm", "database"]) await send(server, "PATCH", `/elements/${id}`, { description: "" });
    await openPage(page, "model");
    await expect(page.locator(".model-filters button")).toHaveText(["No description 2", "No code path 14", "In no flow 28"]);
    await filter(page, "description").click();
    await expect(filter(page, "description")).toHaveAttribute("aria-pressed", "true");
    await expect(count(page)).toHaveText("2 of 56 elements");
    expect((await rowIds(page)).sort()).toEqual(["atm", "database"]);
    await filter(page, "code").click();
    expect(await rowIds(page)).toEqual(["database"]);
    await filter(page, "flow").click();
    await expect(count(page)).toHaveText("0 of 56 elements");
    await expect(page.locator("#model-panel")).toContainText("No element is left.");
    for (const id of ["code", "flow", "description"]) await filter(page, id).click();
    await expect(count(page)).toHaveText("56 elements");
    await page.getByTestId("model-tab-lines").click();
    await expect(page.locator(".model-filters button")).toHaveText(["In no flow 34"]);
  });

  test("another tab and back changes nothing; the button of the page opens it anew", async ({ page }) => {
    await openPage(page, "model");
    await page.getByTestId("model-search").fill("service");
    await filter(page, "flow").click();
    await sortBy(page, "name");
    const before = await rowIds(page);
    expect(before.length).toBeGreaterThan(1);
    await page.getByTestId("model-tab-flows").click();
    await expect(page.getByTestId("model-search")).toHaveValue("");
    await page.getByTestId("model-tab-elements").click();
    await expect(page.getByTestId("model-search")).toHaveValue("service");
    await expect(filter(page, "flow")).toHaveAttribute("aria-pressed", "true");
    expect(await rowIds(page)).toEqual(before);
    await page.getByTestId("model-close").click();
    await page.getByTestId("model-btn").click();
    await expect(page.getByTestId("model-search")).toHaveValue("");
    await expect(count(page)).toHaveText("56 elements");
  });

  test("a technology leads to the elements or the lines that have it, and its filter can be taken away", async ({ page, server }) => {
    await openPage(page, "model/technologies");
    expect((await rowIds(page)).slice(0, 3)).toEqual(["TypeScript", "JSON/HTTPS", "Kafka"]);
    await page.getByTestId("model-elements-with-Kafka").click();
    const chip = page.getByTestId("model-technology");
    await expect(chip).toBeFocused();
    await expect(chip).toHaveText(/Technology: Kafka/);
    expect(await pageAt(page)).toBe("model");
    expect(await rowIds(page)).toEqual(["payment-events", "event-stream"]);
    await chip.click();
    await expect(page.getByTestId("model-search")).toBeFocused();
    await expect(chip).toHaveCount(0);
    await expect(count(page)).toHaveText("56 elements");

    await page.goBack();
    await page.getByTestId("model-lines-with-Kafka").click();
    expect(await pageAt(page)).toBe("model/lines");
    const { relationships } = await api(server, "/state");
    expect(await rowIds(page)).toEqual(relationships.filter((r: { technologies: string[] }) => r.technologies.includes("Kafka")).map((r: { id: string }) => r.id));
    // A technology that only lines have: its name leads to them.
    await page.goBack();
    await expect(page.getByTestId("model-tab-technologies")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("model-row-SFTP").getByRole("button", { name: "SFTP", exact: true }).click();
    expect(await rowIds(page)).toEqual(["mainframe-banking-system--statement-store"]);
  });
});

/** Escape, a save by Enter and the other keys leave the focus on the cell. */
const expectText = async (page: Page, column: string, id: string, text: string): Promise<void> => {
  await expect(page.getByTestId(`model-${column}-${id}-field`)).toHaveCount(0);
  await expect(cell(page, column, id)).toHaveText(new RegExp(`: ${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
};

test.describe("editing in a cell", () => {
  test("a name: Enter saves it, Escape brings the old one back, and both leave the focus on the pencil", async ({ page, server }) => {
    await openPage(page, "model");
    const pencil = cell(page, "name", "atm");
    await expect(pencil).toHaveAccessibleName("Edit name of ATM");
    const field = await edit(page, "name", "atm");
    // The whole name is selected: what is typed takes its place.
    await page.keyboard.type("Cash Machine");
    await expect(field).toHaveValue("Cash Machine");
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(pencil).toBeFocused();
    await expect(page.getByTestId("model-page")).toBeVisible();
    await expect(page.getByTestId("model-open-atm")).toHaveText("ATM");
    expect((await elementOf(server, "atm")).name).toBe("ATM");

    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
    await page.keyboard.type("Cash Machine");
    await page.keyboard.press("Enter");
    await expect(field).toHaveCount(0);
    await expect(pencil).toBeFocused();
    await expect(page.getByTestId("model-open-atm")).toHaveText("Cash Machine");
    await expect(pencil).toHaveAccessibleName("Edit name of Cash Machine");
    await expect.poll(async () => (await elementOf(server, "atm")).name).toBe("Cash Machine");
    // What it is inside is named by it too, in the rows of its parts.
    await (await edit(page, "name", "statement-job")).fill("Night Job");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("model-row-pdf-renderer").locator(".col-inside")).toHaveText("Night Job");
  });

  test("a description: Shift+Enter starts a new line, Enter saves, and an empty one is said to be not set", async ({ page, server }) => {
    await openPage(page, "model");
    const field = await edit(page, "description", "atm");
    await field.fill("Gives cash.");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("Day and night.");
    await expect(field).toHaveValue("Gives cash.\nDay and night.");
    await page.keyboard.press("Enter");
    await expect(field).toHaveCount(0);
    await expect(cell(page, "description", "atm")).toBeFocused();
    await expect.poll(async () => (await elementOf(server, "atm")).description).toBe("Gives cash.\nDay and night.");
    // It opens with the cursor at the end of the text.
    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
    await page.keyboard.type(" Always.");
    await page.keyboard.press("Tab");
    await expect.poll(async () => (await elementOf(server, "atm")).description).toBe("Gives cash.\nDay and night. Always.");
    await (await edit(page, "description", "atm")).fill("");
    await page.keyboard.press("Enter");
    await expectText(page, "description", "atm", "—not set");
    await expect.poll(async () => (await elementOf(server, "atm")).description).toBe("");
  });

  test("Tab saves and goes on to the next cell, and Shift+Tab to the one before", async ({ page, server }) => {
    await openPage(page, "model");
    await (await edit(page, "owner", "atm")).fill("Cash team");
    await page.keyboard.press("Tab");
    await expect(cell(page, "description", "atm")).toBeFocused();
    await expectText(page, "owner", "atm", "Cash team");
    await expect.poll(async () => (await elementOf(server, "atm")).owner).toBe("Cash team");
    await (await edit(page, "description", "atm")).fill("Gives cash.");
    await page.keyboard.press("Shift+Tab");
    await expect(cell(page, "owner", "atm")).toBeFocused();
    await expect.poll(async () => (await elementOf(server, "atm")).description).toBe("Gives cash.");
  });

  test("a press elsewhere saves, and what was pressed gets the press, also when it moves up as the field goes", async ({ page, server }) => {
    await openPage(page, "model");
    // This field makes its row higher than the text does: the rows below move when it goes.
    const pencil = cell(page, "name", "sign-in-controller");
    const at = async () => (await pencil.boundingBox())!.y;
    const before = await at();
    await edit(page, "technology", "api-application");
    expect((await at()) - before).toBeGreaterThan(20);
    await pencil.click();
    await expect(page.getByTestId("model-technology-api-application-field")).toHaveCount(0);
    await expect(page.getByTestId("model-name-sign-in-controller-field")).toBeFocused();
    await page.keyboard.press("Escape");

    await (await edit(page, "owner", "back-office-staff")).fill("Back office");
    await filter(page, "code").click();
    await expect(filter(page, "code")).toHaveAttribute("aria-pressed", "true");
    await expect(count(page)).toHaveText("14 of 56 elements");
    await expect.poll(async () => (await elementOf(server, "back-office-staff")).owner).toBe("Back office");
    await (await edit(page, "owner", "database")).fill("Data team");
    await sortBy(page, "name");
    await expect(page.locator("thead th.col-name")).toHaveAttribute("aria-sort", "ascending");
    await expect.poll(async () => (await elementOf(server, "database")).owner).toBe("Data team");
  });

  test("a press elsewhere is not lost when it adds a technology that was half typed, and the row grows by that", async ({ page, server }) => {
    await openPage(page, "model");
    await edit(page, "technology", "api-application");
    await page.keyboard.type("Kotlin");
    await cell(page, "name", "sign-in-controller").click();
    await expect.poll(async () => (await elementOf(server, "api-application")).technologies).toContain("Kotlin");
    await expect(page.getByTestId("model-technology-api-application-field")).toHaveCount(0);
    await expect(page.getByTestId("model-name-sign-in-controller-field")).toBeFocused();
  });

  test("a technology is a list of tags: Enter adds what is typed, Enter with nothing typed is the end, Escape drops only what is half typed", async ({ page, server }) => {
    await openPage(page, "model");
    const technologies = async () => (await elementOf(server, "database")).technologies;
    await expect(cell(page, "technology", "atm"), "a software system has none").toHaveCount(0);
    const field = await edit(page, "technology", "database");
    await page.keyboard.type("PL/SQL");
    await page.keyboard.press("Enter");
    await expect.poll(technologies).toEqual(["Oracle Database Schema", "PL/SQL"]);
    await expect(field).toBeFocused();
    await page.keyboard.type("half");
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(cell(page, "technology", "database")).toBeFocused();
    await expectText(page, "technology", "database", "Oracle Database Schema, PL/SQL");
    await expect(page.getByTestId("model-page")).toBeVisible();

    await edit(page, "technology", "database");
    await page.getByTestId("model-technology-database-field").getByRole("button").first().click();
    await expect.poll(technologies).toEqual(["PL/SQL"]);
    await expect(field, "the field stays open").toBeVisible();
    await field.focus();
    await page.keyboard.press("Enter");
    await expect(cell(page, "technology", "database")).toBeFocused();
    await expectText(page, "technology", "database", "PL/SQL");
    expect(await technologies()).toEqual(["PL/SQL"]);
  });

  test("a technology that is half typed is added by Tab and by a press elsewhere", async ({ page, server }) => {
    await openPage(page, "model");
    await edit(page, "technology", "database");
    await page.keyboard.type("PL/SQL");
    await page.keyboard.press("Tab");
    await expect(cell(page, "owner", "database")).toBeFocused();
    await expectText(page, "technology", "database", "Oracle Database Schema, PL/SQL");
    await edit(page, "technology", "mobile-app");
    await page.keyboard.type("SQLite");
    await cell(page, "owner", "web-application").click();
    await expect(page.getByTestId("model-owner-web-application-field")).toBeFocused();
    await expectText(page, "technology", "mobile-app", "Xamarin, SQLite");
    await expect.poll(async () => (await elementOf(server, "database")).technologies).toEqual(["Oracle Database Schema", "PL/SQL"]);
    await expect.poll(async () => (await elementOf(server, "mobile-app")).technologies).toEqual(["Xamarin", "SQLite"]);
  });

  test("an owner is taken over until the element has its own, and again once that is taken away", async ({ page, server }) => {
    await openPage(page, "model");
    await expectText(page, "owner", "event-consumer", "Data team from Analytics Platform");
    const field = await edit(page, "owner", "event-consumer");
    await expect(field).toHaveValue("");
    await expect(field).toHaveAttribute("placeholder", "Data team");
    await field.fill("Privacy team");
    await page.keyboard.press("Enter");
    await expectText(page, "owner", "event-consumer", "Privacy team");
    // Its parent gets another owner: the other parts take that over, and this one keeps its own.
    await (await edit(page, "owner", "analytics-platform")).fill("Insights");
    await page.keyboard.press("Enter");
    await expectText(page, "owner", "pii-masker", "Insights from Analytics Platform");
    await expectText(page, "owner", "event-consumer", "Privacy team");
    await (await edit(page, "owner", "event-consumer")).fill("");
    await page.keyboard.press("Enter");
    await expectText(page, "owner", "event-consumer", "Insights from Analytics Platform");
    await expect.poll(async () => (await elementOf(server, "event-consumer")).owner).toBe("");
  });

  test("a line's label and technology", async ({ page, server }) => {
    const id = "security-component--database";
    await openPage(page, "model/lines");
    await expect(cell(page, "label", id)).toHaveAccessibleName('Edit label of the line "Reads from and writes to" from Security Component to Database');
    await (await edit(page, "label", id)).fill("Looks up people in");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId(`model-open-${id}`)).toHaveText("Looks up people in");
    await expect(cell(page, "label", id)).toBeFocused();
    await expect.poll(async () => (await lineOf(server, id)).description).toBe("Looks up people in");
    await edit(page, "technology", id);
    await page.keyboard.type("TLS");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expectText(page, "technology", id, "SQL/TCP, TLS");
    await expect(cell(page, "technology", id)).toBeFocused();
    await expect.poll(async () => (await lineOf(server, id)).technologies).toEqual(["SQL/TCP", "TLS"]);
    await (await edit(page, "label", id)).fill("");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId(`model-open-${id}`)).toHaveText("No label");
    await expect(filter(page, "label")).toHaveText("No label 1");
  });

  test("the row that was changed stays where it is, though the sort and the filter would move it", async ({ page, server }) => {
    for (const id of ["atm", "sms-gateway", "database"]) await send(server, "PATCH", `/elements/${id}`, { description: "" });
    await openPage(page, "model");
    await sortBy(page, "name");
    await filter(page, "description").click();
    await expect.poll(() => rowIds(page)).toEqual(["atm", "database", "sms-gateway"]);
    await (await edit(page, "description", "database")).fill("Holds the accounts.");
    await page.keyboard.press("Enter");
    // The filter counts one less, and the row is still there with the focus in it.
    await expect(filter(page, "description")).toHaveText("No description 2");
    await expect(cell(page, "description", "database")).toBeFocused();
    expect(await rowIds(page)).toEqual(["atm", "database", "sms-gateway"]);
    await (await edit(page, "name", "atm")).fill("Zebra");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("model-open-atm")).toHaveText("Zebra");
    await expect.poll(async () => (await elementOf(server, "atm")).name).toBe("Zebra");
    expect(await rowIds(page)).toEqual(["atm", "database", "sms-gateway"]);
    // Sorted again, it goes where it belongs, and what the filter does not keep any more is gone.
    await sortBy(page, "name");
    await expect.poll(() => rowIds(page)).toEqual(["atm", "sms-gateway"]);
    await expect(count(page)).toHaveText("2 of 56 elements");
  });

  test("a header pressed right after typing sorts by what was typed", async ({ page, server }) => {
    await openPage(page, "model");
    await (await edit(page, "name", "atm")).fill("Zebra");
    // The press leaves the field, which saves it, and then sorts.
    await sortBy(page, "name");
    await expect.poll(async () => (await elementOf(server, "atm")).name).toBe("Zebra");
    await expect(page.getByTestId("model-open-atm")).toHaveText("Zebra");
    await expect(page.locator("thead th.col-name")).toHaveAttribute("aria-sort", "ascending");
    await expect.poll(async () => (await rowIds(page)).at(-1)).toBe("atm");
  });

  test("a filter pressed right after typing goes by what was typed", async ({ page, server }) => {
    for (const id of ["atm", "database"]) await send(server, "PATCH", `/elements/${id}`, { description: "" });
    await openPage(page, "model");
    await (await edit(page, "description", "database")).fill("Holds the accounts.");
    await filter(page, "description").click();
    await expect.poll(async () => (await elementOf(server, "database")).description).toBe("Holds the accounts.");
    await expect(filter(page, "description")).toHaveText("No description 1");
    await expect.poll(() => rowIds(page)).toEqual(["atm"]);
  });

  test("what another person changes while a field is open waits until it is left, and then the row, the focus and what was typed are kept", async ({ page, server }) => {
    await openPage(page, "model");
    const before = await rowIds(page);
    const field = await edit(page, "description", "atm");
    await field.fill("Gives cash, half");
    await send(server, "PATCH", "/elements/database", { name: "Accounts" });
    await send(server, "POST", "/elements", { kind: "person", name: "Auditor" });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.keyboard.type(" typed");
    await expect(field).toHaveValue("Gives cash, half typed");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("model-open-database")).toHaveText("Accounts");
    // The model lists people first; a row that is new since the table was sorted is at the end.
    expect(await rowIds(page)).toEqual([...before, "auditor"]);
    await expect(cell(page, "description", "atm")).toBeFocused();
    await expect.poll(async () => (await elementOf(server, "atm")).description).toBe("Gives cash, half typed");
  });

  test("a filter that reaches 0 stays while the page is open", async ({ page, server }) => {
    await send(server, "PATCH", "/elements/atm", { description: "" });
    await openPage(page, "model");
    await filter(page, "description").click();
    await (await edit(page, "description", "atm")).fill("Gives cash.");
    await page.keyboard.press("Enter");
    await expect(filter(page, "description")).toHaveText("No description 0");
    expect(await rowIds(page)).toEqual(["atm"]);
    await filter(page, "description").click();
    await expect(count(page)).toHaveText("56 elements");
    await page.getByTestId("model-close").click();
    await page.getByTestId("model-btn").click();
    await expect(count(page)).toHaveText("56 elements");
    await expect(filter(page, "description")).toHaveCount(0);
  });

  test("a box that gets another ID keeps its row and the focus: undo takes back the first name of a new box, and with it the ID made from that", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    await page.getByTestId("add-container").click();
    await page.getByTestId("inline-name").fill("Archive");
    await page.getByTestId("inline-name").press("Enter");
    await expect(node(page, "archive")).toBeVisible();
    await page.getByTestId("model-btn").click();
    await sortBy(page, "name");
    const before = await rowIds(page);
    await cell(page, "owner", "archive").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByTestId("model-open-new-container")).toHaveText("New container");
    expect(await rowIds(page)).toEqual(before.map((id) => (id === "archive" ? "new-container" : id)));
    await expect(cell(page, "owner", "new-container")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(page.getByTestId("model-open-archive")).toHaveText("Archive");
    expect(await rowIds(page)).toEqual(before);
    await expect(cell(page, "owner", "archive")).toBeFocused();
    expect((await elementOf(server, "archive")).name).toBe("Archive");
  });

  test("undone twice, the box added last goes, and the one deleted before it comes back at the end, where the filter keeps it", async ({ page, server }) => {
    await send(server, "DELETE", "/elements/back-office-staff");
    await send(server, "POST", "/elements", { kind: "person", name: "Bank Auditor" });
    await openPage(page, "model");
    await sortBy(page, "name");
    await filter(page, "description").click();
    await expect.poll(() => rowIds(page)).toEqual(["bank-auditor"]);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(count(page)).toHaveText("0 of 55 elements");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByTestId("model-tab-elements").locator(".count")).toHaveText("56");
    // It has a description.
    await expect(filter(page, "description")).toHaveText("No description 0");
    expect(await rowIds(page)).toEqual([]);
  });

  test("undo takes the change of a cell back, and redo makes it again", async ({ page, server }) => {
    await openPage(page, "model");
    const was = (await elementOf(server, "atm")).description;
    await (await edit(page, "description", "atm")).fill("Gives cash.");
    await page.keyboard.press("Enter");
    await expectText(page, "description", "atm", "Gives cash.");
    await expect.poll(async () => (await elementOf(server, "atm")).description).toBe("Gives cash.");
    await page.keyboard.press("ControlOrMeta+z");
    await expectText(page, "description", "atm", was);
    await expect.poll(async () => (await elementOf(server, "atm")).description).toBe(was);
    await expect(cell(page, "description", "atm")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expectText(page, "description", "atm", "Gives cash.");
  });

  test("a name that is taken, and an empty one, are refused: dP says why and the old name stands", async ({ page, server }) => {
    await openPage(page, "model");
    for (const [typed, why] of [
      ["E-mail System", 'The name "E-mail System" is already used here.'],
      ["  ", "Name cannot be empty."],
    ] as const) {
      await (await edit(page, "name", "atm")).fill(typed);
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("error")).toContainText(why);
      await expect(page.getByTestId("model-open-atm")).toHaveText("ATM");
      expect((await elementOf(server, "atm")).name).toBe("ATM");
    }
  });

  test("a save that the server refuses brings the old text back, and what was typed can be copied from the message", async ({ page }) => {
    await openPage(page, "model");
    await page.route("**/api/elements/**", (r) => r.fulfill({ status: 422, json: { detail: "Not now: somebody else is saving." } }));
    const was = await cell(page, "description", "atm").innerText();
    await (await edit(page, "description", "atm")).fill("Gives cash.");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("error")).toContainText("somebody else is saving");
    await expect(page.getByTestId("error").getByRole("button", { name: "Copy what you typed" })).toBeVisible();
    await expect.poll(() => cell(page, "description", "atm").innerText()).toBe(was);
  });

  test("Ctrl/Cmd+S saves what is typed, and the field stays open with the focus in it", async ({ page, server }) => {
    await openPage(page, "model");
    const field = await edit(page, "description", "atm");
    await field.fill("Gives cash");
    await page.keyboard.press("ControlOrMeta+s");
    await expect.poll(async () => (await elementOf(server, "atm")).description).toBe("Gives cash");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("Gives cash");
    await page.keyboard.type(" day and night");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await elementOf(server, "atm")).description).toBe("Gives cash day and night");
    await expect(cell(page, "description", "atm")).toBeFocused();
  });

  test("text that is half typed when Back is pressed is saved, as in the element panel", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    await page.getByTestId("model-btn").click();
    await (await edit(page, "description", "atm")).fill("Gives cash");
    await page.evaluate(() => window.history.back());
    await expect(page.getByTestId("model-page")).toHaveCount(0);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    await expect.poll(async () => (await elementOf(server, "atm")).description).toBe("Gives cash");
  });
});

test.describe("a version", () => {
  test("in a draft an edit is a change of the draft, and the filter keeps what was changed there", async ({ page, server }) => {
    const { id } = await send(server, "POST", "/drafts", { title: "Later" });
    const inDraft = { "X-DP-Model": `draft:${id}` };
    await openPage(page, "model", `m=draft:${id}&c=base&`);
    await expect(page.locator(".page-sub")).toHaveText("Draft: Later");
    await expect(filter(page, "changed")).toHaveCount(0);
    await (await edit(page, "description", "atm")).fill("Gives cash.");
    await page.keyboard.press("Enter");
    await expect(filter(page, "changed")).toHaveText("Changed in this draft 1");
    await expect(cell(page, "description", "atm")).toBeFocused();
    expect((await elementOf(server, "atm")).description).not.toBe("Gives cash.");
    const state = await (await fetch(`${server.url}api/state`, { headers: inDraft })).json();
    expect(state.elements.find((e: { id: string }) => e.id === "atm").description).toBe("Gives cash.");
    // Something added and something deleted: only what is there has a row.
    await send(server, "POST", "/elements", { kind: "person", name: "Auditor" }, inDraft);
    await send(server, "DELETE", "/elements/back-office-staff", undefined, inDraft);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await (await edit(page, "owner", "sms-gateway")).fill("Messages team");
    await page.keyboard.press("Enter");
    await expect(filter(page, "changed")).toHaveText("Changed in this draft 3");
    await filter(page, "changed").click();
    await expect.poll(async () => (await rowIds(page)).sort()).toEqual(["atm", "auditor", "sms-gateway"]);
    // The lines have a filter of their own: the one of the person who is gone has no row.
    await page.getByTestId("model-tab-lines").click();
    await expect(filter(page, "changed")).toHaveCount(0);
  });

  test("a version from git is read and not written, and says what it is compared with", async ({ page, server }) => {
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: server.root, stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "first");
    const was = (await elementOf(server, "atm")).description;
    await send(server, "PATCH", "/elements/atm", { description: "Changed since" });
    await openPage(page, "model", "m=ref:main&c=main&");
    await expect(page.getByTestId("model-row-atm").locator(".col-description")).toHaveText(was);
    await expectNoField(page);
    await expect(filter(page, "changed")).toHaveText("Changed, compared with the main model 1");
    await openPage(page, "model", "c=ref:main&");
    await expect(cell(page, "description", "atm")).toHaveText(/Changed since$/);
    await expect(filter(page, "changed")).toHaveText(/^Changed, compared with Git: main \([0-9a-f]{7}\) 1$/);
    await filter(page, "changed").click();
    await expect.poll(() => rowIds(page)).toEqual(["atm"]);
  });
});

/** No cell of the elements and of the lines can be edited, and what they hold is there as text. */
async function expectNoField(page: Page): Promise<void> {
  const panel = page.locator("#model-panel");
  for (const tab of ["lines", "elements"]) {
    await page.getByTestId(`model-tab-${tab}`).click();
    await expect(page.getByTestId("model-table").locator("tbody tr").first()).toBeVisible();
    await expect(panel.locator(".cell-pencil, .cell-text, .cell-field")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: /^Edit / })).toHaveCount(0);
  }
  await expect(page.getByTestId("model-row-database").locator(".col-technology")).toHaveText("Oracle Database Schema");
  await expect(page.getByTestId("model-row-pii-masker").locator(".col-owner")).toHaveText("Data team from Analytics Platform");
}

test.describe("who gets no field", () => {
  test.describe("a read-only server", () => {
    test.use({ readOnly: true });
    test("shows the tables as text, with what they lead to", async ({ page }) => {
      await openPage(page, "model");
      await expectNoField(page);
      await sortBy(page, "name");
      await page.getByTestId("model-open-atm").click();
      await expect(page.getByTestId("model-page")).toHaveCount(0);
      await expect(page.getByTestId("object-panel")).toBeVisible();
    });
  });

  test.describe("signed in", () => {
    test.use({ users: { list: ROLE_USERS } });
    test("a person without the permission to edit reads the tables, and one with it edits", async ({ browser, server }) => {
      const me = async (name: string): Promise<string[]> => (await callAs(server, name, "GET", "/state")).json.permissions;
      expect(await me("viewer")).not.toContain("edit");
      expect(await me("architect")).toContain("edit");
      const reader = await openAs(browser, server, "viewer");
      await openPage(reader.page, "model");
      await expectNoField(reader.page);
      const editor = await openAs(browser, server, "architect");
      await openPage(editor.page, "model");
      await (await edit(editor.page, "owner", "atm")).fill("Cash team");
      await editor.page.keyboard.press("Enter");
      await expect.poll(async () => (await callAs(server, "architect", "GET", "/state")).json.elements.find((e: { id: string }) => e.id === "atm").owner).toBe("Cash team");
      await reader.context.close();
      await editor.context.close();
    });
  });
});

test.describe("what it leads to", () => {
  test("a name leads to the box on its diagram with the panel open, and Back to the page as it was, with the focus on the row", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.getByTestId("panel-close").click();
    await expect(page.getByTestId("panel-open")).toBeVisible();
    await page.getByTestId("model-btn").click();
    await page.getByTestId("model-tab-lines").click();
    await page.getByTestId("model-tab-elements").click();
    await page.getByTestId("model-search").fill("c");
    await sortBy(page, "lines");
    await filter(page, "flow").click();
    const before = await rowIds(page);
    expect(before).toContain("fee-calculator");
    await page.getByTestId("model-open-fee-calculator").click();
    await expect(page.getByTestId("model-page")).toHaveCount(0);
    await expect(page).toHaveURL(/#\/d\/components-statement-job/);
    await expect(node(page, "fee-calculator")).toHaveClass(/selected/);
    await expect(page.getByTestId("object-panel")).toBeVisible();
    await expect(page.getByTestId("field-name")).toHaveValue("Fee Calculator");

    await page.goBack();
    await expect(page.getByTestId("model-page")).toBeVisible();
    await expect(page.getByTestId("model-tab-elements")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("model-search")).toHaveValue("c");
    await expect(filter(page, "flow")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("thead th.col-lines")).toHaveAttribute("aria-sort", "descending");
    expect(await rowIds(page)).toEqual(before);
    await expect(page.getByTestId("model-open-fee-calculator")).toBeFocused();
    await expect(page.getByTestId("model-row-fee-calculator")).toBeInViewport();
  });

  test("a line's label leads to the line on its diagram, and Back to the lines", async ({ page }) => {
    await openPage(page, "model/lines");
    await page.getByTestId("model-search").fill("risk score");
    await page.getByTestId("model-open-fraud-check-client--fraud-detection-system").click();
    await expect(page.getByTestId("model-page")).toHaveCount(0);
    await expect(page).toHaveURL(/#\/d\/components-payments-service/);
    await expect(page.getByTestId("edge-panel")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("model-tab-lines")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("model-search")).toHaveValue("risk score");
    await expect(page.getByTestId("model-open-fraud-check-client--fraud-detection-system")).toBeFocused();
  });

  test("a flow opens from its title", async ({ page }) => {
    await openPage(page, "model/flows");
    await page.getByTestId("model-row-flow-sign-in").getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByTestId("model-page")).toHaveCount(0);
    await expect(page).toHaveURL(/#\/d\/flow-sign-in/);
  });
});

test.describe("a large model", () => {
  test.use({ project: "empty" });
  test('shows the first 100 rows, and "Show all" gives the focus to the first one that it brings', async ({ page, server }) => {
    atomicWrite(`${server.root}/architecture/workspace.json`, dumpWorkspace(largeWorkspace(SIZE_M)));
    await page.goto(server.url);
    const total = (await api(server, "/state")).elements.length as number;
    expect(total).toBeGreaterThan(300);
    await page.getByTestId("model-btn").click();
    await sortBy(page, "name");
    const rows = page.getByTestId("model-table").locator("tbody tr");
    await expect(rows).toHaveCount(100);
    await expect(count(page)).toHaveText(`${total} elements`);
    const all = page.getByTestId("model-all");
    await expect(all).toHaveText(`Show all ${total}`);
    await all.click();
    await expect(rows).toHaveCount(total);
    await expect(all).toHaveCount(0);
    await expect(rows.nth(100).locator("th button").first()).toBeFocused();
    // Shown all, it stays so for another sort, and for another tab and back.
    await sortBy(page, "name");
    await expect(rows).toHaveCount(total);
    await page.getByTestId("model-tab-lines").click();
    await expect(rows).toHaveCount(100);
    await page.getByTestId("model-tab-elements").click();
    await expect(rows).toHaveCount(total);
  });
});

test("a file edited by hand with a number in place of a description opens the tables, as it does the other pages", async ({ page, server }) => {
  byHand(server, (_, idx) => {
    (idx.el("pdf-renderer") as { description: unknown }).description = 5;
    (idx.rel("payment-orchestrator--payment-validator") as { description: unknown }).description = 7;
  });
  await page.reload();
  await openPage(page, "model");
  await expect(cell(page, "description", "pdf-renderer")).toHaveText(/5$/);
  await page.getByTestId("model-search").fill("pdf renderer");
  await expect.poll(() => rowIds(page)).toEqual(["pdf-renderer"]);
  await page.getByTestId("model-tab-lines").click();
  await expect(page.getByTestId("model-open-payment-orchestrator--payment-validator")).toHaveText("7");
});

// ------------------------------------------------------------------ the exported page, the shared catalog, a person who sees a part, a small window

exported("in an exported page every table is there as text, sorted, searched and filtered as in the app, and leads to the diagrams", async ({ page, site }) => {
  const seen = watch(page);
  await openSite(page, site, "#/d/landscape?p=model");
  await expect(page.getByTestId("model-page")).toBeVisible();
  await expectNoField(page);
  await expect(count(page)).toHaveText("56 elements");
  await filter(page, "code").click();
  await expect(count(page)).toHaveText("14 of 56 elements");
  await sortBy(page, "lines");
  await expect.poll(async () => (await rowIds(page))[0]).toBe("api-application");
  await page.getByTestId("model-open-database").click();
  await expect(page.getByTestId("model-page")).toHaveCount(0);
  await expect(node(page, "database")).toBeVisible();
  await expect(page.getByTestId("object-panel")).toContainText("Database");
  await page.goBack();
  await expect(page.getByTestId("model-open-database")).toBeFocused();
  for (const [tab, rows] of [
    ["lines", 58],
    ["technologies", 32],
    ["flows", 6],
  ] as const) {
    await page.getByTestId(`model-tab-${tab}`).click();
    await expect(page.getByTestId("model-table").locator("tbody tr")).toHaveCount(rows);
  }
  expect([seen.bad, seen.errors]).toEqual([[], []]);
  expect(await page.evaluate(() => (window as unknown as { __DP_EXPORT_MISSES__?: string[] }).__DP_EXPORT_MISSES__ ?? [])).toEqual([]);
});

const inHub = plain.extend<{ hub: string }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-hub-"));
    copyDemoHub(root);
    const { app } = createHubApp(root, { keys: fixedKey("e2e-test-key") });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    await use(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/`);
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  },
});

inHub("in a hub, what a copy takes from the shared catalog is text, and its owner is the project's own", async ({ page, hub }) => {
  const copy = "identity-provider";
  await page.goto(`${hub}#/d/landscape?pr=payments&p=model`);
  await expect(page.getByTestId(`model-row-${copy}`)).toBeVisible();
  for (const column of ["name", "description", "technology"]) await expect(cell(page, column, copy), column).toHaveCount(0);
  await expect(page.getByTestId(`model-row-${copy}`).locator(".col-description")).toHaveText(/\w/);
  await (await edit(page, "owner", copy)).fill("Our own team");
  await page.keyboard.press("Enter");
  await expect(cell(page, "owner", copy)).toHaveText(/Our own team$/);
  // What is the project's own has every field.
  const own = page.locator('[data-testid^="model-name-"]').first();
  await expect(own).toBeVisible();
  // The catalog itself: no box is looked at for a line, and the page says why.
  await page.goto(`${hub}#/d/landscape?pr=catalog&p=model`);
  await expect(page.getByTestId("model-note")).toHaveText("The shared catalog lists parts on their own, and the projects draw the lines, so no box was checked for one.");
  await expect(filter(page, "line")).toHaveCount(0);
});

test.describe("a person whose role hides something", () => {
  test.use({ users: { list: PEOPLE } });

  test('finds no hidden name on any tab, "visible parts only", and a sentence in place of the filters that dP cannot answer', async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server);
    const all = await openAs(browser, server, "architect");
    await openPage(all.page, "model");
    await expect(count(all.page)).toHaveText("56 elements");
    await expect(all.page.getByTestId("model-note")).toHaveCount(0);
    await expect(filter(all.page, "flow")).toBeVisible();
    const lines = async (page: Page, id: string) => Number(await page.getByTestId(`model-lines-${id}`).innerText());
    const [before, itsLines] = [await lines(all.page, "api-application"), await lines(all.page, HIDDEN.id)];
    expect(itsLines).toBe(2);
    await all.context.close();

    const { context, page } = await openAs(browser, server, "pat");
    await openPage(page, "model");
    await expect(page.locator(".page-head")).toContainText("visible parts only");
    await expect(count(page)).toHaveText("55 elements");
    // One of the lines of the API goes to what is hidden.
    expect(await lines(page, "api-application")).toBe(before - 1);
    for (const tab of ["elements", "lines", "technologies", "flows"]) {
      await page.getByTestId(`model-tab-${tab}`).click();
      await expect(page.getByTestId("model-table").locator("tbody tr").first()).toBeVisible();
      const html = await page.getByTestId("model-page").innerHTML();
      expect(html, tab).not.toMatch(new RegExp(`${HIDDEN.name}|${HIDDEN.id}`, "i"));
      expect(html, `${tab}: its technology`).not.toMatch(/Redis/);
      if (tab === "elements" || tab === "lines") await expect(page.getByTestId("model-note")).toHaveText(HIDDEN_NOT_CHECKED);
      for (const id of ["line", "flow"]) await expect(filter(page, id)).toHaveCount(0);
      // Searched for by its name, it is not there, as one that never was.
      await page.getByTestId("model-search").fill(HIDDEN.name);
      await expect(page.locator("#model-panel")).toContainText(`Nothing matches “${HIDDEN.name}”.`);
    }
    await context.close();
  });
});

test("at 1024 x 700 nothing is cut off and the page does not scroll sideways: the wide table does so in its own box", async ({ page }) => {
  await sizeTo(page, 1024, 700);
  await openPage(page, "model");
  for (const tab of ["elements", "lines", "technologies", "flows"]) {
    await page.getByTestId(`model-tab-${tab}`).click();
    await expect(page.getByTestId("model-table").locator("tbody tr").first()).toBeVisible();
    await expectInside(page);
  }
  // With a field open, and with the technology filter.
  await page.getByTestId("model-tab-elements").click();
  await edit(page, "description", "personal-banking-customer");
  await expectInside(page);
  await page.keyboard.press("Escape");
  await edit(page, "technology", "database");
  await expectInside(page);
  // The last column can be reached in the box of the table, also by keyboard.
  const box = page.getByRole("region", { name: "Table of the elements" });
  await box.focus();
  await expect(box).toBeFocused();
  await page.locator("thead th.col-flows").scrollIntoViewIfNeeded();
  await expect(page.locator("thead th.col-flows")).toBeInViewport({ ratio: 1 });
});
