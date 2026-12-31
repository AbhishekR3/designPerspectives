/** "Export the project as a page…" (Wave 38b, PRO-18): who has it, the way from the choices over the wait and the report to a file with the bytes of the command, the day that the page shows, texts that may be secrets, what ends the making, every refusal where it happened, and the keyboard in a small light window. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import type { Locator, Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { exportAssetsDir, staticDir } from "../../src/core/project.js";
import { presetRoles, rolesPath, serializeRoles } from "../../src/core/roles.js";
import { exportHtml, type ExportOptions } from "../../src/export/exportHtml.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { isoDay } from "../../src/shared/decisionAlerts.js";
import type { RoleDef } from "../../src/shared/types.js";
import { openSite, test as siteTest, watch } from "./exportSite.js";
import { expect, openDiagram, plain, test as base, waitUntil, type Server } from "./fixtures.js";
import { HIDDEN, makePartner, openAs, PARTNER, PEOPLE, tagHidden } from "./hidingHelpers.js";
import { downloaded } from "./pictureHelpers.js";

/** What an export has on this computer while it is made, and until its page was downloaded. */
interface Left {
  /** Its private folders. */
  folders(): string[];
  /** Its processes, by their ID. */
  processes(): string[];
}

/** The server runs in the process of the test: it gets a temporary folder of its own, so that a test sees what an export leaves there. */
const test = base.extend<{ left: Left }>({
  localAdmin: true,
  left: [
    // The browser is there first: it keeps its own files in the folder of the computer.
    async ({ browser: _browser }, use, testInfo) => {
      testInfo.skip(exportAssetsDir() === null, "The export UI is not built (static-export/)");
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-left-"));
      const before = process.env.TMPDIR;
      process.env.TMPDIR = dir;
      const processes = (): string[] =>
        execFileSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf-8", maxBuffer: 16 * 1024 * 1024 })
          .split("\n")
          .map((line) => line.trim().split(/\s+/))
          .filter(([, parent, ...command]) => parent === String(process.pid) && command.join(" ").includes("exportProcess"))
          .map(([pid]) => pid!);
      await use({ folders: () => fs.readdirSync(dir).filter((name) => name.startsWith("dp-export-page-")), processes });
      for (const id of processes()) process.kill(Number(id), "SIGKILL"); // a test that failed can leave one
      if (before === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = before;
      fs.rmSync(dir, { recursive: true, force: true });
    },
    { auto: true },
  ],
});

const dialogOf = (page: Page): Locator => page.getByRole("dialog", { name: "Export the project as a page" });
const report = (page: Page): Locator => page.getByRole("heading", { name: "What you would pass on" });
/** The first step is on screen again. */
const firstStep = (page: Page): Locator => page.getByTestId("export-make");

async function openExport(page: Page): Promise<Locator> {
  await page.getByTestId("export").click();
  await page.getByTestId("export-page-open").click();
  await expect(dialogOf(page)).toBeVisible();
  return dialogOf(page);
}
/** Make the page, and wait for the report. */
async function make(page: Page): Promise<void> {
  await firstStep(page).click();
  await expect(report(page)).toBeFocused({ timeout: 45_000 });
}
const download = (page: Page): Promise<string> => downloaded(page, () => page.getByTestId("export-download").click());

/** The page that `dp export html --single-file` writes for the same choices. The dialog starts with today as the day of the main model, and with none for a git version. */
async function byCommand(server: Server, o: Partial<ExportOptions> = {}): Promise<Buffer> {
  const { single } = await exportHtml({ root: server.root, out: test.info().outputPath("by-command.html"), singleFile: true, ...(o.version ? {} : { date: isoDay() }), ...o });
  return single!.page;
}
/** Not `toEqual`: the difference of two pages of a megabyte says nothing to a reader. */
const same = (file: string, page: Buffer): void => expect(fs.readFileSync(file).equals(page), `${path.basename(file)} is the file of the command`).toBe(true);

async function send(server: Server, method: string, route: string, body: unknown, headers: Record<string, string> = {}): Promise<any> {
  const r = await fetch(`${server.url}api${route}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  const text = await r.text();
  expect(r.status, `${method} ${route}: ${text.slice(0, 300)}`).toBeLessThan(300);
  return JSON.parse(text);
}
const LOCAL = { "X-DP-Local": "1" };

/** Commit the model on the given day, in a repository that is made with the first one. Returns the commit. */
function commit(server: Server, date: string): string {
  const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: server.root, env, encoding: "utf-8" });
  if (!fs.existsSync(path.join(server.root, ".git"))) git("init", "-q", "-b", "main");
  git("add", "architecture");
  git("commit", "-q", "-m", date);
  return git("rev-parse", "HEAD").trim();
}

/** A made-up key, another one for each number. In two pieces: whole, a push of this file would be refused. */
const key = (n: number): string => "sk_live_" + `000${n}aB3dE5fG7hJ2`;

const WEB = "web-application";

test.describe("the row in the Download menu", () => {
  test("is there for a project on this computer, and opens the dialog with the focus in it; Escape gives the focus back", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.getByTestId("export").click();
    await expect(page.getByRole("menuitem", { name: "Export the project as a page…" })).toBeVisible();
    await page.keyboard.press("Escape");
    const dialog = await openExport(page);
    await expect.poll(() => dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("export")).toBeFocused();
  });

  test.describe("of a dP that does not serve this computer alone", () => {
    test.use({ localAdmin: false });
    test("is not there", async ({ page }) => {
      await openDiagram(page, "landscape");
      await page.getByTestId("export").click();
      await expect(page.getByTestId("export-csv")).toBeVisible();
      await expect(page.getByTestId("export-page-open")).toHaveCount(0);
    });
  });

  test.describe("with sign-in", () => {
    test.use({ users: { list: PEOPLE } });
    test("is not there for a person whose role cannot see everything; for the others it is, and they name the role it is for, whose page holds no hidden part", async ({ browser, server }) => {
      await tagHidden(server);
      await makePartner(server);
      const pat = await openAs(browser, server, "pat");
      await openDiagram(pat.page, "landscape");
      await pat.page.getByTestId("export").click();
      await expect(pat.page.getByTestId("export-csv")).toBeVisible();
      await expect(pat.page.getByTestId("export-page-open")).toHaveCount(0);
      await pat.context.close();

      const { page, context } = await openAs(browser, server, "architect");
      await openDiagram(page, "landscape");
      await openExport(page);
      const role = page.getByLabel("Role it is for");
      await expect(role).toBeVisible();
      // Without it nothing is asked of the server: the field says what is missing, and has the focus.
      await firstStep(page).click();
      await expect(page.getByTestId("export-refusal")).toHaveText("Choose the role that this export is for.");
      await expect(role).toBeFocused();
      await expect(role).toHaveAccessibleDescription("Choose the role that this export is for.");
      await role.selectOption({ label: PARTNER.name });
      await expect(page.getByTestId("export-refusal")).toHaveCount(0);
      await make(page);
      const file = await download(page);
      same(file, await byCommand(server, { as: PARTNER.id }));
      expect(fs.readFileSync(file, "utf-8")).not.toContain(HIDDEN.name);
      await context.close();
    });
  });

  siteTest("is not there in an export", async ({ page, site }) => {
    const w = watch(page);
    await openSite(page, site);
    await page.getByTestId("export").click();
    await expect(page.getByTestId("export-csv")).toBeVisible();
    await expect(page.getByTestId("export-page-open")).toHaveCount(0);
    expect(w.bad).toEqual([]);
  });

  plain("is not there in a hub, also on the computer that runs it", async ({ page }, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-export-hub-"));
    copyDemoHub(root);
    const { app } = createHubApp(root, { keys: fixedKey("e2e-test-key"), localAdmin: true });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    try {
      await page.goto(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/`);
      await page.getByTestId("rail-project-payments").click();
      await expect(page.getByTestId("canvas")).toBeVisible();
      await page.getByTestId("export").click();
      await expect(page.getByTestId("export-csv")).toBeVisible();
      await expect(page.getByTestId("export-page-open")).toHaveCount(0);
    } finally {
      (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
      await new Promise((r) => srv.close(r));
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

test.describe("the whole way", () => {
  test("choices, the wait, the report and the download: the saved file is the one of the command, opens from disk and shows the model", async ({ page, context, server, left }) => {
    const note = "Plantednote about the web application";
    await send(server, "PATCH", `/elements/${WEB}`, { notes: note });
    await page.reload();
    await openDiagram(page, "landscape");
    const dialog = await openExport(page);
    await dialog.getByLabel("The Metrics page").check();
    await dialog.getByRole("group", { name: "Leave out" }).getByLabel("Decisions").check();
    await dialog.getByLabel("Day the page shows").fill("2026-12-17");
    await firstStep(page).click();
    await expect(page.getByTestId("export-said")).toHaveText("dP is making the page. That can take half a minute.");
    await expect(page.getByTestId("export-cancel")).toBeFocused();
    await expect(report(page)).toBeFocused({ timeout: 45_000 });

    // The report says what was chosen and what is in it.
    await expect(dialog).toContainText("The main model. The page shows the day 2026-12-17.");
    await expect(page.getByTestId("export-in")).toContainText("the Metrics page, with figures for");
    await expect(page.getByTestId("export-in")).not.toContainText("decision");
    await expect(page.getByTestId("export-out")).toContainText("your choice");
    await expect(page.getByTestId("export-secrets")).toHaveCount(0);
    await expect(
      page
        .getByTestId("export-in")
        .getByRole("listitem")
        .filter({ hasText: /^\d+ notes$/ }),
    ).toHaveCount(1);
    expect(left.folders()).toHaveLength(1);

    const button = page.getByTestId("export-download");
    const file = await download(page);
    expect(path.basename(file)).toMatch(/-2026-12-17\.html$/);
    const page1 = await byCommand(server, { with: ["metrics"], without: ["decisions"], date: "2026-12-17" });
    same(file, page1);
    await expect(page.getByTestId("export-status")).toContainText(`Your browser saves it as “${path.basename(file)}”. dP keeps no copy.`);
    await expect(button).toBeFocused();
    expect(left.folders()).toEqual([]);
    // Once more, from the page: dp gives it only once.
    await expect(button).toHaveText("Download again");
    same(await download(page), page1);

    const opened = await context.newPage();
    const w = watch(opened);
    await opened.goto(pathToFileURL(file).href);
    await expect(opened.getByTestId("snapshot-banner")).toBeVisible();
    await openDiagram(opened, "containers-internet-banking-system");
    await opened.getByTestId(`node-${WEB}`).click();
    await expect(opened.getByTestId("panel")).toContainText(note);
    expect(w.errors).toEqual([]);
    expect(w.bad.filter((r) => !/^GET (data|blob):/.test(r))).toEqual([]);
  });

  test.describe("read-only", () => {
    test.use({ readOnly: true });
    test("works on a read-only server too", async ({ page, server }) => {
      await openDiagram(page, "landscape");
      await openExport(page);
      await make(page);
      same(await download(page), await byCommand(server));
    });
  });

  test("a draft on screen is not in the page, and the dialog says so", async ({ page, server }) => {
    const { id } = await send(server, "POST", "/drafts", { title: "Two queues" });
    await send(server, "POST", "/elements", { kind: "softwareSystem", name: "Only in the draft" }, { "X-DP-Model": `draft:${id}` });
    await page.reload();
    await openDiagram(page, "landscape");
    await page.getByTestId(`draft-${id}`).click();
    await expect(page.getByTestId("draft-banner")).toBeVisible();
    await openExport(page);
    await expect(page.getByTestId("export-draft-note")).toHaveText("The draft “Two queues” is on screen. A draft is a proposal and is never exported, so its changes are not in the page.");
    await expect(page.getByTestId("export-version-main")).toHaveText("Main model, as it is now");
    await make(page);
    const file = await download(page);
    same(file, await byCommand(server));
    expect(fs.readFileSync(file, "utf-8")).not.toContain("Only in the draft");
  });

  test("a git version on screen is the one to start with, and another one can be typed", async ({ page, server }) => {
    const first = commit(server, "2026-11-05T10:00:00Z");
    execFileSync("git", ["tag", "v1"], { cwd: server.root });
    await send(server, "POST", "/elements", { kind: "softwareSystem", name: "Added after v1" });
    const second = commit(server, "2026-11-06T10:00:00Z");
    await page.reload();
    await openDiagram(page, "landscape");
    await page.getByTestId("git-ref").selectOption("v1");
    await page.getByTestId("git-open").click();
    await expect(page.getByTestId("version-strip")).toContainText("read-only");
    await openExport(page);
    await expect(page.getByTestId("export-draft-note")).toHaveCount(0);
    await expect(page.getByTestId("export-version")).toHaveValue("ref:v1");
    await make(page);
    await expect(dialogOf(page)).toContainText(`The git version “v1” (commit ${first.slice(0, 7)}). The page shows the day 2026-11-05.`);
    const file = await download(page);
    same(file, await byCommand(server, { version: "ref:v1" }));
    expect(path.basename(file)).toContain(first.slice(0, 7));
    expect(fs.readFileSync(file, "utf-8")).not.toContain("Added after v1");

    await page.getByTestId("export-back").click();
    await page.getByTestId("export-version").selectOption({ label: "Other…" });
    await dialogOf(page).getByLabel("Branch, tag or commit").fill(second.slice(0, 10));
    await make(page);
    const other = await download(page);
    same(other, await byCommand(server, { version: `ref:${second.slice(0, 10)}` }));
    expect(fs.readFileSync(other, "utf-8")).toContain("Added after v1");
  });

  test("a change of the model while the report is open: the file is the one that was reported, and the next one has the change", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    await openExport(page);
    await make(page);
    const before = await byCommand(server);
    await send(server, "POST", "/elements", { kind: "softwareSystem", name: "Added meanwhile" });
    same(await download(page), before);
    await page.getByTestId("export-back").click();
    await expect(firstStep(page)).toBeFocused();
    await make(page);
    const after = await download(page);
    same(after, await byCommand(server));
    expect(fs.readFileSync(after, "utf-8")).toContain("Added meanwhile");
  });
});

test.describe("the day that the page shows", () => {
  const day = (page: Page): Locator => page.getByTestId("export-date");
  const command = (page: Page): Locator => page.getByTestId("export-command");
  const showCommand = (page: Page) => page.getByTestId("export-folder").locator("summary").click();
  /** Today in this time zone: before and after `look`, should the day change meanwhile. */
  async function todayIn(timeZone: string, look: () => Promise<string>): Promise<void> {
    const now = () => new Intl.DateTimeFormat("sv-SE", { timeZone }).format(new Date());
    const before = now();
    const seen = await look();
    expect([before, now()], timeZone).toContain(seen);
  }

  // Their calendars are never on the same day, so one of them is on another day than this computer.
  for (const timezoneId of ["Pacific/Kiritimati", "Pacific/Pago_Pago"])
    test.describe(`in ${timezoneId}`, () => {
      test.use({ timezoneId });
      test("is today by the calendar of the person, and stands in the command, in the request, in the report and in the file", async ({ page, server }) => {
        await openDiagram(page, "landscape");
        await todayIn(timezoneId, async () => {
          await openExport(page);
          return day(page).inputValue();
        });
        const date = await day(page).inputValue();
        await showCommand(page);
        await expect(command(page)).toContainText(` --date ${date}`);
        const asked = page.waitForRequest("**/api/export");
        await make(page);
        expect((await asked).postDataJSON()).toEqual({ version: "main", date });
        await expect(dialogOf(page)).toContainText(`The main model. The page shows the day ${date}.`);
        const file = await download(page);
        expect(path.basename(file)).toMatch(new RegExp(`-${date}\\.html$`));
        same(file, await byCommand(server, { date }));
      });
    });

  test("follows the version until the person changes it: today for the main model, none for a git version", async ({ page, server }) => {
    commit(server, "2026-11-05T10:00:00Z");
    execFileSync("git", ["tag", "v1"], { cwd: server.root });
    await page.reload();
    await openDiagram(page, "landscape");
    await openExport(page);
    const today = await day(page).inputValue();
    expect([today, isoDay()]).toEqual([expect.stringMatching(/^\d{4}-\d\d-\d\d$/), today]);
    await showCommand(page);
    const version = page.getByTestId("export-version");
    await version.selectOption("ref:v1");
    await expect(day(page)).toHaveValue("");
    await expect(day(page)).toHaveAccessibleDescription("Empty: the day of the commit.");
    await expect(command(page)).not.toContainText("--date");
    await version.selectOption("main");
    await expect(day(page)).toHaveValue(today);
    await expect(command(page)).toContainText(` --date ${today}`);
    // A version that is typed is one of git from the start.
    await version.selectOption({ label: "Other…" });
    await expect(day(page)).toHaveValue("");
    await page.getByTestId("export-typed").fill("v1");
    await expect(day(page)).toHaveValue("");
    await version.selectOption("main");
    await expect(day(page)).toHaveValue(today);
    // Another choice does not touch it.
    await page.getByTestId("export-without-costs").check();
    await expect(day(page)).toHaveValue(today);
    // From here on it is the person's own, whatever the version is.
    await day(page).fill("2026-12-17");
    for (const to of ["ref:v1", "main"]) {
      await version.selectOption(to);
      await expect(day(page), to).toHaveValue("2026-12-17");
      await expect(command(page), to).toContainText(" --date 2026-12-17");
    }
  });

  test("can be emptied by keyboard, and then stays empty: the page shows none, and no day is asked for", async ({ page, server }) => {
    commit(server, "2026-11-05T10:00:00Z");
    execFileSync("git", ["tag", "v1"], { cwd: server.root });
    await page.reload();
    await openDiagram(page, "landscape");
    await openExport(page);
    await showCommand(page);
    await day(page).focus();
    for (let part = 0; part < 3; part++) {
      await page.keyboard.press("Backspace");
      await page.keyboard.press("ArrowRight");
    }
    await expect(day(page)).toHaveValue("");
    await expect(day(page)).toHaveAccessibleDescription("Empty: it shows none.");
    await expect(command(page)).not.toContainText("--date");
    const version = page.getByTestId("export-version");
    for (const to of ["ref:v1", "main"]) await version.selectOption(to);
    await expect(day(page)).toHaveValue("");
    const asked = page.waitForRequest("**/api/export");
    await make(page);
    expect((await asked).postDataJSON()).toEqual({ version: "main" });
    await expect(dialogOf(page)).not.toContainText("The page shows the day");
    // It is empty in the dialog also after the way back, and so in the next page.
    await page.getByTestId("export-back").click();
    await expect(day(page)).toHaveValue("");
    await make(page);
    same(await download(page), await byCommand(server, { date: undefined }));
  });
});

test("Leave out in the report leads back with that choice set and the others kept, and the page made then does not hold it; Put it in does the same", async ({ page, server }) => {
  const cost = "Plantedcost of the hosting";
  await send(server, "PATCH", `/elements/${WEB}`, { cost: [{ item: cost, monthly: 120 }] });
  await page.reload();
  await openDiagram(page, "landscape");
  await openExport(page);
  await page.getByTestId("export-with-metrics").check();
  await page.getByTestId("export-without-links").check();
  await page.getByTestId("export-date").fill("2026-12-17");
  await make(page);
  const costs = page.getByTestId("export-concern-costs");
  await expect(costs).toContainText(cost);
  // What was left out already is not offered.
  await expect(page.getByTestId("export-concern-links")).toHaveCount(0);
  await costs.getByRole("button", { name: "Leave the costs out" }).click();
  const chosen = page.getByTestId("export-without-costs");
  await expect(chosen).toBeChecked();
  await expect(chosen).toBeFocused();
  await expect(page.getByTestId("export-said")).toHaveText("“Costs” is ticked under Leave out. Make the page again to see what is in it then.");
  await expect(page.getByTestId("export-with-metrics")).toBeChecked();
  await expect(page.getByTestId("export-without-links")).toBeChecked();
  await expect(page.getByTestId("export-date")).toHaveValue("2026-12-17");
  await make(page);
  await expect(page.getByTestId("export-concern-costs")).toHaveCount(0);
  await expect(dialogOf(page)).not.toContainText(cost);
  await page.getByTestId("export-put-in-checklist").click();
  const added = page.getByTestId("export-with-checklist");
  await expect(added).toBeChecked();
  await expect(added).toBeFocused();
  await make(page);
  const file = await download(page);
  same(file, await byCommand(server, { with: ["checklist", "metrics"], without: ["links", "costs"], date: "2026-12-17" }));
  expect(fs.readFileSync(file, "utf-8")).not.toContain(cost);
});

test.describe("texts that may be secrets", () => {
  /** A key in the notes of an element and of a line, in a decision and in a comment. */
  async function plantKeys(server: Server): Promise<{ thread: string }> {
    const { relationships } = await (await fetch(`${server.url}api/state`)).json();
    const line = relationships.find((r: { sourceId: string }) => r.sourceId === WEB).id as string;
    await send(server, "PATCH", `/elements/${WEB}`, { notes: `Uses ${key(1)}` });
    await send(server, "PATCH", `/relationships/${line}`, { notes: `Sends ${key(2)}` });
    await send(server, "POST", "/decisions", { title: "Keep it", context: `With ${key(3)}` });
    const { id } = await send(server, "POST", "/comments", { kind: "comment", target: { type: "element", id: WEB }, text: `Is it ${key(4)}?`, author: "Dana" });
    return { thread: id };
  }
  const KEY = /sk_live_/;
  const ticks = (page: Page): Locator => page.getByTestId("export-tick");

  test("the download waits for a tick on each, the dialog never holds the value, and in the next report a tick is there only for a text that is the same", async ({ page, server }) => {
    await plantKeys(server);
    // The report names costs and links one by one, those with a key too.
    await send(server, "PATCH", `/elements/${WEB}`, { cost: [{ item: `Hosting ${key(5)}`, monthly: 5 }], links: [{ label: "Wiki", url: `https://example.org/${key(6)}` }] });
    await page.reload();
    await openDiagram(page, "landscape");
    const dialog = await openExport(page);
    await make(page);
    await expect(ticks(page)).toHaveCount(6);
    await expect(page.getByTestId("export-secrets")).toContainText("6 texts may be secrets");
    const asked: string[] = [];
    page.on("request", (r) => r.url().endsWith("/api/export/file") && asked.push(r.postData()!));
    const button = page.getByTestId("export-download");
    for (let n = 0; n < 6; n++) {
      await expect(button).toHaveAttribute("aria-disabled", "true");
      // Not `click`: that waits for a button that is not disabled.
      await button.dispatchEvent("click");
      // Told in the line beside the button, and the keyboard is at the first that is still open.
      await expect(page.getByTestId("export-status")).toContainText(n === 0 ? "None of the 6 texts above that may be secrets is ticked." : `${6 - n} of the 6 texts above that may be secrets`);
      await expect(ticks(page).nth(n)).toBeFocused();
      await page.keyboard.press("Space");
      await expect(ticks(page).nth(n)).toBeChecked();
    }
    expect(asked).toEqual([]);
    await expect(button).toHaveAttribute("aria-disabled", "false");
    // The command for a folder names each that was ticked, and no value either.
    await page.getByTestId("export-folder").locator("summary").click();
    await expect(page.getByTestId("export-command")).toContainText("--allow-secret-looking element:web-application.dp.notes");
    expect(await dialog.evaluate((d) => d.outerHTML)).not.toMatch(KEY);
    const file = await download(page);
    const fields = JSON.parse(asked[0]!).allow as string[];
    same(file, await byCommand(server, { allowSecretLooking: fields }));
    expect(fs.readFileSync(file, "utf-8")).toContain(key(1));

    // Elsewhere, while the report is on screen.
    await send(server, "PATCH", `/elements/${WEB}`, { notes: `Uses ${key(7)}` });
    await page.getByTestId("export-back").click();
    await make(page);
    await expect(ticks(page)).toHaveCount(6);
    const other = page.getByTestId("export-secrets").getByRole("listitem").filter({ hasText: "Notes of Web ApplicationShow it" });
    await expect(other).toHaveCount(1);
    await expect(other.getByTestId("export-tick")).not.toBeChecked();
    await expect(page.getByTestId("export-tick").and(page.locator(":checked"))).toHaveCount(5);
    await expect(button).toHaveAttribute("aria-disabled", "true");
    expect(await dialog.evaluate((d) => d.outerHTML)).not.toMatch(KEY);
  });

  test("the button of each leads to it and closes the dialog", async ({ page, server }) => {
    const { thread } = await plantKeys(server);
    await page.reload();
    await openDiagram(page, "landscape");
    const there: [RegExp, () => Promise<void>][] = [
      [/^Notes of Web Application$/, () => expect(page.getByTestId("field-notes")).toHaveValue(`Uses ${key(1)}`)],
      [/^Notes of Web Application →/, () => expect(page.getByTestId("field-notes")).toHaveValue(`Sends ${key(2)}`)],
      [/^The text of decision \d+$/, () => expect(page.getByTestId("decisions-page")).toContainText(key(3))],
      [/^A comment on Web Application$/, () => expect(page.getByTestId(`thread-${thread}`).first()).toContainText(key(4))],
    ];
    await openExport(page);
    await make(page);
    for (const [name, opened] of there) {
      const row = page
        .getByTestId("export-secrets")
        .getByRole("listitem")
        .filter({ has: page.locator("div").filter({ hasText: name }) });
      await expect(row).toHaveCount(1);
      await row.getByRole("button", { name: "Show it" }).click();
      await expect(dialogOf(page)).toHaveCount(0);
      await opened();
      // Nothing was changed since, so the report is there again at once.
      await page.getByRole("button", { name: "Back to the export" }).click();
      await expect(page.getByTestId("export-secrets")).toBeVisible();
    }
  });

  test("the server refuses the file while one tick is missing, though the page was changed by hand", async ({ page, server, left }) => {
    await plantKeys(server);
    await page.reload();
    await openDiagram(page, "landscape");
    await openExport(page);
    await make(page);
    const files: string[] = [];
    page.on("download", (d) => files.push(d.suggestedFilename()));
    const button = page.getByTestId("export-download");
    // Without its mark the button still asks for the ticks.
    await button.evaluate((b) => b.removeAttribute("aria-disabled"));
    await button.click();
    await expect(page.getByTestId("export-status")).toContainText("None of the 4 texts");
    for (const tick of await ticks(page).all()) await tick.check();
    // And a request that says less than what was ticked gets no file.
    await page.route("**/api/export/file", (route) => {
      const { hash, allow } = route.request().postDataJSON() as { hash: string; allow: string[] };
      return route.continue({ postData: JSON.stringify({ hash, allow: allow.slice(1) }) });
    });
    await button.click();
    await expect(page.getByTestId("export-failed")).toHaveText("One field looks like a secret and is not ticked. Tick each of them, or change the model and make the export again.");
    expect(files).toEqual([]);
    expect(left.folders()).toHaveLength(1);
    await expect(button).toBeFocused();
  });
});

test.describe("what ends the making", () => {
  /** Start it, and hold its process as soon as it runs: from there on it is over only when dp ends it. */
  async function start(page: Page, left: Left): Promise<void> {
    await firstStep(page).click();
    const [id] = await waitUntil(async () => (left.folders().length === 1 && left.processes().length === 1 ? left.processes() : null), 15_000);
    process.kill(Number(id), "SIGSTOP");
    await expect(page.getByTestId("export-cancel")).toBeVisible();
  }
  const ends: Record<string, (page: Page) => Promise<unknown>> = {
    Cancel: (page) => page.getByTestId("export-cancel").click(),
    Escape: (page) => page.keyboard.press("Escape"),
    "the × of the dialog": (page) => dialogOf(page).getByRole("button", { name: "Close" }).click(),
    "a press outside the dialog": (page) => page.mouse.click(5, 5),
    "leaving the page": (page) => page.reload(),
  };
  for (const [name, end] of Object.entries(ends))
    test(`${name}: no process and no folder is left, and dP makes the next one`, async ({ page, left }) => {
      await openDiagram(page, "landscape");
      await openExport(page);
      await start(page, left);
      await end(page);
      if (name === "Cancel") {
        await expect(page.getByTestId("export-said")).toHaveText("Stopped. Nothing was made.");
        await expect(firstStep(page)).toBeFocused();
      } else await expect(dialogOf(page)).toHaveCount(0);
      await expect.poll(() => [left.processes(), left.folders()], { timeout: 10_000 }).toEqual([[], []]);
      if (name !== "Cancel") {
        await page.getByTestId("canvas").waitFor();
        await openExport(page);
      }
      await make(page);
      await download(page);
      expect([left.processes(), left.folders()]).toEqual([[], []]);
    });

  test("Cancel and at once Make the page again, with Enter alone and three times in a row: dP takes the last one, and nothing of the others is left", async ({ page, left }) => {
    await openDiagram(page, "landscape");
    await openExport(page);
    await start(page, left);
    await expect(page.getByTestId("export-cancel")).toBeFocused();
    // The first one takes a moment to end, so the next request is always here before it has. dp runs in this process.
    const kill = process.kill.bind(process);
    const late = (pid: number) => {
      try {
        kill(pid, "SIGKILL");
      } catch {
        // it has ended meanwhile
      }
    };
    process.kill = (pid, signal) => (signal === "SIGKILL" ? !!setTimeout(late, 700, pid) : kill(pid, signal));
    try {
      for (let i = 0; i < 6; i++) await page.keyboard.press("Enter");
      const refusal = page.getByTestId("export-refusal");
      await expect(report(page).or(refusal)).toBeVisible({ timeout: 45_000 });
      await expect(refusal).toHaveCount(0);
      expect([left.processes().length, left.folders().length]).toEqual([0, 1]);
    } finally {
      process.kill = kill;
    }
  });
});

test.describe("a refusal is said where it happened, with the focus in the dialog", () => {
  /** Press Make the page and read why there is none. */
  async function refusedWith(page: Page, text: string | RegExp): Promise<void> {
    await firstStep(page).click();
    const refusal = page.getByTestId("export-refusal");
    await expect(refusal).toHaveText(text, { timeout: 30_000 });
    await expect(refusal).toBeFocused();
    await expect(refusal).toBeInViewport();
    await expect(page.getByTestId("toast-error")).toHaveCount(0);
  }

  test("a version that is not typed, and one that git does not have", async ({ page, server }) => {
    commit(server, "2026-11-05T10:00:00Z");
    await page.reload();
    await openDiagram(page, "landscape");
    await openExport(page);
    await page.getByTestId("export-version").selectOption({ label: "Other…" });
    const typed = dialogOf(page).getByLabel("Branch, tag or commit");
    await firstStep(page).click();
    await expect(page.getByTestId("export-refusal")).toHaveText("Write a branch, a tag or a commit.");
    await expect(typed).toBeFocused();
    await expect(typed).toHaveAccessibleDescription("Write a branch, a tag or a commit.");
    await typed.fill("no-such-branch");
    await expect(page.getByTestId("export-refusal")).toHaveCount(0);
    await refusedWith(page, "dP cannot read this version from git. Choose another one.");
    await expect(typed).toHaveValue("no-such-branch");
  });

  test("another export is made at the moment, and dP takes this one when that is over", async ({ page, server, left }) => {
    await openDiagram(page, "landscape");
    await openExport(page);
    const other = send(server, "POST", "/export", {}, LOCAL);
    await waitUntil(async () => left.processes().length === 1, 15_000);
    await refusedWith(page, "dP is making an export at the moment, and makes one at a time. Try again when that one is ready.");
    await other;
    await make(page);
  });

  test("the roles have a change that nobody accepted, and a model that cannot be read", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    await openExport(page);
    fs.writeFileSync(rolesPath(server.root), serializeRoles([...presetRoles(), PARTNER as RoleDef]));
    await refusedWith(
      page,
      "The roles of this project have a change that nobody accepted on this computer yet (architecture/roles.json), so it is not settled what each role cannot see. Someone who manages the roles accepts it on the Roles tab of People and permissions.",
    );
    fs.rmSync(rolesPath(server.root));
    const file = path.join(server.root, "architecture", "workspace.json");
    const good = fs.readFileSync(file);
    fs.writeFileSync(file, "{ not a model");
    await refusedWith(page, /^dP cannot read architecture\/workspace\.json: it is not valid JSON/);
    fs.writeFileSync(file, good);
    await make(page);
  });

  test("dP does not answer any more", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openExport(page);
    await page.route("**/api/export", (route) => route.abort());
    await firstStep(page).click();
    await expect(page.getByTestId("export-refusal")).toBeFocused();
    await expect(page.getByTestId("export-refusal")).toHaveText("The server does not answer. Check that dP is still running, then try again.");
  });

  test("a role that could not see everything appears while the dialog is open: the field for it comes with the focus, and the page can be made", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    await openExport(page);
    await expect(page.getByTestId("export-role")).toHaveCount(0);
    await tagHiddenHere(server);
    const { roles } = await (await fetch(`${server.url}api/roles`)).json();
    await send(server, "PUT", "/roles", { roles: [...roles, PARTNER] });
    await firstStep(page).click();
    const role = page.getByTestId("export-role");
    await expect(role).toBeFocused();
    await expect(page.getByTestId("export-refusal")).toHaveText("Some role of this project, now or in the version you chose, cannot see everything. Choose the role that this export is for.");
    await role.selectOption({ label: PARTNER.name });
    await make(page);
    same(await download(page), await byCommand(server, { as: PARTNER.id }));
  });

  test("the page that waited is gone, or its role was changed: said beside the button, which makes it again", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    await openExport(page);
    await make(page);
    // Another window makes another one: dp keeps only the last.
    await send(server, "POST", "/export", { date: "2026-12-17" }, LOCAL);
    const button = page.getByTestId("export-download");
    await button.click();
    await expect(page.getByTestId("export-failed")).toHaveText("This export is not there any more. dP keeps one for 10 minutes, until it is downloaded or the next one is made. Make it again.");
    await expect(button).toBeFocused();
    await expect(button).toHaveText("Make it again");
    await button.click();
    await expect(report(page)).toBeFocused({ timeout: 45_000 });
    await expect(page.getByTestId("export-failed")).toHaveCount(0);

    const { roles } = await (await fetch(`${server.url}api/roles`)).json();
    await send(server, "PUT", "/roles", { roles: [...roles, PARTNER] });
    await button.click();
    await expect(page.getByTestId("export-failed")).toHaveText("What the roles of this project cannot see was changed after this export was made, so dP does not give it out any more. Make it again.");
    await button.click();
    // A role has to be named now: the first step asks for it.
    await expect(page.getByTestId("export-role")).toBeFocused();
  });
});

/** The tag of `HIDDEN`, with sign-in off. */
async function tagHiddenHere(server: Server): Promise<void> {
  await send(server, "POST", "/tag-groups", { name: "Audience", values: [{ name: "Internal", color: "#d62728" }] });
  await send(server, "PATCH", `/elements/${HIDDEN.id}`, { tags: { Audience: "Internal" } });
}

test.describe("in a small window, in the light theme", () => {
  test.use({ viewport: { width: 1024, height: 700 }, colorScheme: "light" });

  /** What of the dialog cannot be read: what sticks out of it at the sides, and texts that are cut off or have too little contrast. */
  const unreadable = (dialog: Locator): Promise<string[]> =>
    dialog.evaluate((d) => {
      const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const rgba = (colour: string): number[] => {
        pen.clearRect(0, 0, 1, 1);
        pen.fillStyle = colour;
        pen.fillRect(0, 0, 1, 1);
        return [...pen.getImageData(0, 0, 1, 1).data];
      };
      const light = (c: number[]): number => {
        const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const behind = (e: Element | null): number[] => {
        for (let up = e; up; up = up.parentElement) {
          const c = rgba(getComputedStyle(up).backgroundColor);
          if (c[3] === 255) return c;
        }
        return [255, 255, 255, 255];
      };
      const box = d.getBoundingClientRect();
      const found: string[] = [];
      if (box.left < 0 || box.right > window.innerWidth || box.top < 0 || box.bottom > window.innerHeight) found.push("the dialog is larger than the window");
      if (d.scrollWidth > d.clientWidth) found.push("the dialog scrolls to the side");
      for (const e of d.querySelectorAll<HTMLElement>("*")) {
        const text = [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
        if (!e.offsetWidth || !text) continue;
        const says = `${e.tagName} "${e.textContent!.trim().slice(0, 40)}"`;
        const at = e.getBoundingClientRect();
        const scrolls = /auto|scroll/.test(getComputedStyle(e).overflowX);
        if (at.left < box.left - 1 || at.right > box.right + 1) found.push(`${says} sticks out`);
        if (!scrolls && getComputedStyle(e).overflowX !== "visible" && e.scrollWidth > e.clientWidth + 1) found.push(`${says} is cut off`);
        const [a, b] = [light(rgba(getComputedStyle(e).color)), light(behind(e))];
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        // A button that waits for something may be paler.
        if (ratio < 4.5 && !e.closest(":disabled, [aria-disabled=true]")) found.push(`${says} has a contrast of ${ratio.toFixed(1)}`);
      }
      return found;
    });

  /** Press Tab, or Shift+Tab, until `to` has the focus. What has it on the way is in sight each time, and nothing lies over it. */
  async function tabTo(page: Page, to: Locator, by: "Tab" | "Shift+Tab" = "Tab"): Promise<void> {
    for (let n = 0; n < 80; n++) {
      await page.keyboard.press(by);
      const hidden = await page.evaluate(() => {
        const e = document.activeElement as HTMLElement;
        const at = e.getBoundingClientRect();
        const top = document.elementFromPoint(at.x + at.width / 2, at.y + Math.min(at.height, 20) / 2);
        return top && (e.contains(top) || top.contains(e)) && e.closest("[role=dialog]") ? null : `${e.tagName} "${(e.getAttribute("aria-label") ?? e.textContent ?? "").slice(0, 60)}"`;
      });
      expect(hidden, "has the focus and cannot be seen").toBeNull();
      if (await to.evaluate((e) => e === document.activeElement)) return;
    }
    throw new Error("Tab does not lead there.");
  }

  test("the whole way by keyboard alone: what has the focus is never covered, nothing is cut off, and the buttons at the foot stay in sight while the report scrolls", async ({ page, server }) => {
    // Many texts that may be secrets, of parts with a long name, and a name that is one long word.
    const long = "Settlement".repeat(19);
    for (let n = 1; n <= 9; n++) {
      const { id } = await send(server, "POST", "/elements", { kind: "softwareSystem", name: n === 1 ? long : `The system for settlements between branches number ${n}` });
      await send(server, "PATCH", `/elements/${id}`, { notes: `Uses ${key(n)}`, cost: [{ item: `${long} ${n}`, monthly: n }], owner: `${long}@example.org` });
    }
    await page.reload();
    await openDiagram(page, "landscape");
    await page.getByTestId("export").focus();
    await page.keyboard.press("Enter");
    const row = page.getByTestId("export-page-open");
    for (let n = 0; n < 6 && !(await row.evaluate((e) => e === document.activeElement)); n++) await page.keyboard.press("ArrowDown");
    await expect(row).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = dialogOf(page);
    await expect(dialog).toBeVisible();
    const makeButton = firstStep(page);
    await expect(makeButton).toBeInViewport({ ratio: 1 });
    expect(await unreadable(dialog)).toEqual([]);
    await tabTo(page, page.getByTestId("export-with-metrics"));
    await page.keyboard.press("Space");
    await tabTo(page, page.getByTestId("export-without-links"));
    await page.keyboard.press("Space");
    await tabTo(page, page.getByTestId("export-folder").locator("summary"));
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("export-command")).toBeInViewport();
    await expect(page.getByTestId("export-command")).toContainText("--with metrics --without links");
    await tabTo(page, makeButton);
    expect(await unreadable(dialog)).toEqual([]);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("export-cancel")).toBeFocused();
    await expect(report(page)).toBeFocused({ timeout: 45_000 });

    const button = page.getByTestId("export-download");
    const foot = [page.getByTestId("export-back"), button];
    const seen = async () => {
      for (const b of foot) await expect(b).toBeInViewport({ ratio: 1 });
      expect(await unreadable(dialog)).toEqual([]);
    };
    expect(await dialog.evaluate((d) => d.scrollHeight - d.clientHeight)).toBeGreaterThan(200);
    for (const part of [0, 0.5, 1]) {
      await dialog.evaluate((d, part) => d.scrollTo(0, part * d.scrollHeight), part);
      await seen();
    }
    await dialog.evaluate((d) => d.scrollTo(0, 0));
    const ticks = page.getByTestId("export-tick");
    await expect(ticks).toHaveCount(9);
    for (const tick of await ticks.all()) {
      await tabTo(page, tick);
      await page.keyboard.press("Space");
      await expect(tick).toBeChecked();
    }
    await tabTo(page, button);
    await seen();
    // And back through all of it, where the title could lie over it.
    await tabTo(page, ticks.first(), "Shift+Tab");
    await tabTo(page, button);
    const [asked, file] = await Promise.all([page.waitForRequest("**/api/export/file"), downloaded(page, () => page.keyboard.press("Enter"))]);
    const { allow } = asked.postDataJSON() as { allow: string[] };
    same(file, await byCommand(server, { with: ["metrics"], without: ["links"], allowSecretLooking: allow }));
    await expect(button).toBeFocused();
    await seen();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("export")).toBeFocused();
  });
});
