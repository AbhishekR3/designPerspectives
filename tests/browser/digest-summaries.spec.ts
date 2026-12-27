/** Summaries of digests on the Import page (COD-13), with a fake backend: asked for in BMO's sheet, kept, accepted, discarded and removed, one part after another with Next, who may do what, a summary that was written again meanwhile, one that is out of date, why none can be asked for, a hand-off, and by keyboard. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import type { BmoRequest } from "../../src/assistant/backend.js";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { readProposal } from "../../src/import/digestSummaries.js";
import * as words from "../../src/shared/digestWords.js";
import { LLM_OFF, type DigestsResponse } from "../../src/shared/types.js";
import * as text from "../../ui/src/common/digestsText.js";
import { accept, at, buildAll, codeFile, digestFile, openDigest, openDigests, propose } from "./digestsHelpers.js";
import { callAs, confirmDialog, expect, ROLE_USERS, signIn, sizeTo, test, type Server } from "./fixtures.js";

/** What the fake BMO says of each part: drawn as Markdown it would have slanted words and a piece of code. */
const said = (id: string) => `It is what the digest of ${id} says, *no more*, as \`text\`; see https://example.org/${id}.`;
const answer = (req: BmoRequest): string => {
  const [ref, id] = /digest:([a-z0-9-]+):1\b/.exec(req.user)!;
  return citedAnswer([{ text: said(id!), cites: [{ kind: "fact", ref }] }]);
};
const isRun = (r: { method(): string; url(): string }) => r.method() === "POST" && /\/api\/bmo\/run$/.test(r.url());
const isDecision = (r: { method(): string; url(): string }) => r.method() === "POST" && r.url().endsWith("/summary");
const isLook = (r: { method(): string; url(): string }) => r.method() === "GET" && r.url().endsWith("/api/digests");

const summaryFile = (server: Server, id: string) => digestFile(server, `${id}.summary.md`);
const sheet = (page: Page) => page.getByTestId("bmo-sheet");
const dialog = (page: Page) => page.getByTestId("digest-dialog");
const made = (page: Page) => page.getByTestId("digest-answer");
const mark = (page: Page, id: string) => at.row(page, id).getByTestId("digest-summary-state");
/** In the sheet while it is open, else in the digest below it, which has the same summary. */
const button = (page: Page, what: "accept" | "discard" | "remove" | "next") =>
  page
    .getByRole("dialog")
    .last()
    .getByTestId(what === "next" ? "digest-next" : `digest-summary-${what}`);

/** The parts of the demo that have a digest, in the order of the list. */
const rowsOf = async (server: Server) => ((await (await fetch(`${server.url}api/digests`)).json()) as DigestsResponse).rows;
/** An accepted summary for every part but these. */
async function acceptAllBut(server: Server, ...ids: string[]): Promise<void> {
  for (const { id } of await rowsOf(server)) if (!ids.includes(id)) accept(server, id, "A short text.");
}

/** From the list to the preview of one part. */
async function askFor(page: Page, id: string): Promise<void> {
  await openDigest(page, id);
  await page.getByTestId("digest-summarise").click();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
}
async function send(page: Page): Promise<void> {
  await page.getByTestId("bmo-send").click();
  await expect(made(page)).toBeVisible();
}

test.use({ bmoFake: { answers: { "digest-summary": answer } } });

test("a summary is asked for in BMO's sheet, kept, accepted, and seen in the list and in the digest", async ({ page, server }) => {
  await buildAll(server);
  await openDigests(page);
  await expect(page.getByTestId("import-section-digests")).toContainText("or to have BMO write a summary of it");
  await openDigest(page, "api-application");
  await expect(page.getByTestId("digest-summary-text")).toHaveCount(0);
  await expect(page.getByTestId("digest-summarise")).toHaveText("Summarise with BMO…");
  await expect(dialog(page).locator(".pill-badge")).toHaveText("needs an LLM");
  await page.getByTestId("digest-summarise").click();
  await expect(sheet(page).getByRole("heading", { name: "Summary of API Application" })).toBeVisible();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  // The preview is the one every request to BMO has, and nothing went out for it.
  await expect(page.getByTestId("bmo-holds-digests")).toBeVisible();
  expect(server.bmo!.calls).toHaveLength(0);

  const looked = page.waitForRequest(isLook);
  await send(page);
  await looked;
  expect(server.bmo!.calls.map((c) => c.task)).toEqual(["digest-summary"]);
  const kept = made(page).getByTestId("digest-proposal");
  await expect(kept.getByTestId("digest-summary-text")).toHaveText(said("api-application"));
  await expect(kept).toContainText(words.SUMMARY_KEPT);
  await expect(page.getByTestId("bmo-review-said")).toHaveText(`BMO answered. ${words.SUMMARY_KEPT}`);
  await expect(mark(page, "api-application")).toHaveText("summary waits for you");
  await expect(page.getByTestId("digests-waiting")).toHaveText("1 summary waits for you.");
  expect(fs.existsSync(summaryFile(server, "api-application"))).toBe(false);

  await button(page, "accept").click();
  await expect(made(page).getByTestId("digest-summary-said")).toHaveText(text.DECIDED.accept);
  await expect(made(page).getByTestId("digest-accepted")).toContainText(said("api-application"));
  await expect(button(page, "accept")).toHaveCount(0);
  expect(fs.readFileSync(summaryFile(server, "api-application"), "utf-8")).toContain(said("api-application"));
  await expect(mark(page, "api-application")).toHaveText("summary accepted");
  await expect(page.getByTestId("digests-waiting")).toHaveCount(0);

  // The digest below the sheet has it too, as text.
  await page.getByTestId("bmo-close").click();
  const accepted = dialog(page).getByTestId("digest-accepted");
  await expect(accepted).toContainText(/The project's files say .+ accepted this on \d{4}-\d\d-\d\d\./);
  await expect(accepted.getByTestId("digest-summary-text")).toHaveText(said("api-application"));
  await expect(accepted.locator("a, em, strong, code")).toHaveCount(0);
  await expect(page.getByTestId("digest-summarise")).toHaveText("Summarise with BMO again…");
  await expect(dialog(page).getByTestId("digest-proposal")).toHaveCount(0);
});

test("Next goes from part to part in the order of the list, sends nothing by itself, and says when none is left", async ({ page, server }) => {
  await buildAll(server);
  // One before the part that is asked about first, that part, and one after it.
  await acceptAllBut(server, "api-application", "payments-service", "statement-job");
  await openDigests(page);
  let runs = 0;
  page.on("request", (r) => void (isRun(r) && runs++));
  await askFor(page, "payments-service");
  await send(page);
  await expect(made(page)).toContainText("2 more parts to ask about.");
  await button(page, "discard").click();
  await expect(made(page).getByTestId("digest-summary-said")).toHaveText(text.DECIDED.discard);
  await expect(at.row(page, "payments-service").getByTestId("digest-summary-state")).toHaveCount(0);
  expect(readProposal(server.root, "payments-service")).toBeNull();
  await expect(button(page, "accept")).toHaveCount(0);

  await expect(button(page, "next")).toHaveText("Next: Statement Job");
  await button(page, "next").click();
  await expect(sheet(page).getByRole("heading", { name: "Summary of Statement Job" })).toBeVisible();
  await expect(page.getByTestId("bmo-send")).toBeVisible();
  await expect(made(page)).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(runs).toBe(1);

  // After the last one from the top. The one that was discarded does not come again.
  await send(page);
  await expect(made(page)).toContainText(said("statement-job"));
  await expect(button(page, "next")).toHaveText("Next: API Application");
  await expect(made(page)).toContainText("1 more part to ask about.");
  await button(page, "next").click();
  await send(page);
  await expect(page.getByTestId("digest-none-left")).toHaveText(text.NONE_LEFT);
  await expect(button(page, "next")).toHaveCount(0);
  expect(server.bmo!.calls).toHaveLength(3);
  // The dialog that the round began in closed with the first Next.
  await page.getByTestId("bmo-close").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("digests-waiting")).toHaveText("2 summaries wait for you.");
  await expect(mark(page, "statement-job")).toHaveText("summary waits for you");
});

test("in the digest: a summary that waits is accepted in place of the accepted one, which can then be removed", async ({ page, server }) => {
  await buildAll(server);
  accept(server, "payments-service", "The old text.");
  propose(server, "payments-service", "The new text.");
  await openDigests(page);
  await expect(mark(page, "payments-service")).toHaveText("summary waits for you");
  await openDigest(page, "payments-service");
  const waits = page.getByTestId("digest-proposal");
  await expect(waits).toContainText("The new text.");
  await expect(waits).toContainText(/Asked for by Ada on .*2026.*\. Written by a-model\./);
  await expect(waits).toContainText(`${words.SUMMARY_KEPT} ${text.REPLACES}`);
  await expect(page.getByTestId("digest-accepted")).toContainText("The old text.");
  await expect(page.getByTestId("digest-accepted")).toContainText(words.acceptedWords("Grace", "2026-12-02"));

  await button(page, "accept").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("digest-summary-said")).toHaveText(text.DECIDED.accept);
  await expect(page.getByTestId("digest-summary-said")).toHaveRole("status");
  await expect(waits).toHaveCount(0);
  await expect(page.getByTestId("digest-accepted")).toContainText("The new text.");
  await expect(page.getByTestId("digest-summaries")).toBeFocused();
  expect(fs.readFileSync(summaryFile(server, "payments-service"), "utf-8")).not.toContain("The old text.");

  // It is a file of everybody, so dp asks first; Escape leaves it.
  await button(page, "remove").click();
  await expect(page.getByTestId("dialog")).toContainText("Remove the summary of Payments Service?");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dialog")).toHaveCount(0);
  expect(fs.existsSync(summaryFile(server, "payments-service"))).toBe(true);
  await button(page, "remove").click();
  await confirmDialog(page);
  await expect(page.getByTestId("digest-summary-said")).toHaveText(text.DECIDED.remove);
  await expect(page.getByTestId("digest-accepted")).toHaveCount(0);
  await expect(page.getByTestId("digest-summaries")).toBeFocused();
  expect(fs.existsSync(summaryFile(server, "payments-service"))).toBe(false);
  await page.keyboard.press("Escape");
  await expect(at.row(page, "payments-service").getByTestId("digest-summary-state")).toHaveCount(0);
});

test("a summary that was written again meanwhile is not decided about: dp says so and shows the one that is there", async ({ page, server }) => {
  await buildAll(server);
  propose(server, "payments-service", "The text that the person read.");
  await openDigests(page);
  await openDigest(page, "payments-service");
  await expect(button(page, "accept")).toBeVisible();
  propose(server, "payments-service", "Another text.");
  await button(page, "accept").focus();
  await page.keyboard.press("Enter");
  const refused = page.getByTestId("digest-summary-refused");
  await expect(refused).toHaveText(words.SUMMARY_OTHER);
  await expect(refused).toHaveRole("alert");
  await expect(page.getByTestId("digest-proposal")).toContainText("Another text.");
  // A second Enter must not accept a text that nobody has read.
  await expect(page.getByTestId("digest-summaries")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  expect(fs.existsSync(summaryFile(server, "payments-service"))).toBe(false);
  await button(page, "accept").click();
  await expect(page.getByTestId("digest-summary-said")).toHaveText(text.DECIDED.accept);
  await expect(refused).toHaveCount(0);
  await expect(page.getByTestId("digest-accepted")).toContainText("Another text.");
  await page.keyboard.press("Escape");

  // The same in the sheet, for the answer that BMO just gave.
  await askFor(page, "statement-job");
  await send(page);
  propose(server, "statement-job", "One more text.");
  await button(page, "discard").click();
  await expect(made(page).getByTestId("digest-summary-refused")).toHaveText(words.SUMMARY_OTHER);
  await expect(made(page).getByTestId("digest-proposal")).toContainText("One more text.");
  // It is to be looked at: the focus is on it, not on the way to the next part.
  await expect(made(page).getByTestId("digest-summaries")).toBeFocused();
  await expect(made(page).getByTestId("digest-proposal")).toContainText("Asked for by Ada");
  expect(readProposal(server.root, "statement-job")?.text).toBe("One more text.");
});

test("a summary is out of date once its digest was built again, and with its digest; Next comes to it", async ({ page, server }) => {
  await buildAll(server);
  accept(server, "event-publisher", "It publishes.");
  propose(server, "payments-controller", "It takes payments.");
  fs.appendFileSync(codeFile(server, "payments/publisher.ts"), "\nexport function publishTwice() {}\n");
  await openDigests(page);
  // The code changed, and the digest did not yet: both are out of date.
  await expect(mark(page, "event-publisher")).toHaveText("summary accepted, out of date");
  await openDigest(page, "event-publisher");
  await expect(page.getByTestId("digest-accepted").getByTestId("digest-summary-old")).toHaveText("out of date");
  await expect(page.getByTestId("digest-summarise")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("digest-summarise-hint")).toHaveText("A summary is made from a digest that is up to date and was built on this computer.");
  // A press does nothing, and asks nobody.
  await page.getByTestId("digest-summarise").focus();
  await page.keyboard.press("Enter");
  await expect(sheet(page)).toHaveCount(0);
  await page.keyboard.press("Escape");

  await at.due(page).click();
  await expect(at.built(page)).toBeVisible();
  await page.getByTestId("digests-show-all").click();
  await expect(at.row(page, "event-publisher")).toHaveAttribute("data-state", "current");
  await expect(mark(page, "event-publisher")).toHaveText("summary accepted, out of date");
  await expect(mark(page, "payments-controller")).toHaveText("summary waits for you");
  await acceptAllBut(server, "event-publisher", "payments-controller", "payments-service");
  await at.look(page).click();
  await expect(mark(page, "statement-job")).toHaveText("summary accepted");
  await askFor(page, "payments-service");
  await send(page);
  await expect(button(page, "next")).toHaveText("Next: Event Publisher");
  await button(page, "next").click();
  await send(page);
  // Beside the old one it says what accepting does.
  await expect(made(page).getByTestId("digest-accepted")).toContainText("It publishes.");
  await expect(made(page).getByTestId("digest-proposal")).toContainText(text.REPLACES);
  await button(page, "accept").click();
  await expect(mark(page, "event-publisher")).toHaveText("summary accepted");
});

test("one that BMO cannot be asked about any more does not end the round: Next is there too", async ({ page, server }) => {
  await buildAll(server);
  await openDigests(page);
  await openDigest(page, "payments-service");
  fs.appendFileSync(codeFile(server, "payments/publisher.ts"), "\nexport const a = 1;\n");
  await page.getByTestId("digest-summarise").click();
  await expect(sheet(page).getByRole("alert")).toContainText(words.notToSummarise("Payments Service", "changed"));
  await expect(page.getByTestId("bmo-send")).toHaveCount(0);
  // No setting of BMO would change that.
  await expect(page.getByTestId("bmo-settings-link")).toHaveCount(0);
  await expect(button(page, "next")).toHaveText("Next: Payments Controller");
  await button(page, "next").click();
  await expect(sheet(page).getByRole("heading", { name: "Summary of Payments Controller" })).toBeVisible();
  await expect(page.getByTestId("bmo-send")).toBeVisible();
  expect(server.bmo!.calls).toHaveLength(0);
});

test("a digest that came with the project is built here before BMO is asked about it, and Next passes it by", async ({ page, server }) => {
  await buildAll(server);
  // As in a clone: the digests are there, and dp's own record of building them is not.
  fs.rmSync(path.join(server.root, ".dp", "digests"), { recursive: true });
  await openDigests(page);
  await openDigest(page, "payments-service");
  await expect(dialog(page).getByTestId("digest-state")).toHaveText("up to date");
  await expect(page.getByTestId("digest-summarise")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("digest-summarise-hint")).toHaveText(text.ASK_NOT_HERE);
  await page.getByTestId("digest-summarise").focus();
  await page.keyboard.press("Enter");
  await expect(sheet(page)).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Two components, with others between them in the list.
  await page.getByTestId("digests-show-all").click();
  for (const id of ["currency-converter", "store-uploader"]) {
    await page.getByTestId(`digest-build-${id}`).click();
    await expect(at.row(page, id)).not.toContainText("not built on this computer");
  }
  await askFor(page, "currency-converter");
  await send(page);
  await expect(button(page, "next")).toHaveText("Next: Store Uploader");
  await expect(made(page)).toContainText("1 more part to ask about.");
});

test("what was decided in the digest is not said any more once BMO wrote another summary", async ({ page, server }) => {
  await buildAll(server);
  propose(server, "payments-service", "A poor text.");
  await openDigests(page);
  await openDigest(page, "payments-service");
  await button(page, "discard").click();
  const line = dialog(page).getByTestId("digest-summary-said");
  await expect(line).toHaveText(text.DECIDED.discard);
  await page.getByTestId("digest-summarise").click();
  await send(page);
  await page.getByTestId("bmo-close").click();
  await expect(dialog(page).getByTestId("digest-proposal")).toContainText(said("payments-service"));
  await expect(line).toBeEmpty();
});

test("a value that dp hid is listed and cannot be sent as it is", async ({ page, server }) => {
  fs.appendFileSync(codeFile(server, "payments/publisher.ts"), '\nconst password = "Sup3rS3cretPw!";\n');
  await buildAll(server);
  await openDigests(page);
  await askFor(page, "payments-service");
  await expect(page.getByTestId("bmo-masked-item").first()).toContainText("payments/publisher.ts");
  await expect(page.getByTestId("bmo-no-choice")).toHaveText(words.NO_SUMMARY_AS_IS);
  await expect(page.getByTestId("bmo-masked").getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByTestId("bmo-prompt-user")).not.toContainText("Sup3rS3cretPw!");
});

test("by keyboard alone: ask, send, accept, Next, and back to the row", async ({ page, server }) => {
  await buildAll(server);
  await openDigests(page);
  const row = page.getByTestId("digest-open-api-application");
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("digest-markdown")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("digest-summarise")).toBeFocused();
  await page.keyboard.press("Enter");
  // The focus is never on Send by itself.
  await expect(page.getByTestId("bmo-send")).toBeVisible();
  await expect(sheet(page)).toBeFocused();
  await page.getByTestId("bmo-send").focus();
  await page.keyboard.press("Enter");
  await expect(made(page)).toBeVisible();
  await expect(sheet(page)).toBeFocused();
  for (let i = 0; i < 6 && !(await button(page, "accept").evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(button(page, "accept")).toBeFocused();
  expect(await button(page, "accept").evaluate((e) => getComputedStyle(e).outlineStyle)).not.toBe("none");
  await page.keyboard.press("Enter");
  // Its button went away: the focus is on what comes next.
  await expect(button(page, "next")).toBeFocused();
  await expect(button(page, "next")).toHaveText("Next: Sign In Controller");
  await page.keyboard.press("Enter");
  await expect(sheet(page).getByRole("heading", { name: "Summary of Sign In Controller" })).toBeVisible();
  await expect(page.getByTestId("bmo-send")).toBeVisible();
  await expect(page.getByTestId("bmo-send")).not.toBeFocused();
  expect(server.bmo!.calls).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await expect(row).toBeFocused();
});

test("a row that leaves the short list with its summary leaves the focus in the list", async ({ page, server }) => {
  await buildAll(server);
  propose(server, "event-publisher", "It publishes.");
  await openDigests(page);
  // Of the parts inside, only the one with a summary that waits is in the list.
  await expect(at.rows(page)).toHaveCount(6);
  await openDigest(page, "event-publisher");
  await button(page, "accept").click();
  await expect(page.getByTestId("digest-summary-said")).toHaveText(text.DECIDED.accept);
  await expect(page.getByTestId("digests-waiting")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  expect(await page.getByTestId("digests").evaluate((e) => e.contains(document.activeElement))).toBe(true);
});

test("with a draft on screen, and with LLM use off, the reason stands where BMO would be asked", async ({ page, server }) => {
  await buildAll(server);
  propose(server, "payments-service", "It takes payments.");
  const { json: draft } = await callAs(server, "architect", "POST", "/drafts", { body: { title: "Try" } });
  await openDigests(page);
  await page.goto(`${server.url}#/d/landscape?m=draft:${draft.id}&p=import`);
  await page.reload();
  await openDigest(page, "payments-service");
  await expect(page.getByTestId("digest-summarise")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("digest-summarise-hint")).toHaveText(words.SUMMARY_OF_MAIN);
  // Accepting is about the main model, whatever is on screen.
  await button(page, "accept").click();
  await expect(page.getByTestId("digest-summary-said")).toHaveText(text.DECIDED.accept);
  expect(fs.existsSync(summaryFile(server, "payments-service"))).toBe(true);

  fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), JSON.stringify({ enabled: false }));
  await page.goto(`${server.url}#/d/landscape?p=import`);
  await page.reload();
  await openDigest(page, "payments-service");
  await expect(page.getByTestId("digest-summarise")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("digest-summarise-hint")).toHaveText(LLM_OFF);
  expect(server.bmo!.calls).toHaveLength(0);
});

test("in a narrow window nothing of a summary is cut off", async ({ page, server }) => {
  await buildAll(server);
  accept(server, "payments-service", "The old text.");
  propose(server, "payments-service", `${"averylongnamewithoutanyspace".repeat(6)} and more.`);
  await sizeTo(page, 390, 800);
  await openDigests(page);
  const cut = (id: string) => page.getByTestId(id).evaluate((e) => e.scrollWidth - e.clientWidth);
  expect(await cut("import-section-digests")).toBeLessThanOrEqual(0);
  await openDigest(page, "payments-service");
  expect(await cut("digest-summaries")).toBeLessThanOrEqual(0);
  for (const what of ["accept", "discard"] as const) {
    const box = (await button(page, what).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  await page.keyboard.press("Escape");

  // Zoomed in to 400%, and with the spacing that some people need to read: the longest words of a summary go on to another line.
  propose(server, "event-publisher", "It publishes.");
  fs.appendFileSync(codeFile(server, "payments/publisher.ts"), "\nexport const a = 1;\n");
  await sizeTo(page, 320, 640);
  await page.addStyleTag({ content: "* { letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }" });
  await at.look(page).click();
  await expect(mark(page, "event-publisher")).toHaveText("summary waits for you, out of date");
  expect(await cut("import-section-digests")).toBeLessThanOrEqual(0);
});

test.describe("roles", () => {
  test.use({ users: { list: ROLE_USERS } });

  test("who may not change the main model reads a summary and has nothing to press, also with a draft of their own on screen", async ({ page, server }) => {
    await buildAll(server);
    propose(server, "payments-service", "It takes payments.");
    const { json: draft } = await callAs(server, "engineer", "POST", "/drafts", { body: { title: "Mine" } });
    await signIn(page, "engineer");
    await openDigests(page);
    const read = async () => {
      await expect(mark(page, "payments-service")).toHaveText("summary not accepted yet");
      await expect(page.getByTestId("digests-waiting")).toHaveText("1 summary is not accepted yet.");
      await openDigest(page, "payments-service");
      await expect(page.getByTestId("digest-proposal")).toContainText("It takes payments.");
      await expect(page.getByTestId("digest-summary-not-yours")).toContainText(text.MAY_NOT_DECIDE);
      await expect(page.getByTestId("digest-summary-not-yours")).toContainText("That needs the permission");
      for (const what of ["accept", "discard", "remove"] as const) await expect(button(page, what)).toHaveCount(0);
      await page.keyboard.press("Escape");
    };
    await read();
    await page.goto(`${server.url}#/d/landscape?m=draft:${draft.id}&p=import`);
    await page.reload();
    await read();

    // What BMO answers this person is kept, for somebody else to accept.
    await page.goto(`${server.url}#/d/landscape?p=import`);
    await page.reload();
    await askFor(page, "statement-job");
    await send(page);
    await expect(made(page)).toContainText(words.SUMMARY_KEPT);
    for (const what of ["accept", "discard"] as const) await expect(button(page, what)).toHaveCount(0);
    await expect(button(page, "next")).toBeVisible();
    expect(readProposal(server.root, "statement-job")?.by).toBe("engineer");
  });

  test("dp keeps no answer of a person who may not import, and says so before and after", async ({ page, server }) => {
    await buildAll(server);
    propose(server, "payments-service", "It takes payments.");
    accept(server, "statement-job", "It makes statements.");
    await signIn(page, "viewer");
    await openDigests(page);
    // One that nobody accepted is not told to this person; one of the project's files is.
    await expect(mark(page, "statement-job")).toHaveText("summary accepted");
    await expect(page.getByTestId("digests-waiting")).toHaveCount(0);
    await expect(at.row(page, "payments-service").getByTestId("digest-summary-state")).toHaveCount(0);
    await openDigest(page, "statement-job");
    await expect(page.getByTestId("digest-accepted")).toContainText("It makes statements.");
    await expect(button(page, "remove")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await openDigest(page, "payments-service");
    await expect(page.getByTestId("digest-summarise-hint")).toContainText(text.NOT_KEPT);
    await page.getByTestId("digest-summarise").click();
    let asked = 0;
    page.on("request", (r) => void (isDecision(r) && asked++));
    await send(page);
    await expect(made(page).getByTestId("digest-summary-text")).toHaveText(said("payments-service"));
    // Nothing stands above the answer that has a heading: its own is right below the title of the sheet.
    await expect(sheet(page).getByRole("heading").nth(1)).toHaveText("BMO's answer, sentence by sentence");
    await expect(sheet(page).getByRole("heading", { level: 3 })).toHaveCount(1);
    await expect(page.getByTestId("digest-not-kept")).toHaveText("The summary was not kept: You need the permission import here: the Viewer role does not hold it.");
    await expect(made(page)).not.toContainText(words.SUMMARY_KEPT);
    for (const what of ["accept", "discard", "next"] as const) await expect(button(page, what)).toHaveCount(0);
    await expect(page.getByTestId("digest-none-left")).toHaveCount(0);
    expect(asked).toBe(0);
    expect(readProposal(server.root, "payments-service")?.text).toBe("It takes payments.");
  });
});

test.describe("with the person's own agent", () => {
  test.use({ bmoFake: null });

  test("the reply that is pasted is kept in the same way", async ({ page, server }) => {
    await buildAll(server);
    await openDigests(page);
    await openDigest(page, "payments-service");
    await page.getByTestId("digest-summarise").click();
    await page.getByTestId("bmo-connect-use-handoff").click();
    await page.getByTestId("bmo-handoff-write").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    await page.getByText("or paste the answer here").click();
    await page.getByTestId("bmo-paste").fill(citedAnswer([{ text: "It takes payments.", cites: [{ kind: "fact", ref: "digest:payments-service:1" }] }]));
    await page.getByTestId("bmo-paste-check").click();
    await expect(made(page).getByTestId("digest-proposal")).toContainText("It takes payments.");
    await expect(mark(page, "payments-service")).toHaveText("summary waits for you");
    await button(page, "accept").click();
    await expect(mark(page, "payments-service")).toHaveText("summary accepted");
    await expect(button(page, "next")).toHaveText("Next: Payments Controller");
  });
});
