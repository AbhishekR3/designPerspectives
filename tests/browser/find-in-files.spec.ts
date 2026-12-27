/** `find` in the BMO chat with no LLM looks in the code folder and the attached files too (Wave 14b): the heading "In files" names its list, a file's chip opens the code viewer at the line (also a second place of the same file), an attached file's chip opens the file, all with the keyboard alone, nothing is sent to an LLM, and with an LLM connected "/find" shows the same. What the chat does while a search takes its time: it says so, the next line waits, a conversation that was left gets nothing, a failure gives the line back. */

import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { ask, card, heading, nextButton, plan, useWindow } from "./bmoTurnsHelpers.js";
import { expect, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const RUNBOOK = "payments-runbook.md";
const COMMAND = /\/api\/bmo\/command\?/;

/** Open the BMO chat with the keyboard in its input. */
async function openChat(page: Page) {
  await openDiagram(page, KEY);
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-ask").click();
  await expect(page.getByTestId("bmo-chat-input")).toBeFocused();
}

/** Send one line and give its result, the `count`th in the chat. */
async function run(page: Page, line: string, count = 1): Promise<Locator> {
  await page.getByTestId("bmo-chat-input").fill(line);
  await page.getByTestId("bmo-chat-input").press("Enter");
  const results = page.getByTestId("bmo-command-result");
  await expect(results).toHaveCount(count);
  return results.nth(count - 1);
}

/** The list under the heading "In files", found by its accessible name. */
const inFiles = (result: Locator) => result.getByRole("list", { name: "In files", exact: true });

/** Press Tab until `target` has the keyboard. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab never reached the control");
}

/** The line that is selected in the open code viewer, from 1. */
const lineShown = (page: Page) => page.getByTestId("code-editor").evaluate((el: HTMLTextAreaElement) => el.value.slice(0, el.selectionStart).split("\n").length);

/** Every call of the page that would build a prompt or run one. */
function watchBmoCalls(page: Page): string[] {
  const calls: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/api\/bmo\//.test(r.url())) calls.push(r.url());
  });
  return calls;
}

/** Hold the first command, which `end` answers; the ones after it go on. `asked` is the line of each command that left the page. */
async function holdFirst(page: Page, end: (route: Route) => Promise<void> = (route) => route.continue()) {
  const asked: string[] = [];
  let open!: () => void;
  const held = new Promise<void>((r) => (open = r));
  await page.route(COMMAND, async (route) => {
    asked.push(new URL(route.request().url()).searchParams.get("line")!);
    if (asked.length > 1) return route.continue();
    await held;
    await end(route);
  });
  const release = async () => {
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    const answered = page.waitForResponse((r) => COMMAND.test(r.url()) && r.url().includes(encodeURIComponent(asked[0]!)));
    open();
    await answered;
  };
  return { asked, release };
}

const busy = (route: Route) => route.fulfill({ status: 500, json: { detail: "The server is busy." } });

/** The attached file's viewer opens from `chip` outside the chat's log (which reads out what is put into it), and gives the keyboard back to it. */
async function opensOutsideTheLog(page: Page, chip: Locator) {
  await chip.click();
  const dialog = page.getByTestId("attachment-dialog");
  await expect(dialog.getByTestId("attachment-text")).toContainText("# Payments Service runbook");
  await expect(page.getByTestId("bmo-chat-log").getByTestId("attachment-dialog")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(chip).toBeFocused();
}

/** A file of the code folder with two functions, each a piece of its own, that both speak of a zebra: gives the lines they start at. */
function writeZebra(server: Server): number[] {
  const body = (word: string) => Array.from({ length: 30 }, (_, i) => `    ${word}_${i} = "${word} number ${i}"`);
  const lines = ["def stripe_zebra(animal):", ...body("stripe"), "    return animal", "", "", "def feed_zebra(animal):", ...body("meal"), "    return animal", ""];
  fs.writeFileSync(path.join(server.root, "sample_code", "animals.py"), lines.join("\n"));
  return [1, lines.indexOf("def feed_zebra(animal):") + 1];
}

test.describe("no LLM connected", () => {
  test("the files stand in a list of their own under the heading In files; a file's chip opens the code viewer at its line", async ({ page }) => {
    const calls = watchBmoCalls(page);
    await openChat(page);
    const result = await run(page, "find authenticate session");
    await expect(result).toHaveAttribute("data-command", "find");
    await expect(result.getByRole("heading", { name: "In files", exact: true })).toBeVisible();
    await expect(result.getByTestId("bmo-computed-note")).toContainText("no LLM");

    // What the model and the docs hold stands before it, in a list of its own.
    const files = inFiles(result);
    await expect(files.locator('[data-cite-to="object"], [data-cite-to="note"], [data-cite-to="doc"]')).toHaveCount(0);
    const line = files.getByRole("listitem").filter({ hasText: "sample_code/api/sign_in.py" });
    await expect(line).toHaveCount(1);
    await expect(line).toContainText("from .security import authenticate");
    const chip = line.getByTestId("bmo-command-chip");
    await expect(chip).toHaveAttribute("data-cite-to", "file");

    await chip.click();
    await expect(page.getByTestId("code-editor")).toBeVisible();
    await expect(page.getByTestId("code-editor")).toHaveValue(/def sign_in/);
    await waitUntil(async () => (await lineShown(page)) === 3);
    expect(calls).toEqual([]);
  });

  test("two places of one file each open at their own line, one after the other", async ({ page, server }) => {
    const starts = writeZebra(server);
    await openChat(page);
    const result = await run(page, "find zebra");
    const rows = inFiles(result).getByRole("listitem").filter({ hasText: "sample_code/animals.py" });
    await expect(rows).toHaveCount(2);
    for (const start of starts) {
      await rows
        .filter({ hasText: `line ${start} ` })
        .getByTestId("bmo-command-chip")
        .click();
      await expect(page.getByTestId("code-editor")).toBeVisible();
      await waitUntil(async () => (await lineShown(page)) === start);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("code-editor")).toHaveCount(0);
    }
  });

  test("an attached file's chip opens the file as text; Escape closes it and gives the keyboard back to the chip", async ({ page }) => {
    await openChat(page);
    const result = await run(page, "find runbook");
    const line = inFiles(result).getByRole("listitem").filter({ hasText: RUNBOOK });
    await expect(line).toHaveCount(1);
    await expect(line).toContainText("attached file");
    const chip = line.getByTestId("bmo-command-chip");
    await expect(chip).toHaveAttribute("data-cite-to", "attachment");
    await opensOutsideTheLog(page, chip);
    await expect(result).toBeVisible();
  });

  test("with the keyboard alone: from the question to a file at its line, and to an attached file and back", async ({ page }) => {
    await openChat(page);
    await page.keyboard.type("find runbook");
    await page.keyboard.press("Enter");
    const result = page.getByTestId("bmo-command-result");
    await expect(result).toHaveCount(1);
    const files = inFiles(result);

    const attached = files.locator('[data-cite-to="attachment"]');
    await tabTo(page, attached);
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("attachment-dialog");
    await expect(dialog.getByTestId("attachment-text")).toContainText("# Payments Service runbook");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(attached).toBeFocused();

    const file = files.getByRole("listitem").filter({ hasText: "sample_code/payments/mainframe.ts" }).getByTestId("bmo-command-chip");
    await page.keyboard.press("Shift+Tab");
    await expect(file).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("code-editor")).toBeVisible();
    await waitUntil(async () => (await lineShown(page)) === 16);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("code-editor")).toHaveCount(0);
    await expect(file).toBeFocused();
  });

  test("words that stand in no file: the heading is not there", async ({ page }) => {
    await openChat(page);
    const result = await run(page, "find quokkawombat");
    await expect(result.getByTestId("bmo-command-line-0")).toBeVisible();
    await expect(result.getByTestId("bmo-command-head")).toHaveCount(0);
    await expect(result.locator('[data-cite-to="file"], [data-cite-to="attachment"]')).toHaveCount(0);
  });

  test("a file that says something else now is shown as it is now, in the next search", async ({ page, server }) => {
    await openChat(page);
    writeZebra(server);
    await expect(
      inFiles(await run(page, "find zebra"))
        .getByRole("listitem")
        .filter({ hasText: "animals.py" }),
    ).not.toHaveCount(0);
    fs.writeFileSync(path.join(server.root, "sample_code", "animals.py"), "def feed_okapi(animal):\n    return animal\n");
    await expect((await run(page, "find zebra", 2)).locator('[data-cite-to="file"]')).toHaveCount(0);
    await expect(
      inFiles(await run(page, "find okapi", 3))
        .getByRole("listitem")
        .filter({ hasText: "animals.py" }),
    ).toContainText("feed_okapi");
  });
});

test.describe("while a search takes its time", () => {
  const input = (page: Page) => page.getByTestId("bmo-chat-input");
  const searching = (page: Page) => page.getByTestId("bmo-chat-searching");
  const results = (page: Page) => page.getByTestId("bmo-command-result");

  test("after a moment the chat says that it searches; what is typed meanwhile stays, and is sent only when the search is done", async ({ page }) => {
    const { asked, release } = await holdFirst(page);
    await openChat(page);
    // How long after the press the words come, measured in the page.
    await page.evaluate(() => {
      const w = window as unknown as { said?: number };
      let pressed = 0;
      document.addEventListener("click", () => (pressed ||= performance.now()), true);
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="bmo-chat-searching"]')) w.said ??= performance.now() - pressed;
      }).observe(document.body, { childList: true, subtree: true });
    });
    await input(page).fill("find runbook");
    await page.getByTestId("bmo-chat-submit").click();
    // The press on Run leaves the keyboard where the next line is typed.
    await expect(input(page)).toBeFocused();
    await expect(input(page)).toHaveValue("");
    await expect(searching(page)).toHaveText("Searching…");
    expect(await page.evaluate(() => (window as unknown as { said: number }).said)).toBeGreaterThan(200);

    await page.keyboard.type("find authenticate session");
    await expect(page.locator(".bmo-chat-keys")).toContainText("Waiting for the search to finish");
    await expect(page.getByTestId("bmo-chat-submit")).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Enter");
    await release();
    await expect(results(page)).toHaveCount(1);
    await expect(searching(page)).toHaveCount(0);
    await expect(page.locator(".bmo-chat-keys")).not.toContainText("Waiting");
    await expect(input(page)).toHaveValue("find authenticate session");
    expect(asked).toEqual(["find runbook"]);

    await page.keyboard.press("Enter");
    await expect(results(page)).toHaveCount(2);
    expect(asked).toEqual(["find runbook", "find authenticate session"]);
  });

  for (const [what, end] of [
    ["result", undefined],
    ["failure", busy],
  ] as const)
    test(`a new conversation can search at once, and gets nothing of the old one's ${what}`, async ({ page }) => {
      const { release } = await holdFirst(page, end);
      await openChat(page);
      await input(page).fill("find runbook");
      await input(page).press("Enter");
      await expect(searching(page)).toBeVisible();
      await page.getByTestId("bmo-chat-clear").click();
      await expect(searching(page)).toHaveCount(0);
      await run(page, "find authenticate session");
      await release();
      // Time for what a late answer would wrongly do.
      await page.waitForTimeout(400);
      await expect(results(page)).toHaveCount(1);
      await expect(page.getByTestId("bmo-chat-log")).not.toContainText(/runbook/i);
      await expect(input(page)).toHaveValue("");
      await expect(page.getByTestId("bmo-chat-error")).toHaveCount(0);
    });

  test("a command that fails says why and gives its line back, to be sent again", async ({ page }) => {
    const { asked, release } = await holdFirst(page, busy);
    await openChat(page);
    await input(page).fill("find runbook");
    await input(page).press("Enter");
    await expect(input(page)).toHaveValue("");
    await release();
    await expect(page.getByTestId("bmo-chat-error")).toContainText("The server is busy.");
    await expect(input(page)).toHaveValue("find runbook");
    await input(page).press("Enter");
    await expect(results(page)).toHaveCount(1);
    await expect(page.getByTestId("bmo-chat-error")).toHaveCount(0);
    expect(asked).toEqual(["find runbook", "find runbook"]);
  });

  test("what a search left out is a sentence after the list, not one of the files in it", async ({ page }) => {
    const note = "The search was cut: 12 files were not looked through.";
    const file = { text: "src/orders.ts, line 3 — order", chip: { label: "orders.ts:3", target: { to: "file", path: "src/orders.ts", from: 3, to_: 3 } } };
    await page.route(COMMAND, (route) =>
      route.fulfill({ json: { command: "find", query: "order", found: true, lines: [{ text: "In files", head: true }, file, { text: note, note: true }], hits: [] } }),
    );
    await openChat(page);
    const result = await run(page, "find order");
    await expect(result.getByText(note)).toBeVisible();
    await expect(inFiles(result).getByRole("listitem")).toHaveCount(1);
    await expect(result.getByRole("listitem").filter({ hasText: note })).toHaveCount(0);
  });
});

test.describe("an LLM connected", () => {
  // The one answer is about the file that is attached to the Payments Service.
  test.use({ bmoFake: { answers: { ask: () => citedAnswer([{ text: "The runbook says what to do.", cites: [{ kind: "attachment", ref: RUNBOOK }] }]) } } });

  test('"/find" shows the same and asks the LLM nothing', async ({ page, server }) => {
    await openChat(page);
    const result = await run(page, "/find runbook");
    await expect(inFiles(result).locator('[data-cite-to="attachment"]')).toHaveText(RUNBOOK);
    await expect(inFiles(result).locator('[data-cite-to="file"]')).toHaveCount(1);
    expect(server.bmo!.calls).toHaveLength(0);
  });

  test("an attached file that an answer cites opens outside the chat's log too", async ({ page }) => {
    await openChat(page);
    await ask(page, "What does the runbook of [Payments Service] say?");
    await page.getByTestId("bmo-chat-send").click();
    await opensOutsideTheLog(page, page.getByTestId("bmo-chat-message").last().locator('[data-cite-to="attachment"]'));
  });

  test("a command that fails beside a preview leaves the preview and what was typed, and says so in a notice", async ({ page, server }) => {
    useWindow(server, 8192);
    const { release } = await holdFirst(page, busy);
    await openChat(page);
    await plan(page);
    await page.getByTestId("bmo-chat-input").fill("/find runbook");
    await page.getByTestId("bmo-chat-input").press("Enter");
    await expect(page.getByTestId("bmo-chat-searching")).toBeVisible();
    await page.keyboard.type("What about it?");
    await nextButton(page).press("Enter");
    await expect(heading(page)).toBeVisible();
    await release();
    await expect(page.getByTestId("error")).toContainText("The server is busy.");
    await expect(card(page)).toBeVisible();
    await expect(page.getByTestId("bmo-chat-error")).toHaveCount(0);
    await expect(page.getByTestId("bmo-chat-input")).toHaveValue("What about it?");
  });
});
