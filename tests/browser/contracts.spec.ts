/** Contracts in the browser (Wave 13): the badge after a file changed, Mark as checked by keyboard in the panel and on the Findings page, the bell, "Consumers to tell" before an apply and an update, drafts, older versions, System Testing, a narrow window, a role that does not see everything, and the static export. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test as plain, type Page } from "@playwright/test";
import { CONTRACT_KEY } from "../../src/core/contractData.js";
import { buildIndex, createElement, createRelationship, ENDPOINTS_KEY, setProp } from "../../src/core/modelEdits.js";
import { exportAssetsDir, initProject, Project } from "../../src/core/project.js";
import { exportHtml, writeExport } from "../../src/export/exportHtml.js";
import type { ContractsResponse, FindingsResponse } from "../../src/shared/types.js";
import { openSite, watch } from "./exportSite.js";
import { api, callAs, expect, openDiagram, outsideWindow, sizeTo, test, type Server } from "./fixtures.js";
import { makePartner, openAs, PEOPLE } from "./hidingHelpers.js";

test.use({ project: "empty" });

const DIAGRAM = "containers-shop";
const WEB = "web--payments";
const APP = "app--payments";

/** A file of the payments service: what `POST /api/payments` answers. */
function answer(root: string, fields: Record<string, string>): void {
  const properties = Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, { type }]));
  const file = {
    openapi: "3.0.0",
    info: { title: "Payments", version: "1" },
    paths: { "/api/payments": { post: { responses: { 200: { description: "ok", content: { "application/json": { schema: { type: "object", properties } } } } } } } },
  };
  fs.mkdirSync(path.join(root, "api"), { recursive: true });
  fs.writeFileSync(path.join(root, "api", "payments.json"), JSON.stringify(file));
}

const BEFORE = { id: "string", total: "number" };
const BROKEN = { id: "string" };

/** Web and App call Payments; the line of Web has the contract of its OpenAPI file, and nothing is checked yet. */
function shop(root: string): void {
  answer(root, BEFORE);
  new Project(root).edit((ws) => {
    createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells things." });
    for (const name of ["Web", "App", "Payments"]) createElement(ws, { kind: "container", parentId: "shop", name, description: "A part of it.", technology: "Node.js" });
    for (const from of ["web", "app"]) createRelationship(ws, { sourceId: from, destinationId: "payments", description: "Pays with", technology: "HTTPS" });
    const index = buildIndex(ws);
    for (const id of [WEB, APP]) setProp(index.rel(id), ENDPOINTS_KEY, JSON.stringify([{ method: "POST", path: "/api/payments" }]));
    setProp(index.rel(WEB), CONTRACT_KEY, JSON.stringify([{ kind: "openapi", file: "api/payments.json", direction: "response" }]));
  });
}

const contracts = (server: Server): Promise<ContractsResponse> => api(server, "/contracts");
const rules = async (server: Server): Promise<string[]> => ((await api(server, "/findings")) as FindingsResponse).findings.map((f) => f.rule).filter((r) => r.startsWith("contract/"));
const stateOf = async (server: Server, line: string): Promise<string[]> =>
  (await contracts(server)).contracts.flatMap((c) => c.items.filter((i) => i.consumer.relationshipId === line).map((i) => i.state));

/** The window gets the focus again, which is when dp looks at files that changed. */
const lookAgain = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

async function markAllByApi(server: Server): Promise<void> {
  for (const line of [WEB, APP]) {
    const items = (await contracts(server)).contracts.flatMap((c) => c.items.filter((i) => i.consumer.relationshipId === line));
    const r = await fetch(server.url + "api/contracts/checked", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ relationshipId: line, items: items.map(({ id, hash }) => ({ id, hash })) }),
    });
    expect(r.ok, await r.text()).toBe(true);
  }
}

/** Select the line on its diagram and give its Contract section. */
async function section(page: Page, line = WEB) {
  await page.getByTestId(`edge-${line}`).click();
  const s = page.getByTestId("sec-rel-contracts");
  await expect(s).toBeVisible();
  const head = s.locator(":scope > button.p-section-head");
  if ((await head.getAttribute("aria-expanded")) === "false") await head.click();
  return s;
}

test.describe("contracts", () => {
  test.beforeEach(({ server }) => shop(server.root));

  test("the panel adds and removes a contract, and shows one that nobody has checked", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    const app = await section(page, APP);
    // The line of App carries no contract and uses that of Web's line.
    await expect(app.getByTestId("contract-used")).toContainText("POST /api/payments");
    await expect(app.getByTestId("contract-used")).toContainText("Not checked yet");
    await app.getByTestId("contract-add").click();
    await expect(app.getByTestId("contract-save")).toBeDisabled();
    await app.getByTestId("contract-kind").selectOption("jsonschema");
    await expect(app.getByTestId("contract-direction")).toHaveValue("response");
    await app.getByTestId("contract-choose").click();
    await page.getByTestId("pick-api").click();
    await page.getByTestId("pick-api/payments.json").click();
    await app.getByTestId("contract-save").click();
    await expect(app.getByTestId("contract-card")).toContainText("JSON Schema file api/payments.json, response");
    await app.getByTestId("contract-remove").click();
    await expect(app.getByTestId("contract-card")).toHaveCount(0);
    expect((await contracts(server)).contracts.map((c) => c.relationshipId)).toEqual([WEB]);
  });

  test("a contract of a kind that a newer dp wrote is shown, with nothing to press that would not work", async ({ page, server }) => {
    new Project(server.root).edit((ws) => setProp(buildIndex(ws).rel(APP), CONTRACT_KEY, JSON.stringify([{ kind: "newer", file: "api/other.json" }])));
    await openDiagram(page, DIAGRAM);
    const card = (await section(page, APP)).getByTestId("contract-card");
    await expect(card).toContainText("This version of dp cannot read it, and keeps it as it is.");
    await expect(card.getByRole("button")).toHaveCount(0);
  });

  test("a changed file puts a badge on the line and the box; marked as checked by keyboard, badge and finding go", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    const panel = await section(page);
    await panel.getByTestId(`contract-item-${WEB}`).getByRole("button", { name: "Mark as checked: POST /api/payments for Web" }).focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByTestId("contract-said")).toHaveText("Marked as checked.");
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toContainText("As checked");
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toBeFocused();
    await expect(page.getByTestId(`contract-edge-${WEB}`)).toHaveCount(0);

    answer(server.root, BROKEN);
    await lookAgain(page);
    const badge = page.getByTestId(`contract-edge-${WEB}`);
    await expect(badge).toHaveAttribute("data-state", "breaking");
    await expect(badge).toHaveAccessibleName("Contract changed in a way that can break the one who uses it: show the contract of Web to Payments");
    await expect(page.getByTestId("contract-node-web")).toHaveAttribute("data-state", "breaking");
    await expect(page.getByTestId(`contract-edge-${APP}`)).toHaveCount(0);

    await page.getByTestId("canvas").click({ position: { x: 5, y: 300 } });
    await badge.focus();
    await page.keyboard.press("Enter");
    await expect(panel.locator(":scope > button.p-section-head")).toBeFocused();
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toContainText('"total" is gone');
    await panel.getByTestId(`contract-mark-${WEB}`).focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toContainText("As checked");
    await expect(badge).toHaveCount(0);
    await expect(page.getByTestId("contract-node-web")).toHaveCount(0);
    expect(await rules(server)).not.toContain("contract/breaking");
  });

  test("the focus stays with the consumer that was marked, though two use the same operation", async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    const panel = await section(page);
    await panel.getByTestId(`contract-mark-${APP}`).focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByTestId(`contract-item-${APP}`)).toContainText("As checked");
    await expect(panel.getByTestId(`contract-item-${APP}`)).toBeFocused();
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toContainText("Not checked yet");
  });

  test("the focus goes to the head of the section when what was marked is gone, and the head is in sight", async ({ page, server }) => {
    await markAllByApi(server);
    fs.writeFileSync(path.join(server.root, "api", "payments.json"), JSON.stringify({ openapi: "3.0.0", paths: { "/api/refunds": { post: { responses: {} } } } }));
    // A low window, so that the panel scrolls to its section.
    await sizeTo(page, 1280, 560);
    await page.reload();
    await openDiagram(page, DIAGRAM);
    await page.getByTestId(`contract-edge-${APP}`).click();
    const panel = page.getByTestId("sec-rel-contracts");
    const head = panel.locator(":scope > button.p-section-head");
    await expect(head).toBeFocused();
    // Not under the bar that stays at the top of the panel.
    const isInSight = () =>
      head.evaluate((el) => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      });
    await expect.poll(isInSight).toBe(true);
    await expect(panel.getByTestId(`contract-item-${APP}`)).toContainText("is gone");
    await panel.getByTestId(`contract-mark-${APP}`).focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByTestId("contract-said")).toHaveText("Marked as checked.");
    await expect(panel.getByTestId(`contract-item-${APP}`)).toHaveCount(0);
    await expect(head).toBeFocused();
  });

  test("a badge that is pressed scrolls the panel to its section, and the app does not move", async ({ page, server }) => {
    await markAllByApi(server);
    answer(server.root, BROKEN);
    // A low window, so that the panel has to scroll.
    await sizeTo(page, 1280, 560);
    await page.reload();
    await openDiagram(page, DIAGRAM);
    await page.getByTestId(`contract-edge-${WEB}`).click();
    await expect(page.getByTestId("sec-rel-contracts").locator(":scope > button.p-section-head")).toBeFocused();
    expect(await page.getByTestId("panel").evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
    await expect(page.getByTestId("topbar")).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect((await outsideWindow(page)).y).toBeLessThanOrEqual(0);
  });

  test("what is read out after a mark goes when the mark is undone and when the file changes again, and stays gone", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    const panel = await section(page);
    const said = panel.getByTestId("contract-said");
    const item = panel.getByTestId(`contract-item-${WEB}`);
    await panel.getByTestId(`contract-mark-${WEB}`).click();
    await expect(said).toHaveText("Marked as checked.");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(item).toContainText("Not checked yet");
    await expect(said).toBeEmpty();

    await panel.getByTestId(`contract-mark-${WEB}`).click();
    await expect(said).toHaveText("Marked as checked.");
    answer(server.root, BROKEN);
    await lookAgain(page);
    await expect(item).toContainText("Breaking change");
    await expect(said).toBeEmpty();
    // As it was checked again, with nobody marking anything now: nothing is read out.
    answer(server.root, BEFORE);
    await lookAgain(page);
    await expect(item).toContainText("As checked");
    await expect(said).toBeEmpty();
  });

  test("a mark that was made is not called refused when the findings after it cannot be read", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    const panel = await section(page);
    let failed = 0;
    await page.route("**/api/findings", async (route) => {
      if (failed || (await stateOf(server, WEB))[0] !== "same") return route.continue();
      failed++;
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The findings are not there." }) });
    });
    await panel.getByTestId(`contract-mark-${WEB}`).click();
    await expect(panel.getByTestId("contract-said")).toHaveText("Marked as checked.");
    expect(failed).toBe(1);
    await expect(page.getByText("The findings are not there.")).toHaveCount(0);
    expect(await stateOf(server, WEB)).toEqual(["same"]);
  });

  test("a relationship with more to check than it can hold says so in place of Mark all", async ({ page, server }) => {
    const operation = { responses: { 200: { description: "ok", content: { "application/json": { schema: { type: "object", properties: { id: { type: "string" } } } } } } } };
    const paths = Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`/api/payments/p${i}`, { post: operation }]));
    fs.writeFileSync(path.join(server.root, "api", "payments.json"), JSON.stringify({ openapi: "3.0.0", info: { title: "Payments", version: "1" }, paths }));
    new Project(server.root).edit((ws) => {
      for (const id of [WEB, APP]) setProp(buildIndex(ws).rel(id), ENDPOINTS_KEY, JSON.stringify([{ method: "POST", path: "/api/payments/*" }]));
    });
    await page.reload();
    await openDiagram(page, DIAGRAM);
    const panel = await section(page);
    await expect(panel.getByText("dp keeps at most 60 checks for one relationship, and there are 61 here").first()).toBeVisible();
    await expect(panel.getByRole("button", { name: /^Mark all as checked/ })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Mark as checked: POST /api/payments/p7 for Web" })).toBeVisible();
  });

  test("a lens without the contract section shows no badge", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    await expect(async () => expect(await stateOf(server, WEB)).toEqual(["unchecked"])).toPass();
    await markAllByApi(server);
    answer(server.root, BROKEN);
    await page.reload();
    await openDiagram(page, DIAGRAM);
    await expect(page.getByTestId(`contract-edge-${WEB}`)).toBeVisible();
    await page.getByTestId("lens-select").selectOption("business");
    await openDiagram(page, DIAGRAM);
    await expect(page.getByTestId("contract-node-web")).toHaveCount(0);
    await expect(page.getByTestId(`contract-edge-${WEB}`)).toHaveCount(0);
  });

  test("a line on a higher level shows the badge, and its panel has the section of the relationship that uses the contract", async ({ page, server }) => {
    new Project(server.root).edit((ws) => {
      createElement(ws, { kind: "softwareSystem", name: "Partner", description: "Another system." });
      createElement(ws, { kind: "container", parentId: "partner", name: "Gateway", description: "A part of it.", technology: "Node.js" });
      createRelationship(ws, { sourceId: "gateway", destinationId: "payments", description: "Pays through", technology: "HTTPS" });
      setProp(buildIndex(ws).rel("gateway--payments"), ENDPOINTS_KEY, JSON.stringify([{ method: "POST", path: "/api/payments" }]));
    });
    await markAllByApi(server);
    const items = (await contracts(server)).contracts.flatMap((c) => c.items.filter((i) => i.consumer.relationshipId === "gateway--payments"));
    const marked = await fetch(server.url + "api/contracts/checked", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ relationshipId: "gateway--payments", items: items.map(({ id, hash }) => ({ id, hash })) }),
    });
    expect(marked.ok).toBe(true);
    answer(server.root, BROKEN);
    await page.reload();
    await openDiagram(page, "landscape");
    const badge = page.locator('[data-testid^="contract-edge-"]');
    await expect(badge).toHaveCount(1);
    await expect(page.getByTestId("contract-node-partner")).toBeVisible();
    await badge.click();
    const panel = page.getByTestId("sec-rel-contracts");
    await expect(panel.locator(":scope > button.p-section-head")).toContainText("Contract: Gateway → Payments");
    await panel.getByTestId("contract-mark-gateway--payments").click();
    await expect(badge).toHaveCount(0);
  });

  test("Mark as checked on the Findings page takes the finding away", async ({ page, server }) => {
    await markAllByApi(server);
    answer(server.root, BROKEN);
    await openDiagram(page, DIAGRAM);
    await page.getByTestId("findings-btn").click();
    const marks = page.locator('[data-testid^="finding-mark-contract/breaking:"]');
    await expect(marks).toHaveCount(2);
    await marks.first().focus();
    await page.keyboard.press("Enter");
    await expect(marks).toHaveCount(1);
    await expect(page.getByTestId("findings").getByRole("status")).toContainText("Marked as checked.");
    expect((await rules(server)).filter((r) => r === "contract/breaking")).toHaveLength(1);
  });

  test("a notice of the bell opens its finding", async ({ page, server }) => {
    await markAllByApi(server);
    answer(server.root, BROKEN);
    await page.reload();
    await openDiagram(page, DIAGRAM);
    await page.getByTestId("notifications").click();
    await page.getByTestId("notifications-panel").locator('[data-testid^="notice-contract:"]').first().click();
    await expect(page).toHaveURL(/p=findings/);
    await expect(page.locator('li[data-testid^="finding-contract/breaking:"]:focus')).toHaveCount(1);
    // Once: the page opened again starts at its heading.
    await page.getByTestId("findings-close").click();
    await page.getByTestId("findings-btn").click();
    await expect(page.getByRole("heading", { name: "Findings", level: 1 })).toBeFocused();
    await page.waitForTimeout(300);
    await expect(page.getByRole("heading", { name: "Findings", level: 1 })).toBeFocused();
  });

  test("a notice opens its finding on main, also from a draft in which there is none", async ({ page, server }) => {
    await markAllByApi(server);
    const headers = { "Content-Type": "application/json" };
    const draft = (await (await fetch(server.url + "api/drafts", { method: "POST", headers, body: JSON.stringify({ title: "Without the contract" }) })).json()) as { id: string };
    await fetch(server.url + `api/relationships/${WEB}`, { method: "PATCH", headers: { ...headers, "X-DP-Model": `draft:${draft.id}` }, body: JSON.stringify({ contract: [] }) });
    answer(server.root, BROKEN);
    await page.reload();
    await openDiagram(page, DIAGRAM);
    await page.getByTestId(`draft-${draft.id}`).click();
    await expect(page.getByTestId("consumers-to-tell")).toBeVisible();
    await page.getByTestId("notifications").click();
    await page.getByTestId("notifications-panel").locator('[data-testid^="notice-contract:"]').first().click();
    await expect(page.locator('li[data-testid^="finding-contract/breaking:"]:focus')).toHaveCount(1);
    await expect(page).toHaveURL(/p=findings/);
    expect(page.url()).not.toContain(draft.id);
  });

  test("the apply dialog and the change list name the consumers to tell, and a name goes to the line", async ({ page, server }) => {
    const post = async (p: string, body: unknown, draft?: string) => {
      const headers: Record<string, string> = { "Content-Type": "application/json", ...(draft ? { "X-DP-Model": `draft:${draft}` } : {}) };
      const r = await fetch(server.url + "api" + p, { method: p.startsWith("/relationships") ? "PATCH" : "POST", headers, body: JSON.stringify(body) });
      expect(r.ok, await r.clone().text()).toBe(true);
      return r.json();
    };
    const { id } = (await post("/drafts", { title: "Payments change" })) as { id: string };
    await post(`/relationships/${WEB}`, { contract: [] }, id);
    await page.reload();
    await openDiagram(page, DIAGRAM);
    await page.getByTestId(`draft-${id}`).click();
    await expect(page.getByTestId("consumers-to-tell")).toContainText("the contract was removed");
    await page.getByTestId("draft-apply").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByTestId("consumers-to-tell")).toContainText("Payments: POST /api/payments");
    await dialog.getByTestId(`tell-${APP}`).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("edge-panel")).toContainText("App");
  });

  test("a consumer's name in the change list leads the focus to the panel of its line", async ({ page, server }) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const draft = (await (await fetch(server.url + "api/drafts", { method: "POST", headers, body: JSON.stringify({ title: "Payments change" }) })).json()) as { id: string };
    await fetch(server.url + `api/relationships/${WEB}`, { method: "PATCH", headers: { ...headers, "X-DP-Model": `draft:${draft.id}` }, body: JSON.stringify({ contract: [] }) });
    await page.reload();
    await openDiagram(page, DIAGRAM);
    await page.getByTestId(`draft-${draft.id}`).click();
    await page.getByTestId(`tell-${APP}`).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("sec-rel-contracts").locator(":scope > button.p-section-head")).toBeFocused();
    await expect(page.getByTestId("edge-panel")).toContainText("App");
  });

  test("the update dialog names the consumers to tell, and a name closes it and goes to the line", async ({ page, server }) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const draft = (await (await fetch(server.url + "api/drafts", { method: "POST", headers, body: JSON.stringify({ title: "Payments change" }) })).json()) as { id: string };
    const removed = await fetch(server.url + `api/relationships/${WEB}`, { method: "PATCH", headers: { ...headers, "X-DP-Model": `draft:${draft.id}` }, body: JSON.stringify({ contract: [] }) });
    expect(removed.ok).toBe(true);
    await page.reload();
    await openDiagram(page, DIAGRAM);
    await page.getByTestId(`draft-${draft.id}`).click();
    // Main moves, so there is something to update from.
    const moved = await fetch(server.url + "api/elements/app", { method: "PATCH", headers, body: JSON.stringify({ description: "Changed on main." }) });
    expect(moved.ok).toBe(true);
    await lookAgain(page);
    await page.getByTestId("strip-update").click();
    const dialog = page.getByTestId("update-dialog");
    await expect(dialog.getByTestId("consumers-to-tell")).toContainText("Payments: POST /api/payments");
    await dialog.getByTestId(`tell-${APP}`).press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("edge-panel")).toContainText("App");
    await expect(page.getByTestId("sec-rel-contracts").locator(":scope > button.p-section-head")).toBeFocused();
  });

  test("a mark made in a draft is not on main until the draft is applied", async ({ page, server }) => {
    const headers = { "Content-Type": "application/json" };
    const draft = (await (await fetch(server.url + "api/drafts", { method: "POST", headers, body: JSON.stringify({ title: "Looked at" }) })).json()) as { id: string };
    const inDraft = async (): Promise<string[]> => {
      const r = await fetch(server.url + "api/contracts", { headers: { "X-DP-Model": `draft:${draft.id}` } });
      return ((await r.json()) as ContractsResponse).contracts.flatMap((c) => c.items.filter((i) => i.consumer.relationshipId === WEB).map((i) => i.state));
    };
    await page.reload();
    await openDiagram(page, DIAGRAM);
    await page.getByTestId(`draft-${draft.id}`).click();
    await expect(page.getByTestId("draft-banner")).toBeVisible();
    const panel = await section(page);
    await panel.getByTestId(`contract-mark-${WEB}`).click();
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toContainText("As checked");
    expect(await inDraft()).toEqual(["same"]);
    expect(await stateOf(server, WEB)).toEqual(["unchecked"]);
    await page.getByTestId("draft-apply").click();
    await page.getByTestId("apply-confirm").click();
    await expect(page.getByTestId("draft-banner")).toHaveCount(0);
    await expect(async () => expect(await stateOf(server, WEB)).toEqual(["same"])).toPass();
    expect(await stateOf(server, APP)).toEqual(["unchecked"]);
  });

  test("an older version shows the states of its own files, with nothing to press", async ({ page, server }) => {
    await markAllByApi(server);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: server.root, stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "checked");
    answer(server.root, BROKEN);
    await page.reload();
    await openDiagram(page, DIAGRAM);
    await expect(page.getByTestId(`contract-edge-${WEB}`)).toBeVisible();
    await page.getByTestId("git-ref").selectOption("main");
    await page.getByTestId("git-open").click();
    await expect(page.getByTestId("version-strip")).toContainText("read-only");
    await expect(page.getByTestId(`contract-edge-${WEB}`)).toHaveCount(0);
    const panel = await section(page);
    await expect(panel.getByTestId("contract-card")).toContainText("OpenAPI file api/payments.json, response");
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toContainText("As checked");
    await expect(panel.getByTestId(`contract-item-${APP}`)).toContainText("As checked");
    await expect(panel.getByRole("button", { name: /^(Mark|Add a contract|Change the|Remove the)/ })).toHaveCount(0);
    await expect(panel.locator("form")).toHaveCount(0);
  });

  test("System Testing mode offers no mark and no change of a contract, in the panel or on the Findings page", async ({ page, server }) => {
    await markAllByApi(server);
    answer(server.root, BROKEN);
    await page.reload();
    await openDiagram(page, DIAGRAM);
    let panel = await section(page);
    await expect(panel.getByTestId(`contract-mark-${WEB}`)).toBeVisible();
    await page.getByTestId("testing-toggle").click();
    await expect(page.getByTestId("testing-strip")).toBeVisible();
    panel = await section(page);
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toContainText('"total" is gone');
    await expect(panel.getByRole("button", { name: /^(Mark|Add a contract|Change the|Remove the)/ })).toHaveCount(0);
    await page.getByTestId("findings-btn").click();
    await expect(page.locator('li[data-testid^="finding-contract/breaking:"]')).toHaveCount(2);
    await expect(page.locator('[data-testid^="finding-mark-contract/"]')).toHaveCount(0);
  });

  test("a notice of the bell opens the folded block that holds its finding", async ({ page, server }) => {
    // Six that use the operation: more than five findings of one rule are one block.
    const names = ["Desk", "Kiosk", "Batch", "Till"];
    new Project(server.root).edit((ws) => {
      for (const name of names) {
        createElement(ws, { kind: "container", parentId: "shop", name, description: "A part of it.", technology: "Node.js" });
        createRelationship(ws, { sourceId: name.toLowerCase(), destinationId: "payments", description: "Pays with", technology: "HTTPS" });
        setProp(buildIndex(ws).rel(`${name.toLowerCase()}--payments`), ENDPOINTS_KEY, JSON.stringify([{ method: "POST", path: "/api/payments" }]));
      }
    });
    for (const line of [WEB, APP, ...names.map((n) => `${n.toLowerCase()}--payments`)]) {
      const items = (await contracts(server)).contracts.flatMap((c) => c.items.filter((i) => i.consumer.relationshipId === line));
      const r = await fetch(server.url + "api/contracts/checked", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ relationshipId: line, items: items.map(({ id, hash }) => ({ id, hash })) }),
      });
      expect(r.ok).toBe(true);
    }
    answer(server.root, BROKEN);
    await page.reload();
    await openDiagram(page, DIAGRAM);
    await page.getByTestId("findings-btn").click();
    const fold = page.getByTestId("finding-fold-contract/breaking");
    await expect(fold).toContainText("(6)");
    await fold.click();
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator('li[data-testid^="finding-contract/breaking:"]')).toHaveCount(0);
    // The page covers the bell, so it is reached by keyboard. The block stays folded only while the page is open.
    await page.getByTestId("notifications").press("Enter");
    await page.getByTestId("notifications-panel").locator('[data-testid^="notice-contract:"]').first().press("Enter");
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator('li[data-testid^="finding-contract/breaking:"]:focus')).toHaveCount(1);
  });

  test("at 1024 pixels the badge opens the section, Mark as checked works and nothing runs off the side", async ({ page, server }) => {
    await markAllByApi(server);
    answer(server.root, BROKEN);
    await sizeTo(page, 1024, 768);
    await page.reload();
    await openDiagram(page, DIAGRAM);
    await page.getByTestId(`contract-edge-${WEB}`).click();
    const panel = page.getByTestId("sec-rel-contracts");
    await expect(panel.locator(":scope > button.p-section-head")).toBeFocused();
    const mark = panel.getByTestId(`contract-mark-${WEB}`);
    await mark.scrollIntoViewIfNeeded();
    await expect(mark).toBeInViewport({ ratio: 1 });
    const overflow = () =>
      page.evaluate(() => {
        const el = document.querySelector('[data-testid="sec-rel-contracts"]')!;
        return { section: el.scrollWidth - el.clientWidth, right: el.getBoundingClientRect().right - window.innerWidth };
      });
    const wide = await overflow();
    expect((await outsideWindow(page)).x).toBeLessThanOrEqual(0);
    expect(wide.section).toBeLessThanOrEqual(0);
    expect(wide.right).toBeLessThanOrEqual(0);
    await mark.click();
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toContainText("As checked");
  });

  test("by keyboard: the form asks before Escape throws typed text away, says why it cannot save, and gives the focus back", async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    const panel = await section(page);
    const add = panel.getByTestId("contract-add");
    await add.focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByTestId("contract-kind")).toBeFocused();
    await expect(panel.getByTestId("contract-file")).toHaveAccessibleDescription("Name the file.");
    await expect(panel.getByTestId("contract-save")).toHaveAccessibleDescription("Name the file.");
    await panel.getByTestId("contract-file").focus();
    await page.keyboard.type("api/other.json");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    await expect(panel.getByTestId("contract-file")).toBeFocused();
    await page.keyboard.press("Escape");
    await page.getByTestId("dialog-confirm").press("Enter");
    await expect(add).toBeFocused();
    await expect(page.getByTestId("edge-panel")).toBeVisible();
    // A change that is given up goes back to the button that opened it.
    await panel.getByTestId("contract-edit").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(panel.getByTestId("contract-edit")).toBeFocused();
    // The last contract goes: the section stays open, with the focus on what comes next.
    await panel.getByTestId("contract-remove").press("Enter");
    await expect(panel.getByTestId("contract-card")).toHaveCount(0);
    await expect(add).toBeFocused();
  });

  test("a consumer's name leads the focus to the section of its line", async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    const panel = await section(page);
    await panel.getByTestId(`contract-consumer-${APP}`).press("Enter");
    await expect(panel.getByTestId("contract-used")).toBeVisible();
    await expect(panel.locator(":scope > button.p-section-head")).toBeFocused();
  });

  test("each badge of a line has its own name and 24 pixels to press, and takes the focus to the panel once", async ({ page, server }) => {
    await markAllByApi(server);
    answer(server.root, BROKEN);
    await page.reload();
    await openDiagram(page, DIAGRAM);
    const badge = page.getByTestId(`contract-edge-${WEB}`);
    await expect(page.getByTestId(`contract-edge-${APP}`)).toHaveAccessibleName(/show the contract of App to Payments$/);
    // What is hit 11 pixels above and below the middle is the badge.
    const hit = await badge.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const scale = r.height / (el as HTMLElement).offsetHeight;
      return [-11.5, 11.5].map((dy) => document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2 + dy * scale) === el);
    });
    expect(hit).toEqual([true, true]);
    await badge.press("Enter");
    const head = page.getByTestId("sec-rel-contracts").locator(":scope > button.p-section-head");
    await expect(head).toBeFocused();
    // Another line, then this one again: the badge's request is used up.
    await page.getByTestId(`edge-${APP}`).click();
    await expect(page.getByTestId("contract-used")).toBeVisible();
    await page.getByTestId(`edge-${WEB}`).click();
    await expect(page.getByTestId("contract-card")).toBeVisible();
    await page.waitForTimeout(300);
    await expect(head).not.toBeFocused();
  });

  test("the last contract removed on a higher level leaves its section, with the focus in it", async ({ page, server }) => {
    new Project(server.root).edit((ws) => {
      createElement(ws, { kind: "softwareSystem", name: "Partner", description: "Another system." });
      createElement(ws, { kind: "container", parentId: "partner", name: "Gateway", description: "A part of it.", technology: "Node.js" });
      createRelationship(ws, { sourceId: "gateway", destinationId: "payments", description: "Pays through", technology: "HTTPS" });
      setProp(buildIndex(ws).rel("gateway--payments"), CONTRACT_KEY, JSON.stringify([{ kind: "openapi", file: "api/payments.json", direction: "response" }]));
    });
    await page.reload();
    await openDiagram(page, "landscape");
    await page.locator('[data-testid^="edge-"]').first().click();
    const panel = page.getByTestId("sec-rel-contracts");
    await panel.getByTestId("contract-remove").press("Enter");
    await expect(panel.getByTestId("contract-card")).toHaveCount(0);
    await expect(panel.getByTestId("contract-add")).toBeFocused();
  });
});

test.describe("contracts, for a role that does not see everything", () => {
  test.use({ users: { list: PEOPLE } });

  test("no contract finding can be acknowledged, and it says that only the visible parts are counted", async ({ browser, server }) => {
    shop(server.root);
    const did = async (method: string, p: string, body?: unknown) => {
      const r = await callAs(server, "architect", method, p, { body });
      expect(r.status, `${method} ${p}: ${JSON.stringify(r.json)}`).toBe(200);
      return r.json;
    };
    await did("POST", "/tag-groups", { name: "Audience", values: [{ name: "Internal", color: "#d62728" }] });
    await did("POST", "/elements", { kind: "container", parentId: "shop", name: "Ledger", description: "Kept to some." });
    await did("PATCH", "/elements/ledger", { tags: { Audience: "Internal" } });
    await makePartner(server);
    for (const line of [WEB, APP]) {
      const list = (await did("GET", "/contracts")) as ContractsResponse;
      const items = list.contracts.flatMap((c) => c.items.filter((i) => i.consumer.relationshipId === line));
      await did("POST", "/contracts/checked", { relationshipId: line, items: items.map(({ id, hash }) => ({ id, hash })) });
    }
    answer(server.root, BROKEN);
    const p = await openAs(browser, server, "pat");
    await openDiagram(p.page, DIAGRAM);
    await p.page.getByTestId("findings-btn").click();
    await expect(p.page.locator('[data-testid^="finding-mark-contract/"]')).toHaveCount(2);
    await expect(p.page.locator('[data-testid^="finding-ack-contract/"]')).toHaveCount(0);
    await expect(p.page.getByTestId("visible-only").first()).toBeVisible();
    await p.context.close();
  });

  test("the Contract section names only the consumers they see, and their mark counts", async ({ browser, server }) => {
    shop(server.root);
    const did = async (who: string, method: string, p: string, body?: unknown) => {
      const r = await callAs(server, who, method, p, { body });
      expect(r.status, `${method} ${p}: ${JSON.stringify(r.json)}`).toBe(200);
      return r.json;
    };
    await did("architect", "POST", "/tag-groups", { name: "Audience", values: [{ name: "Internal", color: "#d62728" }] });
    await did("architect", "POST", "/elements", { kind: "container", parentId: "shop", name: "Ledger", description: "Kept to some." });
    await did("architect", "PATCH", "/elements/ledger", { tags: { Audience: "Internal" } });
    new Project(server.root).edit((ws) => {
      createRelationship(ws, { sourceId: "ledger", destinationId: "payments", description: "Books with", technology: "HTTPS" });
      setProp(buildIndex(ws).rel("ledger--payments"), ENDPOINTS_KEY, JSON.stringify([{ method: "POST", path: "/api/payments" }]));
    });
    await makePartner(server);
    const statesFor = async (who: string): Promise<string[]> =>
      ((await did(who, "GET", "/contracts")) as ContractsResponse).contracts.flatMap((c) => c.items.map((i) => `${i.consumer.relationshipId}: ${i.state}`)).sort();
    expect(await statesFor("architect")).toContain("ledger--payments: unchecked");
    const p = await openAs(browser, server, "pat");
    await openDiagram(p.page, DIAGRAM);
    const panel = await section(p.page);
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toContainText("Not checked yet");
    await expect(panel.getByTestId(`contract-item-${APP}`)).toContainText("Not checked yet");
    await expect(panel.getByTestId(/^contract-item-/)).toHaveCount(2);
    await panel.getByTestId(`contract-mark-${WEB}`).click();
    await expect(panel.getByTestId("contract-said")).toHaveText("Marked as checked.");
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toContainText("As checked");
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toContainText("Checked by pat");
    // Names, hidden text and attributes too.
    expect(await p.page.content()).not.toMatch(/ledger/i);
    expect(await statesFor("architect")).toEqual(["app--payments: unchecked", "ledger--payments: unchecked", "web--payments: same"]);
    await p.context.close();
  });
});

const exported = plain.extend<object, { site: string | null }>({
  site: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      if (!exportAssetsDir()) return use(null);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-contracts-"));
      const root = path.join(dir, "project");
      initProject(root, { demo: false, name: "Shop" });
      shop(root);
      const result = await exportHtml({ root, out: path.join(dir, "site"), date: "2026-12-01" });
      writeExport(result.outDir, result.files);
      await use(`file://${path.join(dir, "site")}/index.html`);
      fs.rmSync(dir, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
});

exported("a static export shows the reference of a contract, with no state and nothing to press, and sends nothing", async ({ page, site }) => {
  exported.skip(!site, "The export UI is not built (static-export/)");
  const w = watch(page);
  await openSite(page, { url: site!, project: "Shop", out: "" });
  await openDiagram(page, DIAGRAM);
  const panel = await section(page);
  await expect(panel.getByTestId("contract-reference")).toHaveText("OpenAPI file api/payments.json, response");
  await expect(panel.getByRole("button", { name: /Mark|Add|Change|Remove/ })).toHaveCount(0);
  await expect(page.getByTestId(`contract-edge-${WEB}`)).toHaveCount(0);
  expect(w.bad).toEqual([]);
  expect(w.errors).toEqual([]);
});
