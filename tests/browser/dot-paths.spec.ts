/** Files whose name starts with a dot (Wave 5b, SEC-02): the Roles tab list of the ones dp may read (adding one, a never-read name, a list not saved on this computer, someone without people.manage) and the file viewer, which shows such a file read only with its secret values masked. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { DOTS_NOT_SET_HERE } from "../../src/core/dotPathList.js";
import { neverDot } from "../../src/core/dotPaths.js";
import { hashPassword, usersPath, writeUsers } from "../../src/core/users.js";
import { api, callAs, expect, openDiagram, signIn, test, testPassword, type Server } from "./fixtures.js";

const CONFIG = ".circleci/config.yml";
const SECRET = "sk-demo-not-a-real-key-0000000000";
const YAML = `version: 2.1\njobs:\n  invented_nightly_job:\n    environment:\n      API_TOKEN: "${SECRET}"\n`;

// Saving the list writes dp's record next to its key file, outside the project: keep it out of the real home folder.
let saved: string | undefined;
let cfg = "";
test.beforeEach(() => {
  saved = process.env.XDG_CONFIG_HOME;
  cfg = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-cfg-"));
  process.env.XDG_CONFIG_HOME = cfg;
});
test.afterEach(() => {
  if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = saved;
  fs.rmSync(cfg, { recursive: true, force: true });
});

function write(server: Server, rel: string, text: string): void {
  const file = path.join(server.root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const rolesTab = (server: Server) => `${server.url}#/people?tab=roles`;

/** Search the code for `word` in the BMO chat of a diagram (no LLM is used); returns the command's result. */
async function where(page: Page, server: Server, word: string) {
  await page.goto(server.url);
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-ask").click();
  await page.getByTestId("bmo-chat-input").fill(`/where ${word}`);
  await page.keyboard.press("Enter");
  const result = page.getByTestId("bmo-command-result");
  await expect(result).toHaveAttribute("data-command", "where");
  return result;
}

// A stand-in opener, so that an ordinary file has "Open in your editor" and its absence means something.
test.describe("with a stand-in opener", () => {
  test.use({ opener: "stub" });

  test("an added folder is read: its file shows read only and masked, with no save or open button", async ({ page, server }) => {
    write(server, CONFIG, YAML);
    // Before the folder is added, the search does not read it.
    const before = await where(page, server, "invented_nightly_job");
    await expect(before.getByTestId("bmo-command-chip")).toHaveCount(0);

    await page.goto(rolesTab(server));
    await expect(page.getByTestId("dot-paths")).toContainText("Built in: .github/");
    await expect(page.getByTestId("dot-paths-save")).toBeDisabled();
    await page.getByTestId("dot-paths-input").fill(".circleci/");
    await page.getByTestId("dot-paths-add").click();
    await expect(page.getByTestId("dot-path-.circleci/")).toBeVisible();
    await page.getByTestId("dot-paths-save").click();
    await expect(page.getByTestId("dot-paths-save")).toBeDisabled();
    expect(await api(server, "/code/dot-paths")).toMatchObject({ added: [".circleci/"], accepted: true, problem: null });

    const result = await where(page, server, "invented_nightly_job");
    await result.getByTestId("bmo-command-chip").first().click();
    const editor = page.getByTestId("code-editor");
    await expect(editor).toBeVisible();
    await expect(page.getByTestId("code-masked-note")).toContainText("Read-only");
    await expect(page.getByTestId("code-masked-note")).toContainText("Secret values are masked.");
    await expect(editor).toHaveValue(/invented_nightly_job/);
    await expect(editor).not.toHaveValue(new RegExp(SECRET));
    await expect(editor).not.toBeEditable();
    await expect(page.getByTestId("code-save")).toHaveCount(0);
    await expect(page.getByTestId("code-open-editor")).toHaveCount(0);
  });

  test("an ordinary file has the open button and no masked note", async ({ page, server }) => {
    const result = await where(page, server, "roundCents");
    await result.getByTestId("bmo-command-chip").first().click();
    await expect(page.getByTestId("code-editor")).toBeVisible();
    await expect(page.getByTestId("code-open-editor")).toBeVisible();
    await expect(page.getByTestId("code-masked-note")).toHaveCount(0);
  });
});

test("a name dp never reads is refused with the server's message, and nothing is saved", async ({ page, server }) => {
  await page.goto(rolesTab(server));
  await page.getByTestId("dot-paths-input").fill(".env");
  await page.getByTestId("dot-paths-add").click();
  await page.getByTestId("dot-paths-save").click();
  await expect(page.getByText(neverDot(".env")!)).toBeVisible();
  expect((await api(server, "/code/dot-paths")).added).toEqual([]);
  expect(fs.existsSync(path.join(server.root, ".dp", "dot-paths.json"))).toBe(false);
  const never = page.getByTestId("dot-paths-never");
  await never.locator("summary").click();
  await expect(never.getByRole("listitem").filter({ hasText: ".env.example" })).toBeVisible();
});

test("by keyboard, Remove and Save leave the keyboard on a control, and leaving with a change asks first", async ({ page, server }) => {
  await page.goto(rolesTab(server));
  const input = page.getByTestId("dot-paths-input");
  for (const e of [".aa/", ".bb/"]) {
    await input.fill(e);
    await input.press("Enter");
  }
  await page.getByRole("button", { name: "Remove .aa/" }).press("Enter");
  await expect(page.getByRole("button", { name: "Remove .bb/" })).toBeFocused();
  await page.getByTestId("dot-paths-save").press("Enter");
  await expect(input).toBeFocused();
  await page.getByRole("button", { name: "Remove .bb/" }).press("Enter");
  await expect(input).toBeFocused();
  await page.evaluate(() => (window.location.hash = "#/home"));
  await expect(page.getByTestId("dialog")).toContainText("The changes to the dot files dp may read are not saved.");
});

test("a list written by hand says it does not count, and Save makes it count without a change", async ({ page, server }) => {
  write(server, ".dp/dot-paths.json", JSON.stringify({ added: [".circleci/"] }) + "\n");
  write(server, CONFIG, YAML);
  await page.goto(rolesTab(server));
  await expect(page.getByTestId("dot-path-.circleci/")).toBeVisible();
  await expect(page.getByTestId("dot-paths-problem")).toHaveText(DOTS_NOT_SET_HERE);
  expect((await fetch(`${server.url}api/code/file?path=${encodeURIComponent(CONFIG)}`)).ok).toBe(false);
  const save = page.getByTestId("dot-paths-save");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByTestId("dot-paths-problem")).toHaveCount(0);
  await expect(save).toBeDisabled();
  expect(await api(server, "/code/dot-paths")).toMatchObject({ added: [".circleci/"], accepted: true, problem: null });
  const file = await api(server, `/code/file?path=${encodeURIComponent(CONFIG)}`);
  expect(file.masked).toBe(true);
  expect(file.content).not.toContain(SECRET);
});

test.describe("without people.manage", () => {
  test.use({ users: { list: [{ name: "architect", role: "architect" }] } });

  test("the list shows and there is nothing to change it with", async ({ page, server }) => {
    const put = await callAs(server, "architect", "PUT", "/code/dot-paths", { body: { added: [".circleci/"] } });
    expect(put.status).toBe(200);
    // The page is for people.manage or hub.admin: this person holds hub.admin and, in the project, no people.manage.
    const hash = { N: 1024, r: 8, p: 1 };
    writeUsers(usersPath(server.root), [
      { name: "architect", role: "architect", password: hashPassword(testPassword("architect"), hash) },
      { name: "hubkeeper", role: "viewer", hub: ["hub.admin"], password: hashPassword(testPassword("hubkeeper"), hash) },
    ]);
    await page.reload();
    await signIn(page, "hubkeeper");
    await page.goto(rolesTab(server));
    await expect(page.getByTestId("roles-readonly")).toContainText("Someone who manages people in this project can change them.");
    const section = page.getByTestId("dot-paths");
    await expect(page.getByTestId("dot-path-.circleci/")).toBeVisible();
    await expect(section).toContainText("Someone who manages people in this project can change these.");
    await expect(section.getByRole("button")).toHaveCount(0);
    await expect(section.getByRole("textbox")).toHaveCount(0);
    const refused = await callAs(server, "hubkeeper", "PUT", "/code/dot-paths", { body: { added: [] } });
    expect(refused.status).toBe(403);
    expect(refused.json.detail).toContain("people.manage");
  });
});
