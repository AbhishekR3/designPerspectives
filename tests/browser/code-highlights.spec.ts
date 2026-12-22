/** Code highlights in backtracking (Wave 5b, COD-04): a step's files whole with their pinned, changed and used-by-another-step lines named in words, moving between them, pinning from there by mouse and by keyboard, a read-only server, a long file that keeps only the lines in view, and a draft's planned lines. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { readDemoHistory, writeDemoHistory } from "../../src/demo/demoHistory.js";
import { DEMO_DIR } from "../../src/core/project.js";
import { expect, openDiagram, test, type Server } from "./fixtures.js";

const CONNECTOR = "connector-mainframe-banking-system--statement-store";
const FILE = "sample_code/statements/convert_currency.ts";
const OTHER = "sample_code/statements/types.ts";
const OWNER = "currency-converter";

async function keyCodeNames(server: Server): Promise<string[]> {
  const state = await (await fetch(server.url + "api/state")).json();
  const keyCode: { path: string; name?: string }[] = state.elements.find((e: { id: string }) => e.id === OWNER).keyCode;
  return keyCode.map((k) => k.name ?? k.path);
}

/** Backtrack from stage 8 on the connector that is open, and choose step 5 (Convert currency). */
async function backtrackToStep5(page: Page): Promise<void> {
  await page.getByTestId("pd-backtrack-7").click();
  await expect(page.getByTestId("backtrack")).toContainText("stage 8 of 10");
  await page.getByTestId("backtrack-step-5").click();
  await expect(page.getByTestId("backtrack-detail")).toContainText("Step 5: Convert currency");
}

async function openStep5(page: Page): Promise<void> {
  await openDiagram(page, CONNECTOR);
  await backtrackToStep5(page);
}

const fileView = (page: Page, file = FILE): Locator => page.getByTestId("backtrack-file").filter({ hasText: file });
const line = (view: Locator, n: number): Locator => view.locator(`.bt-line[data-line="${n}"]`);

/** Press Tab (or Shift+Tab) until `target` has the keyboard. */
async function tabTo(page: Page, target: Locator, key = "Tab"): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press(key);
  }
  throw new Error(`${key} never reached the control`);
}

test.describe("on the demo with its history", () => {
  test.beforeEach(async ({ page, server }) => {
    writeDemoHistory(server.root, readDemoHistory(DEMO_DIR)!);
    await page.reload();
  });

  test("the step's first file with a highlight is open, its gutter says why in words, and Next, Previous and a function chip move", async ({ page }) => {
    await openStep5(page);
    const view = fileView(page);
    await expect(view.getByTestId("bt-code-toggle")).toHaveAttribute("aria-expanded", "true");
    await expect(fileView(page, OTHER).getByTestId("bt-code-toggle")).toHaveAttribute("aria-expanded", "false");
    await expect(view.getByRole("region", { name: "convert_currency.ts, 21 lines" })).toBeVisible();

    await expect(line(view, 7).locator(".bt-words")).toHaveText("Pinned");
    await expect(line(view, 10).locator(".bt-words")).toHaveText("Changed");
    await expect(line(view, 19).locator(".bt-words")).toHaveText("Pinned · Changed");
    await expect(line(view, 8).locator(".bt-words")).toHaveText("");
    await expect(line(view, 10).locator("code")).toContainText("Round each converted amount to cents");

    await expect(view.getByTestId("bt-code-summary")).toHaveText("2 changed parts, 2 pinned");
    const at = view.getByTestId("bt-code-position");
    await expect(at).toHaveText("1 of 4: Pinned, lines 7 to 13");
    await view.getByTestId("bt-code-next").click();
    await expect(at).toHaveText("2 of 4: Changed, lines 10 to 11");
    await view.getByTestId("bt-code-next").click();
    await expect(at).toHaveText("3 of 4: Pinned, lines 19 to 21");
    await view.getByTestId("bt-code-next").click();
    await expect(at).toHaveText("4 of 4: Changed, lines 19 to 21");
    await view.getByTestId("bt-code-next").click();
    await expect(at).toHaveText("1 of 4: Pinned, lines 7 to 13");
    await view.getByTestId("bt-code-previous").click();
    await expect(at).toHaveText("4 of 4: Changed, lines 19 to 21");

    // A chip goes to its function: the code has the keyboard and the pin button is about that function.
    await view.locator(".chip", { hasText: "convertAll" }).click();
    await expect(view.getByTestId("bt-code-lines")).toBeFocused();
    await expect(line(view, 15)).toBeInViewport();
    await expect(view.getByTestId("bt-pin-name")).toHaveText("Pin convertAll as key code");

    // A closed file opens with its button and says it has nothing to mark.
    const other = fileView(page, OTHER);
    await expect(other.getByTestId("bt-code-summary")).toHaveText("no highlights");
    await other.getByTestId("bt-code-toggle").click();
    await expect(other.getByTestId("bt-code-position")).toHaveText("No highlights");
    await expect(other.getByTestId("bt-code-next")).toBeDisabled();
  });

  test("unpinning a function takes its highlight away and pinning it brings it back; the key code follows and undo works", async ({ page, server }) => {
    await openStep5(page);
    const view = fileView(page);
    const pin = view.getByTestId("bt-pin-name");
    await expect(pin).toHaveText("Unpin convert");
    await pin.click();
    await expect(view.getByTestId("bt-pin-said")).toHaveText("Unpinned convert and its note.");
    await expect(view.getByTestId("bt-code-summary")).toHaveText("2 changed parts, 1 pinned");
    await expect(line(view, 7).locator(".bt-words")).toHaveText("");
    await expect.poll(() => keyCodeNames(server)).toEqual(["roundCents"]);

    // The button stays about the name it unpinned, though that name's highlight is gone.
    await expect(pin).toHaveText("Pin convert as key code");
    await view.getByRole("button", { name: "convert, changed recently", exact: true }).click();
    await expect(pin).toHaveText("Pin convert as key code");
    await pin.click();
    await expect(view.getByTestId("bt-pin-said")).toHaveText("Pinned convert.");
    await expect(view.getByTestId("bt-code-summary")).toHaveText("2 changed parts, 2 pinned");
    await expect(line(view, 7).locator(".bt-words")).toHaveText("Pinned");
    await expect.poll(() => keyCodeNames(server)).toEqual(["roundCents", "convert"]);

    // Both changes are undo steps of the model: the toolbar's Undo, reached after closing the backtrack.
    await page.getByTestId("backtrack-close").click();
    await page.getByTestId("undo").click();
    await expect.poll(() => keyCodeNames(server)).toEqual(["roundCents"]);
    await page.getByTestId("undo").click();
    await expect.poll(() => keyCodeNames(server)).toEqual(["convert", "roundCents"]);
    await openStep5(page);
    await expect(view.getByTestId("bt-code-summary")).toHaveText("2 changed parts, 2 pinned");
    await expect(line(view, 7).locator(".bt-words")).toHaveText("Pinned");
  });

  test("in the open view Ctrl/Cmd+Z brings an unpinned function and its note back, and redo takes them again", async ({ page, server }) => {
    const note = async () => {
      const state = await (await fetch(server.url + "api/state")).json();
      const keyCode: { name?: string; note?: string }[] = state.elements.find((e: { id: string }) => e.id === OWNER).keyCode;
      return keyCode.find((k) => k.name === "convert")?.note;
    };
    const before = await note();
    expect(before).toBeTruthy();
    await openStep5(page);
    const view = fileView(page);
    const pin = view.getByTestId("bt-pin-name");
    await expect(pin).toHaveAttribute("title", "Unpin convert. Its note goes too; undo brings both back.");
    await pin.click();
    await expect(view.getByTestId("bt-pin-said")).toHaveText("Unpinned convert and its note.");
    await expect.poll(() => keyCodeNames(server)).toEqual(["roundCents"]);

    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => keyCodeNames(server)).toEqual(["convert", "roundCents"]);
    expect(await note()).toBe(before);
    await expect(line(view, 7).locator(".bt-words")).toHaveText("Pinned");
    // The pin is back, so the words about unpinning it are gone.
    await expect(view.getByTestId("bt-pin-said")).toHaveText("");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(() => keyCodeNames(server)).toEqual(["roundCents"]);
    await expect(page.getByTestId("backtrack")).toBeVisible();

    // A dialog above the view (the file) keeps undo off.
    await view.getByRole("button", { name: FILE }).click();
    await expect(page.getByTestId("code-editor")).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).last().focus();
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(500);
    expect(await keyCodeNames(server)).toEqual(["roundCents"]);
  });

  test("by keyboard alone: from the step to a pinned function, unpin it and pin it again", async ({ page, server }) => {
    await openDiagram(page, CONNECTOR);
    const backtrack = page.getByTestId("pd-backtrack-7");
    await expect(backtrack).toBeVisible();
    await tabTo(page, backtrack);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("backtrack")).toContainText("stage 8 of 10");
    await tabTo(page, page.getByTestId("backtrack-step-5"));
    await page.keyboard.press("Enter");
    const view = fileView(page);
    await expect(view.getByTestId("bt-code-toggle")).toHaveAttribute("aria-expanded", "true");

    await tabTo(page, view.locator(".chip", { hasText: "roundCents" }));
    await page.keyboard.press("Enter");
    await expect(view.getByTestId("bt-code-lines")).toBeFocused();
    await expect(line(view, 19)).toBeInViewport();

    const pin = view.getByTestId("bt-pin-name");
    await expect(pin).toHaveText("Unpin roundCents");
    await tabTo(page, pin, "Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(pin).toHaveText("Pin roundCents as key code");
    // The keyboard stays on the button while the change is saved and the step is read again.
    await expect(pin).toBeFocused();
    await expect(pin).not.toHaveAttribute("aria-disabled", "true");
    await expect.poll(() => keyCodeNames(server)).toEqual(["convert"]);
    await page.keyboard.press("Enter");
    await expect(pin).toHaveText("Unpin roundCents");
    await expect(pin).toBeFocused();
    await expect.poll(() => keyCodeNames(server)).toEqual(["convert", "roundCents"]);
  });

  test("in a flow, the functions another step uses say which steps, one and several, and Next moves between them", async ({ page }) => {
    await openDiagram(page, "flow-make-a-payment");
    // Backtracking from the last step: the steps that use a function may come after the one looked at.
    await page.getByTestId("step-counter").selectOption("15");
    await page.getByTestId("flow-backtrack").click();
    await expect(page.getByTestId("backtrack")).toBeVisible();
    await page.getByTestId("backtrack-step-4").click();

    const orchestrator = fileView(page, "sample_code/payments/orchestrator.ts");
    await expect(orchestrator.getByTestId("bt-code-summary")).toContainText("1 used by another step");
    await expect(line(orchestrator, 11).locator(".bt-words")).toContainText("Used by steps 1 and 3");
    await expect(line(orchestrator, 21)).toHaveClass(/imported/);
    await expect(line(orchestrator, 10)).not.toHaveClass(/imported/);

    const mainframe = fileView(page, "sample_code/payments/mainframe.ts");
    if ((await mainframe.getByTestId("bt-code-toggle").getAttribute("aria-expanded")) === "false") await mainframe.getByTestId("bt-code-toggle").click();
    await expect(mainframe.getByTestId("bt-code-summary")).toHaveText("2 used by another step");
    await expect(line(mainframe, 5).locator(".bt-words")).toHaveText("Used by steps 5 and 7");
    await expect(line(mainframe, 10).locator(".bt-words")).toHaveText("Used by step 13");
    const at = mainframe.getByTestId("bt-code-position");
    await expect(at).toHaveText("1 of 2: Used by steps 5 and 7, lines 5 to 8");
    await mainframe.getByTestId("bt-code-next").click();
    await expect(at).toHaveText("2 of 2: Used by step 13, lines 10 to 13");
    await mainframe.getByTestId("bt-code-previous").click();
    await expect(at).toHaveText("1 of 2: Used by steps 5 and 7, lines 5 to 8");
  });

  test("in a draft with a planned edit of the file, the planned line is marked as changed", async ({ page, server }) => {
    const json = { "Content-Type": "application/json" };
    const d = await (await fetch(server.url + "api/drafts", { method: "POST", headers: json, body: JSON.stringify({ title: "Copy the list" }) })).json();
    const before = fs.readFileSync(path.join(server.root, FILE), "utf-8");
    const planned = before.replace("convert(tx, rates));", "convert(tx, rates)).slice();");
    expect(planned).not.toBe(before);
    const put = await fetch(server.url + "api/code/file", { method: "PUT", headers: { ...json, "X-DP-Model": `draft:${d.id}` }, body: JSON.stringify({ path: FILE, content: planned }) });
    expect(put.status, await put.clone().text()).toBe(200);

    await openDiagram(page, CONNECTOR);
    await page.getByTestId(`draft-${d.id}`).click();
    await expect(page.getByTestId("draft-banner")).toBeVisible();
    // Not openStep5: a new address would leave the draft.
    await backtrackToStep5(page);
    const view = fileView(page);
    // Line 16 is planned in the draft; it joins the lines the recent commit added below it into one changed part.
    await expect(view.getByTestId("bt-code-summary")).toHaveText("2 changed parts, 2 pinned");
    await expect(line(view, 16).locator(".bt-words")).toHaveText("Changed");
    await expect(line(view, 16)).toHaveClass(/changed/);
    await expect(line(view, 16).locator("code")).toContainText(".slice()");

    // The same on main: the planned line is not marked there.
    await page.getByTestId("backtrack-close").click();
    await openStep5(page);
    await expect(page.getByTestId("draft-banner")).toHaveCount(0);
    await expect(fileView(page).getByTestId("bt-code-summary")).toHaveText("2 changed parts, 2 pinned");
    await expect(line(fileView(page), 16).locator(".bt-words")).toHaveText("");
    await expect(line(fileView(page), 16)).not.toHaveClass(/changed/);
  });

  test.describe("read-only server", () => {
    test.use({ readOnly: true });
    test("has the highlights and no pin buttons", async ({ page }) => {
      await openStep5(page);
      const view = fileView(page);
      await expect(view.getByTestId("bt-code-summary")).toHaveText("2 changed parts, 2 pinned");
      await expect(line(view, 19).locator(".bt-words")).toHaveText("Pinned · Changed");
      await view.locator(".chip", { hasText: "roundCents" }).click();
      await expect(view.getByTestId("bt-pin-name")).toHaveCount(0);
      await expect(view.getByTestId("bt-pin-file")).toHaveCount(0);
    });
  });
});

/** A git repository of the project whose one recent commit changes one line of a 5,000-line file. */
function commitLongFile(root: string): void {
  const git = (args: string[], date?: string) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
      cwd: root,
      stdio: "ignore",
      env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) },
    });
  const lines = Array.from({ length: 5000 }, (_, i) => `// filler line ${i + 1}`);
  lines[4899] = "export function lastOne() {}";
  const file = path.join(root, FILE);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  git(["init", "-q"]);
  git(["add", "-A"]);
  git(["commit", "-qm", "A long file"], new Date(Date.now() - 40 * 86_400_000).toISOString());
  lines[3999] = "// the one changed line";
  fs.writeFileSync(file, lines.join("\n") + "\n");
  git(["commit", "-qam", "Change one line"]);
}

test("a file of 5,000 lines opens at its changed line, and only a small part of its lines is in the page", async ({ page, server }) => {
  commitLongFile(server.root);
  await page.reload();
  await openStep5(page);
  const view = fileView(page);
  await expect(view.getByRole("region", { name: "convert_currency.ts, 5000 lines" })).toBeVisible();
  await expect(view.getByTestId("bt-code-position")).toHaveText("1 of 1: Changed, line 4000");
  await expect(line(view, 4000).locator(".bt-words")).toHaveText("Changed");
  // The panel around the code may need scrolling; the code's own box is already at the line.
  await view.getByTestId("bt-code-lines").scrollIntoViewIfNeeded();
  await expect(line(view, 4000)).toBeInViewport();
  await expect(line(view, 1)).toHaveCount(0);
  expect(await view.locator(".bt-line").count()).toBeLessThan(100);

  await view.locator(".chip", { hasText: "lastOne" }).click();
  await expect(line(view, 4900)).toBeInViewport();
  await expect(line(view, 4900).locator("code")).toHaveText("export function lastOne() {}");
  await expect(line(view, 4000)).toHaveCount(0);
  expect(await view.locator(".bt-line").count()).toBeLessThan(100);

  // The scroll height is the whole file's: its last line can be reached by scrolling.
  await view.getByTestId("bt-code-lines").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(line(view, 5000)).toBeInViewport();
  expect(await view.locator(".bt-line").count()).toBeLessThan(100);
});
