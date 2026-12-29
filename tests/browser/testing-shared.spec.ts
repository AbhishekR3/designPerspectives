/** Browser tests of System Testing as a team uses it (Wave 29): who acted on a call, why one was not paused, the settings, the notice about the first intercept point, a person without the permission testing, and a long run log. */

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Page } from "@playwright/test";
import { api, callAs, clickEmptyCanvas, expect, openDiagram, ROLE_USERS, signIn, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "components-payments-service";
const REL = "single-page-application--payments-controller";
const EDGE = `edge-${REL}`;

/** A stand-in target that answers every call. */
async function standIn() {
  const srv = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => res.end("{}"));
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`,
    async close() {
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    },
  };
}

let svc: Awaited<ReturnType<typeof standIn>>;
test.beforeEach(async () => {
  svc = await standIn();
});
test.afterEach(async () => {
  await svc.close();
});

async function setRunUrl(server: Server) {
  const r = await fetch(server.url + "api/elements/payments-service", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runUrl: svc.url }) });
  expect(r.status).toBe(200);
}

/** Open the components of the payments service, turn the mode on and select the line into the controller. */
async function enter(page: Page) {
  await openDiagram(page, KEY);
  await page.getByTestId("testing-toggle").click();
  await expect(page.getByTestId("testing-strip")).toBeVisible();
  await page.getByTestId(EDGE).click();
}

async function openPoint(page: Page): Promise<string> {
  await page.getByTestId("point-open").click();
  const url = page.getByTestId("point-url");
  await expect(url).toBeVisible();
  return (await url.innerText()).trim();
}

const post = (base: string) => fetch(`${base}/api/payments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"amount":1}' });

/** Leave the call that is open, or the line that is selected, so that the panel shows the run log. */
async function showRunLog(page: Page) {
  if (await page.getByTestId("call-panel").isVisible()) await page.getByTestId("call-close").click();
  else await clickEmptyCanvas(page);
  await expect(page.getByTestId("run-log")).toBeVisible();
}

test.describe("with sign-in on", () => {
  test.use({ users: { list: ROLE_USERS } });

  test("the call panel and the run log name who set the breakpoint and who released the call", async ({ page, server }) => {
    expect((await callAs(server, "architect", "PATCH", "/elements/payments-service", { body: { runUrl: svc.url } })).status).toBe(200);
    await signIn(page, "engineer");
    await enter(page);
    const base = await openPoint(page);
    expect((await callAs(server, "architect", "PUT", "/testing/breakpoints", { body: { breakpoints: [{ id: "b1", on: { type: "relationship", id: REL } }] } })).status).toBe(200);
    await expect(page.getByTestId(`bp-edge-${REL}`)).toHaveAttribute("data-state", "on");
    const pending = post(base);
    await page.getByTestId("call-continue").click();
    expect((await pending).status).toBe(200);
    await expect(page.getByTestId("call-acts")).toContainText("Paused by a breakpoint architect set");
    await expect(page.getByTestId("call-acts")).toContainText("Released by engineer");
    await showRunLog(page);
    await expect(page.getByTestId("run-act-c1")).toHaveText("Released by engineer");
  });

  test("a person without the permission testing is told so on the Test button, opens the mode and picks a trace", async ({ page }) => {
    await signIn(page, "viewer");
    await openDiagram(page, KEY);
    const toggle = page.getByTestId("testing-toggle");
    await expect(toggle).toBeEnabled();
    await expect(toggle).toHaveAttribute(
      "title",
      "System testing: show a trace on the diagram. Your role cannot pause calls. That needs the permission “Open intercept points; pause, change, answer or resend calls”.",
    );
    await toggle.click();
    await expect(page.getByTestId("testing-note")).toHaveText("You need the permission testing here: the Viewer role does not hold it. Traces can still be shown.");
    await expect(page.getByTestId("testing-points")).toHaveCount(0);
    const pick = page.getByTestId("testing-trace");
    await expect.poll(() => pick.locator("option").count()).toBeGreaterThan(1);
    await pick.selectOption({ index: 1 });
    await expect(page.getByTestId("observed-trace")).toBeVisible();
    await expect(page.getByTestId("observed-hop").first()).toBeVisible();
  });
});

test("a trace that is picked shows below a paused call, and what was typed in the call stays", async ({ page, server }) => {
  await setRunUrl(server);
  await page.reload();
  await enter(page);
  const base = await openPoint(page);
  const set = await fetch(`${server.url}api/testing/breakpoints`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ breakpoints: [{ id: "b1", on: { type: "relationship", id: REL } }] }),
  });
  expect(set.status).toBe(200);
  await expect(page.getByTestId(`bp-edge-${REL}`)).toHaveAttribute("data-state", "on");
  const pending = post(base);
  await page.getByTestId("call-req-body").fill('{"amount":2}');
  await expect.poll(() => page.getByTestId("testing-trace").locator("option").count()).toBeGreaterThan(1);
  await page.getByTestId("testing-trace").selectOption({ index: 1 });
  await expect(page.getByTestId("observed-trace")).toBeInViewport();
  await expect(page.getByTestId("call-req-body")).toHaveValue('{"amount":2}');
  await page.getByTestId("call-continue").click();
  expect((await pending).status).toBe(200);
});

test("Show trace brings the trace of a call into sight each time, also when it was the one shown before", async ({ page, server }) => {
  await setRunUrl(server);
  await page.reload();
  await enter(page);
  const base = await openPoint(page);
  const id = /"traceId": *"([0-9a-f]{32})"/.exec(fs.readFileSync(path.join(server.root, "traces", "sample.jsonl"), "utf-8"))![1]!;
  const known = { "Content-Type": "application/json", traceparent: `00-${id}-00f067aa0ba902b7-01` };
  expect((await fetch(`${base}/api/payments`, { method: "POST", headers: known, body: '{"amount":1}' })).status).toBe(200);
  await showRunLog(page);
  // So low that the trace, below the call, is out of sight unless it is brought there.
  await page.setViewportSize({ width: 1280, height: 480 });
  const open = async () => {
    await page.getByTestId("call-row-c1").click();
    await page.getByTestId("call-show-trace").click();
    await expect(page.getByTestId("observed-trace")).toBeInViewport();
    await expect(page.getByTestId("call-panel")).toBeVisible();
  };
  await open();
  await showRunLog(page);
  await open();
  // Pressed again with nothing else in between, after the person looked at the call.
  await page.getByTestId("panel").evaluate((e) => e.scrollTo(0, 0));
  await expect(page.getByTestId("observed-trace")).not.toBeInViewport();
  await page.getByTestId("call-show-trace").evaluate((e: HTMLElement) => e.click()); // a press that scrolls nothing itself
  await expect(page.getByTestId("observed-trace")).toBeInViewport();
});

test("Show trace says at once that dp is looking, and the answer takes nobody out of a field", async ({ page, server }) => {
  await setRunUrl(server);
  await page.reload();
  await enter(page);
  const base = await openPoint(page);
  const set = await fetch(`${server.url}api/testing/breakpoints`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ breakpoints: [{ id: "b1", on: { type: "relationship", id: REL } }] }),
  });
  expect(set.status).toBe(200);
  await expect(page.getByTestId(`bp-edge-${REL}`)).toHaveAttribute("data-state", "on");
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  const id = /"traceId": *"([0-9a-f]{32})"/.exec(fs.readFileSync(path.join(server.root, "traces", "sample.jsonl"), "utf-8"))![1]!;
  await page.route(`**/api/traces/${id}*`, async (route) => {
    await held;
    await route.continue();
  });
  const pending = fetch(`${base}/api/payments`, { method: "POST", headers: { traceparent: `00-${id}-00f067aa0ba902b7-01` }, body: "{}" });
  await page.getByTestId("call-show-trace").click();
  await expect(page.getByTestId("trace-pending")).toBeInViewport();
  await page.getByTestId("panel").evaluate((e) => e.scrollTo(0, 0));
  await expect(page.getByTestId("trace-pending")).not.toBeInViewport();
  await page.getByTestId("call-show-trace").evaluate((e: HTMLElement) => e.click()); // asked again while dp still looks
  await expect(page.getByTestId("trace-pending")).toBeInViewport();
  const body = page.getByTestId("call-req-body");
  await body.click();
  await expect(body).toBeInViewport();
  answer();
  await expect(page.getByTestId("observed-trace")).toHaveCount(1);
  await expect(body).toBeFocused();
  await expect(body).toBeInViewport();
  await page.getByTestId("call-continue").click();
  expect((await pending).status).toBe(200);
});

test("the run log says why a call was not paused", async ({ page, server }) => {
  await setRunUrl(server);
  await page.reload();
  await enter(page);
  const base = await openPoint(page);
  await page.getByTestId("testing-points").click();
  await page.getByTestId("max-held").fill("1");
  await page.getByTestId("max-held").press("Enter");
  await waitUntil(async () => (await api(server, "/testing")).options.maxHeld === 1);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("testing-setup")).toHaveCount(0);
  await page.getByTestId("bp-toggle").click();
  await expect(page.getByTestId(`bp-edge-${REL}`)).toHaveAttribute("data-state", "on");
  const first = post(base);
  await expect(page.getByTestId("testing-paused-count")).toContainText("1 paused");
  expect((await post(base)).status).toBe(200);
  await showRunLog(page);
  await expect(page.getByTestId("run-note-c2")).toHaveText("not paused: paused-call limit reached (1)");
  await page.getByTestId("testing-continue").click();
  expect((await first).status).toBe(200);
});

test("the settings keep what is chosen, and a refused number goes back with the reason", async ({ page, server }) => {
  await setRunUrl(server);
  await page.reload();
  await enter(page);
  const base = await openPoint(page);
  await page.getByTestId("testing-points").click();
  const max = page.getByTestId("max-held");
  await expect(max).toHaveValue("50");
  await max.fill("500");
  await max.press("Tab");
  await expect(page.getByTestId("testing-options-refused")).toContainText("from 1 to 200");
  await expect(max).toHaveValue("50");
  expect((await api(server, "/testing")).options.maxHeld).toBe(50);
  await max.fill("");
  await max.press("Tab");
  await expect(max).toHaveValue("50");
  await max.fill("7");
  await max.press("Tab");
  await waitUntil(async () => (await api(server, "/testing")).options.maxHeld === 7);
  await expect(page.getByTestId("testing-options-refused")).toHaveCount(0);

  // Saved or refused with Enter, the field keeps the focus, so that the next number can be typed.
  await max.fill("8");
  await max.press("Enter");
  await waitUntil(async () => (await api(server, "/testing")).options.maxHeld === 8);
  // Another page changes the setting: the field shows it.
  const other = await fetch(server.url + "api/testing/options", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ maxHeld: 9 }) });
  expect(other.status).toBe(200);
  await expect(max).toHaveValue("9");
  await expect(max).toBeFocused();
  await max.fill("500");
  await max.press("Enter");
  await expect(page.getByTestId("testing-options-refused")).toContainText("from 1 to 200");
  await expect(max).toHaveValue("9");
  await expect(max).toBeFocused();

  // Part of a second: dp keeps whole ones, and the field shows what is kept.
  const hold = page.getByTestId("hold-seconds");
  await hold.fill("45.4");
  await hold.press("Tab");
  await waitUntil(async () => (await api(server, "/testing")).options.holdSeconds === 45);
  await expect(hold).toHaveValue("45");
  await hold.fill("45.4");
  await hold.press("Tab");
  await expect(hold).toHaveValue("45");

  const log = path.join(server.root, ".dp", "testing-log.jsonl");
  await expect(page.getByTestId("log-file")).not.toBeChecked();
  await page.getByTestId("log-file").check();
  await waitUntil(async () => (await api(server, "/testing")).options.logFile === true);
  expect(fs.existsSync(log)).toBe(false);
  expect((await post(base)).status).toBe(200);
  await waitUntil(async () => fs.existsSync(log));
  await page.getByTestId("log-file").uncheck();
  await waitUntil(async () => (await api(server, "/testing")).options.logFile === false);
});

test("a long path is cut in the run log, and never in an endpoint that is added from it", async ({ page, server }) => {
  await setRunUrl(server);
  await page.reload();
  await enter(page);
  const base = await openPoint(page);
  const long = `/api/refunds${"/part".repeat(120)}`;
  expect((await fetch(base + long)).status).toBe(200);
  await showRunLog(page);
  await expect(page.getByTestId("call-row-c1").locator(".run-path")).toHaveText(/^\/api\/refunds(\/part)+.*…$/);
  await page.getByTestId("call-row-c1").click();
  await expect(page.getByTestId("call-request")).toContainText(long);
  await page.getByTestId("call-add-endpoint").click();
  await expect(page.getByText("An endpoint is at most 500 characters.")).toBeVisible();
  const line = (await api(server, "/state")).relationships.find((r: { id: string }) => r.id === REL);
  expect(JSON.stringify(line.endpoints)).not.toContain("refunds");
});

test("the notice about the first intercept point is shown once in a browser", async ({ page, server }) => {
  await setRunUrl(server);
  await page.reload();
  await enter(page);
  const notice = page.getByTestId("toast-report");
  await expect(notice).toHaveCount(0);
  await openPoint(page);
  await expect(notice).toContainText("dp now listens on a port of this computer");
  await expect(notice).toContainText("--allow-target-host");
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await openDiagram(page, KEY);
  if (!(await page.getByTestId("testing-strip").isVisible())) await page.getByTestId("testing-toggle").click();
  await page.getByTestId(EDGE).click();
  // Close the point and open it again: the same act as the first time, with nothing said.
  await page.getByTestId("testing-points").click();
  await page.locator('[data-testid^="point-row-"]').getByRole("button", { name: /close/i }).click();
  await waitUntil(async () => (await api(server, "/testing")).points.length === 0);
  await page.keyboard.press("Escape");
  await openPoint(page);
  await expect(notice).toHaveCount(0);
});

test("a long run log draws 100 calls at a time, and the keyboard goes on from the button", async ({ page, server }) => {
  await setRunUrl(server);
  const opened = await fetch(server.url + "api/testing/points", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ relationshipId: REL }) });
  const { url } = (await opened.json()) as { url: string };
  for (let i = 0; i < 250; i += 25) await Promise.all(Array.from({ length: 25 }, async () => (await post(url)).arrayBuffer()));
  await page.reload();
  await enter(page);
  await showRunLog(page);
  const rows = page.locator('[data-testid^="call-row-"]');
  const more = page.getByTestId("run-log-more");
  await expect(rows).toHaveCount(100);
  await expect(rows.first()).toContainText("#250");
  await expect(more).toHaveText("Show 100 more");
  await expect(page.getByTestId("run-log-older")).toHaveText("150 older calls not shown");
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(200);
  await expect(more).toHaveText("Show 50 more");
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(250);
  await expect(more).toHaveCount(0);
  await expect(rows.nth(200)).toBeFocused();
  await expect(rows.nth(200)).toContainText("#50");
  // How many are drawn stays while a call is open.
  await rows.nth(200).press("Enter");
  await expect(page.getByTestId("call-panel")).toBeVisible();
  await showRunLog(page);
  await expect(rows).toHaveCount(250);
});
