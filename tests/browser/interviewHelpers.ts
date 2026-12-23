/** What the browser tests of the guided import share (interview.spec.ts, interview-saves.spec.ts): a small repository, its scan and answers on disk, and the ways to a question. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { DiskCode } from "../../src/core/codeFiles.js";
import { ownFolderTest, withoutOwnFolders } from "../../src/core/codeView.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { loadInterview, saveInterview, scanProject } from "../../src/import/importStatus.js";
import { buildInterviewDraft } from "../../src/import/interviewBuild.js";
import type { InterviewBuildResult, InterviewCard, InterviewResponse, InterviewSection, InterviewValue } from "../../src/shared/types.js";
import { interviewPath } from "../../ui/src/pages/importRoute.js";
import { api, expect, type Server } from "./fixtures.js";

// ---------------------------------------------------------------- a small repository, and the answers of a person

const json = (o: object) => JSON.stringify(o, null, 2);
/** Two programs, a database, an image dp knows nothing about, a service it knows (Stripe) and a package it does not. */
export const REPO: Record<string, string> = {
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

export const STRIPE = "c1:system:Stripe";
export const PACKAGES = "c1:deps:api";
export const ACME = "c1:dep:npm:acme-tax-client";
export const COMPANY = "c1:ask:company";

export function putRepo(root: string): void {
  for (const [rel, text] of Object.entries(REPO)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}

export const opened = (root: string) => {
  const main = new Project(root);
  return { main, drafts: new Drafts(main) };
};
/** The repository and its scan, on disk: a read-only server cannot be asked for one. */
export function scanned(root: string): void {
  putRepo(root);
  const { main, drafts } = opened(root);
  const code = new DiskCode(root);
  scanProject(main, drafts, code, ownFolderTest(main, code));
}

export type Said = [card: string, choice: string, values?: Record<string, InterviewValue>];
/** Answers on disk, one after another as a person gives them: an answer can add the question of the next one. */
export function answered(root: string, ...said: Said[]): void {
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
export function brought(root: string, part: string): InterviewBuildResult {
  const { main, drafts } = opened(root);
  const code = new DiskCode(root);
  const made = buildInterviewDraft(main, drafts, withoutOwnFolders(main, code), { section: part, by: "Ann", now: new Date().toISOString() });
  drafts.apply(made.draftId);
  main.reloadIfChanged();
  scanProject(main, drafts, code, ownFolderTest(main, code));
  return made;
}
/** Enough for a first draft: the system and Stripe. */
export const FIRST: Said[] = [
  ["about:name", "set", { name: "Shop" }],
  [STRIPE, "yes"],
];

// ---------------------------------------------------------------- the page

export const addressOf = (place: string) => interviewPath(...(place.split("|") as [string?, string?]));
/** Open the guided import: "" where the person left off, "c1" a part, "c1|c1:ask:company" one of its questions. */
export async function openAt(page: Page, place = ""): Promise<void> {
  await page.getByTestId("breadcrumb").waitFor();
  await page.waitForFunction(() => /^#\/d\/./.test(window.location.hash)); // the app's own first move
  await page.evaluate((q) => (window.location.hash = `#/d/landscape?${q}`), new URLSearchParams({ p: place ? addressOf(place) : interviewPath() }).toString());
  await page.getByTestId("interview-page").waitFor();
}
export const question = (page: Page, card: string) => page.locator(`[data-testid="iv-card"][data-card="${card}"]`);
/** The question is on screen and has the focus: a person can answer it with the next key. */
export async function at(page: Page, card: string): Promise<void> {
  await expect(question(page, card)).toBeVisible();
  await expect(page.getByTestId("iv-question")).toBeFocused();
}
export const row = (page: Page, card: string) => page.locator(`[data-testid="iv-rows"] [data-card="${card}"]`);

export const interview = (server: Server): Promise<InterviewResponse> => api(server, "/import/interview");
export async function part(server: Server, id: string): Promise<InterviewSection> {
  return (await interview(server)).sections!.find((s) => s.id === id)!;
}
export async function cardOf(server: Server, id: string): Promise<InterviewCard | undefined> {
  return (await interview(server)).sections!.flatMap((s) => s.cards).find((c) => c.id === id);
}
export const answersOf = async (server: Server): Promise<string[]> => (await interview(server)).sections!.flatMap((s) => s.cards.filter((c) => c.answer).map((c) => c.id));

/** Tab until the control is reached: it shows that a keyboard gets there. */
export async function tabTo(page: Page, testId: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if ((await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))) === testId) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab does not reach ${testId}`);
}

/** The question is on screen, wherever the focus is. */
export const at0 = (page: Page, card: string) => expect(question(page, card)).toBeVisible();
