/** Browser tests of the dialog Settings, the export dialog and BMO's settings by keyboard and for a screen reader (Wave 38b): where a link of Settings leaves the focus, that a refusal, a tick and a waiting Download say what they mean, names that hold the words on screen, and a focus ring that stands out on a dimmed button. */

import type { Page } from "@playwright/test";
import { CredentialStore } from "../../src/core/credentials.js";
import { setHubPermissions, usersPath } from "../../src/core/users.js";
import { contrast } from "../../ui/src/colours.js";
import { expect, openDiagram, ROLE_USERS, signIn, test, type Server } from "./fixtures.js";
import { hexOf, listen } from "./saidHelpers.js";

const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });

test.describe("the dialog Settings", () => {
  /** With the keyboard: open Settings and follow one of its links. */
  async function follow(page: Page, link: string): Promise<void> {
    await page.getByTestId("settings-btn").focus();
    await page.keyboard.press("Enter");
    await page.getByTestId(`settings-${link}`).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("settings")).toHaveCount(0);
  }

  test.beforeEach(async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.getByTestId("go-home").click();
    await expect(page.getByTestId("hub-shell")).toBeVisible();
  });

  test("on the pages of the server a link leads the focus to the heading of the page, also from BMO's settings to the top of theirs", async ({ page }) => {
    for (const [link, name] of [
      ["people", "People and permissions"],
      ["credentials", "Credentials"],
      ["bmo", "BMO"],
      ["credentials", "Credentials"],
    ] as const) {
      await follow(page, link);
      await expect(heading(page, name), link).toBeFocused();
      await expect(heading(page, name), link).toBeInViewport();
    }
  });

  test("a link that is refused for unsaved text leaves the focus on the button, and takes it from no other link later", async ({ page }) => {
    await follow(page, "bmo");
    await page.getByTestId("bmo-enabled").uncheck();
    await follow(page, "people");
    // As a person answers: the browser has taken its move back by then.
    await page.waitForTimeout(200);
    await page.getByTestId("dialog-cancel").press("Enter");
    await expect(page.getByTestId("settings-btn")).toBeFocused();
    await expect(heading(page, "Credentials")).toHaveCount(1);
    await page.getByTestId("rail-people").press("Enter");
    await page.getByTestId("dialog-confirm").press("Enter");
    await expect(heading(page, "People and permissions")).toBeVisible();
    await page.waitForTimeout(300);
    await expect(heading(page, "People and permissions")).not.toBeFocused();
  });

  test("each theme is 24 pixels tall to press", async ({ page }) => {
    await page.getByTestId("settings-btn").click();
    for (const theme of ["system", "light", "dark"]) {
      const box = await page.locator("label", { has: page.getByTestId(`theme-${theme}`) }).boundingBox();
      expect(box!.height, theme).toBeGreaterThanOrEqual(24);
    }
  });
});

test.describe("the export dialog", () => {
  test.use({ localAdmin: true });

  /** With the keyboard: the dialog, open. */
  async function openExport(page: Page): Promise<void> {
    await openDiagram(page, "landscape");
    await page.getByTestId("export").focus();
    await page.keyboard.press("Enter");
    await page.getByTestId("export-page-open").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("export-make")).toBeVisible();
  }
  async function make(page: Page): Promise<void> {
    await page.getByTestId("export-make").press("Enter");
    await expect(heading(page, "What you would pass on")).toBeFocused({ timeout: 45_000 });
  }
  /** Two descriptions that look like a key. Each in two pieces: whole, a push of this file would be refused. */
  async function twoSecrets(server: Server): Promise<void> {
    for (const [i, id] of ["web-application", "mobile-app"].entries()) {
      const r = await fetch(`${server.url}api/elements/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: "The key is sk_live_" + `000${i}aB3dE5fG7hJ2` }),
      });
      expect(r.status).toBe(200);
    }
  }

  test("Enter in the field for the version while it is empty: what is missing is said, because the focus does not move", async ({ page }) => {
    await page.route("**/api/state*", async (route) => {
      const r = await route.fetch();
      await route.fulfill({ response: r, json: { ...(await r.json()), git: { branch: "main", refs: ["HEAD", "main"] } } });
    });
    await openExport(page);
    await page.getByTestId("export-version").selectOption({ label: "Other…" });
    const said = await listen(page);
    const field = page.getByTestId("export-typed");
    await field.press("Enter");
    await expect(field).toBeFocused();
    await expect(page.getByTestId("export-refusal")).toBeVisible();
    expect(await said()).toEqual(["Write a branch, a tag or a commit."]);
    // From the button the focus goes to the field, which says it itself: once, and not twice.
    await field.fill("x");
    await field.fill("");
    await page.getByTestId("export-make").press("Enter");
    await expect(field).toBeFocused();
    await expect(field).toHaveAccessibleDescription("Write a branch, a tag or a commit.");
    expect(await said()).toEqual([]);
  });

  test("the field for the role says why it is asked for and that the roles could not be read", async ({ page }) => {
    await page.route("**/api/roles", (route) => route.fulfill({ status: 422, json: { detail: "roles.json cannot be read." } }));
    await page.route("**/api/export", (route) => route.fulfill({ status: 422, json: { detail: "Choose the role that this export is for." } }));
    await openExport(page);
    await page.getByTestId("export-make").press("Enter");
    const role = page.getByTestId("export-role");
    await expect(role).toBeFocused();
    await expect(role).toHaveAccessibleDescription(/^Choose the role that this export is for\. The roles could not be read: roles\.json cannot be read\.$/);
  });

  test("Download says which texts it waits for, and says nothing more once they are ticked", async ({ page, server }) => {
    await twoSecrets(server);
    await openExport(page);
    await make(page);
    const download = page.getByTestId("export-download");
    await expect(download).toHaveAttribute("aria-disabled", "true");
    await expect(download).toHaveAccessibleDescription("2 texts may be secrets");
    for (const n of [0, 1]) await page.getByTestId("export-tick").nth(n).press("Space");
    await expect(download).toHaveAttribute("aria-disabled", "false");
    await expect(download).toHaveAccessibleDescription("");
  });

  test("the focus ring of Download stands out in both themes while the button is dimmed", async ({ page, server }) => {
    await twoSecrets(server);
    await openExport(page);
    await make(page);
    const download = page.getByTestId("export-download");
    await expect(download).toHaveAttribute("aria-disabled", "true");
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      // The way the keyboard comes to it.
      await page.getByTestId("export-back").focus();
      await page.keyboard.press("Tab");
      await expect(download).toBeFocused();
      const seen = await download.evaluate((e) => {
        const rgb = (c: string) => c.match(/\d+/g)!.slice(0, 3).map(Number);
        const { outlineColor, outlineStyle, opacity } = getComputedStyle(e);
        const ground = rgb(getComputedStyle(e.closest(".modal")!).backgroundColor);
        const ring = rgb(outlineColor).map((c, i) => Math.round(c * Number(opacity) + ground[i]! * (1 - Number(opacity))));
        return { style: outlineStyle, ring: `rgb(${ring})`, ground: `rgb(${ground})` };
      });
      expect(seen.style).toBe("solid");
      expect(contrast(hexOf(seen.ring), hexOf(seen.ground))!, colorScheme).toBeGreaterThanOrEqual(3);
    }
  });

  test("in the report the name of each button starts with the words on it", async ({ page, server }) => {
    await twoSecrets(server);
    await openExport(page);
    await make(page);
    const dialog = page.getByRole("dialog");
    for (const button of await dialog.locator(".export-report").getByRole("button").all()) await expect(button).toHaveAccessibleName(new RegExp(`^${await button.innerText()}`));
    await expect(dialog.getByRole("button", { name: "Put it in: The checklist" })).toHaveText("Put it in");
    // Each of the two says of which text it is.
    await expect(dialog.getByRole("button", { name: /^Show it: Description of ./ })).toHaveCount(2);
  });

  test("in the report what can be pressed in a line of text is underlined", async ({ page, server }) => {
    await twoSecrets(server);
    await openExport(page);
    await make(page);
    await expect(page.getByTestId("export-put-in-checklist")).toHaveCSS("text-decoration-line", "underline");
  });
});

test.describe("BMO's settings for a person who does not see the credentials", () => {
  test.use({ users: { list: ROLE_USERS } });

  test.beforeEach(async ({ page, server }) => {
    new CredentialStore(server.root, { keys: server.keys }).add({ name: "claude-of-the-team", provider: "anthropic", value: "value-of-the-team-Q9x" });
    setHubPermissions(usersPath(server.root), "viewer", ["bmo.settings"]);
    await signIn(page, "viewer");
    await page.goto(`${server.url}#/settings/credentials`);
    await expect(heading(page, "BMO settings")).toBeVisible();
    await page.getByTestId("bmo-backend-direct").check();
    await page.getByTestId("bmo-provider").selectOption("anthropic");
  });

  test("the tick for a custom endpoint is answered with where the key goes, in a line that takes no room before", async ({ page }) => {
    const tick = page.getByTestId("bmo-custom-endpoint");
    const row = page.locator("label", { has: tick });
    await expect(row).toBeVisible();
    const key = page.getByRole("group", { name: "Key to use" });
    const gap = async () => (await key.boundingBox())!.y - ((await row.boundingBox())!.y + (await row.boundingBox())!.height);
    expect(Math.round(await gap())).toBe(8);
    const said = await listen(page);
    await tick.press("Space");
    await expect(tick).toBeChecked();
    expect(await said()).toEqual(["The prompts and the key below go to that address."]);
    expect(Math.round(await gap())).toBeGreaterThan(20);
  });

  test("another provider is answered with what becomes of the key", async ({ page }) => {
    const said = await listen(page);
    await page.getByTestId("bmo-provider").selectOption("openai-compatible");
    await expect(page.getByTestId("bmo-credential-kept")).toContainText("No key is set");
    expect((await said()).filter((s) => s.startsWith("No key is set"))).toHaveLength(1);
  });
});
