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

  test("a chip of a relationship the open diagram does not draw opens one that does, with the line selected; so does a chip of its thread", async ({ page }) => {
    const line = page.locator(".react-flow__edge.selected");
    const thread = page.getByTestId("thread-c-0de0000003");
    const pick = async (to: string, label: string) => {
      await page.reload();
      await openChat(page);
      await run(page, "find ATM uses Mainframe Banking System", 1);
      await page.locator(`[data-testid="bmo-command-chip"][data-cite-to="${to}"]`).getByText(label, { exact: true }).click();
      await expect(page).toHaveURL(/#\/d\/landscape/);
      await expect(line).toHaveAttribute("data-id", "atm--mainframe-banking-system");
      await expect(page.getByTestId("edge-panel")).toContainText("Mainframe Banking System");
    };
    await pick("object", "ATM → Mainframe Banking System");
    await expect(page.getByTestId("edge-panel")).toContainText("Show 1 resolved"); // only a thread that was asked for opens them
    await expect(thread).toHaveCount(0);
    await pick("comment", "idea by Ana Lima about ATM → Mainframe Banking System");
    await expect(thread).toBeInViewport();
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
  test("a result is reached with the keyboard, opens to its whole section and closes again, one at a time", async ({ page }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await page.getByTestId("canvas").waitFor();
    await page.keyboard.press("?");
    await expect(page.getByTestId("help-card")).toBeVisible();
    const search = page.getByTestId("help-search");
    const hit = (i: number) => page.getByTestId(`help-result-${i}`).getByRole("button");
    const text = page.getByTestId("help-result-text");
    await search.fill("apply a draft");
    await expect(hit(0)).toBeVisible();
    await expect(hit(0).locator("strong")).not.toHaveText("");
    await expect(hit(0)).toHaveAttribute("aria-expanded", "false");
    await expect(text).toHaveCount(0);
    const excerpt = (await hit(0).locator(".help-excerpt").textContent())!;
    await search.press("Tab");
    await expect(hit(0)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(hit(0)).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("help-result-0").getByTestId("help-result-text")).toBeVisible();
    expect((await text.textContent())!.length).toBeGreaterThan(excerpt.length);
    await page.keyboard.press("Space");
    await expect(hit(0)).toHaveAttribute("aria-expanded", "false");
    await expect(text).toHaveCount(0);

    // Opening another one closes the first, and its button stays in sight.
    await hit(0).click();
    await hit(2).click();
    await expect(hit(0)).toHaveAttribute("aria-expanded", "false");
    await expect(text).toHaveCount(1);
    await expect(page.getByTestId("help-result-2").getByTestId("help-result-text")).toBeVisible();
    await expect(hit(2)).toBeInViewport();

    // Another question starts closed again.
    await search.fill("zzzqqqxxyy");
    await expect(page.getByTestId("help-search-empty")).toBeVisible();
    await expect(text).toHaveCount(0);
  });

  test("a table, a code block, emphasis and a link into the repository are readable text, not raw Markdown", async ({ page }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await page.getByTestId("canvas").waitFor();
    await page.keyboard.press("?");
    /** Search, open the result with this heading, and give its text. */
    const openSection = async (query: string, heading: string) => {
      await page.getByTestId("help-search").fill(query);
      const li = page.locator('[data-testid^="help-result-"]', { has: page.getByRole("button").filter({ has: page.locator("strong", { hasText: heading }) }) }).first();
      await li.getByRole("button").click();
      const body = li.getByTestId("help-result-text");
      await expect(body).toBeVisible();
      expect(await body.innerText()).not.toMatch(/\*\*|\]\(|\|\s*-{3}/);
      // Nothing is wider than the card.
      expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      return body;
    };
    const table = await openSection("the pieces draft folder", "The pieces");
    expect(await table.locator("dl dt").count()).toBeGreaterThan(2);
    const code = await openSection("install npm", "Install");
    await expect(code.locator("pre").first()).toBeVisible();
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
