/** Claude Code as BMO's way to an LLM (COD-20) in the browser: connected with one press from the home page, the chat and a sheet, what the page says when it does not work, and the BMO settings. A stand-in program; no account, no network. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { CLAUDE_SIGNED_OUT } from "../../src/shared/claudeWords.js";
import { SIGNED_OUT, standInClaude } from "../unit/claudeFixture.js";
import { expect, openDiagram, ROLE_USERS, signIn, test, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const ANSWER = citedAnswer([{ text: "The Internet Banking System lets customers bank online.", cites: [{ kind: "model", ref: "internet-banking-system" }] }]);

// The server of a test runs in this process, so the program that dP finds is the one named here.
let claude: ReturnType<typeof standInClaude>;
let before: string | undefined;
let scratch: string;
test.beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "dp-claude-e2e-"));
  claude = standInClaude(path.join(scratch, "bin"), { text: [ANSWER], form: JSON.parse(ANSWER) });
  before = process.env.DP_CLAUDE;
  process.env.DP_CLAUDE = claude.program;
});
test.afterEach(() => {
  if (before === undefined) delete process.env.DP_CLAUDE;
  else process.env.DP_CLAUDE = before;
  fs.rmSync(scratch, { recursive: true, force: true });
});

const settingsFile = (server: Server) => path.join(server.root, ".dp", "bmo.json");
const saved = (server: Server) => JSON.parse(fs.readFileSync(settingsFile(server), "utf-8")) as Record<string, unknown>;
const openSettings = async (page: Page, server: Server) => {
  await page.goto(`${server.url}#/settings/credentials?part=bmo`);
  await page.getByTestId("bmo-settings").waitFor();
};
const openExplain = async (page: Page) => {
  await openDiagram(page, KEY);
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-explain").click();
  await expect(page.getByTestId("bmo-sheet")).toBeVisible();
};

test.describe("on this computer", () => {
  test.use({ localAdmin: true });

  test("the home page: the first way on the card, one press by keyboard, and the line is gone", async ({ page, server }) => {
    await page.goto(`${server.url}#/home`);
    await page.getByTestId("home-bmo-connect").click();
    const card = page.getByTestId("home-bmo-connect-dialog");
    await expect(card.locator("li").first()).toContainText("Claude Code on this computer");
    await expect(card.locator("li").first()).toContainText("your own Claude plan");
    const use = page.getByTestId("bmo-connect-use-claude");
    for (let i = 0; i < 8 && !(await use.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(use).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(card).toHaveCount(0);
    await expect(page.getByText("BMO uses Claude Code (Claude Max) now.")).toBeVisible();
    await expect(page.getByTestId("home-bmo-connect-line")).toHaveCount(0);
    // The button that opened the card went with its line: the keyboard is at the heading, not lost.
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    expect(saved(server)).toMatchObject({ enabled: true, backend: "direct", provider: "claude-code" });
    expect(claude.questions()).toHaveLength(1);
  });

  test("a sheet: connected from its card, the preview says who gets the prompt, and the answer comes back", async ({ page }) => {
    await openExplain(page);
    await page.getByTestId("bmo-connect-use-claude").click();
    await expect(page.getByTestId("bmo-connect")).toHaveCount(0);
    await expect(page.getByTestId("bmo-destination")).toContainText("Claude Code");
    await expect(page.getByTestId("bmo-claude-note")).toContainText("sends it to Anthropic with your sign-in");
    await expect(page.getByTestId("bmo-claude-note")).toContainText("e-mail address");
    await expect(page.getByTestId("bmo-direct-note")).toHaveCount(0);
    expect(claude.questions()).toHaveLength(1); // the tiny question alone: a preview sends nothing
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-statement").first()).toContainText("lets customers bank online");
    expect(claude.questions()).toHaveLength(2);
  });

  test("the chat: connected from its card, with the keyboard in the question field", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    await page.getByTestId("bmo-chat-connect").click();
    await page.getByTestId("bmo-connect-use-claude").click();
    await expect(page.getByTestId("bmo-connect")).toHaveCount(0);
    await expect(page.getByTestId("bmo-chat-input")).toBeFocused();
  });

  test("when it does not work the card says why, stays, and nothing was saved; pressing again tries again", async ({ page, server }) => {
    claude.will({ status: SIGNED_OUT });
    await openExplain(page);
    const use = page.getByTestId("bmo-connect-use-claude");
    await use.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-connect-claude-why")).toHaveText(CLAUDE_SIGNED_OUT);
    await expect(use).toBeFocused();
    expect(fs.existsSync(settingsFile(server))).toBe(false);
    claude.will({ text: [ANSWER], form: JSON.parse(ANSWER) });
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-connect")).toHaveCount(0);
    expect(saved(server)).toMatchObject({ provider: "claude-code" });
  });

  test("the settings: the first choice, what was found, a model, and back to another provider", async ({ page, server }) => {
    await openSettings(page, server);
    await page.getByTestId("bmo-backend-claude").check();
    await expect(page.getByTestId("bmo-claude-found")).toHaveText(`Signed in with the Claude Max plan. ${claude.program}, version 2.1.358.`);
    // No key, no address, no window and no price to fill in: none of them is Claude Code's.
    for (const id of ["bmo-provider", "bmo-endpoint", "bmo-credential", "bmo-price-in"]) await expect(page.getByTestId(id), id).toHaveCount(0);
    await page.getByLabel("Model", { exact: true }).selectOption("claude-opus-5-6");
    await page.getByTestId("bmo-save").click();
    await expect(page.getByTestId("bmo-save")).toBeDisabled();
    expect(saved(server)).toMatchObject({ backend: "direct", provider: "claude-code", model: "claude-opus-5-6" });
    await expect(page.getByTestId("bmo-route-line")).toContainText("Claude Code");
    await expect(page.getByTestId("bmo-claude-not-chosen")).toHaveCount(0);
    // Its model is not one of another provider's.
    await page.getByTestId("bmo-backend-direct").check();
    await expect(page.getByTestId("bmo-provider")).not.toHaveValue("claude-code");
    await expect(page.getByTestId("bmo-provider").locator("option[value=claude-code]")).toHaveCount(0);
    await expect(page.getByTestId("bmo-model")).toHaveValue("");
  });

  test("a look at Claude Code and away again leaves the provider that was saved; a price that cannot be saved is said there too", async ({ page, server }) => {
    const ollama = { enabled: true, backend: "direct", provider: "ollama", model: "gemma3:1b" };
    fs.mkdirSync(path.dirname(settingsFile(server)), { recursive: true });
    fs.writeFileSync(settingsFile(server), JSON.stringify(ollama));
    await openSettings(page, server);
    await page.getByTestId("bmo-backend-claude").check();
    await page.getByTestId("bmo-backend-handoff").check();
    await page.getByTestId("bmo-save").click();
    await expect(page.getByTestId("bmo-save")).toBeDisabled();
    expect(saved(server)).toMatchObject({ provider: "ollama", model: "gemma3:1b" });
    expect(saved(server).backend).not.toBe("direct"); // the handoff is what counts when none is named

    fs.writeFileSync(settingsFile(server), JSON.stringify({ ...ollama, pricePerMTok: { input: 1, output: 2 } }));
    await page.reload();
    await page.getByTestId("bmo-price-in").fill("-5");
    await page.getByTestId("bmo-backend-claude").check();
    await page.getByTestId("bmo-save").click();
    await expect(page.getByTestId("bmo-error-other")).toContainText("/pricePerMTok");
    expect(saved(server)).toMatchObject(ollama);
  });

  test("an answer that comes after the card was closed is said, and does not close or move what is open now", async ({ page, server }) => {
    claude.will({ slow: 1500 });
    await page.goto(`${server.url}#/home`);
    const card = page.getByTestId("home-bmo-connect-dialog");
    await page.getByTestId("home-bmo-connect").click();
    await page.getByTestId("bmo-connect-use-claude").click();
    await expect.poll(() => claude.questions().length).toBe(1);
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await page.getByTestId("home-bmo-connect").click();
    const at = card.getByRole("button").last();
    await at.focus();
    await expect(page.getByText("BMO uses Claude Code (Claude Max) now.")).toBeVisible();
    await expect(card).toBeVisible();
    await expect(at).toBeFocused();
    expect(saved(server)).toMatchObject({ provider: "claude-code" });
  });

  test("settings that came with a folder are used only after a yes on this computer", async ({ page, server }) => {
    fs.mkdirSync(path.dirname(settingsFile(server)), { recursive: true });
    fs.writeFileSync(settingsFile(server), JSON.stringify({ enabled: true, backend: "direct", provider: "claude-code" }));
    await openSettings(page, server);
    await expect(page.getByTestId("bmo-claude-not-chosen")).toContainText("Nobody said yes to this claude program");
    await page.getByTestId("bmo-claude-accept").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-claude-not-chosen")).toHaveCount(0);
    await expect(page.getByTestId("bmo-claude-look")).toBeFocused();
    const status = (await (await fetch(`${server.url}api/bmo`)).json()) as { route: string };
    expect(status.route).toBe("direct");
    expect(claude.questions()).toEqual([]);
  });

  test.describe("with more than one account", () => {
    test.use({ users: { list: ROLE_USERS } });
    test("the card says that one person's sign-in is for one person", async ({ page, server }) => {
      await signIn(page, "architect");
      await openExplain(page);
      await page.getByTestId("bmo-connect-use-claude").click();
      await expect(page.getByTestId("bmo-connect-claude-why")).toContainText("the sign-in of one person");
      expect(fs.existsSync(settingsFile(server))).toBe(false);
      expect(claude.calls()).toEqual([]);
    });
  });
});
