/** Pinned diagrams and what a browser remembers of the diagrams opened last (Wave 38b, HUB-03, CAN-14): pinning from the panel and the menu, where a pin shows and who may set it, undo, drafts and two pages at once, which diagrams are remembered, the home page of one project, and what a role cannot see. The home page of a hub is in pinned-diagrams-home.spec.ts. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Browser, Page, Route } from "@playwright/test";
import { api, callAs, clickEmptyCanvas, expect, openDiagram, ROLE_USERS, signIn, test, waitUntil, type Server } from "./fixtures.js";
import { openSite, test as siteTest } from "./exportSite.js";
import { HIDDEN, makePartner, openAs, PEOPLE, tagHidden } from "./hidingHelpers.js";
import { call, group, lastOpened, mark, newest, openHome, openSearch, remembered, setPins } from "./searchHelpers.js";

const KEY = "containers-internet-banking-system";
const FLOW = "flow-make-a-payment";
/** Another diagram that the first lens has in the list. */
const OTHER = "components-payments-service";

const pinSwitch = (page: Page) => page.getByTestId("diagram-pinned");
/** The small pin at the end of the path (pin-button.spec.ts). */
const pinButton = (page: Page) => page.getByTestId("diagram-pin");

/** The pins in a project's file; undefined when the file says nothing of pins. */
const stored = (root: string): string[] | undefined => JSON.parse(fs.readFileSync(path.join(root, "architecture", "designperspectives.json"), "utf-8")).pinned;

/** The menu of the empty canvas, at its right edge. The canvas is made anew when another diagram is shown, so it is tried until it is there. */
async function menuOfCanvas(page: Page) {
  const canvas = page.getByTestId("canvas");
  await expect(async () => {
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await canvas.click({ button: "right", position: { x: box!.width - 15, y: box!.height / 2 }, timeout: 1000 });
    await expect(page.getByTestId("context-menu")).toBeVisible({ timeout: 1000 });
  }).toPass();
}

test.describe("pinning a diagram", () => {
  test.beforeEach(async ({ page, server }) => {
    setPins(server.root, []);
    await page.reload();
  });

  test("the switch in the panel pins the diagram shown, the list marks it, and the menu of the empty canvas takes the pin out", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await expect(pinSwitch(page)).not.toBeChecked();
    await expect(page.locator('[data-testid^="pinned-"]')).toHaveCount(0);
    await pinSwitch(page).click();
    await expect(mark(page, KEY)).toBeVisible();
    await expect(pinSwitch(page)).toBeChecked();
    expect(stored(server.root)).toEqual([KEY]);
    // A word for who does not see the mark.
    await expect(page.getByTestId(`diagram-${KEY}`)).toHaveAccessibleName(/pinned/);
    // Another diagram has a switch of its own.
    await openDiagram(page, OTHER);
    await expect(pinSwitch(page)).not.toBeChecked();
    await menuOfCanvas(page);
    await expect(page.getByTestId("ctx-pin")).toHaveText(/^\s*Pin this diagram\s*$/);
    await page.getByTestId("ctx-pin").click();
    await expect(mark(page, OTHER)).toBeVisible();
    await expect(pinSwitch(page)).toBeChecked();
    await openDiagram(page, KEY);
    await menuOfCanvas(page);
    await expect(page.getByTestId("ctx-pin")).toHaveText(/^\s*Unpin this diagram\s*$/);
    await page.getByTestId("ctx-pin").click();
    await expect(mark(page, KEY)).toHaveCount(0);
    await expect(pinSwitch(page)).not.toBeChecked();
    expect(stored(server.root)).toEqual([OTHER]);
    await openDiagram(page, OTHER);
    await pinSwitch(page).click();
    await expect(mark(page, OTHER)).toHaveCount(0);
    // Nothing is left in the file.
    expect(stored(server.root)).toBeUndefined();
  });

  test("a flow, a connector and a code diagram are pinned in their own panels, and the search has them first", async ({ page, server }) => {
    const { diagrams } = (await api(server, "/state")) as { diagrams: { key: string; level: string }[] };
    const keys = [FLOW, ...["connector", "code"].map((level) => diagrams.find((d) => d.level === level)!.key)];
    for (const key of keys) {
      await openDiagram(page, key);
      await pinSwitch(page).click();
      await waitUntil(async () => stored(server.root)?.includes(key));
      await expect(pinSwitch(page)).toBeChecked();
    }
    await page.getByTestId("search").click();
    await expect(group(page, "pinned").getByRole("option")).toHaveCount(3);
    await page.getByTestId(`result-${FLOW}`).click();
    await expect(page).toHaveURL(new RegExp(`#/d/${FLOW}$`));
    await expect(pinSwitch(page)).toBeChecked();
    await menuOfCanvas(page);
    await expect(page.getByTestId("ctx-pin")).toHaveText(/Unpin/);
  });

  test("a code diagram of a part whose last code was taken out has no switch and no entry: it is no diagram of the model any more", async ({ page, server }) => {
    const { diagrams } = (await api(server, "/state")) as { diagrams: { key: string; level: string }[] };
    const { key } = diagrams.find((d) => d.level === "code")!;
    await openDiagram(page, key);
    await expect(pinSwitch(page)).toBeVisible();
    await call(server.url, "PATCH", `/elements/${key.slice("code-".length)}`, { codePaths: [] });
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`#/d/${key}`));
    await expect(page.getByTestId("canvas")).toBeVisible();
    await expect(pinSwitch(page)).toHaveCount(0);
    await expect(pinButton(page)).toHaveCount(0);
    await menuOfCanvas(page);
    await expect(page.getByTestId("ctx-pin")).toHaveCount(0);
  });

  test("a pin is one step: undo takes it out and redo brings it back, by the key too while the switch has the focus", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await pinSwitch(page).focus();
    await page.keyboard.press("Space");
    await expect(mark(page, KEY)).toBeVisible();
    await expect(pinSwitch(page)).toBeFocused();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(mark(page, KEY)).toHaveCount(0);
    await expect(pinSwitch(page)).not.toBeChecked();
    expect(stored(server.root)).toBeUndefined();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(mark(page, KEY)).toBeVisible();
    await expect(pinSwitch(page)).toBeChecked();
  });

  test("a pin that the server refuses is taken back in the switch, and the page says why", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.route("**/api/diagrams/*/pin", (route: Route) => route.fulfill({ status: 500, json: { detail: "The disk is full." } }));
    await pinSwitch(page).click();
    await expect(page.getByText("The disk is full.")).toBeVisible();
    await expect(pinSwitch(page)).not.toBeChecked();
    await expect(mark(page, KEY)).toHaveCount(0);
  });

  test("a pin that is set in a draft is the draft's until it is applied", async ({ page, server }) => {
    const { id } = await call(server.url, "POST", "/drafts", { title: "Plan" });
    await page.reload();
    await openDiagram(page, KEY);
    await page.getByTestId(`draft-${id}`).click();
    await expect(page.getByTestId("draft-banner")).toBeVisible();
    await pinSwitch(page).click();
    await expect(mark(page, KEY)).toBeVisible();
    expect(stored(server.root)).toBeUndefined();
    await page.getByTestId("draft-main").click();
    await expect(page.getByTestId("draft-banner")).toHaveCount(0);
    await expect(mark(page, KEY)).toHaveCount(0);
    await expect(pinSwitch(page)).not.toBeChecked();
    await openHome(page);
    await expect(page.getByTestId("project-main")).toBeVisible();
    await expect(page.locator('[data-testid^="pins-"]')).toHaveCount(0);
    await call(server.url, "POST", `/drafts/${id}/apply`, {});
    await page.reload();
    await expect(page.getByTestId(`pins-main-${KEY}`)).toBeVisible();
    await page.getByTestId(`pins-main-${KEY}`).click();
    await expect(mark(page, KEY)).toBeVisible();
  });

  test("two pages open at once: each keeps the pin of the other, also when both pin or unpin the same diagram", async ({ page, server, context }) => {
    await openDiagram(page, KEY);
    const other = await context.newPage();
    await other.goto(server.url);
    await openDiagram(other, OTHER);
    await pinSwitch(page).click();
    await expect(mark(page, KEY)).toBeVisible();
    // The other page has not looked again yet.
    await pinSwitch(other).click();
    await expect(mark(other, OTHER)).toBeVisible();
    await expect(mark(other, KEY)).toBeVisible();
    expect(stored(server.root)?.sort()).toEqual([KEY, OTHER].sort());
    // Both take the same pin out: the second is no error.
    await openDiagram(other, KEY);
    await expect(pinSwitch(other)).toBeChecked();
    await pinSwitch(page).click();
    await expect(mark(page, KEY)).toHaveCount(0);
    await pinSwitch(other).click();
    await expect(mark(other, KEY)).toHaveCount(0);
    await expect(pinSwitch(other)).not.toBeChecked();
    expect(stored(server.root)).toEqual([OTHER]);
    // A page that gets the focus again shows what the other did.
    await expect(mark(page, OTHER)).toBeVisible();
    await other.close();
  });
});

test.describe("who has no way to pin sees the pins all the same", () => {
  /** The mark in the list and the first group of the search are there; the switch, the pin at the end of the path and the entry of the menu are not. */
  async function onlyLooks(page: Page): Promise<void> {
    await expect(mark(page, KEY)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Internet Banking System — containers" })).toBeVisible();
    await expect(page.getByTestId(`crumb-${KEY}`)).toBeVisible();
    await expect(pinSwitch(page)).toHaveCount(0);
    await expect(pinButton(page)).toHaveCount(0);
    await menuOfCanvas(page);
    await expect(page.getByTestId("ctx-pin")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await openSearch(page);
    await expect(group(page, "pinned").getByTestId(`result-${KEY}`)).toBeVisible();
    await page.keyboard.press("Escape");
  }

  test.describe("signed in without the permission to edit", () => {
    test.use({ users: { list: ROLE_USERS } });
    test("no switch and no entry, and the same request is refused", async ({ page, server }) => {
      setPins(server.root, [KEY]);
      await page.reload();
      await signIn(page, "viewer");
      await openDiagram(page, KEY);
      await onlyLooks(page);
      expect((await callAs(server, "viewer", "PUT", "/diagrams/landscape/pin", { body: { pinned: true } })).status).toBe(403);
      expect((await callAs(server, "architect", "PUT", "/diagrams/landscape/pin", { body: { pinned: true } })).status).toBe(200);
    });
  });

  test.describe("on a server that only reads", () => {
    test.use({ readOnly: true });
    test("no switch and no entry", async ({ page, server }) => {
      setPins(server.root, [KEY]);
      await page.reload();
      await openDiagram(page, KEY);
      await onlyLooks(page);
    });
  });

  test("at a version of git, which has the pins of then", async ({ page, server }) => {
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: server.root, stdio: "ignore" });
    setPins(server.root, [KEY]);
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "first");
    git("tag", "v1");
    setPins(server.root, []);
    await page.reload();
    await openDiagram(page, KEY);
    await expect(mark(page, KEY)).toHaveCount(0);
    await page.getByTestId("git-ref").selectOption("v1");
    await page.getByTestId("git-open").click();
    await expect(page.getByTestId("version-strip")).toContainText("read-only");
    await onlyLooks(page);
  });
});

siteTest("a static export has no way to pin and remembers no diagram", async ({ page, site }) => {
  await openSite(page, site, `#/d/${KEY}`);
  await expect(page.getByRole("heading", { name: "Internet Banking System — containers" })).toBeVisible();
  await expect(page.getByTestId(`crumb-${KEY}`)).toBeVisible();
  await expect(pinSwitch(page)).toHaveCount(0);
  await expect(pinButton(page)).toHaveCount(0);
  await menuOfCanvas(page);
  await expect(page.getByTestId("ctx-pin")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await openSearch(page);
  await expect(group(page, "elements")).toBeVisible();
  await expect(group(page, "recent")).toHaveCount(0);
  expect(await remembered(page)).toEqual({});
});

test.describe("what a browser remembers of the diagrams opened last", () => {
  const records = async (page: Page): Promise<string[]> => Object.values(await remembered(page))[0] ?? [];

  test("a diagram of main that was on screen, newest first and once; not one under a page, of a draft, or one that is not there", async ({ page, server }) => {
    const { id } = await call(server.url, "POST", "/drafts", { title: "Plan" });
    // Straight to a page over the diagram: the diagram under it was not looked at.
    await openDiagram(page, "landscape");
    await page.evaluate(() => (window.location.hash = "#/d/context-atm?p=metrics"));
    await expect(page.getByTestId("metrics-page")).toBeVisible();
    await page.evaluate(() => localStorage.clear());
    const known = page.waitForResponse((r) => r.url().includes("/api/notices"));
    await page.reload();
    await expect(page.getByTestId("metrics-page")).toBeVisible();
    await known;
    expect(await records(page)).toEqual([]);
    await page.getByTestId("metrics-close").click();
    await expect.poll(() => records(page)).toEqual(["context-atm"]);
    for (const key of [KEY, FLOW, "context-atm"]) await openDiagram(page, key);
    await expect.poll(() => records(page)).toEqual(["context-atm", FLOW, KEY]);
    // An address of a diagram that is not there leads to the landscape, and that is what was on screen: the other is not written, not even for a moment.
    await page.evaluate(() => {
      const [seen, write] = [[] as string[], Storage.prototype.setItem];
      Object.assign(window, { writtenHere: seen });
      Storage.prototype.setItem = function (key, value) {
        seen.push(`${key}=${value}`);
        write.call(this, key, value);
      };
      window.location.hash = "#/d/containers-nothing-like-it";
    });
    await expect(page).toHaveURL(/#\/d\/landscape$/);
    await expect.poll(() => records(page)).toEqual(["landscape", "context-atm", FLOW, KEY]);
    const written = (await page.evaluate(() => (window as unknown as { writtenHere: string[] }).writtenHere)).filter((w) => w.startsWith("dp.recentDiagrams:"));
    expect(written).toHaveLength(1);
    expect(written.join()).not.toContain("nothing-like-it");

    await page.getByTestId(`draft-${id}`).click();
    await expect(page.getByTestId("draft-banner")).toBeVisible();
    await page.getByTestId("diagram-components-payments-service").click();
    await expect(page.getByTestId("node-fraud-check-client")).toBeVisible();
    expect(await records(page)).toEqual(["landscape", "context-atm", FLOW, KEY]);
    // Keys and times only: nothing of the model is written down in the browser.
    const raw = await page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith("dp.recentDiagrams:"))
        .map((k) => localStorage.getItem(k)!),
    );
    expect(raw.flatMap((r) => (JSON.parse(r) as object[]).map((d) => Object.keys(d).sort().join()))).toEqual(Array.from({ length: 4 }, () => "at,key"));
  });

  test("at most eight, and what cannot be read in the browser's store stops nothing", async ({ page, server }) => {
    const { diagrams } = (await api(server, "/state")) as { diagrams: { key: string }[] };
    await openDiagram(page, "landscape");
    await expect.poll(() => newest(page)).toBe("landscape");
    const [name] = Object.keys(await remembered(page));
    await page.evaluate((k) => localStorage.setItem(k, '{"key": "landscape'), name!);
    await page.reload();
    const keys = diagrams.map((d) => d.key).slice(0, 10);
    for (const key of keys) {
      await page.evaluate((k) => (window.location.hash = `#/d/${k}`), key);
      await expect.poll(async () => (await records(page))[0]).toBe(key);
    }
    expect(await records(page)).toEqual([...keys].reverse().slice(0, 8));
  });
});

test("with one project the home page has its pins and what was opened last, with no name of a project beside them", async ({ page, server }) => {
  setPins(server.root, [KEY, FLOW]);
  await page.reload();
  await openDiagram(page, "context-atm");
  await expect.poll(() => newest(page)).toBe("context-atm");
  let go!: () => void;
  const held = new Promise<void>((r) => (go = r));
  await page.route("**/api/home/diagrams?*", async (route) => {
    await held;
    await route.continue();
  });
  await openHome(page);
  await expect(page.getByTestId("pins-main").getByRole("link")).toHaveCount(2);
  // The room for what was opened last is as high as the row is, also with no name of a project in it.
  await expect(lastOpened(page)).toBeVisible();
  await expect(lastOpened(page).locator("a")).toHaveCount(0);
  const room = await lastOpened(page).boundingBox();
  go();
  await expect(page.getByTestId("last-opened-context-atm")).toBeVisible();
  expect(await lastOpened(page).boundingBox()).toEqual(room);
  await expect(page.getByTestId(`pins-main-${FLOW}`)).toHaveText("Make a payment");
  await expect(page.getByTestId("last-opened-context-atm")).toHaveText("ATM — context");
  await page.getByTestId(`pins-main-${FLOW}`).click();
  await expect(page).toHaveURL(new RegExp(`#/d/${FLOW}$`));
});

test.describe("what a role cannot see", () => {
  test.use({ users: { list: PEOPLE } });
  const HIDDEN_KEY = `components-${HIDDEN.id}`;

  /** The keys and titles on the home page of one person, all of its text and what the browser keeps. */
  async function homeOf(browser: Browser, server: Server, name: string, before?: (page: Page) => Promise<void>) {
    const { page, context } = await openAs(browser, server, name);
    await before?.(page);
    await openHome(page);
    await expect(page.getByTestId("pins-main")).toBeVisible();
    const html = await page.getByTestId("home-page").innerHTML();
    return { page, context, html };
  }

  test("a hidden diagram that is pinned or was opened before is in no title, picture, count or stored list", async ({ browser, server }) => {
    // Seven pins, one of them hidden: a person who does not see it has three and "3 more", not "4 more".
    const seen = ["landscape", KEY, "context-atm", "components-payments-service", "components-api-application", FLOW];
    setPins(server.root, [...seen, HIDDEN_KEY]);
    const pat = await openAs(browser, server, "architect");
    await openDiagram(pat.page, HIDDEN_KEY);
    await expect.poll(() => newest(pat.page)).toBe(HIDDEN_KEY);
    await openHome(pat.page);
    await expect(pat.page.getByTestId("pins-main").getByRole("link")).toHaveCount(3);
    await expect(pat.page.getByText("4 more", { exact: true })).toBeVisible();
    await expect(pat.page.getByTestId(`last-opened-${HIDDEN_KEY}`)).toBeVisible();
    await pat.context.close();

    await tagHidden(server);
    await makePartner(server);
    // The browser of the partner remembers it from a time when it was not hidden.
    const { page, context } = await homeOf(browser, server, "pat", async (p) => {
      await openDiagram(p, "landscape");
      await expect.poll(async () => Object.keys(await remembered(p)).length).toBe(1);
      await p.evaluate((key) => {
        const name = Object.keys(localStorage).find((k) => k.startsWith("dp.recentDiagrams:"))!;
        const list = JSON.parse(localStorage.getItem(name)!) as object[];
        localStorage.setItem(name, JSON.stringify([{ key, at: Date.now() + 1000 }, ...list]));
      }, HIDDEN_KEY);
    });
    await expect(page.getByTestId("last-opened-landscape")).toBeVisible();
    await expect(page.getByTestId("pins-main").getByRole("link")).toHaveCount(3);
    await expect(page.getByText(/^\d+ more$/)).toHaveText("3 more");
    expect(await page.content()).not.toMatch(new RegExp(`${HIDDEN.name}|${HIDDEN.id}`));
    await expect.poll(async () => JSON.stringify(await remembered(page))).not.toContain(HIDDEN.id);
    await context.close();
  });
});

test("the panel of a selected box has no switch, because it is about the diagram; the pin at the end of the path stays", async ({ page }) => {
  await openDiagram(page, KEY);
  await expect(pinSwitch(page)).toBeVisible();
  await page.getByTestId("node-database").click();
  await expect(page.getByTestId("field-name")).toHaveValue("Database");
  await expect(pinSwitch(page)).toHaveCount(0);
  await expect(pinButton(page)).toBeVisible();
  await clickEmptyCanvas(page);
  await expect(pinSwitch(page)).toBeVisible();
});
