/** Browser tests of backtracking: from stage 8 of the demo's statement job back to the recent change that caused it. */

import { readDemoHistory, writeDemoHistory } from "../../src/demo/demoHistory.js";
import { DEMO_DIR } from "../../src/core/project.js";
import { expect, openDiagram, test } from "./fixtures.js";

test("backtrack from a pipeline stage: the steps, a field's values, recent code and model changes", async ({ page, server }) => {
  writeDemoHistory(server.root, readDemoHistory(DEMO_DIR)!);
  await page.reload();
  await openDiagram(page, "connector-mainframe-banking-system--statement-store");
  await page.getByTestId("pd-backtrack-7").click();
  const bt = page.getByTestId("backtrack");
  await expect(bt).toBeVisible();
  await expect(bt).toContainText("stage 8 of 10");

  // The window is 7 days by default; the steps changed inside it stand out.
  await expect(page.getByTestId("backtrack-days")).toHaveValue("7");
  await expect(bt).toContainText("last 7 days");
  await expect(page.getByTestId("backtrack-suspects")).toContainText("5. Convert currency");
  await expect(page.getByTestId("backtrack-suspects")).toContainText("7. Apply fees and interest");
  await expect(page.getByTestId("backtrack-step-5")).toHaveClass(/recent/);
  await expect(page.getByTestId("backtrack-step-6")).not.toHaveClass(/recent/);

  // Follow the closing balance back: it appears at stage 6 and changes at stage 7.
  await page.getByTestId("backtrack-detail").getByRole("button", { name: "closingBalance", exact: true }).click();
  const field = page.getByTestId("backtrack-field");
  await expect(field.locator("tr.appears")).toContainText("Calculate balances");
  await expect(field.locator("tr.changed")).toContainText("Apply fees and interest");

  // Stage 5: the commit two days ago and the functions it changed.
  await page.getByTestId("backtrack-step-5").click();
  const detail = page.getByTestId("backtrack-detail");
  await expect(detail).toContainText("Step 5: Convert currency");
  await expect(detail).toContainText("Convert currency: round each converted amount to cents");
  await expect(detail.locator(".chip.changed")).toHaveText(["convert •", "roundCents •"]);
  // Stage 7 was added to the model six days ago.
  await page.getByTestId("backtrack-step-7").click();
  await expect(detail).toContainText('Stage "Apply fees and interest" added');

  // A file opens in the editor on top; Escape closes the editor first, then the backtrack.
  await page.getByTestId("backtrack-step-5").click();
  await detail.getByRole("button", { name: "sample_code/statements/convert_currency.ts" }).click();
  const editor = page.getByTestId("code-editor");
  await expect(editor).toBeVisible();
  expect(await editor.inputValue()).toContain("roundCents");
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(bt).toBeVisible();
  await page.getByTestId("backtrack-close").click();
  await expect(bt).toBeHidden();
});

test("backtrack window: Custom shows a number field and its value is what the request asks for", async ({ page, server }) => {
  writeDemoHistory(server.root, readDemoHistory(DEMO_DIR)!);
  await page.reload();
  await openDiagram(page, "connector-mainframe-banking-system--statement-store");
  const asked: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/backtrack")) asked.push(new URL(r.url()).searchParams.get("days") ?? "");
  });
  await page.getByTestId("pd-backtrack-7").click();
  await expect(page.getByTestId("backtrack")).toContainText("stage 8 of 10");
  expect(asked.at(-1)).toBe("7");
  await page.getByTestId("backtrack-days").selectOption("custom");
  const field = page.getByLabel("Days counted as recent (1 to 365)");
  const before = asked.length;
  await field.fill("30");
  // Typing sends nothing; Enter applies the value, in one request.
  await page.waitForTimeout(300);
  expect(asked.length).toBe(before);
  await field.press("Enter");
  await expect(page.getByTestId("backtrack")).toContainText("Changed in the last 30 days");
  expect(asked.at(-1)).toBe("30");
  expect(asked.length).toBe(before + 1);

  // A value outside 1 to 365 shows a message and keeps the window as it was.
  await field.fill("400");
  await field.press("Enter");
  await expect(page.getByTestId("backtrack-days-error")).toHaveText("Type a whole number of days from 1 to 365.");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await page.waitForTimeout(300);
  expect(asked.length).toBe(before + 1);
  await expect(page.getByTestId("backtrack")).toContainText("Changed in the last 30 days");
});

test("history that git had no time to give is said to be missing, not that nothing changed or that there is no repository", async ({ page }) => {
  // The demo here has no repository; the answer is the one of a repository that is too slow.
  const why = "Git took more than 20 seconds to answer in this repository.";
  await page.route("**/api/backtrack?*", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...(await answer.json()), historyProblem: why } });
  });
  await openDiagram(page, "connector-mainframe-banking-system--statement-store");
  await page.getByTestId("pd-backtrack-7").click();
  const bt = page.getByTestId("backtrack");
  await expect(page.getByTestId("backtrack-history-problem")).toHaveText(`Some history is missing. ${why}`);
  await expect(bt).toContainText("dp cannot say what changed on this path.");
  await expect(page.getByTestId("backtrack-detail")).toContainText("Not known: some history is missing.");
  await expect(bt).not.toContainText("not in a git repository");
  await expect(bt).not.toContainText("Nothing on this path changed");
});
