/** "How do you want to start?" (HUB-01, Wave 15a): the seven choices of the New project dialog, starting from code and from a model in a hub folder, no LLM, a folder that brings its own settings, and the card on an empty landscape. */

import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import { test as base, expect, type Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { initProject, staticDir } from "../../src/core/project.js";
import { acceptedPath, presetRoles, rolesFor, serializeRoles } from "../../src/core/roles.js";
import { createHubApp, HUB_FILE, initHub, readHubFile } from "../../src/server/hub.js";
import { confirmDialog, openDiagram, ROLE_USERS, signIn, sizeTo, test as projectTest, writeTestUsers } from "./fixtures.js";

interface Hub {
  url: string;
  dir: string;
}

/** A hub with the demo project and the catalog, on a free port. */
const test = base.extend<{ hub: Hub }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const top = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-start-"));
    const dir = path.join(top, "hub");
    initHub(dir, { name: "Test hub" });
    const { app } = createHubApp(dir, { keys: fixedKey("e2e-test-key") });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    await use({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, dir });
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(top, { recursive: true, force: true });
  },
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await use(page);
    expect(errors).toEqual([]);
  },
});

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
/** A folder of the hub with a little code in it. */
function codeFolder(hub: Hub, name: string): string {
  const root = path.join(hub.dir, name);
  write(path.join(root, "package.json"), JSON.stringify({ name, scripts: { start: "node index.js" }, dependencies: { stripe: "14" } }));
  write(path.join(root, "index.js"), "export const go = 1;\n");
  return root;
}
/** Its own accepted roles, as a clone can bring them: a viewer who may edit. */
const bringRoles = (root: string) => write(acceptedPath(root), serializeRoles(presetRoles().map((r) => (r.id === "viewer" ? { ...r, permissions: [...r.permissions, "edit"] } : r))));

const t = (page: Page, id: string) => page.getByTestId(`project-new-${id}`);
async function newProject(page: Page, hub: Hub): Promise<void> {
  await page.goto(`${hub.url}#/home`);
  await page.getByTestId("project-new").click();
  await expect(t(page, "name")).toBeFocused();
}
const CHOICES = ["code-llm", "code", "empty", "hand-llm", "demo", "adopt", "copy"];
const entryOf = (hub: Hub, id: string) => readHubFile(hub.dir).projects.find((p) => p.id === id);

// ---------------------------------------------------------------- the dialog

test("the seven choices, each with its own words; a copy only where there is a project to copy", async ({ page, hub }) => {
  await newProject(page, hub);
  const group = page.getByRole("radiogroup", { name: "How do you want to start?" });
  const radios = group.getByRole("radio");
  expect(await radios.evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!.replace("project-new-", "")))).toEqual(CHOICES);
  await expect(t(page, "empty")).toBeChecked();
  await expect(group.getByText("recommended")).toHaveCount(1);
  await expect(t(page, "code-llm")).toHaveAccessibleName(/^From existing code, with an LLM\s+recommended$/);
  for (const id of CHOICES) await expect(t(page, id)).toHaveAccessibleDescription(/\S/);
  // The arrows walk the choices, and what each needs is said below it.
  await t(page, "empty").focus();
  await page.keyboard.press("ArrowDown");
  await expect(t(page, "hand-llm")).toBeChecked();
  await expect(t(page, "missing")).toHaveText("Give the project a name.");
  await t(page, "adopt").check();
  await expect(t(page, "missing")).toHaveText("Choose the folder that holds the model.");
  await expect(t(page, "create")).toBeDisabled();
  await expect(t(page, "create")).toHaveAccessibleDescription("Choose the folder that holds the model.");
  // With something missing, Enter and the button say what, each time; nothing is made.
  await t(page, "name").focus();
  await page.keyboard.press("Enter");
  await expect(t(page, "refused")).toHaveAttribute("role", "alert");
  await expect(t(page, "refused")).toHaveText("Choose the folder that holds the model.");
  await t(page, "refused").evaluate((e) => e.setAttribute("data-first", ""));
  await t(page, "create").focus();
  await page.keyboard.press("Enter");
  await expect(t(page, "refused")).not.toHaveAttribute("data-first", "");
  await expect(t(page, "create")).toBeFocused();
  await expect(page.getByTestId("project-new-dialog")).toBeVisible();
  // It fits a small window, with the buttons in sight.
  await sizeTo(page, 600, 700);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(t(page, "create")).toBeInViewport();

  // A hub with the catalog alone has nothing to copy.
  const file = path.join(hub.dir, HUB_FILE);
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), projects: [] }));
  await page.reload();
  await page.getByTestId("project-new").click();
  await expect(t(page, "adopt")).toBeVisible();
  await expect(t(page, "copy")).toHaveCount(0);
});

test("from existing code: pick the folder, scan, and the first question", async ({ page, hub }) => {
  const root = codeFolder(hub, "report-tool");
  codeFolder(hub, "other");
  await newProject(page, hub);
  await t(page, "code").check();
  await expect(t(page, "folder-status")).toHaveText("2 folders found.");
  await expect(t(page, "missing")).toHaveText("Choose the folder that holds the code.");
  await expect(t(page, "llm")).toHaveText("");
  await t(page, "folder").selectOption("report-tool");
  // The name and the ID follow the folder until the person types their own.
  await expect(t(page, "name")).toHaveValue("report-tool");
  await expect(t(page, "id")).toHaveValue("report-tool");
  await t(page, "name").fill("Reports");
  await expect(t(page, "id")).toHaveValue("report-tool");
  await t(page, "create").click();
  await expect(page).toHaveURL(/pr=report-tool.*p=import/);
  await expect(page.getByRole("heading", { name: "First dp reads the code." })).toBeFocused();
  await page.getByTestId("iv-scan").click();
  await expect(page.getByTestId("iv-question")).toHaveText("What is the system called?");
  // The model is beside the code, and the code is as it was.
  expect(fs.existsSync(path.join(root, "architecture", "workspace.json"))).toBe(true);
  expect(fs.readFileSync(path.join(root, "index.js"), "utf-8")).toBe("export const go = 1;\n");
  expect(entryOf(hub, "report-tool")).toEqual({ id: "report-tool", path: "report-tool", name: "Reports" });
});

test("no LLM: it is said, it can be connected or left out, and it keeps nobody from starting", async ({ page, hub }) => {
  codeFolder(hub, "shop");
  await newProject(page, hub);
  await t(page, "code-llm").check();
  await expect(t(page, "llm")).toHaveText("This needs an LLM: connect one. You can also start now and connect one later.");
  await t(page, "connect").click();
  await expect(page.getByTestId("project-new-connect-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("project-new-connect-dialog")).toHaveCount(0);
  await expect(t(page, "connect")).toBeFocused();
  // "Start without an LLM" picks the same start without one; the focus follows, for the button is gone.
  await t(page, "without").click();
  await expect(t(page, "code")).toBeChecked();
  await expect(t(page, "code")).toBeFocused();
  await expect(t(page, "llm")).toHaveText("");
  // By hand it is the same, with its own words.
  await t(page, "hand-llm").check();
  await expect(t(page, "without")).toHaveText("Start by hand");
  // An agent of one's own needs no setup: with it chosen, nothing is missing any more.
  await t(page, "code-llm").check();
  await t(page, "connect").click();
  await page.getByRole("button", { name: "Use my own agent or chat app" }).click();
  await expect(t(page, "llm")).toHaveText("");
  await expect(t(page, "connect")).toHaveCount(0);
  await expect(t(page, "code-llm")).toBeFocused();
  await expect(t(page, "folder")).toHaveValue("shop"); // the only one is picked
  await t(page, "create").click();
  await expect(page).toHaveURL(/pr=shop.*p=import/);
});

test("no folder yet: where to put one, and Look again finds it", async ({ page, hub }) => {
  await newProject(page, hub);
  await t(page, "code").check();
  await expect(t(page, "folder-status")).toContainText("No folder in this hub holds code yet.");
  await expect(t(page, "folder-status")).toContainText(hub.dir);
  await expect(t(page, "folder")).toHaveCount(0);
  await expect(t(page, "create")).toBeDisabled();
  codeFolder(hub, "shop");
  await t(page, "look").click();
  await expect(t(page, "folder-status")).toHaveText("1 folder found.");
  await expect(t(page, "folder")).toHaveValue("shop");
  await expect(t(page, "look")).toBeFocused();
  await expect(t(page, "create")).toBeEnabled();
});

test("a model that is in a folder becomes the project, after a yes", async ({ page, hub }) => {
  initProject(path.join(hub.dir, "bank"), { name: "Bank model" });
  const model = path.join(hub.dir, "bank", "architecture", "workspace.json");
  const text = fs.readFileSync(model, "utf-8");
  await newProject(page, hub);
  await t(page, "adopt").check();
  await expect(t(page, "folder").locator("option")).toHaveText(["Bank model (bank)"]);
  await expect(t(page, "name")).toHaveValue("Bank model");
  await t(page, "create").click();
  const dialog = page.getByTestId("dialog");
  await expect(dialog).toContainText("Use this model?");
  await dialog.getByTestId("dialog-cancel").click();
  await expect(t(page, "error")).toContainText("Not created.");
  expect(entryOf(hub, "bank")).toBeUndefined();
  await t(page, "create").click();
  await confirmDialog(page);
  await expect(page).toHaveURL(/pr=bank/);
  await expect(page.getByTestId("ws-name")).toHaveText("Bank model");
  expect(fs.readFileSync(model, "utf-8")).toBe(text);
});

test("a folder whose model went away is refused, never filled with an empty one", async ({ page, hub }) => {
  const root = path.join(hub.dir, "bank");
  initProject(root, { name: "Bank model" });
  write(path.join(root, "notes.txt"), "mine\n");
  await newProject(page, hub);
  await t(page, "adopt").check();
  await expect(t(page, "folder")).toHaveValue("bank");
  fs.rmSync(path.join(root, "architecture"), { recursive: true });
  await t(page, "create").click();
  await expect(t(page, "error")).toBeVisible();
  await expect(t(page, "error")).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("project-new-dialog")).toBeVisible();
  expect(fs.readdirSync(root)).toEqual(["notes.txt"]);
  expect(entryOf(hub, "bank")).toBeUndefined();
});

test("a folder that brings its own roles is asked about twice: the model, then what its settings change", async ({ page, hub }) => {
  const root = codeFolder(hub, "cloned");
  initProject(root, { name: "Cloned" });
  bringRoles(root);
  await newProject(page, hub);
  await t(page, "code").check();
  await expect(t(page, "folder")).toContainText("it holds the model “Cloned”");
  await t(page, "create").click();
  const dialog = page.getByTestId("dialog");
  await expect(dialog).toContainText("This folder already holds a model");
  await dialog.getByTestId("dialog-confirm").click();
  // The second question starts on Cancel, so an Enter still held down never says yes to it.
  await expect(dialog).toContainText("This folder brings its own settings");
  await expect(dialog).toContainText("Viewer gains edit.");
  // The focus starts below the text, so a screen reader is given the text with the title.
  await expect(dialog).toHaveAccessibleDescription(/\S/);
  await expect(dialog.getByTestId("dialog-cancel")).toBeFocused();
  await dialog.getByTestId("dialog-cancel").click();
  await expect(t(page, "error")).toContainText("nothing was changed");
  expect(entryOf(hub, "cloned")).toBeUndefined();

  await t(page, "create").click();
  await expect(dialog).toContainText("This folder already holds a model");
  await dialog.getByTestId("dialog-confirm").click();
  await expect(dialog).toContainText("This folder brings its own settings");
  await dialog.getByTestId("dialog-confirm").click();
  await expect(page).toHaveURL(/pr=cloned.*p=import/);
  expect(entryOf(hub, "cloned")).toMatchObject({ path: "cloned" });
  expect(rolesFor(root).find((r) => r.id === "viewer")!.permissions).toContain("edit");
});

test("by hand, with LLM help, the demo and a copy open where the person goes on", async ({ page, hub }) => {
  const make = async (choice: string, name: string) => {
    await newProject(page, hub);
    await t(page, choice).check();
    await t(page, "name").fill(name);
    if (choice === "copy") await t(page, "copy-from").selectOption("demo");
    await t(page, "create").click();
    await expect(page).toHaveURL(new RegExp(`pr=${name.toLowerCase()}`));
    await page.getByTestId("breadcrumb").waitFor();
  };
  await make("empty", "Blank");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await expect(page.getByTestId("bmo-chat-input")).toHaveCount(0);
  await make("hand-llm", "Helped");
  await expect(page.getByTestId("bmo-chat-input")).toBeFocused();
  // Once only: opened again, the project opens as any other.
  await page.reload();
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await expect(page.getByTestId("bmo-chat-input")).toHaveCount(0);
  await make("demo", "Sample");
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  await make("copy", "Copied");
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
});

// ---------------------------------------------------------------- the card on an empty landscape

test("the card asks on the main landscape; in a draft and in the catalog it only says how to draw", async ({ page, hub }) => {
  initProject(path.join(hub.dir, "blank"), { name: "Blank" });
  const file = readHubFile(hub.dir);
  fs.writeFileSync(path.join(hub.dir, HUB_FILE), JSON.stringify({ ...file, projects: [...file.projects, { id: "blank", path: "blank", name: "Blank" }] }));
  await page.goto(`${hub.url}#/d/landscape?pr=blank`);
  const card = page.getByTestId("empty-state");
  await expect(card.getByRole("heading", { name: "How do you want to start?" })).toBeVisible();
  for (const id of ["empty-code-llm", "empty-code", "empty-add-person", "empty-add-system", "empty-hand-llm"]) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByTestId("empty-llm")).toContainText("BMO has no LLM yet. You can start all the same.");
  await expect(card.getByRole("link", { name: "home page" })).toBeVisible();

  await page.getByTestId("empty-hand-llm").click();
  await expect(page.getByTestId("bmo-chat-input")).toBeFocused();
  await page.getByTestId("bmo-chat-close").click();
  await page.getByTestId("empty-code").click();
  await expect(page.getByRole("heading", { name: "First dp reads the code." })).toBeFocused();
  await expect(card).toHaveCount(0);
  await page.goBack();
  await expect(card).toBeVisible();

  await page.getByTestId("new-draft").click();
  await page.keyboard.type("Try");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await expect(card).toContainText("Start your architecture");
  await expect(page.getByTestId("empty-code")).toHaveCount(0);
  await expect(page.getByTestId("empty-add-system")).toBeVisible();

  await page.goto(`${hub.url}#/d/landscape?pr=catalog`);
  await expect(page.getByTestId("ws-name")).toHaveText("Shared catalog");
  await expect(card).toContainText("Start your architecture");
  await expect(page.getByTestId("empty-code")).toHaveCount(0);
  await page.getByTestId("empty-add-system").click();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await expect(card).toHaveCount(0);
});

projectTest.describe("the card in one project", () => {
  projectTest.use({ project: "empty" });

  projectTest("fits a small and a short window, and scrolls inside where it does not", async ({ page }) => {
    await openDiagram(page, "landscape");
    const card = page.getByTestId("empty-state");
    await expect(card).toContainText("For the sample model, run dp serve --demo in another folder.");
    for (const [w, h] of [
      [1280, 760],
      [620, 760],
      [1000, 420],
    ] as const) {
      await sizeTo(page, w, h);
      const box = (await card.boundingBox())!;
      const canvas = (await page.getByTestId("canvas").boundingBox())!;
      expect(box.y, `${w}x${h}`).toBeGreaterThanOrEqual(canvas.y);
      expect(box.y + box.height, `${w}x${h}`).toBeLessThanOrEqual(canvas.y + canvas.height);
      await page.getByTestId("empty-hand-llm").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("empty-hand-llm")).toBeInViewport();
    }
  });

  projectTest.describe("with sign-in", () => {
    projectTest.use({ users: { list: ROLE_USERS } });
    projectTest("an engineer starts from code; a viewer is only told that the model is empty", async ({ page, server }) => {
      writeTestUsers(server.root, ROLE_USERS);
      await signIn(page, "engineer");
      await expect(page.getByTestId("empty-code")).toBeVisible();
      await expect(page.getByTestId("empty-add-system")).toHaveCount(0);
      await expect(page.getByTestId("empty-note")).toHaveText("Your role cannot draw on the main model. Import makes a draft; you can also create a draft and draw there.");
      await page.context().clearCookies();
      await page.reload();
      await signIn(page, "viewer");
      await expect(page.getByTestId("empty-hint")).toHaveText("This model is empty.");
      await expect(page.getByTestId("empty-state")).toHaveCount(0);
    });
  });
});
