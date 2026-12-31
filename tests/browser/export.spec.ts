/** The exported page opened from a file: address, as a folder and as one file: every diagram and flow of the demo opens, nothing is requested from outside, nothing is written, no control for writing is shown; the Data access page and its CSV work, and the help card has no link to People and permissions; attached files open or download when they are in it, and a damaged page says what it cannot show. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, type Locator, type Page } from "@playwright/test";
import { BANK_DIR, exportAssetsDir, initProject } from "../../src/core/project.js";
import { createApp } from "../../src/server/app.js";
import { accessCsv, accessMatrix, filterAccessMatrix } from "../../src/shared/dataAccess.js";
import { elementsCsv } from "../../src/shared/elementsCsv.js";
import { exportHtml, writeResult } from "../../src/export/exportHtml.js";
import { readAnswers } from "../../src/export/exportReport.js";
import { lazyFile } from "../../src/export/snapshot.js";
import type { AppState, Diagram } from "../../src/shared/types.js";
import { docx, PDF, PNG } from "../unit/attachmentFiles.js";
import { plain as base, sizeTo } from "./fixtures.js";
import { asNear, keyOnScreen, logoAddressesIn, logosIn, looksOf, readPng, readSvg, take } from "./pictureHelpers.js";

/** The two forms of an export, by the name a test gives them. */
const FORMS = ["a folder", "one file"] as const;
type Form = (typeof FORMS)[number];
/** The `file:` address of the page of each form. */
type Addresses = Record<Form, string>;

interface Site {
  /** The `file:` address of index.html. */
  url: string;
  /** The same export as one file. */
  oneFile: string;
  state: AppState;
  project: string;
  /** Each diagram and flow key with how many boxes it has. */
  keys: { key: string; nodes: number; first: string | null; last: string | null }[];
}

declare global {
  interface Window {
    __DP_EXPORT__?: { answers: Record<string, unknown> };
    __DP_EXPORT_MISSES__?: string[];
    /** What the page's policy stopped (`watchPolicy`). */
    __stopped?: string[];
  }
}

/** Export the project at `root` in both forms into the folder `to`. */
async function bothForms(root: string, to: string, choice: { with?: string[] } = {}) {
  const o = { root, date: "2026-12-01", ...choice };
  const folder = await exportHtml({ ...o, out: path.join(to, "site") });
  const one = await exportHtml({ ...o, out: path.join(to, "snapshot.html"), singleFile: true });
  for (const r of [folder, one]) writeResult(r);
  const urls: Addresses = { "a folder": pathToFileURL(path.join(to, "site", "index.html")).href, "one file": pathToFileURL(path.join(to, "snapshot.html")).href };
  return { urls, folder, one };
}

/** The files of `filedProject`, by name. `gone.txt` is attached, and is not in the store when the project is exported. */
const FILES = {
  "board.png": PNG,
  "spec.pdf": PDF,
  "plan.docx": docx(),
  "runbook.md": Buffer.from("# Runbook\n\nRestart with <b>care</b> </script><!--\u2028 and Gr\u00fc\u00dfe.\n"),
  "gone.txt": Buffer.from("Not here any more.\n"),
};
type FileName = keyof typeof FILES;

interface Filed {
  urls: Addresses;
  hashes: Record<FileName, string>;
}

/** Calls of the app of the project at `root`, in process. */
function calls(root: string) {
  const app = createApp(root);
  return async (method: string, at: string, body: unknown, headers: Record<string, string> = { "Content-Type": "application/json" }): Promise<{ id: string; hash: string }> => {
    const r = await app.request(`/api${at}`, { method, headers, body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) });
    if (r.status !== 200) throw new Error(`${method} ${at}: ${r.status} ${await r.text()}`);
    return (await r.json()) as { id: string; hash: string };
  };
}

/** A shop of two containers, exported with its files: all of FILES on Web, and on the note of Api, a decision and a comment. No box has a place. */
async function filedProject(base: string): Promise<Filed> {
  const root = path.join(base, "project");
  initProject(root, { name: "Shop" });
  const call = calls(root);
  for (const e of [{ kind: "softwareSystem", name: "Shop" }, ...["Web", "Api"].map((name) => ({ kind: "container", name, parentId: "shop" }))]) await call("POST", "/elements", e);
  await call("POST", "/relationships", { sourceId: "web", destinationId: "api", description: "Calls" });
  const hashes = {} as Record<FileName, string>;
  for (const [name, bytes] of Object.entries(FILES))
    hashes[name as FileName] = (await call("POST", "/attachments", bytes, { "Content-Type": "application/octet-stream", "X-DP-Upload": "1", "X-DP-Name": name })).hash;
  const add = (...names: FileName[]) => ({ add: names.map((name) => ({ hash: hashes[name], name })) });
  await call("POST", "/elements/web/attachments", add("board.png", "spec.pdf", "plan.docx", "runbook.md", "gone.txt"));
  await call("PATCH", "/elements/api", {
    notes: `The board: ![the board](attachment:${hashes["board.png"]}) and [the book](attachment:${hashes["runbook.md"]}), not ![lost](attachment:${hashes["gone.txt"]}).`,
  });
  await call("POST", "/decisions", { title: "Keep a runbook", attachments: add("board.png", "runbook.md") });
  await call("POST", "/comments", {
    kind: "comment",
    target: { type: "element", id: "web" },
    diagram: "containers-shop",
    text: "See the board.",
    author: "Dana",
    attachments: add("board.png", "runbook.md"),
  });
  fs.rmSync(path.join(root, "architecture", "attachments", `${hashes["gone.txt"]}.txt`));
  const { urls } = await bothForms(root, base, { with: ["attachments"] });
  return { urls, hashes };
}

const test = base.extend<{ site: Site; filed: Filed }, { siteFolder: Site | null; filedFolder: Filed | null }>({
  siteFolder: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      if (!exportAssetsDir()) return use(null);
      const base = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-export-"));
      const root = path.join(base, "project");
      initProject(root, { demo: true, from: BANK_DIR });
      fs.rmSync(path.join(root, "architecture", "drafts"), { recursive: true, force: true });
      const { urls, folder: result } = await bothForms(root, base);
      const { answers } = readAnswers(result.files);
      const keys = [...answers.keys()]
        .filter((k) => k.startsWith("/diagrams/"))
        .map((k) => {
          const nodes = (answers.get(k) as Diagram).nodes ?? [];
          return { key: decodeURIComponent(k.slice("/diagrams/".length)), nodes: nodes.length, first: nodes[0]?.id ?? null, last: nodes[nodes.length - 1]?.id ?? null };
        });
      await use({ url: urls["a folder"], oneFile: urls["one file"], state: answers.get("/state") as AppState, project: result.report.project, keys });
      fs.rmSync(base, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
  filedFolder: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      if (!exportAssetsDir()) return use(null);
      const base = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-export-files-"));
      await use(await filedProject(base));
      fs.rmSync(base, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
  filed: async ({ filedFolder }, use, testInfo) => {
    testInfo.skip(!filedFolder, "The export UI is not built (static-export/)");
    await use(filedFolder!);
  },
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

/** Keep what the page's policy stops, by the event of the browser and by what it says on the console. */
async function watchPolicy(page: Page): Promise<() => Promise<string[]>> {
  const said: string[] = [];
  page.on("console", (m) => (m.type() === "error" || /security policy/i.test(m.text())) && said.push(m.text()));
  await page.addInitScript(() => {
    window.__stopped = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__stopped!.push(`${e.effectiveDirective} ${e.blockedURI}`));
  });
  return async () => [...said, ...(await page.evaluate(() => window.__stopped!))];
}

const misses = (page: Page) => page.evaluate(() => window.__DP_EXPORT_MISSES__ ?? []);

/** Whether the page has started elkjs, which lays a diagram out. */
const hasLayout = (page: Page) => page.evaluate(() => typeof (window as { ELK?: unknown }).ELK === "function");

/** The page shows this diagram: its answer was read, and the last part of the breadcrumb is made from it. It can be in the page with no width, where the diagram lies deep. */
const shown = (page: Page, key: string): Locator => page.locator(`[data-testid="crumb-${key}"].active`);

/** Close the dialog of an attached file with Escape, which it takes from when it has the focus. */
async function closeFile(page: Page): Promise<void> {
  const dialog = page.getByTestId("attachment-dialog");
  await expect.poll(() => dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

/** Go to each diagram by its address; what was not drawn, with why. */
async function notDrawn(page: Page, keys: Site["keys"], browserName: string): Promise<string[]> {
  const failures: string[] = [];
  for (const { key, nodes, first, last } of keys) {
    // WebKit refuses more than 100 history.replaceState calls in 10 seconds (the app writes the address on every move): pace the moves there.
    if (browserName === "webkit") await page.waitForTimeout(250);
    await page.evaluate((k) => (window.location.hash = `#/d/${encodeURIComponent(k)}`), key);
    try {
      await shown(page, key).waitFor({ state: "attached", timeout: 8000 });
      if (nodes > 0) {
        await page.getByTestId(`node-${first}`).waitFor({ timeout: 8000 });
        await page.getByTestId(`node-${last}`).waitFor({ timeout: 8000 });
      } else await page.getByTestId("canvas").waitFor({ timeout: 8000 });
    } catch (e) {
      failures.push(`${key}: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  return failures;
}

const WRITING = [
  "palette",
  "undo",
  "redo",
  "testing-toggle",
  "bmo-menu",
  "new-draft",
  "draft-list",
  "open-import",
  "add-comment",
  "role-start-draft",
  "attach-button",
  "reference-new",
  "decision-new",
];
/** No control for writing is on the page. */
async function writesNothing(page: Page): Promise<void> {
  for (const id of WRITING) await expect(page.getByTestId(id), id).toHaveCount(0);
  await expect(page.locator("[data-testid^=attachment-remove-]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^(add|new|delete|import)/i })).toHaveCount(0);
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
    expect(await notDrawn(page, site.keys, browserName)).toEqual([]);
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
    const noRoom = () => inside.evaluate((e) => [...e.querySelectorAll(".c4-type, .c4-desc")].some((t) => t.getBoundingClientRect().left >= e.getBoundingClientRect().right));
    expect(await asNear(page, noRoom)).toBe(true);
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
    await writesNothing(page);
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
      initProject(root, { demo: true, from: BANK_DIR });
      const decisions = path.join(root, "architecture", "decisions");
      const file = path.join(
        decisions,
        fs.readdirSync(decisions).find((f) => f.startsWith("0006-"))!,
      );
      const text = fs.readFileSync(file, "utf-8").replace("assumptions: [k-0de0000001]", "assumptions: [k-0de0000001, k-0de00000ff]");
      fs.writeFileSync(file, `${text.trimEnd()}\n- [design.pdf](local:~/specs/design.pdf)\n`);
      const out = path.join(base, "site");
      const result = await exportHtml({ root, out, date: "2026-12-01", with: ["checklist"], without: ["local-paths"] });
      writeResult(result);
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
      initProject(root, { demo: true, from: BANK_DIR });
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
    // What needs a server is not offered: the search of dp's help, what is new, a report and the tour.
    await expect(page.locator('[data-testid^="help-entry-"]')).toHaveCount(3);
    await expect(page.getByTestId("help-search")).toHaveCount(0);
    await page.getByTestId("help-entry-work").click();
    await expect(page.locator(".hints")).toContainText("Data access: the Data access button");
    await expect(page.getByTestId("help-link-hint-data-access-page")).toHaveCount(0);
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test("has no Look again on Findings, and a help card that speaks only of what the page holds", async ({ page, site }) => {
    await open(page, site);
    await page.getByTestId("findings-btn").click();
    await expect(page.getByTestId("findings")).toBeVisible();
    await expect(page.getByTestId("findings-reload")).toHaveCount(0);
    await page.getByTestId("findings-close").click();
    await page.keyboard.press("?");
    await page.getByTestId("help-entry-work").click();
    const hints = page.locator(".hints");
    await expect(hints).toContainText("Findings: the Findings button");
    await expect(hints).toContainText("characteristic, cost or findings;");
    for (const gone of ["Metrics:", "Rules:", "Checklist:", "Comments:", "Your own agent", "Add: drag"]) await expect(hints).not.toContainText(gone);
    await page.getByTestId("help-back").click();
    await page.getByTestId("help-entry-keys").click();
    const keys = page.getByTestId("help-shortcuts");
    await expect(keys).toContainText("Search this project for anything");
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

for (const form of FORMS)
  test(`${form}: the theme is the one of the reader's computer, and Settings changes it, without a style the page policy would stop`, async ({ page, site }) => {
    const stopped = await watchPolicy(page);
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(form === "one file" ? site.oneFile : site.url);
    await expect(page.getByTestId("snapshot-banner")).toBeVisible();
    const theme = () => page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor]);
    expect(await theme()).toEqual(["light", "rgb(243, 244, 246)"]);
    await page.getByTestId("settings-btn").click();
    await page.getByTestId("theme-dark").check();
    await expect.poll(theme).toEqual(["dark", "rgb(18, 20, 23)"]);
    await page.getByTestId("theme-system").check();
    await expect.poll(theme).toEqual(["light", "rgb(243, 244, 246)"]);
    expect(await stopped()).toEqual([]);
  });

for (const form of FORMS)
  test(`${form}: the logos of its technologies are in it and are drawn, also in a downloaded picture, and the page policy stops nothing`, async ({ page, site }) => {
    const w = watch(page);
    const stopped = await watchPolicy(page);
    const url = form === "one file" ? site.oneFile : site.url;
    await page.goto(`${url}#/d/components-payments-service`);
    const label = page.getByTestId("edge-event-publisher--payment-events");
    expect(await logosIn(label)).toEqual(["Kafka", "JSON"]);
    await page.getByTestId("dock-tech").click();
    await page.getByTestId("overlay-@tech").click();
    expect(await logosIn(page.getByTestId("badge-session-cache"))).toEqual(["Redis"]);
    const onScreen = await page.locator(".react-flow__viewport img.tech-logo").evaluateAll((all) => all.map((i) => i.getAttribute("src")!));
    const file = await take(page, "svg");
    const [svg, inFile] = [await readSvg(page, file), logoAddressesIn(fs.readFileSync(file, "utf-8"))];
    expect(inFile).toEqual(expect.arrayContaining(onScreen));
    expect(svg.logos).toHaveLength(inFile.length);
    // Each is drawn in the PNG: a place without its logo has the one colour of what is behind it.
    const png = await readPng(page, await take(page, "png"), svg.logos);
    expect(Math.min(...png.colours)).toBeGreaterThan(20);
    await expect(page.getByTestId("error")).toHaveCount(0);
    expect(await misses(page)).toEqual([]);
    expect(w.seen.filter((r) => !/^GET (data|blob|file):/.test(r))).toEqual([]);
    expect(await stopped()).toEqual([]);
    expect(w.errors).toEqual([]);
  });

test.describe("an export as one file", () => {
  /** Requests for something that is not already in the page: its pictures have data: and blob: addresses. */
  const outside = (seen: readonly string[]) => seen.filter((r) => !/^GET (data|blob):/.test(r));

  test("every diagram and flow of the demo draws from the one file, which asks for nothing else, and its policy stops nothing", async ({ page, site, browserName }) => {
    test.setTimeout(240_000);
    const w = watch(page);
    const stopped = await watchPolicy(page);
    await page.goto(site.oneFile);
    await expect(page.getByTestId("snapshot-banner")).toContainText(site.project);
    expect(await notDrawn(page, site.keys, browserName)).toEqual([]);
    expect(outside(w.seen)).toEqual([`GET ${site.oneFile}`]);
    expect(await stopped()).toEqual([]);
    expect(await misses(page)).toEqual([]);
    expect(w.errors).toEqual([]);
    await writesNothing(page);
  });

  test("where no script runs, the page says so inside the window; where it runs, the sentence is not shown", async ({ page, browser, site }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const still = await context.newPage();
    await still.goto(site.oneFile);
    // Read in the page: a locator reads no text from a noscript.
    const said = await still.evaluate(() => {
      const n = document.querySelector("noscript")!;
      const { top, bottom } = n.getBoundingClientRect();
      return { text: n.textContent, top, bottom, window: innerHeight };
    });
    expect(said.text).toContain("This page needs JavaScript");
    expect(said.bottom).toBeGreaterThan(said.top);
    expect(said.top).toBeGreaterThanOrEqual(0);
    expect(said.bottom).toBeLessThan(said.window);
    await context.close();
    await page.goto(site.oneFile);
    await expect(page.locator("noscript")).toBeHidden();
  });

  test("a note, a decision, a picture, the elements as CSV and an address that is loaded again work as in the folder, and there is no control for writing", async ({ page, site }) => {
    const w = watch(page);
    const stopped = await watchPolicy(page);
    await page.goto(`${site.oneFile}#/d/containers-internet-banking-system`);
    await page.getByTestId("node-api-application").waitFor();
    const svg = await readSvg(page, await take(page, "svg"));
    expect(svg.title).toBe("Container diagram of Internet Banking System");
    expect(svg.key).toEqual(await keyOnScreen(page));
    const png = await readPng(page, await take(page, "png"), [svg.titleArea!]);
    expect([png.w, png.h]).toEqual([svg.w * 2, svg.h * 2]);
    await page.getByTestId("export").click();
    const [csv] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-csv").click()]);
    expect(csv.suggestedFilename()).toBe("elements.csv");
    expect(fs.readFileSync((await csv.path())!, "utf-8")).toBe(elementsCsv(site.state.elements, site.state.tagGroups, { bom: true }));
    await writesNothing(page);

    // A move inside the page, then the address that it left is loaded again.
    await page.getByTestId("crumb-landscape").click();
    await expect(shown(page, "landscape")).toBeAttached();
    await page.getByTestId("reference-btn").click();
    await page.getByTestId("reference-project-entity-trap").click();
    await expect(page.getByTestId("reference-entry")).toContainText("Entity Trap");
    await page.reload();
    await expect(page.getByTestId("reference-entry")).toContainText("Entity Trap");
    await writesNothing(page);
    await page.goto(`${site.oneFile}#/d/landscape?p=decisions/0006`);
    await expect(page.getByTestId("decision-links")).toContainText("Security review notes");
    await writesNothing(page);

    // The page itself, once for each time it was loaded.
    expect([...new Set(outside(w.seen).map((r) => r.split("#")[0]))]).toEqual([`GET ${site.oneFile}`]);
    expect(await stopped()).toEqual([]);
    expect(await misses(page)).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test("the block of a diagram that was damaged: the page says that the copy is damaged and stays there, and the others open", async ({ page, filed }, testInfo) => {
    const html = fs.readFileSync(new URL(filed.urls["one file"]), "utf-8");
    /** The page with the data of this diagram made unreadable. */
    const damaged = (key: string) => {
      const start = `<script type="application/json" id="${lazyFile(`/diagrams/${key}`)}">`;
      expect(html.split(`${start}{`)).toHaveLength(2);
      const file = testInfo.outputPath(`${key}.html`);
      fs.writeFileSync(file, html.replace(`${start}{`, `${start}{{`));
      return pathToFileURL(file).href;
    };
    const w = watch(page);
    const others = async () => {
      await page.evaluate(() => (window.location.hash = "#/d/context-shop"));
      await expect(shown(page, "context-shop")).toBeAttached();
      await expect(page.getByTestId("node-shop")).toBeVisible();
    };
    await page.goto(`${damaged("containers-shop")}#/d/containers-shop`);
    const says = /Could not load the diagram: This copy is damaged or not complete\. Ask for a new one\./;
    await expect(page.getByTestId("error")).toHaveText(says);
    expect(new URL(page.url()).hash).toBe("#/d/containers-shop");
    await others();
    await page.goto(`${damaged("landscape")}#/d/landscape`);
    await expect(page.getByTestId("error")).toHaveText(says);
    await others();
    expect(w.errors).toEqual([]);
  });

  test("a line whose ID is the name of a part of the page is in the way of nothing: that diagram opens, and boxes without a place are laid out", async ({ page }) => {
    test.skip(!exportAssetsDir(), "The export UI is not built (static-export/)");
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-export-ids-"));
    try {
      const root = path.join(base, "project");
      initProject(root, { name: "Shop" });
      const call = calls(root);
      for (const e of [
        { kind: "person", name: "Ana" },
        { kind: "person", name: "Ben" },
        { kind: "softwareSystem", name: "Shop" },
        ...["Web", "Api"].map((name) => ({ kind: "container", name, parentId: "shop" })),
      ])
        await call("POST", "/elements", e);
      for (const [sourceId, destinationId] of [
        ["ana", "shop"],
        ["ben", "shop"],
        ["web", "api"],
      ])
        await call("POST", "/relationships", { sourceId, destinationId, description: "Uses" });
      // Boxes with a place on the landscape: the layout is not needed before its lines are on the page.
      await call("PUT", "/diagrams/landscape/positions", { positions: { ana: { x: 0, y: 0 }, ben: { x: 0, y: 300 }, shop: { x: 500, y: 100 } } });
      const file = path.join(root, "architecture", "workspace.json");
      const ids = { "ana--shop": lazyFile("/diagrams/containers-shop"), "ben--shop": "assets/diagram-layout.js" };
      let text = fs.readFileSync(file, "utf-8");
      for (const [id, name] of Object.entries(ids)) text = text.replaceAll(`"${id}"`, JSON.stringify(name));
      fs.writeFileSync(file, text);
      const { urls } = await bothForms(root, base);
      for (const form of FORMS) {
        await page.goto(`${urls[form]}#/d/landscape`);
        // The two lines of the landscape have those IDs in the page.
        for (const name of Object.values(ids)) await expect(page.locator(`path[id="${name}"]`), form).toHaveCount(1);
        await page.evaluate(() => (window.location.hash = "#/d/containers-shop"));
        await expect(shown(page, "containers-shop"), form).toBeAttached();
        for (const id of ["web", "api"]) await expect(page.getByTestId(`node-${id}`), form).toBeVisible();
        await expect(page.getByTestId("error"), form).toHaveCount(0);
        expect(await hasLayout(page), form).toBe(true);
        expect(await misses(page), form).toEqual([]);
      }
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

test.describe("attached files in an exported page", () => {
  /** Open the panel of a box of the shop's containers. */
  const panelOf = async (page: Page, id: string) => {
    await page.getByTestId(`node-${id}`).click();
    await expect(page.getByTestId("object-panel")).toBeVisible();
  };
  const openShop = async (page: Page, url: string) => {
    await page.goto(`${url}#/d/containers-shop`);
    await expect(page.getByTestId("node-web")).toBeVisible();
  };

  for (const form of FORMS) {
    test(`${form}: a picture and a text open in a dialog, a PDF and a Word file are saved as they are, and one that is not in the export stays shut`, async ({ page, context, filed }) => {
      const w = watch(page);
      const stopped = await watchPolicy(page);
      const tabs: string[] = [];
      context.on("page", (p) => tabs.push(p.url()));
      await openShop(page, filed.urls[form]);
      expect(await hasLayout(page)).toBe(true); // no box has a place: the page laid them out itself
      await panelOf(page, "web");
      const section = page.getByTestId("section-attachments");
      const file = (name: FileName) => section.getByTestId(`attachment-${filed.hashes[name]}`);
      const dialog = page.getByTestId("attachment-dialog");
      const drawn = (img: Locator) => expect.poll(() => img.evaluate((e: HTMLImageElement) => [e.complete, e.naturalWidth, e.naturalHeight])).toEqual([true, 1, 1]);

      await drawn(file("board.png").locator("img"));
      await file("board.png").click();
      await drawn(dialog.locator("img"));
      await dialog.getByRole("button", { name: "Close" }).click();
      await expect(dialog).toHaveCount(0);
      // Twice: a file is not kept after it was shown.
      for (let i = 0; i < 2; i++) {
        await file("runbook.md").click();
        await expect(page.getByTestId("attachment-text")).toBeVisible();
        expect(await page.getByTestId("attachment-text").textContent()).toBe(FILES["runbook.md"].toString("utf-8"));
        await closeFile(page);
      }
      for (const [name, size] of [
        ["spec.pdf", `${PDF.length} B`],
        ["plan.docx", `${FILES["plan.docx"].length} B`],
      ] as const) {
        await expect(file(name)).toHaveAccessibleName(`Download ${name}, ${size}`);
        for (let i = 0; i < 2; i++) {
          const [dl] = await Promise.all([page.waitForEvent("download"), file(name).click()]);
          expect(dl.suggestedFilename()).toBe(name);
          expect(fs.readFileSync((await dl.path())!).equals(FILES[name]), name).toBe(true);
        }
      }
      await expect(dialog).toHaveCount(0);

      await expect(file("gone.txt")).toBeDisabled();
      await expect(file("gone.txt")).toContainText("Not in this snapshot");
      // The reason must be read: the chip is marked by its edge, not faded.
      await expect(file("gone.txt")).toHaveCSS("opacity", "1");
      await expect(file("gone.txt")).toHaveCSS("border-top-style", "dashed");
      expect(tabs).toEqual([]);
      await writesNothing(page);
      expect(w.bad.filter((r) => !/^GET (data|blob):/.test(r))).toEqual([]);
      expect(await stopped()).toEqual([]);
      expect(await misses(page)).toEqual([]);
      expect(w.errors).toEqual([]);
    });

    test(`${form}: the files of a note, a decision and a comment open too, and a note shows the name of one that is not in the export`, async ({ page, filed }) => {
      const stopped = await watchPolicy(page);
      await openShop(page, filed.urls[form]);
      const dialog = page.getByTestId("attachment-dialog");
      const [board, runbook] = [`attachment-${filed.hashes["board.png"]}`, `attachment-${filed.hashes["runbook.md"]}`];
      const both = async (where: Locator) => {
        await expect
          .poll(() =>
            where
              .getByTestId(board)
              .locator("img")
              .evaluate((e: HTMLImageElement) => e.naturalWidth),
          )
          .toBe(1);
        await where.getByTestId(board).click();
        await expect(dialog.locator("img")).toBeVisible();
        await closeFile(page);
        await where.getByTestId(runbook).click();
        await expect(page.getByTestId("attachment-text")).toContainText("Restart with <b>care</b>");
        await closeFile(page);
      };
      await page.getByTestId("notes-btn").click();
      const note = page.getByTestId("notes-row-api");
      await both(note);
      await expect(note).toContainText("not [lost].");
      await page.getByTestId("notes-close").click();

      await page.getByTestId("comments-open").click();
      const thread = page.locator("[data-testid^=thread-]").first();
      await expect(thread).toContainText("See the board.");
      await both(thread);

      await page.goto(`${filed.urls[form]}#/d/containers-shop?p=decisions/0001`);
      const record = page.getByTestId("decision-record");
      await expect(record).toContainText("Keep a runbook");
      await both(record);
      expect(await stopped()).toEqual([]);
      expect(await misses(page)).toEqual([]);
    });
  }

  test("the keyboard reaches a file in the panel, which changes nothing: Tab, Enter opens it, Escape closes it and gives the focus back", async ({ page, filed, browserName }) => {
    await openShop(page, filed.urls["one file"]);
    await panelOf(page, "web");
    const section = page.getByTestId("section-attachments");
    await section.locator(".p-section-head").focus();
    const file = (name: FileName) => section.getByTestId(`attachment-${filed.hashes[name]}`);
    // WebKit on macOS goes to every control with Option+Tab, as Safari does.
    const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    for (const name of ["board.png", "spec.pdf", "plan.docx", "runbook.md"] as const) {
      await page.keyboard.press(tab);
      await expect(file(name)).toBeFocused();
    }
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("attachment-text")).toBeVisible();
    await closeFile(page);
    await expect(file("runbook.md")).toBeFocused();
  });

  test("a picture whose block is damaged is not said to be left out: its chip says it cannot be read, and pressing it says why", async ({ page, filed }, testInfo) => {
    const whole = fs.readFileSync(new URL(filed.urls["one file"]), "utf-8");
    // The data block of the picture: the one that says it is a PNG.
    const damaged = whole.replace(/(<script type="application\/json" id="[^"]*">)(\{"mime":"image\/png")/, "$1{$2");
    expect(damaged).not.toBe(whole);
    const at = testInfo.outputPath("damaged-picture.html");
    fs.writeFileSync(at, damaged);
    await openShop(page, pathToFileURL(at).href);
    await panelOf(page, "web");
    const chip = page.getByTestId("section-attachments").getByTestId(`attachment-${filed.hashes["board.png"]}`);
    await expect(chip).toHaveText(/board\.png\s*Cannot be read/);
    await chip.press("Enter");
    await expect(page.getByRole("alert")).toContainText("board.png: This copy is damaged or not complete. Ask for a new one.");
    await expect(chip).toBeFocused();
    // The same picture in a note.
    await page.getByTestId("notes-btn").click();
    await expect(page.getByTestId("notes-row-api")).toContainText("The board: [the board: cannot be read] and");
  });

  test("without the files in the export each stays shut, with its name", async ({ page, site }) => {
    for (const url of [site.url, site.oneFile]) {
      await page.goto(`${url}#/d/containers-internet-banking-system`);
      await page.getByTestId("node-payments-service").click();
      const chip = page.getByTestId("section-attachments").locator("[data-testid^=attachment-]").getByRole("button");
      await expect(chip).toHaveText(/payments-runbook\.md\s*Not in this snapshot/);
      await expect(chip).toBeDisabled();
    }
  });
});
