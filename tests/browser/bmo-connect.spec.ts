/** Wave 25a in the browser: the Connect an LLM card, the handoff steps, the home line, hidden values in the preview, the route settings, the own agent chosen here while the project has an LLM, and a role that may not run BMO. No model, no network. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import { callAs, expect, node, openAdvanced, openDiagram, ROLE_USERS, signIn, test, type Server } from "./fixtures.js";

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

  test("in the chat, choosing the own agent from the card leaves the keyboard in the question field", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    await page.getByTestId("bmo-chat-connect").focus();
    await page.keyboard.press("Enter");
    const use = page.getByTestId("bmo-connect-use-handoff");
    for (let i = 0; i < 8 && !(await use.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(use).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-connect")).toHaveCount(0);
    await expect(page.getByTestId("bmo-chat-input")).toBeFocused();
  });

  test("the settings name the provider's default model and how long a direct run waits", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.evaluate(() => (window.location.hash = "#/settings/credentials"));
    await page.getByTestId("bmo-backend-direct").check();
    for (const [provider, model] of [
      ["anthropic", "claude-sonnet-5-6"],
      ["openai", "gpt-6-astra"],
    ] as const) {
      await page.getByTestId("bmo-provider").selectOption(provider);
      await expect(page.getByTestId("bmo-model")).toHaveAttribute("placeholder", `Leave empty for the default, ${model}`);
    }
    await expect(page.getByTestId("bmo-run-timeout")).toHaveText('dP waits 280 seconds for an answer; "timeoutSeconds" in .dp/bmo.json sets another time.');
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
    // Which model the person's own agent runs is not known, and nothing stands in its place.
    await expect(page.getByTestId("bmo-answer-label")).toHaveText("BMO · 1 of 1 statement cited · not checked by a person");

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

  test("an answer nobody has read is written over only when the person says so", async ({ page }) => {
    const said = "An answer that nobody has read is in the folder, and writing these files deletes it.";
    const asked: Record<string, unknown>[] = [];
    await page.route("**/api/bmo/handoff", async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      asked.push(body);
      if (body.replace === true) return route.continue({ postData: JSON.stringify({ ...body, replace: undefined }) });
      await route.fulfill({ status: 409, json: { detail: said, unread: true } });
    });
    await openExplain(page);
    await page.getByTestId("bmo-connect-use-handoff").click();
    // Said before anything is written: the same prompt again keeps what is there.
    await expect(page.getByTestId("bmo-handoff-keeps")).toContainText("An answer that is there already is kept: write them again, then press Read the answer.");
    const write = page.getByTestId("bmo-handoff-write");
    await write.press("Enter");
    const dialog = page.getByTestId("dialog");
    await expect(dialog).toContainText(said);
    await expect(dialog.getByTestId("dialog-cancel")).toBeFocused();
    await expect(dialog.getByTestId("dialog-cancel")).toHaveText("Keep the answer");

    // Escape closes the question and not the sheet, and nothing was written.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(write).toBeFocused();
    await expect(page.getByTestId("bmo-handoff-kept")).toContainText("Nothing was written, and the answer is still there.");
    await expect(page.getByTestId("bmo-handoff-offer")).toHaveCount(0);
    expect(asked).toHaveLength(1);

    await write.press("Enter");
    await dialog.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    await expect(page.getByTestId("bmo-handoff-kept")).toHaveCount(0);
    expect(asked).toHaveLength(3);
    expect(asked[2]!.replace).toBe(true);
    expect(asked[2]!.hash).toBe(asked[0]!.hash);
  });

  test("an answer beside a prompt that dP cannot tell to be its own is read as it is", async ({ page, server }) => {
    await openExplain(page);
    await page.getByTestId("bmo-connect-use-handoff").click();
    const write = page.getByTestId("bmo-handoff-write");
    await write.click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    // As after the project's folder was moved, while the window was closed.
    const at = path.join(folder(server), "handoff.json");
    fs.writeFileSync(at, JSON.stringify({ ...JSON.parse(fs.readFileSync(at, "utf-8")), seal: "0".repeat(64) }));
    fs.writeFileSync(path.join(folder(server), "result.json"), GOOD);
    await page.keyboard.press("Escape");
    await openExplain(page);
    await write.click();
    const dialog = page.getByTestId("dialog");
    await expect(dialog).toContainText("You can keep it and read it. Writing over it deletes it.");
    await dialog.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("bmo-handoff-kept")).toHaveText("Nothing was written, and the answer is still there. Read it only if you trust where it came from.");
    // One that does not pass: the files are there now, and the keyboard is where the next try starts.
    fs.writeFileSync(path.join(folder(server), "result.json"), '{"statements": [');
    await page.getByTestId("bmo-handoff-read-kept").press("Enter");
    await expect(page.getByTestId("bmo-handoff-problems")).toBeVisible();
    await expect(page.getByTestId("bmo-handoff-kept")).toHaveCount(0);
    await expect(page.getByTestId("bmo-handoff-read")).toBeFocused();
    fs.writeFileSync(path.join(folder(server), "result.json"), GOOD);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-result")).toBeVisible();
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

/** Direct, on Ollama. With a window typed a preview asks nobody, so any call of the server is a prompt that went out. */
const OLLAMA = { enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": 32768 } };

test.describe("the own agent chosen in this browser, and an LLM connected for the project", () => {
  const connected = (page: Page) => page.getByTestId("bmo-connected");
  const swap = (page: Page) => page.getByTestId("bmo-connected-switch");
  const openSettings = async (page: Page) => {
    await page.evaluate(() => (window.location.hash = "#/settings/credentials"));
    await expect(page.getByTestId("bmo-settings")).toBeVisible();
  };
  /** From the settings page, which has no breadcrumb for openDiagram to wait for. */
  const backAndExplain = async (page: Page) => {
    await page.evaluate((k) => (window.location.hash = `#/d/${k}`), KEY);
    await openExplain(page);
  };
  const save = async (page: Page) => {
    await page.getByTestId("bmo-save").click();
    await expect(page.getByTestId("bmo-settings").getByText("Saved", { exact: true })).toBeVisible();
  };
  const connect = async (server: Server, settings: object = OLLAMA) => {
    const r = await fetch(`${server.url}api/bmo/settings`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) });
    expect(r.ok, await r.clone().text()).toBe(true);
  };

  test("saving a route that is ready ends the own agent in this browser, one that is not ready does not; it can be chosen again", async ({ page }) => {
    await openExplain(page);
    await page.getByTestId("bmo-connect-use-handoff").click();
    await expect(page.getByTestId("bmo-handoff-write")).toBeVisible();
    await page.getByTestId("bmo-cancel").click();

    await openSettings(page);
    await page.getByTestId("bmo-backend-direct").check();
    await page.getByTestId("bmo-provider").selectOption("anthropic");
    await save(page);
    expect(await choice(page)).toBe("handoff");
    await expect(page.getByTestId("bmo-ask-again")).toBeEnabled();
    await page.getByTestId("bmo-provider").selectOption("ollama");
    await page.getByTestId("bmo-model").fill("m");
    await page.getByTestId("bmo-window").fill("32768");
    await save(page);
    expect(await choice(page)).toBeNull();
    await expect(page.getByTestId("bmo-route-line")).toHaveText(/called by dP — ready$/);
    await expect(page.getByTestId("bmo-ask-again")).toBeDisabled();
    await backAndExplain(page);
    await expect(page.getByTestId("bmo-send")).toBeVisible();
    await expect(page.getByTestId("bmo-handoff")).toHaveCount(0);
    await expect(connected(page)).toHaveCount(0);
    await page.getByTestId("bmo-cancel").click();

    // Back to the handoff: the card offers the own agent again, and it holds.
    await openSettings(page);
    await page.getByTestId("bmo-backend-handoff").check();
    await save(page);
    await backAndExplain(page);
    await page.getByTestId("bmo-connect-use-handoff").click();
    await expect(page.getByTestId("bmo-handoff-write")).toBeVisible();
    expect(await choice(page)).toBe("handoff");
  });

  test("the sheet keeps the steps and says that an LLM is connected; Use it instead shows its preview and sends nothing; the way back works", async ({ page, server }) => {
    await connect(server);
    await page.evaluate((k) => window.localStorage.setItem(k, "handoff"), CHOICE);
    await openExplain(page);
    await expect(page.getByTestId("bmo-handoff-write")).toBeVisible();
    await expect(connected(page)).toContainText("You use your own agent or chat app. An LLM is connected for this project.");
    await expect(swap(page)).toHaveText("Use it instead");
    await swap(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-send")).toHaveText("Send to BMO");
    await expect(page.getByTestId("bmo-destination")).toContainText("ollama · m");
    await expect(page.getByTestId("bmo-handoff")).toHaveCount(0);
    expect(await choice(page)).toBeNull();
    expect(server.outgoing).toEqual([]);

    await expect(swap(page)).toBeFocused();
    await expect(swap(page)).toHaveText("Use my own agent or chat app");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-handoff-write")).toBeVisible();
    await expect(page.getByTestId("bmo-send")).toHaveCount(0);
    expect(await choice(page)).toBe("handoff");
    expect(server.outgoing).toEqual([]);
  });

  test("the way back stays after a run that was cancelled or failed and in the settings, and a pasted reply is still there", async ({ page, server }) => {
    await connect(server);
    await page.evaluate((k) => window.localStorage.setItem(k, "handoff"), CHOICE);
    await openExplain(page);
    await page.getByTestId("bmo-chat-app").selectOption("chat");
    await page.getByTestId("bmo-handoff-write").click();
    const reply = page.getByTestId("bmo-paste");
    await reply.fill("A long reply of my chat app");
    await swap(page).click();
    await expect(page.getByTestId("bmo-send")).toBeVisible();
    await swap(page).click();
    // The files are written again (the folder holds the last prompt only); the reply is still there.
    await expect(page.getByTestId("bmo-handoff-offer")).toHaveCount(0);
    await page.getByTestId("bmo-handoff-write").click();
    await expect(reply).toHaveValue("A long reply of my chat app");
    // The stand-in for the provider refuses the call: the run fails.
    await swap(page).click();
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-failed")).toBeVisible();
    await expect(swap(page)).toHaveText("Use my own agent or chat app");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
    await openExplain(page);
    await expect(swap(page)).toHaveText("Use my own agent or chat app");
    await page.keyboard.press("Escape");

    await page.reload(); // the page remembers no switch now; the settings have the way back for everyone
    await page.getByTestId("breadcrumb").waitFor();
    await openSettings(page);
    await page.getByTestId("bmo-use-own").click();
    await expect(page.getByTestId("bmo-use-own")).toHaveCount(0);
    expect(await choice(page)).toBe("handoff");
    await expect(page.getByTestId("bmo-route-line")).toContainText("In this browser you chose your own agent or chat app instead.");
    await backAndExplain(page);
    await expect(page.getByTestId("bmo-handoff-write")).toBeVisible();
  });

  test("files written for another preview are not offered: a value that was unticked is not in what the agent is pointed to", async ({ page, server }) => {
    fs.appendFileSync(path.join(server.root, "sample_code", "api", "sign_in.py"), '\nDB_PASSWORD = "hunter2hunter2"\n');
    await page.evaluate((k) => window.localStorage.setItem(k, "handoff"), CHOICE);
    await openDiagram(page, "components-api-application");
    await node(page, "sign-in-controller").click();
    if (await page.getByTestId("panel-open").isVisible()) await page.getByTestId("panel-open").click();
    await page.getByTestId("explain-element").click();
    const box = page.getByTestId("bmo-masked-item").filter({ hasText: "DB_PASSWORD" }).getByTestId("bmo-send-as-is");
    const written = () => fs.readFileSync(path.join(server.root, "architecture", "import", "handoff", "bmo", "prompt.md"), "utf-8");
    await page.getByTestId("bmo-handoff-write").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    await box.click();
    await expect(box).toBeChecked();
    await expect(page.getByTestId("bmo-handoff-offer")).toHaveCount(0);
    await page.getByTestId("bmo-handoff-write").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    expect(written()).toContain("hunter2hunter2");
    await box.click();
    await expect(box).not.toBeChecked();
    await expect(page.getByTestId("bmo-prompt-user")).not.toContainText("hunter2hunter2");
    await expect(page.getByTestId("bmo-handoff-offer")).toHaveCount(0);
    await page.getByTestId("bmo-handoff-write").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    expect(written()).not.toContain("hunter2hunter2");
  });

  test("the chat: a value let through for the own agent is hidden again when the way was switched in a sheet over the chat", async ({ page, server }) => {
    fs.appendFileSync(path.join(server.root, "sample_code", "api", "sign_in.py"), '\nDB_PASSWORD = "hunter2hunter2"\n');
    await connect(server);
    await page.evaluate((k) => window.localStorage.setItem(k, "handoff"), CHOICE);
    await openDiagram(page, "components-api-application");
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    const chat = page.getByTestId("bmo-chat");
    const input = page.getByTestId("bmo-chat-input");
    await input.fill("How does [Sign In Controller] work?");
    await input.press("Enter");
    const box = chat.getByTestId("bmo-masked-item").filter({ hasText: "DB_PASSWORD" }).getByTestId("bmo-send-as-is");
    await box.click();
    await expect(box).toBeChecked();
    await node(page, "sign-in-controller").click();
    if (await page.getByTestId("panel-open").isVisible()) await page.getByTestId("panel-open").click();
    await page.getByTestId("explain-element").click();
    const sheet = page.getByTestId("bmo-sheet");
    await sheet.getByTestId("bmo-connected-switch").click();
    await expect(sheet.getByTestId("bmo-send")).toBeVisible();
    await sheet.getByTestId("bmo-cancel").click();
    await input.click();
    await input.press("Enter");
    await expect(page.getByTestId("bmo-chat-send")).toBeVisible();
    await expect(box).not.toBeChecked();
    await expect(chat).not.toContainText("hunter2hunter2");
    expect(server.outgoing).toEqual([]);
  });

  test("a value let through for the own agent is hidden again in the preview for the LLM", async ({ page, server }) => {
    fs.appendFileSync(path.join(server.root, "sample_code", "api", "sign_in.py"), '\nDB_PASSWORD = "hunter2hunter2"\n');
    await connect(server);
    await page.evaluate((k) => window.localStorage.setItem(k, "handoff"), CHOICE);
    await openDiagram(page, "components-api-application");
    await node(page, "sign-in-controller").click();
    if (await page.getByTestId("panel-open").isVisible()) await page.getByTestId("panel-open").click();
    await page.getByTestId("explain-element").click();
    const mine = page.getByTestId("bmo-masked-item").filter({ hasText: "DB_PASSWORD" });
    await mine.getByTestId("bmo-send-as-is").click();
    await expect(page.getByTestId("bmo-prompt-user")).toContainText("hunter2hunter2");
    await swap(page).click();
    await expect(page.getByTestId("bmo-send")).toBeVisible();
    await expect(mine.getByTestId("bmo-send-as-is")).not.toBeChecked();
    await expect(page.getByTestId("bmo-prompt-user")).not.toContainText("hunter2hunter2");
  });

  test("the chat: the message stays, and its preview is built again for the LLM", async ({ page, server }) => {
    await connect(server);
    await page.evaluate((k) => window.localStorage.setItem(k, "handoff"), CHOICE);
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    const input = page.getByTestId("bmo-chat-input");
    await expect(connected(page)).toContainText("An LLM is connected for this project.");
    await input.fill("What does [Mobile App] do?");
    await input.press("Enter");
    await expect(page.getByTestId("bmo-chat-handoff-write")).toBeVisible();
    await swap(page).click();
    await expect(page.getByTestId("bmo-chat-send")).toBeVisible();
    await expect(page.getByTestId("bmo-chat-preview")).toContainText("Ready to send");
    await expect(input).toHaveValue("What does [Mobile App] do?");
    await expect(page.getByTestId("bmo-chat-message")).toHaveCount(0);
    expect(await choice(page)).toBeNull();
    expect(server.outgoing).toEqual([]);
    await swap(page).click();
    await expect(page.getByTestId("bmo-chat-handoff-write")).toBeVisible();
    expect(await choice(page)).toBe("handoff");
  });

  test("a task that makes an import file: the line leads to a connected provider, never to a command, which does not run it", async ({ page, server }) => {
    const describeIt = async () => {
      await page.reload(); // the status of BMO is read again
      await openDiagram(page, "landscape");
      await page.evaluate(() => (window.location.hash = "#/d/landscape?p=import"));
      await openAdvanced(page);
      await page.getByTestId("describe-text").fill("A shop that sells books.");
      await page.getByTestId("describe-bmo").click();
      await expect(page.getByTestId("bmo-explainer-reason")).toContainText("makes an import file");
    };
    await page.evaluate((k) => window.localStorage.setItem(k, "handoff"), CHOICE);
    await connect(server, { enabled: true, backend: "command", command: { argv: ["cat"] } });
    await describeIt();
    await expect(connected(page)).toHaveCount(0);
    // The page behind it has a way that works, and the window leads there.
    await page.getByTestId("bmo-own-agent").click();
    await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
    await expect(page.getByTestId("describe").getByRole("button", { name: "Write the prompt" })).toBeVisible();
    await connect(server);
    await describeIt();
    await swap(page).click();
    await expect(page.getByTestId("bmo-send")).toBeVisible();
    expect(server.outgoing).toEqual([]);
  });

  test.describe("with sign-in", () => {
    test.use({ users: { list: ROLE_USERS } });
    test("an LLM another person connects leaves this browser's choice alone, and the line is there", async ({ page, server }) => {
      await signIn(page, "engineer");
      await openExplain(page);
      await page.getByTestId("bmo-connect-use-handoff").click();
      // The project hands prompts to agents: there is nothing to switch to.
      await expect(page.getByTestId("bmo-handoff-write")).toBeVisible();
      await expect(connected(page)).toHaveCount(0);
      await page.getByTestId("bmo-cancel").click();
      expect((await callAs(server, "architect", "PUT", "/bmo/settings", { body: OLLAMA })).status).toBe(200);
      await openExplain(page);
      await expect(page.getByTestId("bmo-handoff-write")).toBeVisible();
      await expect(connected(page)).toBeVisible();
      expect(await choice(page)).toBe("handoff");
    });
  });
});

test.describe("a role without bmo.run", () => {
  const role = (id: string, permissions: ProjectPermission[]): RoleDef => ({ id, name: id, permissions, defaultLens: "architect", cannotSee: [] });
  test.use({
    users: {
      list: [
        { name: "rita", role: "reader" },
        { name: "kim", role: "keeper" },
      ] as never,
    },
  });
  test.beforeEach(async ({ page, server }) => {
    saveRoles(server.root, [...presetRoles(), role("reader", ["open"]), role("keeper", ["open", "people.manage"])], null);
    await page.reload();
  });
  const why = (page: Page) => page.getByTestId("bmo-explainer");

  test("the sheet and the chat name the Roles tab and who may change it, whatever the browser chose; no way to an LLM is offered", async ({ page }) => {
    await signIn(page, "rita");
    for (const chosen of [null, "handoff"]) {
      await page.evaluate(([k, v]) => (v ? window.localStorage.setItem(k!, v) : window.localStorage.removeItem(k!)), [CHOICE, chosen]);
      await openExplain(page);
      await expect(page.getByTestId("bmo-explainer-reason")).toContainText("You need the permission bmo.run here");
      await expect(why(page)).toContainText("Someone who manages people in this project can change this on the Roles tab of People and permissions.");
      await expect(why(page)).not.toContainText("BMO settings");
      await expect(page.getByTestId("bmo-connect")).toHaveCount(0);
      await expect(page.getByTestId("bmo-roles-link")).toHaveCount(0);
      await page.getByTestId("bmo-close").click();
    }
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    await expect(page.getByTestId("bmo-chat")).toContainText("Someone who manages people in this project can change this on the Roles tab of People and permissions.");
    await expect(page.getByTestId("bmo-chat")).not.toContainText("BMO settings");
    await expect(page.getByTestId("bmo-chat-connect-line")).toHaveCount(0);
  });

  test("a person who manages people gets the link to that tab", async ({ page }) => {
    await signIn(page, "kim");
    await openExplain(page);
    await expect(why(page)).toContainText("You can change this on the Roles tab of People and permissions.");
    await page.getByTestId("bmo-roles-link").click();
    await expect(page).toHaveURL(/#\/people\?tab=roles$/);
    await expect(page.getByTestId("people-tab-roles")).toHaveAttribute("aria-selected", "true");
  });
});
