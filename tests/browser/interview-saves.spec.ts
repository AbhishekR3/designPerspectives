/** The guided import while a request runs and after one is refused (COD-17, Wave 15a): a move during a save, text typed during it, "Try again", one draft per press, "Approve all of these" beside a half-given answer, options and files that are not added yet, where the focus and the reason of a refusal are, a new scan with its lost answers and folders added back, and files named on a question. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { DiskCode } from "../../src/core/codeFiles.js";
import { buildInterviewDraft } from "../../src/import/interviewBuild.js";
import { api, expect, node, openAdvanced, sizeTo, test, type Server } from "./fixtures.js";
import { ACME, answered, answersOf, at, at0, brought, cardOf, COMPANY, FIRST, interview, openAt, opened, PACKAGES, part, question, REPO, row, scanned, STRIPE } from "./interviewHelpers.js";

test.use({ project: "empty" });

const SAVES = "**/api/import/interview/answers";
const BUILDS = "**/api/import/interview/build";

/** Every request to `url` waits until the returned function is called; later ones run as usual. */
async function hold(page: Page, url: string): Promise<() => void> {
  let go!: () => void;
  const open = new Promise<void>((done) => (go = done));
  await page.route(url, async (route) => {
    await open;
    await route.continue();
  });
  return go;
}
/** Every request to `url` fails, until the returned function is called. */
async function failing(page: Page, url: string): Promise<() => Promise<void>> {
  await page.route(url, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "The disk is full." }) }));
  return () => page.unroute(url);
}
/** The save is on its way: the answers wait for it. */
const saving = (page: Page) => expect(page.getByTestId("iv-choice-dont-know")).toHaveAttribute("aria-disabled", "true");
const answerOf = async (server: Server, card: string) => (await cardOf(server, card))?.answer;
/** What the purpose is now: it is kept with the facts about the system (intake.json), not with the answer. */
const purposeOf = async (server: Server) => ((await cardOf(server, "about:purpose"))!.fields[0] as { value?: string }).value;
/** The Import page by its address (`p=`), once the app has made its own first move. */
async function importAt(page: Page, p: string): Promise<void> {
  await page.getByTestId("breadcrumb").waitFor();
  await page.waitForFunction(() => /^#\/d\/./.test(window.location.hash));
  await page.evaluate((to) => (window.location.hash = `#/d/landscape?${to}`), new URLSearchParams({ p }).toString());
  await page.getByTestId("import-page").waitFor();
}

// ---------------------------------------------------------------- while a save runs

test("a move made while an answer is saved waits for it, and dp does not move the person again", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "about|about:name");
  await at(page, "about:name");
  const go = await hold(page, SAVES);
  await page.keyboard.press("Enter");
  await saving(page);
  await page.getByTestId("iv-part-c1").click();
  await page.waitForTimeout(300);
  await at0(page, "about:name");
  await expect(page.getByTestId("dialog")).toHaveCount(0);
  go();
  await expect(page.getByTestId("iv-section")).toHaveAttribute("data-section", "c1");
  await page.waitForTimeout(400);
  await expect(page.getByTestId("iv-section")).toHaveAttribute("data-section", "c1");
  expect(await answersOf(server)).toEqual(["about:name"]);

  // The same for the way out: the text is on its way, so nothing asks about it, and dp does not open the page again.
  await openAt(page, "about|about:purpose");
  await at(page, "about:purpose");
  await page.getByTestId("iv-field-purpose").fill("Sells books.");
  const later = await hold(page, SAVES);
  await page.keyboard.press("ControlOrMeta+Enter");
  await saving(page);
  await page.getByTestId("iv-close").click();
  await page.waitForTimeout(300);
  await expect(page.getByTestId("dialog")).toHaveCount(0);
  later();
  await expect(page.getByTestId("import-guide")).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.getByTestId("interview-page")).toHaveCount(0);
  expect(await purposeOf(server)).toBe("Sells books.");
});

test("a move that waited for a save is not made when the save is refused", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "about|about:name");
  await at(page, "about:name");
  let go!: () => void;
  const open = new Promise<void>((done) => (go = done));
  await page.route(SAVES, async (route) => {
    await open;
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "The disk is full." }) });
  });
  await page.keyboard.press("Enter");
  await saving(page);
  await page.getByTestId("iv-part-c1").click();
  go();
  await expect(page.getByTestId("iv-refused")).toContainText("The disk is full.");
  await page.waitForTimeout(300);
  await at0(page, "about:name");
});

test("what is typed while a save runs stays, and is saved with the next one", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "about|about:purpose");
  await at(page, "about:purpose");
  const purpose = page.getByTestId("iv-field-purpose");
  await purpose.fill("Sells books.");
  const go = await hold(page, SAVES);
  await page.keyboard.press("ControlOrMeta+Enter");
  await saving(page);
  await page.keyboard.press("End");
  await page.keyboard.type(" In three countries.");
  go();
  await expect(page.getByTestId("iv-said")).toHaveText("Saved.");
  await at0(page, "about:purpose");
  await expect(purpose).toBeFocused();
  await expect(purpose).toHaveValue("Sells books. In three countries.");
  expect(await purposeOf(server)).toBe("Sells books.");
  // The question has its answer, so the way on saves the rest.
  await page.getByTestId("iv-next").click();
  await at(page, "about:users");
  expect(await purposeOf(server)).toBe("Sells books. In three countries.");
});

test("one press makes one draft, however often the key is pressed", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST);
  await openAt(page, "c1");
  const go = await hold(page, BUILDS);
  await page.getByTestId("iv-build-run").focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Enter");
  await expect(page.getByTestId("iv-build-run")).toHaveText("Building…");
  go();
  await expect(page.getByTestId("iv-built")).toBeVisible();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  await expect(page.getByTestId("iv-refused")).toHaveCount(0);
  await expect(page.getByTestId("iv-build-run")).toHaveCount(0);
  expect((await api(server, "/state")).drafts).toHaveLength(1);
});

test("text typed while the draft is built stays whole, with the focus in it", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST);
  await openAt(page, "c1");
  const go = await hold(page, BUILDS);
  await page.getByTestId("iv-build-run").click();
  await expect(page.getByTestId("iv-build-run")).toHaveText("Building…");
  const box = page.getByTestId("iv-context-text");
  await box.click();
  await page.keyboard.type("Ask Marta");
  go();
  await expect(page.getByTestId("iv-built")).toBeVisible();
  await page.keyboard.type(" about it, she knows the warehouse");
  await expect(box).toHaveValue("Ask Marta about it, she knows the warehouse");
  await expect(box).toBeFocused();
});

test("a build that is refused because its answers wait says which ones wait, and for what", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST);
  brought(server.root, "c1");
  answered(server.root, ["c2:line:web>assets", "yes", { label: "Loads pictures from" }]);
  await openAt(page, "c2");
  await page.getByTestId("iv-build-run").click();
  const refused = page.getByTestId("iv-build").getByTestId("iv-refused");
  await expect(refused).toContainText("No draft was made");
  await expect(refused.getByRole("listitem")).toHaveText([/web is not approved and not in the model\./]);
  await refused.getByRole("listitem").getByRole("button").click();
  await at(page, "c2:line:web>assets");
});

test("a draft that is made after the person left is in both lists of drafts", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST);
  await openAt(page, "c1");
  const go = await hold(page, BUILDS);
  await page.getByTestId("iv-build-run").click();
  await expect(page.getByTestId("iv-build-run")).toHaveText("Building…");
  await page.getByTestId("iv-close").click();
  await expect(page.getByTestId("import-drafts-empty")).toBeVisible();
  go();
  await expect(page.getByTestId("import-drafts")).toContainText("Import C1 (interview)");
  await expect(page.getByTestId("draft-list")).toContainText("Import C1 (interview)");
});

// ---------------------------------------------------------------- after a refusal

test("what is typed while the draft is opened is asked about, and a person who went to a question stays there", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST);
  const { main, drafts } = opened(server.root);
  buildInterviewDraft(main, drafts, new DiskCode(server.root), { section: "c1", by: "Ann", now: new Date().toISOString() });
  await openAt(page, "c1");
  const text = page.getByTestId("iv-context-text");
  // Which diagram the draft opens at.
  const CHANGES = "**/api/changes*";
  // What is there at the press is asked about at once, before anything is read.
  let reads = 0;
  page.on("request", (r) => void (/\/api\/changes/.test(r.url()) && reads++));
  await text.fill("Typed before");
  await page.getByTestId("iv-open-draft").click();
  await expect(page.getByTestId("dialog")).toContainText("The context is not saved.");
  await page.getByTestId("dialog-cancel").click();
  await expect(text).toHaveValue("Typed before");
  expect(reads).toBe(0);
  await text.fill("");

  let release = await hold(page, CHANGES);
  await page.getByTestId("iv-open-draft").click();
  await text.fill("Typed while the draft was on its way");
  release();
  await expect(page.getByTestId("dialog")).toContainText("The context is not saved.");
  await page.getByTestId("dialog-cancel").click();
  await expect(text).toHaveValue("Typed while the draft was on its way");
  await page.getByTestId("iv-context-save").click();
  await expect(page.getByTestId("iv-said")).toHaveText("The context is saved.");

  await page.unroute(CHANGES);
  release = await hold(page, CHANGES);
  await page.getByTestId("iv-open-draft").click();
  await page.getByTestId("iv-part-about").click();
  await expect(page.locator('[data-testid="iv-section"][data-section="about"]')).toBeVisible();
  const read = page.waitForResponse(CHANGES);
  release();
  await read;
  // Nothing comes after it, so there is nothing to wait for but the time a move would take.
  await page.waitForTimeout(500);
  await expect(page.locator('[data-testid="iv-section"][data-section="about"]')).toBeVisible();
  expect(page.url()).not.toContain("m=draft");

  await page.getByTestId("iv-part-c1").click();
  await page.getByTestId("iv-open-draft").click();
  await expect(page.getByTestId("interview-page")).toHaveCount(0);
  expect(page.url()).toContain("m=draft");
});

test("Take my answer away leaves what was not saved: the text and the note stay, in a question that is open now", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, FIRST[0]!, [STRIPE, "yes", { description: "Handles our payments" }]);
  await openAt(page, `c1|${STRIPE}`);
  await at(page, STRIPE);
  const description = page.getByTestId("iv-field-description");
  await description.fill("My own long sentence about Stripe");
  await page.getByTestId("iv-note-fold").locator("summary").click();
  await page.getByTestId("iv-note").fill("A note I typed");
  await page.getByTestId("iv-remove").click();
  await expect(page.getByTestId("iv-said")).toHaveText("Your answer is taken away.");
  expect(await answerOf(server, STRIPE)).toBeUndefined();
  await expect(question(page, STRIPE)).toHaveAttribute("data-state", "open");
  await expect(description).toHaveValue("My own long sentence about Stripe");
  await expect(page.getByTestId("iv-note")).toHaveValue("A note I typed");
  // What was part of the answer went with it.
  await expect(page.getByTestId("iv-choice-yes")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".iv-typed")).toHaveText("Pick an answer to save what you typed.");
  await expect(page.getByTestId("iv-question")).toBeFocused();
  await page.getByTestId("iv-next").click();
  await expect(page.getByTestId("dialog")).toContainText("not saved");
  await page.getByTestId("dialog-cancel").click();
  await page.getByTestId("iv-choice-yes").click();
  await expect.poll(() => answerOf(server, STRIPE)).toMatchObject({ choice: "yes", values: { description: "My own long sentence about Stripe" }, note: "A note I typed" });
});

test("what is typed while an answer is taken away stays, with the focus in it, and is no answer", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, FIRST[0]!, [STRIPE, "yes", { description: "Handles our payments" }]);
  await openAt(page, `c1|${STRIPE}`);
  await at(page, STRIPE);
  await page.getByTestId("iv-note-fold").locator("summary").click();
  const release = await hold(page, SAVES);
  await page.getByTestId("iv-remove").click();
  await saving(page);
  await page.getByTestId("iv-note").fill("Ask Ann about this");
  release();
  await expect(page.getByTestId("iv-said")).toHaveText("Your answer is taken away.");
  await expect(page.getByTestId("iv-note")).toHaveValue("Ask Ann about this");
  await expect(page.getByTestId("iv-note")).toBeFocused();
  // The answer's own text is gone, so dp's proposal is there again.
  await expect(page.getByTestId("iv-field-description")).toHaveValue("Payments service");
  await expect(page.getByTestId("iv-choice-yes")).toHaveAttribute("aria-pressed", "false");
});

test("Try again asks for the same thing again: taking an answer away, and approving a page of rows", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST);
  await openAt(page, "about|about:name");
  await at(page, "about:name");
  let up = await failing(page, SAVES);
  await page.getByTestId("iv-remove").click();
  await expect(page.getByTestId("iv-refused")).toContainText("Not saved: The disk is full.");
  await up();
  await page.getByTestId("iv-retry").click();
  await expect(page.getByTestId("iv-said")).toHaveText("Your answer is taken away.");
  expect(await answerOf(server, "about:name")).toBeUndefined();

  await openAt(page, "c1|rows:lines");
  up = await failing(page, SAVES);
  await page.getByTestId("iv-approve-all").click();
  await expect(page.getByTestId("iv-refused")).toContainText("The disk is full.");
  await up();
  await page.getByTestId("iv-retry").click();
  await expect.poll(async () => (await answerOf(server, `${STRIPE}~line`))?.all).toBe(true);
});

test("a refusal is over when the person goes on, and when what it was about is changed", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, FIRST[1]!);
  await openAt(page, "about|about:name");
  await at(page, "about:name");
  const up = await failing(page, SAVES);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("iv-refused")).toBeVisible();
  await up();
  await page.getByTestId("iv-next").click();
  await at(page, "about:purpose");
  await page.getByTestId("iv-previous").click();
  await at(page, "about:name");
  await expect(page.getByTestId("iv-refused")).toHaveCount(0);

  // A page of rows says which row, takes the person to its field, and stops saying it once that row is changed.
  await openAt(page, "c1|rows:lines");
  const stripe = row(page, `${STRIPE}~line`);
  const name = await stripe.locator("[data-row-name]").innerText();
  const label = stripe.getByTestId("iv-field-label");
  await expect(page.getByTestId(`iv-unsaved-${STRIPE}~line`)).toHaveCount(0);
  await label.fill("Signs in with password=hunter2hunter2");
  await expect(page.getByTestId(`iv-unsaved-${STRIPE}~line`)).toHaveText("not saved");
  await page.getByTestId("iv-save").click();
  const refused = page.getByTestId("iv-refused");
  await expect(refused).toContainText("Not saved.");
  await expect(refused.getByRole("listitem")).toContainText(`${name}: `);
  await expect(refused.getByRole("listitem")).toContainText("This looks like it holds a secret value");
  await expect(label).toBeFocused();
  await expect(label).toHaveAttribute("aria-invalid", "true");
  await refused.getByRole("button", { name, exact: true }).click();
  await expect(label).toBeFocused();
  await label.fill("Sends payment requests to");
  await expect(refused).toHaveCount(0);
});

test("a note alone is no answer of a row: the reason is said, and the focus is where it is given", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST);
  await openAt(page, "c1|rows:lines");
  const line = `${STRIPE}~line`;
  await page.getByTestId(`iv-details-${line}`).click();
  await row(page, line).getByTestId("iv-note").fill("Ask Kim.");
  await page.getByTestId("iv-save").click();
  const choice = page.getByTestId(`iv-answer-${line}`);
  await expect(choice).toBeFocused();
  await expect(choice).toHaveAttribute("aria-invalid", "true");
  await expect(choice).toHaveAccessibleDescription("Pick an answer for this one.");
  await expect(page.getByTestId("iv-told")).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("iv-told")).toContainText("Pick an answer for this one.");
  expect(await answerOf(server, line)).toBeUndefined();
});

test("an empty field is said again on each press, also when the focus is there already", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "about|about:name");
  await at(page, "about:name");
  await page.keyboard.press("Enter");
  await at(page, "about:purpose");
  const said = page.getByTestId("iv-said");
  await expect(said).toContainText("Saved.");
  await page.keyboard.press("Enter");
  const told = page.getByTestId("iv-told");
  await expect(told).toHaveAttribute("role", "alert");
  await expect(told).toContainText("is still empty.");
  await expect(page.getByTestId("iv-field-purpose")).toBeFocused();
  // "Saved." was about the question before this one.
  await expect(said).toHaveText("");
  // Another element each time: a screen reader says it again.
  await told.evaluate((e) => e.setAttribute("data-first", ""));
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(told).not.toHaveAttribute("data-first", "");
});

// ---------------------------------------------------------------- what counts as an answer, and what as unsaved

test("Approve all of these leaves a note alone and takes the answer that is picked on the question", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST);
  brought(server.root, "c1");
  const own = "c2:line:web>assets";
  await openAt(page, `c2|${own}`);
  await at(page, own);
  await page.getByTestId("iv-note-fold").locator("summary").click();
  await page.getByTestId("iv-note").fill("Ask Kim.");
  await page.getByTestId("iv-approve-all").click();
  await expect(page.getByTestId("iv-said")).toContainText("answers saved.");
  // dp cannot back this one: the note is no yes. It stays, with the person.
  await at0(page, own);
  await expect(page.getByTestId("iv-note")).toHaveValue("Ask Kim.");
  expect(await answerOf(server, own)).toBeUndefined();
  await page.getByTestId("iv-field-label").fill("Loads pictures from");
  await page.getByTestId("iv-choice-yes").click();
  await expect.poll(async () => await answerOf(server, own)).toMatchObject({ choice: "yes", note: "Ask Kim.", values: { label: "Loads pictures from" } });

  await openAt(page, "c2|c2:api");
  await at(page, "c2:api");
  await page.getByTestId("iv-choice-rename").click();
  await page.getByTestId("iv-choice-fields").getByTestId("iv-field-name").fill("Shop backend");
  await page.getByTestId("iv-approve-all").click();
  await expect.poll(async () => await answerOf(server, "c2:api")).toMatchObject({ choice: "rename", values: { name: "Shop backend" } });

  // Nothing to approve in a group dp backs nothing of, and no word about it.
  await openAt(page, "c1|c1:ask:support");
  await at(page, "c1:ask:support");
  await expect(page.locator("[data-testid^='iv-group-']")).toBeVisible();
  await expect(page.getByTestId("iv-approve-all")).toHaveCount(0);
  await expect(page.getByTestId("interview-page")).not.toContainText("dp could not back");
});

test("an option of one's own: Add keeps the focus, a save takes what is not added yet, and Back asks about it", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "about|about:users");
  await at(page, "about:users");
  await page.keyboard.press("1");
  const box = page.getByTestId("iv-add-who");
  await box.fill("Auditors");
  await page.getByTestId("iv-field-who").getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByTestId("iv-field-who").getByLabel("Auditors")).toBeChecked();
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("");

  await page.keyboard.type("Regulators");
  await page.goBack();
  await expect(page.getByTestId("dialog")).toContainText("This question has text that is not saved.");
  await page.getByTestId("dialog-cancel").click();
  await expect(box).toHaveValue("Regulators");
  await box.focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await at(page, "about:repos");
  expect((await answerOf(server, "about:users"))!.values!.who).toMatchObject({ yes: ["new:Auditors", "new:Regulators"] });
});

test("a click on Save reaches it with an option of one's own still in its box", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "about|about:users");
  await at(page, "about:users");
  await page.getByTestId("iv-choice-set").click();
  const box = page.getByTestId("iv-add-who");
  await box.fill("Auditors");
  // Nothing on the page may move when the box loses the focus: the button would not be under the pointer any more.
  await page.getByTestId("iv-save").click();
  await at(page, "about:repos");
  expect((await answerOf(server, "about:users"))!.values!.who).toMatchObject({ yes: ["new:Auditors"] });
});

test("I don't know puts the question on the checklist at once, and another answer takes it off", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, `c1|${COMPANY}`);
  await at(page, COMPANY);
  const list = page.getByTestId("checklist-open");
  await expect(list).toHaveAttribute("title", /: 0 open$/);
  await page.keyboard.press("0");
  await at(page, "c1:ask:support");
  await expect(list).toHaveAttribute("title", /: 1 open$/);
  await page.keyboard.press("ArrowLeft");
  await at(page, COMPANY);
  await page.getByTestId("iv-choice-none").click();
  await expect(list).toHaveAttribute("title", /: 0 open$/);
});

test("which parts talk to an outside system: ticks in a row, saved with the names on the lines", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST, ["c1:ask:outside", "some", { rows: [{ name: "Mail relay", what: "Sends mail through", way: "out" }] }]);
  brought(server.root, "c1");
  answered(server.root, ["c2:api", "yes"], ["c2:web", "yes"]);
  const mail = (await part(server, "c2")).cards.find((c) => c.id.startsWith("c2:touch:"))!.id;
  await openAt(page, `c2|${mail}`);
  const r = row(page, mail);
  const ticks = r.locator(".iv-ticks input[type=checkbox]");
  await page.getByTestId(`iv-answer-${mail}`).selectOption("parts");
  await expect(ticks.first()).toBeVisible();
  // Each box has room for its name: the field is as wide as the row.
  expect((await r.locator(".iv-ticks").boundingBox())!.width).toBeGreaterThan(300);
  await ticks.first().check();
  await expect(page.getByTestId(`iv-unsaved-${mail}`)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await answerOf(server, mail))?.choice).toBe("parts");
  expect(((await answerOf(server, mail))!.values!.parts as { yes: string[] }).yes).toHaveLength(1);
});

/** Stripe is called by the code of the api and calls the api back, a mail relay is outside too, and both parts are named. */
function bothWays(root: string): void {
  fs.mkdirSync(path.join(root, "api/src/hooks"), { recursive: true });
  fs.writeFileSync(path.join(root, "api/src/hooks/stripe.ts"), 'app.post("/webhooks/stripe", () => {});\n');
  fs.writeFileSync(path.join(root, "api/src/hooks/check.ts"), "export const check = 1;\n");
  scanned(root);
  answered(root, ...FIRST, ["c1:ask:outside", "some", { rows: [{ name: "Mail relay", what: "Sends mail through", way: "out" }] }]);
  answered(root, ["c1:webhook:/webhooks/stripe", "system", { who: `card:${STRIPE}`, label: "Confirms payments to" }]);
  brought(root, "c1");
  answered(root, ["c2:api", "yes"], ["c2:web", "yes"]);
}
const linesOn = (root: string): string[] => {
  const ws = opened(root).main.workspace;
  const all = [...ws.model.people, ...ws.model.softwareSystems.flatMap((x) => [x, ...(x.containers ?? []).flatMap((c) => [c, ...(c.components ?? [])])])];
  const name = new Map(all.map((x) => [x.id, x.name]));
  return all.flatMap((x) => (x.relationships ?? []).map((r) => `${name.get(r.sourceId)} -> ${name.get(r.destinationId)}: ${r.description}`)).sort();
};

test("a system that calls us and that we call: the way nobody asked about, and a line dp did not see", async ({ page, server }) => {
  bothWays(server.root);
  const TOUCH = "c2:touch:stripe";
  await openAt(page, `c2|${TOUCH}`);
  const r = row(page, TOUCH);
  await expect(r).toContainText("Which parts does Stripe call, or send something to?");
  // The part with the address Stripe calls is ticked already, and the words are those of the line of C1.
  await page.getByTestId(`iv-answer-${TOUCH}`).selectOption({ label: "It calls these parts…" });
  await expect(r.getByRole("checkbox", { name: /^api/ })).toBeChecked();
  await expect(r.getByRole("checkbox", { name: /^web/ })).not.toBeChecked();
  await expect(r.getByLabel("What passes along the line")).toHaveValue("Confirms payments to");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await answerOf(server, TOUCH))?.choice).toBe("parts");
  // The page knows it too: an address typed before that asks about what is not saved.
  await expect(page.getByTestId(`iv-unsaved-${TOUCH}`)).toHaveCount(0);

  const CALLS = "c2:ask:calls";
  await openAt(page, `c2|${CALLS}`);
  await at(page, CALLS);
  await page.getByTestId("iv-choice-some").click();
  const card = question(page, CALLS);
  const [from, to] = [card.getByLabel("From, row 1"), card.getByLabel("To, row 1")];
  await expect(from.locator('optgroup[label="Outside systems"] option')).toHaveText(["Mail relay", "Stripe"]);
  // Two systems that are not ours are no line of this diagram: said at the field, and nothing is lost.
  await from.selectOption({ label: "Stripe" });
  await to.selectOption({ label: "Mail relay" });
  await card.getByLabel("What passes, row 1").fill("Sends receipts through");
  await page.getByTestId("iv-save").click();
  await expect(to).toHaveAttribute("aria-invalid", "true");
  await expect(card).toContainText("“Stripe” and “Mail relay” are both outside the system: say which part one of them talks to.");
  await from.selectOption({ label: "web" });
  await page.getByTestId("iv-save").click();
  await expect.poll(async () => (await answerOf(server, CALLS))?.choice).toBe("some");
  brought(server.root, "c2");
  const lines = linesOn(server.root);
  expect(lines).toContain("Stripe -> api: Confirms payments to");
  expect(lines).toContain("web -> Mail relay: Sends receipts through");
});

test("the part of a container that takes the calls: who calls, which part, and the words of the model where none are typed", async ({ page, server }) => {
  bothWays(server.root);
  answered(server.root, ["c2:touch:stripe", "parts", { parts: { yes: ["card:c2:api"], no: [] }, label: "Confirms payments to" }]);
  brought(server.root, "c2");
  answered(server.root, ["c3:ask:choose", "set", { containers: { yes: ["el:api"], no: [] } }], ["c3:api/src/hooks", "yes"], ["c3:api/src/orders", "yes"]);
  const ENTRY = "c3:ask:api:entry";
  await openAt(page, `c3:api|${ENTRY}`);
  await at(page, ENTRY);
  await expect(page.getByTestId("iv-question")).toHaveText("Which part of api takes the calls that come in?");
  // By keyboard: the first field has the focus once the answer is picked.
  await page.keyboard.press("1");
  const card = question(page, ENTRY);
  const who = card.getByLabel("Who calls, row 1");
  await expect(who).toBeFocused();
  await expect(who.locator("option")).toContainText(["Choose…", "Stripe"]);
  await who.selectOption({ label: "Stripe" });
  await card.getByLabel("Part, row 1").selectOption({ label: "Hooks" });
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await answerOf(server, ENTRY))?.values?.rows).toEqual([{ from: "el:stripe", to: "card:c3:api/src/hooks" }]);
  brought(server.root, "c3:api");
  expect(linesOn(server.root)).toContain("Stripe -> Hooks: Confirms payments to");
  // It is asked once.
  expect((await cardOf(server, ENTRY))!.state).toBe("answered");
});

test("the same question while it is open which folders are one part: the list says that there is nothing to choose from yet", async ({ page, server }) => {
  for (const file of ["controllers/list.ts", "controllers/item.ts", "services/list.ts", "services/item.ts"]) {
    fs.mkdirSync(path.join(server.root, "web/src", path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(server.root, "web/src", file), "export const a = 1;\n");
  }
  bothWays(server.root);
  answered(server.root, ["c2:ask:calls", "some", { rows: [{ from: "el:mail-relay", to: "card:c2:web", what: "Sends bounces to" }] }]);
  const made = brought(server.root, "c2");
  // The report names the two ends of a line as people wrote them, never by their IDs.
  expect(made.report.created.map((x) => x.name)).toContain("Mail relay → web: Sends bounces to");
  answered(server.root, ["c3:ask:choose", "set", { containers: { yes: ["el:web"], no: [] } }]);
  const ENTRY = "c3:ask:web:entry";
  await openAt(page, `c3:web|${ENTRY}`);
  await at(page, ENTRY);
  await page.getByTestId("iv-choice-some").click();
  const part = question(page, ENTRY).getByLabel("Part, row 1");
  await expect(part.locator("option")).toHaveText(["Nothing to choose from yet"]);
  await openAt(page, "c3:web|c3:layers:web/src");
  await at(page, "c3:layers:web/src");
  await page.getByTestId("iv-choice-apart").click();
  await expect.poll(async () => (await answerOf(server, "c3:layers:web/src"))?.choice).toBe("apart");
  await openAt(page, `c3:web|${ENTRY}`);
  await at(page, ENTRY);
  await page.getByTestId("iv-choice-some").click();
  await expect(part.locator("option")).toHaveText(["Choose…", "Controllers", "Services"]);
});

// ---------------------------------------------------------------- where things are shown

test("in a small window the bar at the bottom never covers what has the focus", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, `c1|${STRIPE}`);
  await at(page, STRIPE);
  await sizeTo(page, 640, 480);
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    const covered = await page.evaluate(() => {
      const [on, bar] = [document.activeElement, document.querySelector(".iv-foot")];
      if (!on || !bar || on === document.body || bar.contains(on) || !document.querySelector("[data-testid='iv-card']")!.contains(on)) return null;
      const [a, b] = [on.getBoundingClientRect(), bar.getBoundingClientRect()];
      return a.bottom > b.top + 1 && a.top < b.bottom - 1 ? on.outerHTML.slice(0, 120) : null;
    });
    expect(covered).toBeNull();
  }
});

test("nor on a page of rows in a large window: the room that is kept free is as high as the bar that lies over them", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST);
  await openAt(page, "c1|rows:lines");
  await expect(page.getByTestId("iv-rows")).toBeVisible();
  const { free, bar, over } = await page.evaluate(() => {
    const foot = document.querySelector<HTMLElement>(".iv-foot")!;
    return { free: parseFloat(getComputedStyle(document.querySelector(".iv-main")!).scrollPaddingBottom), bar: foot.offsetHeight, over: getComputedStyle(foot).position };
  });
  expect(over).toBe("sticky");
  expect(free).toBeGreaterThanOrEqual(bar);
});

test("how deep to go: a small picture beside each answer, which a screen reader does not say", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "about|about:depth");
  await at(page, "about:depth");
  for (const id of ["c1", "c2", "c3"]) {
    const choice = page.getByTestId(`iv-choice-${id}`);
    await expect(choice.locator("[aria-hidden='true'] svg")).toBeVisible();
    await expect(choice).toHaveAccessibleName(/\S/);
  }
  await expect(page.getByTestId("iv-choice-dont-know").locator(".iv-picture")).toHaveCount(0);
});

test("the draft of the containers opens at the containers, with the focus on its review", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST);
  brought(server.root, "c1");
  answered(server.root, ["c2:api", "yes"], ["c2:web", "yes"]);
  await openAt(page, "c2");
  await page.getByTestId("iv-build-run").click();
  await page.getByTestId("import-open-draft").click();
  await expect(page.getByTestId("draft-banner")).toContainText("Import C2 (interview)");
  await expect(page).toHaveURL(/#\/d\/containers-shop/);
  await expect(page.getByTestId("review-title")).toBeFocused();
  await expect(node(page, "api")).toBeVisible();
  await expect(node(page, "web")).toBeVisible();
});

test("an address with a level opens the manual steps there, also when the Import page is on screen", async ({ page }) => {
  await importAt(page, "import");
  await expect(page.getByTestId("import-advanced")).not.toHaveAttribute("open", "");
  await importAt(page, "import/c2");
  await expect(page.getByTestId("import-advanced")).toHaveAttribute("open", "");
  await expect(page.getByTestId("bring-level")).toHaveValue("c2");
  await expect(page.getByTestId("bring-level")).toBeInViewport();
  // The same address after a reload is the same place.
  await page.reload();
  await expect(page.getByTestId("bring-level")).toHaveValue("c2");
  await expect(page.getByTestId("bring-level")).toBeInViewport();
});

// ---------------------------------------------------------------- a new scan, and files beside an answer

test("folders added back and a package that is gone: Scan again on the page, and the answer that lost its question", async ({ page, server }) => {
  for (const dir of ["api/src/third_party", "api/src/fixtures", "web/src/third_party", "web/src/examples"])
    for (const f of ["a.ts", "b.ts"]) {
      fs.mkdirSync(path.join(server.root, dir), { recursive: true });
      fs.writeFileSync(path.join(server.root, dir, f), "export const a = 1;\n");
    }
  scanned(server.root);
  answered(server.root, ...FIRST, [PACKAGES, "some", { items: { yes: ["npm:acme-tax-client"], no: ["npm:express"] } }], [ACME, "system", { name: "Acme Tax" }]);

  // One folder is added back on the Import page.
  await importAt(page, "import");
  await openAdvanced(page);
  const skipped = page.getByTestId("skipped-folders");
  await skipped.locator("summary").click();
  await page.getByTestId("add-back-api/src/third_party").click();
  await expect(skipped).toContainText("Added back");
  await expect(page.getByTestId("skipped-rescan")).toContainText("Scan again to see the folders you added back.");
  const folders = async () => (await answerOf(server, "about:folders"))?.values?.folders;
  expect(await folders()).toEqual({ "api/src/third_party": "back", "api/src/fixtures": "keep", "web/src/third_party": "keep", "web/src/examples": "keep" });

  // The question itself: a value for all of them changes nothing until its button is pressed.
  await openAt(page, "about|about:folders");
  await at(page, "about:folders");
  await page.getByTestId("iv-each-all").selectOption("leave");
  await expect(page.getByTestId("iv-each-web/src/examples").locator("select")).toHaveValue("keep");
  await page.getByTestId("iv-each-set").click();
  await expect(page.getByTestId("iv-each-web/src/examples").locator("select")).toHaveValue("leave");
  await page.getByTestId("iv-each-api/src/third_party").locator("select").selectOption("back");
  await page.getByTestId("iv-save").click();
  await expect.poll(folders).toEqual({ "api/src/third_party": "back" });
  // What dp leaves out completely is kept with the limits of the scan, where the Import page shows it.
  const intake = JSON.parse(fs.readFileSync(path.join(server.root, "architecture", "import", "intake.json"), "utf8")) as { scope: { exclude: string[] } };
  expect(intake.scope.exclude.sort()).toEqual(["api/src/fixtures", "web/src/examples", "web/src/third_party"]);

  // A package leaves the code: after the scan the answer about it has no question any more.
  const file = path.join(server.root, "api", "package.json");
  const pkg = JSON.parse(REPO["api/package.json"]!) as { dependencies: Record<string, string> };
  delete pkg.dependencies["acme-tax-client"];
  fs.writeFileSync(file, JSON.stringify(pkg));
  await openAt(page, "c1");
  await expect(page.getByTestId("iv-rescan")).toContainText("changed since the scan");
  await page.getByTestId("iv-rescan").getByTestId("iv-scan").click();
  await expect(page.getByTestId("iv-said")).toHaveText("The scan is done.");
  await expect(page.getByTestId("iv-rescan")).toHaveCount(0);
  await expect(page.getByTestId("iv-question")).toBeFocused();
  const dropped = page.getByTestId("iv-dropped");
  await expect(dropped).toContainText("Answers without a question (1)");
  await dropped.locator("summary").click();
  // What it was about in words: the ID of a question is no text for a reader.
  await expect(dropped.getByRole("listitem")).toContainText("npm package acme-tax-client answered by Ann");
  await expect(dropped).not.toContainText("c1:");
  await dropped.getByRole("button", { name: "Remove the answer about npm package acme-tax-client" }).click();
  await expect(page.getByTestId("iv-said")).toHaveText("The answer is taken away.");
  await expect(dropped).toHaveCount(0);
  expect((await interview(server)).dropped.map((d) => d.id)).not.toContain(ACME);

  // Parts dp found where no container of the model has its code: named, not lost.
  await openAt(page, "c3");
  await page.getByTestId("iv-unplaced").locator("summary").click();
  await expect(page.getByTestId("iv-unplaced")).toContainText("api/src/third_party");
});

test.describe("files beside an answer", () => {
  test.use({ opener: "stub" });
  test("a file of the code and one of this computer are named on a question, and are there after a reload", async ({ page, server }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-iv-file-"));
    try {
      const plan = path.join(dir, "plan.pdf");
      fs.writeFileSync(plan, "%PDF-1.4\n");
      scanned(server.root);
      await openAt(page, "about|about:repos");
      await at(page, "about:repos");
      const files = question(page, "about:repos").getByTestId("iv-files");
      await page.getByTestId("iv-note-fold").locator("summary").click();
      await page.getByTestId("iv-add-code-file").click();
      await page.getByTestId("pick-README.md").click();
      await expect(files).toContainText("README.md");
      await page.getByTestId("reference-local-button").click();
      await expect(page.getByTestId("reference-local-note")).toContainText("dp writes your home folder as ~/");
      await page.getByTestId("reference-local-path").fill(plan);
      await page.getByTestId("reference-local-save").click();
      await expect(files.getByRole("listitem")).toHaveCount(2);
      await expect(files).toContainText("plan.pdf");
      // A file alone is no answer: it waits for one, like a note.
      await expect(page.getByTestId("iv-note-fold")).toContainText("Pick an answer to save this note.");
      await page.getByTestId("iv-choice-whole").click();
      await at(page, "about:runtime");
      expect((await answerOf(server, "about:repos"))!.files).toHaveLength(2);

      await page.keyboard.press("ArrowLeft");
      await at(page, "about:repos");
      await page.reload();
      await at(page, "about:repos");
      await expect(files.getByRole("listitem")).toHaveCount(2);
      await files.getByRole("button", { name: "README.md", exact: true }).click();
      await expect(page.getByTestId("code-editor")).toHaveValue(/The shop sells books/);
      // Nothing was opened on this computer: the path is text.
      expect(server.opened).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
