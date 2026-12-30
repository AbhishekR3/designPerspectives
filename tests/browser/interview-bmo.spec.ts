/** BMO's suggestions in the guided import (COD-17, Wave 15b): they stand beside dp's proposal and count for nothing before a person saves them, by keyboard and in a narrow window too; what only BMO found; BMO's questions on the checklist; asking BMO, by dp or through the person's own chat app; and who only reads them. No model, no network: BMO's answers are written by hand and go in the way a person pastes them. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { DiskCode } from "../../src/core/codeFiles.js";
import { ownFolderTest } from "../../src/core/codeView.js";
import { createElement, createRelationship } from "../../src/core/modelEdits.js";
import { acceptedPath, presetRoles, rolesPath, serializeRoles } from "../../src/core/roles.js";
import { loadInterview, scanProject } from "../../src/import/importStatus.js";
import { createApp } from "../../src/server/app.js";
import type { ChecklistItem, ImportFile, InterviewCard, InterviewResponse } from "../../src/shared/types.js";
import { api, callAs, expect, ROLE_USERS, signIn, sizeTo, test, type Server } from "./fixtures.js";
import { answered, answersOf, at, brought, cardOf, interview, openAt, opened, part, question, row, scanned, STRIPE, tabTo, type Said } from "./interviewHelpers.js";

test.use({ project: "empty" });

// ---------------------------------------------------------------- what BMO said

const cite = (file: string, line: number, text: string) => ({ kind: "file" as const, path: file, lines: [line, line] as [number, number], text });

const REFUNDS = "Takes card payments and refunds";
/** Stripe in other words, a system dp did not see, the lines to both, a question and something BMO assumed. */
const C1: ImportFile = {
  schemaVersion: 1,
  level: "c1",
  objects: [
    { id: "shop", type: "system", name: "Shop" },
    { id: "stripe", type: "system", name: "Stripe", external: true, description: REFUNDS, evidence: [cite("api/package.json", 9, '"stripe"')] },
    { id: "warehouse", type: "system", name: "Warehouse", external: true, description: "Packs and ships the books", evidence: [cite("README.md", 3, "sells books")], confidence: "low" },
  ],
  relationships: [
    { source: "shop", target: "stripe", description: "Asks to take card payments" },
    { source: "shop", target: "warehouse", description: "Sends orders to pack to", technologies: ["HTTPS"] },
  ],
  questions: ["Which payment methods does the shop take?"],
  assumptions: ["All prices hold the tax already."],
};
/** Another name for api, a line the other way round, a label, and a part with its folder. */
const C2: ImportFile = {
  schemaVersion: 1,
  level: "c2",
  objects: [
    { id: "api", type: "container", parent: "shop", name: "Orders API", codePaths: ["api"] },
    { id: "web", type: "container", parent: "shop", name: "web", codePaths: ["web"] },
    { id: "orders-db", type: "container", parent: "shop", name: "orders-db" },
    { id: "card-check", type: "container", parent: "shop", name: "Card check", codePaths: ["api/src/payments"], evidence: [cite("api/src/payments/card.ts", 1, "card")] },
  ],
  relationships: [
    { source: "api", target: "web", description: "Pushes new prices to" },
    { source: "api", target: "orders-db", description: "Keeps the orders in" },
  ],
};
/** The parts of api, and where to start reading one. */
const C3: ImportFile = {
  schemaVersion: 1,
  level: "c3",
  objects: [
    { id: "orders", type: "component", parent: "api", name: "orders", codePaths: ["api/src/orders"], keyCode: [{ path: "api/src/orders/index.ts", name: "orders" }] },
    { id: "payments", type: "component", parent: "api", name: "payments", codePaths: ["api/src/payments"] },
  ],
  relationships: [],
};

const SYSTEM: Said = ["about:name", "set", { name: "Shop" }];
const USED: Said = [STRIPE, "yes"];

/** A change from the test itself: signed in as `by`, else through an app of its own on the folder, so that a read-only server has the answer too. */
async function post(server: Server, url: string, body: object, by?: string, method = "POST"): Promise<any> {
  if (by) {
    const r = await callAs(server, by, method, url, { body });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json;
  }
  const r = await createApp(server.root).request(`/api${url}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await r.text();
  expect(r.status, text).toBe(200);
  return JSON.parse(text);
}
/** BMO's answer beside the questions, the way a person brings it: dp writes the prompt for a chat app, and the reply is pasted. */
async function bmoSaid(server: Server, file: ImportFile, by?: string, container?: string): Promise<void> {
  const about = { task: "import-level", level: file.level, ...(container ? { container } : {}) };
  await post(server, "/import/handoff", { ...about, chat: true }, by);
  const { cards } = await post(server, "/import/handoff/result", { text: JSON.stringify(file), into: "cards", for: about }, by);
  expect(cards).toMatchObject({ stored: true });
}

const draftsOf = async (server: Server): Promise<unknown[]> => (await api(server, "/state")).drafts;
const checklist = async (server: Server): Promise<ChecklistItem[]> => (await api(server, "/checklist")).items;
/** A person answered the question on the checklist, and it was opened again: the text stays there. */
async function writtenBefore(server: Server, item: string, by?: string): Promise<void> {
  for (const body of [{ status: "done", answer: "Card and invoice" }, { status: "open" }]) await post(server, `/checklist/${item}`, body, by, "PATCH");
}
const byBmo = async (server: Server, section: string): Promise<InterviewCard[]> => (await part(server, section)).cards.filter((c) => c.basis === "bmo");
/** The buttons that fill something of BMO's in. */
const takes = (page: Page) => page.getByRole("button", { name: /: what BMO suggests for / });
const FILLED = "Filled in. Not saved yet.";
const HINT = "BMO's suggestions appear next to dp's. You decide on each one. No draft is made.";
const REPLACES = "A new answer replaces BMO's last one. Suggestions you have not used go away.";
/** The containers are in the model, and the parts of api and web are asked about. */
async function atParts(server: Server): Promise<void> {
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  brought(server.root, "c1");
  answered(server.root, ["c2:api", "yes"], ["c2:web", "yes"]);
  brought(server.root, "c2");
  answered(server.root, ["c3:ask:choose", "set", { containers: { yes: ["el:api", "el:web"], no: [] } }]);
}

/** Tab until the control with this name is reached: it shows that a keyboard gets there. */
async function tabToName(page: Page, name: RegExp): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (name.test((await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))) ?? "")) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab does not reach ${name}`);
}

// ---------------------------------------------------------------- beside dp's proposal

test("what BMO said is an answer to nothing: it stands beside dp's text, and Enter takes dp's", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  const before = await answersOf(server);
  await bmoSaid(server, C1);
  expect(await answersOf(server)).toEqual(before);
  expect(await draftsOf(server)).toEqual([]);

  await openAt(page, `c1|${STRIPE}`);
  await at(page, STRIPE);
  const hint = page.getByTestId("iv-hint-description");
  await expect(hint).toContainText(`BMO suggests “${REFUNDS}”`);
  await expect(hint).toContainText("What BMO points to: api/package.json");
  await expect(hint).toContainText("dp did not check what is written there.");
  await expect(page.getByTestId("iv-field-description")).toHaveValue("Payments service");
  await expect(takes(page)).toHaveCount(1);
  // The name of the button says which field and which card it is for.
  await expect(takes(page)).toHaveAccessibleName("Use this: what BMO suggests for What it does, in one sentence, Stripe");
  // Its description says what it would fill in.
  await expect(takes(page)).toHaveAccessibleDescription(new RegExp(REFUNDS));

  await page.keyboard.press("Enter");
  await expect(page.getByTestId("iv-said")).toHaveText("Saved.");
  const { answer } = (await cardOf(server, STRIPE))!;
  expect(answer?.choice).toBe("yes");
  expect(answer?.taken?.description).not.toBe("bmo");
  expect(JSON.stringify(answer)).not.toContain(REFUNDS);
});

test("with the keyboard: Use this fills the field and saves nothing, the next save keeps that it was BMO's", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await bmoSaid(server, C1);
  await openAt(page, `c1|${STRIPE}`);
  await at(page, STRIPE);
  const card = page.getByTestId("iv-card");
  await expect(card).toContainText("dp would write this.");
  await tabToName(page, /^Use this: what BMO suggests/);
  await page.keyboard.press("Enter");
  const field = page.getByTestId("iv-field-description");
  await expect(field).toBeFocused();
  await expect(card).not.toContainText("would write this");
  await expect(field).toHaveValue(REFUNDS);
  await expect(page.getByTestId("iv-aloud")).toHaveText(FILLED);
  await expect(page.getByTestId("iv-aloud")).toHaveAttribute("role", "status");
  await expect(page.getByTestId("iv-from-bmo-description")).toHaveText("from BMO, not saved");
  await expect(page.getByTestId("iv-hint-description")).toHaveCount(0);
  expect((await cardOf(server, STRIPE))!.answer).toBeUndefined();

  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByTestId("iv-said")).toHaveText("Saved.");
  expect((await cardOf(server, STRIPE))!.answer).toMatchObject({ choice: "yes", values: { description: REFUNDS }, taken: { description: "bmo" } });

  // Later it still says whose words they are, until a person writes others.
  // First the page has moved on: an address set before that is the one it has, and the question would not be opened again.
  await expect(question(page, STRIPE)).toHaveCount(0);
  await openAt(page, `c1|${STRIPE}`);
  await at(page, STRIPE);
  await expect(page.getByTestId("iv-from-bmo-description")).toHaveText("from BMO");
  await field.fill("Takes the money");
  await expect(page.getByTestId("iv-from-bmo-description")).toHaveCount(0);
});

test("what a button filled in is asked about before it is lost", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await bmoSaid(server, C1);
  await openAt(page, `c1|${STRIPE}`);
  await at(page, STRIPE);
  await takes(page).click();
  await page.getByTestId("iv-next").click();
  await expect(page.getByTestId("dialog")).toContainText("not saved");
  await page.getByTestId("dialog-cancel").click();
  await expect(page.getByTestId("iv-field-description")).toHaveValue(REFUNDS);
});

test("another name and another direction pick the answer they belong to, and wait for the save", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  brought(server.root, "c1");
  await bmoSaid(server, C2);

  await openAt(page, "c2|c2:api");
  await at(page, "c2:api");
  await page.getByRole("button", { name: "Use this name: what BMO suggests for Name, api" }).click();
  await expect(page.getByTestId("iv-choice-rename")).toHaveAttribute("aria-pressed", "true");
  const name = page.getByTestId("iv-choice-fields").getByTestId("iv-field-name");
  await expect(name).toHaveValue("Orders API");
  await expect(name).toBeFocused();
  await expect(page.getByTestId("iv-aloud")).toHaveText(FILLED);
  expect((await cardOf(server, "c2:api"))!.answer).toBeUndefined();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("iv-said")).toHaveText("Saved.");
  expect((await cardOf(server, "c2:api"))!.answer).toMatchObject({ choice: "rename", values: { name: "Orders API" }, taken: { name: "bmo" } });

  const line = "c2:line:web>api";
  await openAt(page, `c2|${line}`);
  await at(page, line);
  await expect(page.getByTestId("iv-hint-label")).toHaveCount(0);
  await page.getByRole("button", { name: /^Use this direction: what BMO suggests for / }).click();
  const turn = page.getByTestId("iv-choice-turn");
  await expect(turn).toHaveAttribute("aria-pressed", "true");
  await expect(turn).toBeFocused();
  await expect(page.getByTestId("iv-aloud")).toHaveText(FILLED);
  expect((await cardOf(server, line))!.answer).toBeUndefined();
  // BMO's words are for that direction, so they come once it is picked.
  await page.getByRole("button", { name: /^Use this: what BMO suggests for What passes along the line, / }).click();
  await expect(page.getByTestId("iv-field-label")).toHaveValue("Pushes new prices to");
  await page.getByTestId("iv-save").click();
  await expect.poll(async () => (await cardOf(server, line))!.answer).toMatchObject({ choice: "turn", values: { label: "Pushes new prices to" }, taken: { label: "bmo" } });
});

test("on an answered question a move asks before what a button filled in takes the answer's place, and text a person typed is saved on the way", async ({ page, server }) => {
  test.setTimeout(60_000);
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  brought(server.root, "c1");
  const line = "c2:line:web>api";
  answered(server.root, ["c2:api", "yes"], ["c2:web", "yes"], [line, "yes", { label: "Reads books from" }]);
  await bmoSaid(server, C2);
  const mine = { choice: "yes", values: { label: "Reads books from" } };

  await openAt(page, `c2|${line}`);
  await at(page, line);
  await page.getByRole("button", { name: /^Use this direction: what BMO suggests for / }).click();
  await page.getByTestId("iv-next").click();
  await expect(page.getByTestId("dialog")).toContainText("not saved");
  await page.getByTestId("dialog-cancel").click();
  await expect(page.getByTestId("iv-choice-turn")).toHaveAttribute("aria-pressed", "true");
  expect((await cardOf(server, line))!.answer).toMatchObject(mine);
  // An arrow is the same move, and to leave means that the person's answer stays.
  await page.getByTestId("iv-choice-turn").focus();
  await page.keyboard.press("ArrowRight");
  await page.getByTestId("dialog-confirm").click();
  await expect(page.locator(`[data-testid="iv-card"][data-card="${line}"]`)).toHaveCount(0);
  expect((await cardOf(server, line))!.answer).toMatchObject(mine);

  // A name of BMO's asks as well.
  await openAt(page, "c2|c2:api");
  await at(page, "c2:api");
  await page.getByRole("button", { name: /^Use this name: / }).click();
  await page.getByTestId("iv-previous").click();
  await page.getByTestId("dialog-confirm").click();
  expect((await cardOf(server, "c2:api"))!.answer).toMatchObject({ choice: "yes" });

  // The person's own words on an answered question go with the move, as they did.
  await openAt(page, `c2|${line}`);
  await at(page, line);
  await page.getByTestId("iv-field-label").fill("Asks for books");
  await page.getByTestId("iv-next").click();
  await expect.poll(async () => (await cardOf(server, line))!.answer).toMatchObject({ choice: "yes", values: { label: "Asks for books" } });
  await expect(page.getByTestId("dialog")).toHaveCount(0);
});

test("the second click of a double click on Use this direction saves nothing", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  brought(server.root, "c1");
  await bmoSaid(server, C2);
  const line = "c2:line:web>api";
  await openAt(page, `c2|${line}`);
  await at(page, line);
  const button = page.getByRole("button", { name: /^Use this direction: what BMO suggests for / });
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  let saves = 0;
  page.on("request", (r) => void (r.method() === "PUT" && saves++));
  await page.mouse.click(x, y);
  // BMO's line goes with the first click, so the answer itself is under the pointer now.
  await expect(page.getByTestId("iv-choice-turn")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(([a, b]) => document.elementFromPoint(a!, b!)?.closest("button")?.dataset.testid, [x, y])).toBe("iv-choice-turn");
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await expect(page.getByTestId("iv-aloud")).toHaveText(FILLED);
  // Answers are saved one after another, so a save that was sent is seen once the next one is in.
  await page.getByTestId("iv-save").click();
  await expect.poll(async () => (await cardOf(server, line))!.answer).toMatchObject({ choice: "turn" });
  expect(saves).toBe(1);
});

test("a double click on the button of BMO's text keeps BMO's text, and one on dp's keeps dp's", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  await bmoSaid(server, C1);
  await openAt(page, `c1|${STRIPE}`);
  await at(page, STRIPE);
  const field = page.getByTestId("iv-field-description");
  const dps = await field.inputValue();
  expect(dps).not.toBe(REFUNDS);
  // One text takes the place of the other below the field, so after the first click the other button is under the pointer.
  for (const [name, other, holds] of [
    [/^Use this: what BMO suggests for /, /^Use it: what dp proposes for /, REFUNDS],
    [/^Use it: what dp proposes for /, /^Use this: what BMO suggests for /, dps],
  ] as const) {
    const button = page.getByRole("button", { name });
    await button.scrollIntoViewIfNeeded();
    const box = (await button.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.click(x, y);
    await expect(field).toHaveValue(holds);
    expect(await page.evaluate(([a, b]) => document.elementFromPoint(a!, b!)?.closest("button")?.getAttribute("aria-label"), [x, y])).toMatch(other);
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await expect(page.getByRole("button", { name: other })).toBeVisible();
    await expect(field).toHaveValue(holds);
  }
});

test("a double click on a text of the code takes that text, not the one that stands there next", async ({ page, server }) => {
  scanned(server.root);
  fs.writeFileSync(path.join(server.root, "api", "README.md"), "# API\n\nTakes the orders of the shop.\n");
  const { main, drafts } = opened(server.root);
  const code = new DiskCode(server.root);
  scanProject(main, drafts, code, ownFolderTest(main, code));
  answered(server.root, SYSTEM);
  brought(server.root, "c1");
  await openAt(page, "c2|c2:api");
  await at(page, "c2:api");
  const field = page.getByTestId("iv-field-description");
  await expect(field).toHaveValue("The HTTP API of the shop.");
  const button = page.getByRole("button", { name: /^Use this: “Takes the orders of the shop\.”/ });
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.click(x, y);
  await expect(field).toHaveValue("Takes the orders of the shop.");
  expect(await page.evaluate(([a, b]) => document.elementFromPoint(a!, b!)?.closest("button")?.getAttribute("aria-label"), [x, y])).toMatch(/^Use this: “The HTTP API of the shop\.”/);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await page.mouse.move(0, 0);
  await expect(button).toHaveCount(0);
  await expect(field).toHaveValue("Takes the orders of the shop.");
});

test("asked again: BMO's words that a person approved are still in the field, and still BMO's after the save", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  brought(server.root, "c1");
  await bmoSaid(server, C2);
  await openAt(page, "c2|c2:api");
  await at(page, "c2:api");
  await page.getByRole("button", { name: /^Use this name: / }).click();
  await page.getByTestId("iv-save").click();
  const answer = async () => (await cardOf(server, "c2:api"))!.answer;
  await expect.poll(answer).toMatchObject({ choice: "rename", values: { name: "Orders API" }, taken: { name: "bmo" } });
  const { at: first } = (await answer())!;

  const manifest = path.join(server.root, "api", "package.json");
  fs.writeFileSync(manifest, fs.readFileSync(manifest, "utf-8").replace("The HTTP API of the shop.", "Takes the orders of the shop."));
  const { main, drafts } = opened(server.root);
  const code = new DiskCode(server.root);
  scanProject(main, drafts, code, ownFolderTest(main, code));
  expect((await cardOf(server, "c2:api"))!.state).toBe("changed");

  await page.reload();
  await openAt(page, "c2|c2:api");
  await at(page, "c2:api");
  // dp's own old text gives way to its new one.
  await expect(page.getByTestId("iv-field-description")).toHaveValue("Takes the orders of the shop.");
  await page.getByTestId("iv-choice-rename").click();
  const fields = page.getByTestId("iv-choice-fields");
  await expect(fields.getByTestId("iv-field-name")).toHaveValue("Orders API");
  await expect(fields.getByTestId("iv-from-bmo-name")).toHaveText("from BMO");
  await fields.getByTestId("iv-save").click();
  await expect.poll(async () => (await answer())!.at).not.toBe(first);
  expect(await answer()).toMatchObject({ choice: "rename", values: { name: "Orders API" }, taken: { name: "bmo" } });
});

test("Use these files adds BMO's files to those a person picked", async ({ page, server }) => {
  test.setTimeout(60_000);
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  brought(server.root, "c1");
  answered(server.root, ["c2:api", "yes"], ["c2:web", "yes"]);
  brought(server.root, "c2");
  answered(server.root, ["c3:ask:choose", "set", { containers: { yes: ["el:api"], no: ["el:web"] } }]);
  answered(server.root, ...(await part(server, "c3:api")).cards.filter((c) => /^c3:api\/src\/(orders|payments)$/.test(c.id)).map((c): Said => [c.id, c.choices[0]!.key]));
  await bmoSaid(server, C3, undefined, "api");
  const files = (await part(server, "c3:api")).cards.find((c) => /orders~files$/.test(c.id))!;
  await openAt(page, "c3:api|rows:files");
  const orders = row(page, files.id);
  await page.getByTestId(`iv-answer-${files.id}`).selectOption("set");
  await orders.getByTestId("iv-file-pick").selectOption("api/src/orders/store.ts");
  // Picked and not added yet: it is one of the person's too.
  await orders.getByRole("button", { name: /^Use these files: / }).click();
  await expect(orders.getByRole("list", { name: "Chosen" }).locator(".key-code-chip")).toHaveText(["api/src/orders/store.ts", "api/src/orders/index.ts: orders"]);
  await expect(orders.getByTestId("iv-hint-code")).toHaveCount(0);
  await expect(page.getByTestId("iv-aloud")).toHaveText(FILLED);
  // Something in the list is BMO's until the person changes it.
  await expect(page.getByTestId(`iv-unsaved-${files.id}`)).toHaveText("from BMO, not saved");
  await page.getByTestId("iv-save").click();
  const stored = async () => (await cardOf(server, files.id))!.answer;
  await expect.poll(stored).toMatchObject({ choice: "set", values: { code: [{ path: "api/src/orders/store.ts" }, { path: "api/src/orders/index.ts", name: "orders" }] } });
  expect((await stored())!.taken?.code).toBe("bmo");
});

// ---------------------------------------------------------------- several at once

test("Approve all of these sends nothing of BMO's, on a page of rows and in a group", async ({ page, server }) => {
  test.setTimeout(60_000);
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  await bmoSaid(server, C1);
  const line = `${STRIPE}~line`;
  await openAt(page, "c1|rows:lines");
  await expect(row(page, line).getByTestId("iv-hint-label")).toContainText("BMO suggests “Asks to take card payments”");
  const all = page.getByTestId("iv-approve-all");
  await expect(page.getByTestId("iv-takes-dps")).toHaveText("This takes dp's texts. To use one of BMO's, press its button first.");
  await expect(all).toHaveAccessibleDescription("This takes dp's texts. To use one of BMO's, press its button first.");
  await all.click();
  await expect.poll(async () => (await cardOf(server, line))!.answer?.all).toBe(true);
  expect(JSON.stringify((await cardOf(server, line))!.answer)).not.toContain("Asks to take card payments");

  brought(server.root, "c1");
  await bmoSaid(server, C2);
  // The model changed on disk, behind the page.
  await page.reload();
  const stored = "c2:line:api>orders-db";
  await openAt(page, `c2|${stored}`);
  await at(page, stored);
  await expect(page.getByTestId("iv-hint-label")).toContainText("Keeps the orders in");
  await expect(page.getByTestId("iv-takes-dps")).toHaveText("This takes dp's texts. To use one of BMO's, open its question.");
  await expect(all).toHaveAccessibleDescription("This takes dp's texts. To use one of BMO's, open its question.");
  await all.click();
  await expect.poll(async () => (await cardOf(server, stored))!.answer?.all).toBe(true);
  expect(JSON.stringify((await cardOf(server, stored))!.answer)).not.toContain("Keeps the orders in");
  // What only BMO found is still to answer.
  expect((await byBmo(server, "c2")).some((c) => c.answer)).toBe(false);
});

test("Approve all of these says nothing of BMO where BMO said nothing", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  await openAt(page, "c1|rows:lines");
  await expect(page.getByTestId("iv-approve-all")).toBeVisible();
  await expect(page.getByTestId("iv-takes-dps")).toHaveCount(0);
});

test("in a row, Use this makes an answer that says it is from BMO and not saved", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  await bmoSaid(server, C1);
  const line = `${STRIPE}~line`;
  await openAt(page, "c1|rows:lines");
  const stripe = row(page, line);
  await stripe.getByRole("button", { name: "Use this: what BMO suggests for What passes along the line, Stripe" }).click();
  await expect(stripe.getByTestId("iv-field-label")).toBeFocused();
  await expect(stripe.getByTestId("iv-field-label")).toHaveValue("Asks to take card payments");
  await expect(page.getByTestId(`iv-unsaved-${line}`)).toHaveText("from BMO, not saved");
  await expect(page.getByTestId(`iv-answer-${line}`)).toHaveValue("yes");
  await expect(page.getByTestId("iv-aloud")).toHaveText(FILLED);
  // It is the person's own answer now, so nothing is left to approve.
  await expect(page.getByTestId("iv-approve-all")).toHaveCount(0);
  expect((await cardOf(server, line))!.answer).toBeUndefined();
  await expect(page.getByTestId("iv-save")).toHaveText("Save 1 answer");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await cardOf(server, line))!.answer).toMatchObject({ choice: "yes", values: { label: "Asks to take card payments" }, taken: { label: "bmo" } });
});

// ---------------------------------------------------------------- what only BMO found

test("what only BMO found: everything a yes would write is in view, Enter and Approve all leave it alone, a no is kept", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await bmoSaid(server, C1);
  const found = await byBmo(server, "c1");
  const [thing, line] = [found.find((c) => c.id.includes(":object:"))!, found.find((c) => c.id.includes(":line:"))!];
  expect(found).toHaveLength(2);
  await openAt(page, "c1|rows:bmo");
  await expect(page.getByTestId("iv-question")).toHaveText("Which of these belong in the picture?");
  const [warehouse, sends] = [row(page, thing.id), row(page, line.id)];
  for (const r of [warehouse, sends]) await expect(r).toContainText("BMO suggests");
  await expect(warehouse).toContainText("Is it part of the picture?");
  await expect(warehouse).toContainText("BMO is not sure about this one");
  await expect(warehouse.getByTestId("iv-field-name")).toHaveValue("Warehouse");
  await expect(warehouse.getByTestId("iv-field-description")).toHaveValue("Packs and ships the books");
  await expect(warehouse.getByTestId("iv-saw")).toContainText("What BMO points to");
  await expect(warehouse.getByTestId("iv-saw")).toContainText("dp did not check what is written there.");
  await expect(warehouse.getByTestId("iv-saw")).not.toContainText("What dp saw");
  await expect(sends.getByTestId("iv-field-label")).toHaveValue("Sends orders to pack to");
  await expect(sends.getByTestId("iv-field-technology")).toHaveValue("HTTPS");
  // What is asked comes before what a yes would write, and the answer says it to a screen reader.
  const answer = page.getByTestId(`iv-answer-${thing.id}`);
  await expect(answer).toHaveAccessibleDescription(/^BMO suggests .* Is it part of the picture\? BMO is not sure about this one/);
  const [asks, name] = [warehouse.getByText("Is it part of the picture?"), warehouse.getByTestId("iv-field-name")];
  expect((await asks.boundingBox())!.y).toBeLessThan((await name.boundingBox())!.y);

  await expect(page.getByTestId("iv-question")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("iv-approve-all")).toHaveCount(0);
  await expect(page.getByTestId(`iv-answer-${thing.id}`)).toHaveValue("");

  await page.getByTestId(`iv-answer-${thing.id}`).selectOption("yes");
  await page.getByTestId(`iv-answer-${line.id}`).selectOption("no");
  await expect(page.getByTestId("iv-save")).toHaveText("Save 2 answers");
  await page.getByTestId("iv-save").click();
  await expect.poll(async () => (await cardOf(server, thing.id))?.answer?.choice).toBe("yes");
  expect((await cardOf(server, line.id))?.answer?.choice).toBe("no");
  // Nothing of BMO's is kept with a "No", so the row says how to see it again, and the answer still reads as what it is.
  await openAt(page, "c1|rows:bmo");
  await expect(row(page, line.id)).toContainText('To see again what BMO said, pick "Not answered" and save.');
  await expect(page.getByTestId(`iv-answer-${line.id}`).locator("option:checked")).toHaveText("No");
  // The same answer of BMO's again asks nothing anew.
  await bmoSaid(server, C1);
  expect((await byBmo(server, "c1")).map((c) => c.answer?.choice).sort()).toEqual(["no", "yes"]);
});

test("a part only BMO found shows the files a yes would link", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  brought(server.root, "c1");
  await bmoSaid(server, C2);
  const thing = (await byBmo(server, "c2")).find((c) => c.id.includes(":object:"))!;
  await openAt(page, "c2|rows:bmo");
  await expect(row(page, thing.id).getByTestId("iv-its-files")).toContainText("api/src/payments");
});

// ---------------------------------------------------------------- BMO's questions

test("BMO's questions are the last part, and an answer goes onto the checklist and nowhere else", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await bmoSaid(server, C1);
  expect((await interview(server)).sections!.at(-1)!.id).toBe("bmo");
  const before = await answersOf(server);
  await openAt(page, "bmo");
  await expect(page.getByTestId("iv-check-end")).toContainText("Your answers go onto the checklist.");
  for (const id of ["iv-build-run", "iv-context", "iv-ask"]) await expect(page.getByTestId(id)).toHaveCount(0);

  const cards = await byBmo(server, "bmo");
  const [methods, tax] = [cards.find((c) => /payment methods/.test(JSON.stringify(c)))!, cards.find((c) => /hold the tax/.test(JSON.stringify(c)))!];
  await page.getByTestId("iv-first-open").click();
  await expect(page.getByTestId("iv-rows")).toBeVisible();
  await expect(row(page, methods.id)).toContainText("BMO asks");
  await row(page, methods.id).getByTestId("iv-field-text").fill("Card and invoice");
  // What is right instead is asked for, and can be left out.
  await page.getByTestId(`iv-answer-${tax.id}`).selectOption({ label: "That is not right…" });
  await expect(row(page, tax.id).getByTestId("iv-field-text")).toHaveValue("");
  await page.getByTestId("iv-save").click();
  const item = async (text: RegExp) => (await checklist(server)).find((i) => text.test(i.text))!;
  await expect.poll(async () => await item(/payment methods/)).toMatchObject({ status: "done", answer: "Card and invoice" });
  await expect.poll(async () => (await item(/hold the tax/)).status).toBe("wrong");
  expect((await item(/hold the tax/)).answer ?? "").toBe("");

  await openAt(page, "bmo|rows:bmo");
  await expect(row(page, methods.id).getByTestId("iv-field-text")).toHaveValue("Card and invoice");
  await page.getByTestId(`iv-answer-${methods.id}`).selectOption({ label: "I don't know" });
  await page.getByTestId("iv-save").click();
  await expect.poll(async () => (await item(/payment methods/)).status).toBe("skipped");
  // interview.json holds none of it.
  expect((await answersOf(server)).filter((id) => !id.startsWith("check:"))).toEqual(before);
  expect(fs.readFileSync(path.join(server.root, "architecture", "import", "interview.json"), "utf-8")).not.toMatch(/check:|Card and invoice/);
});

/** Every question of a part that is still open: "I don't know". */
function restUnknown(root: string, section: string): void {
  const { main, drafts } = opened(root);
  for (;;) {
    const card = loadInterview(main, drafts)
      .plan!.sections.find((s) => s.id === section)!
      .cards.find((c) => c.state === "open" || c.state === "changed");
    if (!card) return;
    answered(root, [card.id, "dont-know"]);
  }
}

test("the end of BMO's questions leads to the part whose answers wait for their draft", async ({ page, server }) => {
  test.setTimeout(60_000);
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  brought(server.root, "c1");
  await bmoSaid(server, { ...C2, questions: C1.questions });
  answered(server.root, ["c2:api", "yes"]);
  const next = page.getByTestId("iv-go-next");
  const look = async () => {
    await page.reload();
    await openAt(page, "bmo");
    await expect(page.getByTestId("iv-check-end")).toBeVisible();
  };
  // People and systems is in the model, and still has questions; the containers are what the person works on.
  expect((await part(server, "c1")).counts.left).toBeGreaterThan(0);
  await look();
  await expect(next).toHaveText("Go on with the containers (C2)");

  restUnknown(server.root, "c2");
  expect((await part(server, "c2")).ready).toBe(1);
  await look();
  await expect(next).toHaveText("Build the draft of Containers (1 answer ready)");
  await next.click();
  await expect(page.getByTestId("iv-section")).toHaveAttribute("data-section", "c2");
  await page.getByTestId("iv-build-run").click();
  await expect(page.getByTestId("iv-built")).toBeVisible();

  // The draft is there: nothing is left to build, only the questions of the other parts.
  await look();
  await expect(next).toHaveText("Go on with About the system");
  for (const s of ["about", "c1"]) restUnknown(server.root, s);
  await look();
  await expect(next).toHaveCount(0);
});

test("a text a person wrote at a question of BMO's is not called BMO's when the question is open again", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await bmoSaid(server, C1);
  const { id } = (await checklist(server)).find((i) => /payment methods/.test(i.text))!;
  await writtenBefore(server, id);
  await openAt(page, "bmo|rows:bmo");
  const methods = row(page, `check:${id}`);
  const field = methods.getByTestId("iv-field-text");
  await expect(field).toHaveValue("Card and invoice");
  await field.fill("Cash");
  await expect(methods).toContainText("Written before: “Card and invoice”");
  await expect(methods).not.toContainText("BMO suggests");
  await methods.getByRole("button", { name: "Use it: what was written before for My answer" }).click();
  await expect(field).toHaveValue("Card and invoice");
});

// ---------------------------------------------------------------- asking

test("through a chat app: the prompt, a reply that cannot be read, the reply beside the questions, and the way to the first suggestion", async ({ page, server }) => {
  test.setTimeout(60_000);
  scanned(server.root);
  answered(server.root, SYSTEM);
  const before = await answersOf(server);
  // A quiet way there from every question, until BMO was asked.
  await openAt(page, `c1|${STRIPE}`);
  await at(page, STRIPE);
  await page.getByTestId("iv-ask-link").click();
  const ask = page.getByTestId("iv-ask");
  await expect(ask).toBeFocused();
  await expect(ask).toHaveText("Ask BMO about this level");
  await expect(ask).toHaveAccessibleDescription(HINT);
  await expect(page.getByTestId("iv-ask-bmo").locator(".pill-badge").first()).toHaveText("needs an LLM");
  await expect(page.getByTestId("iv-ask-again")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(ask).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("iv-own-why")).toHaveText("No LLM is connected. Use your own coding agent or chat app here, or connect an LLM.");
  await expect(page.getByTestId("iv-own-why").getByRole("link", { name: "connect an LLM" })).toHaveAttribute("href", "#/settings/credentials");

  const chat = page.getByRole("checkbox", { name: "I use a chat app that cannot open files" });
  await chat.check();
  await page.getByTestId("iv-own-write").click();
  await expect(page.getByTestId("iv-own-copy-prompt")).toBeVisible();
  await expect(page.getByTestId("handoff-told")).toHaveText("BMO is told your answers about the system.");
  // A chat app gets the prompt itself, an agent one line: the other way needs another prompt.
  await chat.uncheck();
  await expect(page.getByTestId("iv-own-copy-prompt")).toHaveCount(0);
  await page.getByTestId("iv-own-write").click();
  await expect(page.getByTestId("iv-own-line")).toContainText("prompt.md");
  await expect(page.getByTestId("iv-own")).toContainText("2. When it is done, add its answer to the questions.");
  await chat.check();
  await page.getByTestId("iv-own-write").click();
  await expect(page.getByTestId("iv-own-copy-prompt")).toBeVisible();

  // The person goes on with the questions while the chat app works, and comes back.
  await page.getByTestId("iv-first-open").click();
  await at(page, STRIPE);
  await openAt(page, "c1");
  const reply = page.getByTestId("iv-own-reply");
  await expect(reply).toBeVisible();
  await page.getByTestId("iv-own-cards").click();
  await expect(page.getByTestId("iv-own-problems")).toContainText("Paste the reply first.");
  await expect(reply).toBeFocused();
  await reply.fill("Sure! I will look at it.");
  await page.getByTestId("iv-own-cards").click();
  await expect(page.getByTestId("iv-own-paste-problem")).toBeVisible();
  await expect(reply).toHaveValue("Sure! I will look at it.");
  await expect(page.getByTestId("iv-own-draft")).toHaveText("Make a draft instead");
  await expect(page.getByTestId("iv-own-cards")).toHaveText("Add it to the questions");

  await reply.fill(JSON.stringify(C1));
  await page.getByTestId("iv-own-cards").click();
  await expect(page.getByTestId("bmo-cards")).toHaveAttribute("data-stored", "true");
  await expect(page.getByTestId("iv-own")).toHaveCount(0);
  await expect(page.getByTestId("iv-ask-run")).toContainText("BMO's last answer:");
  await expect(page.getByTestId("bmo-cards")).toContainText("People and systems: BMO made");
  // The next answer takes the place of this one.
  await expect(page.getByTestId("iv-ask-again")).toHaveText(REPLACES);
  await expect(ask).toHaveAccessibleDescription(`${HINT} ${REPLACES}`);
  const first = page.getByTestId("bmo-cards-first");
  await expect(first).toHaveText("Go to the first suggestion");
  await expect(first).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(takes(page).first()).toBeVisible();
  await expect(page.getByTestId("iv-question")).toBeFocused();
  await expect(page.getByTestId("iv-ask-link")).toHaveCount(0);
  expect(await answersOf(server)).toEqual(before);
  expect(await draftsOf(server)).toEqual([]);
});

test("the own agent chosen in this browser while the project has an LLM: a line leads to its preview, and back to the steps", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  const settings = { enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": 200_000 } };
  await post(server, "/bmo/settings", settings, undefined, "PUT");
  await page.evaluate(() => window.localStorage.setItem("dp.bmoConnect", "handoff"));
  await openAt(page, "c1");
  await page.getByTestId("iv-ask").click();
  await expect(page.getByTestId("iv-own-write")).toBeVisible();
  await expect(page.getByTestId("bmo-connected")).toContainText("An LLM is connected for this project.");
  await page
    .getByTestId("iv-own-reply")
    .first()
    .evaluate((el) => el.closest("details")?.setAttribute("open", ""));
  await page.getByTestId("iv-own-reply").fill("What my agent said");
  const swap = page.getByTestId("bmo-connected-switch");
  await swap.click();
  const sheet = page.getByTestId("bmo-sheet");
  await expect(sheet.getByTestId("bmo-send")).toHaveText("Send to BMO");
  await expect(page.getByTestId("iv-own")).toHaveCount(0);
  expect(await page.evaluate(() => window.localStorage.getItem("dp.bmoConnect"))).toBeNull();
  expect(server.outgoing).toEqual([]);
  await sheet.getByTestId("bmo-cancel").click();
  await expect(swap).toHaveText("Use my own agent or chat app");
  // A question and back: no sheet opens by itself, and the way back is still there.
  await openAt(page, "c1|c1:ask:support");
  await openAt(page, "c1");
  await expect(swap).toHaveText("Use my own agent or chat app");
  await page.waitForTimeout(500);
  await expect(sheet).toHaveCount(0);
  await swap.click();
  // The steps are back with what was typed there.
  await expect(page.getByTestId("iv-own-reply")).toHaveValue("What my agent said");
  // It is asked about before the page is loaded again for a new version of dp, also while its field is not on the page.
  await openAt(page, "c1|c1:ask:support");
  await expect(page.getByTestId("iv-own-reply")).toHaveCount(0);
  await page.route(/\/api\/state(\?|$)/, async (r) => {
    const response = await r.fetch();
    await r.fulfill({ response, json: { ...((await response.json()) as object), dp: "99.1.0" } });
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByTestId("report-action").click();
  await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
  await page.getByTestId("dialog-cancel").click();
  await openAt(page, "c1");
  // There and back inside the sheet: the page's own steps take its place, and it asks for nothing that is refused.
  await swap.click();
  await expect(sheet.getByTestId("bmo-send")).toBeVisible();
  await sheet.getByTestId("bmo-connected-switch").click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("iv-own-reply")).toHaveValue("What my agent said");
  expect(server.outgoing).toEqual([]);
});

test("an answer with questions only: the result says so, and leads to BMO's first question", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await chatSteps(page);
  await page.getByTestId("iv-own-write").click();
  await page.getByTestId("iv-own-reply").fill(JSON.stringify({ schemaVersion: 1, level: "c1", objects: [], relationships: [], questions: C1.questions } satisfies ImportFile));
  await page.getByTestId("iv-own-cards").click();
  await expect(page.getByTestId("bmo-cards")).toContainText("BMO made no suggestions. It asks 1 question.");
  const first = page.getByTestId("bmo-cards-first");
  await expect(first).toHaveText("Go to BMO's first question");
  await first.click();
  await expect(page.getByTestId("iv-rows")).toContainText("Which payment methods does the shop take?");
});

test("a draft instead: the reply goes with what it is about, and the result names the part and is read out once", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await chatSteps(page);
  await page.getByTestId("iv-own-write").click();
  await page.getByTestId("iv-own-reply").fill(JSON.stringify(C1));
  const sent = page.waitForRequest("**/api/import/handoff/result");
  await page.getByTestId("iv-own-draft").click();
  expect((await sent).postDataJSON().for).toEqual({ task: "import-level", level: "c1" });
  const result = page.getByTestId("iv-ask-result");
  await expect(result).toContainText("People and systems: the draft is ready.");
  await expect(result).toHaveAttribute("role", "status");
  await expect(result.getByRole("status")).toHaveCount(0);
  await expect(page.getByTestId("iv-ask-hint")).toHaveText("BMO's suggestions appear next to dp's. You decide on each one.");
});

test("a prompt for another part takes the place of this one: its place says so, and a reply for it is not added", async ({ page, server }) => {
  test.setTimeout(60_000);
  await atParts(server);
  await chatSteps(page, "c3:api");
  await page.getByTestId("iv-own-write").click();
  await expect(page.getByTestId("iv-own-copy-prompt")).toBeVisible();
  await page.getByTestId("iv-own-reply").fill(JSON.stringify(C3));
  await openAt(page, "c3:web");
  await page.getByTestId("iv-ask").click();
  await page.getByTestId("iv-own-write").click();
  await expect(page.getByTestId("iv-own-copy-prompt")).toBeVisible();

  await openAt(page, "c3:api");
  await expect(page.getByTestId("iv-own-gone")).toHaveText(
    "The prompt you wrote here is gone: dp keeps one at a time, and the last one was for inside web. Press “Write the prompt” here first. An answer you have already can be pasted after that.",
  );
  await expect(page.getByTestId("iv-own-copy-prompt")).toHaveCount(0);
  const reply = page.getByTestId("iv-own-reply");
  await expect(reply).toHaveValue(JSON.stringify(C3));
  await page.getByTestId("iv-own-cards").click();
  await expect(page.getByTestId("iv-own-problems-detail")).toHaveText("The last prompt dp wrote was for inside web. Press “Write the prompt” here, then paste this answer again.");
  await expect(page.getByTestId("iv-own-problems-copy")).toHaveCount(0);
  await expect(reply).toHaveValue(JSON.stringify(C3));
  expect((await interview(server)).bmo?.runs ?? {}).toEqual({});

  await page.getByTestId("iv-own-write").click();
  await expect(page.getByTestId("iv-own-copy-prompt")).toBeVisible();
  await expect(page.getByTestId("iv-own-gone")).toHaveCount(0);
  await page.getByTestId("iv-own-cards").click();
  await expect(page.getByTestId("bmo-cards")).toContainText("Inside api: BMO made");
  expect(Object.keys((await interview(server)).bmo!.runs)).toEqual(["c3:api"]);
});

/** Every request to `url` waits until the returned function is called; later ones run as usual. */
async function held(page: Page, url: string): Promise<() => void> {
  let go!: () => void;
  const open = new Promise<void>((done) => (go = done));
  await page.route(url, async (route) => {
    await open;
    await route.continue();
  });
  return go;
}
/** The steps for a chat app, open at the part. */
async function chatSteps(page: Page, section = "c1"): Promise<void> {
  await openAt(page, section);
  await page.getByTestId("iv-ask").click();
  await page.getByTestId("iv-own-chat").check();
}
/** Away to a question, by the button a person uses. */
async function toQuestion(page: Page): Promise<void> {
  await page.getByTestId("iv-first-open").click();
  await expect(page.getByTestId("iv-card")).toBeVisible();
}
const back = async (page: Page, section = "c1") => {
  await page.getByTestId(`iv-part-${section}`).click();
  await expect(page.getByTestId("iv-section")).toBeVisible();
};

test("a reply that was pasted, why it was refused and what came of it are still there after a look at a question", async ({ page, server }) => {
  test.setTimeout(60_000);
  scanned(server.root);
  answered(server.root, SYSTEM);
  await post(server, "/import/handoff", { task: "import-level", level: "c1", chat: true });
  await chatSteps(page);
  // The prompt was written before this visit.
  await page.getByTestId("iv-own-have").locator("summary").click();
  await page.getByTestId("iv-own-reply").fill("Sure! I will look at it.");
  await toQuestion(page);
  await back(page);
  await expect(page.getByTestId("iv-own-reply")).toBeVisible();
  await expect(page.getByTestId("iv-own-reply")).toHaveValue("Sure! I will look at it.");

  await page.getByTestId("iv-own-cards").click();
  await expect(page.getByTestId("iv-own-paste-problem")).toBeVisible();
  await toQuestion(page);
  await back(page);
  await expect(page.getByTestId("iv-own-paste-problem")).toBeVisible();
  await expect(page.getByTestId("iv-own-reply")).toHaveValue("Sure! I will look at it.");

  await page.getByTestId("iv-own-reply").fill(JSON.stringify(C1));
  await page.getByTestId("iv-own-cards").click();
  const made = page.getByTestId("bmo-cards");
  await expect(made).toContainText("BMO made");
  const said = await made.innerText();
  await toQuestion(page);
  await back(page);
  await expect(page.getByTestId("iv-question")).toBeFocused();
  expect(await made.innerText()).toBe(said);
  await expect(page.getByTestId("iv-own")).toHaveCount(0);
  // Asked again: what came of the last time is over.
  await page.getByTestId("iv-ask").click();
  await expect(made).toHaveCount(0);
  await expect(page.getByTestId("iv-own-reply")).toHaveValue("");
});

test("an answer that is read while the person is at a question is on the part's page when they come back, also when they come back first", async ({ page, server }) => {
  test.setTimeout(60_000);
  scanned(server.root);
  answered(server.root, SYSTEM);
  let go: () => void = () => undefined;
  let open = Promise.resolve();
  const wait = () => (open = new Promise<void>((done) => (go = done)));
  await page.route("**/api/import/handoff/result", async (route) => {
    await open;
    await route.continue();
  });
  await chatSteps(page);
  await page.getByTestId("iv-own-write").click();
  await page.getByTestId("iv-own-reply").fill("Not JSON");

  // A refusal, while the person is away.
  wait();
  await page.getByTestId("iv-own-cards").click();
  await toQuestion(page);
  const refused = page.waitForResponse("**/api/import/handoff/result");
  go();
  await refused;
  await back(page);
  await expect(page.getByTestId("iv-own-paste-problem")).toBeVisible();

  // The person is back before it is read: the page says that it still is, then what came of it.
  await page.getByTestId("iv-own-reply").fill(JSON.stringify(C1));
  wait();
  await page.getByTestId("iv-own-cards").click();
  await toQuestion(page);
  await back(page);
  await expect(page.getByTestId("iv-own-cards")).toHaveText("Reading…");
  go();
  await expect(page.getByTestId("bmo-cards")).toHaveAttribute("data-stored", "true");
  await expect(page.getByTestId("iv-own")).toHaveCount(0);
  await expect(page.getByTestId("bmo-cards-first")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(takes(page).first()).toBeVisible();
});

for (const [press, says] of [
  ["iv-own-cards", "BMO made"],
  ["iv-own-draft", "the draft is ready"],
] as const)
  test(`text typed while the answer is read stays whole, with the focus in it (${press})`, async ({ page, server }) => {
    scanned(server.root);
    answered(server.root, SYSTEM);
    const go = await held(page, "**/api/import/handoff/result");
    await chatSteps(page);
    await page.getByTestId("iv-own-write").click();
    await page.getByTestId("iv-own-reply").fill(JSON.stringify(C1));
    await page.getByTestId(press).click();
    await expect(page.getByTestId(press)).toHaveText("Reading…");
    const box = page.getByTestId("iv-context-text");
    await box.click();
    await page.keyboard.type("Ask Marta");
    go();
    await expect(page.getByTestId("iv-ask-result")).toContainText(says);
    await expect(page.getByTestId("iv-own")).toHaveCount(0);
    await page.keyboard.type(" about it, she knows the warehouse");
    await expect(box).toHaveValue("Ask Marta about it, she knows the warehouse");
    await expect(box).toBeFocused();
    await expect(page.getByTestId("dialog")).toHaveCount(0);
  });

test("a person in the box for the reply goes on there when the prompt comes, and when it could not be written again", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await chatSteps(page);
  const write = page.getByTestId("iv-own-write");
  const reply = page.getByTestId("iv-own-reply");
  await page.getByTestId("iv-own-have").locator("summary").click();
  const come = await held(page, "**/api/import/handoff");
  await write.click();
  await expect(write).toHaveText("Writing…");
  await reply.click();
  await page.keyboard.type("[]");
  await page.keyboard.press("ArrowLeft");
  come();
  await expect(page.getByTestId("iv-own-copy-prompt")).toBeVisible();
  await page.keyboard.type("1");
  await expect(reply).toHaveValue("[1]");

  await page.unroute("**/api/import/handoff");
  let refuse!: () => void;
  const open = new Promise<void>((done) => (refuse = done));
  await page.route("**/api/import/handoff", async (route) => {
    await open;
    await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ detail: "Scan the code again first." }) });
  });
  await write.click();
  await expect(write).toHaveText("Writing…");
  await reply.click();
  await page.keyboard.press("End");
  refuse();
  await expect(page.getByTestId("iv-own-problems")).toContainText("Scan the code again first.");
  await page.keyboard.type(" ");
  await expect(reply).toHaveValue("[1] ");
  await expect(reply).toBeFocused();
});

test("text typed while the questions are read again keeps the person there, after a press on the way to the first suggestion too", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await chatSteps(page);
  await page.getByTestId("iv-own-write").click();
  await page.getByTestId("iv-own-reply").fill(JSON.stringify(C1));
  const go = await held(page, "**/api/import/interview");
  await page.getByTestId("iv-own-cards").click();
  const first = page.getByTestId("bmo-cards-first");
  await first.click();
  const box = page.getByTestId("iv-context-text");
  await box.click();
  await page.keyboard.type("Ask Marta");
  const read = page.waitForResponse("**/api/import/interview");
  go();
  await read;
  await expect(page.getByTestId("iv-ask-run")).toBeVisible();
  await page.keyboard.type(" about it");
  await expect(box).toHaveValue("Ask Marta about it");
  await expect(page.getByTestId("dialog")).toHaveCount(0);
  await box.fill("");
  await first.click();
  await expect(takes(page).first()).toBeVisible();
});

test("a reply that dp did not take stays in its box, with the steps open, and can be added once dp can store it", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await chatSteps(page);
  await page.getByTestId("iv-own-write").click();
  await expect(page.getByTestId("iv-own-copy-prompt")).toBeVisible();
  // A folder where dp keeps what BMO suggests: it cannot be written.
  const file = path.join(server.root, "architecture", "import", "bmo-suggestions.json");
  fs.mkdirSync(file);
  const reply = page.getByTestId("iv-own-reply");
  await reply.fill(JSON.stringify(C1));
  await page.getByTestId("iv-own-cards").click();
  const made = page.getByTestId("iv-ask-result");
  await expect(made).toContainText("People and systems: BMO's answer was not added to the questions.");
  await expect(reply).toBeVisible();
  await expect(reply).toHaveValue(JSON.stringify(C1));
  await expect(page.getByTestId("iv-own-copy-prompt")).toBeVisible();
  // What was said about the first try is over once the second one runs.
  const go = await held(page, "**/api/import/handoff/result");
  fs.rmdirSync(file);
  await page.getByTestId("iv-own-cards").click();
  await expect(page.getByTestId("iv-own-cards")).toHaveText("Reading…");
  await expect(made).toBeEmpty();
  go();
  await expect(page.getByTestId("bmo-cards")).toHaveAttribute("data-stored", "true");
  await expect(page.getByTestId("iv-own")).toHaveCount(0);
});

test("a pasted reply stays in sight when its prompt goes: the box for a chat app unticked, or a prompt that could not be written again", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await chatSteps(page);
  const [reply, copy, fold] = [page.getByTestId("iv-own-reply"), page.getByTestId("iv-own-copy-prompt"), page.getByTestId("iv-own-have")];
  await page.getByTestId("iv-own-write").click();
  await reply.fill("my reply");
  await page.getByTestId("iv-own-chat").uncheck();
  await expect(copy).toHaveCount(0);
  await expect(reply).toBeVisible();
  await expect(reply).toHaveValue("my reply");
  // From there on it is the person's to close.
  await fold.locator("summary").click();
  await expect(reply).toBeHidden();

  await page.getByTestId("iv-own-chat").check();
  await page.getByTestId("iv-own-write").click();
  await expect(copy).toBeVisible();
  await page.route("**/api/import/handoff", (route) => route.abort());
  await page.getByTestId("iv-own-write").click();
  await expect(page.getByTestId("iv-own-problems")).toBeVisible();
  await expect(copy).toHaveCount(0);
  await expect(reply).toBeVisible();
  await expect(reply).toHaveValue("my reply");
});

test("a reply that was cut off, for a part that fits in one prompt: dp does not send the person to parts", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  brought(server.root, "c1");
  await chatSteps(page, "c2");
  await page.getByTestId("iv-own-write").click();
  await page.getByTestId("iv-own-reply").fill(JSON.stringify(C2).slice(0, 200));
  await page.getByTestId("iv-own-cards").click();
  const problem = page.getByTestId("iv-own-paste-problem");
  await expect(problem).toContainText("Your reply looks cut off");
  await expect(problem).toContainText("Say to the chat app:");
  await expect(problem).not.toContainText("in parts");
  await expect(page.getByTestId("iv-own-split")).toHaveCount(0);
  await expect(page.getByTestId("iv-own-paste-copy-back")).toBeVisible();
});

test("text above the buttons that is not saved: a line says that BMO does not get it, and saves it", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await openAt(page, "c1");
  const NOT_SAVED = "What you typed above is not saved, so BMO does not get it.";
  const line = page.getByTestId("iv-ask-unsaved");
  const ask = page.getByTestId("iv-ask");
  await expect(ask).toBeVisible();
  await expect(line).toHaveCount(0);
  await page.getByTestId("iv-context-text").fill("Another firm runs the warehouse.");
  await expect(line).toHaveText(NOT_SAVED);
  await expect(ask).toHaveAccessibleDescription(`${HINT} ${NOT_SAVED}`);
  await ask.click();
  await expect(page.getByTestId("iv-own")).toBeVisible();
  await expect(line).toBeVisible();
  // The button goes with the line, so the focus goes to the one the line is about.
  await tabTo(page, "iv-ask-save");
  await page.keyboard.press("Enter");
  await expect(line).toHaveCount(0);
  await expect(ask).toBeFocused();
  await expect(ask).toHaveAccessibleDescription(HINT);
  await expect(page.getByTestId("iv-said")).toHaveText("The context is saved.");
  expect((await interview(server)).context?.c1?.text).toBe("Another firm runs the warehouse.");
});

test("text typed while the line's Save runs: the person stays in it, and the line stays for it", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await openAt(page, "c1");
  const text = page.getByTestId("iv-context-text");
  let go: () => void = () => undefined;
  const open = new Promise<void>((done) => (go = done));
  await page.route("**/api/import/interview/answers", async (route) => {
    await open;
    await route.continue();
  });
  await text.fill("Another firm runs the warehouse.");
  await page.getByTestId("iv-ask-save").click();
  await text.fill("Another firm runs the warehouse. It is in Utrecht.");
  go();
  await expect(page.getByTestId("iv-said")).toHaveText("The context is saved.");
  await expect(text).toBeFocused();
  await expect(text).toHaveValue("Another firm runs the warehouse. It is in Utrecht.");
  await expect(page.getByTestId("iv-ask-unsaved")).toBeVisible();
});

test("a save from the line that is refused: the reason is at the text, and the line stays", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await openAt(page, "c1");
  await page.getByTestId("iv-context-text").fill("Another firm runs the warehouse.");
  await page.route("**/api/import/interview/answers", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "The disk is full." }) }));
  await page.getByTestId("iv-ask-save").click();
  await expect(page.getByTestId("iv-context")).toContainText("The disk is full.");
  await expect(page.getByTestId("iv-ask-unsaved")).toBeVisible();
  await expect(page.getByTestId("iv-context-text")).toHaveValue("Another firm runs the warehouse.");
});

test("the question about lines dp did not see leads to those BMO found, until they are answered", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  brought(server.root, "c1");
  answered(server.root, ["c2:api", "yes"], ["c2:web", "yes"], ["c2:orders-db", "yes"]);
  const calls = "c2:ask:calls";
  await openAt(page, `c2|${calls}`);
  await at(page, calls);
  await expect(page.getByTestId("iv-bmo-lines")).toHaveCount(0);

  await bmoSaid(server, { ...C2, relationships: [{ source: "web", target: "orders-db", description: "Counts the orders in" }] });
  await page.reload();
  await openAt(page, `c2|${calls}`);
  await at(page, calls);
  const { pages } = await part(server, "c2");
  const line = page.getByTestId("iv-bmo-lines");
  await expect(line).toHaveText(`BMO found 1 line. It is on the page “${pages.find((p) => p.id === "rows:bmo")!.title}”.`);
  await line.getByRole("button").click();
  await expect(page.getByTestId("iv-rows")).toContainText("BMO suggests");
  const found = (await byBmo(server, "c2")).find((c) => c.id.includes(":line:"))!;
  await page.getByTestId(`iv-answer-${found.id}`).selectOption("no");
  await page.getByTestId("iv-save").click();
  await expect.poll(async () => (await cardOf(server, found.id))!.answer?.choice).toBe("no");
  await openAt(page, `c2|${calls}`);
  await at(page, calls);
  await expect(line).toHaveCount(0);
});

test("About the system says when BMO can be asked, and that it reads these answers", async ({ page, server }) => {
  scanned(server.root);
  const LATER = "You can ask BMO from the next part on. It reads these answers.";
  await openAt(page, "about|about:name");
  await at(page, "about:name");
  await expect(page.getByTestId("iv-ask-later")).toHaveText(LATER);
  await openAt(page, "about");
  await expect(page.getByTestId("iv-section")).toBeVisible();
  await expect(page.getByTestId("iv-ask-later")).toHaveText(LATER);
  answered(server.root, SYSTEM);
  await page.reload();
  await openAt(page, "c1");
  await expect(page.getByTestId("iv-ask")).toBeVisible();
  await expect(page.getByTestId("iv-ask-later")).toHaveCount(0);
});

test("BMO is asked for labels: the suggestions are at the lines, and the result says what it is about", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  brought(server.root, "c1");
  // Two containers and a line somebody drew by hand, with words that say nothing.
  let line = { id: "", source: "", target: "" };
  opened(server.root).main.edit((ws) => {
    const [source, target] = ["Billing", "Queue"].map((name) => createElement(ws, { kind: "container", parentId: "shop", name })) as [string, string];
    line = { id: createRelationship(ws, { sourceId: source, destinationId: target, description: "Uses" }), source, target };
  });
  await openAt(page, "c2");
  await page.getByTestId("iv-ask-labels").click();
  await page.getByTestId("iv-own-write").click();
  await expect(page.getByTestId("iv-own-line")).toContainText("prompt.md");
  await page.getByTestId("iv-own-reply").fill(JSON.stringify({ schemaVersion: 1, level: "c2", objects: [], relationships: [{ ...line, description: "Puts the bills on" }] } satisfies ImportFile));
  await page.getByTestId("iv-own-cards").click();
  await expect(page.getByTestId("bmo-cards")).toContainText("Labels: BMO made 1 suggestion.");
  // What the next answer replaces is the labels, not an answer about the level.
  await expect(page.getByTestId("iv-ask-labels")).toHaveAccessibleDescription(`${HINT} ${REPLACES}`);
  await expect(page.getByTestId("iv-ask")).toHaveAccessibleDescription(HINT);
  await page.getByTestId("bmo-cards-first").click();
  await expect(page.getByTestId("iv-hint-label")).toContainText("BMO suggests “Puts the bills on”");
});

test("the list of the questions says where BMO suggests something", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await bmoSaid(server, C1);
  await openAt(page, "c1");
  const line = (id: string) => page.locator(".iv-list li").filter({ has: page.getByTestId(`iv-open-${id}`) });
  await expect(line(STRIPE).first()).toContainText("BMO suggests");
  await expect(line("rows:bmo").first()).toContainText("BMO suggests");
  await expect(line("c1:ask:support").first()).not.toContainText("BMO suggests");
});

test("BMO is asked about one container, not about the choice of containers", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM, USED);
  brought(server.root, "c1");
  answered(server.root, ["c2:api", "yes"], ["c2:web", "yes"]);
  brought(server.root, "c2");
  answered(server.root, ["c3:ask:choose", "set", { containers: { yes: ["el:api"], no: ["el:web"] } }]);
  await openAt(page, "c3|c3:ask:choose");
  await at(page, "c3:ask:choose");
  await expect(page.getByTestId("iv-ask-link")).toHaveCount(0);
  await openAt(page, "c3");
  await expect(page.getByTestId("iv-section")).toBeVisible();
  await expect(page.getByTestId("iv-ask")).toHaveCount(0);
  await openAt(page, "c3:api");
  await expect(page.getByTestId("iv-ask")).toBeVisible();
});

test("LLM use is off: BMO cannot be asked, and what it said before is still there", async ({ page, server }) => {
  scanned(server.root);
  answered(server.root, SYSTEM);
  await bmoSaid(server, C1);
  fs.mkdirSync(path.join(server.root, ".dp"), { recursive: true });
  fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), JSON.stringify({ enabled: false }));
  await openAt(page, "about");
  await expect(page.getByTestId("iv-section")).toBeVisible();
  await expect(page.getByTestId("iv-ask-later")).toHaveCount(0);
  await openAt(page, "c1");
  const ask = page.getByTestId("iv-ask");
  await expect(page.getByTestId("iv-ask-again")).toHaveCount(0);
  await expect(ask).toHaveAttribute("aria-disabled", "true");
  await expect(ask).toHaveAccessibleDescription("LLM use is off in the BMO settings.");
  await ask.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("iv-own")).toHaveCount(0);
  await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
  await openAt(page, `c1|${STRIPE}`);
  await at(page, STRIPE);
  await expect(takes(page)).toHaveCount(1);
});

test.describe("dp asks the LLM itself", () => {
  test.use({ bmoFake: { answers: { "import-level": () => JSON.stringify(C1) } } });
  test("the preview, the answer beside the questions, and the way to the first suggestion", async ({ page, server }) => {
    scanned(server.root);
    answered(server.root, SYSTEM);
    const before = await answersOf(server);
    await openAt(page, "c1");
    await page.getByTestId("iv-ask").click();
    await expect(page.getByTestId("bmo-preview")).toBeVisible();
    // Nothing goes before the person sends it.
    expect(server.bmo!.calls).toHaveLength(0);
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-cards-made")).toBeFocused();
    expect(server.bmo!.calls).toHaveLength(1);
    // The same words stay on the part's own page, below the sheet.
    await page.getByTestId("bmo-sheet").getByTestId("bmo-cards-first").click();
    await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
    await expect(takes(page).first()).toBeVisible();
    expect(await answersOf(server)).toEqual(before);
    expect(await draftsOf(server)).toEqual([]);
  });
});

test.describe("dp asks the LLM itself, about code with a hidden value", () => {
  test.use({ bmoFake: { answers: { "import-level": () => JSON.stringify(C2) } } });
  test("the preview says that it can stay hidden, and the answer is kept with nothing ticked", async ({ page, server }) => {
    scanned(server.root);
    answered(server.root, SYSTEM, USED);
    brought(server.root, "c1");
    fs.appendFileSync(path.join(server.root, "api/src/index.ts"), 'export const DB_PASSWORD = "hunter2-card-value";\n');
    await openAt(page, "c2");
    await page.getByTestId("iv-ask").click();
    const hidden = page.getByTestId("bmo-masked");
    await expect(hidden.getByTestId("bmo-send-as-is")).not.toBeChecked();
    await expect(hidden.getByTestId("bmo-turns-no-all")).toHaveText("You can leave them hidden. dp keeps BMO's answer in the project, so what goes as it is has to be ticked one by one.");
    await expect(hidden.getByTestId("bmo-send-all-as-is")).toHaveCount(0);
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-cards-made").getByTestId("bmo-cards")).toHaveAttribute("data-stored", "true");
  });
});

/** What the fake LLM answers, in this order; the last one stays. */
let answers: string[] = [];
test.describe("dp asks the LLM itself, and the answer is not a plain one", () => {
  test.use({ opener: "stub", bmoFake: { answers: { "import-level": () => (answers.length > 1 ? answers.shift()! : answers[0]!) } } });
  const ask = async (page: Page) => {
    await page.getByTestId("iv-ask").click();
    await expect(page.getByTestId("bmo-preview")).toBeVisible();
  };

  test("a reply that cannot be used is said once, in plain words, and BMO can be asked again", async ({ page, server }) => {
    const wrong = { ...C1, objects: [{ ...C1.objects[0]!, type: "planet" }] };
    answers = ["Sure! I will look at it.", JSON.stringify(wrong), JSON.stringify(C1)];
    scanned(server.root);
    answered(server.root, SYSTEM);
    await openAt(page, "c1");
    await ask(page);
    await page.getByTestId("bmo-send").click();
    const detail = page.getByTestId("bmo-failed-detail");
    await expect(detail).toHaveText("There is no JSON answer in this reply: it is text only. dp needs the answer as a JSON object.");
    await expect(page.getByTestId("bmo-errors")).toHaveCount(0);
    await expect(page.getByTestId("bmo-copy-errors")).toHaveCount(0);
    const again = page.getByTestId("bmo-ask-again");
    await expect(again).toHaveText("Ask again");
    await again.click();
    // Asked again is shown again before it goes.
    await expect(page.getByTestId("bmo-preview")).toBeVisible();
    expect(server.bmo!.calls).toHaveLength(1);

    // A reply that can be read, with one thing wrong: that is said once too.
    await page.getByTestId("bmo-send").click();
    await expect(detail).toContainText("Must be one of: person,");
    expect((await page.getByTestId("bmo-failed").innerText()).split("Must be one of")).toHaveLength(2);
    await again.click();
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-cards-made")).toContainText("BMO made");
  });

  test("with a picked file on this computer: the sheet says who sees what comes of it, once it is picked", async ({ page, server }) => {
    answers = [JSON.stringify(C1)];
    scanned(server.root);
    answered(server.root, SYSTEM);
    const notes = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-iv-")), "on-call.md");
    fs.writeFileSync(notes, "Page the stock lead after 15 minutes.\n");
    const saved = await fetch(`${server.url}api/import/interview/answers`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ context: { c1: { text: "See the notes.", files: [{ local: notes, name: "on-call.md" }] } } }),
    });
    expect(saved.status, await saved.text()).toBe(200);
    await openAt(page, "c1");
    await ask(page);
    await expect(page.getByTestId("bmo-local-files")).toBeVisible();
    const shown = page.getByTestId("bmo-local-shown");
    await expect(shown).toHaveCount(0);
    await page.getByTestId(`bmo-local-pick-${notes}`).check();
    await expect(page.getByTestId("bmo-local-file")).toContainText("Goes with the prompt: on-call.md");
    await expect(shown).toHaveText("BMO's suggestions from this file are shown to everyone who can open this project.");
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-cards-made")).toContainText("BMO made");
    expect(server.bmo!.calls[0]!.user).toContain("Page the stock lead");
    expect((await interview(server)).bmo!.suggestions.length).toBeGreaterThan(0);
  });

  test("what BMO proposed and no question takes is a note of the part, and an answer that dp does not keep is shown with the reason", async ({ page, server }) => {
    const SECRET = "hunter2-card-value";
    answers = [
      JSON.stringify({ ...C1, objects: C1.objects.map((o) => (o.id === "stripe" ? { ...o, owner: "Payments team" } : o)) }),
      JSON.stringify({ ...C1, objects: C1.objects.map((o) => (o.id === "stripe" ? { ...o, description: `Signs in with ${SECRET}` } : o)) }),
    ];
    scanned(server.root);
    fs.appendFileSync(path.join(server.root, "README.md"), `\nDB_PASSWORD="${SECRET}"\n`);
    answered(server.root, SYSTEM);
    await openAt(page, "c1");
    await ask(page);
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-cards-made")).toBeFocused();
    await page.getByTestId("bmo-close").click();
    const notes = page.getByTestId("iv-bmo-notes");
    await expect(notes).toHaveAccessibleName("About BMO's answers");
    await expect(notes).toContainText("BMO also proposed 1 owner.");

    await ask(page);
    // The tick comes with the preview that is built for it, not with the click.
    await page.getByTestId("bmo-send-as-is").first().click();
    await expect(page.getByTestId("bmo-send-as-is").first()).toBeChecked();
    await page.getByTestId("bmo-send").click();
    const made = page.getByTestId("bmo-sheet").getByTestId("bmo-cards");
    await expect(made).toHaveAttribute("data-stored", "false");
    await expect(made).toContainText("BMO's answer was not added to the questions.");
    await expect(made).toContainText("Warehouse");
    await page.getByTestId("bmo-close").click();
    await expect(page.getByTestId("iv-ask-result").getByTestId("bmo-cards")).toContainText("People and systems: BMO's answer was not added to the questions.");
    // The answer before it is still there.
    expect((await interview(server)).bmo!.suggestions.map((x) => JSON.stringify(x)).join()).toContain(REFUNDS);
  });
});

// ---------------------------------------------------------------- who only reads

test.describe("a viewer", () => {
  test.use({ users: { list: ROLE_USERS } });
  test("reads what BMO said and can take none of it", async ({ page, server }) => {
    scanned(server.root);
    answered(server.root, SYSTEM);
    await bmoSaid(server, C1, "architect");
    const asked = (await callAs(server, "architect", "GET", "/checklist")).json.items.find((i: ChecklistItem) => /payment methods/.test(i.text));
    await writtenBefore(server, asked.id, "architect");
    await signIn(page, "viewer");
    await openAt(page, `c1|${STRIPE}`);
    await at(page, STRIPE);
    await expect(page.getByTestId("iv-hints-read")).toContainText(`What it does, in one sentence: BMO suggests “${REFUNDS}”`);
    await expect(takes(page)).toHaveCount(0);
    await expect(page.getByTestId("iv-ask-link")).toHaveCount(0);
    await openAt(page, "c1|rows:bmo");
    const rows = page.getByTestId("iv-rows");
    await expect(rows).toContainText("BMO suggests this:");
    await expect(rows).toContainText("Packs and ships the books");
    await expect(rows).not.toContainText("dp would write this");
    await expect(rows.locator("select, input, textarea")).toHaveCount(0);
    await openAt(page, "c1");
    await expect(page.getByTestId("iv-section")).toBeVisible();
    await expect(page.getByTestId("iv-ask")).toHaveCount(0);
    await openAt(page, "bmo|rows:bmo");
    await expect(page.getByTestId("iv-readonly")).toHaveText("Your role cannot answer these. That needs the permission “Add, change, tick, answer and delete checklist items”.");
    await expect(rows).toContainText("Which payment methods does the shop take?");
    await expect(row(page, `check:${asked.id}`)).toContainText("Not answered yet. Written before:");
    await expect(rows).toContainText("Card and invoice");
    await expect(rows).not.toContainText("BMO suggests this:");
    await expect(rows.locator("select, input, textarea")).toHaveCount(0);
  });
});

test.describe("a role that imports, with no run of BMO, no draft and no checklist", () => {
  test.use({ users: { list: [...ROLE_USERS, { name: "keeper", role: "keeper" }] } });
  test("takes suggestions and asks through its own agent, for suggestions only; BMO's questions are for others", async ({ page, server }) => {
    const roles = serializeRoles([...presetRoles(), { id: "keeper", name: "Keeper", permissions: ["open", "import"], defaultLens: "architect", cannotSee: [] }]);
    for (const f of [rolesPath(server.root), acceptedPath(server.root)]) {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, roles);
    }
    scanned(server.root);
    answered(server.root, SYSTEM);
    await bmoSaid(server, C1, "architect");
    await signIn(page, "keeper");
    await openAt(page, `c1|${STRIPE}`);
    await at(page, STRIPE);
    await takes(page).click();
    await page.getByTestId("iv-choice-yes").click();
    await expect(page.getByTestId("iv-said")).toHaveText("Saved.");

    await openAt(page, "c1");
    await page.getByTestId("iv-ask").click();
    await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
    await expect(page.getByTestId("iv-own-why")).toHaveCount(0);
    await page.getByTestId("iv-own-write").click();
    await expect(page.getByTestId("iv-own-line")).toBeVisible();
    await expect(page.getByTestId("iv-own-cards")).toBeVisible();
    await expect(page.getByTestId("iv-own-draft")).toHaveCount(0);

    await openAt(page, "bmo|rows:bmo");
    await expect(page.getByTestId("iv-readonly")).toHaveText("Your role cannot answer these. That needs the permission “Add, change, tick, answer and delete checklist items”.");
    await expect(page.getByTestId("iv-rows").locator("select, input, textarea")).toHaveCount(0);

    // Two answers of People and systems wait for their draft, which is not this person's to make.
    const now = (await callAs(server, "keeper", "GET", "/import/interview")).json as InterviewResponse;
    expect(now.sections!.find((s) => s.id === "c1")!.ready).toBe(2);
    await openAt(page, "c1");
    await expect(page.getByTestId("iv-build-run")).toHaveAttribute("aria-disabled", "true");
    await expect(page.locator("#iv-build-why")).toHaveText("Your role cannot make a draft here. That needs the permission “Start a draft”.");
    await openAt(page, "bmo");
    await expect(page.getByTestId("iv-go-next")).toHaveText("Go on with About the system");
  });
});

test.describe("a read-only server", () => {
  test.use({ readOnly: true });
  test("shows what BMO said, as text", async ({ page, server }) => {
    scanned(server.root);
    answered(server.root, SYSTEM);
    await bmoSaid(server, C1);
    await openAt(page, `c1|${STRIPE}`);
    await at(page, STRIPE);
    await expect(page.getByTestId("iv-readonly")).toHaveText("This server is read-only: answers and drafts are refused.");
    await expect(page.getByTestId("iv-hints-read")).toContainText(REFUNDS);
    await expect(takes(page)).toHaveCount(0);
    await openAt(page, "c1");
    await expect(page.getByTestId("iv-section")).toBeVisible();
    await expect(page.getByTestId("iv-ask")).toHaveCount(0);
    await openAt(page, "bmo|rows:bmo");
    await expect(page.getByTestId("iv-rows")).toContainText("All prices hold the tax already.");
    await expect(page.getByTestId("iv-rows").locator("select, input, textarea")).toHaveCount(0);
  });
});

// ---------------------------------------------------------------- a narrow window

/** What sticks out to the side, or makes the page scroll that way. */
const sideways = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector(".iv-main")!;
    const wide = [main, ...main.querySelectorAll(".iv-card")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `${e.className} scrolls`);
    const out = [...main.querySelectorAll("button, input, select, textarea")].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1);
    });
    return [...wide, ...out.map((e) => e.outerHTML.slice(0, 120))];
  });

test("at 320 px nothing of BMO's makes the page scroll sideways", async ({ page, server }) => {
  test.setTimeout(60_000);
  scanned(server.root);
  answered(server.root, SYSTEM);
  await bmoSaid(server, C1);
  for (const place of [`c1|${STRIPE}`, "c1|rows:bmo", "bmo|rows:bmo", "c1"]) {
    await sizeTo(page, 1280, 800);
    await openAt(page, place);
    await expect(page.locator("[data-testid='iv-card'], [data-testid='iv-rows'], [data-testid='iv-section']")).toBeVisible();
    if (place === "c1") {
      await page.getByTestId("iv-context-text").fill("Another firm runs the warehouse.");
      await expect(page.getByTestId("iv-ask-unsaved")).toBeVisible();
      await page.getByTestId("iv-ask").click();
      await page.getByTestId("iv-own-chat").check();
      await page.getByTestId("iv-own-write").click();
      await expect(page.getByTestId("iv-own-reply")).toBeVisible();
    }
    await sizeTo(page, 320, 640);
    // Polled: the page takes the new size a moment after the window has it.
    await expect.poll(() => sideways(page), place).toEqual([]);
  }
});
