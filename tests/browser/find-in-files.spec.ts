/** `find` in the BMO chat with no LLM looks in the code folder and the attached files too (Wave 14b): the heading "In files" names its list, a file's chip opens the code viewer at the line (also a second place of the same file), an attached file's chip opens the file, all with the keyboard alone, nothing is sent to an LLM, and with an LLM connected "/find" shows the same. */

import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const RUNBOOK = "payments-runbook.md";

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
    await chip.click();
    const dialog = page.getByTestId("attachment-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("attachment-text")).toContainText("# Payments Service runbook");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(chip).toBeFocused();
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

test.describe("an LLM connected", () => {
  test.use({ bmoFake: { answers: {} } });

  test('"/find" shows the same and asks the LLM nothing', async ({ page, server }) => {
    await openChat(page);
    const result = await run(page, "/find runbook");
    await expect(inFiles(result).locator('[data-cite-to="attachment"]')).toHaveText(RUNBOOK);
    await expect(inFiles(result).locator('[data-cite-to="file"]')).toHaveCount(1);
    expect(server.bmo!.calls).toHaveLength(0);
  });
});
