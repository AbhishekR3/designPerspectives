/** Recent versions (DRF-04): the Drafts section lists the git versions, comparisons and drafts opened before (first, newest first, no repeats, at most 5), never plain main; a comparison stays a comparison; a fresh address opens on main; a deleted draft drops out; the list is per person; it is not in the exported page. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { api, expect, openDiagram, ROLE_USERS, signIn, test, waitUntil, type Server } from "./fixtures.js";
import { openSite, test as siteTest } from "./exportSite.js";

const json = { "Content-Type": "application/json" };

function git(server: Server, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: server.root, stdio: "ignore" });
}

/** A repository with a first commit and one tag for each name. */
function repo(server: Server, tags: string[]): void {
  git(server, "init", "-q", "-b", "main");
  git(server, "add", "-A");
  git(server, "commit", "-q", "-m", "first");
  for (const t of tags) git(server, "tag", t);
}

const labels = (page: Page) => page.locator("[data-testid^=recent-version-]").allTextContents();

/** Open a git version read-only, and come back to main. */
async function visit(page: Page, ref: string): Promise<void> {
  await page.getByTestId("git-ref").selectOption(ref);
  await page.getByTestId("git-open").click();
  await expect(page.getByTestId("version-strip")).toContainText("read-only");
  await page.getByTestId("draft-main").click();
  await expect(page.getByTestId("version-strip")).toHaveCount(0);
}

test("a git version that was opened is listed first under Recent once main is back; main alone never is", async ({ page, server }) => {
  repo(server, ["v1"]);
  await page.reload();
  await openDiagram(page, "landscape");
  await expect(page.getByTestId("recent-versions")).toHaveCount(0);
  await visit(page, "v1");
  await expect(page.getByTestId("recent-versions")).toBeVisible();
  expect(await labels(page)).toEqual(["Git: v1 (read-only)"]);
  // Going to main again adds nothing.
  await page.getByTestId("draft-main").click();
  expect(await labels(page)).toEqual(["Git: v1 (read-only)"]);

  // Choosing the entry opens that version again; while it is shown it is not offered a second time.
  await page.getByTestId("recent-version-0").click();
  await expect(page.getByTestId("version-strip")).toContainText("read-only");
  await expect(page.getByTestId("recent-versions")).toHaveCount(0);
  await page.getByTestId("draft-main").click();
  expect(await labels(page)).toEqual(["Git: v1 (read-only)"]);
});

test("an entry is chosen by keyboard", async ({ page, server }) => {
  repo(server, ["v1"]);
  await page.reload();
  await openDiagram(page, "landscape");
  await visit(page, "v1");
  await page.getByTestId("recent-version-0").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("version-strip")).toContainText("read-only");
});

test("a comparison is recorded as a comparison, and choosing it compares again; it never becomes the version shown", async ({ page, server }) => {
  repo(server, ["v1"]);
  await page.reload();
  await openDiagram(page, "landscape");
  await page.getByTestId("git-ref").selectOption("v1");
  await page.getByTestId("git-compare").click();
  await expect(page.getByTestId("compare-title")).toContainText("Git: v1");
  await page.getByTestId("stop-compare").click();
  await expect(page.getByTestId("version-strip")).toHaveCount(0);
  expect(await labels(page)).toEqual(["Main compared with Git: v1"]);

  await page.getByTestId("recent-version-0").click();
  await expect(page.getByTestId("compare-title")).toContainText("Git: v1");
  // The model shown is main, not a read-only version.
  await expect(page.getByTestId("version-strip")).not.toContainText("read-only");
  await expect(page.getByTestId("draft-main")).toHaveClass(/active/);
  await expect(page.getByTestId("readonly-banner")).toHaveCount(0);
});

test("at most 5 entries, newest first, with no repeats", async ({ page, server }) => {
  const tags = ["v1", "v2", "v3", "v4", "v5", "v6"];
  repo(server, tags);
  await page.reload();
  await openDiagram(page, "landscape");
  for (const t of tags) await visit(page, t);
  await visit(page, "v3"); // again: moves to the front, no second entry
  expect(await labels(page)).toEqual(["Git: v3 (read-only)", "Git: v6 (read-only)", "Git: v5 (read-only)", "Git: v4 (read-only)", "Git: v2 (read-only)"]);
  await expect(page.locator("[data-testid^=recent-version-]")).toHaveCount(5);
});

test("a fresh address with no version opens on main, though entries are recorded", async ({ page, server }) => {
  repo(server, ["v1"]);
  await page.reload();
  await openDiagram(page, "landscape");
  await visit(page, "v1");
  await page.goto(`${server.url}#/d/landscape`);
  await page.reload();
  await page.getByTestId("breadcrumb").waitFor();
  await expect(page.getByTestId("version-strip")).toHaveCount(0);
  await expect(page.getByTestId("draft-main")).toHaveClass(/active/);
  await expect(page.getByTestId("recent-version-0")).toHaveText("Git: v1 (read-only)");
  expect((await api(server, "/state")).model.ref).toBe("main");
});

test("two drafts with one title each say their ID, so that a person can tell them apart", async ({ page, server }) => {
  const make = async (title: string) => ((await (await fetch(`${server.url}api/drafts`, { method: "POST", headers: json, body: JSON.stringify({ title }) })).json()) as { id: string }).id;
  const [one, two] = [await make("Cards"), await make("Cards again")];
  // dp refuses the same title twice, but a draft of another branch can bring it.
  const file = path.join(server.root, "architecture", "drafts", two, "draft.json");
  fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace("Cards again", "Cards"));
  await page.reload();
  await openDiagram(page, "landscape");
  await page.getByTestId(`draft-${one}`).click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await page.getByTestId("draft-main").click();
  expect(await labels(page)).toEqual(["Draft: Cards"]);
  await page.getByTestId(`draft-${two}`).click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await page.getByTestId("draft-main").click();
  expect(await labels(page)).toEqual([`Draft: Cards (${two})`, `Draft: Cards (${one})`]);
});

test("a draft that is deleted drops out of the list", async ({ page, server }) => {
  const created = await fetch(`${server.url}api/drafts`, { method: "POST", headers: json, body: JSON.stringify({ title: "Cards" }) });
  const id = ((await created.json()) as { id: string }).id;
  await page.reload();
  await openDiagram(page, "landscape");
  await page.getByTestId(`draft-${id}`).click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await page.getByTestId("draft-main").click();
  await expect(page.getByTestId("draft-banner")).toHaveCount(0);
  expect(await labels(page)).toEqual(["Draft: Cards"]);

  const gone = await fetch(`${server.url}api/drafts/${id}`, { method: "DELETE" });
  expect(gone.status).toBe(200);
  await page.reload();
  await page.getByTestId("breadcrumb").waitFor();
  await waitUntil(async () => (await (await fetch(`${server.url}api/state`)).json()).drafts.length === 0);
  await expect(page.getByTestId("recent-versions")).toHaveCount(0);
});

test.describe("with sign-in", () => {
  test.use({ users: { list: ROLE_USERS } });

  test("two people do not see each other's entries", async ({ browser, server }) => {
    repo(server, ["v1", "v2"]);
    const open = async (name: string) => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(server.url);
      await signIn(page, name);
      await openDiagram(page, "landscape");
      return { context, page };
    };
    const a = await open("architect");
    const b = await open("engineer");
    try {
      await visit(a.page, "v1");
      await expect(a.page.getByTestId("recent-version-0")).toHaveText("Git: v1 (read-only)");
      await visit(b.page, "v2");
      expect(await labels(b.page)).toEqual(["Git: v2 (read-only)"]);
      expect(await labels(a.page)).toEqual(["Git: v1 (read-only)"]);
      // A reload keeps the person's own list.
      await a.page.reload();
      await a.page.getByTestId("breadcrumb").waitFor();
      expect(await labels(a.page)).toEqual(["Git: v1 (read-only)"]);
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });
});

siteTest.describe("an exported page", () => {
  siteTest("has no Recent list, whatever the browser holds", async ({ page, site }) => {
    await page.addInitScript(() => {
      try {
        for (const key of ["dp.recentVersions:", "dp.recentVersions:export:demo", "dp.recentVersions:export:Internet Banking System"]) localStorage.setItem(key, JSON.stringify([{ m: "ref:v1" }]));
      } catch {
        // file: pages may refuse storage: then there is nothing to hide
      }
    });
    await openSite(page, site);
    await expect(page.getByTestId("recent-versions")).toHaveCount(0);
    await expect(page.locator("[data-testid^=recent-version-]")).toHaveCount(0);
  });
});
