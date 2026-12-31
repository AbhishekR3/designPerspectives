/** Browser tests of System Testing by keyboard and for a screen reader (Wave 29): where the keyboard goes on when a call takes the place of what had it, what is said of a paused call, and what a narrow window shows. */

import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Locator, Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { api, expect, openDiagram, sizeTo, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "components-payments-service";
const REL = "single-page-application--payments-controller";

/** A stand-in target. While `hold` is set, it answers only once `answer` is called. */
async function standIn() {
  const waiting: (() => void)[] = [];
  const s = {
    url: "",
    hold: false,
    answer() {
      for (const go of waiting.splice(0)) go();
    },
    async close() {
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    },
  };
  const srv = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const go = () => res.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true}');
      if (s.hold) waiting.push(go);
      else go();
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  s.url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`;
  return s;
}

let svc: Awaited<ReturnType<typeof standIn>>;
test.beforeEach(async () => {
  svc = await standIn();
});
test.afterEach(async () => {
  await svc.close();
});

async function send(server: Server, method: string, p: string, body: unknown): Promise<any> {
  const r = await fetch(server.url + "api" + p, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(r.ok, await r.clone().text()).toBe(true);
  return r.json();
}

/** The payments service has an address; with `point`, the line into its controller has an intercept point already, whose base URL comes back. Then the mode is on. */
async function enter(page: Page, server: Server, point = true): Promise<string> {
  await send(server, "PATCH", "/elements/payments-service", { runUrl: svc.url });
  const base = point ? ((await send(server, "POST", "/testing/points", { relationshipId: REL })) as { url: string }).url : "";
  await page.reload();
  await openDiagram(page, KEY);
  await press(page.getByTestId("testing-toggle"));
  await expect(page.getByTestId("testing-strip")).toBeVisible();
  return base;
}

const breakpoint = (server: Server, on: boolean) => send(server, "PUT", "/testing/breakpoints", { breakpoints: on ? [{ id: "b1", on: { type: "relationship", id: REL } }] : [] });
const post = (base: string, p = "/api/payments", body: unknown = { amount: 1 }) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Press a control as the keyboard does: it has the focus, then Enter. */
async function press(what: Locator) {
  await what.focus();
  await what.press("Enter");
}
const title = (page: Page) => page.getByTestId("call-panel").getByRole("heading", { level: 2 });

test("by keyboard alone: a line, its intercept point, a paused call, the run log and out again, and the keyboard is never lost", async ({ page, server }) => {
  await enter(page, server, false);
  const line = page.locator(`.react-flow__edge[data-id="${REL}"]`);
  await press(line);
  await expect(page.getByTestId("testing-block")).toBeVisible();
  await expect(line).toBeFocused();

  // The button goes when the point is open: the keyboard goes on at the address it gave.
  await press(page.getByTestId("point-open"));
  const url = page.getByTestId("point-url");
  await expect(url).toBeFocused();
  const base = (await url.innerText()).trim();
  await press(page.getByTestId("toast-report").getByRole("button", { name: "Dismiss" }));
  await expect(url).toBeFocused();

  // A call that gets paused takes the place of the breakpoint's switch, and then of the run log.
  await page.getByTestId("bp-toggle").press("Space");
  await expect(page.getByTestId(`bp-edge-${REL}`)).toHaveAttribute("data-state", "on");
  let pending = post(base);
  await expect(title(page)).toBeFocused();
  await page.getByTestId("call-req-body").fill('{"amount":2}');
  await press(page.getByTestId("call-continue"));
  expect((await pending).status).toBe(200);
  await expect(page.getByTestId("call-state")).toContainText("done");
  await expect(title(page)).toBeFocused();
  await press(page.getByTestId("call-close"));
  await expect(page.getByTestId("call-row-c1")).toBeFocused();
  pending = post(base);
  await expect(title(page)).toBeFocused();
  await expect(page.getByTestId("call-panel")).toContainText("Call #2");

  // The buttons of the strip have nothing to act on any more, and keep the keyboard.
  const go = page.getByTestId("testing-continue");
  await press(go);
  expect((await pending).status).toBe(200);
  await expect(go).toHaveAttribute("aria-disabled", "true");
  await expect(go).toBeFocused();

  // Send again, not after all, and then yes: it is a call of its own.
  await press(page.getByTestId("call-close"));
  await press(page.getByTestId("call-row-c2"));
  await expect(title(page)).toBeFocused();
  await press(page.getByTestId("call-resend"));
  await expect(page.getByRole("heading", { name: "Send again" })).toBeFocused();
  await press(page.getByTestId("call-panel").getByRole("button", { name: "Cancel" }));
  await expect(page.getByTestId("call-resend")).toBeFocused();
  await press(page.getByTestId("call-resend"));
  await press(page.getByTestId("call-resend-go"));
  await expect(page.getByTestId("call-panel")).toContainText("Call #3");
  await expect(page.getByTestId("call-state")).toContainText("done");
  await expect(title(page)).toBeFocused();

  await press(page.getByTestId("call-close"));
  await expect(page.getByTestId("call-row-c3")).toBeFocused();
  const clear = page.getByTestId("run-log-clear");
  await press(clear);
  await expect(page.getByTestId("run-log-empty")).toBeVisible();
  await expect(clear).toBeFocused();
  await press(page.getByTestId("testing-exit"));
  await expect(page.getByTestId("testing-strip")).toHaveCount(0);
  await expect(page.getByTestId("testing-toggle")).toBeFocused();
});

test("a paused call, its release and its end are said once each, and not again with each look at the run log", async ({ page, server }) => {
  svc.hold = true;
  const base = await enter(page, server);
  await breakpoint(server, true);
  await expect(page.getByTestId(`bp-edge-${REL}`)).toHaveAttribute("data-state", "on");
  const region = page.getByTestId("testing-said");
  await expect(region).toHaveRole("status");
  await expect(region).toBeEmpty();
  // Every time the text is written, also with the same words.
  await region.evaluate((el) => {
    const said: string[] = [];
    (window as unknown as { said: string[] }).said = said;
    new MutationObserver(() => said.push(el.textContent ?? "")).observe(el, { childList: true, characterData: true, subtree: true });
  });
  const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said);

  const pending = post(base, "/api/payments?card=4242");
  await expect(region).toHaveText("Call #1 is paused: POST /api/payments.");
  await press(page.getByTestId("testing-continue"));
  await expect(region).toHaveText("Call #1 goes on.");
  svc.answer();
  expect((await pending).status).toBe(200);
  await expect(region).toHaveText("Call #1: done, 200.");

  // More looks at the run log, with calls that nobody paused.
  svc.hold = false;
  await breakpoint(server, false);
  for (let i = 0; i < 3; i++) await post(base);
  await expect(page.getByTestId("calls-edge-" + REL)).toHaveText("4 calls");
  expect(await said()).toEqual(["Call #1 is paused: POST /api/payments.", "Call #1 goes on.", "Call #1: done, 200."]);
});

test("the dialog of the intercept points keeps the keyboard when a point is closed, and its buttons say which point", async ({ page, server }) => {
  await enter(page, server);
  await press(page.getByTestId("testing-points"));
  const dialog = page.getByRole("dialog", { name: "Intercept points" });
  await expect(dialog.getByLabel("Calls paused at once, at most (1 to 200)")).toHaveValue("50");
  // At 200% zoom the word is not broken over two lines.
  await sizeTo(page, 750, 475);
  const lines = await dialog.getByRole("columnheader", { name: "State" }).evaluate((th) => {
    const words = document.createRange();
    words.selectNodeContents(th);
    return words.getClientRects().length;
  });
  expect(lines).toBe(1);
  await press(dialog.getByRole("button", { name: "Close Single-Page Application → Payments Service" }));
  await expect(dialog.getByText("No intercept points yet.")).toBeVisible();
  await expect(dialog).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("testing-points")).toBeFocused();
});

test("before the files of a call are written, the button says so in one sentence", async ({ page, server }) => {
  const base = await enter(page, server);
  await post(base);
  await press(page.getByTestId("call-row-c1"));
  await press(page.getByTestId("call-ask-bmo"));
  await press(page.getByTestId("bmo-connect-use-handoff"));
  const sentence = "A file is written. Writing the files puts the masked call into the folder architecture/import/handoff/bmo, which git ignores. dP removes it when the answer is read.";
  await expect(page.getByTestId("bmo-handoff-write")).toHaveAccessibleDescription(sentence);
  // As it is drawn: a line of its own for each part would be a line break here.
  expect(await page.getByTestId("bmo-call-folder").evaluate((el: HTMLElement) => el.innerText.trim())).toBe(sentence);
});

test.describe("with an LLM", () => {
  const answer = citedAnswer([{ text: "The service took the payment.", cites: [{ kind: "call", ref: "request", lines: "1" }] }]);
  test.use({ bmoFake: { answers: { explain: answer } } });

  test("an answer about a call is said, with its piece, and no piece before it is answered", async ({ page, server }) => {
    await send(server, "PUT", "/bmo/settings", { enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": 12_000 } });
    const base = await enter(page, server);
    await post(base);
    await post(base, "/api/payments", { items: Array.from({ length: 700 }, (_, i) => ({ id: i, text: `value number ${i} of a long list` })) });
    const said = page.getByTestId("bmo-review-said");

    await press(page.getByTestId("call-row-c1"));
    await press(page.getByTestId("call-ask-bmo"));
    await expect(said).toBeEmpty();
    await press(page.getByTestId("bmo-send"));
    await expect(said).toHaveText("BMO answered.");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("call-ask-bmo")).toBeFocused();

    await press(page.getByTestId("call-close"));
    await press(page.getByTestId("call-row-c2"));
    await press(page.getByTestId("call-ask-bmo"));
    await press(page.getByTestId("bmo-call-in-pieces"));
    const heading = page.getByTestId("bmo-part-heading");
    await expect(heading).toHaveText(/^Piece 1 of \d+$/);
    await expect(heading).toBeFocused();
    const of = (await heading.innerText()).split(" ").at(-1);
    await press(page.getByTestId("bmo-send"));
    await expect(said).toHaveText(`BMO answered piece 1 of ${of}.`);
    const written = await said.evaluateHandle((el) => {
      const texts: string[] = [];
      new MutationObserver(() => texts.push(el.textContent ?? "")).observe(el, { childList: true, characterData: true, subtree: true });
      return texts;
    });
    await press(page.getByTestId("bmo-call-piece-2"));
    await expect(heading).toHaveText(`Piece 2 of ${of}`);
    await expect(heading).toBeFocused();
    await expect(said).toBeEmpty();
    expect((await written.jsonValue()).filter(Boolean)).toEqual([]);
  });
});

test("in a narrow window a long path and the base URL go on on the next line, and the title of a released call is in view", async ({ page, server }) => {
  const long = "/api/payments/" + "averylongsegmentwithoutabreak".repeat(8);
  const base = await enter(page, server);
  await sizeTo(page, 900, 475);
  await press(page.locator(`.react-flow__edge[data-id="${REL}"]`));
  if (await page.getByTestId("panel-open").isVisible()) await press(page.getByTestId("panel-open"));
  const url = page.getByTestId("point-url");
  await expect(url).toHaveText(base);
  expect(await url.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

  await breakpoint(server, true);
  const pending = post(base, long);
  await expect(page.getByTestId("call-req-body")).toBeVisible();
  await press(page.getByTestId("call-continue"));
  expect((await pending).status).toBe(200);
  await expect(title(page)).toBeFocused();
  const head = (await page.getByTestId("panel").locator(".panel-head").boundingBox())!;
  await expect.poll(async () => (await title(page).boundingBox())!.y).toBeGreaterThanOrEqual(head.y + head.height);

  await press(page.getByTestId("call-close"));
  const row = page.getByTestId("call-row-c1");
  await expect(row).toBeFocused();
  const path = row.locator(".run-path");
  const lineHeight = (await row.locator(".run-method").boundingBox())!.height;
  expect((await path.boundingBox())!.height).toBeGreaterThan(2.5 * lineHeight);
  expect(await path.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  // On the lighter ground of a row under the mouse, the muted grey would be too faint.
  await row.hover();
  await expect(row.locator(".run-seq")).toHaveCSS("color", await row.evaluate((el) => getComputedStyle(el).color));
  await waitUntil(async () => (await api(server, "/testing")).held.length === 0);
});
