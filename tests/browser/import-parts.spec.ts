/** Wave 33b in the browser: an import of C2 in parts from the Import page: offered, planned, previewed and sent part by part, continued after a reload, put into a draft, asked again, handed to an agent and deleted. A fake backend; no model, no network. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import type { BmoRequest } from "../../src/assistant/backend.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { createElement, createRelationship } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { scanProject } from "../../src/import/importStatus.js";
import { block, hold } from "./bmoTurnsHelpers.js";
import { confirmDialog, expect, openAdvanced, test, type Server } from "./fixtures.js";
import { openAt } from "./interviewHelpers.js";

const SERVICES = ["accounts", "baskets", "catalog", "delivery", "invoices", "loyalty", "orders", "payments", "pricing", "returns", "search", "stock"];
const serviceObject = (s: string) => ({
  id: `${s}-service`,
  type: "container",
  name: s[0]!.toUpperCase() + s.slice(1),
  parent: "shop",
  description: `Keeps the ${s} of the shop.`,
  codePaths: [`services/${s}`],
  confidence: "high",
  evidence: [{ kind: "file", path: `services/${s}/package.json` }],
});

/** A container for each service the part names, and a line to the next one, which may be a candidate of another part. */
function answer(req: BmoRequest): string {
  const mine = SERVICES.filter((s) => block(req.user, "part").includes(`- "${s}" (`));
  const others = block(req.user, "other-parts");
  const end = (s: string) => (mine.includes(s) || others.includes(`(${s}-service)`) ? `${s}-service` : `c2:${s}`);
  const next = (s: string) => SERVICES[(SERVICES.indexOf(s) + 1) % SERVICES.length]!;
  return JSON.stringify({
    schemaVersion: 1,
    level: "c2",
    objects: mine.map(serviceObject),
    relationships: mine.map((s) => ({ source: end(s), target: end(next(s)), description: "Asks for data from" })),
  });
}

/** Every relationship the prompt lists, labelled. */
const labelling = (req: BmoRequest): string =>
  JSON.stringify({
    schemaVersion: 1,
    level: "c2",
    objects: [],
    relationships: [...req.user.matchAll(/^- id: (\S+)\n {2}source: \w+ (\S+) .*\n {2}target: \w+ (\S+) /gm)].map(([, id, source, target]) => ({
      id,
      source,
      target,
      description: `Posts the totals of ${source} to`,
    })),
  });

test.use({ project: "empty", bmoFake: { answers: { "import-level": answer, "suggest-labels": labelling } } });

function write(server: Server, rel: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(server.root, rel)), { recursive: true });
  fs.writeFileSync(path.join(server.root, rel), text);
}

function writeService(server: Server, s: string): void {
  write(server, `services/${s}/Dockerfile`, 'FROM node:22-alpine\nCMD ["node", "src/server.js"]\n');
  write(server, `services/${s}/package.json`, `${JSON.stringify({ name: s, private: true, main: "src/server.ts" })}\n`);
  const body = Array.from({ length: 80 }, (_, n) => `export function ${s}Step${n}(order: string): string {\n  return order + "-${n}";\n}\n`).join("");
  write(server, `services/${s}/src/server.ts`, `export const app = "${s}";\n${body}`);
}

function scan(server: Server): void {
  const project = new Project(server.root);
  scanProject(project, new Drafts(project), new DiskCode(project.codeRoot));
}

/** A shop with too much code for one prompt in this window: twelve services, written into the server's empty project and scanned. */
function useShop(server: Server, window = 20_000): void {
  write(server, "README.md", "# Shop\n\nSells things online.\n");
  write(server, "docker-compose.yml", `services:\n${SERVICES.map((s, i) => `  ${s}:\n    build: ./services/${s}\n    ports: ["${4100 + i}:80"]\n`).join("")}`);
  for (const s of SERVICES) writeService(server, s);
  new Project(server.root).edit((ws) => {
    createElement(ws, { kind: "softwareSystem", name: "Shop" });
  });
  scan(server);
  fs.mkdirSync(path.join(server.root, ".dp"), { recursive: true });
  fs.writeFileSync(
    path.join(server.root, ".dp", "bmo.json"),
    JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": window, handoff: window } }),
  );
}

const calls = (server: Server) => server.bmo!.calls.length;
const card = (page: Page) => page.getByTestId("parts-card");
const rows = (page: Page) => page.getByTestId("parts-row");
const sheet = (page: Page) => page.getByTestId("bmo-sheet");
const heading = (page: Page) => page.getByTestId("bmo-part-heading");

async function openImport(page: Page) {
  await page.reload();
  await page.getByTestId("breadcrumb").waitFor();
  // The address may hold the page already; the button would close it then.
  if (!page.url().includes("p=import")) await page.getByTestId("open-import").click();
  await openAdvanced(page);
  await page.getByTestId("bring-level").selectOption("c2");
}

async function openSheet(page: Page) {
  await page.getByTestId("tab-bmo").click();
  await page.getByTestId("bmo-import-level").click();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
}

async function plan(page: Page) {
  await openSheet(page);
  await page.getByTestId("bmo-split").press("Enter");
  await expect(card(page)).toBeVisible();
  await expect(page.getByTestId("parts-preview").first()).toBeFocused();
  return rows(page).count();
}

/** Preview the focused next part by keyboard, send it and close the sheet. */
async function runNext(page: Page, server: Server) {
  const before = calls(server);
  await page.locator('[data-focus="next"]').press("Enter");
  await expect(heading(page)).toBeFocused();
  await page.keyboard.press("Enter");
  expect(calls(server)).toBe(before);
  await page.getByTestId("bmo-send").press("Enter");
  await expect(page.getByTestId("bmo-part-result")).toBeVisible();
  expect(calls(server)).toBe(before + 1);
  await sheet(page).getByTestId("bmo-close").click();
  await expect(sheet(page)).toHaveCount(0);
}

test("a window that only just fits says what was left out where no parts are offered, and the button says so too", async ({ page, server }) => {
  useShop(server);
  // The band between "too large" and "in parts": found by the server's own previews.
  const settings = path.join(server.root, ".dp", "bmo.json");
  const base = JSON.parse(fs.readFileSync(settings, "utf-8"));
  let lost: string | undefined;
  for (let window = 7_000; window < 20_000 && !lost; window += 100) {
    fs.writeFileSync(settings, JSON.stringify({ ...base, contextWindows: { "ollama/m": window } }));
    const r = await fetch(`${server.url}api/bmo/preview`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task: "import-level", level: "c2" }) });
    expect(r.ok, await r.clone().text()).toBe(true);
    lost = ((await r.json()) as { lost?: string }).lost;
  }
  expect(lost).toContain("scan fact");

  await openImport(page);
  await openSheet(page);
  await expect(page.getByTestId("bmo-split")).toHaveCount(0);
  await expect(page.getByTestId("bmo-lost")).toHaveText(`Not in this prompt: ${lost}, left out for size.`);
  const send = page.getByTestId("bmo-send");
  await expect(send).toHaveText("Send it anyway");
  await expect(send).toHaveAccessibleDescription(/^Not in this prompt: /);
  await expect(page.getByTestId("bmo-preview")).toContainText(/\d+ scan facts?/);
});

test("a C2 import in parts: offer, plan, preview and send, reload, draft of some and of all, ask again, delete", async ({ page, server }) => {
  useShop(server);
  await openImport(page);
  await openSheet(page);
  await expect(page.getByTestId("bmo-split")).toBeVisible();
  await expect(page.getByTestId("bmo-sheet")).toContainText(/left out|longer than|does not fit/);
  await sheet(page).getByTestId("bmo-cancel").click();
  const parts = await plan(page);
  expect(parts).toBeGreaterThan(1);
  expect(calls(server)).toBe(0);
  await expect(card(page)).toContainText(`Import C2: ${parts} parts, 0 answered`);
  await expect(rows(page).first()).toContainText("Part 1 of");
  await expect(rows(page).first()).toContainText("Covers accounts");
  await expect(page.getByTestId("parts-make-draft")).toHaveCount(0);

  await runNext(page, server);
  await expect(card(page)).toContainText("1 answered");
  await expect(rows(page).first().getByTestId("bmo-proposal-short")).toContainText("Accounts (container)");
  await expect(rows(page).first().getByTestId("bmo-proposal-relationship").first()).toContainText("Asks for data from");
  await expect(page.locator('[data-focus="next"]')).toBeFocused();
  await expect(page.locator('[data-focus="next"]')).toHaveText("Preview part 2");

  // After a reload the import is listed for its level and continued.
  await openImport(page);
  await expect(page.getByTestId("parts-item")).toContainText(`1 of ${parts} parts answered`);
  await expect(card(page)).toHaveCount(0);
  await page.getByTestId("parts-open").press("Enter");
  await expect(card(page).locator("h3")).toBeFocused();

  const make = page.getByTestId("parts-make-draft");
  await expect(make).toHaveText(`Make the draft from 1 of ${parts} parts`);
  await make.click();
  await expect(card(page).getByTestId("import-result")).toContainText("The draft is ready");
  await expect(card(page).getByTestId("import-open-draft")).toBeVisible();
  await expect(page.getByTestId("parts-draft-made")).toContainText(`from 1 of ${parts} parts`);
  await expect(make).toHaveText(`Make another draft from 1 of ${parts} parts`);

  for (let n = 1; n < parts; n++) {
    await page.locator('[data-focus="next"]').focus();
    await runNext(page, server);
  }
  await expect(make).toHaveText("Make another draft");
  await expect(page.getByTestId("parts-outdated")).toHaveCount(0);

  await page.getByRole("button", { name: `Ask this part again: Part 1 of ${parts}` }).click();
  await expect(heading(page)).toBeFocused();
  await page.getByTestId("bmo-send").click();
  await expect(page.getByTestId("bmo-part-result")).toBeVisible();
  await sheet(page).getByTestId("bmo-close").click();
  await expect(rows(page).nth(1).getByTestId("parts-outdated")).toHaveText("Part 1 was asked again since. Ask this part again, or keep it.");

  await make.click();
  await expect(card(page).getByTestId("import-result")).toBeVisible();
  await expect(page.getByTestId("parts-draft-made")).toContainText(`from ${parts} of ${parts} parts`);

  // Every part has its answer: planning again finds nothing new, until a scan does.
  const again = page.getByTestId("parts-plan-again");
  await again.click();
  await expect(page.getByTestId("parts-error")).toContainText("nothing new has come");
  await page.getByRole("button", { name: `Ask this part again: Part 1 of ${parts}` }).click();
  await page.getByTestId("bmo-send").click();
  await expect(page.getByTestId("bmo-part-result")).toBeVisible();
  await sheet(page).getByTestId("bmo-close").click();
  await expect(page.getByTestId("parts-error")).toHaveCount(0);
  writeService(server, "wishlist");
  scan(server);
  await again.click();
  await expect(rows(page)).toHaveCount(parts + 1);
  await expect(rows(page).nth(parts)).toContainText("Covers services/wishlist, wishlist");
  await expect(page.locator('[data-focus="next"]')).toBeFocused();

  // The chat lists questions only.
  await page.getByTestId("import-close").click();
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-ask").click();
  await page.getByTestId("bmo-conv-toggle").click();
  await expect(page.getByTestId("bmo-conv-empty")).toBeVisible();
  await expect(page.getByTestId("bmo-conv-last")).toHaveCount(0);

  await openImport(page);
  await page.getByTestId("parts-delete").click();
  await confirmDialog(page);
  await expect(page.getByTestId("parts-item")).toHaveCount(0);
});

test("a part goes through your own agent: write the files, paste the answer; it fits a small window", async ({ page, server }) => {
  useShop(server);
  await openImport(page);
  await plan(page);
  await page.getByTestId("parts-route").selectOption("handoff");
  await page.getByTestId("parts-preview").first().click();
  await expect(heading(page)).toBeFocused();
  await expect(page.getByTestId("bmo-send")).toHaveCount(0);
  await page.getByTestId("bmo-handoff-write").click();
  await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
  const prompt = fs.readFileSync(path.join(server.root, "architecture", "import", "handoff", "bmo", "prompt.md"), "utf-8");
  const reply = answer({ system: "", user: prompt } as BmoRequest);
  await page.getByText("or paste the answer here").click();
  await page.getByTestId("bmo-paste").fill(reply);
  await page.getByTestId("bmo-handoff-read").click();
  await expect(page.getByTestId("bmo-part-result")).toContainText("The answer to this part is kept");
  expect(calls(server)).toBe(0);
  await sheet(page).getByTestId("bmo-close").click();
  await expect(rows(page).first()).toContainText("answered");

  // A draft that comes back after its import was deleted changes nothing on the page.
  const release = await hold(page, "**/api/bmo/conversations/*/draft", (route) => route.continue());
  await page.getByTestId("parts-make-draft").click();
  await page.getByTestId("parts-delete").click();
  await confirmDialog(page);
  await expect(card(page)).toHaveCount(0);
  await release();
  await expect(page.getByTestId("parts-problems")).toHaveCount(0);
  await expect(page.getByTestId("parts-error")).toHaveCount(0);

  for (const size of [
    { width: 360, height: 740 },
    { width: 640, height: 360 },
  ]) {
    await page.setViewportSize(size);
    // Polled: the page takes the new size a moment after the window has it.
    await expect.poll(() => page.locator(".import-body").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  }
});

test("the answers of some parts go beside the questions of the guided import, and no draft is made", async ({ page, server }) => {
  useShop(server);
  await openImport(page);
  await plan(page);
  await expect(page.getByTestId("parts-on-cards")).toHaveCount(0);
  await runNext(page, server);
  const put = page.getByTestId("parts-on-cards");
  await expect(put).toHaveText("Add the answers to the questions");
  await expect(put).toHaveAccessibleDescription("Everyone who can open this project sees them. They take the place of BMO's last answer about this.");
  await put.click();
  await expect(page.getByTestId("parts-cards-made").getByTestId("bmo-cards")).toHaveAttribute("data-stored", "true");
  await expect(page.getByTestId("parts-draft-made")).toHaveCount(0);
  const read = async (p: string) => (await fetch(`${server.url}api${p}`)).json();
  expect((await read("/state")).drafts).toEqual([]);
  expect(Object.keys((await read("/import/interview")).bmo.runs)).toEqual(["c2"]);
  // Again after another part: the new answer replaces the one before.
  await page.locator('[data-focus="next"]').focus();
  await runNext(page, server);
  await put.click();
  await expect(page.getByTestId("parts-cards-made").getByTestId("bmo-cards")).toHaveAttribute("data-stored", "true");
});

/** The guided import at the containers, with the preview of the whole level open. */
async function askWhole(page: Page) {
  await openAt(page, "c2");
  await page.getByTestId("iv-ask").click();
  await expect(page.getByTestId("bmo-split")).toBeVisible();
}
const PLANS = "**/api/bmo/conversations";
/** Planning does not work, and dp says this. */
const NO_PLAN = "The code changed while dp planned. Try again.";
const noPlan = (page: Page) =>
  page.route(PLANS, (route) => (route.request().method() === "POST" ? route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ detail: NO_PLAN }) }) : route.continue()));

for (const works of [true, false])
  test(`text typed while the parts are planned stays whole, with the focus in it (${works ? "planned" : "refused"})`, async ({ page, server }) => {
    useShop(server);
    await askWhole(page);
    if (!works) await noPlan(page);
    let go!: () => void;
    const open = new Promise<void>((done) => (go = done));
    await page.route(PLANS, async (route) => {
      if (route.request().method() === "POST") await open;
      await route.fallback();
    });
    await page.getByTestId("bmo-split").click();
    await expect(page.getByTestId("parts-cancel")).toBeFocused();
    const box = page.getByTestId("iv-context-text");
    await box.click();
    await page.keyboard.type("Ask Marta");
    go();
    if (works) await expect(page.getByTestId("parts-preview").first()).toBeVisible();
    else await expect(page.getByTestId("parts-error")).toHaveText(NO_PLAN);
    await expect(page.getByTestId("parts-planning")).toHaveCount(0);
    await page.keyboard.type(" about it, she knows the stock");
    await expect(box).toHaveValue("Ask Marta about it, she knows the stock");
    await expect(box).toBeFocused();
    await expect(sheet(page)).toHaveCount(0);
  });

test("why the parts could not be planned is over once an answer comes in another way", async ({ page, server }) => {
  useShop(server);
  await askWhole(page);
  await noPlan(page);
  await page.getByTestId("bmo-split").click();
  const why = page.getByTestId("parts-error");
  await expect(why).toHaveText(NO_PLAN);
  await page.getByTestId("iv-ask").click();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  await expect(why).toBeVisible();
  await page.getByTestId("bmo-send").click();
  await expect(page.getByTestId("bmo-cards-made")).toContainText("BMO");
  await sheet(page).getByTestId("bmo-close").click();
  await expect(page.getByTestId("iv-ask-result").getByTestId("bmo-cards")).toBeVisible();
  await expect(why).toHaveCount(0);
});

test("on the Import page it is over once a draft is made", async ({ page, server }) => {
  useShop(server);
  await openImport(page);
  await openSheet(page);
  await noPlan(page);
  await page.getByTestId("bmo-split").click();
  await expect(page.getByTestId("parts-error")).toHaveText(NO_PLAN);
  await page.getByTestId("tab-paste").click();
  await page.getByTestId("paste-text").fill(JSON.stringify({ schemaVersion: 1, level: "c2", objects: [serviceObject("orders")], relationships: [] }));
  await expect(page.getByTestId("parts-error")).toBeVisible();
  await page.getByTestId("paste-create").click();
  await expect(page.getByTestId("import-result")).toBeVisible();
  await expect(page.getByTestId("parts-error")).toHaveCount(0);
});

test("the reply for a part that dp could not store stays in its box, and can be read again", async ({ page, server }) => {
  useShop(server);
  await openImport(page);
  await plan(page);
  await page.getByTestId("parts-route").selectOption("handoff");
  await page.getByTestId("parts-preview").first().click();
  await page.getByTestId("bmo-handoff-write").click();
  await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
  const prompt = fs.readFileSync(path.join(server.root, "architecture", "import", "handoff", "bmo", "prompt.md"), "utf-8");
  const reply = answer({ system: "", user: prompt } as BmoRequest);
  await page.getByText("or paste the answer here").click();
  await page.getByTestId("bmo-paste").fill(reply);
  const all = path.join(server.root, ".dp", "bmo", "conversations");
  const folders = [all, ...fs.readdirSync(all).map((d) => path.join(all, d))].filter((d) => fs.statSync(d).isDirectory());
  for (const d of folders) fs.chmodSync(d, 0o500);
  try {
    await page.getByTestId("bmo-handoff-read").click();
    await expect(page.getByTestId("bmo-part-not-stored")).toContainText("This answer is not stored");
  } finally {
    for (const d of folders) fs.chmodSync(d, 0o700);
  }
  await expect(page.getByTestId("bmo-paste")).toHaveValue(reply);
  await expect(page.getByTestId("bmo-paste")).toBeVisible();
  await page.getByTestId("bmo-handoff-read").click();
  await expect(page.getByTestId("bmo-part-kept")).toBeVisible();
  await expect(page.getByTestId("bmo-paste")).toHaveCount(0);
  await sheet(page).getByTestId("bmo-close").click();
  await expect(rows(page).first()).toContainText("answered");
});

test.describe("with no LLM connected", () => {
  test.use({ bmoFake: null });

  test("a cut-off reply for a level that is too large for one prompt leads to its parts", async ({ page, server }) => {
    useShop(server);
    fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "handoff", contextWindows: { handoff: 20_000 } }));
    await openAt(page, "c2");
    await page.getByTestId("iv-ask").click();
    await page.getByTestId("iv-own-chat").check();
    await page.getByTestId("iv-own-write").click();
    await page.getByTestId("iv-own-reply").fill(JSON.stringify({ schemaVersion: 1, level: "c2", objects: SERVICES.map(serviceObject), relationships: [] }).slice(0, 900));
    await page.getByTestId("iv-own-cards").click();
    await expect(page.getByTestId("iv-own-paste-problem")).toContainText("Ask for this level in parts instead. Or say to the chat app:");
    // One stands above the prompt already; the other comes with the problem.
    const split = page.getByTestId("iv-own-split");
    await expect(split).toHaveCount(2);
    await split.last().click();
    await expect(card(page)).toBeVisible();
    await expect(page.locator('[data-focus="next"]')).toBeFocused();
  });
});

test("the keyboard is not lost or moved away: a closed preview, a sent part, the last import deleted", async ({ page, server }) => {
  useShop(server);
  await openImport(page);
  const parts = await plan(page);

  // A preview closed with nothing sent gives the keyboard back to its button, not to the first part.
  const third = rows(page).nth(2).getByTestId("parts-preview");
  await third.press("Enter");
  await expect(heading(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await expect(third).toBeFocused();

  // Send goes away with the preview: the line about the kept answer takes the keyboard, and the ends have names.
  await page.locator('[data-focus="next"]').press("Enter");
  await expect(heading(page)).toBeFocused();
  await page.getByTestId("bmo-send").press("Enter");
  await expect(page.getByTestId("bmo-part-kept")).toBeFocused();
  await expect(sheet(page).getByTestId("bmo-proposal-relationship").first()).toContainText(/Accounts →.*Baskets:/);
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-focus="next"]')).toHaveText("Preview part 2");
  await expect(page.locator('[data-focus="next"]')).toBeFocused();

  const again = page.getByRole("button", { name: `Ask this part again: Part 1 of ${parts}` });
  await again.press("Enter");
  await expect(heading(page)).toBeFocused();
  await page.getByTestId("bmo-cancel").press("Enter");
  await expect(again).toBeFocused();

  // With the last import the list and the card are gone.
  await page.getByTestId("parts-delete").press("Enter");
  await confirmDialog(page);
  await expect(page.getByTestId("parts-removed")).toHaveText('Deleted "Import C2".');
  await expect(page.getByTestId("parts-removed")).toBeFocused();
});

test("a sheet closed the moment the answer is there gives the keyboard to the next part", async ({ page, server }) => {
  useShop(server);
  await openImport(page);
  await plan(page);
  await page.locator('[data-focus="next"]').press("Enter");
  await expect(heading(page)).toBeFocused();
  await page.evaluate(() =>
    document.addEventListener("focusin", (e) => {
      if ((e.target as Element).getAttribute("data-testid") === "bmo-part-kept") window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    }),
  );
  await page.getByTestId("bmo-send").press("Enter");
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.locator('[data-focus="next"]')).toHaveText("Preview part 2");
  await expect(page.locator('[data-focus="next"]')).toBeFocused();
});

test("an import deleted while other parts are planned does not leave the page planning", async ({ page, server }) => {
  useShop(server);
  await openImport(page);
  await plan(page);
  const letDelete = await hold(page, "**/api/bmo/conversations/*", (route) => route.continue());
  await page.getByTestId("parts-delete").click();
  await confirmDialog(page);
  const letPlan = await hold(page, "**/api/bmo/conversations", (route) => route.continue());
  await openSheet(page);
  await page.getByTestId("bmo-split").click();
  await expect(page.getByTestId("parts-cancel")).toBeFocused();
  await letDelete();
  await expect(page.getByTestId("parts-planning")).toBeVisible();
  await letPlan();
  await expect(card(page)).toContainText("0 answered");
  await expect(page.getByTestId("parts-planning")).toHaveCount(0);
  await expect(page.locator('[data-focus="next"]')).toBeFocused();
  await expect(page.getByTestId("parts-item")).toHaveCount(1);
});

test("planning can be cancelled", async ({ page, server }) => {
  useShop(server);
  await openImport(page);
  await openSheet(page);
  const release = await hold(page, "**/api/bmo/conversations", async (route) => {
    if (route.request().method() === "POST") await route.abort();
    else await route.continue();
  });
  await page.getByTestId("bmo-split").click();
  await expect(page.getByTestId("parts-cancel")).toBeFocused();
  await expect(page.getByTestId("parts-cancel")).toHaveAccessibleDescription(/Planning the parts/);
  await page.getByTestId("parts-cancel").press("Enter");
  await expect(page.getByTestId("parts-error")).toHaveText("Planning was cancelled. Nothing was stored.");
  await expect(card(page)).toHaveCount(0);
  void release;
});

test("on the tab for your own agent the split is offered without a preview", async ({ page, server }) => {
  useShop(server);
  await openImport(page);
  // The prompt it writes in one piece says what it had no room for.
  await page.getByTestId("bring-handoff-write").click();
  await expect(page.getByTestId("bring-handoff-split")).toContainText("left out for size. “Split into parts” below asks about all of it");
  await page.getByTestId("split-by-agent-button").first().click();
  await expect(card(page)).toBeVisible();
  await expect(page.getByTestId("parts-route")).toHaveValue("handoff");
});

test("on the tab for your own agent a window that only just fits says what was left out", async ({ page, server }) => {
  useShop(server);
  const settings = path.join(server.root, ".dp", "bmo.json");
  const base = JSON.parse(fs.readFileSync(settings, "utf-8"));
  let lost: string | undefined;
  for (let window = 7_000; window < 20_000 && !lost; window += 100) {
    fs.writeFileSync(settings, JSON.stringify({ ...base, contextWindows: { handoff: window } }));
    const r = await fetch(`${server.url}api/import/handoff`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task: "import-level", level: "c2" }) });
    // A window that is too small is refused, and nothing is written.
    if (r.ok) lost = ((await r.json()) as { lost?: string }).lost;
  }
  expect(lost).toContain("scan fact");
  await openImport(page);
  await page.getByTestId("bring-handoff-write").click();
  await expect(page.getByTestId("bring-handoff-lost")).toHaveText(`Not in this prompt: ${lost}, left out for size.`);
  await expect(page.getByTestId("bring-handoff-split")).toHaveCount(0);
});

test("when a level does not fit one request, the split comes first", async ({ page, server }) => {
  useShop(server, 10_400);
  await openImport(page);
  await openSheet(page);
  await expect(page.getByTestId("bmo-split-needed")).toContainText("Split it into parts");
  await expect(page.getByTestId("bmo-split-offered")).toHaveCount(0);
  const send = page.getByTestId("bmo-send");
  if (await send.count()) await expect(send).toHaveText("Send in one request anyway");
  await expect(send).not.toBeFocused();
});

test.describe("on a read-only server", () => {
  test.use({ readOnly: true });
  test("the page says in words what is not possible", async ({ page, server }) => {
    useShop(server);
    await page.getByTestId("breadcrumb").waitFor();
    await page.evaluate(() => (window.location.hash = "#/d/landscape?p=import"));
    await expect(page.getByTestId("import-readonly")).toContainText("This server is read-only: nothing can be scanned or imported.");
    await openAdvanced(page);
    await expect(page.getByTestId("split-by-agent-button").first()).toBeDisabled();
    await page.getByTestId("suggest-labels").click();
    await expect(page.getByTestId("bmo-explainer-reason")).toContainText("This task makes a draft");
    await expect(page.getByTestId("bmo-split")).toHaveCount(0);
  });
});

test("relationship labels in parts: offered, planned, one part sent and put into a draft", async ({ page, server }) => {
  useShop(server);
  new Project(server.root).edit((ws) => {
    const system = ws.model.softwareSystems[0]!.id;
    const ids = Array.from({ length: 101 }, (_, n) => createElement(ws, { kind: "container", parentId: system, name: `Service ${n}` }));
    for (let n = 0; n < 100; n++) createRelationship(ws, { sourceId: ids[n]!, destinationId: ids[n + 1]!, description: "Uses" });
  });
  await openImport(page);
  await page.getByTestId("suggest-labels").click();
  await page.getByTestId("bmo-split").click();
  await expect(card(page)).toContainText("Relationship labels:");
  await runNext(page, server);
  await expect(rows(page).first().getByTestId("bmo-proposal-relationship").first()).toContainText(/Service 0 →.*Service 1: Posts the totals of/);
  await page.getByTestId("parts-make-draft").click();
  await expect(card(page).getByTestId("import-result")).toBeVisible();
});
