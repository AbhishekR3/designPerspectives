/** A project's own history and code folder in a hub (HUB-04, HUB-05, Wave 17b): New project, Settings…, the questions, a folder not confirmed or gone, removal and the keyboard. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import { expect, type Locator, type Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { createHubApp, initHub, readHubFile } from "../../src/server/hub.js";
import { openAdvanced, plain as base } from "./fixtures.js";

interface Hub {
  url: string;
  /** A temporary folder by its real path (no link on the way): the hub is in it, and folders outside the hub go beside it. */
  top: string;
  dir: string;
  /** The record of the code folders confirmed on "this computer". */
  record: string;
}

/** A hub served as `dp serve` does on a loopback address. Git and dp's key folder are kept away from the person's own. */
const test = base.extend<{ hub: Hub }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-codefolder-")));
    const env: Record<string, string> = {
      XDG_CONFIG_HOME: path.join(top, "config"),
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Ann Example",
      GIT_AUTHOR_EMAIL: "ann@example.com",
      GIT_COMMITTER_NAME: "Ann Example",
      GIT_COMMITTER_EMAIL: "ann@example.com",
    };
    const before = Object.keys(env).map((k) => [k, process.env[k]] as const);
    Object.assign(process.env, env);
    const dir = path.join(top, "hub");
    initHub(dir, { name: "Test hub" });
    const { app } = createHubApp(dir, { keys: fixedKey("e2e-test-key"), localAdmin: true });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    await use({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, top, dir, record: path.join(top, "config", "dp", "code-folders-accepted.json") });
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    for (const [k, v] of before) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(top, { recursive: true, force: true });
  },
  page: async ({ page }, use) => {
    const errors: string[] = [];
    const native: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("dialog", (d) => {
      native.push(d.message());
      void d.dismiss();
    });
    await use(page);
    expect(errors).toEqual([]);
    expect(native).toEqual([]);
  },
});

// ---------------------------------------------------------------- the disk

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const entryOf = (hub: Hub, id: string) => readHubFile(hub.dir).projects.find((p) => p.id === id);
const git = (dir: string, ...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
const commits = (dir: string): number => Number(git(dir, "rev-list", "--all", "--count").trim());
/** What the record confirms for the hub, by project ID. */
const confirmed = (hub: Hub): Record<string, { folder: string }> => (fs.existsSync(hub.record) ? (JSON.parse(fs.readFileSync(hub.record, "utf-8")).accepted[hub.dir] ?? {}) : {});
/** A code folder beside the hub, holding `src/<file>`. */
function outside(hub: Hub, name: string, file: string): string {
  const root = path.join(hub.top, name);
  write(path.join(root, "src", file), "export const go = 1;\n");
  return root;
}

// ---------------------------------------------------------------- setting up through the API

async function call(hub: Hub, method: string, p: string, body?: unknown, project?: string): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json", "X-DP-Local": "1", ...(project ? { "X-DP-Project": project } : {}) };
  const r = await fetch(hub.url + "api" + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await r.json();
  expect(r.ok, `${method} ${p}: ${r.status} ${JSON.stringify(json)}`).toBe(true);
  return json;
}
const addProject = (hub: Hub, id: string, name: string, more: Record<string, unknown> = {}) => call(hub, "POST", "/hub/projects", { id, name, template: "empty", ...more });
/** A component whose code is `src/`: its code diagram shows the files of whatever code folder the project has. Returns that diagram's key. */
async function mapCode(hub: Hub, project: string): Promise<string> {
  const add = async (kind: string, name: string, parentId?: string): Promise<string> => (await call(hub, "POST", "/elements", { kind, name, parentId }, project)).id;
  const component = await add("component", "Core", await add("container", "Api", await add("softwareSystem", "Till")));
  await call(hub, "PATCH", `/elements/${component}`, { codePaths: ["src"] }, project);
  return `code-${component}`;
}

// ---------------------------------------------------------------- the page

const byId = (page: Page, id: string) => page.getByTestId(id);
const np = (page: Page, id: string) => page.getByTestId(`project-new-${id}`);
const settings = (page: Page, id: string) => page.getByTestId(`project-settings-${id}`);
const question = (page: Page) => page.getByTestId("dialog");
const problem = (page: Page, id: string) => page.getByTestId(`project-code-problem-${id}`);

const home = (page: Page, hub: Hub) => page.goto(`${hub.url}#/home`);
/** Come back to the window, as a person does after changing something on the disk elsewhere. */
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

async function newProject(page: Page, hub: Hub, name: string): Promise<void> {
  await home(page, hub);
  await byId(page, "project-new").click();
  await np(page, "name").fill(name);
}
async function create(page: Page, id: string): Promise<void> {
  await np(page, "create").click();
  await page.waitForURL((u) => u.hash.includes(`pr=${id}`));
  await byId(page, "breadcrumb").waitFor();
}
async function openSettings(page: Page, hub: Hub, id: string): Promise<void> {
  await home(page, hub);
  await byId(page, `project-settings-${id}`).click();
  await expect(settings(page, "code")).toBeFocused();
}
/** Open the code diagram of the project and wait for its panel. */
async function openCode(page: Page, hub: Hub, project: string, key: string): Promise<void> {
  await page.goto(`${hub.url}#/d/${key}?pr=${project}`);
  await expect(byId(page, "code-panel")).toBeVisible();
}
const canvas = (page: Page) => page.getByTestId("canvas");

/** Press Tab until `target` has the focus. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  for (let i = 0; i < 80; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target, "not reached with Tab").toBeFocused();
}

// ---------------------------------------------------------------- own history

test("New project with its own history: a repository with no commit, and History offers the first one", async ({ page, hub }) => {
  await newProject(page, hub, "Shop");
  // The demo bank has no tick.
  await np(page, "demo").check();
  await expect(np(page, "history")).toHaveCount(0);
  await expect(np(page, "history-demo")).toHaveText("The demo bank is a sample, so there is no choice of history for it.");
  await np(page, "empty").check();
  await np(page, "history").check();
  await create(page, "shop");

  const root = path.join(hub.dir, "shop");
  expect(git(root, "symbolic-ref", "--short", "HEAD").trim()).toBe("main");
  expect(commits(root)).toBe(0);
  expect(fs.readFileSync(path.join(root, ".gitignore"), "utf-8").split("\n")).toContain(".dp/");
  expect((entryOf(hub, "shop") as { gitByDp?: string }).gitByDp).toMatch(/^[0-9a-f]{32}$/);

  await page.goto(`${hub.url}#/history`);
  // Every project is shown, and the first commit is offered here already.
  await expect(byId(page, "gitcommit-box-shop")).toHaveText(/^Shop: nothing committed yet\. The first commit holds the model as it is now\./);
  await byId(page, "gitcommit-open-shop").click();
  await expect(byId(page, "gitcommit-where")).toContainText("main");
  await byId(page, "gitcommit-confirm").click();
  await expect(byId(page, "gitcommit-done")).toContainText("on main.");
  expect(commits(root)).toBe(1);
  expect(git(root, "show", "--format=", "--name-only", "HEAD")).toContain("architecture/workspace.json");

  // The card's last line starts with the commit while the model is empty, and has a dot before it once there is something to count.
  const foot = byId(page, "project-shop").locator(".p-card-foot");
  await home(page, hub);
  await expect(foot).toHaveText(/^Changed (just now|.* ago) by Ann Example$/);
  await call(hub, "POST", "/elements", { kind: "softwareSystem", name: "Till" }, "shop");
  await page.reload();
  await expect(foot).toHaveText(/^1 system · changed (just now|.* ago) by Ann Example$/);
});

test("in a hub inside a repository the tick cannot be set, and its reason is read with it", async ({ page, hub }) => {
  git(hub.dir, "init", "-q", "-b", "main", "--template=");
  await newProject(page, hub, "Shop");
  const why = "The hub's folder is in the repository “hub”, so this project's history is kept there.";
  await expect(np(page, "history-why")).toHaveText(why);
  await expect(np(page, "history")).toHaveAttribute("aria-disabled", "true");
  await np(page, "name").focus();
  await tabTo(page, np(page, "history"));
  await expect(np(page, "history")).toHaveAccessibleDescription(new RegExp(why.replace(".", "\\.")));
  await page.keyboard.press("Space");
  await expect(np(page, "history")).not.toBeChecked();
  await create(page, "shop");
  expect(fs.existsSync(path.join(hub.dir, "shop", ".git"))).toBe(false);
  expect((entryOf(hub, "shop") as { gitByDp?: string }).gitByDp).toBeUndefined();
});

// ---------------------------------------------------------------- the code folder

test("a code folder chosen in New project is what the project reads, and Settings… changes it and takes it back", async ({ page, hub }) => {
  const shopCode = outside(hub, "shop-code", "till.js");
  const other = outside(hub, "other-code", "other.js");

  await newProject(page, hub, "Shop");
  await np(page, "code-folder").fill(shopCode);
  await create(page, "shop");
  await expect(question(page)).toHaveCount(0);
  expect(entryOf(hub, "shop")?.codeRoot).toBe(shopCode);
  expect(confirmed(hub).shop?.folder).toBe(shopCode);

  write(path.join(hub.dir, "shop", "src", "own.js"), "export const own = 1;\n");
  const key = await mapCode(hub, "shop");
  await openCode(page, hub, "shop", key);
  await expect(canvas(page)).toContainText("till.js");
  await expect(canvas(page).getByText("1 line", { exact: true })).toBeVisible(); // the size of the file on its box
  await expect(canvas(page)).not.toContainText("own.js");

  // Another folder, written from the hub's folder: what it does is said before Save.
  await openSettings(page, hub, "shop");
  await expect(settings(page, "effects")).toHaveCount(0);
  await settings(page, "code").fill("../other-code");
  await expect(settings(page, "effects")).toContainText("The undo history of the project is emptied.");
  expect(entryOf(hub, "shop")?.codeRoot).toBe(shopCode);
  await settings(page, "save").click();
  await expect(settings(page, "dialog")).toHaveCount(0);
  expect(entryOf(hub, "shop")?.codeRoot).toBe("../other-code");
  expect(confirmed(hub).shop?.folder).toBe(other);
  await openCode(page, hub, "shop", key);
  await expect(canvas(page)).toContainText("other.js");
  await expect(canvas(page)).not.toContainText("till.js");

  await openSettings(page, hub, "shop");
  await settings(page, "own").click();
  await expect(settings(page, "code")).toHaveValue("");
  await settings(page, "save").click();
  await expect(settings(page, "dialog")).toHaveCount(0);
  expect(entryOf(hub, "shop")).not.toHaveProperty("codeRoot");
  expect(confirmed(hub).shop).toBeUndefined();
  await openCode(page, hub, "shop", key);
  await expect(canvas(page)).toContainText("own.js");
  await expect(canvas(page)).not.toContainText("other.js");
});

test("a link to another place and a folder another project reads are asked about; no saves nothing", async ({ page, hub }) => {
  const shopCode = outside(hub, "shop-code", "till.js");
  fs.symlinkSync(shopCode, path.join(hub.top, "shop-link"));
  await addProject(hub, "shop", "Shop");
  await addProject(hub, "web", "Web");
  const before = fs.readFileSync(path.join(hub.dir, "hub.json"), "utf-8");

  await openSettings(page, hub, "shop");
  await settings(page, "code").fill("../shop-link");
  await settings(page, "save").click();
  await expect(question(page)).toContainText("This folder leads to another place");
  await expect(question(page)).toContainText(shopCode);
  await byId(page, "dialog-cancel").click();
  await expect(settings(page, "error")).toContainText("Not saved.");
  expect(fs.readFileSync(path.join(hub.dir, "hub.json"), "utf-8")).toBe(before);
  expect(confirmed(hub)).toEqual({});

  await settings(page, "save").click();
  await byId(page, "dialog-confirm").click();
  await expect(settings(page, "dialog")).toHaveCount(0);
  expect(entryOf(hub, "shop")?.codeRoot).toBe("../shop-link");
  expect(confirmed(hub).shop?.folder).toBe(shopCode);

  const shared = fs.readFileSync(path.join(hub.dir, "hub.json"), "utf-8");
  await openSettings(page, hub, "web");
  await settings(page, "code").fill("../shop-code");
  await settings(page, "save").click();
  await expect(question(page)).toContainText("Share this code folder?");
  await expect(question(page)).toContainText("Shop");
  await byId(page, "dialog-cancel").click();
  await expect(settings(page, "error")).toContainText("Not saved.");
  expect(fs.readFileSync(path.join(hub.dir, "hub.json"), "utf-8")).toBe(shared);
  expect(confirmed(hub).web).toBeUndefined();

  await settings(page, "save").click();
  await byId(page, "dialog-confirm").click();
  await expect(settings(page, "dialog")).toHaveCount(0);
  expect(entryOf(hub, "web")?.codeRoot).toBe("../shop-code");
  expect(confirmed(hub).web?.folder).toBe(shopCode);
});

test("a folder that came with hub.json shows no code until someone confirms it here", async ({ page, hub }) => {
  outside(hub, "shop-code", "till.js");
  await addProject(hub, "shop", "Shop");
  const key = await mapCode(hub, "shop");
  // As a clone brings it: hub.json names the folder, and nothing on this computer says yes.
  const file = path.join(hub.dir, "hub.json");
  const json = JSON.parse(fs.readFileSync(file, "utf-8"));
  json.projects.find((p: { id: string }) => p.id === "shop").codeRoot = "../shop-code";
  fs.writeFileSync(file, JSON.stringify(json, null, 2));

  await home(page, hub);
  await expect(problem(page, "shop")).toHaveText(`No code: Nobody has confirmed the folder ${path.join(hub.top, "shop-code")} on the computer that runs dp.`);
  await openCode(page, hub, "shop", key);
  await expect(byId(page, "code-panel-off")).toContainText("Nobody has confirmed this folder");
  await expect(canvas(page)).not.toContainText("till.js");

  await openSettings(page, hub, "shop");
  await expect(settings(page, "problem")).toContainText("No code: Nobody has confirmed this folder");
  expect(confirmed(hub)).toEqual({});
  await settings(page, "confirm").click();
  await expect(settings(page, "dialog")).toHaveCount(0);
  await expect(problem(page, "shop")).toHaveCount(0);
  expect(confirmed(hub).shop?.folder).toBe(path.join(hub.top, "shop-code"));
  expect(entryOf(hub, "shop")?.codeRoot).toBe("../shop-code");
  await openCode(page, hub, "shop", key);
  await expect(canvas(page)).toContainText("till.js");
  await expect(byId(page, "code-panel-off")).toHaveCount(0);
});

test("a code folder that goes away or comes back while a project is open: the home page says so when it is opened from there", async ({ page, hub }) => {
  const shopCode = outside(hub, "shop-code", "till.js");
  await addProject(hub, "shop", "Shop", { codeRoot: shopCode });
  await home(page, hub);
  await expect(byId(page, "project-settings-shop")).toBeVisible();
  await expect(problem(page, "shop")).toHaveCount(0);
  const visit = async () => {
    await page.evaluate(() => (window.location.hash = "#/d/landscape?pr=shop"));
    await byId(page, "breadcrumb").waitFor();
  };
  await visit();
  fs.renameSync(shopCode, `${shopCode}-away`);
  await byId(page, "go-home").click();
  await expect(problem(page, "shop")).toContainText(/No code: .*not there any more/);

  await visit();
  fs.renameSync(`${shopCode}-away`, shopCode);
  await page.waitForTimeout(2500); // the hub looks at a folder it could not use again after two seconds
  await byId(page, "go-home").click();
  await expect(byId(page, "project-settings-shop")).toBeVisible();
  await expect(problem(page, "shop")).toHaveCount(0);
});

test("a code folder that goes away while the page is open: the pages say why, nothing is scanned or made, and it comes back", async ({ page, hub }) => {
  const shopCode = outside(hub, "shop-code", "till.js");
  await addProject(hub, "shop", "Shop", { codeRoot: shopCode });
  const key = await mapCode(hub, "shop");
  await call(hub, "POST", "/import/scan", undefined, "shop");
  const evidence = path.join(hub.dir, "shop", "architecture", "import", "evidence.json");
  const scanned = fs.readFileSync(evidence, "utf-8");
  const sent: string[] = [];
  page.on("request", (r) => void (r.method() === "POST" && r.url().includes("/api/import/scan") && sent.push(r.url())));

  await openCode(page, hub, "shop", key);
  await expect(canvas(page)).toContainText("till.js");
  fs.renameSync(shopCode, `${shopCode}-away`);
  await comeBack(page);
  const gone = "The code folder is not there any more.";
  await expect(byId(page, "code-panel-off")).toHaveText(gone);
  await expect(byId(page, "code-panel")).not.toContainText("Not found in the code folder");

  await page.evaluate(() => (window.location.hash = "#/d/landscape?pr=shop&p=import"));
  await openAdvanced(page);
  const scan = byId(page, "import-scan");
  await expect(scan).toHaveAttribute("aria-disabled", "true");
  await expect(byId(page, "import-code-off")).toHaveText(gone);
  await expect(scan).toHaveAccessibleDescription(gone);
  await scan.focus();
  await page.keyboard.press("Enter");

  await page.evaluate(() => (window.location.hash = "#/home"));
  await comeBack(page);
  await expect(problem(page, "shop")).toContainText(/No code: .*not there any more/);
  expect(sent).toEqual([]);
  expect(fs.readFileSync(evidence, "utf-8")).toBe(scanned);
  expect(fs.existsSync(shopCode)).toBe(false);

  fs.renameSync(`${shopCode}-away`, shopCode);
  // The hub looks at a folder it could not use again after two seconds.
  await expect(async () => {
    await comeBack(page);
    await expect(problem(page, "shop")).toHaveCount(0, { timeout: 500 });
  }).toPass();
  await openCode(page, hub, "shop", key);
  await expect(canvas(page)).toContainText("till.js");
  await expect(byId(page, "code-panel-off")).toHaveCount(0);
  await page.evaluate(() => (window.location.hash = "#/d/landscape?pr=shop&p=import"));
  await openAdvanced(page);
  await expect(byId(page, "import-scan")).not.toHaveAttribute("aria-disabled", "true");
});

// ---------------------------------------------------------------- removing

test("removing with files says the history goes, and looks again when a commit was made since the list", async ({ page, hub }) => {
  await addProject(hub, "shop", "Shop", { ownHistory: true });
  await addProject(hub, "web", "Web", { ownHistory: true });
  const root = path.join(hub.dir, "shop");
  const web = path.join(hub.dir, "web");
  await home(page, hub); // the first look brings linked copies up to date, before the commit
  git(root, "add", "architecture", ".gitignore");
  git(root, "commit", "-q", "-m", "first");

  await byId(page, "project-remove-shop").click();
  await byId(page, "remove-project-delete-files").click();
  await expect(byId(page, "remove-project-history")).toHaveText("Its history goes too: 1 commit, which was never pushed.");
  await expect(byId(page, "remove-project-paths")).toContainText("shop");
  write(path.join(root, "architecture", "note.md"), "A note.\n");
  git(root, "add", "architecture");
  git(root, "commit", "-q", "-m", "second");
  await byId(page, "remove-project-delete").click();
  await expect(byId(page, "remove-project-error")).toContainText("Look again");
  await expect(byId(page, "remove-project-history")).toHaveText("Its history goes too: 2 commits, none of them was ever pushed.");
  expect(commits(root)).toBe(2);
  expect(entryOf(hub, "shop")).toBeDefined();
  await byId(page, "remove-project-delete").click();
  await expect(byId(page, "remove-project-dialog")).toHaveCount(0);
  expect(fs.existsSync(root)).toBe(false);
  expect(entryOf(hub, "shop")).toBeUndefined();

  // "Remove from this hub" keeps every file, the repository included.
  const files = () => fs.readdirSync(web, { recursive: true }).map(String).sort();
  const kept = files();
  await byId(page, "project-remove-web").click();
  await byId(page, "remove-project-confirm").click();
  await expect(byId(page, "project-web")).toHaveCount(0);
  expect(entryOf(hub, "web")).toBeUndefined();
  expect(files()).toEqual(kept);
});

test("removing with files keeps the folder and the code when the code folder lies in it", async ({ page, hub }) => {
  const root = path.join(hub.dir, "shop");
  await addProject(hub, "shop", "Shop");
  write(path.join(root, "code", "till.js"), "export const go = 1;\n");
  await call(hub, "PATCH", "/hub/projects/shop", { codeRoot: "shop/code" });

  await home(page, hub);
  await byId(page, "project-remove-shop").click();
  await byId(page, "remove-project-delete-files").click();
  const dialog = byId(page, "remove-project-dialog");
  await expect(dialog).toContainText(/The project's code folder .*code.* is in this folder, so only these go; the folder and everything else in it stay/);
  await expect(byId(page, "remove-project-paths")).toContainText("architecture");
  await byId(page, "remove-project-delete").click();
  await expect(dialog).toHaveCount(0);
  expect(entryOf(hub, "shop")).toBeUndefined();
  expect(fs.existsSync(path.join(root, "architecture"))).toBe(false);
  expect(fs.readFileSync(path.join(root, "code", "till.js"), "utf-8")).toBe("export const go = 1;\n");
});

// ---------------------------------------------------------------- keyboard

test("keyboard only: Settings… from the card, the question, save, and Escape over unsaved text asks first", async ({ page, hub }) => {
  const shopCode = outside(hub, "shop-code", "till.js");
  fs.symlinkSync(shopCode, path.join(hub.top, "shop-link"));
  await addProject(hub, "shop", "Shop");
  await home(page, hub);
  const opener = byId(page, "project-settings-shop");
  await tabTo(page, opener);
  await page.keyboard.press("Enter");
  await expect(settings(page, "code")).toBeFocused();
  await page.keyboard.type("../shop-link");
  await page.keyboard.press("Enter");
  await expect(question(page)).toContainText("This folder leads to another place");
  await tabTo(page, byId(page, "dialog-confirm"));
  await page.keyboard.press("Enter");
  await expect(settings(page, "dialog")).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(entryOf(hub, "shop")?.codeRoot).toBe("../shop-link");
  expect(confirmed(hub).shop?.folder).toBe(shopCode);

  await page.keyboard.press("Enter");
  await expect(settings(page, "code")).toBeFocused();
  await expect(settings(page, "code")).toHaveValue("../shop-link");
  await page.keyboard.type("-typed");
  await page.keyboard.press("Escape");
  await expect(question(page)).toContainText("Discard your unsaved changes?");
  await page.keyboard.press("Escape"); // no: the dialog and the text stay
  await expect(question(page)).toHaveCount(0);
  await expect(settings(page, "code")).toHaveValue("../shop-link-typed");
  await page.keyboard.press("Escape");
  await tabTo(page, byId(page, "dialog-confirm"));
  await page.keyboard.press("Enter");
  await expect(settings(page, "dialog")).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(entryOf(hub, "shop")?.codeRoot).toBe("../shop-link");
});
