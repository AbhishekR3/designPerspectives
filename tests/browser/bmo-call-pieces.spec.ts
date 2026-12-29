/** Browser tests of "Send this call to BMO" where time passes: an answer read while another piece is chosen, a paused call that went on before its answer was read, and the question before answers are lost. */

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, openDiagram, test, waitUntil, type Server } from "./fixtures.js";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";

const KEY = "components-payments-service";
const REL = "single-page-application--payments-controller";
const FOLDER = path.join("architecture", "import", "handoff", "bmo");

let target: http.Server;
let targetUrl = "";
test.beforeEach(async () => {
  target = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => res.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true}'));
  });
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
  targetUrl = `http://127.0.0.1:${(target.address() as AddressInfo).port}/`;
});
test.afterEach(async () => {
  target.closeAllConnections();
  await new Promise((r) => target.close(r));
});

const send = async (server: Server, method: string, p: string, body: unknown) => {
  const r = await fetch(server.url + "api" + p, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(r.status).toBe(200);
  return r.json();
};

/** A point on the line, and a way to call through it. BMO goes through the person's own agent, with a small window when `limit` is given. */
async function prepare(page: Page, server: Server, limit?: number) {
  fs.mkdirSync(path.join(server.root, ".dp"), { recursive: true });
  fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "handoff", ...(limit ? { contextWindows: { handoff: limit } } : {}) }));
  await send(server, "PATCH", "/elements/payments-service", { runUrl: targetUrl });
  const { url } = (await send(server, "POST", "/testing/points", { relationshipId: REL })) as { url: string };
  await page.evaluate(() => {
    window.localStorage.setItem("dp.bmoConnect", "handoff");
    window.localStorage.setItem("dp.bmoChatApp", "chat");
    window.localStorage.setItem("dp.testingNotice", "1");
  });
  await page.reload();
  await openDiagram(page, KEY);
  await page.getByTestId("testing-toggle").click();
  await expect(page.getByTestId("testing-strip")).toBeVisible();
  return (body: unknown) => fetch(`${url}/api/payments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body, null, 1) });
}

async function askAbout(page: Page, id: string) {
  if (!(await page.getByTestId("call-panel").isVisible())) await page.getByTestId(`call-row-${id}`).click();
  await page.getByTestId("call-ask-bmo").click();
  await expect(page.getByTestId("bmo-sheet")).toBeVisible();
}

/** A call too large for the window, asked in pieces, with piece 1's files written and its reply in the box. */
async function firstPiece(page: Page, server: Server) {
  const call = await prepare(page, server, 8192);
  expect((await call({ items: Array.from({ length: 900 }, (_, i) => `item number ${i} of the order`) })).status).toBe(200);
  await askAbout(page, "c1");
  await page.getByTestId("bmo-call-in-pieces").click();
  await expect(page.getByTestId("bmo-part-heading")).toContainText("Piece 1 of");
  await page.getByTestId("bmo-handoff-write").click();
  await page.getByTestId("bmo-paste").fill(citedAnswer([{ text: "The first piece asks for a payment.", cites: [{ kind: "model", ref: REL }] }]));
}

test("an answer read while another piece is chosen is filed under the piece it was asked for", async ({ page, server }) => {
  await firstPiece(page, server);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/bmo/handoff/result", async (route) => {
    await held;
    await route.continue();
  });
  const read = page.waitForResponse("**/api/bmo/handoff/result");
  await page.getByTestId("bmo-paste-check").click();
  await page.getByTestId("bmo-call-piece-2").click();
  await expect(page.getByTestId("bmo-part-heading")).toContainText("Piece 2 of");
  release();
  expect((await read).status()).toBe(200);
  await expect(page.getByTestId("bmo-call-answer-1")).toContainText("The first piece asks for a payment.");
  await expect(page.getByTestId("bmo-call-piece-1")).toContainText("answered");
  await expect(page.getByTestId("bmo-call-piece-2")).not.toContainText("answered");
  await expect(page.getByTestId("bmo-part-heading")).toContainText("Piece 2 of");
  await expect(page.getByTestId("bmo-result")).toHaveCount(0);
});

test("closing asks first when answers to pieces would be lost, by Cancel, Escape, the cross and a chip", async ({ page, server }) => {
  await firstPiece(page, server);
  await page.getByTestId("bmo-paste-check").click();
  await expect(page.getByTestId("bmo-result")).toContainText("The first piece asks for a payment.");
  await page.getByTestId("bmo-call-piece-2").click();
  await expect(page.getByTestId("bmo-cancel")).toBeVisible();
  const asks = async (title: string, leave: () => Promise<unknown>) => {
    await leave();
    await expect(page.getByTestId("dialog-title")).toContainText(title);
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("bmo-call-answer-1")).toBeVisible();
  };
  await asks("Close and lose the answers?", () => page.getByTestId("bmo-cancel").click());
  await asks("Close and lose the answers?", () => page.keyboard.press("Escape"));
  await asks("Close and lose the answers?", () => page.getByTestId("bmo-sheet").getByRole("button", { name: "Close", exact: true }).first().click());
  await asks("Leave and lose the answers?", () => page.getByTestId("bmo-call-answer-1").getByTestId("bmo-cite").click());
  await page.getByTestId("bmo-cancel").click();
  await page.getByTestId("dialog-confirm").click();
  await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
});

test("the answer about a paused call that went on can still be read; another call's answer is not taken for it", async ({ page, server }) => {
  const call = await prepare(page, server);
  await send(server, "POST", "/testing/step", { on: true });
  const paused = call({ amount: 1 });
  await expect(page.getByTestId("call-panel")).toBeVisible();
  await askAbout(page, "c1");
  await page.getByTestId("bmo-handoff-write").click();
  await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
  // The agent writes its answer into the folder.
  fs.writeFileSync(path.join(server.root, FOLDER, "result.json"), citedAnswer([{ text: "The call was waiting.", cites: [{ kind: "model", ref: REL }] }]));
  await page.getByTestId("bmo-cancel").click();
  await send(server, "POST", "/testing/calls/c1/release", { do: "continue" });
  expect((await paused).status).toBe(200);
  await waitUntil(async () => (await page.getByTestId("call-state").innerText()).includes("done"));

  // Another call first: what waits is not about it, and the page says so and what can be done.
  expect((await call({ amount: 2 })).status).toBe(200);
  await page.getByTestId("call-close").click();
  await askAbout(page, "c2");
  await page.getByTestId("bmo-handoff-write").click();
  await page.getByTestId("dialog-cancel").click();
  await page.getByTestId("bmo-handoff-read-kept").click();
  await expect(page.getByTestId("bmo-handoff-kept")).toContainText("is not one to what this sheet asks now");
  await expect(page.getByTestId("bmo-result")).toHaveCount(0);
  await page.getByTestId("bmo-cancel").click();

  await page.getByTestId("call-close").click();
  await askAbout(page, "c1");
  await page.getByTestId("bmo-handoff-write").click();
  await page.getByTestId("dialog-cancel").click();
  await expect(page.getByTestId("bmo-handoff-kept")).toContainText("if the answer is about this call");
  await page.getByTestId("bmo-handoff-read-kept").click();
  await expect(page.getByTestId("bmo-result")).toContainText("The call was waiting.");
});
