/** The guided import (COD-17, Wave 15a): the interview by keyboard alone, what each key does and does not do, leaving and coming back, unsaved and refused text, "Approve all", the draft and what comes after it, and who may only read. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { DiskCode } from "../../src/core/codeFiles.js";
import { ownFolderTest, withoutOwnFolders } from "../../src/core/codeView.js";
import { Drafts } from "../../src/core/drafts.js";
import { exportAssetsDir, initProject, Project } from "../../src/core/project.js";
import { exportHtml, writeExport } from "../../src/export/exportHtml.js";
import { loadInterview, saveInterview, scanProject } from "../../src/import/importStatus.js";
import { buildInterviewDraft } from "../../src/import/interviewBuild.js";
import type { InterviewCard, InterviewResponse, InterviewSection, InterviewValue } from "../../src/shared/types.js";
import { interviewPath } from "../../ui/src/pages/importRoute.js";
import { api, callAs, clickEmptyCanvas, confirmDialog, expect, node, openDiagram, ROLE_USERS, signIn, test, waitUntil, type Server } from "./fixtures.js";

// ---------------------------------------------------------------- a small repository, and the answers of a person

const json = (o: object) => JSON.stringify(o, null, 2);
/** Two programs, a database, an image dp knows nothing about, a service it knows (Stripe) and a package it does not. */
const REPO: Record<string, string> = {
  "README.md": "# Shop\n\nThe shop sells books to customers in three countries.\n",
  "compose.yml": `services:
  api:
    build: ./api
    ports: ["3000:3000"]
    environment:
      DATABASE_URL: postgres://orders-db:5432/shop
    depends_on: [orders-db]
  web:
    build: ./web
    ports: ["80:80"]
    environment:
      API_URL: http://api:3000
    depends_on: [api, assets]
  assets:
    image: example/assets
  orders-db:
    image: postgres:16
`,
  "api/Dockerfile": 'FROM node:20\nEXPOSE 3000\nCMD ["node", "src/index.js"]\n',
  "api/package.json": json({
    name: "shop-api",
    description: "The HTTP API of the shop.",
    scripts: { start: "node src/index.js" },
    dependencies: { express: "4", stripe: "14", "acme-tax-client": "1" },
  }),
  "api/src/index.ts": 'import { orders } from "./orders/index.js";\norders();\n',
  "api/src/orders/index.ts": 'import { pay } from "../payments/index.js";\nexport const orders = () => pay();\n',
  "api/src/orders/store.ts": "export const store = 1;\n",
  "api/src/payments/index.ts": "export const pay = () => 1;\n",
  "api/src/payments/card.ts": "export const card = 1;\n",
  "web/package.json": json({ name: "shop-web", description: "What customers open in the browser.", scripts: { start: "vite" }, dependencies: { react: "19", vite: "6" } }),
  "web/src/main.tsx": "export const page = 1;\n",
};

const STRIPE = "c1:system:Stripe";
const PACKAGES = "c1:deps:api";
const ACME = "c1:dep:npm:acme-tax-client";
const COMPANY = "c1:ask:company";

function putRepo(root: string): void {
  for (const [rel, text] of Object.entries(REPO)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}

const opened = (root: string) => {
  const main = new Project(root);
  return { main, drafts: new Drafts(main) };
};
/** The repository and its scan, on disk: a read-only server cannot be asked for one. */
function scanned(root: string): void {
  putRepo(root);
  const { main, drafts } = opened(root);
  const code = new DiskCode(root);
  scanProject(main, drafts, code, ownFolderTest(main, code));
}

type Said = [card: string, choice: string, values?: Record<string, InterviewValue>];
/** Answers on disk, one after another as a person gives them: an answer can add the question of the next one. */
function answered(root: string, ...said: Said[]): void {
  const { main, drafts } = opened(root);
  for (const [id, choice, values] of said) {
    const card = loadInterview(main, drafts)
      .plan!.sections.flatMap((s) => s.cards)
      .find((c) => c.id === id);
    if (!card) throw new Error(`No question ${id}`);
    saveInterview(main, drafts, { answers: { [id]: { choice, of: card.of, ...(values ? { values } : {}) } } }, { who: "Ann", now: new Date().toISOString(), mayLoosen: true });
  }
}
/** The draft of a part, made and applied on disk, and the scan after it. */
function brought(root: string, part: string): void {
  const { main, drafts } = opened(root);
  const code = new DiskCode(root);
  const made = buildInterviewDraft(main, drafts, withoutOwnFolders(main, code), { section: part, by: "Ann", now: new Date().toISOString() });
  drafts.apply(made.draftId);
  main.reloadIfChanged();
  scanProject(main, drafts, code, ownFolderTest(main, code));
}
/** Enough for a first draft: the system and Stripe. */
const FIRST: Said[] = [
  ["about:name", "set", { name: "Shop" }],
  [STRIPE, "yes"],
];

// ---------------------------------------------------------------- the page

const addressOf = (place: string) => interviewPath(...(place.split("|") as [string?, string?]));
/** Open the guided import: "" where the person left off, "c1" a part, "c1|c1:ask:company" one of its questions. */
async function openAt(page: Page, place = ""): Promise<void> {
  await page.getByTestId("breadcrumb").waitFor();
  await page.waitForFunction(() => /^#\/d\/./.test(window.location.hash)); // the app's own first move
  await page.evaluate((q) => (window.location.hash = `#/d/landscape?${q}`), new URLSearchParams({ p: place ? addressOf(place) : interviewPath() }).toString());
  await page.getByTestId("interview-page").waitFor();
}
const question = (page: Page, card: string) => page.locator(`[data-testid="iv-card"][data-card="${card}"]`);
/** The question is on screen and has the focus: a person can answer it with the next key. */
async function at(page: Page, card: string): Promise<void> {
  await expect(question(page, card)).toBeVisible();
  await expect(page.getByTestId("iv-question")).toBeFocused();
}
const row = (page: Page, card: string) => page.locator(`[data-testid="iv-rows"] [data-card="${card}"]`);

const interview = (server: Server): Promise<InterviewResponse> => api(server, "/import/interview");
async function part(server: Server, id: string): Promise<InterviewSection> {
  return (await interview(server)).sections!.find((s) => s.id === id)!;
}
async function cardOf(server: Server, id: string): Promise<InterviewCard | undefined> {
  return (await interview(server)).sections!.flatMap((s) => s.cards).find((c) => c.id === id);
}
const answersOf = async (server: Server): Promise<string[]> => (await interview(server)).sections!.flatMap((s) => s.cards.filter((c) => c.answer).map((c) => c.id));

/** Tab until the control is reached: it shows that a keyboard gets there. */
async function tabTo(page: Page, testId: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if ((await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))) === testId) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab does not reach ${testId}`);
}

test.use({ project: "empty" });

// ---------------------------------------------------------------- by keyboard

test("the whole interview with the keyboard alone: scan, answer, build, open the draft", async ({ page, server }) => {
  test.setTimeout(90_000);
  putRepo(server.root);
  const press = (key: string) => page.keyboard.press(key);
  await openAt(page);
  await expect(page.getByRole("heading", { name: "First dp reads the code." })).toBeFocused();
  await tabTo(page, "iv-scan");
  await press("Enter");

  // ---- About the system
  await at(page, "about:name");
  await expect(page.getByTestId("iv-position")).toHaveText("Question 1 of 12 · The system");
  await tabTo(page, "iv-field-name");
  await press("ControlOrMeta+a");
  await page.keyboard.type("Shop");
  await press("Enter");
  // A field that is needed and empty is said at the field, and gets the focus.
  await at(page, "about:purpose");
  await expect(page.getByTestId("iv-said")).toHaveText("Saved.");
  await press("Enter");
  await expect(page.getByTestId("iv-field-problem")).toBeVisible();
  await expect(page.getByTestId("iv-field-purpose")).toBeFocused();
  // Enter in a large text box is a new line; with Ctrl or Cmd it saves.
  await page.keyboard.type("Sells books,");
  await press("Enter");
  await page.keyboard.type("24/7.");
  await press("ControlOrMeta+Enter");
  await at(page, "about:users");
  await press("1");
  await expect(page.getByTestId("iv-tick-customers")).toBeFocused();
  await press("Space");
  await press("Enter");
  await at(page, "about:repos");
  await press("1");
  await at(page, "about:runtime");
  await press("1");
  await expect(page.getByTestId("iv-field-where")).toBeFocused();
  await page.keyboard.type("Hetzner, region 1");
  await press("Enter");
  await at(page, "about:depth");
  await press("2");
  for (const id of ["about:owner", "about:glossary", "about:audience", "about:material", "about:closed", "about:exclude"]) {
    await at(page, id);
    await press("0");
  }
  await expect(page.getByTestId("iv-section")).toHaveAttribute("data-section", "about");
  await expect(page.getByTestId("iv-question")).toBeFocused();
  await expect(page.getByTestId("iv-end")).toHaveText("All 12 questions are answered.");
  await tabTo(page, "iv-go-c1");
  await press("Enter");

  // ---- People and systems
  await at(page, STRIPE);
  await press("Enter");
  await at(page, PACKAGES);
  const before = (await part(server, "c1")).counts.total;
  await press("1");
  await expect(page.getByTestId("iv-tick-npm:acme-tax-client")).toBeFocused();
  await press("Space");
  await press("Enter");
  // What was ticked is asked about next, and the total grows by that question.
  await at(page, ACME);
  await expect(page.getByTestId("iv-said")).toContainText("1 question added.");
  await expect(page.getByTestId("iv-position")).toContainText(`of ${before + 1}`);
  await press("1");
  await expect(page.getByTestId("iv-field-name")).toBeFocused();
  await page.keyboard.type("Acme Tax");
  await press("Enter");
  await at(page, "c1:deps:web");
  await press("2");
  await at(page, "c1:person:customers");
  await tabTo(page, "iv-field-label");
  await page.keyboard.type("Buys books from");
  await tabTo(page, "iv-choice-yes");
  await press("Enter");
  for (const id of ["c1:ask:outside", COMPANY, "c1:ask:support", "c1:ask:inbound"]) {
    await at(page, id);
    await press("2");
  }
  // A page of rows: one press for what the code backs, and the focus goes to the row that still waits.
  await expect(page.getByTestId("iv-rows")).toHaveAttribute("data-page", "rows:lines");
  await expect(page.getByTestId("iv-question")).toBeFocused();
  await tabTo(page, "iv-approve-all");
  await press("Enter");
  await expect(row(page, `${ACME}~line`).locator("[data-row-name]")).toBeFocused();
  await tabTo(page, "iv-field-label");
  await page.keyboard.type("Asks for the tax of an order");
  await press("ControlOrMeta+Enter");
  await expect(page.getByTestId("iv-rows")).toHaveAttribute("data-page", "rows:descriptions");
  await tabTo(page, "iv-dont-know-rest");
  await press("Enter");
  await expect(page.getByTestId("iv-save")).toBeFocused();
  await press("Enter");

  // ---- the draft
  await expect(page.getByTestId("iv-section")).toHaveAttribute("data-section", "c1");
  await expect(page.getByTestId("iv-question")).toBeFocused();
  await tabTo(page, "iv-build-run");
  await press("Enter");
  await expect(page.getByTestId("iv-built")).toContainText("items are accepted, because a person approved them here.");
  await tabTo(page, "import-open-draft");
  await press("Enter");
  await expect(page.getByTestId("draft-banner")).toContainText("Import C1 (interview)");
  await expect(node(page, "shop")).toBeVisible();
  await expect(node(page, "acme-tax")).toBeVisible();
});

test("a held Enter answers one question, not the next one too", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "about|about:name");
  await at(page, "about:name");
  await page.keyboard.down("Enter");
  await at(page, "about:purpose");
  // The key is still down: each of these is a repeat.
  for (let i = 0; i < 5; i++) await page.keyboard.down("Enter");
  await page.waitForTimeout(300);
  await page.keyboard.up("Enter");
  await at(page, "about:purpose");
  await expect(page.getByTestId("iv-field-problem")).toHaveCount(0);
  expect(await answersOf(server)).toEqual(["about:name"]);
});

test("Enter does nothing on a question that the code does not back; a digit does", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "about|about:repos");
  await at(page, "about:repos");
  await expect(page.getByTestId("iv-keys")).not.toContainText("Enter");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  await at(page, "about:repos");
  expect(await answersOf(server)).toEqual([]);
  await page.keyboard.press("1");
  await at(page, "about:runtime");
  expect((await cardOf(server, "about:repos"))!.answer!.choice).toBe("whole");
  // Back with an arrow; Enter on an answered question goes on and changes nothing.
  await page.keyboard.press("ArrowLeft");
  await at(page, "about:repos");
  await expect(page.getByTestId("iv-choice-whole")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await at(page, "about:runtime");
});

test("digits and arrows typed in a text stay text", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "about|about:repos");
  await at(page, "about:repos");
  await page.getByTestId("iv-note-fold").locator("summary").click();
  const note = page.getByTestId("iv-note");
  await note.pressSequentially("Room 1, 2 or 0");
  await note.press("ArrowLeft");
  await note.press("ArrowRight");
  await expect(note).toHaveValue("Room 1, 2 or 0");
  await expect(note).toBeFocused();
  await at0(page, "about:repos");
  // In a one-line field too, and Enter there saves the answer it belongs to.
  await page.getByTestId("iv-choice-several").click();
  const repos = page.getByTestId("iv-field-repos");
  await repos.pressSequentially("shop-2, shop-3");
  await expect(repos).toHaveValue("shop-2, shop-3");
  await repos.press("ControlOrMeta+Enter");
  await at(page, "about:runtime");
  expect((await cardOf(server, "about:repos"))!.answer).toMatchObject({ choice: "several", note: "Room 1, 2 or 0" });
  await page.keyboard.press("ArrowLeft");
  await at(page, "about:repos");
  await expect(repos).toHaveValue("shop-2, shop-3");
});
/** The question is on screen, wherever the focus is. */
const at0 = (page: Page, card: string) => expect(question(page, card)).toBeVisible();

test.describe("over a diagram", () => {
  test.use({ project: "demo" });
  test("keys in the interview never reach the diagram below it", async ({ page, server }) => {
    const { main, drafts } = opened(server.root);
    const code = new DiskCode(server.root);
    scanProject(main, drafts, code, ownFolderTest(main, code));
    const read = async () => JSON.stringify([(await api(server, "/state")).elements, (await api(server, "/diagrams/landscape")).nodes]);
    await openDiagram(page, "landscape");
    const id = (await api(server, "/diagrams/landscape")).nodes[0].id as string;
    await clickEmptyCanvas(page);
    await node(page, id).click();
    const before = await read();
    await openAt(page, "about|about:repos");
    await at(page, "about:repos");
    for (const key of ["Delete", "Backspace", "ArrowDown", "ArrowUp", "l", "ControlOrMeta+d", "ControlOrMeta+z"]) await page.keyboard.press(key);
    await page.waitForTimeout(500);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    await expect(page.getByTestId("interview-page")).toBeVisible();
    expect(await read()).toBe(before);
  });
});

// ---------------------------------------------------------------- leaving and coming back

test("leave, reload, and come back to the question where you were", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page);
  await at(page, "about:name");
  await page.keyboard.press("Enter");
  await at(page, "about:purpose");
  await page.keyboard.press("0");
  await at(page, "about:users");

  await page.reload();
  await at(page, "about:users");
  await expect(page.getByTestId("iv-position")).toContainText("Question 3 of 12");

  await page.getByTestId("iv-close").click();
  const left = (await interview(server)).sections!.reduce((n, s) => n + s.counts.left, 0);
  await expect(page.getByTestId("import-questions")).toContainText(`${left} questions waiting: About 10`);
  await page.getByTestId("import-guide").click();
  await at(page, "about:users");
  // The answers given before are there, and can be taken away again.
  await page.getByTestId("iv-part-about").click();
  await page.getByTestId("iv-open-about:name").click();
  await at(page, "about:name");
  await expect(page.getByTestId("iv-answered")).toContainText("Answered");
  await page.getByTestId("iv-remove").click();
  await expect(page.getByTestId("iv-said")).toHaveText("Your answer is taken away.");
  await expect(page.getByTestId("iv-question")).toBeFocused();
  expect(await answersOf(server)).toEqual(["about:purpose"]);
});

test("the browser's Back leaves the part instead of going through its questions", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page);
  await page.getByTestId("iv-close").click();
  await page.getByTestId("import-guide").click();
  await at(page, "about:name");
  await page.keyboard.press("Enter");
  await at(page, "about:purpose");
  await page.keyboard.press("0");
  await at(page, "about:users");
  await page.getByTestId("iv-next").click();
  await at(page, "about:repos");
  await page.goBack();
  await expect(page.getByTestId("import-guide")).toBeVisible();
  await expect(page.getByTestId("interview-page")).toHaveCount(0);
  await page.goForward();
  await at0(page, "about:repos");
});

test("an address of a question that is gone says so and shows the part", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "c1|c1:system:Nothing");
  await expect(page.getByTestId("iv-gone")).toHaveText("That question is not in the list any more.");
  await expect(page.getByTestId("iv-first-open")).toBeVisible();
  await openAt(page, "c9");
  await expect(page.getByTestId("iv-no-part")).toBeVisible();
  // One that waits says what it waits for.
  await page.getByTestId("iv-part-c2").click();
  await expect(page.getByTestId("iv-why-not")).toContainText("Apply the C1 draft first");
});

// ---------------------------------------------------------------- text that is not saved

test("a note and a half-typed row ask before they are lost", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, `c1|${COMPANY}`);
  await at(page, COMPANY);
  await page.getByTestId("iv-note-fold").locator("summary").click();
  await page.getByTestId("iv-note").fill("Ask Kim about the ledger.");
  await page.getByTestId("iv-close").click();
  await expect(page.getByTestId("dialog")).toContainText("This question has text that is not saved.");
  await page.getByTestId("dialog-cancel").click();
  await expect(page.getByTestId("iv-note")).toHaveValue("Ask Kim about the ledger.");
  await expect(page.getByTestId("iv-note-fold")).toContainText("Pick an answer to save this note.");

  await page.getByTestId("iv-choice-some").click();
  await expect(page.getByTestId("iv-cell-name")).toBeFocused();
  await page.keyboard.type("Ledger");
  for (const leave of ["iv-next", "iv-previous", "iv-part-about"]) {
    await page.getByTestId(leave).click();
    await expect(page.getByTestId("dialog")).toContainText("This question has text that is not saved.");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("iv-cell-name")).toHaveValue("Ledger");
  }
  await page.getByTestId("iv-next").click();
  await confirmDialog(page);
  await at(page, "c1:ask:support");
  expect(await answersOf(server)).toEqual([]);
});

test("a page of rows asks as well, and typing in a row is an answer", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST);
  await openAt(page, "c1|rows:lines");
  const stripe = row(page, `${STRIPE}~line`);
  await stripe.getByTestId("iv-field-label").fill("Pays books through");
  await expect(stripe.locator("select[aria-label^='Answer']")).toHaveValue("yes");
  await expect(page.getByTestId("iv-save")).toHaveText("Save 1 answer");
  await page.getByTestId("iv-previous").click();
  await expect(page.getByTestId("dialog")).toContainText("These answers are not saved.");
  await page.getByTestId("dialog-cancel").click();
  // Ctrl or Cmd with Enter saves from the select as well: on this page the answers are selects.
  await stripe.locator("select[aria-label^='Answer']").focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await cardOf(server, `${STRIPE}~line`))!.answer?.values?.label).toBe("Pays books through");
});

test("a secret is refused where it was typed, and the text stays", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "about|about:repos");
  await page.getByTestId("iv-note-fold").locator("summary").click();
  const secret = "Sign in with password=hunter2hunter2 there";
  await page.getByTestId("iv-note").fill(secret);
  await page.getByTestId("iv-choice-whole").click();
  await expect(page.getByTestId("iv-refused")).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("iv-refused")).toContainText("This looks like it holds a secret value");
  await expect(page.getByTestId("iv-note")).toHaveValue(secret);
  await at0(page, "about:repos");
  expect(await answersOf(server)).toEqual([]);
  // Without it, the same answer is stored.
  await page.getByTestId("iv-note").fill("Kim has the password.");
  await expect(page.getByTestId("iv-refused")).toHaveCount(0);
  await page.getByTestId("iv-retry").or(page.getByTestId("iv-choice-whole")).first().click();
  await at(page, "about:runtime");

  // What is said about a whole part is held to the same rule.
  await page.getByTestId("iv-part-about").click();
  await page.getByTestId("iv-context-text").fill(secret);
  await page.getByTestId("iv-context-save").click();
  await expect(page.getByTestId("iv-context").getByTestId("iv-refused")).toBeVisible();
  await expect(page.getByTestId("iv-context-text")).toHaveValue(secret);
  await page.getByTestId("iv-context-text").fill("Split from the old shop in 2023.");
  await page.getByTestId("iv-context-save").click();
  await expect(page.getByTestId("iv-said")).toHaveText("The context is saved.");
  expect((await interview(server)).context.about!.text).toBe("Split from the old shop in 2023.");
});

// ---------------------------------------------------------------- the draft, and what comes after it

/** Build the part on screen, open its draft, apply it. */
async function buildAndApply(page: Page): Promise<void> {
  await page.getByTestId("iv-build-run").click();
  await page.getByTestId("import-open-draft").click();
  await page.getByTestId("draft-apply").click();
  await page.getByTestId("apply-confirm").click();
}

test("build, see in the review what dp could not check, apply, and go on with the containers", async ({ page, server }) => {
  test.setTimeout(60_000);
  scanned(server.root);
  answered(server.root, ...FIRST);
  await openAt(page, "c1");
  await expect(page.getByTestId("iv-end")).toContainText("still open");
  await page.getByTestId("iv-build-run").click();
  // The name of the system is the person's: dp accepts it and says that it could not check it.
  const built = page.getByTestId("iv-built-unchecked");
  await built.locator("summary").click();
  await expect(built).toContainText("Shop");
  await page.getByTestId("import-open-draft").click();
  const unchecked = page.getByTestId("review-unchecked");
  await unchecked.locator("summary").click();
  await expect(unchecked).toContainText("Shop");
  await expect(unchecked).toContainText("You accepted this; dp could not check it");

  // The interview knows the draft while it is open, and asks for no second one.
  await openAt(page, "c1");
  await expect(page.getByTestId("iv-open-draft")).toBeVisible();
  await expect(page.getByTestId("iv-build-run")).toHaveCount(0);
  await page.getByTestId("iv-open-draft").click();
  await page.getByTestId("draft-apply").click();
  await page.getByTestId("apply-confirm").click();
  const go = page.getByTestId("apply-go-on");
  await expect(go).toHaveText("Go on with the containers (C2)");
  await expect(go).toBeFocused();
  await page.keyboard.press("Enter");
  await at(page, "c2:api");
  await expect(page.getByTestId("draft-apply")).toHaveCount(0);
});

test("Approve all of these takes what the code backs and leaves the rest", async ({ page, server }) => {
  test.setTimeout(60_000);
  scanned(server.root);
  answered(server.root, ...FIRST);
  await openAt(page, "c1");
  await buildAndApply(page);
  await page.getByTestId("apply-go-on").click();
  await at(page, "c2:api");

  const own = "c2:line:web>assets";
  const lines = (await part(server, "c2")).cards.filter((c) => c.id.startsWith("c2:line:"));
  expect(lines.filter((c) => !c.backed).map((c) => c.id)).toEqual([own]);
  await openAt(page, `c2|${lines[0]!.id}`);
  const all = page.getByTestId("iv-approve-all");
  await expect(all).toHaveText(`Approve all of these (${lines.length - 1})`);
  await all.click();
  // The one it left out is next.
  await at(page, own);
  await expect(page.getByTestId("iv-said")).toContainText(`${lines.length - 1} answers saved.`);
  const after = (await part(server, "c2")).cards.filter((c) => c.id.startsWith("c2:line:"));
  expect(after.filter((c) => !c.answer).map((c) => c.id)).toEqual([own]);
  expect(after.filter((c) => c.answer).every((c) => c.answer!.all === true)).toBe(true);
  await expect(page.getByTestId("iv-approve-all")).toHaveCount(0);
});

test("inside a container: the files to open first, from what dp suggests, from the list and from a search", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST);
  brought(server.root, "c1");
  answered(server.root, ["c2:api", "yes"], ["c2:web", "yes"]);
  brought(server.root, "c2");
  await openAt(page, "c3|c3:ask:choose");
  await at(page, "c3:ask:choose");
  await page.getByTestId("iv-choice-set").click();
  await page.getByTestId("iv-tick-el:api").check();
  await page.getByTestId("iv-save").click();
  // Each container that is ticked is a part of its own in the list.
  await expect(page.getByTestId("iv-part-c3:api")).toContainText("Inside api");
  await page.getByTestId("iv-go-next").click();
  await at(page, "c3:api/src/orders");
  await page.getByTestId("iv-approve-all").click();
  await expect(page.getByTestId("iv-said")).toContainText("2 answers saved.");

  await openAt(page, "c3:api|rows:files");
  const orders = row(page, "c3:api/src/orders~files");
  await orders.locator("select[aria-label^='Answer']").selectOption("set");
  // Taking one takes its button away: the focus stays in the row, and the keys go on working.
  const taken = orders.getByRole("list", { name: "Chosen" });
  const inRow = () => orders.evaluate((el) => el.contains(document.activeElement));
  await orders
    .getByRole("button", { name: /^Take / })
    .first()
    .focus();
  await page.keyboard.press("Enter");
  await expect(taken.getByRole("listitem")).toHaveCount(1);
  await expect.poll(inRow).toBe(true);
  await orders.getByTestId("iv-file-pick").selectOption({ index: 1 });
  await orders.getByTestId("iv-file-add").click();
  await expect(taken.getByRole("listitem")).toHaveCount(2);
  await expect.poll(inRow).toBe(true);
  await orders.getByTestId("iv-search-q").fill("store");
  await page.keyboard.press("Enter");
  await orders.getByRole("button", { name: "Take store in api/src/orders/store.ts" }).click();
  await expect(taken).toContainText("store");
  await expect.poll(inRow).toBe(true);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await cardOf(server, "c3:api/src/orders~files"))!.answer?.values?.code).toHaveLength(3);
});

test("with no answer there is nothing to build, and the page says so", async ({ page, server }) => {
  scanned(server.root);
  await openAt(page, "c1");
  const build = page.getByTestId("iv-build-run");
  await expect(build).toHaveAttribute("aria-disabled", "true");
  await expect(build).toHaveAccessibleDescription(/\S/);
  await build.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("iv-section")).toBeVisible();
  expect((await api(server, "/state")).drafts).toEqual([]);
});

// ---------------------------------------------------------------- the Import page around it

test("the Import page starts with the guide; the manual steps stay folded until they are wanted", async ({ page, server }) => {
  putRepo(server.root);
  await page.getByTestId("breadcrumb").waitFor();
  await page.getByTestId("open-import").click();
  await expect(page.getByTestId("import-questions")).toHaveText("Scan the code to get the questions.");
  await expect(page.getByTestId("import-advanced")).not.toHaveAttribute("open", "");
  await page.getByTestId("import-guide").click();
  await page.getByTestId("iv-scan").click();
  await at(page, "about:name");
  // Nothing was sent to anyone.
  expect(server.outgoing).toEqual([]);
});

test("a name in a repository is text, whatever it looks like", async ({ page, server }) => {
  putRepo(server.root);
  const name = "<img src=x onerror=alert(1)>";
  fs.writeFileSync(path.join(server.root, "compose.yml"), `${REPO["compose.yml"]}  "odd":\n    image: "${name}"\n`);
  fs.writeFileSync(path.join(server.root, "README.md"), `# ${name}\n\n${name} is a shop.\n`);
  await openAt(page);
  await page.getByTestId("iv-scan").click();
  await at(page, "about:name");
  await page.keyboard.press("ArrowRight");
  await at(page, "about:purpose");
  await expect(page.locator("[data-testid='interview-page'] img")).toHaveCount(0);
});

test("every control of a question has a name, and the numbers of the parts are said with them", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, ...FIRST, [PACKAGES, "some", { items: { yes: ["npm:acme-tax-client"], no: ["npm:express"] } }]);
  const nameless = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[data-testid='interview-page'] :is(input, select, textarea, button)")]
        .filter((e) => {
          const by = e.getAttribute("aria-labelledby");
          const own =
            e.getAttribute("aria-label") ??
            (by
              ? by
                  .split(" ")
                  .map((i) => document.getElementById(i)?.textContent ?? "")
                  .join(" ")
              : "");
          const label = [...((e as HTMLInputElement).labels ?? [])].map((l) => l.textContent ?? "").join(" ");
          return !(own || label || (e.tagName === "BUTTON" ? (e.textContent ?? "") : "")).trim();
        })
        .map((e) => e.outerHTML.slice(0, 120)),
    );
  for (const [place, open] of [
    ["about|about:users", "iv-choice-set"],
    ["about|about:glossary", "iv-choice-set"],
    [`c1|${ACME}`, "iv-choice-system"],
    [`c1|${COMPANY}`, "iv-choice-some"],
    ["c1|rows:lines", null],
    ["c1", null],
  ] as const) {
    await openAt(page, place);
    await expect(page.getByTestId("iv-question")).toBeFocused();
    if (open) await page.getByTestId(open).click();
    expect(await nameless(), place).toEqual([]);
  }
  await expect(page.getByTestId("iv-part-c1")).toHaveAttribute("aria-label", /^People and systems: \d+ of \d+ answered$/);
  await expect(page.getByTestId("iv-part-c2")).toHaveAttribute("aria-label", "Containers: waits");
  await expect(page.getByTestId("iv-said")).toHaveAttribute("role", "status");
});

// ---------------------------------------------------------------- who may only read

test.describe("a viewer", () => {
  test.use({ users: { list: ROLE_USERS } });
  test("reads the answers and cannot give one", async ({ page, server }) => {
    scanned(server.root);
    answered(server.root, ...FIRST);
    await signIn(page, "viewer");
    await openAt(page, "about|about:name");
    await at(page, "about:name");
    await expect(page.getByTestId("iv-readonly")).toContainText("Your role cannot answer here. You can read the answers so far.");
    await expect(page.getByTestId("iv-read")).toContainText("Shop");
    await expect(page.getByTestId("iv-read")).toContainText("Answered by Ann");
    for (const id of ["iv-choice-set", "iv-choice-dont-know", "iv-note", "iv-save", "iv-remove", "iv-scan"]) await expect(page.getByTestId(id)).toHaveCount(0);
    // The arrows still go from question to question, and no key answers.
    await page.keyboard.press("0");
    await page.keyboard.press("ArrowRight");
    await at(page, "about:purpose");
    await expect(page.getByTestId("iv-read")).toContainText("Not answered yet.");
    await openAt(page, "c1");
    await expect(page.getByTestId("iv-build-run")).toHaveCount(0);
    await expect(page.getByTestId("iv-context")).toHaveCount(0);
    expect((await callAs(server, "viewer", "PUT", "/import/interview/answers", { body: { answers: { "about:purpose": null } } })).status).toBe(403);
  });
});

test.describe("a read-only server", () => {
  test.use({ readOnly: true });
  test("shows the interview and refuses answers", async ({ page, server }) => {
    scanned(server.root);
    answered(server.root, ...FIRST);
    await openAt(page, `c1|${STRIPE}`);
    await at(page, STRIPE);
    await expect(page.getByTestId("iv-readonly")).toHaveText("This server is read-only: answers and drafts are refused.");
    await expect(page.getByTestId("iv-read")).toContainText("Payments service");
    await expect(page.locator("[data-testid^='iv-choice-']")).toHaveCount(0);
    await openAt(page, "c1|rows:lines");
    await expect(page.getByTestId("iv-rows").locator("select, input, textarea")).toHaveCount(0);
    const r = await fetch(`${server.url}api/import/interview/answers`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answers: { [STRIPE]: null } }) });
    expect(r.status).toBe(403);
  });
});

test("the static export has no interview: not the page, not the way to it, not the answers", async ({ page }, testInfo) => {
  testInfo.skip(exportAssetsDir() === null, "The export UI is not built (static-export/)");
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-iv-export-"));
  try {
    const root = path.join(base, "project");
    initProject(root, { demo: true });
    fs.rmSync(path.join(root, "architecture", "drafts"), { recursive: true, force: true });
    scanned(root);
    answered(root, ["about:purpose", "set", { purpose: "Only the interview says this sentence." }]);
    const out = path.join(base, "site");
    const made = await exportHtml({ root, out, date: "2026-12-23" });
    writeExport(made.outDir, made.files);
    for (const [name, text] of made.files) expect(String(text).includes("Only the interview says this sentence."), name).toBe(false);
    await page.goto(`file://${out}/index.html#/d/landscape?${new URLSearchParams({ p: "import/interview/about" })}`);
    await page.getByTestId("snapshot-banner").waitFor();
    await waitUntil(async () => (await page.locator(".react-flow__node").count()) > 0);
    await expect(page.getByTestId("interview-page")).toHaveCount(0);
    await expect(page.getByTestId("open-import")).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __DP_EXPORT_MISSES__?: string[] }).__DP_EXPORT_MISSES__ ?? [])).toEqual([]);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
