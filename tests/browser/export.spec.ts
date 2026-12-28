/** The exported page opened from a file: address: every diagram and flow of the demo opens, nothing is requested from outside, nothing is written, no control for writing is shown; the Data access page and its CSV work, and the help card has no link to People and permissions. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test as base, expect, type Page } from "@playwright/test";
import { exportAssetsDir, initProject } from "../../src/core/project.js";
import { createApp } from "../../src/server/app.js";
import { accessCsv, accessMatrix, filterAccessMatrix } from "../../src/shared/dataAccess.js";
import { exportHtml, writeExport } from "../../src/export/exportHtml.js";
import { readAnswers } from "../../src/export/exportReport.js";
import type { Diagram } from "../../src/shared/types.js";
import { sizeTo } from "./fixtures.js";
import { keyOnScreen, looksOf, readPng, readSvg, take } from "./pictureHelpers.js";

interface Site {
  /** The `file:` address of index.html. */
  url: string;
  project: string;
  /** Each diagram and flow key with how many boxes it has. */
  keys: { key: string; nodes: number; first: string | null; last: string | null }[];
}

declare global {
  interface Window {
    __DP_EXPORT__?: { answers: Record<string, unknown> };
    __DP_EXPORT_MISSES__?: string[];
  }
}

const test = base.extend<{ site: Site }, { siteFolder: Site | null }>({
  siteFolder: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      if (!exportAssetsDir()) return use(null);
      const base = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-export-"));
      const root = path.join(base, "project");
      initProject(root, { demo: true });
      fs.rmSync(path.join(root, "architecture", "drafts"), { recursive: true, force: true });
      const out = path.join(base, "site");
      const result = await exportHtml({ root, out, date: "2026-12-01" });
      writeExport(result.outDir, result.files);
      const files = new Map([...result.files]);
      const { answers } = readAnswers(files);
      const keys = [...answers.keys()]
        .filter((k) => k.startsWith("/diagrams/"))
        .map((k) => {
          const nodes = (answers.get(k) as Diagram).nodes ?? [];
          return { key: decodeURIComponent(k.slice("/diagrams/".length)), nodes: nodes.length, first: nodes[0]?.id ?? null, last: nodes[nodes.length - 1]?.id ?? null };
        });
      await use({ url: `file://${out}/index.html`, project: result.report.project, keys });
      fs.rmSync(base, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
  site: async ({ siteFolder }, use, testInfo) => {
    testInfo.skip(!siteFolder, "The export UI is not built (static-export/)");
    await use(siteFolder!);
  },
});

/** Record every request; the test fails on a URL that is not a file: address or on any method but GET. */
function watch(page: Page) {
  const seen: string[] = [];
  const bad: string[] = [];
  const errors: string[] = [];
  page.on("request", (r) => {
    seen.push(`${r.method()} ${r.url()}`);
    if (!r.url().startsWith("file:") || r.method() !== "GET") bad.push(`${r.method()} ${r.url()}`);
  });
  // A browser notice about layout timing, not an error of the page.
  page.on("pageerror", (e) => {
    if (!/^ResizeObserver loop/.test(String(e.message))) errors.push(String(e));
  });
  return { seen, bad, errors };
}

const open = async (page: Page, site: Site) => {
  await page.goto(site.url);
  await page.getByTestId("breadcrumb").waitFor();
};

test.describe("an exported page", () => {
  test("opens from a file: address with the banner, and sends nothing outside", async ({ page, site }) => {
    const w = watch(page);
    await open(page, site);
    const banner = page.getByTestId("snapshot-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(site.project);
    await expect(banner).toContainText("2026-12-01");
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    expect(w.seen.length).toBeGreaterThan(3);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test("every diagram and flow opens and draws, and the page asks for nothing the snapshot lacks", async ({ page, site, browserName }) => {
    test.setTimeout(240_000);
    const w = watch(page);
    await open(page, site);
    expect(site.keys.length).toBeGreaterThan(100);
    const failures: string[] = [];
    for (const { key, nodes, first, last } of site.keys) {
      // WebKit refuses more than 100 history.replaceState calls in 10 seconds (the app writes the address on every move): pace the moves there.
      if (browserName === "webkit") await page.waitForTimeout(250);
      await page.evaluate((k) => (window.location.hash = `#/d/${encodeURIComponent(k)}`), key);
      try {
        // The page asked for this diagram (its data file was loaded), then it drew its first and last box.
        await page.waitForFunction((p) => Boolean(window.__DP_EXPORT__?.answers[p]), `/diagrams/${encodeURIComponent(key)}`, { timeout: 8000 });
        if (nodes > 0) {
          await page.getByTestId(`node-${first}`).waitFor({ timeout: 8000 });
          await page.getByTestId(`node-${last}`).waitFor({ timeout: 8000 });
        } else await page.getByTestId("canvas").waitFor({ timeout: 8000 });
      } catch (e) {
        failures.push(`${key}: ${(e as Error).message.split("\n")[0]}`);
      }
    }
    expect(failures).toEqual([]);
    expect(await page.evaluate(() => window.__DP_EXPORT_MISSES__ ?? [])).toEqual([]);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test("shows the boxes of a diagram that was opened by its address", async ({ page, site }) => {
    const w = watch(page);
    const target = site.keys.find((k) => k.key.startsWith("containers-") && k.nodes > 1)!;
    await page.goto(`${site.url}#/d/${encodeURIComponent(target.key)}`);
    await page.getByTestId("breadcrumb").waitFor();
    await expect.poll(() => page.locator(".react-flow__node").count()).toBeGreaterThanOrEqual(target.nodes);
    await expect(page.getByTestId("snapshot-banner")).toBeVisible();
    expect(await page.evaluate(() => window.__DP_EXPORT_MISSES__ ?? [])).toEqual([]);
    expect(w.bad).toEqual([]);
  });

  test("a downloaded picture has the title, the key and that it comes from a snapshot, as SVG and as PNG, and the page policy stops nothing", async ({ page, site }) => {
    const w = watch(page);
    const stopped: string[] = [];
    page.on("console", (m) => (m.type() === "error" || /security policy/i.test(m.text())) && stopped.push(m.text()));
    await page.goto(`${site.url}#/d/containers-internet-banking-system`);
    await page.getByTestId("node-api-application").waitFor();
    const svg = await readSvg(page, await take(page, "svg"));
    expect(svg.title).toBe("Container diagram of Internet Banking System");
    expect(svg.about).toEqual([expect.stringMatching(/^C4 level 2, containers · Downloaded on \d{4}-\d\d-\d\d$/), "From a read-only snapshot · 2026-12-01"]);
    expect(svg.key!.rows.length).toBeGreaterThan(20);
    expect(svg.key).toEqual(await keyOnScreen(page));
    expect(svg.looks).toEqual(await looksOf(page));
    const parts = [svg.titleArea!, svg.keyArea!, svg.boxes["api-application"]!];
    const png = await readPng(page, await take(page, "png"), parts);
    expect([png.w, png.h]).toEqual([svg.w * 2, svg.h * 2]);
    expect(png.corners).toEqual(Array(4).fill("#121417ff"));
    for (const colours of png.colours) expect(colours).toBeGreaterThan(20);
    await expect(page.getByTestId("error")).toHaveCount(0);

    // A box with no room for its kind and its marks: their sizes are held while a picture is taken, and let go after it.
    const inside = page.getByTestId("node-api-application").locator(".c4-content");
    await inside.evaluate((e) => (e.style.bottom = "65%"));
    expect(await inside.evaluate((e) => [...e.querySelectorAll(".c4-type, .c4-desc")].some((t) => t.getBoundingClientRect().top >= e.getBoundingClientRect().bottom))).toBe(true);
    const before = await inside.evaluate((e) => e.outerHTML);
    const cut = await readSvg(page, await take(page, "svg"));
    expect(cut.boxes["api-application"]!.text).not.toMatch(/Container|Sensitive/);
    await expect(page.locator("[data-picture]")).toHaveCount(0);
    expect(await inside.evaluate((e) => e.outerHTML)).toBe(before);
    expect(stopped).toEqual([]);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test("shows no control for writing", async ({ page, site }) => {
    await open(page, site);
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    for (const id of ["palette", "undo", "redo", "testing-toggle", "bmo-menu", "new-draft", "draft-list", "open-import", "add-comment", "role-start-draft"]) {
      await expect(page.getByTestId(id), id).toHaveCount(0);
    }
    await expect(page.getByRole("button", { name: /^(add|new|delete|import)/i })).toHaveCount(0);
  });

  test('the bell has no "Since you looked" section and the page asks for no notices (they are per person and per browser)', async ({ page, site }) => {
    await open(page, site);
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await page.getByTestId("notifications").click();
    const panel = page.getByTestId("notifications-panel");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("Earlier in this tab");
    await expect(panel.locator("[data-notices-head]")).toHaveCount(0);
    await expect(panel).not.toContainText("Since you looked");
    expect(await page.evaluate(() => window.__DP_EXPORT_MISSES__ ?? [])).toEqual([]);
  });

  test("shows no backtrack control on a flow step or a connector stage", async ({ page, site }) => {
    await page.goto(`${site.url}#/d/flow-sign-in`);
    await page.getByTestId("breadcrumb").waitFor();
    await page.getByTestId("step-next").click();
    await expect(page.getByTestId("step-data")).toBeVisible();
    await expect(page.getByTestId("flow-backtrack")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /backtrack/i })).toHaveCount(0);

    const connector = "connector-mainframe-banking-system--statement-store";
    await page.goto(`${site.url}#/d/${connector}`);
    await page.reload();
    await page.getByTestId("breadcrumb").waitFor();
    const stages = page.locator('[data-testid^="node-stage:"]');
    await expect(stages.first()).toBeVisible();
    await stages.first().click();
    await expect(page.getByTestId("stage-sample").or(page.getByTestId("step-details")).first()).toBeVisible();
    await expect(page.getByTestId("stage-backtrack")).toHaveCount(0);
    await expect(page.getByTestId("pd-backtrack-0")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /backtrack/i })).toHaveCount(0);
  });

  test("sends nothing and changes nothing on Delete and Ctrl+Z with a box selected", async ({ page, site }) => {
    const w = watch(page);
    await open(page, site);
    const nodes = page.locator(".react-flow__node");
    const boxes = page.locator('[data-testid^="node-"]');
    await expect(boxes.first()).toBeVisible();
    const before = await nodes.count();
    const mark = w.seen.length;
    await boxes.first().click();
    await page.keyboard.press("Delete");
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await page.keyboard.press("ControlOrMeta+x");
    await page.keyboard.press("ControlOrMeta+v");
    await page.keyboard.press("ControlOrMeta+d");
    await page.waitForTimeout(500);
    expect(await nodes.count()).toBe(before);
    expect(w.seen.slice(mark).filter((s) => !s.startsWith("GET file:"))).toEqual([]);
    expect(w.bad).toEqual([]);
    // the same with a double click on a box (the name edit) and a drag: no dialog of a write, no request
    await boxes.first().dblclick();
    await page.keyboard.press("Escape");
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
    expect(await page.evaluate(() => window.__DP_EXPORT_MISSES__ ?? [])).toEqual([]);
  });

  test("shows an element's key code as text only, and asks for no check of it (Wave 5a)", async ({ page, site }) => {
    const w = watch(page);
    await open(page, site);
    await page.evaluate(() => (window.location.hash = `#/d/${encodeURIComponent("components-api-application")}`));
    await page.getByTestId("node-sign-in-controller").click();
    const section = page.getByTestId("key-code");
    await expect(section).toBeVisible();
    await expect(section.getByTestId("key-code-row")).toHaveText([/sample_code\/api\/sign_in\.py: sign_in \(line 6\)/, /sample_code\/api\/security\.py: authenticate \(line 13\)/]);
    for (const id of ["key-code-open", "key-code-remove", "key-code-search", "key-code-file-pick", "key-code-hints", "key-code-propose", "key-code-check"])
      await expect(section.getByTestId(id), id).toHaveCount(0);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
    expect(await page.evaluate(() => window.__DP_EXPORT_MISSES__ ?? [])).toEqual([]);
  });

  test("opens the reference notes read-only, and a decision's local link with its stored path", async ({ page, site }) => {
    const w = watch(page);
    await open(page, site);
    await page.getByTestId("reference-btn").click();
    await expect(page.getByTestId("reference-page")).toContainText("Pattern and anti-pattern write-ups");
    await expect(page.getByTestId("reference-page")).not.toContainText("Edit or delete");
    await page.getByTestId("reference-project-entity-trap").click();
    await expect(page.getByTestId("reference-entry")).toContainText("Entity Trap");
    await expect(page.getByTestId("reference-entry")).toContainText("Summary");
    for (const id of ["reference-starters", "reference-new", "reference-edit", "reference-delete"]) await expect(page.getByTestId(id), id).toHaveCount(0);

    await page.goto(`${site.url}#/d/landscape?p=decisions/0006`);
    const links = page.getByTestId("decision-links");
    await expect(links).toContainText("Security review notes");
    await expect(links.locator(".dec-link-path").first()).toHaveText("~/specs/data-masking-review.pdf");
    await expect(page.getByTestId("decision-link-copy-2")).toBeVisible();
    // The path stands once, beside the link's own title.
    expect((await links.textContent())!.split("~/specs/data-masking-review.pdf")).toHaveLength(2);
    // The checklist is not in this export: the page says so, not that the item does not exist.
    await expect(page.getByTestId("decision-assumptions")).toHaveText("This decision rests on 1 item of the checklist. No item of the checklist is part of this snapshot.");
    await expect(page.getByTestId("decision-record")).not.toContainText("Not in the checklist");
    expect(await page.evaluate(() => window.__DP_EXPORT_MISSES__ ?? [])).toEqual([]);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test("with the checklist in it, a decision names the items it rests on and says which one is not there; a link without its path stands once", async ({ page, site: _site }) => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-export-choices-"));
    try {
      const root = path.join(base, "project");
      initProject(root, { demo: true });
      const decisions = path.join(root, "architecture", "decisions");
      const file = path.join(
        decisions,
        fs.readdirSync(decisions).find((f) => f.startsWith("0006-"))!,
      );
      const text = fs.readFileSync(file, "utf-8").replace("assumptions: [k-0de0000001]", "assumptions: [k-0de0000001, k-0de00000ff]");
      fs.writeFileSync(file, `${text.trimEnd()}\n- [design.pdf](local:~/specs/design.pdf)\n`);
      const out = path.join(base, "site");
      const result = await exportHtml({ root, out, date: "2026-12-01", with: ["checklist"], without: ["local-paths"] });
      writeExport(result.outDir, result.files);
      const w = watch(page);
      await page.goto(`file://${out}/index.html#/d/landscape?p=decisions/0006`);
      await expect(page.getByTestId("decision-assumption-k-0de0000001")).toBeVisible();
      await expect(page.getByTestId("decision-assumption-k-0de0000001")).not.toContainText("k-0de0000001");
      await expect(page.getByTestId("decision-assumption-k-0de0000001")).not.toContainText("Not in the checklist");
      await expect(page.getByTestId("decision-assumption-k-0de00000ff")).toHaveText("Not in the checklist");
      const links = page.getByTestId("decision-links").locator("li");
      await expect(links.nth(2)).toHaveText("Security review notes data-masking-review.pdf (file name only) — Kept by the security team; ask them for a copy");
      await expect(links.nth(3)).toHaveText("design.pdf (file name only)");
      expect(w.bad).toEqual([]);
      expect(w.errors).toEqual([]);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  test("opens Data access, downloads the same CSV as the app, and the help card has no People link", async ({ page, site }) => {
    const w = watch(page);
    await open(page, site);
    await page.getByTestId("access-btn").click();
    await expect(page.getByTestId("access-page")).toBeVisible();
    // The letters and the old write marker are drawn from the snapshot.
    await page.getByTestId("access-tab-container").click();
    await expect(page.getByTestId("access-cell-api-application-users-database").locator(".access-own")).toHaveText("CRU");
    await expect(page.getByTestId("access-cell-api-application-access_log-database").locator(".access-legacy-mark")).toBeVisible();
    await expect(page.getByTestId("access-cell-single-page-application-users-database").locator(".access-reach")).toHaveCount(1);
    // No link out of the export: the legend has no People or Data page link.
    await expect(page.getByTestId("access-link-people")).toHaveCount(0);
    await expect(page.getByTestId("access-link-data")).toHaveCount(0);
    // A cell opens its detail by keyboard.
    await page.getByTestId("access-cell-api-application-users-database").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("access-detail")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("access-detail")).toHaveCount(0);

    // The CSV of the exported page has the rows the app itself writes for the same model.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-export-app-"));
    try {
      initProject(root, { demo: true });
      const state = await (await createApp(root).request("/api/state")).json();
      const expected = accessCsv(filterAccessMatrix(accessMatrix(state.elements, state.relationships, null), { rowKind: "container" }), { bom: true });
      const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("access-csv").click()]);
      expect(dl.suggestedFilename()).toBe("data-access-containers.csv");
      const text = fs.readFileSync((await dl.path())!, "utf-8");
      expect(text).toBe(expected);
      expect(text.startsWith("\uFEFFRow type,Row ID,Row,Held by ID,Held by,Data,Sensitive,Own letters,Can reach,Legacy write\r\n")).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }

    // The help card: the hint is there, the link to People and permissions is not.
    await page.getByTestId("access-close").click();
    await page.keyboard.press("?");
    await expect(page.locator(".hints")).toContainText("Data access: the Data access button");
    await expect(page.getByTestId("help-link-hint-data-access-page")).toHaveCount(0);
    // The snapshot has no search of dp's help, and says so.
    await page.getByTestId("help-search").fill("apply a draft");
    await expect(page.getByTestId("help-search-problem")).toHaveText("Search is not available in this snapshot.");
    await expect(page.getByTestId("help-result-0")).toHaveCount(0);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test("has no Reload on Findings, and a help card that speaks only of what the page holds", async ({ page, site }) => {
    await open(page, site);
    await page.getByTestId("findings-btn").click();
    await expect(page.getByTestId("findings")).toBeVisible();
    await expect(page.getByTestId("findings-reload")).toHaveCount(0);
    await page.getByTestId("findings-close").click();
    await page.keyboard.press("?");
    const hints = page.locator(".hints");
    await expect(hints).toContainText("Findings: the Findings button");
    await expect(hints).toContainText("characteristic, cost or findings;");
    for (const gone of ["Metrics:", "Rules:", "Checklist:", "Comments:", "Your own agent", "Add: drag"]) await expect(hints).not.toContainText(gone);
    const keys = page.getByTestId("help-shortcuts");
    await expect(keys).toContainText("Find an object");
    for (const gone of ["Undo", "Rename", "Delete the selected", "Copy, paste", "checklist"]) await expect(keys).not.toContainText(gone);
    await expect(page.getByTestId("help-testing-shortcuts")).toHaveCount(0);
  });

  test("filters and keys on the exported Data access page, and a condition and a variant flow are shown read-only", async ({ page, site }) => {
    await open(page, site);
    await page.getByTestId("access-btn").click();
    await page.getByTestId("access-tab-container").click();
    await page.getByTestId("access-sensitive").check();
    await expect(page.getByTestId("access-col-database-access_log")).toHaveCount(0);
    await expect(page.getByTestId("access-col-database-users")).toBeVisible();
    await page.getByTestId("access-close").click();
    await page.goto(`${site.url}#/d/components-payments-service`);
    await expect(page.getByTestId("cond-chip-payment-orchestrator--fraud-check-client")).toHaveText("instant-low-value = off");
    await page.getByTestId("line-filter").selectOption("plain");
    await expect(page.getByTestId("line-filter-notice")).toContainText("1 line hidden");
    await page.goto(`${site.url}#/d/flow-make-a-payment`);
    await expect(page.getByTestId("variant-tabs")).toBeVisible();
    await page.getByTestId("variant-compare").selectOption("B");
    await expect(page.getByTestId("variant-only-8")).toBeVisible();
    await page.getByTestId("variant-tab-B").click();
    await expect(page.getByTestId("variant-tab-B")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("make-variant")).toHaveCount(0);
  });
});

test("the window attribute data-narrow follows the width: on at 900px, off at 901px", async ({ page, site }) => {
  await open(page, site);
  await sizeTo(page, 900, 800);
  expect(await page.evaluate(() => document.documentElement.hasAttribute("data-narrow"))).toBe(true);
  await sizeTo(page, 901, 800);
  expect(await page.evaluate(() => document.documentElement.hasAttribute("data-narrow"))).toBe(false);
});
