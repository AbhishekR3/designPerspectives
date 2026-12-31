/** Browser tests of "Send this call to BMO" (Wave 29): stop 9 of the demo's tour with the demo services, a direct answer that cites the call, the person's own agent with the files it leaves, a call that is too large, and a person without the permission bmo.run. No model and no network but this computer's. */

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { DEMO_DIR } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { startDemoSystem } from "../../src/demo/demoSystem.js";
import type { ProjectPermission } from "../../src/shared/permissions.js";
import { api, callAs, confirmDialog, expect, openDiagram, signIn, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "components-payments-service";
const PAY = "single-page-application--payments-controller";
const FRAUD = "fraud-check-client--fraud-detection-system";
const SAID = "The payment was accepted.";
const GOOD = citedAnswer([{ text: SAID, cites: [{ kind: "call", ref: "reply", lines: "1", quote: "HTTP 200" }] }]);

/** Something on this computer that answers every request, and what it was sent. */
interface StandIn {
  url: string;
  got: string[];
  close(): Promise<void>;
}
async function standIn(answer: (body: string, url: string) => string): Promise<StandIn> {
  const got: string[] = [];
  const srv = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf-8");
      got.push(body);
      res.setHeader("Content-Type", "application/json");
      res.end(answer(body, req.url ?? ""));
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`,
    got,
    close: async () => {
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    },
  };
}

const open: { close(): Promise<void> }[] = [];
test.afterEach(async () => {
  for (const s of open.splice(0)) await s.close();
});
async function started<T extends { close(): Promise<void> }>(s: Promise<T>): Promise<T> {
  const it = await s;
  open.push(it);
  return it;
}

const send = async (server: Server, method: string, p: string, body: unknown): Promise<void> => {
  const r = await fetch(`${server.url}api${p}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(r.ok, await r.clone().text()).toBe(true);
};

/** The components of the payments service with the testing mode on, and an intercept point on this line. Its address. */
async function openPoint(page: Page, line: string): Promise<string> {
  await openDiagram(page, KEY);
  await page.getByTestId("testing-toggle").click();
  await expect(page.getByTestId("testing-strip")).toBeVisible();
  await page.getByTestId(`edge-${line}`).click();
  await page.getByTestId("point-open").click();
  await expect(page.getByTestId("point-url")).toBeVisible();
  return (await page.getByTestId("point-url").innerText()).trim();
}

/** A payment through a point in front of a stand-in service, which repeats it, and that call open in the panel. */
async function openCall(page: Page, server: Server, payment: unknown = { customer: "Jo Example", toIban: "DE00" }): Promise<void> {
  const target = await started(standIn((body) => body));
  await send(server, "PATCH", "/elements/payments-service", { runUrl: target.url });
  await page.reload();
  const base = await openPoint(page, PAY);
  expect((await fetch(`${base}/api/payments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payment) })).status).toBe(200);
  await showCall(page);
}
/** From the line that is selected to the run log, and from there to the first call. */
async function showCall(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await page.getByTestId("call-row-c1").click();
  await expect(page.getByTestId("call-state")).toContainText("done");
}

const folder = (server: Server) => path.join(server.root, "architecture", "import", "handoff", "bmo");
const filesIn = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
/** The person's agent answers the prompt that lies there, with the mark it asks for. */
function agentAnswers(server: Server): void {
  const { tag } = JSON.parse(fs.readFileSync(path.join(folder(server), "handoff.json"), "utf-8")) as { tag: string };
  fs.writeFileSync(path.join(folder(server), "result.json"), JSON.stringify({ dp: tag, ...(JSON.parse(GOOD) as object) }));
}

async function fullPrompt(page: Page): Promise<Locator> {
  await page.getByTestId("bmo-prompt").locator("summary").click();
  await expect(page.getByTestId("bmo-prompt-user")).toBeVisible();
  return page.getByTestId("bmo-prompt-user");
}
/** Whether the one stands before the other on the page, and for a screen reader. */
const standsBefore = async (first: Locator, then: Locator): Promise<boolean> =>
  first.evaluate((a, b) => (a.compareDocumentPosition(b as Node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, await then.elementHandle());

test("stop 9 of the tour: a payment is paused and changed, comes back held, and its call is shown to BMO with the account number hidden", async ({ page, server, context }) => {
  // In the demo each service asks dp where to send its call, so it follows a point that opens.
  let point: string | null = null;
  const route = (caller: string, target: string) => (caller === "payments-service" && target === "fraud-detection-system" ? point : null);
  const demo = await started(startDemoSystem({ webDir: path.join(DEMO_DIR, "web-app"), ports: { web: 0, api: 0, payments: 0, mainframe: 0, fraud: 0 }, route }));
  await send(server, "PATCH", "/elements/fraud-detection-system", { runUrl: demo.urls.fraud });
  await page.reload();
  point = await openPoint(page, FRAUD);
  await page.getByTestId("bp-toggle").click();
  await expect(page.getByTestId(`bp-edge-${FRAUD}`)).toHaveAttribute("data-state", "on");

  const bank = await context.newPage();
  await bank.goto(demo.urls.web);
  await bank.locator("#pay").click();
  const body = page.getByTestId("call-req-body");
  await expect(body).toHaveValue(/"amount": 125,/);
  const paused = await body.inputValue();
  expect(paused).toContain('"toIban": "•••"');
  await body.fill(paused.replace('"amount": 125,', '"amount": 9000,'));
  await page.getByTestId("call-continue").click();
  await expect(bank.locator("#out")).toContainText("Status 202");
  await expect(bank.locator("#out")).toContainText("held");
  await bank.close();

  await page.getByTestId("call-close").click();
  await page.getByTestId("run-log").getByTestId("call-row-c1").click();
  await expect(page.getByTestId("call-acts")).toContainText("Paused by a breakpoint");
  await expect(page.getByTestId("call-acts")).toContainText("Changed");
  const ask = page.getByTestId("call-ask-bmo");
  await expect(ask).toHaveText("Send this call to BMO");
  await ask.click();

  // No LLM is connected: the ways to one, and nothing of the call on its way.
  await expect(page.getByTestId("bmo-sheet")).toContainText("BMO about call #1");
  await expect(page.getByTestId("bmo-connect")).toContainText("This needs an LLM");
  await expect(page.getByTestId("bmo-preview")).toHaveCount(0);
  await page.getByTestId("bmo-connect-use-handoff").click();
  await expect(page.getByTestId("bmo-call-observed")).toContainText("A value under an ordinary name, such as a customer's name, is not hidden");
  const prompt = await fullPrompt(page);
  await expect(prompt).toContainText('"toIban": "•••"');
  await expect(prompt).toContainText('"amount": 9000');
  await expect(prompt).toContainText('"score": 85');
  await expect(prompt).toContainText("Fraud Check Client");
  await expect(page.getByTestId("bmo-sheet")).not.toContainText("DE89370400440532013000");
  expect(filesIn(folder(server))).toEqual([]);
  expect(server.outgoing).toEqual([]);
});

test.describe("with an answer at once", () => {
  test.use({ bmoFake: { answers: { explain: GOOD } } });

  test("the statement stands with the line of the call it cites, and the answer is kept nowhere", async ({ page, server }) => {
    await openCall(page, server);
    await page.getByTestId("call-ask-bmo").click();
    await expect(page.getByTestId("bmo-preview")).toBeVisible();
    await expect(page.getByTestId("bmo-call-observed")).toBeVisible();
    // Nothing is written on this way, and the call fits.
    await expect(page.getByTestId("bmo-call-folder")).toHaveCount(0);
    await expect(page.getByTestId("bmo-call-too-large")).toHaveCount(0);
    expect(server.bmo!.calls).toHaveLength(0);
    await page.getByTestId("bmo-send").click();

    const statement = page.getByTestId("bmo-statement");
    await expect(statement).toContainText(SAID);
    await expect(statement.locator(".bmo-cite")).toHaveText(["[Reply, line 1]"]);
    await expect(page.getByTestId("bmo-answer-label")).toContainText("1 of 1 statement cited");
    // The call can only be read in the run log: neither the answer nor its cite is offered for the model.
    await expect(page.getByTestId("bmo-use-description")).toHaveCount(0);
    expect(server.bmo!.calls).toHaveLength(1);
    expect(server.bmo!.calls[0]!.user).toContain("Jo Example");
    expect(server.bmo!.calls[0]!.user).not.toContain("DE00");
    await page.getByTestId("bmo-close").click();
    await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
    await expect(page.getByTestId("call-panel")).toBeVisible();
    expect(filesIn(folder(server))).toEqual([]);
    expect((await api(server, "/bmo/conversations")).conversations).toEqual([]);
  });
});

test.describe("with the person's own agent", () => {
  /** The files of the prompt about the open call are written. */
  async function writeFiles(page: Page): Promise<void> {
    await page.getByTestId("call-ask-bmo").click();
    const use = page.getByTestId("bmo-connect-use-handoff");
    const write = page.getByTestId("bmo-handoff-write");
    // The choice is kept in this browser, so the second time there is nothing to choose.
    await expect(use.or(write)).toBeVisible();
    if (await use.isVisible()) await use.click();
    await write.click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
  }

  test("the sheet says that a file is written before it is, and the files go when the answer is read", async ({ page, server }) => {
    await openCall(page, server);
    await page.getByTestId("call-ask-bmo").click();
    await page.getByTestId("bmo-connect-use-handoff").click();
    const warning = page.getByTestId("bmo-call-folder");
    await expect(warning).toHaveText(
      "A file is written. Writing the files puts the masked call into the folder architecture/import/handoff/bmo, which git ignores. dP removes it when the answer is read.",
    );
    const write = page.getByTestId("bmo-handoff-write");
    expect(await standsBefore(page.getByTestId("bmo-call-observed"), page.getByTestId("bmo-preview"))).toBe(true);
    expect(await standsBefore(warning, write)).toBe(true);
    expect(filesIn(folder(server))).toEqual([]);

    await write.click();
    await expect(page.getByTestId("bmo-handoff-folder")).toHaveText("architecture/import/handoff/bmo");
    expect(filesIn(folder(server))).toContain("call.json");
    const written = filesIn(folder(server)).map((f) => fs.readFileSync(path.join(folder(server), f), "utf-8"));
    expect(written.join("\n")).toContain("Jo Example");
    expect(written.join("\n")).not.toContain("DE00");
    // No answer yet: that is said, and the files stay for the agent.
    await page.getByTestId("bmo-handoff-read").click();
    await expect(page.getByTestId("bmo-handoff-problems")).toBeVisible();
    expect(filesIn(folder(server))).toContain("call.json");

    agentAnswers(server);
    await page.getByTestId("bmo-handoff-read").click();
    await expect(page.getByTestId("bmo-statement")).toContainText(SAID);
    await expect(page.getByTestId("bmo-statement").locator(".bmo-cite")).toHaveText(["[Reply, line 1]"]);
    expect(filesIn(folder(server))).toEqual([]);
  });

  test("clearing the run log asks before it deletes an answer nobody has read, with the keyboard on Cancel", async ({ page, server }) => {
    await openCall(page, server);
    await writeFiles(page);
    agentAnswers(server);
    const held = filesIn(folder(server));
    await page.getByTestId("bmo-cancel").click();
    await page.getByTestId("call-close").click();
    const clear = page.getByTestId("run-log-clear");
    await clear.click();
    const dialog = page.getByTestId("dialog");
    await expect(dialog).toContainText("Clear the run log?");
    await expect(dialog).toContainText("BMO's answer about an observed call lies in architecture/import/handoff/bmo/ and nobody has read it.");
    // The keyboard starts where nothing is deleted.
    await expect(dialog.getByTestId("dialog-confirm")).not.toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("call-row-c1")).toBeVisible();
    expect(filesIn(folder(server))).toEqual(held);

    await clear.click();
    await expect(dialog.getByTestId("dialog-confirm")).toHaveText("Clear the log");
    await confirmDialog(page);
    await expect(page.getByTestId("run-log-empty")).toBeVisible();
    expect(filesIn(folder(server))).toEqual([]);
  });

  test("a prompt that has no answer goes with the run log without a question", async ({ page, server }) => {
    await openCall(page, server);
    await writeFiles(page);
    await page.getByTestId("bmo-cancel").click();
    await page.getByTestId("call-close").click();
    await page.getByTestId("run-log-clear").click();
    await expect(page.getByTestId("run-log-empty")).toBeVisible();
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    expect(filesIn(folder(server))).toEqual([]);
  });
});

test.describe("a call that is too large for the model", () => {
  // The model server is a stand-in on this computer.
  test.use({ loopbackCalls: true });

  const PAYMENT = Object.fromEntries(Array.from({ length: 700 }, (_, i) => [`field${i}`, `value number ${i} of this call`]));
  /** The prompts the model got. */
  const asked = (llm: StandIn): string[] => llm.got.filter((b) => b.includes('"messages"')).map((b) => (JSON.parse(b) as { messages: { content: string }[] }).messages.at(-1)!.content);

  /** An open call that does not fit, and the sheet about it. */
  async function askAbout(page: Page, server: Server): Promise<StandIn> {
    const llm = await started(
      standIn((body, url) => {
        if (url !== "/api/chat") return "{}";
        // Which piece it is stands in the prompt, and so does which of the two messages it holds.
        const prompt = (JSON.parse(body) as { messages: { content: string }[] }).messages.at(-1)!.content;
        const n = /This is piece (\d+) of \d+ of one observed call/.exec(prompt)?.[1];
        const cite = { kind: "call" as const, ref: prompt.includes("\n### request: ") ? "request" : "reply" };
        const content = JSON.stringify({ statements: [{ text: n ? `Piece ${n} was read.` : "The call without its bodies was read.", cites: [cite] }], unknowns: [] });
        return JSON.stringify({ model: "m", message: { role: "assistant", content }, done: true, done_reason: "stop", eval_count: 1 });
      }),
    );
    await send(server, "PUT", "/bmo/settings", { enabled: true, backend: "direct", provider: "ollama", model: "m", endpoint: llm.url, contextWindows: { "ollama/m": 12_000 } });
    await openCall(page, server, PAYMENT);
    await page.getByTestId("call-ask-bmo").click();
    await expect(page.getByTestId("bmo-call-too-large")).toBeVisible();
    return llm;
  }

  test("is offered in pieces: each has a preview of its own and is sent alone, and its answer stays beside the next one", async ({ page, server }) => {
    const llm = await askAbout(page, server);
    const inPieces = page.getByTestId("bmo-call-in-pieces");
    const of = Number(/^Ask in (\d+) pieces$/.exec(await inPieces.innerText())![1]);
    expect(of).toBeGreaterThan(1);
    // As a whole it cannot be sent.
    await expect(page.getByTestId("bmo-size-over")).toBeVisible();
    await expect(page.getByTestId("bmo-send")).toHaveAttribute("aria-disabled", "true");

    // A piece is asked for by the cutting that was shown, so that a call which changed meanwhile is not cut anew behind the person's back.
    const cuts: unknown[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && /\/api\/bmo\/(preview|run)$/.test(r.url())) cuts.push((r.postDataJSON() as { callPart?: { cut?: string } }).callPart?.cut);
    });
    await inPieces.click();
    await expect(page.getByTestId("bmo-part-heading")).toHaveText(`Piece 1 of ${of}`);
    await expect(page.getByTestId("bmo-call-too-large")).toHaveCount(0);
    await expect(page.getByTestId("bmo-call-pieces")).toContainText("Each piece is shown and sent on its own.");
    await expect(page.getByTestId("bmo-call-pieces").getByRole("button")).toHaveCount(of);
    await expect(page.getByTestId("bmo-call-piece-1")).toHaveAttribute("aria-current", "step");
    const first = await (await fullPrompt(page)).innerText();
    expect(first).toContain(`This is piece 1 of ${of} of one observed call.`);
    expect(asked(llm)).toEqual([]);
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-statement")).toContainText("Piece 1 was read.");
    await expect(page.getByTestId("bmo-call-piece-heading")).toHaveText(`Piece 1 of ${of}`);
    await expect(page.getByTestId("bmo-call-piece-1")).toHaveText("Piece 1, answered");
    // The rest is not sent by itself.
    expect(asked(llm)).toHaveLength(1);

    await page.getByTestId("bmo-call-piece-2").click();
    await expect(page.getByTestId("bmo-part-heading")).toHaveText(`Piece 2 of ${of}`);
    await expect(page.getByTestId("bmo-call-answer-1")).toContainText("Piece 1 was read.");
    const second = await (await fullPrompt(page)).innerText();
    expect(second).toContain(`This is piece 2 of ${of} of one observed call.`);
    // Another part of the call, and not the answer to the first.
    const held = (text: string) => new Set(text.match(/value number \d+ of/g));
    expect(held(first).size).toBeGreaterThan(10);
    expect(held(second).size).toBeGreaterThan(10);
    expect(second).not.toContain("was read.");
    expect(asked(llm)).toHaveLength(1);
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-statement").filter({ hasText: "Piece 2 was read." })).toBeVisible();
    await expect(page.getByTestId("bmo-call-answer-1")).toContainText("Piece 1 was read.");
    await expect(page.getByTestId("bmo-call-answer-2")).toHaveCount(0);
    expect(asked(llm)).toHaveLength(2);
    expect(asked(llm)[1]).not.toBe(asked(llm)[0]);
    expect(cuts.length).toBeGreaterThanOrEqual(4);
    expect(new Set(cuts).size).toBe(1);
    expect(cuts[0]).toMatch(/^[0-9a-f]{12}$/);
  });

  test("or without its bodies, which the sheet says, and what is sent has none", async ({ page, server }) => {
    const llm = await askAbout(page, server);
    await page.getByTestId("bmo-call-without-bodies").click();
    await expect(page.getByTestId("bmo-call-no-bodies")).toHaveText("The bodies of the call are left out of this prompt.");
    await expect(page.getByTestId("bmo-call-too-large")).toHaveCount(0);
    const prompt = await fullPrompt(page);
    await expect(prompt).toContainText("POST /api/payments");
    await expect(prompt).not.toContainText("value number");
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-statement")).toContainText("The call without its bodies was read.");
    expect(asked(llm)).toHaveLength(1);
    expect(asked(llm)[0]).not.toContain("value number");
  });
});

test.describe("with sign-in on", () => {
  const TESTER = "tess";
  test.use({
    users: {
      list: [
        { name: "arch", role: "architect" },
        { name: TESTER, role: "tester" },
      ] as never,
    },
  });
  const may = (server: Server, permissions: ProjectPermission[]) =>
    saveRoles(server.root, [...presetRoles(), { id: "tester", name: "Tester", permissions, defaultLens: "engineer", cannotSee: [] }], null);

  test("a person with testing and without bmo.run sees the call and no button for BMO, until they may run it", async ({ page, server }) => {
    may(server, ["open", "testing"]);
    const target = await started(standIn((body) => body));
    expect((await callAs(server, "arch", "PATCH", "/elements/payments-service", { body: { runUrl: target.url } })).status).toBe(200);
    await page.reload();
    await signIn(page, TESTER);
    const base = await openPoint(page, PAY);
    expect((await fetch(`${base}/api/payments`, { method: "POST", body: "{}" })).status).toBe(200);
    await showCall(page);
    await expect(page.getByTestId("call-resend")).toBeVisible();
    await expect(page.getByTestId("call-ask-bmo")).toHaveCount(0);

    may(server, ["open", "testing", "bmo.run"]);
    await page.reload();
    await waitUntil(async () => (await callAs(server, TESTER, "GET", "/state")).json.permissions.includes("bmo.run"));
    await page.getByTestId("call-row-c1").click();
    await expect(page.getByTestId("call-ask-bmo")).toBeVisible();
  });
});
