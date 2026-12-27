/** The code a search finds for a question in BMO's chat (Wave 14b): the preview says that dp searched and lists each part with its lines and the words it was found by, read by keyboard alone; two parts of one file are two rows; a question that finds nothing says so. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { expect, openDiagram, test } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const ZOO = "sample_code/zoo.ts";
/** A function long enough to be a part of its own, with `words` in it. */
const fn = (name: string, words: string): string =>
  `export function ${name}(): void {\n${Array.from({ length: 14 }, (_, i) => `  use(step${i}, value${i}, more${i}, rest${i});\n`).join("")}  // ${words}\n}\n`;
/** The two functions that the question is about, far from each other. */
const TEXT = [fn("first", "The wombat has a quokka."), ...Array.from({ length: 6 }, (_, i) => fn(`between${i}`, "Nothing.")), fn("last", "The quokka has a wombat.")].join("");
const lineOf = (words: string): number => TEXT.slice(0, TEXT.indexOf(words)).split("\n").length;

test.use({ bmoFake: { answers: { ask: citedAnswer([{ text: "The wombat has a quokka.", cites: [{ kind: "file", ref: ZOO, lines: String(lineOf("The wombat has")) }] }]) } } });

/** Moves the focus with this key until it is on `testId` (or inside it): the preview stands above the field of the question. */
async function goTo(page: Page, key: "Tab" | "Shift+Tab", testId: string): Promise<void> {
  for (let i = 0; i < 15; i++) {
    if (await page.evaluate((id) => !!document.activeElement?.closest(`[data-testid="${id}"]`), testId)) return;
    await page.keyboard.press(key);
  }
  throw new Error(`${key} never reached ${testId}`);
}

async function askBmo(page: Page, question: string): Promise<void> {
  await page.getByTestId("bmo-menu").focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("bmo-ask").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("bmo-chat-input")).toBeFocused();
  await page.keyboard.type(question);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("bmo-chat-preview")).toBeVisible();
}

test("a question that names no object: the search and each part it found are in the preview, by keyboard alone, and the answer cites one", async ({ page, server }) => {
  fs.writeFileSync(path.join(server.root, ZOO), TEXT);
  await openDiagram(page, KEY);
  await askBmo(page, "When does the wombat get a quokka?");
  const card = page.getByTestId("bmo-chat-preview");
  await expect(card.getByTestId("bmo-chat-preview-context")).toContainText("No object referred to");
  await expect(card.getByTestId("bmo-chat-preview-search")).toHaveText("dp searched the code for the words of the request and added 2 parts of files.");

  const files = card.getByTestId("bmo-chat-preview-files");
  const rows = files.getByRole("listitem");
  await expect(files.locator("summary")).toContainText("2 file excerpts");
  await expect(rows.first()).toBeHidden();
  await goTo(page, "Shift+Tab", "bmo-chat-preview-files");
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(2);
  const said = await rows.allInnerTexts();
  const spans = said.map((t) => {
    expect(t).toContain(ZOO);
    expect(t).toMatch(/found by search: (?=.*\bwombat\b)(?=.*\bquokka\b)/);
    const [, from, to] = /lines (\d+)-(\d+)/.exec(t)!;
    return [Number(from), Number(to)] as const;
  });
  const holds = (line: number) => spans.filter(([from, to]) => from <= line && line <= to).length;
  expect([holds(lineOf("The wombat has")), holds(lineOf("The quokka has")), holds(lineOf("Nothing."))]).toEqual([1, 1, 0]);

  await goTo(page, "Tab", "bmo-chat-send");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("bmo-chat")).toContainText("The wombat has a quokka.");
  expect(server.bmo!.calls).toHaveLength(1);
  expect(server.bmo!.calls[0]!.user).toContain("The quokka has a wombat.");
});

test("a question that nothing in the code fits says so, and sends no file", async ({ page }) => {
  await openDiagram(page, KEY);
  await askBmo(page, "Zyzzyva qwertzuiop?");
  await expect(page.getByTestId("bmo-chat-preview-search")).toHaveText("dp searched the code for the words of the request and found nothing that fits.");
  await expect(page.getByTestId("bmo-chat-preview")).toContainText("No file excerpts.");
  await expect(page.getByTestId("bmo-chat-preview-files")).toHaveCount(0);
});
