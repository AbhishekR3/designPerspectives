/** The wait for a preview of BMO (COD-02), in the sheet and in the chat: after three seconds one line says that dp reads the code, and it is read out once; nothing is said when the preview is there sooner, or where there is no code to read. */

import type { Page, Route } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { expect, openDiagram, test } from "./fixtures.js";

const READING_CODE = "dp is reading the code. The first time after a start this can take a while on a large folder.";
test.use({ bmoFake: { answers: { ask: citedAnswer([]), explain: citedAnswer([]) } } });

/** Holds every preview until `go`. */
async function holdPreviews(page: Page) {
  let go = () => undefined as void;
  const gate = new Promise<void>((r) => (go = r));
  await page.route("**/api/bmo/preview", async (route: Route) => {
    await gate;
    await route.continue().catch(() => undefined);
  });
  return () => go();
}

const PLACES = {
  sheet: {
    wait: "bmo-preview-loading",
    there: "bmo-preview",
    ask: async (page: Page) => {
      await page.getByTestId("bmo-menu").click();
      await page.getByTestId("bmo-explain").click();
    },
  },
  chat: {
    wait: "bmo-chat-previewing",
    there: "bmo-chat-preview",
    ask: async (page: Page) => {
      await page.getByTestId("bmo-menu").click();
      await page.getByTestId("bmo-ask").click();
      await page.getByTestId("bmo-chat-input").fill("What takes the payments?");
      await page.keyboard.press("Enter");
    },
  },
} as const;

for (const [name, { wait, there, ask }] of Object.entries(PLACES))
  test(`in the ${name} a long wait for the preview says why, once, and a short one says nothing`, async ({ page }) => {
    await page.clock.install();
    await openDiagram(page, "landscape");
    const go = await holdPreviews(page);
    await page.clock.pauseAt(Date.now() + 60_000);
    await ask(page);
    await expect(page.getByTestId(wait)).toBeVisible();
    const why = page.getByTestId("bmo-preview-long");
    // Its live region is there before its text: that is what makes a screen reader say it.
    await expect(why).toHaveRole("status");
    await expect(why).toBeEmpty();
    await page.clock.runFor(2_800);
    await expect(why).toBeEmpty();
    await page.clock.runFor(400);
    await expect(why).toHaveText(READING_CODE);
    await expect(page.getByText(READING_CODE)).toHaveCount(1);
    expect(await page.getByTestId(wait).evaluate((e) => !!e.closest("[aria-live], [role=status], [role=log]"))).toBe(false);
    go();
    await expect(page.getByTestId(there)).toBeVisible();
    await expect(why).toHaveCount(0);
  });

test("where the project has no code to read, the wait is not explained with it", async ({ page }) => {
  await page.route("**/api/state", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), codeOff: "The code folder is gone." } });
  });
  await page.clock.install();
  await openDiagram(page, "landscape");
  await page.reload();
  const go = await holdPreviews(page);
  await page.clock.pauseAt(Date.now() + 60_000);
  await PLACES.sheet.ask(page);
  await expect(page.getByTestId("bmo-preview-loading")).toBeVisible();
  await page.clock.runFor(10_000);
  await expect(page.getByTestId("bmo-preview-long")).toBeEmpty();
  go();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
});
