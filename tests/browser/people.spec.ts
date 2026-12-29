/** People and permissions (SEC-04, SEC-05, Wave 26b): the People and Roles tabs, "What can I do here?", the accept panel and "Only people I add", in a hub with sign-in and in one project. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { expect, type Browser, type Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { saveRoles, serializeRoles } from "../../src/core/roles.js";
import { hashPassword, needUsers, usersPath, writeUsers } from "../../src/core/users.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { PRESETS } from "../../src/shared/permissions.js";
import { plain as base, ROLE_USERS, test as singleTest, testPassword } from "./fixtures.js";

const TEST_HASH = { N: 1024, r: 8, p: 1 };

interface Hub {
  url: string;
  root: string;
}

/** A demo hub (projects `onboarding` and `payments`) with sign-in on: architect, engineer and viewer. */
const test = base.extend<{ hub: Hub }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-people-"));
    copyDemoHub(root);
    writeUsers(
      usersPath(root),
      ROLE_USERS.map((u) => ({ name: u.name, role: u.role, password: hashPassword(testPassword(u.name), TEST_HASH) })),
    );
    const { app } = createHubApp(root, { keys: fixedKey("e2e-test-key") });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    await use({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, root });
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  },
});

/** Sign in on the hub's sign-in page; wait for the user chip. */
async function signInHub(page: Page, url: string, name: string, password = testPassword(name), hash = ""): Promise<void> {
  await page.goto(url + hash);
  await page.getByTestId("sign-in-name").fill(name);
  await page.getByTestId("sign-in-password").fill(password);
  await page.getByTestId("sign-in-submit").click();
  await page.getByTestId("user-chip").waitFor();
}

/** A second browser context, signed in as `name`. */
async function asPerson(browser: Browser, url: string, name: string, password?: string, hash = ""): Promise<{ page: Page; close(): Promise<void> }> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInHub(page, url, name, password, hash);
  return { page, close: () => ctx.close() };
}

/** What `name` may do in `project` right now, as the server says it: the permissions of `/api/state`. */
async function permissionsOf(page: Page, url: string, project: string): Promise<string[]> {
  const r = await page.request.get(`${url}api/state`, { headers: { "X-DP-Project": project } });
  expect(r.status()).toBe(200);
  return (await r.json()).permissions;
}

const readUsers = (hub: Hub) => fs.readFileSync(usersPath(hub.root), "utf-8");
const hubProjects = async (page: Page, url: string): Promise<string[]> => ((await (await page.request.get(`${url}api/hub`)).json()).projects as { id: string }[]).map((p) => p.id);

/** Change one cell of the grid and read the words before sending; returns the dialog's lines. */
async function chooseCell(page: Page, person: string, project: string, value: string): Promise<string> {
  await page.getByTestId(`cell-${person}-${project}`).selectOption({ label: value });
  await expect(page.getByTestId("people-confirm")).toBeVisible();
  return (await page.getByTestId("people-confirm-lines").textContent()) ?? "";
}

test.describe("entry: who sees the page", () => {
  test("an architect finds it in the user menu and on the rail; a viewer does not, and the address says why", async ({ page, hub, browser }) => {
    await signInHub(page, hub.url, "architect");
    await expect(page.getByTestId("rail-people")).toBeVisible();
    await page.getByTestId("user-chip").click();
    await expect(page.getByTestId("people-link")).toHaveText("People and permissions");
    await page.getByTestId("people-link").click();
    await expect(page).toHaveURL(/#\/people/);
    await expect(page.getByTestId("people-page")).toContainText("People and permissions");
    await expect(page.getByTestId("people-grid")).toBeVisible();

    const viewer = await asPerson(browser, hub.url, "viewer");
    await expect(viewer.page.getByTestId("rail-people")).toHaveCount(0);
    await viewer.page.getByTestId("user-chip").click();
    await expect(viewer.page.getByTestId("user-menu")).toBeVisible();
    await expect(viewer.page.getByTestId("people-link")).toHaveCount(0);
    await viewer.page.evaluate(() => (window.location.hash = "#/people"));
    await expect(viewer.page.locator("body")).toContainText("You cannot see this page");
    await expect(viewer.page.getByTestId("people-grid")).toHaveCount(0);
    await viewer.close();
  });

  test("a person who can manage one project, and is no hub administrator, sees that project and no hub controls", async ({ page, hub, browser }) => {
    await signInHub(page, hub.url, "architect");
    await page.goto(`${hub.url}#/people`);
    // Hub permissions are editable here (architect holds hub.admin): columns and the Add person button.
    await expect(page.getByTestId("person-add")).toBeVisible();
    await expect(page.getByTestId("hubperm-engineer-credentials")).toBeEnabled();
    await expect(page.getByTestId("person-reset-engineer")).toBeVisible();

    // Make engineer an Architect in Onboarding only.
    await chooseCell(page, "engineer", "onboarding", "Architect");
    await page.getByTestId("people-confirm-apply").click();
    await expect(page.getByTestId("people-confirm")).toHaveCount(0);

    const eng = await asPerson(browser, hub.url, "engineer", undefined, "#/people");
    await expect(eng.page.getByTestId("people-grid")).toBeVisible();
    await expect(eng.page.getByTestId("person-add")).toHaveCount(0);
    await expect(eng.page.getByTestId("person-reset-engineer")).toHaveCount(0);
    await expect(eng.page.getByTestId("person-remove-engineer")).toHaveCount(0);
    await expect(eng.page.getByTestId("hubperm-engineer-credentials")).toHaveCount(0);
    await expect(eng.page.getByTestId("person-everywhere-engineer")).toHaveCount(0);
    // Only the project they manage is a column.
    await expect(eng.page.getByTestId("people-col-onboarding")).toBeVisible();
    await expect(eng.page.getByTestId("people-col-payments")).toHaveCount(0);
    await eng.close();
  });

  test("the user menu is whole beside an open panel in a narrow window, and on the hub's own pages", async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect");
    /** The places of the menu, from corner to corner, where something else is drawn or nothing is. */
    const cut = async () => {
      await page.getByTestId("user-chip").click();
      const out = await page.getByTestId("user-menu").evaluate((menu) => {
        const r = menu.getBoundingClientRect();
        const xs = [r.left + 5, (r.left + r.right) / 2, r.right - 5];
        return xs.flatMap((x) => [r.top + 12, r.bottom - 12].map((y) => [Math.round(x), Math.round(y)] as const)).filter(([x, y]) => !menu.contains(document.elementFromPoint(x, y)));
      });
      await page.keyboard.press("Escape");
      return out;
    };
    for (const width of [760, 860, 1300]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${hub.url}#/home`);
      await expect(page.getByTestId("home-page")).toBeVisible();
      expect(await cut(), `home, ${width}`).toEqual([]);
      await page.goto(`${hub.url}#/d/landscape?pr=payments`);
      await page.locator(".react-flow__node").first().click();
      expect(await cut(), `a diagram, ${width}`).toEqual([]);
    }
    // Over the cards that lie over the canvas too.
    await page.getByTestId("checklist-open").click();
    await expect(page.getByTestId("checklist-card")).toBeVisible();
    expect(await cut(), "beside the checklist").toEqual([]);
  });

  test("the name of a diagram leaves the browser tab with the diagram: on the home page and after signing out", async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/d/containers-payments?pr=payments");
    await expect(page).toHaveTitle(/Payments/);
    await page.evaluate(() => (window.location.hash = "#/home"));
    await expect(page.getByTestId("home-page")).toBeVisible();
    await expect(page).toHaveTitle("designPerspectives");
    await page.evaluate(() => (window.location.hash = "#/d/containers-payments?pr=payments"));
    await expect(page).toHaveTitle(/Payments/);
    await page.getByTestId("user-chip").click();
    await page.getByTestId("sign-out").click();
    await expect(page.getByTestId("sign-in")).toBeVisible();
    await expect(page).toHaveTitle("designPerspectives");
  });

  singleTest("with sign-in off the rail link shows, the People tab explains `dp users init`, the Roles tab works", async ({ page, server }) => {
    await page.goto(`${server.url}#/home`);
    await expect(page.getByTestId("rail-people")).toBeVisible();
    await page.getByTestId("rail-people").click();
    await expect(page).toHaveURL(/#\/people/);
    await expect(page.getByTestId("people-signin-off")).toContainText("Sign-in is off");
    await expect(page.getByTestId("people-init-command")).toHaveText("dp users init");
    await expect(page.getByTestId("people-grid")).toHaveCount(0);

    await page.getByTestId("people-tab-roles").click();
    await expect(page).toHaveURL(/tab=roles/);
    await expect(page.getByTestId("roles-grid")).toBeVisible();
    // Roles can be prepared before sign-in is on: tick, save, see it kept.
    await expect(page.getByTestId("perm-viewer-edit")).not.toBeChecked();
    await page.getByTestId("perm-viewer-edit").check();
    await page.getByTestId("roles-save").click();
    await page.getByTestId("roles-save-confirm").click();
    await expect(page.getByTestId("roles-save-dialog")).toHaveCount(0);
    expect(fs.readFileSync(path.join(server.root, "architecture", "roles.json"), "utf-8")).toContain("edit");
    await page.reload();
    await expect(page.getByTestId("perm-viewer-edit")).toBeChecked();
  });
});

test.describe("the People tab", () => {
  test("add a person: the password is shown once, gone from the page afterwards, and works; a role in one project, none in another", async ({ page, hub, browser }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/people");
    await page.getByTestId("person-add").click();
    await page.getByTestId("person-add-name").fill("dana");
    await page.getByTestId("person-add-role").selectOption({ label: "Viewer" });
    await page.getByTestId("person-add-submit").click();

    const password = (await page.getByTestId("one-time-password").textContent())!.trim();
    expect(password.length).toBeGreaterThan(8);
    await expect(page.getByTestId("one-time-password-note")).toContainText("Shown only now");
    await page.getByTestId("one-time-password-close").click();
    // The button of the form that opened this dialog is gone: the focus goes to the one that opened the form.
    await expect(page.getByTestId("person-add")).toBeFocused();
    await expect(page.getByTestId("one-time-password-dialog")).toHaveCount(0);
    await expect(page.getByTestId("person-row-dana")).toBeVisible();
    // Not in the page any more: not in the text, not in any input value, not in the address.
    expect(await page.content()).not.toContain(password);
    expect(await page.evaluate(() => document.body.innerText)).not.toContain(password);
    expect(page.url()).not.toContain(password);
    // Nor on disk in the clear.
    expect(readUsers(hub)).not.toContain(password);

    // Onboarding: No access. The words come before anything is sent.
    const none = await chooseCell(page, "dana", "onboarding", "No access");
    expect(none).toContain("dana");
    expect(none).toContain("Customer onboarding");
    const beforeApply = readUsers(hub);
    expect(beforeApply).not.toContain('"none"');
    await page.getByTestId("people-confirm-apply").click();
    await expect(page.getByTestId("people-confirm")).toHaveCount(0);
    expect(readUsers(hub)).toContain('"none"');
    // Payments: Engineer, with the words "dana: Engineer in Payments ...".
    const eng = await chooseCell(page, "dana", "payments", "Engineer");
    expect(eng).toContain("dana: Viewer to Engineer in Payments");
    expect(eng).toContain("gains");
    await page.getByTestId("people-confirm-apply").click();
    await expect(page.getByTestId("people-confirm")).toHaveCount(0);
    await expect(page.getByTestId("cell-dana-payments")).toHaveValue("engineer");
    await expect(page.getByTestId("cell-dana-onboarding")).toHaveValue("none");

    // Cancelling sends nothing.
    const before = readUsers(hub);
    await chooseCell(page, "dana", "payments", "Viewer");
    await page.getByTestId("people-confirm-cancel").click();
    expect(readUsers(hub)).toBe(before);

    // Dana signs in with the one-time password: sees Payments, not Onboarding.
    const dana = await asPerson(browser, hub.url, "dana", password);
    await expect(dana.page.getByTestId("project-payments")).toBeVisible();
    await expect(dana.page.getByTestId("project-onboarding")).toHaveCount(0);
    const seen = await hubProjects(dana.page, hub.url);
    expect(seen).toContain("payments");
    expect(seen).not.toContain("onboarding");
    const refused = await dana.page.request.get(`${hub.url}api/state`, { headers: { "X-DP-Project": "onboarding" } });
    expect(refused.status()).toBe(403);
    expect(await permissionsOf(dana.page, hub.url, "payments")).toContain("draft.create");
    await dana.close();
  });

  test("Add person: changing only the role counts as unsaved, so closing asks first", async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/people");
    await page.getByTestId("person-add").click();
    const add = page.getByTestId("person-add-dialog");
    await page.getByTestId("person-add-role").selectOption({ label: "Architect" });
    await add.getByRole("button", { name: "Close" }).click();
    const ask = page.getByTestId("dialog");
    await expect(ask).toBeVisible();
    await page.getByTestId("dialog-cancel").click();
    await expect(add).toBeVisible();
    await expect(page.getByTestId("person-add-role")).toHaveValue("architect");
    await add.getByRole("button", { name: "Close" }).click();
    await page.getByTestId("dialog-confirm").click();
    await expect(add).toHaveCount(0);
  });

  test("a name that is taken is refused with the reason, and no password is shown", async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/people");
    await page.getByTestId("person-add").click();
    await page.getByTestId("person-add-name").fill("viewer");
    await page.getByTestId("person-add-submit").click();
    await expect(page.getByTestId("person-add-error")).toBeVisible();
    await expect(page.getByTestId("one-time-password")).toHaveCount(0);
  });

  test("the guard: the last manager of a project and the last hub administrator cannot be set to No access or removed", async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/people");
    const before = readUsers(hub);

    // The only person who can manage Onboarding is architect: No access is refused, with the reason.
    const words = await chooseCell(page, "architect", "onboarding", "No access");
    expect(words).toContain("architect");
    await page.getByTestId("people-confirm-apply").click();
    const error = page.getByTestId("people-confirm-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText("people.manage");
    await expect(page.getByTestId("people-confirm")).toBeVisible(); // stays open, nothing was applied
    await page.getByTestId("people-confirm-cancel").click();
    expect(readUsers(hub)).toBe(before);
    await expect(page.getByTestId("cell-architect-onboarding")).not.toHaveValue("none");

    // Removing the last person who holds hub.admin: refused as well.
    await page.getByTestId("person-remove-architect").click();
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("people-error")).toBeVisible();
    await expect(page.getByTestId("people-error")).toContainText(/hub\.admin|manage/);
    await expect(page.getByTestId("person-row-architect")).toBeVisible();
    expect(readUsers(hub)).toBe(before);

    // The line under the grid says the rule.
    await expect(page.getByTestId("people-guard-note")).toContainText("Every project keeps at least one person who can manage it");
  });

  test("a hub permission tick box shows its words and applies", async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/people");
    const box = page.getByTestId("hubperm-viewer-credentials");
    await expect(box).not.toBeChecked();
    await box.click(); // the box shows the saved state until Apply, so click rather than check
    await expect(page.getByTestId("people-confirm-lines")).toContainText("viewer");
    await expect(page.getByTestId("people-confirm-lines")).toContainText("credentials");
    await page.getByTestId("people-confirm-cancel").click();
    await expect(box).not.toBeChecked(); // nothing sent, the page shows the saved state

    await box.click();
    await page.getByTestId("people-confirm-apply").click();
    await expect(page.getByTestId("people-confirm")).toHaveCount(0);
    await expect(box).toBeChecked();
    expect(readUsers(hub)).toContain("credentials");
  });

  test('"What can X do here?" from the grid lists the role and the permissions in groups', async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/people");
    await page.getByTestId("person-can-viewer").click();
    const dialog = page.getByTestId("what-can-do-dialog");
    await expect(dialog).toContainText("What can viewer do here?");
    await expect(page.getByTestId("what-can-do-role")).toHaveText("Viewer");
    const list = page.getByTestId("what-can-do");
    await expect(list.locator("h3").first()).toBeVisible();
    await expect(list.locator("code", { hasText: /^comment$/ })).toBeVisible();
    await expect(list.locator("code", { hasText: /^draft\.apply$/ })).toHaveCount(0);
    // Another project of the grid.
    await page.getByTestId("what-can-do-project").selectOption({ label: "Payments" });
    await expect(page.getByTestId("what-can-do-role")).toHaveText("Viewer");
    await page.getByTestId("what-can-do-dialog-close").click();
    await expect(dialog).toHaveCount(0);

    // A person with no access there: the words say so instead of a list.
    await chooseCell(page, "viewer", "payments", "No access");
    await page.getByTestId("people-confirm-apply").click();
    await expect(page.getByTestId("people-confirm")).toHaveCount(0);
    await page.getByTestId("person-can-viewer").click();
    await page.getByTestId("what-can-do-project").selectOption({ label: "Payments" });
    await expect(page.getByTestId("what-can-do-none")).toContainText("No access to this project");
  });
});

test.describe("the Roles tab", () => {
  test("tick one permission: the diff in words before saving, then the person has it; the role file changed", async ({ page, hub, browser }) => {
    const eng = await asPerson(browser, hub.url, "engineer");
    expect(await permissionsOf(eng.page, hub.url, "payments")).not.toContain("draft.apply");

    await signInHub(page, hub.url, "architect", undefined, "#/people?tab=roles&project=payments");
    await expect(page.getByTestId("roles-grid")).toBeVisible();
    await expect(page.getByTestId("roles-save")).toBeDisabled();
    const box = page.getByTestId("perm-engineer-draft.apply");
    await expect(box).not.toBeChecked();
    await box.check();
    await expect(page.getByTestId("roles-save")).toBeEnabled();
    await page.getByTestId("roles-save").click();
    const diff = page.getByTestId("roles-diff");
    await expect(diff).toContainText("Engineer gains draft.apply");
    await expect(page.getByTestId("roles-diff-people")).toContainText("engineer gains");
    await expect(page.getByTestId("roles-diff-people")).toContainText("draft.apply");

    // Cancel: nothing is written.
    await page.getByTestId("roles-save-cancel").click();
    expect(await permissionsOf(eng.page, hub.url, "payments")).not.toContain("draft.apply");

    await page.getByTestId("roles-save").click();
    await page.getByTestId("roles-save-confirm").click();
    await expect(page.getByTestId("roles-save-dialog")).toHaveCount(0);
    await expect(page.getByTestId("roles-save")).toBeDisabled(); // saved: nothing left to save
    await expect(box).toBeChecked();

    // On the next request the engineer holds it, in Payments only.
    expect(await permissionsOf(eng.page, hub.url, "payments")).toContain("draft.apply");
    expect(await permissionsOf(eng.page, hub.url, "onboarding")).not.toContain("draft.apply");
    // The definition is in the project's folder, for git, History and `dp diff`.
    const file = fs.readFileSync(path.join(hub.root, "payments", "architecture", "roles.json"), "utf-8");
    expect(file).toContain("draft.apply");
    expect(fs.existsSync(path.join(hub.root, "onboarding", "architecture", "roles.json"))).toBe(false);
    await eng.close();
  });

  test("a role edit that would leave nobody who can manage the project is refused with the reason, and nothing is written", async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/people?tab=roles&project=onboarding");
    await page.getByTestId("perm-architect-people.manage").uncheck();
    await page.getByTestId("roles-save").click();
    await page.getByTestId("roles-save-confirm").click();
    await expect(page.getByTestId("roles-save-error")).toContainText("people.manage");
    await expect(page.getByTestId("roles-save-dialog")).toBeVisible();
    await page.getByTestId("roles-save-cancel").click();
    expect(fs.existsSync(path.join(hub.root, "onboarding", "architecture", "roles.json"))).toBe(false);
    // The page's own copy goes back to the saved roles with the preset button; nothing was saved before.
    await page.getByTestId("roles-reset").click();
    await expect(page.getByTestId("perm-architect-people.manage")).toBeChecked();
  });

  test("a new role from empty, and a column per role with one sentence per permission", async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/people?tab=roles&project=payments");
    await expect(page.getByTestId("perm-row-draft.apply")).toContainText("Apply a draft to main");
    await expect(page.getByTestId("roles-comments-note")).toContainText("Comments are visible to everyone who can open the project");
    await page.getByTestId("role-new").click();
    await page.getByTestId("role-new-name").fill("Reviewer");
    await page.getByTestId("role-new-empty").check();
    await page.getByTestId("role-new-add").click();
    await expect(page.getByTestId("role-name-reviewer")).toHaveValue("Reviewer");
    await page.getByTestId("perm-reviewer-open").check();
    await page.getByTestId("roles-save").click();
    await expect(page.getByTestId("roles-diff")).toContainText("New role Reviewer with open");
    await page.getByTestId("roles-save-confirm").click();
    await expect(page.getByTestId("roles-save-dialog")).toHaveCount(0);
    // The new role is now a choice on the People tab for Payments.
    await page.getByTestId("people-tab-people").click();
    await expect(page.getByTestId("cell-viewer-payments").locator("option", { hasText: "Reviewer" })).toHaveCount(1);
  });

  test("a person who does not see all of another project: a copied role says that its list may be missing, and no symbol names who sees what", async ({ page, hub }) => {
    const roleOf = (id: string, name: string, cannotSee: string[]) => ({ id, name, permissions: ["open" as const], defaultLens: "architect", cannotSee });
    saveRoles(path.join(hub.root, "onboarding"), [...PRESETS, roleOf("guest", "Guest", ["Access: Secret"]), roleOf("partner", "Partner", ["Access: Secret"])], null);
    const users = needUsers(usersPath(hub.root));
    writeUsers(
      usersPath(hub.root),
      users.map((u) => (u.name === "architect" ? { ...u, projects: { onboarding: "guest" } } : u)),
    );
    await signInHub(page, hub.url, "architect", undefined, "#/people?tab=roles&project=payments");
    await page.getByTestId("role-new").click();
    await page.getByTestId("role-new-name").fill("Outsider");
    await page.getByTestId("role-new-copy").check();
    await page.getByTestId("role-new-copy-project").selectOption("onboarding");
    const warned = page.getByTestId("role-new-copy-partial");
    await page.getByTestId("role-new-copy-role").selectOption("partner");
    await expect(warned).toContainText('dp cannot say whether this role has a "Cannot see" list there, and copies none');
    // Their own list is theirs to know.
    await page.getByTestId("role-new-copy-role").selectOption("guest");
    await expect(warned).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByTestId("roles-project").selectOption("onboarding");
    await expect(page.getByTestId("cannot-see-guest")).toContainText("Access: Secret");
    await expect(page.getByTestId("cannot-see-by-guest")).toHaveCount(0);
  });

  test("a new role whose long name starts with a digit gets an id that fits, twice (the page does not hang)", async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/people?tab=roles&project=payments");
    const name = "2026 quarterly architecture review board member";
    for (let i = 0; i < 2; i++) {
      await page.getByTestId("role-new").click();
      await page.getByTestId("role-new-name").fill(name);
      await page.getByTestId("role-new-empty").check();
      await page.getByTestId("role-new-add").click();
      await expect(page.getByTestId("role-new-dialog")).toHaveCount(0);
    }
    const names = page.locator('[data-testid^="role-name-role-"]');
    await expect(names).toHaveCount(2);
    const ids = (await names.evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!.slice("role-name-".length)))).sort();
    expect(ids).toEqual(["role-2026-quarterly-architecture-revie-2", "role-2026-quarterly-architecture-review"]);
    for (const id of ids) expect(id.length).toBeLessThanOrEqual(40);
  });

  test("unsaved role edits: switching project asks first, and so does Back; Cancel keeps the edit", async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/people?tab=roles&project=payments");
    const box = page.getByTestId("perm-viewer-edit");
    await box.check();
    await page.getByTestId("roles-project").selectOption("onboarding");
    const dialog = page.getByTestId("dialog");
    await expect(dialog).toBeVisible();
    await page.getByTestId("dialog-cancel").click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/project=payments/);
    await expect(page.getByTestId("roles-project")).toHaveValue("payments");
    await expect(box).toBeChecked();

    // Back goes to the previous address and is held at the same gate.
    await page.evaluate(() => (window.location.hash = "#/people?tab=people"));
    await expect(dialog).toBeVisible();
    await page.getByTestId("dialog-cancel").click();
    await expect(page).toHaveURL(/tab=roles/);
    await expect(box).toBeChecked();

    // Confirming leaves, and the edit is gone.
    await page.getByTestId("roles-project").selectOption("onboarding");
    await expect(dialog).toBeVisible();
    await page.getByTestId("dialog-confirm").click();
    await expect(page).toHaveURL(/project=onboarding/);
    await page.getByTestId("roles-project").selectOption("payments");
    await expect(page.getByTestId("perm-viewer-edit")).not.toBeChecked();
    await expect(page.getByTestId("dialog")).toHaveCount(0); // nothing unsaved now: no question
  });

  test("the keyboard: the arrow keys move between the tabs, Enter opens one, Space toggles a permission", async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/people");
    const people = page.getByTestId("people-tab-people");
    const roles = page.getByTestId("people-tab-roles");
    await people.focus();
    await expect(people).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowRight");
    await expect(roles).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/tab=roles/);
    await expect(roles).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("roles-grid")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(people).toBeFocused();
    await page.keyboard.press("End");
    await expect(roles).toBeFocused();
    await page.keyboard.press("Home");
    await expect(people).toBeFocused();

    await roles.focus();
    await page.keyboard.press("Enter");
    const box = page.getByTestId("perm-viewer-edit");
    await expect(box).not.toBeChecked();
    await box.focus();
    await page.keyboard.press("Space");
    await expect(box).toBeChecked();
    await page.keyboard.press("Space");
    await expect(box).not.toBeChecked();
  });
});

test.describe("the accept panel", () => {
  test("a roles.json changed on disk grants nothing until Accept; the bell and the Roles tab show the diff", async ({ page, hub, browser }) => {
    const eng = await asPerson(browser, hub.url, "engineer");
    expect(await permissionsOf(eng.page, hub.url, "payments")).not.toContain("draft.apply");

    // A pull or a hand edit: Engineer gains draft.apply in Payments.
    const roles = PRESETS.map((r) => (r.id === "engineer" ? { ...r, permissions: [...r.permissions, "draft.apply" as const] } : r));
    fs.writeFileSync(path.join(hub.root, "payments", "architecture", "roles.json"), serializeRoles(roles));

    await signInHub(page, hub.url, "architect", undefined, "#/home");
    await page.goto(`${hub.url}?pr=payments#/d/landscape?pr=payments`);
    await page.getByTestId("notifications").click();
    const bell = page.getByTestId("notifications-panel");
    await expect(bell).toContainText("The role definitions changed on disk: review and accept");
    await bell.getByText("The role definitions changed on disk").click();
    await expect(page).toHaveURL(/#\/people\?tab=roles/);
    const panel = page.getByTestId("roles-pending");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("Engineer gains");
    await expect(panel).toContainText("draft.apply");
    await expect(panel.getByTestId("roles-diff-people")).toContainText("engineer gains");
    // Saving is held back while a change waits.
    await expect(page.getByTestId("roles-save")).toBeDisabled();

    // Nothing is granted before Accept.
    expect(await permissionsOf(eng.page, hub.url, "payments")).not.toContain("draft.apply");
    await page.getByTestId("roles-accept").click();
    await expect(page.getByTestId("roles-pending")).toHaveCount(0);
    expect(await permissionsOf(eng.page, hub.url, "payments")).toContain("draft.apply");
    await expect(page.getByTestId("perm-engineer-draft.apply")).toBeChecked();
    await eng.close();
  });
});

test("the bell notice for changed role definitions comes when the model shown changes, without reopening the project", async ({ page, hub }) => {
  await signInHub(page, hub.url, "architect", undefined, "#/home");
  await page.goto(`${hub.url}?pr=payments#/d/landscape?pr=payments`);
  await page.getByTestId("ws-name").waitFor();
  await page.getByTestId("notifications").click();
  await expect(page.getByTestId("notifications-panel")).not.toContainText("The role definitions changed on disk");
  await page.getByTestId("notifications").click();

  // A pull: roles.json and the model change on disk together.
  const roles = PRESETS.map((r) => (r.id === "engineer" ? { ...r, permissions: [...r.permissions, "draft.apply" as const] } : r));
  fs.writeFileSync(path.join(hub.root, "payments", "architecture", "roles.json"), serializeRoles(roles));
  const ws = path.join(hub.root, "payments", "architecture", "workspace.json");
  const model = JSON.parse(fs.readFileSync(ws, "utf-8"));
  model.name = "Payments (pulled)";
  fs.writeFileSync(ws, JSON.stringify(model, null, 2) + "\n");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("ws-name")).toHaveText("Payments (pulled)");
  await page.getByTestId("notifications").click();
  await expect(page.getByTestId("notifications-panel")).toContainText("The role definitions changed on disk: review and accept");
});

test("BMO refused by a role leads to the Roles tab of that project", async ({ page, hub }) => {
  const roles = PRESETS.map((r) => (r.id === "architect" ? { ...r, permissions: r.permissions.filter((p) => p !== "bmo.run") } : r));
  saveRoles(path.join(hub.root, "payments"), roles, null);
  await signInHub(page, hub.url, "architect", undefined, "#/d/landscape?pr=payments");
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-explain").click();
  await page.getByTestId("bmo-roles-link").click();
  await expect(page).toHaveURL(/#\/people\?tab=roles&project=payments$/);
  await expect(page.getByTestId("roles-project")).toHaveValue("payments");
});

test.describe("What can I do here?", () => {
  test("in a project, the user menu lists the role and the permissions held there", async ({ page, hub }) => {
    await signInHub(page, hub.url, "engineer", undefined, "#/home");
    await page.goto(`${hub.url}#/d/landscape?pr=payments`);
    await page.getByTestId("breadcrumb").waitFor();
    await page.getByTestId("user-chip").click();
    await page.getByTestId("what-can-i-do").click();
    const dialog = page.getByTestId("what-can-do-dialog");
    await expect(dialog).toContainText("What can I do here?");
    await expect(page.getByTestId("what-can-i-do-list-role")).toHaveText("Engineer");
    const list = page.getByTestId("what-can-i-do-list");
    await expect(list.locator("h3").first()).toBeVisible();
    await expect(list.locator("code", { hasText: /^draft\.create$/ })).toBeVisible();
    await expect(list.locator("code", { hasText: /^draft\.apply$/ })).toHaveCount(0);
    await expect(list.locator("code", { hasText: /^people\.manage$/ })).toHaveCount(0);
    await page.getByTestId("what-can-do-dialog-close").click();
    await expect(dialog).toHaveCount(0);
  });
});

test.describe("a new project with Only people I add", () => {
  test("everyone else gets no access; the message says so; another person does not see the project", async ({ page, hub, browser }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/home");
    await page.getByTestId("project-new").click();
    await page.getByTestId("project-new-name").fill("Cards");
    await expect(page.getByTestId("project-new-only")).not.toBeChecked();
    await page.getByTestId("project-new-only").check();
    await page.getByTestId("project-new-create").click();
    const access = page.getByTestId("project-new-access");
    await expect(access).toContainText("Only you");
    await expect(access).toContainText("Everyone else: no access");
    await expect(page.getByTestId("project-new-done")).toContainText("engineer, viewer");

    const eng = await asPerson(browser, hub.url, "engineer");
    expect(await hubProjects(eng.page, hub.url)).not.toContain("cards");
    await expect(eng.page.getByTestId("project-cards")).toHaveCount(0);
    expect((await eng.page.request.get(`${hub.url}api/state`, { headers: { "X-DP-Project": "cards" } })).status()).toBe(403);
    await eng.close();

    // The creator opens it and manages it.
    await page.getByTestId("project-new-open").click();
    await expect(page).toHaveURL(/pr=cards/);
    await expect(page.getByTestId("ws-name")).toHaveText("Cards");
    expect(await permissionsOf(page, hub.url, "cards")).toContain("people.manage");
  });

  test("the done dialog's People and permissions link: the hub list is fresh there, and the project's Default is no access", async ({ page, hub }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/home");
    await page.getByTestId("project-new").click();
    await page.getByTestId("project-new-name").fill("Cards");
    await page.getByTestId("project-new-only").check();
    await page.getByTestId("project-new-create").click();
    await page.getByTestId("project-new-access").getByRole("link", { name: "People and permissions" }).click();
    await expect(page).toHaveURL(/#\/people/);
    await expect(page.getByTestId("project-new-done")).toHaveCount(0);
    // The rail knows the new project without a reload or a focus.
    await expect(page.getByTestId("rail-project-cards")).toBeVisible();
    await expect(page.locator("body")).toContainText("Project created.");
    // In Cards, "Default" is no access (not their role everywhere); elsewhere it is their role everywhere.
    await expect(page.getByTestId("people-col-cards")).toBeVisible();
    const cell = page.getByTestId("cell-engineer-cards");
    await expect(cell).toHaveValue("default");
    await expect(cell.locator("option").first()).toHaveText("Default (no access: only people added)");
    await expect(page.getByTestId("cell-engineer-payments").locator("option").first()).toHaveText("Default");
    // Giving the engineer a role there, then Default again: the words say they have no access there.
    expect(await chooseCell(page, "engineer", "cards", "Engineer")).toContain("engineer: Engineer in Cards (had no access).");
    await page.getByTestId("people-confirm-apply").click();
    await expect(cell).toHaveValue("engineer");
    expect(await chooseCell(page, "engineer", "cards", "Default (no access: only people added)")).toContain("engineer: no access in Cards (was Engineer).");
    await page.getByTestId("people-confirm-apply").click();
    await expect(cell).toHaveValue("default");
    // A person added later gets no access there.
    await page.getByTestId("person-add").click();
    await expect(page.getByTestId("person-add-project-cards").locator("option").first()).toHaveText("Default (no access: only people added)");
  });

  test("without the tick box everyone keeps their role", async ({ page, hub, browser }) => {
    await signInHub(page, hub.url, "architect", undefined, "#/home");
    await page.getByTestId("project-new").click();
    await page.getByTestId("project-new-name").fill("Loans");
    await page.getByTestId("project-new-create").click();
    await expect(page).toHaveURL(/pr=loans/);
    const eng = await asPerson(browser, hub.url, "engineer");
    expect(await hubProjects(eng.page, hub.url)).toContain("loans");
    await eng.close();
  });
});

singleTest.describe("one project with sign-in", () => {
  singleTest.use({ users: { list: ROLE_USERS } });

  singleTest("one column, no hub column, no No access option, and the words name no project", async ({ page, server }) => {
    await page.getByTestId("sign-in-name").fill("architect");
    await page.getByTestId("sign-in-password").fill(testPassword("architect"));
    await page.getByTestId("sign-in-submit").click();
    await page.getByTestId("breadcrumb").waitFor();
    await page.getByTestId("user-chip").click();
    await page.getByTestId("people-link").click();
    await expect(page).toHaveURL(/#\/people/);
    await expect(page.getByTestId("people-grid")).toBeVisible();
    await expect(page.getByTestId("people-col-single")).toBeVisible();
    await expect(page.locator("[data-testid^=people-col-]")).toHaveCount(1);
    await expect(page.getByTestId("person-everywhere-viewer")).toHaveCount(0);
    const cell = page.getByTestId("cell-viewer-single");
    await expect(cell.locator("option", { hasText: "No access" })).toHaveCount(0);
    await expect(cell.locator("option")).toHaveText(["Architect", "Engineer", "Viewer"]);

    await cell.selectOption({ label: "Engineer" });
    const lines = page.getByTestId("people-confirm-lines");
    await expect(lines).toContainText("viewer: Viewer to Engineer");
    await expect(lines).not.toContainText(/ in [A-Z]/);
    await page.getByTestId("people-confirm-apply").click();
    await expect(page.getByTestId("people-confirm")).toHaveCount(0);
    await expect(cell).toHaveValue("engineer");
    expect(fs.readFileSync(path.join(server.root, ".dp", "users.json"), "utf-8")).toContain("engineer");

    // The guard in one project: the only manager cannot be made an Engineer.
    await page.getByTestId("cell-architect-single").selectOption({ label: "Engineer" });
    await page.getByTestId("people-confirm-apply").click();
    await expect(page.getByTestId("people-confirm-error")).toContainText("people.manage");
  });
});
