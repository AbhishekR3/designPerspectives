/** Pushing from the History page (DRF-07, Wave 17c): the line, the Push and remote dialogs, a saved token, two accounts, the repository's programs, the Credentials page and a removal. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import type { Browser, Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { acceptRemote } from "../../src/core/gitRemote.js";
import { initProject, staticDir } from "../../src/core/project.js";
import { hashPassword, usersPath, writeUsers, type UserEntry } from "../../src/core/users.js";
import { createHubApp, HUB_FILE, initHub } from "../../src/server/hub.js";
import { bareRepo, makeCertificate, startGitServer, type GitServer, type GitServerOptions, type OwnCertificate } from "../unit/gitHttpServer.js";
import { callAs, expect, sizeTo, test, testPassword, type Server } from "./fixtures.js";

const TOKEN = "violet-anchor-81";

// The server runs in this process: git there, and here, reads none of the person's own settings, and dp's records go to a folder of the test.
let scratch = "";
let certificate: OwnCertificate;
const before = new Map<string, string | undefined>();
const running: GitServer[] = [];
const folders: string[] = [];

test.beforeAll(() => {
  scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-push-")));
  certificate = makeCertificate(scratch);
  const env: Record<string, string> = {
    XDG_CONFIG_HOME: path.join(scratch, "config"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Ann Example",
    GIT_AUTHOR_EMAIL: "ann@example.com",
    GIT_COMMITTER_NAME: "Ann Example",
    GIT_COMMITTER_EMAIL: "ann@example.com",
    GIT_SSL_CAINFO: certificate.file,
  };
  for (const [key, value] of Object.entries(env)) {
    before.set(key, process.env[key]);
    process.env[key] = value;
  }
});
test.afterAll(() => {
  for (const [key, value] of before) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(scratch, { recursive: true, force: true });
});
test.afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
  for (const dir of folders.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

test.use({ project: "empty", localAdmin: true });

// ---------------------------------------------------------------- the disk

const tmp = (): string => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-push-")));
  folders.push(dir);
  return dir;
};
const git = (dir: string, ...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
const tip = (dir: string): string => git(dir, "rev-parse", "main").trim();
function repository(dir: string): void {
  git(dir, "init", "-q", "-b", "main", "--template=");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "first");
}
function commit(dir: string, file: string, subject: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), `${subject}\n`);
  git(dir, "add", file);
  git(dir, "commit", "-q", "-m", subject);
}

/** A git server over https with an empty repository "shop.git". */
async function gitServer(options: GitServerOptions = { asks: "never" }): Promise<GitServer> {
  const server = await startGitServer(certificate, tmp(), options);
  running.push(server);
  bareRepo(server.root);
  return server;
}

/** Make `dir` a repository whose first commit the server has, with the server's address accepted here (as `dp push --set-remote` does). */
async function connected(dir: string, remote: GitServer, credential: string | null = null): Promise<{ bare: string; address: string }> {
  const bare = path.join(remote.root, "shop.git");
  const address = `${remote.url}/shop.git`;
  repository(dir);
  git(dir, "remote", "add", "origin", bare);
  git(dir, "push", "-q", "-u", "origin", "main");
  git(dir, "remote", "set-url", "origin", address);
  expect(await acceptRemote(dir, { address, credential, hostOf: () => remote.host, terminal: true, who: "a test" })).toBeNull();
  return { bare, address };
}

/** Save a token for the server's host, as the Credentials page does. */
async function saveToken(server: Server, host: string, value = TOKEN): Promise<void> {
  const r = await fetch(server.url + "api/credentials", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "gh", provider: "other", host, value }) });
  expect(r.ok, `save the token: ${r.status}`).toBe(true);
}

function prePush(dir: string, script: string): void {
  fs.mkdirSync(path.join(dir, ".git", "hooks"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".git", "hooks", "pre-push"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
}

// ---------------------------------------------------------------- the page

const byId = (page: Page, id: string) => page.getByTestId(id);
/** The project of a single-project server, as the line's test IDs name it. */
const idOf = async (page: Page): Promise<string> => (await page.locator('[data-testid^="push-line-"]').getAttribute("data-testid"))!.slice("push-line-".length);

async function openHistory(page: Page, server: { url: string }): Promise<string> {
  await page.goto(`${server.url}#/history`);
  await expect(page.locator('[data-testid^="push-known-"], [data-testid^="push-error-"]')).toBeVisible();
  return idOf(page);
}

// ---------------------------------------------------------------- the tests

test("the line counts what was not pushed, and Push sends it to the named address and branch", async ({ page, server }) => {
  const remote = await gitServer();
  const { bare, address } = await connected(server.root, remote);
  commit(server.root, "architecture/one.md", "Payments joins");
  commit(server.root, "architecture/two.md", "Orders joins");
  const id = await openHistory(page, server);
  await expect(byId(page, `push-known-${id}`)).toHaveText("2 commits not pushed, as of the last push or pull.");

  await byId(page, `push-open-${id}`).click();
  const dialog = page.getByRole("dialog", { name: "Push commits" });
  await expect(dialog.getByTestId("push-where")).toHaveText(`To ${address}, branch main.`);
  await expect(dialog.getByTestId("push-commits").getByRole("listitem")).toContainText(["Orders joins", "Payments joins"]);
  await expect(dialog.getByTestId("push-other")).toHaveCount(0);
  expect(tip(bare)).not.toBe(tip(server.root));

  await dialog.getByRole("button", { name: "Push 2 commits" }).click();
  await expect(dialog.getByTestId("push-done")).toContainText(`Pushed 2 commits to main at ${address}.`);
  expect(tip(bare)).toBe(tip(server.root));
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(byId(page, `push-known-${id}`)).toHaveText("Everything was pushed, as of the last push or pull.");
});

test("a commit outside architecture/ is marked in the list and counted", async ({ page, server }) => {
  const remote = await gitServer();
  await connected(server.root, remote);
  commit(server.root, "architecture/one.md", "About the model");
  commit(server.root, "src/app.js", "About the code");
  const id = await openHistory(page, server);
  await expect(byId(page, `push-known-${id}`)).toHaveText("2 commits not pushed, 1 of them not about the architecture, as of the last push or pull.");

  await byId(page, `push-open-${id}`).click();
  await expect(byId(page, "push-other")).toHaveText("1 of them changes something outside architecture/.");
  const rows = byId(page, "push-commits").getByRole("listitem");
  await expect(rows.filter({ hasText: "About the code" })).toContainText("outside architecture/");
  await expect(rows.filter({ hasText: "About the model" })).not.toContainText("outside architecture/");
  await expect(byId(page, "push-go")).toHaveAccessibleDescription("1 of them changes something outside architecture/.");
});

test("when the remote has commits that are not here, the dialog says pull first and offers no push", async ({ page, server }) => {
  const remote = await gitServer();
  const { bare } = await connected(server.root, remote);
  const other = path.join(tmp(), "clone");
  git(path.dirname(other), "clone", "-q", bare, other);
  commit(other, "theirs.md", "Somebody else");
  git(other, "push", "-q", "origin", "main");
  const theirs = tip(bare);
  commit(server.root, "architecture/one.md", "Mine");
  const id = await openHistory(page, server);

  await byId(page, `push-open-${id}`).click();
  await expect(byId(page, "push-plain")).toContainText("The remote has commits this project does not have. Pull first (git pull origin main in the project folder), then push again.");
  await expect(byId(page, "push-go")).toHaveCount(0);
  await expect(byId(page, "push-cancel")).toHaveText("Close");
  expect(tip(bare)).toBe(theirs);
  expect(remote.requests.filter((r) => r.line.includes("receive-pack"))).toEqual([]);
});

test("a saved token signs the push in, and is in nothing that the page was given", async ({ page, server }) => {
  const remote = await gitServer({ asks: "always", password: TOKEN });
  await saveToken(server, remote.host);
  const { bare } = await connected(server.root, remote, "gh");
  commit(server.root, "architecture/one.md", "Payments joins");

  const answers: Promise<string>[] = [];
  page.on("response", (r) => {
    if (r.url().includes("/api/")) answers.push(r.text().catch(() => ""));
  });
  const id = await openHistory(page, server);
  await expect(byId(page, `push-address-${id}`)).toContainText('with the saved token "gh"');
  await byId(page, `remote-open-${id}`).click();
  await expect(byId(page, "remote-token")).toHaveValue("gh");
  await byId(page, "remote-cancel").click();

  await byId(page, `push-open-${id}`).click();
  await byId(page, "push-go").click();
  await expect(byId(page, "push-done")).toContainText('The remote took the saved token "gh".');
  expect(tip(bare)).toBe(tip(server.root));
  expect(remote.requests.some((r) => r.signIn === `git:${TOKEN}`)).toBe(true);

  const seen = [...(await Promise.all(answers)), await page.content()].join("\n");
  expect(seen).toContain("push");
  for (const form of [TOKEN, Buffer.from(TOKEN).toString("base64"), Buffer.from(`git:${TOKEN}`).toString("base64")]) expect(seen).not.toContain(form);
});

test("with no token or a refused one the dialog says why and offers to look again", async ({ page, server }) => {
  const remote = await gitServer({ asks: "always", password: TOKEN });
  const { address } = await connected(server.root, remote);
  commit(server.root, "architecture/one.md", "Payments joins");
  const id = await openHistory(page, server);

  await byId(page, `push-open-${id}`).click();
  await expect(byId(page, "push-failure")).toHaveText("The remote asks for a sign-in, and git has none for it on the computer that runs dp.");
  await expect(byId(page, "push-go")).toHaveCount(0);
  await expect(byId(page, "push-again")).toBeVisible();
  await byId(page, "push-cancel").click();

  await saveToken(server, remote.host, "an-old-token");
  expect(await acceptRemote(server.root, { address, credential: "gh", hostOf: () => remote.host, terminal: true, who: "a test" })).toBeNull();
  await byId(page, `push-open-${id}`).click();
  await expect(byId(page, "push-failure")).toContainText('The remote refused the saved token "gh".');

  // The token is made valid at the remote: the same dialog goes on.
  remote.options.password = "an-old-token";
  await byId(page, "push-again").click();
  await expect(byId(page, "push-go")).toBeFocused();
  await expect(byId(page, "push-failure")).toHaveCount(0);
});

test("the dialog lists the repository's programs and asks the remote nothing until they are accepted", async ({ page, server }) => {
  const remote = await gitServer();
  const { bare } = await connected(server.root, remote);
  commit(server.root, "architecture/one.md", "Payments joins");
  const ran = path.join(tmp(), "ran");
  prePush(server.root, `echo yes > "${ran}"`);
  const id = await openHistory(page, server);

  await byId(page, `push-open-${id}`).click();
  await expect(byId(page, "push-programs")).toContainText("Hook pre-push");
  await expect(byId(page, "push-go")).toHaveCount(0);
  expect(remote.requests).toEqual([]);

  await byId(page, "push-accept").click();
  await expect(byId(page, "push-accepted")).toHaveText("The programs are accepted.");
  await byId(page, "push-go").click();
  await expect(byId(page, "push-done")).toBeVisible();
  expect(tip(bare)).toBe(tip(server.root));
  expect(fs.existsSync(ran)).toBe(true);
});

test.describe("on a server that others can reach", () => {
  test.use({ localAdmin: false });

  test("the dialog says who can accept the programs and has no button for it", async ({ page, server }) => {
    const remote = await gitServer();
    await connected(server.root, remote);
    commit(server.root, "architecture/one.md", "Payments joins");
    prePush(server.root, "exit 0");
    const id = await openHistory(page, server);

    await byId(page, `push-open-${id}`).click();
    await expect(byId(page, "push-accept-elsewhere")).toContainText("Someone with the permission to run the hub must accept them on the computer that runs dp");
    await expect(byId(page, "push-accept")).toHaveCount(0);
    await expect(byId(page, "push-go")).toHaveCount(0);
    expect(remote.requests).toEqual([]);
  });
});

test("Test connection keeps the focus and says what it found, and a wrong address is said at the field", async ({ page, server }) => {
  const remote = await gitServer();
  await connected(server.root, remote);
  const id = await openHistory(page, server);
  await byId(page, `remote-open-${id}`).click();

  const check = byId(page, "remote-test");
  await check.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").and(byId(page, "remote-test-result"))).toContainText("The remote answered.");
  await expect(check).toBeFocused();

  const field = byId(page, "remote-address");
  await field.fill("ftp://example.org/shop.git");
  await field.press("Enter");
  await expect(byId(page, "remote-problem")).toContainText("dp pushes only over https and ssh.");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription(/dp pushes only over https and ssh/);
  await expect(field).toBeFocused();
  // Only the accepted address is asked, so the button is gone with another one typed.
  await expect(check).toHaveCount(0);
});

test("what a look learns comes into the line, and a token that is only chosen is not tested", async ({ page, server }) => {
  const remote = await gitServer({ asks: "always", password: TOKEN });
  await saveToken(server, remote.host);
  // The remote has every commit, by a push that git here knows nothing of.
  repository(server.root);
  git(server.root, "push", "-q", path.join(remote.root, "shop.git"), "main");
  const address = `${remote.url}/shop.git`;
  const accept = (credential: string | null) => acceptRemote(server.root, { address, credential, hostOf: () => remote.host, terminal: true, who: "a test" });
  expect(await accept(null)).toBeNull();
  const id = await openHistory(page, server);
  const line = byId(page, `push-known-${id}`);
  await expect(line).toHaveText("Nothing was pushed from here yet.");

  await byId(page, `remote-open-${id}`).click();
  const [check, said] = [byId(page, "remote-test"), byId(page, "remote-test-result")];
  await check.click();
  await expect(said).toContainText("The remote asks for a sign-in");
  await byId(page, "remote-token").selectOption("gh");
  await expect(said).toHaveText("To test the connection with this choice, press Set remote first.");
  await expect(check).toHaveCount(0);
  await byId(page, "remote-token").selectOption("");
  await expect(said).toHaveText("");
  await expect(check).toBeVisible();
  await byId(page, "remote-cancel").click();
  await byId(page, "dialog-confirm").click();
  await expect(byId(page, "remote-dialog")).toHaveCount(0);
  await expect(line).toHaveText("Nothing was pushed from here yet.");

  expect(await accept("gh")).toBeNull();
  await page.reload();
  await expect(byId(page, `push-address-${id}`)).toContainText('with the saved token "gh"');
  await expect(line).toHaveText("Nothing was pushed from here yet.");

  await byId(page, `remote-open-${id}`).click();
  await check.click();
  await expect(said).toContainText("The remote answered. The remote has every commit of this branch already.");
  await expect(line).toHaveText("Everything was pushed, as of the last push or pull.");
  await expect(byId(page, "remote-dialog")).toBeVisible();
});

test("while git pushes the dialog can be closed, says that the push goes on, and a notice says how it ended", async ({ page, server }) => {
  const remote = await gitServer();
  const { bare } = await connected(server.root, remote);
  commit(server.root, "architecture/one.md", "Payments joins");
  const [started, go] = [path.join(tmp(), "started"), path.join(tmp(), "go")];
  prePush(server.root, `touch "${started}"; i=0; while [ ! -f "${go}" ] && [ $i -lt 200 ]; do sleep 0.1; i=$((i+1)); done`);
  const id = await openHistory(page, server);
  await byId(page, `push-open-${id}`).click();
  await byId(page, "push-accept").click();
  await expect(byId(page, "push-cancel")).toHaveText("Cancel");
  await byId(page, "push-go").click();
  await expect(byId(page, "push-status")).toContainText("If you close this, the push goes on, and a notice says how it ended.");
  await expect(byId(page, "push-cancel")).toHaveText("Close");
  await expect.poll(() => fs.existsSync(started)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(byId(page, "push-dialog")).toHaveCount(0);
  expect(tip(bare)).not.toBe(tip(server.root));

  fs.writeFileSync(go, "");
  await expect(page.getByText(/^Pushed 1 commit to main at /).first()).toBeVisible();
  expect(tip(bare)).toBe(tip(server.root));
  await expect(byId(page, `push-known-${id}`)).toHaveText("Everything was pushed, as of the last push or pull.");
});

test("by keyboard Push opens and Escape returns, the two Look buttons differ, and 360 px has no sideways scroll", async ({ page, server }) => {
  const remote = await gitServer();
  await connected(server.root, remote);
  commit(server.root, "architecture/one.md", "Payments joins");
  const id = await openHistory(page, server);

  await byId(page, `push-open-${id}`).focus();
  await page.keyboard.press("Enter");
  await expect(byId(page, "push-go")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(byId(page, "push-dialog")).toHaveCount(0);
  await expect(byId(page, `push-open-${id}`)).toBeFocused();

  // git has another address than the accepted one, and somebody proposed a third.
  const long = `https://git.example.org/${"a-very-long-team-name".repeat(6)}/shop.git`;
  git(server.root, "remote", "set-url", "origin", long);
  const r = await fetch(server.url + "api/push/remote", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address: long.replace("shop", "till") }) });
  expect(r.ok).toBe(true);
  await page.reload();

  await expect(byId(page, `remote-accept-${id}`)).toHaveAccessibleDescription("git has this address, and nobody has accepted it here.");
  await expect(byId(page, `remote-look-${id}`)).toHaveAccessibleDescription(/^Proposed .*till\.git$/);

  await sizeTo(page, 360, 700);
  await expect(byId(page, `push-address-${id}`)).toBeVisible();
  const wider = await page.evaluate(() =>
    [document.documentElement, document.querySelector('[data-testid="history-page"]')!]
      .filter((el) => el.scrollWidth > el.clientWidth)
      .map((el) => `${el.tagName} ${el.scrollWidth} > ${el.clientWidth}`),
  );
  expect(wider).toEqual([]);
});

test("the Credentials page gives a git token its provider's host, says a wrong one at the field and lists it", async ({ page, server }) => {
  await page.goto(`${server.url}#/settings/credentials`);
  await byId(page, "credential-new").click();
  await byId(page, "credential-name").fill("team-token");
  await byId(page, "credential-provider").selectOption("github");
  const host = byId(page, "credential-host");
  await expect(host).toHaveAttribute("placeholder", "github.com");
  await expect(host).toHaveAccessibleDescription(/Left empty, it is github\.com\./);
  await byId(page, "credential-value").fill(TOKEN);

  await host.fill("https://github.com/team");
  await byId(page, "credential-save").click();
  await expect(byId(page, "credential-host-problem")).toContainText("Write the host alone");
  await expect(host).toHaveAttribute("aria-invalid", "true");
  await expect(host).toBeFocused();
  await expect(byId(page, "credential-team-token")).toHaveCount(0);

  await host.fill("");
  await byId(page, "credential-save").click();
  await expect(byId(page, "credential-host-team-token")).toHaveText("github.com");
  await expect(byId(page, "credentials-table")).not.toContainText(TOKEN);
});

// ---------------------------------------------------------------- in a hub

interface Hub {
  url: string;
  dir: string;
}
const hubTest = test.extend<{ hub: Hub }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const dir = path.join(tmp(), "hub");
    initHub(dir, { name: "Test hub" });
    const { app } = createHubApp(dir, { keys: fixedKey("e2e-test-key"), localAdmin: true });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    await use({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, dir });
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
  },
});

/** A page of its own for one person, or for nobody with sign-in off: the `page` fixture would start a single-project server too. */
async function open(browser: Browser, url: string, errors: string[], name?: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url);
  if (name) {
    await byId(page, "sign-in-name").fill(name);
    await byId(page, "sign-in-password").fill(testPassword(name));
    await byId(page, "sign-in-submit").click();
  }
  return page;
}

hubTest("a look that ends after its dialog was closed leaves the project chosen meanwhile", async ({ browser, hub }) => {
  const remote = await gitServer();
  for (const id of ["shop", "bank"]) {
    const dir = path.join(hub.dir, id);
    initProject(dir, { name: id === "shop" ? "Shop" : "Bank" });
    repository(dir);
    commit(dir, "architecture/one.md", `First of ${id}`);
    if (id === "bank") bareRepo(remote.root, "bank.git");
    // The remote has the commits by a push that git here knows nothing of, so the look changes what the line says.
    git(dir, "push", "-q", path.join(remote.root, `${id}.git`), "main");
    expect(await acceptRemote(dir, { address: `${remote.url}/${id}.git`, credential: null, hostOf: () => null, terminal: true, who: "a test" })).toBeNull();
  }
  fs.writeFileSync(path.join(hub.dir, HUB_FILE), JSON.stringify({ version: 1, name: "Test hub", catalog: null, projects: ["shop", "bank"].map((id) => ({ id, path: id })) }));
  const errors: string[] = [];
  const page = await open(browser, `${hub.url}#/history`, errors);
  await expect(byId(page, "push-known-shop")).toHaveText("Shop: Nothing was pushed from here yet.");
  let go = (): void => undefined;
  const held = new Promise<void>((r) => (go = r));
  await page.route("**/api/push/look", async (r) => {
    await held;
    await r.continue();
  });
  await byId(page, "push-open-shop").click();
  await expect(byId(page, "push-status")).toContainText("Asking");
  await page.keyboard.press("Escape");
  await expect(byId(page, "push-dialog")).toHaveCount(0);
  await byId(page, "history-filter-bank").click();
  await expect(page.locator(".hist-subject").first()).toHaveText("First of bank");
  const [answer] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/history"), Promise.resolve(go())]);
  expect(new URL(answer.url()).searchParams.get("project")).toBe("bank");
  await expect(byId(page, "push-known-shop")).toHaveCount(0);
  await expect(page.locator(".hist-subject").first()).toHaveText("First of bank");
  expect(errors).toEqual([]);
});

hubTest("one account proposes an address, another accepts it by keyboard with a saved token; a proposal can be taken back", async ({ browser, hub }) => {
  const shop = path.join(hub.dir, "shop");
  initProject(shop, { name: "Shop" });
  fs.writeFileSync(path.join(hub.dir, HUB_FILE), JSON.stringify({ version: 1, name: "Test hub", catalog: null, projects: [{ id: "shop", path: "shop" }] }));
  repository(shop);
  const account = (name: string, role: string, held: UserEntry["hub"]): UserEntry => ({ name, role, hub: held, password: hashPassword(testPassword(name), { N: 1024, r: 8, p: 1 }) });
  // pia may push and holds nothing of the hub; cleo may not push, holds `credentials`; ada keeps the hub's last-manager rule.
  writeUsers(usersPath(hub.dir), [account("ada", "architect", ["hub.admin"]), account("pia", "architect", []), account("cleo", "engineer", ["credentials"])]);
  const saved = await callAs({ url: hub.url } as Server, "cleo", "POST", "/credentials", { body: { name: "team", provider: "other", host: "git.example.org", value: TOKEN } });
  expect(saved.status).toBeLessThan(300);
  const address = "https://git.example.org/team/shop.git";
  const errors: string[] = [];

  const pia = await open(browser, `${hub.url}#/history`, errors, "pia");
  await byId(pia, "remote-open-shop").click();
  await expect(byId(pia, "remote-token")).toHaveCount(0);
  await byId(pia, "remote-address").fill(address);
  await pia.getByRole("button", { name: "Propose" }).click();
  await expect(byId(pia, "push-proposed-shop")).toContainText("Proposed by pia");
  await expect(byId(pia, "push-proposed-shop")).toContainText("Waits for someone who may accept it.");
  await expect(byId(pia, "remote-look-shop")).toHaveCount(0);
  expect(git(shop, "remote").trim()).toBe("");

  const cleo = await open(browser, `${hub.url}#/history`, errors, "cleo");
  await expect(byId(cleo, "push-proposed-shop")).toContainText(`Proposed by pia`);
  await expect(byId(cleo, "push-open-shop")).toHaveCount(0);
  await byId(cleo, "remote-look-shop").focus();
  await cleo.keyboard.press("Enter");
  await expect(byId(cleo, "remote-address")).toBeFocused();
  await expect(byId(cleo, "remote-address")).toHaveValue(address);
  await byId(cleo, "remote-token").selectOption("team");
  await byId(cleo, "remote-address").press("Enter");
  await expect(byId(cleo, "remote-dialog")).toHaveCount(0);
  await expect(byId(cleo, "push-proposed-shop")).toHaveCount(0);
  await expect(byId(cleo, "push-address-shop")).toHaveText(`${address}, with the saved token "team"`);
  await expect(cleo.locator('h1:focus, [data-testid="push-line-shop"] button:focus')).toHaveCount(1);
  expect(git(shop, "remote", "get-url", "origin").trim()).toBe(address);

  // pia proposes another one, and takes that back.
  await pia.reload();
  await byId(pia, "remote-open-shop").click();
  await expect(byId(pia, "remote-set")).toHaveAttribute("aria-disabled", "true"); // the accepted address, and nothing proposed
  await byId(pia, "remote-address").fill("https://git.example.org/team/other.git");
  await byId(pia, "remote-set").click();
  await expect(byId(pia, "push-proposed-shop")).toContainText("other.git");
  await byId(pia, "remote-open-shop").click();
  await pia.getByRole("button", { name: "Take the proposal back" }).click();
  await expect(byId(pia, "push-proposed-shop")).toHaveCount(0);
  expect(errors).toEqual([]);
  await pia.context().close();
  await cleo.context().close();
});

hubTest("removing a project with its files says how many commits were never pushed", async ({ browser, hub }) => {
  const added = await fetch(hub.url + "api/hub/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-DP-Local": "1" },
    body: JSON.stringify({ id: "shop", name: "Shop", template: "empty", ownHistory: true }),
  });
  expect(added.ok).toBe(true);
  const shop = path.join(hub.dir, "shop");
  const bare = bareRepo(tmp());
  expect((await fetch(hub.url + "api/home")).ok).toBe(true); // the first look brings linked copies up to date
  git(shop, "add", "architecture", ".gitignore");
  git(shop, "commit", "-q", "-m", "first");
  git(shop, "remote", "add", "origin", bare);
  git(shop, "push", "-q", "-u", "origin", "main");
  commit(shop, "architecture/note.md", "Only here");

  const errors: string[] = [];
  const page = await open(browser, `${hub.url}#/home`, errors);
  await byId(page, "project-remove-shop").click();
  await byId(page, "remove-project-delete-files").click();
  await expect(byId(page, "remove-project-history")).toHaveText("Its history goes too: 2 commits, 1 of them was never pushed.");
  await byId(page, "remove-project-cancel").click();
  expect(fs.existsSync(shop)).toBe(true);
  expect(errors).toEqual([]);
  await page.context().close();
});
