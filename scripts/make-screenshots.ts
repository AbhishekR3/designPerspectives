/**
 * Take the README's screenshots (`docs/images/`) from the demo, so they show the app as it is today. Run it from the repository root after a change that alters
 * what they show, with the UI built:  npm run make-screenshots [-- NAME ...]  (names: the keys of SHOTS below; none = all). Then look at each picture before you commit it.
 *
 * Everything on them is made up: the demo bank and a small shop's code, each in a temporary folder that is removed at the end. No request leaves this
 * computer: BMO's answer is a canned one (ANSWER below), about the demo and with real citations. The pictures are not byte-stable (fonts, dates), so CI does not compare
 * them; `tests/unit/readme.test.ts` checks that each picture the README names is there.
 */

import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import { chromium, type Browser, type Page } from "@playwright/test";
import { citedAnswer, fakeBackend } from "../src/assistant/fakeBackend.js";
import { keySource } from "../src/core/credentials.js";
import { DiskCode } from "../src/core/codeFiles.js";
import { ownFolderTest } from "../src/core/codeView.js";
import { Drafts } from "../src/core/drafts.js";
import { initProject, Project, staticDir } from "../src/core/project.js";
import { readDemoHistory, writeDemoHistory } from "../src/demo/demoHistory.js";
import { scanProject } from "../src/import/importStatus.js";
import { createApp } from "../src/server/app.js";

const OUT = path.join(process.cwd(), "docs", "images");
/** The size of the window (a shot can have its own), and how many picture pixels stand for one of its pixels, so a picture is sharp on a page about 900 pixels wide. */
const SIZE = { width: 1100, height: 680 };
const SCALE = 1.6;

const DRAFT = "draft:tell-customers-when-a-payment-is-held";

/** What the canned backend answers to the one question of the "ask" picture. Each statement is true in the demo and cites it. */
const ANSWER = citedAnswer([
  {
    text: "Every outgoing payment is scored for fraud risk by the **Fraud Detection System** before it is submitted. Suspicious ones are held for review.",
    cites: [{ kind: "model", ref: "fraud-detection-system" }],
  },
  { text: "A **Fraud Analyst** reviews the held payments and releases or blocks them.", cites: [{ kind: "model", ref: "fraud-analyst" }] },
]);

/** A small made-up shop, for the picture of the guided import. */
const SHOP: Record<string, string> = {
  "README.md": "# Corner Books\n\nCorner Books sells books online and in two shops.\n",
  "compose.yml":
    'services:\n  api:\n    build: ./api\n    ports: ["3000:3000"]\n    environment:\n      DATABASE_URL: postgres://orders-db:5432/shop\n    depends_on: [orders-db]\n  web:\n    build: ./web\n    ports: ["80:80"]\n    environment:\n      API_URL: http://api:3000\n    depends_on: [api]\n  orders-db:\n    image: postgres:16\n',
  "api/Dockerfile": 'FROM node:20\nEXPOSE 3000\nCMD ["node", "src/index.js"]\n',
  "api/package.json":
    '{\n  "name": "shop-api",\n  "description": "Takes orders and payments.",\n  "scripts": { "start": "node src/index.js" },\n  "dependencies": { "express": "4", "stripe": "14" }\n}\n',
  "api/src/index.ts": 'import Stripe from "stripe";\nimport { orders } from "./orders/index.js";\norders(new Stripe(process.env.STRIPE_KEY!));\n',
  "api/src/orders/index.ts": "export const orders = (pay: unknown) => pay;\n",
  "web/package.json": '{\n  "name": "shop-web",\n  "description": "What customers open in the browser.",\n  "scripts": { "start": "vite" },\n  "dependencies": { "react": "19", "vite": "6" }\n}\n',
  "web/src/main.tsx": "export const page = 1;\n",
};

interface Places {
  bank: string;
  bankFolder: string;
  shop: string;
}
interface Shot {
  size?: { width: number; height: number };
  /** What is open or folded before the page loads (the app's own browser preferences). */
  prefs?: Record<string, string>;
  /** The lens the diagram is shown in. */
  lens?: string;
  open: (at: Places) => string;
  /** One text of a file of the bank's code that is another one while the picture is taken. */
  code?: { file: string; from: string; to: string };
  /** What to do on the page before the picture. What it gives back runs after the picture, so that a change to the demo is not on the next one. */
  stage?: (page: Page) => Promise<void | (() => Promise<void>)>;
  /** The part of the window to keep (default: all of it). */
  clip?: { x: number; y: number; width: number; height: number };
}

const node = (page: Page, id: string) => page.getByTestId(`node-${id}`);
const settle = (page: Page, ms = 700) => page.waitForTimeout(ms);

/** Zoom and move the diagram, with the mouse as a person does, until the boxes `ids` fill `room` (a part of the window). */
async function closeUp(page: Page, ids: string[], room: { x: number; y: number; width: number; height: number }): Promise<void> {
  const around = async () => {
    const boxes = await Promise.all(ids.map(async (id) => (await node(page, id).boundingBox())!));
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
  };
  /** A point of the empty canvas, to hold the diagram by. */
  const empty = () =>
    page.evaluate((r) => {
      for (let y = r.y + 10; y < r.y + r.height; y += 12)
        for (let x = r.x + 10; x < r.x + r.width; x += 12) if (document.elementFromPoint(x, y)?.classList.contains("react-flow__pane")) return { x, y };
      throw new Error("no empty canvas to hold");
    }, room);
  const centre = async () => {
    const b = await around();
    const from = await empty();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + room.x + room.width / 2 - (b.x + b.width / 2), from.y + room.y + room.height / 2 - (b.y + b.height / 2), { steps: 8 });
    await page.mouse.up();
    await settle(page, 200);
  };
  await centre();
  const b = await around();
  const factor = Math.min(room.width / b.width, room.height / b.height);
  const at = await empty();
  await page.mouse.move(at.x, at.y);
  // One wheel step of d pixels changes the size by 2^(-d * 0.002).
  const steps = 10;
  for (let i = 0; i < steps; i++) await page.mouse.wheel(0, (-Math.log2(factor) * 500) / steps);
  await settle(page, 400);
  await centre();
  await page.mouse.move(1, 1);
}

/** A change to the project behind the page, as its buttons make it. */
const call = (page: Page, url: string, body: object): Promise<unknown> =>
  page.evaluate(async (c) => fetch(c.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c.body) }).then(async (r) => r.json()), { url, body });

const FOLDED = { "dp.leftOpen": "0", "dp.rightOpen": "0", "dp.paletteOpen": "0" };

/** The same boxes of the same diagram, in the lens of one audience: two of these side by side show what a lens does. Cut to the boxes, because each is half as wide on the page. */
const LENS_ROOM = { x: 110, y: 150, width: 560, height: 400 };
const lens = (id: string): Shot => ({
  size: { width: 1100, height: 900 },
  prefs: FOLDED,
  lens: id,
  open: (at) => `${at.bank}#/d/containers-internet-banking-system`,
  stage: (page) => closeUp(page, ["api-application", "payments-service", "session-cache", "database"], { x: 140, y: 175, width: 500, height: 350 }),
  clip: LENS_ROOM,
});

const SHOTS: Record<string, Shot> = {
  overview: {
    size: { width: 1240, height: 720 },
    prefs: { ...FOLDED, "dp.rightOpen": "1" },
    lens: "architect",
    open: (at) => `${at.bank}#/d/containers-internet-banking-system`,
    stage: async (page) => {
      await closeUp(page, ["api-application", "payments-service", "session-cache", "payment-events"], { x: 40, y: 250, width: 700, height: 390 });
      await node(page, "payments-service").click();
      await settle(page);
    },
  },
  "lens-operations": lens("operations"),
  "lens-finance": lens("finance"),
  draft: {
    prefs: FOLDED,
    open: (at) => `${at.bank}#/d/containers-internet-banking-system?m=${DRAFT}&c=base`,
    stage: (page) => closeUp(page, ["payments-service", "held-payment-notifier"], { x: 620, y: 190, width: 360, height: 430 }),
  },
  flow: {
    prefs: FOLDED,
    open: (at) => `${at.bank}#/d/flow-make-a-payment`,
    stage: async (page) => {
      await closeUp(page, ["payments-controller", "payment-orchestrator", "fraud-check-client", "session-cache"], { x: 380, y: 160, width: 660, height: 470 });
      for (let i = 0; i < 4; i++) await page.getByRole("button", { name: /^Next/ }).click();
      await settle(page);
    },
  },
  import: {
    size: { width: 1000, height: 600 },
    prefs: FOLDED,
    open: (at) => `${at.shop}#/d/landscape?p=${encodeURIComponent("import/interview/c1/c1:system:Stripe")}`,
  },
  findings: {
    size: { width: 1000, height: 650 },
    prefs: FOLDED,
    open: (at) => `${at.bank}#/d/landscape?p=findings`,
    // The line that stop 26 of the demo's tour draws: a web page straight to a database.
    stage: async (page) => {
      await call(page, "/api/relationships", { sourceId: "single-page-application", destinationId: "database", description: "Reads the account names from", technology: "HTTPS" });
      await page.reload();
      await settle(page, 1800);
      return async () => void (await call(page, "/api/undo", {}));
    },
  },
  // The file of a message lost a field: the badge on the line of the one who reads it, and what the panel says of it.
  contract: {
    size: { width: 1120, height: 620 },
    prefs: { ...FOLDED, "dp.rightOpen": "1" },
    lens: "architect",
    code: { file: "sample_code/payments/events.schema.json", from: '"mainframeReference":', to: '"reference":' },
    open: (at) => `${at.bank}#/d/components-notification-service`,
    stage: async (page) => {
      await closeUp(page, ["event-listener", "channel-router", "template-renderer"], { x: 250, y: 165, width: 330, height: 370 });
      await page.getByTestId("contract-edge-event-listener--payment-events").click();
      await settle(page);
    },
  },
  history: {
    size: { width: 1000, height: 640 },
    open: (at) => `${at.bank}#/history`,
    stage: async (page) => {
      await call(page, "/api/relationships", { sourceId: "fraud-analyst", destinationId: "payments-service", description: "Releases or blocks held payments in", technology: "HTTPS" });
      await page.reload();
      await page.getByTestId(/^gitcommit-open-/).click();
      await page.getByTestId("gitcommit-title").fill("the fraud analyst releases held payments");
      await page.getByTestId("gitcommit-why").fill("Customers asked who decides about a payment that waits.");
      await page.getByTestId("gitcommit-why").blur();
      await settle(page);
      return async () => void (await call(page, "/api/undo", {}));
    },
  },
  // A real call between two services, held on its line: a payment that waits for its fraud check. Nothing runs at the other end, because the call never gets there.
  testing: {
    size: { width: 1240, height: 640 },
    prefs: { ...FOLDED, "dp.rightOpen": "1", "dp.testingNotice": "1" },
    lens: "architect",
    open: (at) => `${at.bank}#/d/components-payments-service?t=1`,
    stage: async (page) => {
      const relationshipId = "fraud-check-client--fraud-detection-system";
      const { url } = (await call(page, "/api/testing/points", { relationshipId })) as { url: string };
      await page.evaluate(
        async (breakpoints) => fetch("/api/testing/breakpoints", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ breakpoints }) }),
        [{ id: "picture", on: { type: "relationship", id: relationshipId }, phase: "request", conditions: [], enabled: true }],
      );
      const pay = { amount: 120, currency: "GBP", toIban: "GB33BUKB20201555555555" };
      const held = fetch(`${url}/score`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pay) }).catch(() => null);
      await page.getByTestId("call-acts").waitFor();
      // The page brings the paused line into view first.
      await settle(page, 1500);
      await closeUp(page, ["fraud-check-client", "fraud-detection-system"], { x: 170, y: 200, width: 420, height: 350 });
      await settle(page);
      return async () => {
        await page.evaluate(async () => fetch("/api/testing/release-all", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }));
        await held;
      };
    },
  },
  metrics: {
    size: { width: 1000, height: 650 },
    prefs: FOLDED,
    open: (at) => `${at.bank}#/d/landscape?p=metrics`,
  },
  characteristics: {
    size: { width: 1000, height: 560 },
    prefs: FOLDED,
    open: (at) => `${at.bank}#/d/landscape?p=characteristics/api-application`,
    stage: (page) => page.getByTestId("characteristics-table").waitFor(),
  },
  // The tables of the page Model: the parts, and what is still missing of them.
  model: {
    size: { width: 1100, height: 600 },
    prefs: FOLDED,
    open: (at) => `${at.bank}#/d/landscape?p=model`,
    // The parts with the most lines first: they show every column filled.
    stage: async (page) => {
      const lines = page.getByRole("columnheader", { name: "Lines" }).getByRole("button");
      await lines.click();
      await lines.blur();
      await settle(page, 300);
    },
  },
  decisions: { size: { width: 1200, height: 700 }, prefs: FOLDED, open: (at) => `${at.bank}#/d/landscape?p=decisions/0004` },
  ask: {
    size: { width: 1100, height: 700 },
    prefs: FOLDED,
    lens: "architect",
    open: (at) => `${at.bank}#/d/landscape`,
    stage: async (page) => {
      await closeUp(page, ["fraud-analyst", "fraud-detection-system"], { x: 80, y: 170, width: 420, height: 420 });
      await page.getByTestId("bmo-menu").click();
      await page.getByTestId("bmo-ask").click();
      await page.getByTestId("bmo-chat-input").fill("What happens when a payment looks suspicious?");
      await page.getByTestId("bmo-chat-input").press("Enter");
      await page.getByTestId("bmo-chat-send").click();
      await page.locator('[data-testid="bmo-chat-message"][data-role="bmo"]').waitFor();
      await settle(page);
    },
  },
};

async function listen(fetch: Parameters<typeof serve>[0]["fetch"]): Promise<{ url: string; stop: () => Promise<void> }> {
  const srv = await new Promise<ReturnType<typeof serve>>((ok) => {
    const s = serve({ fetch, port: 0, hostname: "127.0.0.1" }, () => ok(s));
  });
  return {
    url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`,
    stop: () =>
      new Promise((done) => {
        (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
        srv.close(() => done());
      }),
  };
}

async function take(browser: Browser, name: string, shot: Shot, at: Places): Promise<void> {
  const code = shot.code && { file: path.join(at.bankFolder, shot.code.file), text: "" };
  if (code) {
    code.text = fs.readFileSync(code.file, "utf-8");
    if (!code.text.includes(shot.code!.from)) throw new Error(`${name}: ${shot.code!.from} is not in ${shot.code!.file}`);
    fs.writeFileSync(code.file, code.text.replace(shot.code!.from, shot.code!.to));
  }
  const context = await browser.newContext({ viewport: shot.size ?? SIZE, deviceScaleFactor: SCALE, colorScheme: "dark", reducedMotion: "reduce" });
  await context.addInitScript((prefs) => Object.entries(prefs).forEach(([k, v]) => window.localStorage.setItem(k, v)), { ...(shot.prefs ?? {}), ...(shot.lens ? { "dp.lens": shot.lens } : {}) });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(shot.open(at));
  await settle(page, 1800);
  const undo = await shot.stage?.(page);
  // A page opened from its address has the keyboard focus on its heading; a picture does not need the ring.
  await page.evaluate(() => document.activeElement instanceof HTMLHeadingElement && document.activeElement.blur());
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, ...(shot.clip ? { clip: shot.clip } : {}) });
  console.log(`${path.relative(process.cwd(), file)}  ${Math.round(fs.statSync(file).size / 1024)} KB`);
  await undo?.();
  if (code) fs.writeFileSync(code.file, code.text);
  await context.close();
}

async function main(names: string[]): Promise<void> {
  if (staticDir() === null) throw new Error("The UI is not built: run `npm run build` in ui/ first.");
  const unknown = names.filter((n) => !SHOTS[n]);
  if (unknown.length) throw new Error(`No picture named ${unknown.join(", ")}. There are: ${Object.keys(SHOTS).join(", ")}.`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-screenshots-"));
  const stops: (() => Promise<void>)[] = [];
  try {
    const keys = keySource({ env: null, dir: path.join(root, "keys") });
    const noNetwork = async (): Promise<never> => Promise.reject(new Error("no request leaves this computer"));
    const bank = path.join(root, "bank");
    initProject(bank, { demo: true });
    // Its made-up git history, and a made-up person who commits: a picture never shows the settings of whoever takes it.
    fs.writeFileSync(path.join(root, "gitconfig"), "[user]\n\tname = Ana Lima\n\temail = ana.lima@bank.example\n");
    process.env.GIT_CONFIG_GLOBAL = path.join(root, "gitconfig");
    process.env.GIT_CONFIG_NOSYSTEM = "1";
    const past = readDemoHistory(path.join(process.cwd(), "demo"));
    if (past) writeDemoHistory(bank, past);
    // As if a person had connected a model on their own computer; the canned backend below answers in its place.
    fs.mkdirSync(path.join(bank, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(bank, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "gemma3" }));
    const shop = path.join(root, "corner-books");
    for (const [rel, text] of Object.entries(SHOP)) {
      fs.mkdirSync(path.dirname(path.join(shop, rel)), { recursive: true });
      fs.writeFileSync(path.join(shop, rel), text);
    }
    initProject(shop, { demo: false });
    const model = new Project(shop);
    const code = new DiskCode(shop);
    scanProject(model, new Drafts(model), code, ownFolderTest(model, code));

    const servers = await Promise.all([listen(createApp(bank, { keys, fetch: noNetwork, bmoBackend: fakeBackend({ ask: ANSWER }) }).fetch), listen(createApp(shop, { keys, fetch: noNetwork }).fetch)]);
    stops.push(...servers.map((s) => s.stop));
    const at: Places = { bank: servers[0].url, bankFolder: bank, shop: servers[1].url };
    const exe = process.env.DP_E2E_CHROME;
    const browser = await chromium.launch(exe ? { executablePath: exe } : {});
    stops.unshift(() => browser.close());
    fs.mkdirSync(OUT, { recursive: true });
    for (const [name, shot] of Object.entries(SHOTS)) if (!names.length || names.includes(name)) await take(browser, name, shot, at);
  } finally {
    for (const stop of stops) await stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

await main(process.argv.slice(2));
