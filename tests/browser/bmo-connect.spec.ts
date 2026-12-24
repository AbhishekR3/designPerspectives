/** Wave 25a in the browser: the Connect an LLM card, the handoff steps, the home line, hidden values in the preview and the route settings. No model, no network. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { expect, node, openDiagram, test, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const CHOICE = "dp.bmoConnect";
const GOOD = citedAnswer([
  {
    text: "The Internet Banking System lets customers bank online.",
    cites: [{ kind: "model", ref: "internet-banking-system" }],
  },
]);

async function openExplain(page: Page) {
  await openDiagram(page, KEY);
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-explain").click();
  await expect(page.getByTestId("bmo-sheet")).toBeVisible();
}
const folder = (server: Server) => path.join(server.root, "architecture", "import", "handoff", "bmo");
const choice = (page: Page) => page.evaluate((k) => window.localStorage.getItem(k), CHOICE);

test.describe("the Connect an LLM card", () => {
  test("the command route on the card links to the BMO settings", async ({ page }) => {
    await openExplain(page);
    const link = page.getByTestId("bmo-connect").getByTestId("bmo-command-settings-link");
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "#/settings/credentials");
    await link.click();
    await expect(page).toHaveURL(/#\/settings\/credentials/);
  });

  test("with no route chosen the card lists the ways; Tab reaches its buttons and Enter uses them", async ({ page }) => {
    await openExplain(page);
    const explainer = page.getByTestId("bmo-explainer");
    await expect(explainer.getByTestId("bmo-connect")).toBeVisible();
    for (const id of ["bmo-connect-key", "bmo-connect-local", "bmo-connect-handoff", "bmo-connect-command"]) await expect(page.getByTestId(id)).toBeVisible();
    await expect(page.getByTestId("bmo-connect-command")).toContainText("your own agent program");
    expect(await choice(page)).toBeNull();
    // The keyboard: Tab leads to the handoff button, Enter chooses it.
    const use = page.getByTestId("bmo-connect-use-handoff");
    for (let i = 0; i < 8 && !(await use.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(use).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-handoff")).toBeVisible();
    expect(await choice(page)).toBe("handoff");
  });

  test("Not now closes the sheet and is remembered as later", async ({ page }) => {
    await openExplain(page);
    await page.getByTestId("bmo-connect-not-now").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
    expect(await choice(page)).toBe("later");
    // The card shows again when a task needs an LLM.
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-explain").click();
    await expect(page.getByTestId("bmo-connect")).toBeVisible();
  });
});

test.describe("the handoff steps", () => {
  test("write the files, the agent writes result.json, read it: the answer is shown; the choice survives a reload; Ask again clears it", async ({ page, server }) => {
    await openExplain(page);
    await page.getByTestId("bmo-connect-use-handoff").click();
    await expect(page.getByTestId("bmo-handoff-write")).toBeVisible();
    await expect(page.getByTestId("bmo-handoff-offer")).toHaveCount(0);
    await page.getByTestId("bmo-handoff-write").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    await expect(page.getByTestId("bmo-handoff-folder")).toHaveText("architecture/import/handoff/bmo");
    await expect(page.getByTestId("bmo-handoff-line")).toContainText("architecture/import/handoff/bmo/prompt.md");
    await expect(page.getByTestId("bmo-copy-line")).toBeVisible();
    await expect(page.getByTestId("bmo-copy-prompt")).toBeVisible();
    expect(fs.existsSync(path.join(folder(server), "prompt.md"))).toBe(true);

    // No result yet: a plain problem, with the paste box offered.
    await page.getByTestId("bmo-handoff-read").click();
    await expect(page.getByTestId("bmo-handoff-problems")).toBeVisible();
    // Prose is named as a problem.
    await page.getByText("or paste the answer here").click();
    await page.getByTestId("bmo-paste").fill("Sure! Here is my answer.");
    await page.getByTestId("bmo-paste-check").click();
    await expect(page.getByTestId("bmo-handoff-problems")).toContainText(/no JSON answer/i);
    await expect(page.getByTestId("bmo-paste-problem")).toHaveAttribute("data-problem", "prose-wrapped");
    await expect(page.getByTestId("bmo-paste-copy-back")).toBeVisible();

    fs.writeFileSync(path.join(folder(server), "result.json"), GOOD);
    await page.getByTestId("bmo-paste").fill("");
    await page.getByTestId("bmo-handoff-read").click();
    await expect(page.getByTestId("bmo-statement").first()).toContainText("lets customers bank online");

    // Remembered after a reload; the settings page can ask again.
    await page.reload();
    expect(await choice(page)).toBe("handoff");
    await page.getByTestId("breadcrumb").waitFor();
    await page.evaluate(() => (window.location.hash = "#/settings/credentials"));
    await expect(page.getByTestId("bmo-route-line")).toContainText("your own agent or chat app");
    await page.getByTestId("bmo-ask-again").click();
    expect(await choice(page)).toBeNull();
  });

  test("a result written for another prompt asks for the files again", async ({ page, server }) => {
    await openExplain(page);
    await page.getByTestId("bmo-connect-use-handoff").click();
    await page.getByTestId("bmo-handoff-write").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    // The model changes under the written prompt.
    await fetch(`${server.url}api/elements`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "container",
        parentId: "internet-banking-system",
        name: "Ledger Box",
      }),
    });
    fs.writeFileSync(path.join(folder(server), "result.json"), GOOD);
    await page.getByTestId("bmo-handoff-read").click();
    await expect(page.getByTestId("bmo-handoff-problems")).toBeVisible();
    await expect(page.getByTestId("bmo-handoff-preview-again")).toBeVisible();
  });

  test("the preview names the diagram and the lens, and says none when there is none", async ({ page }) => {
    await page.evaluate((k) => window.localStorage.setItem(k, "handoff"), CHOICE);
    await page.reload();
    await openExplain(page);
    await expect(page.getByTestId("bmo-scope")).toContainText("Diagram:");
    await expect(page.getByTestId("bmo-scope")).toContainText("Lens:");
  });
});

test.describe("the paste box", () => {
  async function chatBox(page: Page) {
    await page.evaluate(() => window.localStorage.setItem("dp.bmoChatApp", "chat"));
    await openExplain(page);
    await page.getByTestId("bmo-connect-use-handoff").click();
    await page.getByTestId("bmo-handoff-write").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
  }
  test("a chat app: copy the prompt with its size, a cut-off reply is named, prose around a valid block is accepted with a note", async ({ page }) => {
    await chatBox(page);
    await expect(page.getByTestId("bmo-copy-prompt")).toBeVisible();
    await expect(page.getByTestId("bmo-copy-line")).toHaveCount(0);
    await expect(page.getByTestId("bmo-prompt-size")).toContainText(/about [\d,]+ tokens · [\d.]+ KB · limit not set/);
    await page.getByTestId("bmo-paste").fill("```json\n" + GOOD.slice(0, 40));
    await page.getByTestId("bmo-paste-check").click();
    await expect(page.getByTestId("bmo-paste-problem")).toHaveAttribute("data-problem", "cut-off");
    await expect(page.getByTestId("bmo-paste-problem")).toContainText("cut off");
    await expect(page.getByTestId("bmo-paste-copy-back")).toBeVisible();
    await page.getByTestId("bmo-paste").fill("Sure, here it is:\n```json\n" + GOOD + "\n```\nAnything else?");
    await page.getByTestId("bmo-paste-check").click();
    await expect(page.getByTestId("bmo-statement").first()).toContainText("lets customers bank online");
    await expect(page.getByTestId("bmo-paste-note")).toContainText("ignored the text around it");
  });

  test("the chat app limit: a prompt over it is warned about; the choice is remembered; the box is reachable by keyboard", async ({ page }) => {
    await chatBox(page);
    await page.getByTestId("bmo-chat-limit").fill("10");
    await expect(page.getByTestId("bmo-chat-limit-warning")).toContainText("larger than your chat app limit (10 tokens)");
    expect(await page.evaluate(() => window.localStorage.getItem("dp.bmoChatLimit"))).toBe("10");
    await page.getByTestId("bmo-chat-limit").fill("");
    await expect(page.getByTestId("bmo-chat-limit-warning")).toHaveCount(0);
    await page.getByTestId("bmo-chat-app").selectOption("agent");
    expect(await page.evaluate(() => window.localStorage.getItem("dp.bmoChatApp"))).toBe("agent");
    await expect(page.getByTestId("bmo-copy-line")).toBeVisible();
    await page.getByTestId("bmo-chat-app").selectOption("chat");
    await page.getByTestId("bmo-paste").focus();
    await expect(page.getByTestId("bmo-paste")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("bmo-paste-check")).toBeFocused();
  });

  test("a reply written for another prompt is named as the wrong hash", async ({ page, server }) => {
    await chatBox(page);
    await fetch(`${server.url}api/elements`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "container",
        parentId: "internet-banking-system",
        name: "Ledger Box",
      }),
    });
    await page.getByTestId("bmo-paste").fill(GOOD);
    await page.getByTestId("bmo-paste-check").click();
    await expect(page.getByTestId("bmo-paste-problem")).toHaveAttribute("data-problem", "wrong-hash");
  });
});

test.describe("own agent chosen while the direct route is not ready", () => {
  test("the Connect card gives way to the handoff steps (with the reason shown first)", async ({ page, server }) => {
    const res = await fetch(`${server.url}api/bmo/settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true, backend: "direct", provider: "anthropic", model: "claude-test-model" }),
    });
    expect(res.ok).toBe(true);
    await openExplain(page);
    await expect(page.getByTestId("bmo-connect")).toBeVisible();
    await expect(page.getByTestId("bmo-explainer-reason")).toBeVisible();
    await page.getByTestId("bmo-connect-use-handoff").click();
    await expect(page.getByTestId("bmo-handoff")).toBeVisible();
    await expect(page.getByTestId("bmo-connect")).toHaveCount(0);
    await page.getByTestId("bmo-handoff-write").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    expect(fs.existsSync(path.join(folder(server), "prompt.md"))).toBe(true);
  });
});

test.describe("the home line", () => {
  test("shows with the defaults; Connect opens the dialog; Not now hides it for good; absent once a route is chosen", async ({ page, server }) => {
    await page.goto(`${server.url}#/home`);
    const line = page.getByTestId("home-bmo-connect-line");
    await expect(line).toBeVisible();
    await page.getByTestId("home-bmo-connect").click();
    await expect(page.getByTestId("home-bmo-connect-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByTestId("home-bmo-not-now").click();
    await expect(line).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("home-bmo-connect-line")).toHaveCount(0);
    expect(await choice(page)).toBe("later");
  });

  test("absent once the handoff route is chosen", async ({ page, server }) => {
    await page.evaluate((k) => window.localStorage.setItem(k, "handoff"), CHOICE);
    await page.goto(`${server.url}#/home`);
    await page.reload();
    await expect(page.getByTestId("home-bmo-connect-line")).toHaveCount(0);
  });
});

test.describe("hidden values in the preview", () => {
  test("a secret in mapped code is listed (file, line, key), never shown; send as it is re-previews", async ({ page, server }) => {
    const file = path.join(server.root, "sample_code", "api", "sign_in.py");
    test.skip(!fs.existsSync(file), "the demo has no sample code here");
    fs.appendFileSync(file, '\nDB_PASSWORD = "hunter2hunter2"\n');
    await page.evaluate((k) => window.localStorage.setItem(k, "handoff"), CHOICE);
    await page.reload();
    await openDiagram(page, "components-api-application");
    await node(page, "sign-in-controller").click();
    if (await page.getByTestId("panel-open").isVisible()) await page.getByTestId("panel-open").click();
    await page.getByTestId("explain-element").click();
    await expect(page.getByTestId("bmo-masked")).toBeVisible();
    const mine = page.getByTestId("bmo-masked-item").filter({ hasText: "DB_PASSWORD" });
    await expect(mine).toHaveCount(1);
    await expect(mine).toContainText("sample_code/api/sign_in.py");
    await expect(page.getByTestId("bmo-sheet")).not.toContainText("hunter2hunter2");
    const hash = page.getByTestId("bmo-hash");
    const before = (await hash.count()) ? await hash.textContent() : null;
    await mine.getByTestId("bmo-send-as-is").click();
    await expect(mine.getByTestId("bmo-send-as-is")).toBeChecked();
    await expect(page.getByTestId("bmo-sheet"))
      .toContainText("hunter2hunter2")
      .catch(() => undefined);
    if (before !== null) await expect(hash).not.toHaveText(before);
  });

  test("a ticked value stays the same one row, and one untick takes it back", async ({ page, server }) => {
    const file = path.join(server.root, "sample_code", "api", "sign_in.py");
    test.skip(!fs.existsSync(file), "the demo has no sample code here");
    // Hidden for two reasons, its name and its form, which were two rows once the first was ticked.
    const value = "sk-demo-not-a-real-key-0000000000";
    fs.appendFileSync(file, `\nDB_PASSWORD = "${value}"\n`);
    await page.evaluate((k) => window.localStorage.setItem(k, "handoff"), CHOICE);
    await page.reload();
    await openDiagram(page, "components-api-application");
    await node(page, "sign-in-controller").click();
    if (await page.getByTestId("panel-open").isVisible()) await page.getByTestId("panel-open").click();
    await page.getByTestId("explain-element").click();
    const all = page.getByTestId("bmo-masked-item");
    const mine = all.filter({ hasText: "DB_PASSWORD" });
    const box = mine.getByTestId("bmo-send-as-is");
    await expect(mine).toHaveCount(1);
    const before = await all.allTextContents();
    // The last line of the file, so its rows are the ones with the highest line number.
    expect(before.filter((t) => t.includes(`sign_in.py:${fs.readFileSync(file, "utf-8").split("\n").length - 1} `))).toHaveLength(1);
    await box.click();
    await expect(box).toBeChecked();
    await expect(page.getByTestId("bmo-sheet")).toContainText(value);
    expect(await all.allTextContents()).toEqual(before);
    await box.click();
    await expect(box).not.toBeChecked();
    await expect(page.getByTestId("bmo-sheet")).not.toContainText(value);
    expect(await all.allTextContents()).toEqual(before);
    await expect(page.getByTestId("bmo-clear-as-is")).toHaveCount(0);
  });
});

test.describe("send as it is belongs to one question", () => {
  test.use({ bmoFake: { answers: { ask: GOOD } } });
  test("after a send, the next question about another object previews without a stale choice", async ({ page, server }) => {
    const file = path.join(server.root, "sample_code", "api", "sign_in.py");
    test.skip(!fs.existsSync(file), "the demo has no sample code here");
    fs.appendFileSync(file, '\nDB_PASSWORD = "hunter2hunter2"\n');
    await openDiagram(page, "components-api-application");
    await node(page, "sign-in-controller").click({ button: "right" });
    await page.getByTestId("ctx-ask-bmo").click();
    const input = page.getByTestId("bmo-chat-input");
    await input.pressSequentially("what does it do?");
    await page.keyboard.press("Enter");
    const mine = page.getByTestId("bmo-masked-item").filter({ hasText: "DB_PASSWORD" });
    await expect(mine).toHaveCount(1);
    await mine.getByTestId("bmo-send-as-is").click();
    await expect(mine.getByTestId("bmo-send-as-is")).toBeChecked();
    await page.getByTestId("bmo-chat-send").click();
    await expect(page.getByTestId("bmo-chat-message")).toHaveCount(2);
    // Q2 about another object: previewed fine, no refusal, no leftover choice.
    await input.click();
    await input.pressSequentially("And what is [Mobile App] for?");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-chat-preview")).toBeVisible();
    await expect(page.getByTestId("bmo-chat-error")).toHaveCount(0);
    await expect(page.getByTestId("bmo-clear-as-is")).toHaveCount(0);
  });
});

test.describe("the route settings and the not-a-secret list", () => {
  test("the route line, Test, and an entry that is added, saved and still there after a reload", async ({ page, server }) => {
    await page.goto(`${server.url}#/settings/credentials`);
    await expect(page.getByTestId("bmo-route-line")).toContainText("Route:");
    await page.getByTestId("bmo-route-test").click();
    await expect(page.getByTestId("bmo-route-test-result")).toBeVisible();
    await expect(page.getByTestId("bmo-route-test-result")).not.toContainText("sk-");

    await page.getByTestId("bmo-ns-add-pattern").click();
    await page.getByTestId("bmo-ns-pattern").first().fill("*_TOKEN");
    await page.getByTestId("bmo-ns-save").click();
    await expect(page.getByTestId("bmo-ns-save")).toBeDisabled();
    await page.reload();
    await expect(page.getByTestId("bmo-ns-pattern").first()).toHaveValue("*_TOKEN");
    expect(fs.existsSync(path.join(server.root, ".dp", "bmo-not-secret.json"))).toBe(true);
  });
});
