/** "More settings" in the dialog Settings (MOD-14): who gets which links, each way there and back by pointer and by keyboard, unsaved text on the way, a person who may set only BMO, and none of it in an export. */

import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import type { Page } from "@playwright/test";
import { CredentialStore, fixedKey, type KeySource } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { setHubPermissions, usersPath } from "../../src/core/users.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { openSite, test as siteTest, watch } from "./exportSite.js";
import { callAs, expect, openAdvanced, openDiagram, plain, ROLE_USERS, signIn, sizeTo, test, testPassword, writeTestUsers } from "./fixtures.js";

/** Where each link leads: its address, and the heading there. */
const PLACES = {
  rules: { at: /#\/d\/landscape\?(?:.*&)?p=rules$/, heading: "Rules" },
  people: { at: /#\/people$/, heading: "People and permissions" },
  bmo: { at: /#\/settings\/credentials\?part=bmo$/, heading: "BMO" },
  credentials: { at: /#\/settings\/credentials$/, heading: "Credentials" },
} as const;
type Place = keyof typeof PLACES;
const ALL = Object.keys(PLACES) as Place[];

const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });

/** The dialog Settings, open. */
async function openSettings(page: Page) {
  await page.getByTestId("settings-btn").click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The links that the dialog has, from the top. The dialog is closed again. */
async function linksIn(page: Page): Promise<string[]> {
  const dialog = await openSettings(page);
  const links = await dialog.getByRole("link").allTextContents();
  await expect(dialog.getByRole("heading", { name: "More settings" })).toHaveCount(links.length ? 1 : 0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  return links.map((l) => l.trim());
}

/** Open Settings and follow one of its links. */
async function follow(page: Page, place: Place): Promise<void> {
  await openSettings(page);
  await page.getByTestId(`settings-${place}`).click();
  await expect(page.getByTestId("settings")).toHaveCount(0);
}

/** The same without the pointer: from the button on, Enter opens the dialog, Tab goes through it, and Enter follows the link. */
async function followByKeys(page: Page, place: Place): Promise<void> {
  await page.getByTestId("settings-btn").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("theme-system")).toBeFocused();
  const link = page.getByTestId(`settings-${place}`);
  for (let i = 0; i < 6 && !(await link.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("settings")).toHaveCount(0);
}

for (const [how, go] of [
  ["the pointer", follow],
  ["the keyboard", followByKeys],
] as const)
  test(`in a project each link leads there by ${how}, with the focus on the heading, and Back leads back to the diagram`, async ({ page }) => {
    await openDiagram(page, "landscape");
    for (const place of ALL) {
      await go(page, place);
      const { at, heading: name } = PLACES[place];
      await expect(page, place).toHaveURL(at);
      await expect(heading(page, name), place).toBeFocused();
      await expect(heading(page, name), place).toBeInViewport();
      await page.goBack();
      await expect(page, place).toHaveURL(/#\/d\/landscape$/);
      await expect(heading(page, name), place).toHaveCount(0);
      await expect(page.getByTestId("canvas"), place).toBeVisible();
    }
  });

test("with sign-in off a project has all four links, and the pages of the server all but Rules", async ({ page }) => {
  await openDiagram(page, "landscape");
  expect(await linksIn(page)).toEqual(["Rules", "People and permissions", "BMO", "Credentials"]);
  await page.getByTestId("go-home").click();
  await expect(page.getByTestId("hub-shell")).toBeVisible();
  expect(await linksIn(page)).toEqual(["People and permissions", "BMO", "Credentials"]);
});

test("in a draft the link leads to the rules of that draft, here and in a new tab", async ({ page, server }) => {
  const made = await fetch(`${server.url}api/drafts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Plan" }) });
  const { id } = (await made.json()) as { id: string };
  await openDiagram(page, "landscape");
  await page.getByTestId(`draft-${id}`).click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await openSettings(page);
  const [tab] = await Promise.all([page.context().waitForEvent("page"), page.getByTestId("settings-rules").click({ modifiers: ["ControlOrMeta"] })]);
  await page.getByTestId("settings-rules").click();
  for (const at of [tab, page]) {
    await expect(heading(at, "Rules")).toBeVisible();
    await expect(at.getByTestId("draft-banner")).toBeVisible();
    expect(new URLSearchParams(at.url().split("?")[1]).get("m")).toBe(`draft:${id}`);
  }
  await tab.close();
});

test("a link that is opened in a new tab leaves the dialog and the page as they are", async ({ page }) => {
  await openDiagram(page, "landscape");
  await openSettings(page);
  const [tab] = await Promise.all([page.context().waitForEvent("page"), page.getByTestId("settings-people").click({ modifiers: ["ControlOrMeta"] })]);
  await expect(heading(tab, "People and permissions")).toBeVisible();
  await expect(page.getByTestId("settings")).toBeVisible();
  await expect(page).toHaveURL(/#\/d\/landscape$/);
  await tab.close();
});

test("a theme chosen just before a link is followed stays, on the page it leads to and after a reload", async ({ page }) => {
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  await openDiagram(page, "landscape");
  await openSettings(page);
  await page.getByTestId("theme-light").check();
  await page.getByTestId("settings-people").click();
  await expect(heading(page, "People and permissions")).toBeVisible();
  expect(await theme()).toBe("light");
  await page.reload();
  await expect(heading(page, "People and permissions")).toBeVisible();
  expect(await theme()).toBe("light");
  await openSettings(page);
  await expect(page.getByTestId("theme-light")).toBeChecked();
});

test.describe("on the pages of the server", () => {
  test.beforeEach(async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.getByTestId("go-home").click();
    await expect(page.getByTestId("hub-shell")).toBeVisible();
  });

  for (const place of ["people", "bmo", "credentials"] as const)
    test(`from Home, the link ${place} leads to that page with the focus on its heading, and Back leads Home`, async ({ page }) => {
      const home = page.url();
      await follow(page, place);
      await expect(page).toHaveURL(PLACES[place].at);
      await expect(heading(page, PLACES[place].heading)).toBeInViewport();
      await expect(heading(page, PLACES[place].heading)).toBeFocused();
      await page.goBack();
      await expect(heading(page, PLACES[place].heading)).toHaveCount(0);
      expect(page.url()).toBe(home);
    });

  test("the link bmo leads to BMO's settings again when their address is on screen already", async ({ page }) => {
    await follow(page, "bmo");
    await expect(heading(page, "BMO")).toBeFocused();
    await page.locator(".hub-main").evaluate((e) => e.scrollTo(0, 0));
    await expect(heading(page, "Credentials")).toBeInViewport();
    await follow(page, "bmo");
    await expect(heading(page, "BMO")).toBeFocused();
    await expect(heading(page, "Credentials")).not.toBeInViewport();
  });

  for (const [how, go] of [
    ["the pointer", follow],
    ["the keyboard", followByKeys],
  ] as const)
    test(`the link credentials leads to the top of that page again by ${how} when its address is on screen and it is scrolled down, with the focus on its heading`, async ({ page }) => {
      await sizeTo(page, 1280, 700);
      await follow(page, "credentials");
      const top = heading(page, "Credentials");
      await expect(top).toBeFocused();
      // Twice: the second time the heading has had the focus before.
      for (let i = 0; i < 2; i++) {
        const url = page.url();
        await page.locator(".hub-main").evaluate((e) => e.scrollTo(0, e.scrollHeight));
        await expect(top).not.toBeInViewport();
        await go(page, "credentials");
        await expect(top).toBeFocused();
        await expect(top).toBeInViewport();
        expect(page.url()).toBe(url);
      }
      // It stays the page's own: closing Settings with Escape leaves the place where it is, and the focus on the button.
      await page.locator(".hub-main").evaluate((e) => e.scrollTo(0, e.scrollHeight));
      await openSettings(page);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("settings-btn")).toBeFocused();
      await expect(top).not.toBeInViewport();
    });

  test("the link credentials leads to the top of that page while BMO's settings at its foot are on screen", async ({ page }) => {
    await follow(page, "bmo");
    await expect(heading(page, "BMO")).toBeFocused();
    await expect(heading(page, "Credentials")).not.toBeInViewport();
    await follow(page, "credentials");
    await expect(page).toHaveURL(PLACES.credentials.at);
    await expect(heading(page, "Credentials")).toBeInViewport();
  });
});

test.describe("text that is not saved", () => {
  test("in a project every link asks first: Cancel keeps the text and gives the focus back, and Discard leads there", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.getByTestId("open-import").click();
    await openAdvanced(page);
    const text = page.getByTestId("intake-name");
    await text.fill("Internet Banking");
    const before = page.url();
    for (const place of ALL) {
      await follow(page, place);
      const question = page.getByTestId("dialog");
      await expect(question, place).toContainText("Discard your unsaved changes?");
      expect(page.url(), place).toBe(before);
      await question.getByTestId("dialog-cancel").click();
      await expect(question, place).toHaveCount(0);
      await expect(text, place).toHaveValue("Internet Banking");
      await expect(page.getByTestId("settings-btn"), place).toBeFocused();
      expect(page.url(), place).toBe(before);
    }
    await follow(page, "people");
    await page.getByTestId("dialog-confirm").click();
    await expect(heading(page, "People and permissions")).toBeFocused();
  });

  test("BMO's settings ask before another page, and not before the credentials, which stand on the same one", async ({ page }) => {
    await openDiagram(page, "landscape");
    await follow(page, "bmo");
    await page.getByTestId("bmo-backend-direct").check();
    await follow(page, "people");
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("bmo-backend-direct")).toBeChecked();
    await expect(page.getByTestId("settings-btn")).toBeFocused();
    await expect(page).toHaveURL(PLACES.bmo.at);
    await follow(page, "credentials");
    await expect(page).toHaveURL(PLACES.credentials.at);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    await expect(page.getByTestId("bmo-backend-direct")).toBeChecked();
  });
});

/** The credential that BMO's settings name. */
const KEPT = "claude-of-the-team";
/** What somebody who may set BMO and nothing of the credentials must not learn: the name of another one, and every value. */
const OTHER = "claude-of-ops";
const VALUES = ["value-of-the-first-Q9x", "value-of-the-other-W4z"];
const SECRET = [OTHER, ...VALUES];

const bmoFile = (root: string): string => path.join(root, ".dp", "bmo.json");
const bmoSaved = (root: string) => JSON.parse(fs.readFileSync(bmoFile(root), "utf-8"));

/** Two credentials for one service, and BMO set to use the first. */
function storeCredentials(root: string, keys: KeySource): void {
  const store = new CredentialStore(root, { keys });
  // The other one first: it is what "the first key stored" would name.
  for (const [i, name] of [OTHER, KEPT].entries()) store.add({ name, provider: "anthropic", value: VALUES[i] });
  fs.writeFileSync(bmoFile(root), JSON.stringify({ enabled: true, backend: "direct", provider: "anthropic", model: "claude-sonnet-5-5", credential: KEPT }), { mode: 0o600 });
}

/** The answers of dp's API that the page gets from now on, each with its route. */
function answersOf(page: Page): () => Promise<{ route: string; text: string }[]> {
  const got: Promise<{ route: string; text: string }>[] = [];
  page.on("response", (r) => {
    const { pathname } = new URL(r.url());
    const route = `${r.request().method()} ${pathname}`;
    // A page that is left does not wait for its answers.
    if (pathname.startsWith("/api/")) got.push(r.text().then((text) => ({ route, text }), () => ({ route, text: "" }))); // prettier-ignore
  });
  return () => Promise.all(got);
}

test.describe("with sign-in", () => {
  test.use({ users: { list: ROLE_USERS } });

  test("an architect gets all four links; a person without these permissions Rules alone in the project, and none on the pages of the server", async ({ page, server, browser }) => {
    await signIn(page, "architect");
    await openDiagram(page, "landscape");
    expect(await linksIn(page)).toEqual(["Rules", "People and permissions", "BMO", "Credentials"]);
    const other = await browser.newPage();
    await other.goto(server.url);
    await signIn(other, "engineer");
    await openDiagram(other, "landscape");
    expect(await linksIn(other)).toEqual(["Rules"]);
    await other.getByTestId("go-home").click();
    await expect(other.getByTestId("hub-shell")).toBeVisible();
    expect(await linksIn(other)).toEqual([]);
    await other.close();
  });

  test("a person who may set only BMO gets there and saves another model, and the key it uses stays: they see its name and nothing else of any credential", async ({ page, server }) => {
    storeCredentials(server.root, server.keys);
    setHubPermissions(usersPath(server.root), "viewer", ["bmo.settings"]);
    const answers = answersOf(page);
    await signIn(page, "viewer");
    await openDiagram(page, "landscape");
    expect(await linksIn(page)).toEqual(["Rules", "BMO"]);
    await follow(page, "bmo");
    await expect(page).toHaveURL(PLACES.credentials.at);
    await expect(heading(page, "BMO settings")).toBeFocused();
    await expect(page.getByTestId("credentials-page")).toHaveCount(0);
    await expect(page.getByTestId("rail-bmo")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("bmo-credential-kept")).toContainText(KEPT);
    await expect(page.getByTestId("bmo-credential")).toHaveCount(0);

    // Another service does not get this key, and the one before has it back.
    const key = page.getByTestId("bmo-credential-kept");
    const stays = `The credential “${KEPT}” is set, and it stays when you save.`;
    await expect(key).toContainText(stays);
    await page.getByTestId("bmo-provider").selectOption("openai");
    await expect(key).toContainText("so it is not used for this one");
    await expect(key).not.toContainText(stays);
    await page.getByTestId("bmo-provider").selectOption("anthropic");
    await expect(key).toContainText(stays);

    await page.getByTestId("bmo-model").fill("claude-haiku-5-5");
    await page.getByTestId("bmo-save").click();
    // The button is not enough: it cannot be pressed while it saves either, and then a reload would ask about unsaved text.
    await expect(page.getByTestId("toast-success")).toContainText("Saved the BMO settings.");
    await expect(page.getByTestId("bmo-save")).toBeDisabled();
    await expect.poll(() => bmoSaved(server.root)).toMatchObject({ backend: "direct", provider: "anthropic", model: "claude-haiku-5-5", credential: KEPT });
    await page.reload();
    await expect(page.getByTestId("bmo-model")).toHaveValue("claude-haiku-5-5");
    await expect(page.getByTestId("bmo-credential-kept")).toContainText(KEPT);

    // They are told that the key goes along when the requests go to an address of their own.
    const goesAlong = page.getByText("The prompts and the key below go to that address.");
    await expect(goesAlong).toHaveCount(0);
    await page.getByTestId("bmo-custom-endpoint").check();
    await expect(goesAlong).toBeVisible();
    await expect(page.getByTestId("bmo-custom-endpoint")).toHaveAccessibleDescription("The prompts and the key below go to that address.");

    const html = await page.content();
    const all = await answers();
    expect(all.map((a) => a.route)).toEqual(expect.arrayContaining(["GET /api/hub", "GET /api/bmo", "PUT /api/bmo/settings"]));
    for (const secret of SECRET) {
      expect(html).not.toContain(secret);
      expect(all.filter((a) => a.text.includes(secret)).map((a) => a.route)).toEqual([]);
    }
    // Nor does the server tell them when they ask for the credentials themselves.
    const asked = await callAs(server, "viewer", "GET", "/credentials");
    expect(asked.status).toBe(403);
    for (const secret of [KEPT, ...SECRET]) expect(JSON.stringify(asked.json)).not.toContain(secret);
  });
});

/** A demo hub (the projects `onboarding` and `payments`) with sign-in on, and the two credentials. */
const hubTest = plain.extend<{ hub: { url: string; root: string } }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-settings-"));
    copyDemoHub(root);
    writeTestUsers(root, ROLE_USERS);
    const keys = fixedKey("e2e-test-key");
    storeCredentials(root, keys);
    const { app } = createHubApp(root, { keys });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    await use({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, root });
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  },
});

hubTest.describe("in a hub", () => {
  const enter = async (page: Page, url: string, name: string) => {
    await page.goto(url);
    await page.getByTestId("sign-in-name").fill(name);
    await page.getByTestId("sign-in-password").fill(testPassword(name));
    await page.getByTestId("sign-in-submit").click();
    await page.getByTestId("user-chip").waitFor();
  };

  hubTest("its pages have the links to the pages of the hub, a project has Rules as well, and Back leads to that project", async ({ page, hub }) => {
    await enter(page, hub.url, "architect");
    expect(await linksIn(page)).toEqual(["People and permissions", "BMO", "Credentials"]);
    await page.getByTestId("rail-project-payments").click();
    await expect(page.getByTestId("canvas")).toBeVisible();
    expect(await linksIn(page)).toEqual(["Rules", "People and permissions", "BMO", "Credentials"]);
    await follow(page, "rules");
    await expect(heading(page, "Rules")).toBeFocused();
    expect(page.url()).toContain("pr=payments");
    await page.goBack();
    await expect(heading(page, "Rules")).toHaveCount(0);
    await follow(page, "credentials");
    await expect(heading(page, "Credentials")).toBeFocused();
    await page.goBack();
    await expect(page.getByTestId("canvas")).toBeVisible();
    expect(page.url()).toContain("pr=payments");
  });

  hubTest("a person who may set only BMO has that link and no other on its pages, and learns the name of the key it uses alone", async ({ page, hub }) => {
    setHubPermissions(usersPath(hub.root), "viewer", ["bmo.settings"]);
    const answers = answersOf(page);
    await enter(page, hub.url, "viewer");
    expect(await linksIn(page)).toEqual(["BMO"]);
    await follow(page, "bmo");
    await expect(page.getByTestId("bmo-settings-page")).toContainText("They count for every project of this hub.");
    await expect(page.getByTestId("bmo-credential-kept")).toContainText(KEPT);
    const html = await page.content();
    const all = await answers();
    for (const secret of SECRET) {
      expect(html).not.toContain(secret);
      expect(all.filter((a) => a.text.includes(secret)).map((a) => a.route)).toEqual([]);
    }
  });

  hubTest("a person without any of these permissions has the theme alone there, and Rules in a project", async ({ page, hub }) => {
    await enter(page, hub.url, "viewer");
    expect(await linksIn(page)).toEqual([]);
    await page.getByTestId("rail-project-payments").click();
    await expect(page.getByTestId("canvas")).toBeVisible();
    expect(await linksIn(page)).toEqual(["Rules"]);
  });
});

siteTest("an export has the theme under Settings and no link to any settings page", async ({ page, site }) => {
  const w = watch(page);
  await openSite(page, site);
  const dialog = await openSettings(page);
  await expect(dialog.getByRole("link")).toHaveCount(0);
  await expect(dialog).not.toContainText("More settings");
  await dialog.getByRole("radio", { name: "Light" }).check();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
  await page.getByTestId("settings-close").click();
  await expect(page.getByTestId("settings-btn")).toBeFocused();
  expect(w.bad).toEqual([]);
  expect(w.errors).toEqual([]);
});
