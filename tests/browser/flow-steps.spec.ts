/** The steps of a flow as a list (Wave 38a): add one in a gap, move one by drag, by keys or by its buttons, keep typed text on its step, follow the shown step, undo one change; read-only. */

import type { Page } from "@playwright/test";
import { api, expect, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const FLOW = "flow-sign-in";
/** The six steps of the sign-in flow of the demo, by their step texts. */
const A = "Submits credentials to";
const B = "Validates credentials using";
const C = "select * from users where username = ?";
const D = "Returns user data to";
const E = "Returns true if the hashed password matches";
const F = "Sends back an authentication token to";

const panel = (page: Page) => page.getByTestId("flow-panel");
const rows = (page: Page) => page.getByTestId("flow-steps").locator(":scope > li");
const stepText = (page: Page, i: number) => rows(page).nth(i).getByRole("textbox", { name: "Step text" });
const onScreen = (page: Page) =>
  rows(page)
    .getByRole("textbox", { name: "Step text" })
    .evaluateAll((all) => all.map((e) => (e as HTMLInputElement).value));
const saved = async (server: Server): Promise<string[]> => (await api(server, "/state")).flows.find((f: any) => f.key === FLOW).steps.map((s: any) => s.description);
/** The list on screen and the model both hold this order. */
async function order(page: Page, server: Server, want: string[]): Promise<void> {
  await waitUntil(async () => JSON.stringify(await saved(server)) === JSON.stringify(want));
  await expect.poll(() => onScreen(page)).toEqual(want);
  // The section below the flow's name is there once, also after a save.
  await expect(page.getByTestId("sec-flow-variant")).toHaveCount(1);
}

async function open(page: Page): Promise<void> {
  await openDiagram(page, FLOW);
  await expect(rows(page)).toHaveCount(6);
}

test("a step is added in a gap and takes the focus; Escape closes the form and gives the focus back; a reply reads as one, in its own direction", async ({ page, server }) => {
  await open(page);
  await expect(page.getByTestId("step-reply-3")).toHaveText("Reply");
  await expect(rows(page).nth(3).getByRole("button", { name: "Database → Security Component: Reads from and writes to" })).toBeVisible();
  await expect(page.getByTestId("step-reply-0")).toHaveCount(0);
  await expect(
    rows(page)
      .nth(0)
      .getByRole("button", { name: /^Single-Page Application → Sign In Controller:/ }),
  ).toBeVisible();

  const gap = panel(page).getByRole("button", { name: "Add a step between 2 and 3" });
  await gap.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("step-filter")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(gap).toBeFocused();
  await expect(panel(page).getByRole("group", { name: "Add a step between 2 and 3" })).toHaveCount(0);
  // The Escape closed the form only: the flow is still shown.
  await expect(panel(page)).toBeVisible();

  await page.keyboard.press("Enter");
  // One relationship matches, and it is not picked until a key or a click picks it.
  await page.keyboard.type("usage events");
  await expect(page.getByTestId("step-select").locator("option:not([hidden])")).toHaveCount(1);
  await expect(page.getByTestId("step-select")).toHaveValue("");
  await expect(page.getByTestId("add-step")).toBeDisabled();
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("add-step")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(7);
  await expect(
    rows(page)
      .nth(2)
      .getByRole("button", { name: /Publishes usage events to/ }),
  ).toBeFocused();
  await order(page, server, [A, B, "", C, D, E, F]);
});

test("Alt+Up and Alt+Down and the buttons move a step, the focus goes with it, the place is said, and undo takes back one move", async ({ page, server }) => {
  await open(page);
  const link = rows(page)
    .nth(0)
    .getByRole("button", { name: /^Single-Page Application/ });
  await link.focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(page.getByTestId("step-moved")).toHaveText("Step moved to place 2 of 6");
  await order(page, server, [B, A, C, D, E, F]);
  await expect(
    rows(page)
      .nth(1)
      .getByRole("button", { name: /^Single-Page Application/ }),
  ).toBeFocused();

  // Two presses in a row, without waiting for the first save: two places further.
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Alt+ArrowDown");
  await expect(page.getByTestId("step-moved")).toHaveText("Step moved to place 4 of 6");
  await order(page, server, [B, C, D, A, E, F]);
  await expect(
    rows(page)
      .nth(3)
      .getByRole("button", { name: /^Single-Page Application/ }),
  ).toBeFocused();

  await page.keyboard.press("Alt+ArrowUp");
  await order(page, server, [B, C, A, D, E, F]);
  await page.keyboard.press("ControlOrMeta+z");
  await order(page, server, [B, C, D, A, E, F]);

  const up = rows(page).nth(3).getByRole("button", { name: "Move up" });
  await up.focus();
  await page.keyboard.press("Enter");
  await order(page, server, [B, C, A, D, E, F]);
  await expect(rows(page).nth(2).getByRole("button", { name: "Move up" })).toBeFocused();
});

test("text typed in a field stays with its step when the step is moved without leaving the field", async ({ page, server }) => {
  await open(page);
  await stepText(page, 1).fill("Checks the password");
  // A press by script: the field still has the focus when the list changes.
  await rows(page)
    .nth(1)
    .getByRole("button", { name: "Move down" })
    .evaluate((b: HTMLElement) => b.click());
  await order(page, server, [A, C, "Checks the password", D, E, F]);
});

test("the step that is shown in the player stays shown when it is moved", async ({ page, server }) => {
  await open(page);
  await page.getByTestId("step-next").click();
  await page.getByTestId("step-next").click();
  const current = page.getByTestId("flow-steps").locator(":scope > li.current");
  await expect(current.getByRole("textbox", { name: "Step text" })).toHaveValue(B);
  await rows(page).nth(1).getByRole("button", { name: "Move down" }).click();
  await order(page, server, [A, C, B, D, E, F]);
  await expect(current.getByRole("textbox", { name: "Step text" })).toHaveValue(B);
  await expect(page.getByTestId("player")).toContainText(B);
  // Another step moved across it: the shown step is still the same one.
  await rows(page).nth(0).getByRole("button", { name: "Move down" }).click();
  await rows(page).nth(1).getByRole("button", { name: "Move down" }).click();
  await order(page, server, [C, B, A, D, E, F]);
  await expect(current.getByRole("textbox", { name: "Step text" })).toHaveValue(B);
});

test.describe("by drag", () => {
  // Every step in sight, so that the drag does not depend on the panel scrolling.
  test.use({ viewport: { width: 1280, height: 2800 } });

  test("the grip moves a step to the gap it is dropped in, and Escape during the drag cancels it", async ({ page, server }) => {
    await open(page);
    const written: string[] = [];
    page.on("request", (r) => r.method() !== "GET" && written.push(r.url()));
    const startDrag = async () => {
      const grip = (await page.getByTestId("step-grip-0").boundingBox())!;
      const third = (await rows(page).nth(2).boundingBox())!;
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      // Below the middle of step 3: the gap after it.
      await page.mouse.move(grip.x + grip.width / 2, third.y + third.height * 0.75, { steps: 8 });
      await expect(rows(page).nth(3)).toHaveClass(/drop-before/);
    };
    await startDrag();
    await page.keyboard.press("Escape");
    await expect(rows(page).nth(3)).not.toHaveClass(/drop-before/);
    await page.mouse.up();
    await expect(panel(page)).toBeVisible();
    expect(await onScreen(page)).toEqual([A, B, C, D, E, F]);
    expect(written).toEqual([]);

    await startDrag();
    await page.mouse.up();
    await expect(page.getByTestId("step-moved")).toHaveText("Step moved to place 3 of 6");
    await order(page, server, [B, C, A, D, E, F]);
    await expect(page.getByTestId("step-grip-2")).toBeFocused();
  });
});

test.describe("read-only", () => {
  test.use({ readOnly: true });

  test("the list reads the same, with no grip, no gap and no form", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("step-reply-3")).toHaveText("Reply");
    await expect(panel(page).locator("[data-testid^=step-grip-], .step-gap, .step-tools, [data-testid=add-step], [data-testid=step-moved]")).toHaveCount(0);
    await expect(stepText(page, 0)).toBeDisabled();
  });
});
