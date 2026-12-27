/** Contracts in the browser (Wave 13): the badge after a file changed, Mark as checked by keyboard in the panel and on the Findings page, the bell, "Consumers to tell" before an apply, and the static export. */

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
import { api, expect, openDiagram, test, type Server } from "./fixtures.js";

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

  test("a changed file puts a badge on the line and the box; marked as checked by keyboard, badge and finding go", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    const panel = await section(page);
    await panel.getByTestId(`contract-item-${WEB}`).getByRole("button", { name: "Mark POST /api/payments as checked for Web" }).focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByTestId("contract-said")).toHaveText("Marked as checked.");
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toContainText("As checked");
    await expect(panel.getByTestId(`contract-item-${WEB}`)).toBeFocused();
    await expect(page.getByTestId(`contract-edge-${WEB}`)).toHaveCount(0);

    answer(server.root, BROKEN);
    await lookAgain(page);
    const badge = page.getByTestId(`contract-edge-${WEB}`);
    await expect(badge).toHaveAttribute("data-state", "breaking");
    await expect(badge).toHaveAccessibleName("Contract changed in a way that can break the one who uses it: show the contract");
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
