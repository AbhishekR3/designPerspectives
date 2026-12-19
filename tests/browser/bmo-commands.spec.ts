/** BMO's commands in the chat without an LLM (find, notes, decisions about) and with one (only a line that starts with /), the help card's search, and picking comment threads in the preview (Wave 2b). */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { callAs, expect, openDiagram, ROLE_USERS, signIn, test } from "./fixtures.js";

const KEY = "containers-internet-banking-system";

async function openChat(page: Page) {
  await openDiagram(page, KEY);
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-ask").click();
  await expect(page.getByTestId("bmo-chat-input")).toBeFocused();
}

async function run(page: Page, line: string, count: number) {
  await page.getByTestId("bmo-chat-input").fill(line);
  await page.getByTestId("bmo-chat-input").press("Enter");
  await expect(page.getByTestId("bmo-command-result")).toHaveCount(count);
}

/** Every call the page makes to the preview or run routes. */
function watchBmoCalls(page: Page): string[] {
  const calls: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/api\/bmo\/(preview|run)/.test(r.url())) calls.push(r.url());
  });
  return calls;
}

async function commandsWork(page: Page, sticky: boolean) {
  await openChat(page);
  await expect(page.getByTestId("bmo-command-hint")).toBeVisible();

  await run(page, "find payments", 1);
  const first = page.getByTestId("bmo-command-result").nth(0);
  await expect(first.getByTestId("bmo-command-line-0")).toBeVisible();
  await expect(first.getByTestId("bmo-computed-note")).toContainText("no LLM");
  await expect(first.getByTestId("bmo-searched-instead")).toHaveCount(0);
  const chips = first.getByTestId("bmo-command-chip");
  expect(await chips.count()).toBeGreaterThan(0);
  const target = await chips.first().getAttribute("data-cite-to");
  await chips.first().click();
  await expect(page.getByTestId("panel")).toBeVisible();
  expect(target).toBeTruthy();

  await run(page, "what talks to the database", 2);
  await expect(page.getByTestId("bmo-command-result").nth(1).getByTestId("bmo-searched-instead")).toContainText("Searched; no LLM is on.");

  await run(page, "decisions about api-application", 3);
  await expect(page.getByTestId("bmo-command-result").nth(2)).toHaveAttribute("data-command", "decisions");
  await expect(page.getByTestId("bmo-command-result").nth(2).getByTestId("bmo-command-line-0")).toBeVisible();

  await run(page, "notes api-application", 4);
  const notes = page.getByTestId("bmo-command-result").nth(3);
  await expect(notes).toHaveAttribute("data-command", "notes");
  if (sticky) await expect(notes).toContainText(/sticky|comment/i);
}

test.describe("chat commands, no LLM connected", () => {
  test.use({ sampleNotes: true });
  test("find, free text searched instead, notes and decisions about", async ({ page }) => {
    await commandsWork(page, true);
  });
});

test.describe("chat commands, LLM use off", () => {
  test("the same, with no preview or run call and no handoff file", async ({ page, server }) => {
    fs.mkdirSync(path.join(server.root, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), JSON.stringify({ enabled: false }));
    const calls = watchBmoCalls(page);
    await commandsWork(page, false);
    await page.getByTestId("bmo-ask-dp").isVisible();
    expect(calls).toEqual([]);
    expect(fs.existsSync(path.join(server.root, "architecture", "import", "handoff"))).toBe(false);
  });
});

test.describe("chat commands, an LLM connected", () => {
  test.use({ bmoFake: { answers: { ask: citedAnswer([{ text: "The API Application.", cites: [{ kind: "model", ref: "api-application" }] }]) } } });

  test("a question that starts with a command word goes to the LLM; a line that starts with / runs the command", async ({ page, server }) => {
    await openChat(page);
    await expect(page.getByTestId("bmo-command-hint")).toContainText("/find WORDS");
    const commandCalls: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/bmo/command")) commandCalls.push(r.url());
    });
    await page.getByTestId("bmo-chat-input").fill("Show me which containers call the payments API");
    await page.getByTestId("bmo-chat-input").press("Enter");
    await expect(page.getByTestId("bmo-chat-preview")).toBeVisible();
    await expect(page.getByTestId("bmo-command-result")).toHaveCount(0);
    expect(commandCalls).toEqual([]);
    expect(server.bmo!.calls).toHaveLength(0);

    await run(page, "/find payments", 1);
    await expect(page.getByTestId("bmo-command-result").nth(0)).toHaveAttribute("data-command", "find");
    await expect(page.getByTestId("bmo-command-result").nth(0).getByTestId("bmo-searched-instead")).toHaveCount(0);
    await run(page, "/decisions about api-application", 2);
    await expect(page.getByTestId("bmo-command-result").nth(1)).toHaveAttribute("data-command", "decisions");
    expect(server.bmo!.calls).toHaveLength(0);
  });
});

test.describe("help card search", () => {
  test("search results show headings and can be reached with the keyboard", async ({ page }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await page.getByTestId("canvas").waitFor();
    await page.keyboard.press("?");
    await expect(page.getByTestId("help-card")).toBeVisible();
    await page.getByTestId("help-search").fill("apply a draft");
    const hit = page.getByTestId("help-result-0");
    await expect(hit).toBeVisible();
    await expect(hit.locator("strong")).not.toHaveText("");
    await page.getByTestId("help-search").press("Tab");
    await expect(hit).toBeFocused();
    await page.getByTestId("help-search").fill("zzzqqqxxyy");
    await expect(page.getByTestId("help-search-empty")).toBeVisible();
  });
});

test.describe("picking comment threads in the preview", () => {
  test.use({ users: { list: ROLE_USERS }, bmoFake: { answers: { explain: citedAnswer([{ text: "It is the system.", cites: [{ kind: "model", ref: "internet-banking-system" }] }]) } } });

  test("ticking a thread builds the preview again with a different hash", async ({ page, server }) => {
    const made = await callAs(server, "viewer", "POST", "/comments", { body: { kind: "comment", target: { type: "diagram", id: KEY }, text: "A viewer remark" } });
    expect(made.status).toBe(200);
    const hashes: string[] = [];
    page.on("response", async (r) => {
      if (r.request().method() === "POST" && r.url().endsWith("/api/bmo/preview")) hashes.push((await r.json()).hash);
    });
    await signIn(page, "architect");
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-explain").click();
    await expect(page.getByTestId("bmo-pick-threads")).toBeVisible();
    await expect.poll(() => hashes.length).toBe(1);
    await page.getByTestId(`bmo-pick-thread-${made.json.id}`).check();
    await expect.poll(() => hashes.length).toBe(2);
    expect(hashes[1]).not.toBe(hashes[0]);
  });
});
