/** Credentials page in the browser (SEC-06, SEC-07): values sealed and never shown, Test connection, back up and restore; every outside call goes to a stub. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CredentialStore } from "../../src/core/credentials.js";
import { expect, ROLE_USERS, signIn, test, type Server } from "./fixtures.js";

const VALUE = "sk-ant-api03-FAKEVALUEZQ8Rn4Tj7mPw2Vx5Yc9BdXK9Q7Z";
const NAME = "claude";
const PASS = "a long enough passphrase";

async function openCredentials(page: import("@playwright/test").Page, server: Server) {
  await page.goto(`${server.url}#/settings/credentials`);
  await expect(page.getByTestId("credentials-page")).toBeVisible();
}

async function addCredential(page: import("@playwright/test").Page, name = NAME, value = VALUE) {
  await page.getByTestId("credential-new").click();
  await page.getByTestId("credential-name").fill(name);
  await page.getByTestId("credential-provider").selectOption("anthropic");
  await page.getByTestId("credential-value").fill(value);
  await page.getByTestId("credential-save").click();
  await expect(page.getByTestId(`credential-${name}`)).toBeVisible();
}

/** A folder outside every project and git folder, for a backup file. */
function outsideFolder(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-backup-"));
}

test("adding a credential shows the sealed note and the page never shows any part of the value", async ({ page, server }) => {
  await openCredentials(page, server);
  await expect(page.getByTestId("credentials-sealed")).toContainText("They are sealed: only the account that runs dp can read them.");
  await addCredential(page);
  const body = page.locator("body");
  for (const part of [VALUE, VALUE.slice(-4), VALUE.slice(-8), VALUE.slice(0, 14), "FAKEVALUE", "••••"]) await expect(body, part).not.toContainText(part);
  await expect(page.getByTestId("credentials-key-problem")).toHaveCount(0);
  await expect(page.getByTestId(`credential-${NAME}`)).toContainText("Claude");
  // The value is not in the page's HTML either (not in an attribute, a title or a hidden input).
  expect(await page.content()).not.toContain(VALUE);
  // It is sealed on disk, with a key file made outside the project.
  const raw = fs.readFileSync(path.join(server.root, ".dp", "credentials.json"), "utf-8");
  expect(raw).not.toContain(VALUE);
  expect(raw).not.toContain("last4");
  expect(server.keys.current()).not.toBeNull();
  expect(new CredentialStore(server.root, { keys: server.keys }).get(NAME)).toBe(VALUE);
});

test("Test shows Refused in the row with a Last tested value, and calls only the model list", async ({ page, server }) => {
  await openCredentials(page, server);
  await addCredential(page);
  await expect(page.getByTestId(`credential-${NAME}`)).not.toContainText("Refused");
  await page.getByTestId(`cred-test-${NAME}`).click();
  const row = page.getByTestId(`credential-${NAME}`);
  await expect(row).toContainText("Refused");
  await expect(page.getByTestId(`cred-test-status-${NAME}`)).toContainText("refused");
  await expect(row).toContainText(/ago|now|just|second|minute/i); // a Last tested time next to the result
  expect(server.outgoing).toEqual(["GET https://api.anthropic.com/v1/models"]);
  await expect(page.locator("body")).not.toContainText(VALUE);
  // Stored: a reload still shows it.
  await page.reload();
  await expect(page.getByTestId(`credential-${NAME}`)).toContainText("Refused");
});

test("Test is reachable by keyboard: focus the button and press Enter", async ({ page, server }) => {
  await openCredentials(page, server);
  await addCredential(page);
  await page.getByTestId(`cred-test-${NAME}`).focus();
  await expect(page.getByTestId(`cred-test-${NAME}`)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId(`cred-test-status-${NAME}`)).toContainText("refused");
  expect(server.outgoing).toHaveLength(1);
});

test.describe("an accepted key", () => {
  test.use({ outsideStatus: { status: 200 } });
  test("Test shows Works", async ({ page, server }) => {
    await openCredentials(page, server);
    await addCredential(page);
    await page.getByTestId(`cred-test-${NAME}`).click();
    await expect(page.getByTestId(`credential-${NAME}`)).toContainText("Works");
  });
});

test.describe("a server that cannot be reached", () => {
  test.use({ outsideStatus: { status: 503 } });
  test("Test shows Can't reach", async ({ page, server }) => {
    await openCredentials(page, server);
    await addCredential(page);
    await page.getByTestId(`cred-test-${NAME}`).click();
    await expect(page.getByTestId(`credential-${NAME}`)).toContainText("Can't reach");
  });
});

test("Back up to a path outside any project, then Restore from it: the replace confirm lists the name, and confirming restores", async ({ page, server }) => {
  const folder = outsideFolder();
  const file = path.join(folder, "nested", "credentials.dpbackup");
  try {
    await openCredentials(page, server);
    await addCredential(page);

    await page.getByTestId("cred-backup").click();
    const dialog = page.getByTestId("cred-backup-dialog");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("cred-backup-save")).toBeDisabled();
    await page.getByTestId("cred-backup-to").fill(file);
    await page.getByTestId("cred-backup-pass").fill(PASS);
    await page.getByTestId("cred-backup-again").fill("something else entirely");
    await expect(page.getByTestId("cred-backup-save")).toBeDisabled();
    await page.getByTestId("cred-backup-again").fill(PASS);
    await page.getByTestId("cred-backup-save").click();
    await expect(dialog).toHaveCount(0);
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(file, "utf-8")).not.toContain(VALUE);

    // Change the saved value, so restoring replaces it.
    await page.getByTestId(`rotate-${NAME}`).click();
    await page.getByTestId("rotate-value").fill("sk-ant-a-different-value-after-the-backup");
    await page.getByTestId("rotate-value").press("Enter");
    await expect.poll(() => new CredentialStore(server.root, { keys: server.keys }).get(NAME)).toBe("sk-ant-a-different-value-after-the-backup");

    await page.getByTestId("cred-restore").click();
    await expect(page.getByTestId("cred-restore-dialog")).toBeVisible();
    await page.getByTestId("cred-restore-from").fill(file);
    await page.getByTestId("cred-restore-pass").fill(PASS);
    await page.getByTestId("cred-restore-save").click();
    const confirm = page.getByTestId("dialog");
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText(NAME);
    await expect(confirm).not.toContainText(VALUE);
    await confirm.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("cred-restore-dialog")).toHaveCount(0);
    await expect.poll(() => new CredentialStore(server.root, { keys: server.keys }).get(NAME)).toBe(VALUE);
    await expect(page.locator("body")).not.toContainText(VALUE);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("a backup inside the project is refused with the reason and writes nothing", async ({ page, server }) => {
  await openCredentials(page, server);
  await addCredential(page);
  const inside = path.join(server.root, "creds.dpbackup");
  await page.getByTestId("cred-backup").click();
  await page.getByTestId("cred-backup-to").fill(inside);
  await page.getByTestId("cred-backup-pass").fill(PASS);
  await page.getByTestId("cred-backup-again").fill(PASS);
  await page.getByTestId("cred-backup-save").click();
  await expect(page.getByText(/never committed by accident/).first()).toBeVisible();
  expect(fs.existsSync(inside)).toBe(false);
});

test.describe("people without the permission", () => {
  test.use({ users: { list: ROLE_USERS } });
  for (const who of ["engineer", "viewer"]) {
    test(`${who === "engineer" ? "an" : "a"} ${who} sees no credentials`, async ({ page, server }) => {
      await signIn(page, who);
      await page.evaluate(() => (window.location.hash = "#/settings/credentials"));
      await expect(page.getByTestId("credentials-page")).toHaveCount(0);
      await expect(page.getByText("You cannot see credentials.")).toBeVisible();
      expect(server.outgoing).toEqual([]);
    });
  }
});
