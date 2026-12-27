/** Summaries of digests while something else happens (COD-13), with a fake backend: the second press of a double click, an accepted summary that the answer would replace and a look that is slow or fails, a refusal that comes after Next or Close, parts that BMO cannot be asked about, a build that ends under an open digest, a change of main behind a draft, and answers that nobody waits for any more. */

import fs from "node:fs";
import type { BmoRequest } from "../../src/assistant/backend.js";
import type { Page, Route } from "@playwright/test";
import { readProposal } from "../../src/import/digestSummaries.js";
import { writeIntake } from "../../src/import/intake.js";
import * as words from "../../src/shared/digestWords.js";
import type { DigestsResponse } from "../../src/shared/types.js";
import * as text from "../../ui/src/common/digestsText.js";
import {
  accept,
  acceptAllBut,
  answer,
  askFor,
  at,
  buildAll,
  button,
  codeFile,
  dialog,
  isDecision,
  isLook,
  made,
  mark,
  openDigest,
  openDigests,
  propose,
  said,
  send,
  sheet,
  summaryFile,
} from "./digestsHelpers.js";
import { callAs, expect, test, type Server } from "./fixtures.js";

/** What happens while BMO answers. */
const during = { run: null as (() => void) | null };
test.use({
  bmoFake: {
    answers: {
      "digest-summary": (req: BmoRequest): string => {
        during.run?.();
        return answer(req);
      },
    },
  },
});
test.beforeEach(() => void (during.run = null));
// A look can be under way still when a test ends.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

/** Holds the answers of the server to `path` until `go` is called. `held`: how many wait. */
async function hold(page: Page, path: string, method = "GET") {
  let go = () => undefined as void;
  const gate = new Promise<void>((r) => (go = r));
  const held = { n: 0 };
  await page.route(
    (u) => u.pathname === path,
    async (route: Route) => {
      if (route.request().method() !== method) return route.fallback();
      const response = await route.fetch();
      held.n++;
      await gate;
      // Nobody waits any more for one that was dropped.
      await route.fulfill({ response }).catch(() => undefined);
    },
  );
  return { held, go: () => go() };
}
const change = (server: Server, line: string) => fs.appendFileSync(codeFile(server, "payments/publisher.ts"), `\n${line}\n`);
const acceptedText = (server: Server, id: string): string => (fs.existsSync(summaryFile(server, id)) ? fs.readFileSync(summaryFile(server, id), "utf-8") : "");
/** The timers of the page stand still from now on, until `runFor`. */
const stopTime = async (page: Page) => page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5_000);

for (const where of ["sheet", "digest"] as const)
  test(`a second press never decides about another summary, in the ${where}`, async ({ page, server }) => {
    await page.clock.install();
    await buildAll(server);
    if (where === "digest") propose(server, "payments-service", "The text that the person read.");
    await openDigests(page);
    if (where === "sheet") {
      await askFor(page, "payments-service");
      await send(page);
    } else await openDigest(page, "payments-service");
    let asked = 0;
    page.on("request", (r) => void (isDecision(r) && asked++));
    const waits = page.getByRole("dialog").last().getByTestId("digest-proposal");

    for (const [n, what] of (["accept", "discard"] as const).entries()) {
      await expect(button(page, what)).toBeEnabled();
      await stopTime(page);
      propose(server, "payments-service", `Nobody has read text ${n}.`);
      const box = (await button(page, what).boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.click(x, y);
      await expect(waits).toContainText(`Nobody has read text ${n}.`);
      // It has its name, and says that it waits. It takes the focus and no press: by mouse, by key, or as a finger does it.
      await expect(button(page, what)).toHaveAccessibleName(what === "accept" ? "Accept" : "Discard");
      await expect(button(page, what)).toHaveAttribute("aria-disabled", "true");
      const now = (await button(page, what).boundingBox())!;
      await page.mouse.click(now.x + now.width / 2, now.y + now.height / 2);
      await button(page, what).focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Space");
      await button(page, what).evaluate((b: HTMLElement) => b.click());
      await expect(button(page, what)).toBeFocused();
      await page.clock.runFor(text.BUTTONS_WAIT_MS - 100);
      await page.keyboard.press("Enter");
      await page.clock.runFor(200);
      await expect(button(page, what)).toBeEnabled();
      await expect(button(page, what)).toBeFocused();
      // The second press of a slow double click.
      await page.mouse.move(now.x + now.width / 2, now.y + now.height / 2);
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      expect(asked).toBe(n + 1);
      expect(acceptedText(server, "payments-service")).toBe("");
      expect(readProposal(server.root, "payments-service")?.text).toBe(`Nobody has read text ${n}.`);
      await page.clock.resume();
    }
    await button(page, "accept").click();
    await expect(page.getByRole("dialog").last().getByTestId("digest-summary-said")).toHaveText(text.DECIDED.accept);
    expect(acceptedText(server, "payments-service")).toContain("Nobody has read text 1.");
  });

test("a second press on Discard does not go to Remove, which comes into its place", async ({ page, server }) => {
  await page.clock.install();
  await buildAll(server);
  accept(server, "payments-service", "The old text.");
  propose(server, "payments-service", "The new text.");
  await openDigests(page);
  await openDigest(page, "payments-service");
  await expect(button(page, "discard")).toBeEnabled();
  await stopTime(page);
  await button(page, "discard").click();
  await expect(button(page, "remove")).toHaveAttribute("aria-disabled", "true");
  await button(page, "remove").evaluate((b: HTMLElement) => b.click());
  await expect(page.getByTestId("dialog")).toHaveCount(0);
  await page.clock.runFor(text.BUTTONS_WAIT_MS);
  await button(page, "remove").click();
  await expect(page.getByTestId("dialog")).toContainText("Remove the summary of Payments Service?");
});

test("the sheet shows at once what accepting would replace, also when dp cannot look at the digest again", async ({ page, server }) => {
  await buildAll(server);
  accept(server, "event-publisher", "The text of a colleague.");
  change(server, "export function twice() {}");
  await buildAll(server);
  await openDigests(page);
  await page.getByTestId("digests-show-all").click();
  // Slow: it is there before that look is.
  await askFor(page, "event-publisher");
  const look = await hold(page, "/api/digests/event-publisher");
  await send(page);
  await expect(made(page).getByTestId("digest-accepted")).toContainText("The text of a colleague.");
  await expect(made(page).getByTestId("digest-proposal")).toContainText(`${words.SUMMARY_KEPT} ${text.REPLACES}`);
  await expect(page.getByTestId("digest-look-failed")).toHaveCount(0);
  look.go();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.getByTestId("bmo-close").click();

  // It fails: that is said, and the summary can be decided about.
  await page.getByTestId("digest-summarise").click();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  await page.route(
    (u) => u.pathname === "/api/digests/event-publisher",
    (r) => r.fulfill({ status: 500, json: { detail: "Something went wrong." } }),
  );
  await send(page);
  await expect(page.getByTestId("digest-look-failed")).toHaveText(text.notReadAgainText("Something went wrong."));
  await expect(page.getByTestId("digest-look-failed")).toHaveRole("alert");
  await expect(made(page).getByTestId("digest-accepted")).toContainText("The text of a colleague.");
  await expect(made(page).getByTestId("digest-proposal")).toContainText(text.REPLACES);
  await button(page, "accept").click();
  await expect(made(page).getByTestId("digest-summary-said")).toHaveText(text.DECIDED.accept);
  await expect(page.getByTestId("digest-look-failed")).toHaveCount(0);
  expect(acceptedText(server, "event-publisher")).toContain(said("event-publisher"));
});

for (const [way, what] of [
  ["next", "accept"],
  ["close", "discard"],
] as const)
  test(`a decision that is refused after ${way === "next" ? "Next" : "Close"} is told, with the name of the part, and one that worked is not`, async ({ page, server }) => {
    await buildAll(server);
    await openDigests(page);
    await askFor(page, "payments-service");
    await send(page);
    for (const refused of [false, true]) {
      const id = refused && way === "next" ? "payments-controller" : "payments-service";
      const answers = await hold(page, `/api/digests/${id}/summary`, "POST");
      if (refused) propose(server, id, "Another text.");
      await button(page, what).click();
      if (way === "next") await button(page, "next").click();
      else {
        await page.getByTestId("bmo-close").click();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
      }
      await expect.poll(() => answers.held.n).toBe(1);
      const looked = page.waitForRequest(isLook);
      answers.go();
      await looked;
      if (refused) {
        const name = way === "next" ? "Payments Controller" : "Payments Service";
        await expect(page.getByTestId("error")).toContainText(text.notDecidedText(name, what, words.SUMMARY_OTHER));
        if (way === "next") await expect(sheet(page).getByRole("alert")).toHaveCount(0);
        expect(acceptedText(server, id)).toBe("");
        expect(readProposal(server.root, id)?.text).toBe("Another text.");
        continue;
      }
      await expect(mark(page, id)).toHaveCount(way === "next" ? 1 : 0);
      await expect(page.getByTestId("error")).toHaveCount(0);
      if (way === "next") await expect(page.getByTestId("bmo-preview")).toBeVisible();
      else await askFor(page, id);
      await send(page);
    }
  });

test("a part that dp refuses, or whose answer is not kept, comes once in a round, and the list looks again", async ({ page, server }) => {
  await buildAll(server);
  await acceptAllBut(server, "payments-service", "event-publisher", "statement-job");
  await openDigests(page);
  await expect(at.row(page, "payments-service")).toHaveAttribute("data-state", "current");
  await openDigest(page, "payments-service");
  change(server, "export const a = 1;");
  await page.getByTestId("digest-summarise").click();
  await expect(page.getByTestId("bmo-explainer")).toBeVisible();
  // The list says so by now, so the part inside that changed too is passed by.
  await expect(at.row(page, "payments-service")).toHaveAttribute("data-state", "changed");
  await expect(button(page, "next")).toHaveText("Next: Statement Job");
  await expect(sheet(page)).toContainText("1 more part to ask about.");
  await button(page, "next").click();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  // While BMO answers somebody closes the code of that part: dp does not keep the summary.
  during.run = () => void writeIntake(server.root, { mustNotOpen: ["sample_code/statements/**"] });
  await send(page);
  await expect(page.getByTestId("digest-not-kept")).toHaveText(words.SUMMARY_MOVED_ON);
  await expect(at.row(page, "statement-job")).toHaveAttribute("data-state", "closed");
  await expect(page.getByTestId("digest-none-left")).toHaveText(text.NONE_LEFT);
  await expect(button(page, "next")).toHaveCount(0);
});

test("two parts that dp refuses do not take turns for ever, also while the list still calls them up to date", async ({ page, server }) => {
  await buildAll(server);
  await acceptAllBut(server, "payments-service", "event-publisher");
  await openDigests(page);
  await openDigest(page, "payments-service");
  change(server, "export const a = 1;");
  // The look of the list is slow.
  const look = await hold(page, "/api/digests");
  await page.getByTestId("digest-summarise").click();
  await expect(page.getByTestId("bmo-explainer")).toBeVisible();
  await expect(button(page, "next")).toHaveText("Next: Event Publisher");
  await button(page, "next").click();
  await expect(sheet(page).getByRole("heading", { name: "Summary of Event Publisher" })).toBeVisible();
  await expect(page.getByTestId("bmo-explainer")).toBeVisible();
  await expect(page.getByTestId("digest-none-left")).toHaveText(text.NONE_LEFT);
  await expect(button(page, "next")).toHaveCount(0);
  look.go();
  await expect(at.row(page, "payments-service")).toHaveAttribute("data-state", "changed");
});

test("where dp has not checked every part, none left is not said as if it had", async ({ page, server }) => {
  await buildAll(server);
  await acceptAllBut(server, "payments-service", "statement-job");
  await page.route(
    (u) => u.pathname === "/api/digests",
    async (route) => {
      const json = (await (await fetch(route.request().url())).json()) as DigestsResponse;
      const rows = json.rows.map((r) => (r.id === "statement-job" ? { ...r, state: "not-checked", why: "dp did not get to it." } : r));
      await route.fulfill({ json: { ...json, notChecked: 1, rows } });
    },
  );
  await openDigests(page);
  await askFor(page, "payments-service");
  await send(page);
  await expect(page.getByTestId("digest-none-left")).toHaveText("dp has not checked 1 part yet, so there may be more to ask about. Close this and press “Look again”.");
});

test("an open digest is read again when a build ends", async ({ page, server }) => {
  await buildAll(server);
  change(server, "export function twice() {}");
  await openDigests(page);
  const build = await hold(page, "/api/digests/build", "POST");
  await at.due(page).click();
  await openDigest(page, "event-publisher");
  const state = dialog(page).getByTestId("digest-about").getByTestId("digest-state");
  // The build is done on the server by then or not; the page was not told yet.
  await expect.poll(() => build.held.n).toBe(1);
  await page.keyboard.press("Escape");
  await page.route(
    (u) => u.pathname === "/api/digests/event-publisher",
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), state: "changed", why: "Before the build." } });
    },
    { times: 1 },
  );
  await openDigest(page, "event-publisher");
  await expect(state).toHaveText("out of date");
  await expect(page.getByTestId("digest-summarise")).toHaveAttribute("aria-disabled", "true");
  build.go();
  await expect(state).toHaveText("up to date");
  await expect(page.getByTestId("digest-summarise")).toBeEnabled();
});

test("a build that ends while a summary is accepted does not bring it back as one that waits", async ({ page, server }) => {
  await buildAll(server);
  propose(server, "payment-validator", "It checks a payment.");
  change(server, "export function twice() {}");
  await openDigests(page);
  const build = await hold(page, "/api/digests/build", "POST");
  await at.due(page).click();
  await openDigest(page, "payment-validator");
  // The decision reaches the server only after the look that the end of the build starts.
  let go = () => undefined as void;
  const gate = new Promise<void>((r) => (go = r));
  await page.route(
    (u) => u.pathname.endsWith("/summary"),
    async (route) => {
      await gate;
      await route.continue();
    },
  );
  await button(page, "accept").click();
  await expect(button(page, "accept")).toHaveAttribute("aria-busy", "true");
  const looked = page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith("/api/digests/payment-validator"));
  build.go();
  expect(((await (await looked).json()) as { proposal: unknown }).proposal).not.toBeNull();
  go();
  await expect(page.getByTestId("digest-summary-said")).toHaveText(text.DECIDED.accept);
  await expect(dialog(page).getByTestId("digest-accepted")).toContainText("It checks a payment.");
  await expect(dialog(page).getByTestId("digest-proposal")).toHaveCount(0);
});

test("with a draft on screen, dp looks again when main changes", async ({ page, server }) => {
  await buildAll(server);
  const { json: draft } = await callAs(server, "architect", "POST", "/drafts", { body: { title: "Try" } });
  await openDigests(page);
  await page.goto(`${server.url}#/d/landscape?m=draft:${draft.id}&p=import`);
  await page.reload();
  await expect(at.row(page, "payments-service")).toContainText("Payments Service");
  await page.waitForLoadState("networkidle");
  await callAs(server, "architect", "PATCH", "/elements/payments-service", { body: { name: "Renamed on main" } });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(at.row(page, "payments-service")).toContainText("Renamed on main");
});

test("after Next, nobody waits for the look at the part before, and nothing of it shows", async ({ page, server }) => {
  await buildAll(server);
  await openDigests(page);
  await askFor(page, "payments-service");
  const look = await hold(page, "/api/digests/payments-service");
  await send(page);
  // The sheet's, and that of the digest below it.
  await expect.poll(() => look.held.n).toBe(2);
  const dropped = page.waitForEvent("requestfailed", (r) => r.url().endsWith("/api/digests/payments-service"));
  await button(page, "next").click();
  await dropped;
  await send(page);
  look.go();
  await expect(made(page).getByTestId("digest-summary-text")).toHaveText(said("payments-controller"));
  await expect(sheet(page)).not.toContainText(said("payments-service"));
  await button(page, "accept").click();
  await expect(made(page).getByTestId("digest-summary-said")).toHaveText(text.DECIDED.accept);
  expect(acceptedText(server, "payments-controller")).toContain(said("payments-controller"));
  expect(acceptedText(server, "payments-service")).toBe("");
});
