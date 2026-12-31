/** Committing the model folder from dp (DRF-07, Wave 17a): the panel on the History page, the programs a repository names, commit on apply, who sees what, and a hub. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import type { Locator, Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { api, callAs, expect, openDiagram, ROLE_USERS, signIn, test, testPassword, waitUntil, type Server } from "./fixtures.js";

// The server runs in this process: git there, and here, reads none of the person's own settings.
const GIT_ENV: Record<string, string> = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Ann Example",
  GIT_AUTHOR_EMAIL: "ann@example.com",
  GIT_COMMITTER_NAME: "Ann Example",
  GIT_COMMITTER_EMAIL: "ann@example.com",
};
const before = new Map<string, string | undefined>();
let configHome = "";
test.beforeAll(() => {
  configHome = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-gitconfig-"));
  for (const [key, value] of Object.entries({ ...GIT_ENV, XDG_CONFIG_HOME: configHome })) {
    before.set(key, process.env[key]);
    process.env[key] = value;
  }
});
test.afterAll(() => {
  for (const [key, value] of before) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(configHome, { recursive: true, force: true });
});

test.use({ project: "empty", localAdmin: true });

const git = (dir: string, ...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
const commits = (dir: string): number => Number(git(dir, "rev-list", "--count", "HEAD").trim());
const head = (dir: string): string => git(dir, "rev-parse", "HEAD").trim();
const message = (dir: string): string => git(dir, "log", "-1", "--format=%B").trimEnd();
const filesIn = (dir: string): string[] => git(dir, "show", "--format=", "--name-only", "HEAD").trim().split("\n").filter(Boolean).sort();

/** Make `dir` a repository on the branch main whose first commit holds everything in it. */
function repository(dir: string): void {
  git(dir, "init", "-q", "-b", "main", "--template=");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "first");
}

function hook(dir: string, script: string): void {
  fs.mkdirSync(path.join(dir, ".git", "hooks"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".git", "hooks", "pre-commit"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
}

/** A request from the test itself; the response must be a success. */
async function call(server: Server, method: string, p: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
  const r = await fetch(server.url + "api" + p, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  expect(r.ok, `${method} ${p}: ${r.status}`).toBe(true);
  return r.json();
}

const addSystem = (server: Server, name: string, draft?: string) => call(server, "POST", "/elements", { kind: "softwareSystem", name }, draft ? { "X-DP-Model": `draft:${draft}` } : {});

/** A repository with one change of the model that is not committed: the system "Payments". */
async function withChange(server: Server): Promise<void> {
  repository(server.root);
  await addSystem(server, "Payments");
}

/** Accept the programs of the repository, as the panel does. */
async function acceptPrograms(server: Server): Promise<void> {
  const { programs } = await api(server, "/commit");
  await call(server, "POST", "/commit/programs", { hash: programs.hash }, { "X-DP-Local": "1" });
}

const panel = (page: Page) => page.getByTestId("gitcommit-panel");
const opener = (page: Page) => page.getByRole("button", { name: "Commit…" });

async function openHistory(page: Page, server: Server): Promise<void> {
  await page.goto(`${server.url}#/history`);
  await page.getByTestId("history-page").waitFor();
}

async function openPanel(page: Page, server: Server): Promise<void> {
  await openHistory(page, server);
  await opener(page).click();
  await expect(panel(page).getByTestId("gitcommit-where")).toBeVisible();
}

/** Press Tab until `target` has the focus. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  for (let i = 0; i < 80; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target, "not reached with Tab").toBeFocused();
}

test.describe("the panel on the History page", () => {
  test("shows what a commit holds, commits the model folder alone with the typed message, and the history shows it", async ({ page, server }) => {
    fs.writeFileSync(path.join(server.root, "README.md"), "The shop.\n");
    await withChange(server);
    fs.writeFileSync(path.join(server.root, "README.md"), "Changed, and not for this commit.\n");
    const project = path.basename(server.root);

    await openHistory(page, server);
    await expect(page.locator(".hist-pending")).toContainText("not committed yet");
    await opener(page).click();

    const dialog = page.getByRole("dialog", { name: "Commit the model" });
    const title = dialog.getByLabel("Title");
    await expect(title).toBeFocused();
    await expect(title).toHaveValue("add system Payments");
    await expect(dialog.getByTestId("gitcommit-where")).toContainText("Branch main.");
    await expect(dialog.getByTestId("gitcommit-author")).toContainText("Ann Example <ann@example.com>");
    await expect(dialog.getByTestId("gitcommit-files")).toContainText("in architecture/ to commit");
    const rest = dialog.getByRole("group", { name: "What dP adds to the message" });
    await expect(rest).toHaveText("Changes: 1 added, 0 changed, 0 removed\n+ system Payments");

    await title.fill("Payments joins");
    await dialog.getByLabel("Why (you can leave this empty)").fill("The shop takes money.");
    await dialog.getByRole("button", { name: "Commit", exact: true }).click();

    const done = dialog.getByRole("button", { name: "Done" });
    await expect(done).toBeFocused();
    const sha = head(server.root).slice(0, 7);
    const files = filesIn(server.root);
    await expect(dialog.getByTestId("gitcommit-done")).toHaveText(`Committed ${files.length} file${files.length === 1 ? "" : "s"} as ${sha} on main.`);
    expect(commits(server.root)).toBe(2);
    expect(message(server.root)).toBe(`arch(${project}): Payments joins\n\nWhy: The shop takes money.\n\nChanges: 1 added, 0 changed, 0 removed\n+ system Payments`);
    expect(files).toContain("architecture/workspace.json");
    expect(files.filter((f) => !f.startsWith("architecture/"))).toEqual([]);
    expect(git(server.root, "status", "--porcelain", "--", "README.md")).toBe(" M README.md\n");

    await done.click();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByTestId(`commit-${sha}`)).toContainText(`arch(${project}): Payments joins`);
    await expect(page.locator(".hist-pending")).not.toContainText("not committed yet");
  });

  test("works by keyboard alone: Escape closes and returns the focus, and asks first when something was typed", async ({ page, server }) => {
    await withChange(server);
    await openHistory(page, server);
    await tabTo(page, opener(page));

    // Nothing typed: Escape closes at once.
    await page.keyboard.press("Enter");
    const title = panel(page).getByTestId("gitcommit-title");
    await expect(title).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(opener(page)).toBeFocused();

    // Something typed: the person is asked, and may stay.
    await page.keyboard.press("Enter");
    await expect(title).toBeFocused();
    await page.keyboard.press("Tab");
    const why = panel(page).getByTestId("gitcommit-why");
    await expect(why).toBeFocused();
    await page.keyboard.type("Half a reason");
    await page.keyboard.press("Escape");
    const ask = page.getByTestId("dialog");
    await expect(ask).toContainText("The commit message you typed is not committed.");
    await page.keyboard.press("Escape");
    await expect(ask).toHaveCount(0);
    await expect(why).toHaveValue("Half a reason");

    // Asked again, and this time the text goes.
    await page.keyboard.press("Escape");
    await tabTo(page, ask.getByTestId("dialog-confirm"));
    await page.keyboard.press("Enter");
    await expect(panel(page)).toHaveCount(0);
    await expect(opener(page)).toBeFocused();
    expect(commits(server.root)).toBe(1);

    // And a commit from start to end.
    await page.keyboard.press("Enter");
    await expect(title).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Typed by hand");
    await tabTo(page, panel(page).getByTestId("gitcommit-confirm"));
    await page.keyboard.press("Enter");
    await expect(panel(page).getByRole("button", { name: "Done" })).toBeFocused();
    expect(message(server.root)).toContain(": Typed by hand\n");
    await page.keyboard.press("Enter");
    await expect(panel(page)).toHaveCount(0);
    await expect(opener(page)).toBeFocused();
  });
});

test.describe("programs that the repository names", () => {
  test("holds Commit back until they are accepted here, then commits", async ({ page, server }) => {
    await withChange(server);
    hook(server.root, "exit 0");
    await openPanel(page, server);

    const block = panel(page).getByTestId("gitcommit-programs");
    await expect(block).toContainText("Hook pre-commit, from");
    const confirm = panel(page).getByTestId("gitcommit-confirm");
    await expect(confirm).toHaveAttribute("aria-disabled", "true");
    await expect(confirm).toHaveAccessibleDescription("Accept the programs above first.");
    await confirm.click({ force: true });
    await expect(panel(page).getByTestId("gitcommit-done")).toHaveCount(0);
    expect(commits(server.root)).toBe(1);

    await block.getByRole("button", { name: "Accept these programs" }).click();
    await expect(panel(page).getByTestId("gitcommit-accepted")).toHaveText("The programs are accepted.");
    await expect(block).toHaveCount(0);
    await expect(panel(page).getByTestId("gitcommit-title")).toBeFocused();
    await expect(confirm).toHaveAttribute("aria-disabled", "false");
    await confirm.click();
    await expect(panel(page).getByTestId("gitcommit-done")).toContainText("on main.");
    expect(commits(server.root)).toBe(2);
  });

  test("a hook that says no: the failure, what the hook printed, and the typed text stays", async ({ page, server }) => {
    await withChange(server);
    hook(server.root, "echo 'the check found a problem' >&2\nexit 1");
    await openPanel(page, server);
    await panel(page).getByTestId("gitcommit-accept").click();
    await panel(page).getByTestId("gitcommit-title").fill("My own title");
    await panel(page).getByTestId("gitcommit-why").fill("My own reason");
    await panel(page).getByTestId("gitcommit-confirm").click();

    await expect(panel(page).getByRole("alert").filter({ hasText: "refused the commit" })).toContainText("Git, or a hook of this repository, refused the commit. Nothing was committed.");
    await expect(panel(page).getByRole("group", { name: "What git or the hook printed" })).toHaveText("the check found a problem");
    await expect(panel(page).getByTestId("gitcommit-title")).toHaveValue("My own title");
    await expect(panel(page).getByTestId("gitcommit-why")).toHaveValue("My own reason");
    await expect(panel(page).getByTestId("gitcommit-done")).toHaveCount(0);
    await expect(panel(page).getByTestId("gitcommit-confirm")).toBeFocused();
    expect(commits(server.root)).toBe(1);
  });

  test.describe("on a server that others can reach", () => {
    test.use({ localAdmin: false });

    test("offers no accept button and says who can accept them", async ({ page, server }) => {
      await withChange(server);
      hook(server.root, "exit 0");
      await openPanel(page, server);
      await expect(panel(page).getByTestId("gitcommit-programs")).toContainText("Hook pre-commit");
      await expect(panel(page).getByTestId("gitcommit-accept-elsewhere")).toContainText("Someone with the permission to run the hub must accept them on the computer that runs dP");
      await expect(panel(page).getByTestId("gitcommit-accept")).toHaveCount(0);
      await expect(panel(page).getByTestId("gitcommit-elsewhere")).toHaveCount(0);
      await expect(panel(page).getByTestId("gitcommit-confirm")).toHaveAttribute("aria-disabled", "true");
    });
  });
});

test.describe("when there can be no commit", () => {
  test("in no repository the History page says so and offers no Commit", async ({ page, server }) => {
    await openHistory(page, server);
    await expect(page.getByTestId("history-page")).toContainText("not in a git repository: there is no history to show. Run git init and commit to start one.");
    await expect(opener(page)).toHaveCount(0);
  });

  test("during a merge the panel reads the reason and has no Commit", async ({ page, server }) => {
    await withChange(server);
    fs.writeFileSync(path.join(server.root, ".git", "MERGE_HEAD"), `${head(server.root)}\n`);
    await openPanel(page, server);
    await expect(panel(page).getByRole("status").filter({ hasText: "merge" })).toContainText("Finish or stop the merge that is going on in this repository, then commit.");
    await expect(panel(page).getByTestId("gitcommit-confirm")).toHaveCount(0);
    await expect(panel(page).getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(commits(server.root)).toBe(1);
  });
});

/** A repository and a draft that adds a system, ready to be applied. */
async function withDraft(server: Server, title = "Add payments"): Promise<string> {
  repository(server.root);
  const { id } = await call(server, "POST", "/drafts", { title, description: "Asked for." });
  await addSystem(server, "Payments", id);
  return id;
}

/** Open the Apply dialog of a draft from the diagrams. */
async function openApply(page: Page, id: string): Promise<void> {
  // The page was loaded before the test made its draft.
  await page.reload();
  await openDiagram(page, "landscape");
  await page.getByTestId(`draft-${id}`).click();
  await page.getByTestId("draft-apply").click();
}

const applied = async (server: Server): Promise<boolean> => JSON.stringify((await api(server, "/state")).elements).includes('"Payments"');

test.describe("commit when a draft is applied", () => {
  test("switched on in the panel: the dialog says it, the commit holds what was applied, undo names it and redo does not", async ({ page, server }) => {
    const id = await withDraft(server);
    await openPanel(page, server);
    const onApply = panel(page).getByRole("checkbox", { name: "Commit each time a draft is applied" });
    await expect(onApply).not.toBeChecked();
    await onApply.check();
    await waitUntil(async () => (await api(server, "/commit")).onApply === true);
    await panel(page).getByRole("button", { name: "Cancel" }).click();

    await page.goto(server.url);
    await openApply(page, id);
    await expect(page.getByTestId("apply-commit")).toHaveText("dP will commit this on the branch main.");
    await expect(page.getByTestId("apply-confirm")).toHaveAccessibleDescription("dP will commit this on the branch main.");
    await page.getByTestId("apply-confirm").click();

    await waitUntil(async () => commits(server.root) === 2);
    const sha = head(server.root).slice(0, 7);
    await expect(page.getByText(new RegExp(`Committed \\d+ files? as ${sha} on main\\.`))).toBeVisible();
    expect(message(server.root)).toContain(`arch(${path.basename(server.root)}): Add payments\n\nWhy: Asked for.`);
    expect(message(server.root)).toContain("+ system Payments");
    expect(message(server.root)).toContain(`Draft: ${id}`);
    expect(filesIn(server.root)).toContain("architecture/workspace.json");
    expect(filesIn(server.root).filter((f) => !f.startsWith("architecture/") || f.startsWith("architecture/drafts/"))).toEqual([]);
    expect(git(server.root, "status", "--porcelain", "--", "architecture")).toBe("");

    const report = page.getByTestId("toast-report");
    await page.getByTestId("undo").click();
    await expect(report).toContainText('The apply of "Add payments" is undone.');
    await expect(report).toContainText(`The commit ${sha} stays. What undo wrote is a new change that is not committed yet.`);
    await page.getByTestId("redo").click();
    // There is nothing to keep on screen after a redo: a short notice, and the report of the undo goes.
    await expect(page.getByTestId("toast-info")).toContainText('The draft "Add payments" is applied again.');
    await expect(page.getByTestId("toast-info")).not.toContainText("commit");
    await expect(report).toHaveCount(0);
    expect(commits(server.root)).toBe(2);
  });

  test("a hook that refuses: the draft stays applied, the dialog says why with the hook's output, and Done has the focus", async ({ page, server }) => {
    const id = await withDraft(server);
    hook(server.root, "echo 'the check found a problem' >&2\nexit 1");
    await acceptPrograms(server);
    await call(server, "PUT", "/commit/on-apply", { on: true });
    await openApply(page, id);
    await page.getByTestId("apply-confirm").click();

    const result = page.getByRole("dialog", { name: 'Applied "Add payments"' });
    await expect(result.getByTestId("apply-commit-result")).toContainText("The draft is applied, but dP did not commit it. Git, or a hook of this repository, refused the commit.");
    await expect(result.getByRole("group", { name: "What git or the hook printed" })).toHaveText("the check found a problem");
    await expect(result.getByTestId("apply-result-done")).toBeFocused();
    expect(await applied(server)).toBe(true);
    expect(commits(server.root)).toBe(1);
    await page.keyboard.press("Enter");
    await expect(result).toHaveCount(0);
  });

  test("while a slow hook runs, the dialog cannot be closed and says what happens; then the result comes", async ({ page, server }) => {
    const id = await withDraft(server);
    hook(server.root, "sleep 2");
    await acceptPrograms(server);
    await call(server, "PUT", "/commit/on-apply", { on: true });
    await openApply(page, id);
    const dialog = page.getByRole("dialog", { name: 'Apply "Add payments" to the main model' });
    await dialog.getByTestId("apply-confirm").click();

    await expect(dialog.getByTestId("apply-busy")).toHaveText("Applying, then committing. The hooks of the repository can take a while.");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    expect(commits(server.root), "the hook is still running").toBe(1);

    await expect(dialog).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByText(/Committed \d+ files? as [0-9a-f]{7} on main\./)).toBeVisible();
    expect(commits(server.root)).toBe(2);
  });
});

// Hooks can take minutes: a button that is `disabled` meanwhile would drop the focus to the page behind the dialog.
test("the focus stays in the Apply dialog while a slow hook runs", async ({ page, server }) => {
  const id = await withDraft(server);
  hook(server.root, "sleep 2");
  await acceptPrograms(server);
  await call(server, "PUT", "/commit/on-apply", { on: true });
  await openApply(page, id);
  const dialog = page.getByRole("dialog", { name: 'Apply "Add payments" to the main model' });
  // Until its preview is there the button is off and takes no focus: Enter would press Cancel.
  await expect(dialog.getByTestId("apply-confirm")).toBeEnabled();
  await dialog.getByTestId("apply-confirm").focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByTestId("apply-busy")).toContainText("Applying, then committing.");
  await expect(dialog.getByTestId("apply-confirm")).toBeFocused();
  // The commit ends before the test does, or it still writes in the folder that is taken away.
  await expect(dialog).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("canvas")).toBeFocused();
});

test.describe("a person without the commit permission", () => {
  test.use({ users: { list: ROLE_USERS } });

  test("is offered no commit on the History page, and an apply with commit on apply names no file", async ({ page, server }) => {
    repository(server.root);
    // A role that may apply a draft and may not commit.
    const { roles } = (await callAs(server, "architect", "GET", "/roles")).json;
    const changed = await callAs(server, "architect", "PUT", "/roles", {
      body: { roles: roles.map((r: any) => (r.id === "engineer" ? { ...r, permissions: [...r.permissions, "draft.apply"] } : r)) },
    });
    expect(changed.status).toBe(200);
    const id = (await callAs(server, "architect", "POST", "/drafts", { body: { title: "Add payments" } })).json.id as string;
    expect((await callAs(server, "architect", "POST", "/elements", { body: { kind: "softwareSystem", name: "Payments" }, draft: id })).status).toBeLessThan(300);
    expect((await callAs(server, "architect", "PUT", "/commit/on-apply", { body: { on: true } })).status).toBe(200);
    // A hook that puts a file of its own into the commit, accepted by someone who may, for everyone.
    hook(server.root, "echo x > added-by-the-hook.txt\ngit add added-by-the-hook.txt");
    const login = await fetch(server.url + "api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "architect", password: testPassword("architect") }),
    });
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0]!;
    const { programs } = (await callAs(server, "architect", "GET", "/commit")).json;
    await call(server, "POST", "/commit/programs", { hash: programs.hash, elsewhere: true }, { Cookie: cookie, "X-DP-Local": "1" });

    await signIn(page, "engineer");
    await openHistory(page, server);
    await expect(page.getByText("not committed yet")).toBeVisible();
    await expect(opener(page)).toHaveCount(0);

    await page.goto(server.url);
    await openApply(page, id);
    await page.getByTestId("apply-confirm").click();
    const said = page.getByTestId("apply-commit-result");
    await expect(said).toContainText(/Committed \d+ files? as [0-9a-f]{7} on main\./);
    await expect(said).toContainText("1 file in the commit is not as dP asked for. A hook of this repository put it in or changed it");
    await expect(page.getByRole("dialog")).not.toContainText("added-by-the-hook");
    await expect(page.getByRole("dialog")).not.toContainText("workspace.json");
    expect(filesIn(server.root)).toContain("added-by-the-hook.txt");
  });
});

const hubTest = test.extend<{ hub: { url: string; root: string } }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-commit-hub-"));
    copyDemoHub(root);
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

hubTest("in a hub, each project's button commits that project's repository and no other", async ({ browser, hub }) => {
  // A page of its own: the `page` fixture would start a single-project server too.
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const ids = ["onboarding", "payments"];
  const folder = (id: string) => path.join(hub.root, id);
  // The hub brings linked copies up to date when it first loads a project: that is done before the first commit.
  expect((await fetch(hub.url + "api/home")).ok).toBe(true);
  for (const id of ids) {
    repository(folder(id));
    const r = await fetch(hub.url + "api/elements", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-DP-Project": id },
      body: JSON.stringify({ kind: "softwareSystem", name: `New in ${id}` }),
    });
    expect(r.ok).toBe(true);
  }

  await page.goto(`${hub.url}#/history`);
  for (const id of ids) await expect(page.getByTestId(`uncommitted-${id}`)).toContainText("not committed yet");

  const commitOne = async (id: string, name: string, other: string): Promise<void> => {
    const otherHead = head(folder(other));
    await page.getByRole("button", { name: `Commit… ${name}` }).click();
    const dialog = page.getByRole("dialog", { name: `Commit the model of ${name}` });
    await expect(dialog.getByTestId("gitcommit-title")).toHaveValue(`add system New in ${id}`);
    await dialog.getByTestId("gitcommit-confirm").click();
    await dialog.getByRole("button", { name: "Done" }).click();
    expect(commits(folder(id))).toBe(2);
    expect(message(folder(id))).toContain(`arch(${id}): add system New in ${id}`);
    expect(message(folder(id))).not.toContain(`New in ${other}`);
    expect(head(folder(other))).toBe(otherHead);
    // Its box is gone with its button, so the heading takes the focus.
    await expect(page.getByTestId(`gitcommit-open-${id}`)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "History" })).toBeFocused();
  };

  await commitOne("payments", "Payments", "onboarding");
  await expect(page.getByTestId("uncommitted-onboarding")).toContainText("not committed yet");
  await commitOne("onboarding", "Customer onboarding", "payments");
  expect(errors).toEqual([]);
  await context.close();
});
