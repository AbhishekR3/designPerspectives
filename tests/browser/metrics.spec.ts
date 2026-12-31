/** Model metrics in the browser (Wave 7, COD-12): the page and a figure's explanation, the coupling overlay, the panel section and the scan tab (its answer stubbed). */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { BANK_DIR, exportAssetsDir, initProject } from "../../src/core/project.js";
import { exportHtml, writeExport } from "../../src/export/exportHtml.js";
import type { MetricsResponse, ScanMetricsResponse } from "../../src/shared/types.js";
import { api, expect, node, openDiagram, openTab, plain, test } from "./fixtures.js";
import { openSite, watch } from "./exportSite.js";

const figures = (server: Parameters<typeof api>[0]): Promise<MetricsResponse> => api(server, "/metrics");

const SCAN: ScanMetricsResponse = {
  scan: { date: "2026-12-24", stale: true, cut: ["max-files"] },
  containers: [
    {
      root: "services/api",
      names: ["API Application"],
      files: 52,
      bytes: 204800,
      languages: [
        { language: "TypeScript", files: 40 },
        { language: "Python", files: 3 },
      ],
      ca: 0,
      ce: 1,
      instability: 1,
      cycle: [],
      cycleSize: 0,
      folders: [
        {
          path: "services/api/src/auth",
          files: 6,
          bytes: 4096,
          languages: [{ language: "TypeScript", files: 6 }],
          ca: 2,
          ce: 1,
          instability: 1 / 3,
          cycle: ["services/api/src/auth", "services/api/src/users"],
          cycleSize: 25,
        },
      ],
      elsewhere: { files: 3, bytes: 900 },
    },
    {
      root: "ios",
      names: ["Mobile App"],
      files: 12,
      bytes: 3000,
      languages: [{ language: "Swift", files: 12 }],
      ca: null,
      ce: null,
      instability: null,
      cycle: [],
      cycleSize: 0,
      folders: [],
      elsewhere: { files: 0, bytes: 0 },
    },
  ],
  withoutCode: ["db", "cache"],
  outside: { files: 20, bytes: 12288 },
  ambiguousImports: 2,
  importsNotRead: { Swift: 12 },
};

const newDraft = async (server: Parameters<typeof api>[0], title: string): Promise<string> => {
  const r = await fetch(`${server.url}api/drafts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }) });
  return ((await r.json()) as { id: string }).id;
};

const stubScan = async (page: Page, answer: ScanMetricsResponse): Promise<void> => {
  await page.route("**/api/metrics/scan", (route) => route.fulfill({ json: answer }));
};

test("the page shows the figures of the model, sorts and searches them, and Escape closes it", async ({ page, server }) => {
  const data = await figures(server);
  await openDiagram(page, "landscape");
  await page.getByTestId("metrics-btn").click();
  await expect(page.getByTestId("metrics-page")).toBeVisible();
  await expect(page).toHaveURL(/p=metrics/);
  await expect(page).toHaveTitle(/^Metrics/);
  await expect(page.getByTestId("metrics-coverage")).toContainText(`From ${data.levels.system.lines} modelled lines`);
  const rows = page.locator('[data-testid^="metrics-row-"]');
  await expect(rows).toHaveCount(data.levels.system.rows.length);
  const most = [...data.levels.system.rows].sort((a, b) => b.ca + b.ce - (a.ca + a.ce))[0]!;
  await expect(rows.first()).toContainText(String(most.ca));

  await page.getByTestId("metrics-sort-name").click();
  await expect(page.locator('th[aria-sort="ascending"]')).toHaveText(/Name/);
  await page.getByTestId("metrics-search").fill("mainframe");
  await expect(rows).toHaveCount(1);

  await page.getByTestId("metrics-level-container").click();
  await expect(rows).toHaveCount(data.levels.container.rows.length);
  await page.getByTestId("metrics-search").press("Escape");
  await expect(page.getByTestId("metrics-page")).toBeHidden();
});

test("an address with a figure opens its explanation, the tabs follow the arrow keys and search finds the page", async ({ page, server }) => {
  await openDiagram(page, "landscape");
  await page.goto(`${server.url}#/d/landscape?p=metrics/instability`);
  const how = page.getByTestId("metric-how-instability");
  await expect(how).toBeFocused();
  await expect(how).toContainText("I = Ce ÷ (Ca + Ce)");
  await expect(page.getByTestId("metric-example-instability")).toContainText("so I =");
  await expect(page.getByTestId("metrics-how")).toContainText("BMO gives none of these figures.");
  await expect(page.getByTestId("metrics-not-computed")).toContainText("Cohesion");

  await stubScan(page, SCAN);
  await page.getByTestId("metrics-tab-model").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("metrics-tab-scan")).toBeFocused();
  await expect(page).toHaveURL(/p=metrics\/scan/);
  await page.getByTestId("metrics-close").click();

  await page.getByTestId("search").click();
  await page.getByTestId("search-input").fill("instability");
  await page.getByTestId("result-page-metrics").click();
  await expect(page.getByTestId("metrics-table")).toBeVisible();
});

test("the coupling overlay says each box's value in words, and a filter hides by it", async ({ page, server }) => {
  const data = await figures(server);
  await openDiagram(page, "landscape");
  await page.getByTestId("dock-coupling").click();
  await page.getByTestId("overlay-@metric:ca").click();
  const bank = data.levels.system.rows.find((r) => r.id === "internet-banking-system")!;
  await expect(page.getByTestId("badge-internet-banking-system")).toHaveText(`Ca ${bank.ca}`);
  await expect(page.getByTestId("badge-internet-banking-system")).toHaveAttribute("title", /counted on the system landscape/);
  await expect(page.getByTestId("badge-personal-banking-customer")).toHaveText("Not measured");
  await expect(page.getByTestId("dock-coupling-note")).toContainText("A dependency that is not drawn is not counted.");

  await page.getByTestId("chip-__none").click();
  await page.getByTestId("filter-hide").click();
  await expect(node(page, "personal-banking-customer")).toBeHidden();
});

test("the panel of a system shows its coupling and leads to the page; a person's does not", async ({ page, server }) => {
  const data = await figures(server);
  await openDiagram(page, "landscape");
  await node(page, "internet-banking-system").click();
  const row = data.levels.system.rows.find((r) => r.id === "internet-banking-system")!;
  await expect(page.getByTestId("coupling-ca")).toHaveText(`${row.ca}`);
  await expect(page.getByTestId("coupling-ce")).toHaveText(`${row.ce}`);
  await expect(page.getByTestId("coupling").locator("dt")).toHaveText(["Depend on it (Ca)", "It depends on (Ce)", "Instability", "Cycle"]);
  // A member of the cycle pressed in the panel: the focus goes to that element's figures, not nowhere.
  const other = page.getByTestId("coupling-member-mainframe-banking-system");
  await other.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "Coupling of Mainframe Banking System" })).toBeFocused();
  await node(page, "internet-banking-system").click();
  await page.getByTestId("coupling-explain").click();
  await expect(page.getByTestId("metric-how-ca")).toBeFocused();
  await page.getByTestId("metrics-close").click();

  await node(page, "personal-banking-customer").click();
  await openTab(page, "appears-in");
  await expect(page.getByTestId("appears-in")).toBeVisible();
  await expect(page.getByTestId("coupling")).toHaveCount(0);
});

test("the scan tab shows containers, folders and why a figure is missing", async ({ page, server }) => {
  await stubScan(page, SCAN);
  await openDiagram(page, "landscape");
  await page.goto(`${server.url}#/d/landscape?p=metrics/scan`);
  await expect(page.getByTestId("metrics-scan")).toContainText("Approximate: from the imports the code scan found.");
  await expect(page.getByTestId("metrics-scan-date")).toContainText("2026-12-24");
  await expect(page.getByTestId("metrics-stale")).toBeVisible();
  await expect(page.getByTestId("metrics-cut-max-files")).toContainText("stopped at its limit of files");
  await expect(page.getByTestId("scan-root-services/api")).toContainText("TypeScript 40, Python 3");
  await expect(page.getByTestId("scan-folder-services/api/src/auth")).toContainText("0.33");
  await expect(page.getByTestId("scan-folder-services/api/src/auth")).toContainText("Cycle of 25");
  await expect(page.getByTestId("scan-folder-services/api/src/auth")).toContainText("services/api/src/users and 23 more");
  await expect(page.getByTestId("scan-elsewhere-services/api")).toContainText("Files in no listed folder");
  await expect(page.getByTestId("metrics-not-read")).toContainText("Swift 12");
  await expect(page.getByTestId("metrics-scan-none")).toBeVisible();
  await expect(page.getByTestId("metrics-without-code")).toContainText("db, cache");
  await expect(page.getByTestId("metrics-outside")).toContainText("20 source files (12 KB) lie in none of these containers");
  const fold = page.getByTestId("scan-fold-services/api");
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await fold.click();
  await expect(page.getByTestId("scan-folder-services/api/src/auth")).toHaveCount(0);
});

test("with no scan the tab leads to the Import code page", async ({ page, server }) => {
  await stubScan(page, { scan: null, containers: [], withoutCode: [], ambiguousImports: 0, importsNotRead: {}, outside: { files: 0, bytes: 0 } });
  await openDiagram(page, "landscape");
  await page.goto(`${server.url}#/d/landscape?p=metrics/scan`);
  await page.getByTestId("metrics-to-import").click();
  await expect(page).toHaveURL(/p=import/);
});

test("a screen reader gets words for the short names and dashes, and the wide tables take the keyboard", async ({ page, server }) => {
  const data = await figures(server);
  await stubScan(page, SCAN);
  await openDiagram(page, "landscape");
  await page.getByTestId("dock-coupling").click();
  await page.getByTestId("overlay-@metric:ca").click();
  await expect(page.getByTestId("overlay-@metric:ca")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("overlay-@metric:ce")).toHaveAttribute("aria-pressed", "false");
  const bank = data.levels.system.rows.find((r) => r.id === "internet-banking-system")!;
  await expect(page.getByRole("img", { name: `${bank.ca} depend on it (Ca)` }).first()).toBeAttached();

  await page.goto(`${server.url}#/d/landscape?p=metrics`);
  const table = page.getByTestId("metrics-table");
  await expect(table.getByRole("columnheader", { name: "Ca, depends on it" })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Ce, it depends on" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Open its diagram: cycle of \d+ with / }).first()).toBeVisible();

  await page.setViewportSize({ width: 320, height: 700 });
  const box = page.getByRole("region", { name: "Table of figures" });
  await box.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => box.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
  expect(await page.getByTestId("metrics-page").evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);

  await page.getByTestId("metrics-tab-scan").click();
  await expect(page.getByTestId("metrics-scan-table").getByRole("columnheader", { name: "Ca, depends on it" })).toBeAttached();
  await expect(page.getByTestId("scan-root-ios").getByRole("cell", { name: "not counted" }).first()).toBeAttached();
  await expect(page.getByRole("region", { name: "Table of the scan's figures" })).toHaveAttribute("tabindex", "0");
});

test("a cycle of more than 20 shows 20, then all when asked, and Show all of the rows keeps the focus", async ({ page, server }) => {
  const data = await figures(server);
  const system = data.levels.system;
  const members = Array.from({ length: 25 }, (_, i) => `member-${i + 1}`);
  system.cycles = [{ ...system.cycles[0]!, members, outside: [] }];
  const rows = Array.from({ length: 205 }, (_, i) => ({ ...system.rows[0]!, id: `row-${i}`, cycle: null }));
  system.rows = rows;
  await page.route("**/api/metrics", (route) => route.fulfill({ json: data }));
  await openDiagram(page, "landscape");
  await page.goto(`${server.url}#/d/landscape?p=metrics`);
  const chips = page.getByTestId("metrics-cycles").getByRole("list", { name: "Members of the cycle" }).getByRole("listitem");
  await expect(chips).toHaveCount(20);
  const more = page.getByTestId("metric-members-all");
  await expect(more).toHaveText("Show all 25");
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(chips).toHaveCount(25);
  await expect(more).toBeFocused();

  await page.getByTestId("metrics-all").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-testid^="metrics-row-"]')).toHaveCount(205);
  await expect(page.locator('[data-testid^="metrics-open-"]').nth(200)).toBeFocused();
});

test("in a draft with a changed line, the page and the panel show the old figure beside the new one", async ({ page, server }) => {
  const data = await figures(server);
  const bank = data.levels.system.rows.find((r) => r.id === "internet-banking-system")!;
  await openDiagram(page, "landscape");
  await page.getByTestId("new-draft").click();
  await page.getByTestId("draft-title").fill("Cut a line");
  await page.getByTestId("draft-create").click();
  await expect(page.getByTestId("draft-banner")).toContainText("Cut a line");

  // Cut every line between the bank and the e-mail system, the containers' too: the bank depends on one system less.
  const [draft] = fs.readdirSync(path.join(server.root, "architecture", "drafts"));
  const headers = { "X-DP-Model": `draft:${draft}`, "Content-Type": "application/json" };
  const state = await (await fetch(`${server.url}api/state`, { headers })).json();
  const under = (id: string, top: string): boolean => {
    const el = state.elements.find((e: { id: string }) => e.id === id);
    return !!el && (el.id === top || under(el.parentId ?? "", top));
  };
  const cut = state.relationships.filter((r: { sourceId: string; destinationId: string }) => under(r.sourceId, "internet-banking-system") && under(r.destinationId, "e-mail-system"));
  expect(cut.length).toBeGreaterThan(0);
  for (const r of cut) expect((await fetch(`${server.url}api/relationships/${r.id}`, { method: "DELETE", headers })).ok).toBe(true);
  await page.reload();

  await node(page, "internet-banking-system").click();
  await expect(page.getByTestId("coupling-ce")).toHaveText(`${bank.ce - 1}, was ${bank.ce}`);
  await page.getByTestId("metrics-btn").click();
  await expect(page.getByTestId("metrics-compared")).toBeVisible();
  await expect(page.getByTestId("metrics-row-internet-banking-system").getByRole("cell", { name: `${bank.ce - 1}, was ${bank.ce}` })).toBeVisible();
});

test("a filter on a figure still works after another version is compared, when its overlay is no longer on", async ({ page, server }) => {
  const id = await newDraft(server, "Another view");
  await page.goto(`${server.url}#/d/landscape?m=draft:${id}&c=base`);
  await expect(page.getByTestId("compare-base")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("dock-coupling").click();
  await page.getByTestId("overlay-@metric:cycle").click();
  await page.getByTestId("chip-yes").click();
  await page.getByTestId("filter-focus").click();
  await expect(node(page, "sms-gateway")).toHaveClass(/dimmed/);
  await page.getByTestId("compare-main").click();
  await expect(page.getByTestId("compare-main")).toHaveAttribute("aria-pressed", "true");
  await expect(node(page, "sms-gateway")).toHaveClass(/dimmed/);
  await expect(node(page, "payment-network")).not.toHaveClass(/dimmed/);
});

test("the page opened while a version fails to open shows the figures of the version that stays", async ({ page, server }) => {
  const id = await newDraft(server, "Never opens");
  await openDiagram(page, "landscape");
  let fail = (): void => undefined;
  const failed = new Promise<void>((resolve) => (fail = resolve));
  await page.route("**/api/state", async (route) => {
    if (route.request().headers()["x-dp-model"] !== `draft:${id}`) return route.continue();
    await failed;
    await route.fulfill({ status: 404, json: { error: "There is no such draft" } });
  });
  await page.getByTestId(`draft-${id}`).click();
  const asked = page.waitForResponse((r) => r.url().endsWith("/api/metrics"));
  await page.getByTestId("metrics-btn").click();
  await asked;
  fail();
  await expect(page.getByTestId("metrics-table")).toBeVisible();
});

/** The demo exported without the figures (the default) and with them; every lens turns a metric overlay on, to see what an export does with that. */
const exported = plain.extend<object, { sites: { without: string; with: string } | null }>({
  sites: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      if (!exportAssetsDir()) return use(null);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-metrics-"));
      const root = path.join(dir, "project");
      initProject(root, { demo: true, from: BANK_DIR });
      fs.rmSync(path.join(root, "architecture", "drafts"), { recursive: true, force: true });
      const sidecar = path.join(root, "architecture", "designperspectives.json");
      const data = JSON.parse(fs.readFileSync(sidecar, "utf-8"));
      for (const lens of data.lenses) lens.defaultOverlay = "@metric:ca";
      fs.writeFileSync(sidecar, JSON.stringify(data, null, 2) + "\n");
      const make = async (name: string, withNames: string[]) => {
        const result = await exportHtml({ root, out: path.join(dir, name), date: "2026-12-01", with: withNames });
        writeExport(result.outDir, result.files);
        return `file://${path.join(dir, name)}/index.html`;
      };
      await use({ without: await make("without", []), with: await make("with", ["metrics"]) });
      fs.rmSync(dir, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
});

const misses = (page: Page) => page.evaluate(() => (window as { __DP_EXPORT_MISSES__?: string[] }).__DP_EXPORT_MISSES__ ?? []);

exported.describe("the static export", () => {
  exported("without --with metrics shows nothing about them, also under a lens whose overlay is one", async ({ page, sites }) => {
    exported.skip(!sites, "The export UI is not built (static-export/)");
    const w = watch(page);
    await openSite(page, { url: sites!.without, project: "", out: "" }, "#/d/landscape?p=metrics");
    await expect(node(page, "internet-banking-system")).toBeVisible();
    await expect(page.getByTestId("metrics-page")).toHaveCount(0);
    await expect(page.getByTestId("metrics-btn")).toHaveCount(0);
    await expect(page.getByTestId("dock-coupling")).toHaveCount(0);
    await page.getByTestId("lens-select").selectOption("operations");
    await expect(page.locator('[data-testid^="badge-"]')).toHaveCount(0);
    await node(page, "internet-banking-system").click();
    await openTab(page, "appears-in");
    await expect(page.getByTestId("appears-in")).toBeVisible();
    await expect(page.getByTestId("coupling")).toHaveCount(0);
    await page.getByTestId("search").click();
    await page.getByTestId("search-input").fill("instability");
    await expect(page.getByTestId("result-page-metrics")).toHaveCount(0);
    expect(await misses(page)).toEqual([]);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  exported("with --with metrics has the page without the scan tab, the overlay and the panel", async ({ page, sites }) => {
    exported.skip(!sites, "The export UI is not built (static-export/)");
    const w = watch(page);
    await openSite(page, { url: sites!.with, project: "", out: "" }, "#/d/landscape?p=metrics/scan");
    await expect(page.getByTestId("metrics-table")).toBeVisible();
    await expect(page.getByTestId("metrics-tab-scan")).toHaveCount(0);
    await page.getByTestId("metrics-close").click();
    await page.getByTestId("lens-select").selectOption("operations");
    await expect(page.getByTestId("badge-internet-banking-system")).toContainText("Ca ");
    await node(page, "internet-banking-system").click();
    await expect(page.getByTestId("coupling-ca")).toBeVisible();
    expect(await misses(page)).toEqual([]);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });
});

test("a cycle's text stays before its members, their chips are padded evenly, and a size does not break", async ({ page, server }) => {
  await stubScan(page, SCAN);
  await openDiagram(page, "landscape");
  await page.goto(`${server.url}#/d/landscape?p=metrics`);
  const open = page.locator('[data-testid^="metrics-cycle-"][aria-expanded]').first();
  await open.click();
  const cell = open.locator("xpath=..");
  expect(await cell.evaluate((td) => [...td.children].map((c) => c.tagName))).toEqual(["BUTTON", "SPAN", "UL"]);
  const chip = cell.locator("button.metric-chip").first();
  expect(await chip.evaluate((c) => [getComputedStyle(c).paddingLeft, getComputedStyle(c).paddingRight])).toEqual(["8px", "8px"]);
  await page.getByTestId("metrics-tab-scan").click();
  await expect(page.getByTestId("scan-root-services/api").locator(".metrics-size")).toHaveCSS("white-space", "nowrap");
});
