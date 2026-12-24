/** Wave 14a in the browser: the context window and local runtimes in the BMO settings, the size line, and what is too large. A stand-in model server on 127.0.0.1; no model, no network. */

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { expect, node, openDiagram, sizeTo, test, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const ANSWER = citedAnswer([{ text: "The Internet Banking System lets customers bank online.", cites: [{ kind: "model", ref: "internet-banking-system" }] }]);

interface StandIn {
  url: string;
  host: string;
  /** Every request received, as `METHOD path`. */
  calls: string[];
  /** The context length `/api/show` reports; null: none. */
  window: number | null;
  close(): Promise<void>;
}

async function startStandIn(): Promise<StandIn> {
  const s = { calls: [] as string[], window: 32_768 as number | null };
  const srv = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      s.calls.push(`${req.method} ${req.url}`);
      const body =
        req.url === "/api/show"
          ? { model_info: s.window === null ? {} : { "general.architecture": "x", "x.context_length": s.window } }
          : req.url === "/api/ps"
            ? { models: [{ name: "m:latest", size: 100, size_vram: 60 }] }
            : { model: "m", message: { role: "assistant", content: ANSWER }, done: true, done_reason: "stop", eval_count: 1 };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const host = `127.0.0.1:${(srv.address() as AddressInfo).port}`;
  return Object.assign(s, {
    url: `http://${host}`,
    host,
    close: () => {
      srv.closeAllConnections();
      return new Promise<void>((resolve) => srv.close(() => resolve()));
    },
  });
}

const chats = (s: StandIn) => s.calls.filter((c) => c === "POST /api/chat").length;

async function putSettings(server: Server, body: object) {
  const r = await fetch(`${server.url}api/bmo/settings`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: true, ...body }) });
  expect(r.ok, await r.clone().text()).toBe(true);
}
const ollama = (s: StandIn, more: object = {}) => ({ backend: "direct", provider: "ollama", model: "m", endpoint: s.url, ...more });
const status = async (server: Server) => (await fetch(`${server.url}api/bmo`)).json() as Promise<{ settings: Record<string, unknown> }>;

async function openSettings(page: Page) {
  await page.getByTestId("breadcrumb").waitFor();
  await page.evaluate(() => (window.location.hash = "#/settings/credentials"));
  await expect(page.getByTestId("bmo-settings")).toBeVisible();
}
async function save(page: Page) {
  await page.getByTestId("bmo-save").click();
  // Not the disabled button: it is disabled while saving too, and the answer then replaces what was typed meanwhile.
  await expect(page.getByTestId("bmo-settings").getByText("Saved", { exact: true })).toBeVisible();
}
async function openExplain(page: Page) {
  await openDiagram(page, KEY);
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-explain").click();
  await expect(page.getByTestId("bmo-sheet")).toBeVisible();
}
async function chooseHandoff(page: Page) {
  await page.evaluate(() => window.localStorage.setItem("dp.bmoConnect", "handoff"));
  await page.reload();
}
const handoffPrompt = (server: Server) => path.join(server.root, "architecture", "import", "handoff", "bmo", "prompt.md");

test.describe("the context window in the settings", () => {
  test("is kept per model; an out-of-range value is named at the field; a saved form is left without a question", async ({ page, server }) => {
    await openSettings(page);
    await page.getByTestId("bmo-backend-direct").check();
    await page.getByTestId("bmo-provider").selectOption("ollama");
    const model = page.getByTestId("bmo-model");
    const field = page.getByTestId("bmo-window");
    await model.fill("model-a");
    await field.fill("8000");
    await save(page);

    await model.fill("model-b");
    await expect(field).toHaveValue("");
    await field.fill("16000");
    await save(page);
    await model.fill("model-a");
    await expect(field).toHaveValue("8000");
    expect((await status(server)).settings.contextWindows).toEqual({ "ollama/model-a": 8000, "ollama/model-b": 16000 });

    await field.fill("100");
    await page.getByTestId("bmo-save").click();
    await expect(page.getByTestId("bmo-error-contextWindows")).toContainText("1024");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveValue("100");

    await field.fill("9000");
    await save(page);
    await expect(page.getByTestId("bmo-error-contextWindows")).toHaveCount(0);
    await page.evaluate(() => (window.location.hash = "#/home"));
    await expect(page.getByTestId("bmo-settings")).toHaveCount(0);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
  });

  test("the window of the person's own agent has a field of its own while the backend is another one, and counts for a handoff", async ({ page, server }) => {
    await openSettings(page);
    const own = page.getByLabel("Context window of your own agent or chat app (tokens)");
    // With the handoff backend the one window field is about it already.
    await expect(own).toHaveCount(0);
    await page.getByTestId("bmo-backend-direct").check();
    await page.getByTestId("bmo-provider").selectOption("anthropic");
    await expect(page.getByTestId("bmo-handoff-window-now")).toHaveText("Counts now: limit not set.");
    await own.fill("100");
    await page.getByTestId("bmo-save").click();
    await expect(page.getByTestId("bmo-error-handoffWindow")).toContainText("1024");
    await expect(page.getByTestId("bmo-error-contextWindows")).toHaveCount(0);
    await expect(own).toHaveAttribute("aria-invalid", "true");
    await own.fill("9000");
    await expect(page.getByTestId("bmo-handoff-window-now")).toHaveText("Counts now: 9,000 tokens, set in the BMO settings once saved.");
    await save(page);
    await expect(page.getByTestId("bmo-handoff-window-now")).toHaveText("Counts now: 9,000 tokens, set in the BMO settings.");
    expect((await status(server)).settings.contextWindows).toEqual({ handoff: 9000 });
    const shown = await fetch(`${server.url}api/bmo/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ task: "explain", element: "internet-banking-system", lens: "architect", route: "handoff" }),
    });
    expect(((await shown.json()) as { limits: { window: unknown } }).limits.window).toEqual({ tokens: 9000, source: "typed" });
  });

  test.describe("Check, with Ollama", () => {
    test.use({ loopbackCalls: true });

    test("says what Ollama reports, keeps the keyboard, and warns when the typed window is over it", async ({ page, server }) => {
      const stand = await startStandIn();
      try {
        await putSettings(server, ollama(stand));
        await openSettings(page);
        const check = page.getByTestId("bmo-runtime-check");
        await check.focus();
        await page.keyboard.press("Enter");
        const said = page.getByTestId("bmo-runtime-status");
        await expect(said).toContainText("Context window: 32,768 tokens, reported by Ollama.");
        await expect(said).toContainText("GPU share about 60%, as reported by Ollama. It can be too low.");
        await expect(check).toBeFocused();
        await page.getByTestId("bmo-window").fill("40000");
        await expect(page.getByTestId("bmo-window-now")).toContainText("That is more than Ollama reports for the model (32,768)");
        expect(chats(stand)).toBe(0);
      } finally {
        await stand.close();
      }
    });

    test("an Ollama that cannot be reached is said in words", async ({ page, server }) => {
      const stand = await startStandIn();
      await stand.close(); // its port now refuses the connection
      await putSettings(server, ollama(stand));
      await openSettings(page);
      await page.getByTestId("bmo-runtime-check").click();
      await expect(page.getByTestId("bmo-runtime-status")).toContainText(`dp could not reach Ollama at ${stand.host}`);
      await expect(page.getByTestId("bmo-window-now")).toHaveText("Counts now: limit not set: not typed, and Ollama gave no window for the model.");
    });
  });

  test("another server: address and model are required, a local one needs no key, and another provider gets neither the address nor the box", async ({ page, server }) => {
    await openSettings(page);
    await page.getByTestId("bmo-backend-direct").check();
    const provider = page.getByTestId("bmo-provider");
    const endpoint = page.getByTestId("bmo-endpoint");
    const box = page.getByTestId("bmo-custom-endpoint");
    await provider.selectOption("openai-compatible");
    await expect(page.getByLabel("Model (required)")).toHaveAttribute("aria-required", "true");
    await expect(page.getByLabel("Address (required)")).toHaveAttribute("aria-required", "true");
    await page.getByTestId("bmo-model").fill("local-model");
    await endpoint.fill("http://127.0.0.1:8080");
    await expect(box).toHaveCount(0);
    await save(page);
    expect((await status(server)).settings).toMatchObject({ provider: "openai-compatible", model: "local-model", endpoint: "http://127.0.0.1:8080" });
    expect((await status(server)).settings.credential).toBeUndefined();

    await endpoint.fill("https://models.example.com");
    await box.check();
    await provider.selectOption("anthropic");
    await expect(endpoint).toHaveValue("");
    await expect(box).not.toBeChecked();
    await provider.selectOption("openai-compatible");
    await expect(endpoint).toHaveValue("");
    await endpoint.fill("https://models.example.com");
    await expect(box).not.toBeChecked();
  });

  test("at 360 px the form for another server has no horizontal scroll", async ({ page }) => {
    await openSettings(page);
    await page.getByTestId("bmo-backend-direct").check();
    await page.getByTestId("bmo-provider").selectOption("openai-compatible");
    await page.getByTestId("bmo-model").fill("a-very-long-model-name-" + "x".repeat(80));
    await page.getByTestId("bmo-endpoint").fill("https://" + "long-host-name.".repeat(6) + "example.com");
    await sizeTo(page, 360, 700);
    await expect(page.getByTestId("bmo-custom-endpoint")).toBeVisible();
    expect(await page.getByTestId("bmo-settings").evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

test.describe("the size of a request", () => {
  test.use({ loopbackCalls: true });
  let stand: StandIn;
  test.beforeEach(async () => {
    stand = await startStandIn();
  });
  test.afterEach(async () => {
    await stand.close();
  });

  test("the sheet names the reported window; the preview takes the keyboard without Send, so Enter sends nothing", async ({ page, server }) => {
    await putSettings(server, ollama(stand));
    await openExplain(page);
    await expect(page.getByTestId("bmo-size")).toContainText(/About [\d,]+ of [\d,]+ tokens · window 32,768 \(reported by Ollama\), [\d,]+ kept for the reply\./);
    const focus = () => page.evaluate(() => ({ inDialog: !!document.activeElement?.closest('[role="dialog"]'), on: document.activeElement?.getAttribute("data-testid") ?? null }));
    await expect.poll(async () => (await focus()).inDialog).toBe(true);
    expect((await focus()).on).not.toBe("bmo-send");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-send")).toBeVisible();
    // Only the press of Send reaches the model: had Enter sent, there would be two calls.
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-statement").first()).toContainText("lets customers bank online");
    await expect(page.getByTestId("bmo-answer-label")).toHaveText("BMO · ollama/m · 1 of 1 statement cited · not checked by a person");
    expect(chats(stand)).toBe(1);
  });

  test("the header of a chat answer names the provider and the model, stored or not", async ({ page, server }) => {
    await putSettings(server, ollama(stand));
    const label = page.getByTestId("bmo-answer-label").last();
    const askIn = async () => {
      await openDiagram(page, KEY);
      await page.getByTestId("bmo-menu").click();
      await page.getByTestId("bmo-ask").click();
      await page.getByTestId("bmo-chat-input").fill("What is it for?");
      await page.getByTestId("bmo-chat-input").press("Enter");
      await page.getByTestId("bmo-chat-send").click();
      await expect(label).toHaveText("BMO · ollama/m · 1 of 1 statement cited · not checked by a person");
    };
    await askIn();
    await expect(page.getByTestId("bmo-turns-not-stored")).toHaveCount(0);
    await page.reload();
    // Where dp keeps conversations is a file now, so the next one stays in the tab.
    const kept = path.join(server.root, ".dp", "bmo", "conversations");
    fs.rmSync(kept, { recursive: true, force: true });
    fs.writeFileSync(kept, "");
    await askIn();
    await expect(page.getByTestId("bmo-turns-not-stored")).toBeVisible();
  });

  test("with no window anywhere the sheet says the limit is not set", async ({ page, server }) => {
    stand.window = null;
    await putSettings(server, ollama(stand));
    await openExplain(page);
    await expect(page.getByTestId("bmo-size")).toContainText(/About [\d,]+ tokens · limit not set\./);
  });

  test("the sheet refuses a prompt over a typed window: Send takes the focus, says why and sends nothing", async ({ page, server }) => {
    await putSettings(server, ollama(stand, { contextWindows: { "ollama/m": 2048 } }));
    await openExplain(page);
    const send = page.getByTestId("bmo-send");
    await expect(page.getByTestId("bmo-size-over")).toHaveText(/^Too large/);
    await expect(send).toHaveAttribute("aria-disabled", "true");
    await expect(send).toHaveAccessibleDescription(/^Too large/);
    await send.focus();
    await expect(send).toBeFocused();
    await page.keyboard.press("Enter");
    await send.click({ force: true });
    // A send would replace the button with the running state at once.
    await expect(page.getByTestId("bmo-running")).toHaveCount(0);
    await expect(send).toBeVisible();
    expect(chats(stand)).toBe(0);
  });

  test("the chat shows the window and sends nothing that is too large, by button or by Enter", async ({ page, server }) => {
    await putSettings(server, ollama(stand, { contextWindows: { "ollama/m": 2048 } }));
    await openDiagram(page, KEY);
    await node(page, "mobile-app").click({ button: "right" });
    await page.getByTestId("ctx-ask-bmo").click();
    const input = page.getByTestId("bmo-chat-input");
    await input.pressSequentially("what does it do?");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-chat-size")).toContainText("window 2,048 (set in the BMO settings)");
    await expect(page.getByTestId("bmo-chat-size-over")).toHaveText(/^Too large/);
    for (const id of ["bmo-chat-send", "bmo-chat-submit"]) {
      await expect(page.getByTestId(id)).toHaveAttribute("aria-disabled", "true");
      await page.getByTestId(id).click({ force: true });
    }
    await input.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-chat-running")).toHaveCount(0);
    await expect(page.getByTestId("bmo-chat-message")).toHaveCount(0);
    await expect(input).toHaveValue(/what does it do\?/);
    expect(chats(stand)).toBe(0);
  });
});

test.describe("the handoff and the window", () => {
  test("a prompt over the handoff window is not written; without the window it is", async ({ page, server }) => {
    await putSettings(server, { backend: "handoff", contextWindows: { handoff: 2048 } });
    await chooseHandoff(page);
    await openExplain(page);
    const write = page.getByTestId("bmo-handoff-write");
    await expect(page.getByTestId("bmo-size-over")).toHaveText(/^Too large/);
    await expect(write).toHaveAttribute("aria-disabled", "true");
    await expect(write).toHaveAccessibleDescription(/^Too large/);
    await write.click({ force: true });
    await expect(write).toHaveAttribute("aria-busy", "false");
    await expect(page.getByTestId("bmo-handoff-offer")).toHaveCount(0);
    expect(fs.existsSync(handoffPrompt(server))).toBe(false);

    await putSettings(server, { backend: "handoff" });
    await page.reload();
    await openExplain(page);
    await expect(page.getByTestId("bmo-size")).toContainText("limit not set");
    await page.getByTestId("bmo-handoff-write").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    expect(fs.existsSync(handoffPrompt(server))).toBe(true);
  });

  test("the copy block counts the smaller of the handoff window and the chat app's limit", async ({ page, server }) => {
    await putSettings(server, { backend: "handoff", contextWindows: { handoff: 200_000 } });
    await page.evaluate(() => {
      window.localStorage.setItem("dp.bmoChatApp", "chat");
      window.localStorage.setItem("dp.bmoChatLimit", "900000");
    });
    await chooseHandoff(page);
    await openExplain(page);
    await page.getByTestId("bmo-handoff-write").click();
    const size = page.getByTestId("bmo-prompt-size");
    await expect(size).toContainText(/limit [\d,]+ \(from the model's context window\)/);
    await page.getByTestId("bmo-chat-limit").fill("1000");
    await expect(size).toContainText("limit 1,000 (your chat app limit)");
    await expect(page.getByTestId("bmo-chat-limit-warning")).toContainText("larger than your chat app limit (1,000 tokens)");
  });
});
