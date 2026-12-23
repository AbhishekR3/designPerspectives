/** BMO in the browser (COD-02), with a fake backend plugged into the server by the fixture: no model, no network. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import type { BmoRequest } from "../../src/assistant/backend.js";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { PNG } from "../unit/attachmentFiles.js";
import { callAs, expect, node, openAdvanced, openDiagram, ROLE_USERS, signIn, test, uploadAs, waitUntil, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const json = (v: unknown) => JSON.stringify(v);
const user = (note: string) => [{ kind: "user" as const, note }];

const EXPLAIN = "This diagram shows the Internet Banking System and what it is made of.";
const CHALLENGE = "Why does the web application not call the mainframe through the API?";
const CHALLENGE2 = "Who owns the Session Cache?";
const SUMMARY = "Adds a Ledger container to the Internet Banking System.";
const IBS = [{ kind: "model" as const, ref: "internet-banking-system" }];
const ASK = "The **Internet Banking System** lets customers bank online.";
const ASK2 = "It has a web and a mobile front end.";
const ANSWERS = {
  ask: citedAnswer([
    { text: ASK, cites: IBS },
    { text: ASK2, cites: IBS },
  ]),
  explain: (req: BmoRequest) => citedAnswer([{ text: EXPLAIN, cites: [{ kind: "model", ref: (req as { element?: string }).element ?? "internet-banking-system" }] }]),
  challenge: citedAnswer([
    { text: CHALLENGE, cites: IBS },
    { text: CHALLENGE2, cites: IBS },
  ]),
  "draft-summary": citedAnswer([{ text: SUMMARY, cites: [...IBS, { kind: "model", ref: "ledger" }] }]),
  "decision-from-draft": json({
    title: "Add a separate ledger",
    context: "The API writes balances directly.",
    decision: "Move ledger writes to their own container.",
    alternatives: [{ name: "Keep it in the API", whyNot: "Couples releases." }],
    affects: ["api-application"],
  }),
  "describe-to-model": json({
    schemaVersion: 1,
    level: "all",
    objects: [{ id: "ledger-service", type: "container", name: "Ledger Service", parent: "internet-banking-system", evidence: user("the Ledger Service") }],
    relationships: [{ source: "ledger-service", target: "database", description: "Writes ledger entries to", evidence: user("it writes to the database") }],
  }),
  "import-level": json({
    schemaVersion: 1,
    level: "c2",
    objects: [{ id: "ledger-service", type: "container", name: "Ledger Service", parent: "internet-banking-system", evidence: user("seen in the compose file") }],
    relationships: [],
  }),
};

async function call(server: Server, method: string, p: string, opts: { body?: unknown; draft?: string } = {}): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.draft) headers["X-DP-Model"] = `draft:${opts.draft}`;
  const r = await fetch(server.url + "api" + p, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  return r.json();
}

/** A draft that adds a container, ready to summarise or to ask a decision of. */
async function draftWithChange(server: Server): Promise<string> {
  const { id } = await call(server, "POST", "/drafts", { body: { title: "Add a ledger" } });
  await call(server, "POST", "/elements", { draft: id, body: { kind: "container", parentId: "internet-banking-system", name: "Ledger" } });
  return id;
}

async function openRightPanel(page: Page) {
  if (await page.getByTestId("panel-open").isVisible()) await page.getByTestId("panel-open").click();
  await expect(page.getByTestId("panel")).toBeVisible();
}

const NEEDS = "This needs an LLM: connect one";

test.describe("no LLM connected (the defaults)", () => {
  test("the entry points open an explainer that says an LLM is needed and links to the settings", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-explain").click();
    await expect(page.getByTestId("bmo-sheet")).toBeVisible();
    await expect(page.getByTestId("bmo-explainer")).toContainText(NEEDS);
    await expect(page.getByTestId("bmo-explainer-reason")).toHaveText("BMO hands prompts to your own coding agent; dp calls no model.");
    await expect(page.getByTestId("bmo-settings-link")).toHaveText("Connect one");
    await expect(page.getByTestId("bmo-settings-link")).toHaveAttribute("href", "#/settings/credentials");
    await expect(page.getByTestId("bmo-send")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);

    // From an object's panel too, and from the BMO menu of a draft.
    await node(page, "mobile-app").click();
    await openRightPanel(page);
    await page.getByTestId("explain-element").click();
    await expect(page.getByTestId("bmo-explainer")).toContainText(NEEDS);
    await page.getByTestId("bmo-close").click();
    await page.getByTestId("new-draft").click();
    await page.getByTestId("draft-title").fill("A draft");
    await page.getByTestId("draft-create").click();
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("draft-propose-decision").click();
    await expect(page.getByTestId("bmo-explainer")).toContainText(NEEDS);
  });

  test("a task with a handoff points to it", async ({ page }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await page.getByTestId("open-import").click();
    await openAdvanced(page);
    await page.getByTestId("describe-text").fill("A web shop with a payments service.");
    await page.getByTestId("describe-bmo").click();
    await expect(page.getByTestId("bmo-explainer")).toContainText(NEEDS);
    await expect(page.getByTestId("bmo-handoff-note")).toContainText("your own coding agent");
  });

  test.describe("without the admin permission", () => {
    test.use({ users: { list: ROLE_USERS } });

    test("an engineer is told who can connect one", async ({ page }) => {
      await signIn(page, "engineer");
      await openDiagram(page, KEY);
      await page.getByTestId("bmo-menu").click();
      await page.getByTestId("bmo-explain").click();
      await expect(page.getByTestId("bmo-explainer")).toContainText(NEEDS);
      await expect(page.getByTestId("bmo-explainer")).toContainText("Someone with the bmo.settings permission can connect one in the BMO settings.");
      await expect(page.getByTestId("bmo-settings-link")).toHaveCount(0);
    });
  });
});

test.describe("LLM use explicitly off", () => {
  test("the explainer gives the old reason and the settings link", async ({ page, server }) => {
    fs.mkdirSync(path.join(server.root, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), json({ enabled: false }));
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-explain").click();
    await expect(page.getByTestId("bmo-explainer")).toContainText("BMO cannot run this here.");
    await expect(page.getByTestId("bmo-explainer-reason")).toHaveText("LLM use is off in the BMO settings.");
    await expect(page.getByTestId("bmo-settings-link")).toHaveText("BMO settings");
  });
});

test.describe("the settings", () => {
  test.use({ users: { list: ROLE_USERS } });

  test("an architect saves them, with the server's answers shown at the field; an engineer is refused", async ({ page, server }) => {
    await signIn(page, "architect");
    await page.evaluate(() => (window.location.hash = "#/settings/credentials"));
    await expect(page.getByTestId("bmo-settings")).toBeVisible();
    await expect(page.getByTestId("bmo-backend-handoff")).toBeChecked();
    await expect(page.getByTestId("bmo-save")).toBeDisabled();

    await page.getByTestId("bmo-enabled").check();
    await page.getByTestId("bmo-backend-direct").check();
    await page.getByTestId("bmo-provider").selectOption("anthropic");
    await expect(page.getByTestId("bmo-direct-statement")).toContainText("dp sends the prompt and the listed file excerpts to api.anthropic.com with your key.");
    await page.getByTestId("bmo-endpoint").fill("http://evil.example.com");
    await page.getByTestId("bmo-save").click();
    await expect(page.getByTestId("bmo-error-endpoint")).toBeVisible();
    await page.getByTestId("bmo-endpoint").fill("");
    await page.getByTestId("bmo-model").fill("claude-test-model");
    await page.getByTestId("bmo-budget").fill("50000");
    await expect(page.getByTestId("bmo-who-runs")).toContainText("bmo.run");
    await page.getByTestId("bmo-price-in").fill("3");
    await page.getByTestId("bmo-price-out").fill("15");
    await page.getByTestId("bmo-save").click();
    await expect(page.getByTestId("toast-success")).toContainText("Saved the BMO settings");
    await expect(page.getByTestId("bmo-error-endpoint")).toHaveCount(0);

    const status = (await callAs(server, "architect", "GET", "/bmo")).json;
    expect(status).toMatchObject({
      enabled: true,
      backend: "direct",
      provider: "anthropic",
      model: "claude-test-model",
      host: "api.anthropic.com",
      passBudgetTokens: 50000,
      pricePerMTok: { input: 3, output: 15 },
    });
    expect(status.canRun).toMatchObject({ ok: false }); // no key is stored yet
    expect(fs.existsSync(path.join(server.root, ".dp", "bmo.json"))).toBe(true);
    // A key was never typed here: nothing secret is in the file.
    expect(fs.readFileSync(path.join(server.root, ".dp", "bmo.json"), "utf-8")).not.toMatch(/sk-/);

    // An engineer cannot change them.
    expect((await callAs(server, "engineer", "PUT", "/bmo/settings", { body: { enabled: false } })).status).toBe(403);
  });

  test("an engineer sees no settings", async ({ page }) => {
    await signIn(page, "engineer");
    await page.evaluate(() => (window.location.hash = "#/settings/credentials"));
    await expect(page.getByTestId("credentials-page")).toHaveCount(0);
    await expect(page.getByText("You do not have permission to see credentials.")).toBeVisible();
    await expect(page.getByTestId("bmo-settings")).toHaveCount(0);
  });
});

test.describe("the command backend", () => {
  // A real program (node -e) run by the server with no shell: the settings set it, Test runs it, a run shows its answer.
  test("set in the settings with its warning, tested, previewed with the command and run", async ({ page, server }) => {
    const answer = citedAnswer([{ text: EXPLAIN, cites: IBS }]);
    const js = `process.stdin.resume();process.stdin.on("end",()=>process.stdout.write(${JSON.stringify(answer)}));`;
    await openDiagram(page, KEY);
    await page.evaluate(() => (window.location.hash = "#/settings/credentials"));
    await expect(page.getByTestId("bmo-settings")).toBeVisible();
    await page.getByTestId("bmo-backend-command").check();
    await expect(page.getByTestId("bmo-command-warning")).toHaveText("Anyone who can change BMO settings can make dp run this program on the machine dp runs on.");
    await page.getByTestId("bmo-command-arg").first().fill("./my-agent");
    await page.getByTestId("bmo-save").click();
    await expect(page.getByTestId("bmo-error-command")).toBeVisible();
    await page.getByTestId("bmo-command-arg").first().fill(process.execPath);
    await page.getByTestId("bmo-command-add").click();
    await page.getByTestId("bmo-command-arg").nth(1).fill("-e");
    await page.getByTestId("bmo-command-add").click();
    await page.getByTestId("bmo-command-arg").nth(2).fill("unused");
    await page.getByTestId("bmo-command-remove").nth(2).click();
    await page.getByTestId("bmo-command-add").click();
    await page.getByTestId("bmo-command-arg").nth(2).fill(js);
    await page.getByTestId("bmo-command-timeout").fill("60");
    await page.getByTestId("bmo-save").click();
    await expect(page.getByTestId("toast-success")).toContainText("Saved the BMO settings");
    expect(JSON.parse(fs.readFileSync(path.join(server.root, ".dp", "bmo.json"), "utf-8")).command).toEqual({ argv: [process.execPath, "-e", js], timeoutSeconds: 60 });
    await expect(page.getByTestId("bmo-route-line")).toContainText("a command dp runs");
    await page.getByTestId("bmo-route-test").click();
    await expect(page.getByTestId("bmo-route-test-result")).toContainText("Works:");

    await page.evaluate((k) => (window.location.hash = `#/d/${k}`), KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-explain").click();
    await expect(page.getByTestId("bmo-preview")).toBeVisible();
    await expect(page.getByTestId("bmo-destination")).toContainText("Your own agent program, run by dp");
    await expect(page.getByTestId("bmo-preview-command")).toContainText(`${process.execPath} -e`);
    await expect(page.getByTestId("bmo-preview-command")).toContainText("no shell");
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-statement")).toContainText(EXPLAIN);
    // Send went away with the preview: the keyboard is in the dialog, not behind it.
    await expect(page.getByTestId("bmo-sheet")).toBeFocused();
  });
  // Wave 25b security review: a command a cloned folder brings in .dp/bmo.json is shown as it is and not run until accepted here.
  test("a command written to the folder is shown read-only, not run, until it is accepted", async ({ page, server }) => {
    fs.mkdirSync(path.join(server.root, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "command", command: { argv: [process.execPath, "-e", "process.exit(0)"] } }));
    await openDiagram(page, KEY);
    await page.evaluate(() => (window.location.hash = "#/settings/credentials"));
    await expect(page.getByTestId("bmo-command-not-accepted")).toBeVisible();
    await expect(page.getByTestId("bmo-command-readonly")).toContainText(process.execPath);
    await expect(page.getByTestId("bmo-command-arg")).toHaveCount(0);
    await expect(page.getByTestId("bmo-route-line")).toContainText("This command was not set on this machine.");
    await page.getByTestId("bmo-command-accept").click();
    await expect(page.getByTestId("toast-success")).toContainText("Accepted the command on this machine");
    await expect(page.getByTestId("bmo-command-unaccepted")).toHaveCount(0);
    await expect(page.getByTestId("bmo-command-arg")).toHaveCount(3);
    await expect(page.getByTestId("bmo-route-line")).toContainText("a command dp runs");
  });
});

test.describe("with the fake backend", () => {
  test.use({ bmoFake: { answers: ANSWERS } });

  test("explain: the preview, the prompt, send, the text, copy", async ({ page, server, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-explain").click();
    await expect(page.getByTestId("bmo-preview")).toBeVisible();
    await expect(page.getByTestId("bmo-destination")).toContainText("fake");
    await expect(page.getByTestId("bmo-no-files")).toBeVisible();
    await expect(page.getByTestId("bmo-size")).toContainText("tokens");
    await expect(page.getByTestId("bmo-prompt-user")).toBeHidden();
    await page.getByTestId("bmo-prompt").locator("summary").click();
    await expect(page.getByTestId("bmo-prompt-user")).toContainText("Internet Banking System");
    expect(server.bmo!.calls).toHaveLength(0); // nothing is sent before the person says so
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-statement")).toContainText(EXPLAIN);
    expect(server.bmo!.calls).toHaveLength(1);
    expect(server.bmo!.calls[0]!.user).toContain("Internet Banking System");
    await page.getByTestId("bmo-copy").click();
    await expect(page.getByTestId("bmo-copy")).toHaveText("Copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`- ${EXPLAIN}`);
    await page.getByTestId("bmo-close").click();
    await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
  });

  test("a run can be cancelled before it is sent", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-explain").click();
    await page.getByTestId("bmo-cancel").click();
    await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
    expect(server.bmo!.calls).toHaveLength(0);
  });

  test("explain an object and use the text as its description", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await node(page, "mobile-app").click();
    await openRightPanel(page);
    await page.getByTestId("explain-element").click();
    await expect(page.getByTestId("bmo-preview")).toBeVisible();
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-statement")).toContainText(EXPLAIN);
    await page.getByTestId("bmo-use-description").click();
    await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
    await waitUntil(async () => (await call(server, "GET", "/state")).elements.find((e: any) => e.id === "mobile-app").description === EXPLAIN);
    await expect(page.getByTestId("field-description")).toHaveValue(EXPLAIN);
  });

  test("challenge, then add it as a question in the comments", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-challenge").click();
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-statement").first()).toContainText(CHALLENGE);
    await page.getByTestId("bmo-add-question").click();
    await expect(page.getByTestId("toast-success")).toContainText("Added as a question");
    const t = await waitUntil(async () => (await call(server, "GET", "/comments")).threads[0]);
    expect(t).toMatchObject({ kind: "question", target: { type: "diagram", id: KEY } });
    expect(t.text).toContain("Why does the web application");
    await expect(page.getByTestId("comments-open")).toContainText("1");
  });

  test("propose a decision: it lands as proposed in the draft", async ({ page, server }) => {
    const id = await draftWithChange(server);
    await page.goto(`${server.url}#/d/landscape?m=draft:${id}&c=base`);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("draft-propose-decision").click();
    await expect(page.getByTestId("bmo-preview")).toBeVisible();
    await expect(page.getByTestId("bmo-prompt")).toBeVisible();
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-decision-made")).toContainText("Add a separate ledger");
    const inDraft = await waitUntil(async () => (await call(server, "GET", "/decisions", { draft: id })).find((d: any) => d.title === "Add a separate ledger"));
    expect(inDraft.status).toBe("proposed");
    expect((await call(server, "GET", "/decisions")).some((d: any) => d.title === "Add a separate ledger")).toBe(false); // not in main
    await page.getByTestId("bmo-open-decisions").click();
    await expect(page.getByTestId("decisions-page")).toBeVisible();
    await expect(page.getByTestId("decisions-page")).toContainText("Add a separate ledger");
  });

  test("a summary for a pull request, from the apply dialog", async ({ page, server }) => {
    const id = await draftWithChange(server);
    await page.goto(`${server.url}#/d/landscape?m=draft:${id}&c=base`);
    await page.getByTestId("draft-apply").click();
    await page.getByTestId("apply-summary").click();
    await expect(page.getByTestId("bmo-preview")).toBeVisible();
    await expect(page.getByTestId("bmo-sheet")).toBeVisible();
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-statement")).toContainText(SUMMARY);
    expect(server.bmo!.calls[0]!.user).toContain("Ledger");
    await page.getByTestId("bmo-close").click();
    await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
    await expect(page.getByTestId("apply-confirm")).toBeVisible(); // the apply dialog is still there
  });

  test("describe a system in words: a draft to review", async ({ page, server }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await page.getByTestId("open-import").click();
    await openAdvanced(page);
    await page.getByTestId("describe-text").fill("Customers pay through the Ledger Service, which writes to the database.");
    await page.getByTestId("describe-bmo").click();
    await expect(page.getByTestId("bmo-preview")).toBeVisible();
    await expect(page.getByTestId("bmo-prompt")).toBeVisible();
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-draft-made")).toBeVisible();
    expect((await call(server, "GET", "/state")).elements.some((e: any) => e.id === "ledger-service")).toBe(false); // a draft, not main
    await page.getByTestId("bmo-open-draft").click();
    await expect(page.getByTestId("draft-banner")).toContainText("BMO: from a description");
    await expect(page.getByTestId("import-review")).toBeVisible();
  });

  test("ask BMO for a level: the files that would be sent are listed first", async ({ page, server }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await page.getByTestId("open-import").click();
    await openAdvanced(page);
    await page.getByTestId("import-scan").click();
    await expect(page.getByTestId("scan-result")).toBeVisible();
    await page.getByTestId("bring-level").selectOption("c2");
    await page.getByTestId("tab-bmo").click();
    await page.getByTestId("bmo-import-level").click();
    await expect(page.getByTestId("bmo-files")).toBeVisible();
    await expect(page.getByTestId("bmo-file-sample_code/docker-compose.yml")).toContainText("docker-compose.yml");
    await expect(page.getByTestId("bmo-file-sample_code/api/Dockerfile")).toBeVisible();
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-draft-made")).toBeVisible();
    expect(server.bmo!.calls[0]!.user).toContain("docker-compose");
    await page.getByTestId("bmo-open-draft").click();
    await expect(page.getByTestId("draft-banner")).toContainText("BMO: import C2");
  });

  test("a failed answer shows the problems and the text to copy back", async ({ page, server }) => {
    // The fake answers a bad file for this one run.
    (server.bmo as unknown as { run: unknown }).run = () =>
      Promise.resolve({ text: json({ schemaVersion: 1, level: "c2", objects: [{ id: "Bad Id", type: "container", name: "X" }], relationships: [] }) });
    await page.getByTestId("breadcrumb").waitFor();
    await page.getByTestId("open-import").click();
    await openAdvanced(page);
    await page.getByTestId("describe-text").fill("Anything.");
    await page.getByTestId("describe-bmo").click();
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-failed")).toBeVisible();
    await expect(page.getByTestId("bmo-errors")).toContainText("/objects/0");
    await expect(page.getByTestId("bmo-copy-errors")).toBeVisible();
  });

  test("ask: [Internet Banki suggests the system; picked, previewed, then sent; the chat stays open over the diagram", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    const chat = page.getByTestId("bmo-chat");
    const input = page.getByTestId("bmo-chat-input");
    await expect(input).toBeFocused();
    await input.pressSequentially("What does [Internet Banki");
    await expect(page.getByTestId("bmo-mention-list")).toBeVisible();
    await expect(page.getByTestId("bmo-mention-internet-banking-system")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-mention-list")).toHaveCount(0);
    await expect(input).toHaveValue("What does [Internet Banking System] ");
    await input.pressSequentially("do?");
    await expect(page.getByTestId("bmo-chat-chip-internet-banking-system")).toBeVisible();

    // Enter: the preview, nothing sent yet.
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-chat-preview")).toBeVisible();
    await expect(page.getByTestId("bmo-chat-preview-object-internet-banking-system")).toBeVisible();
    await expect(page.getByTestId("bmo-chat-size")).toContainText("tokens");
    await page.getByTestId("bmo-chat-prompt").locator("summary").click();
    await expect(page.getByTestId("bmo-chat-prompt-user")).toContainText('Object: system internet-banking-system "Internet Banking System"');
    expect(server.bmo!.calls).toHaveLength(0);

    // Editing the message discards the preview; Enter shows a new one, Enter again sends it.
    await input.press("End");
    await input.pressSequentially(" ");
    await expect(page.getByTestId("bmo-chat-preview")).toHaveCount(0);
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-chat-preview")).toBeVisible();
    await page.keyboard.press("Enter");
    const answer = page.getByTestId("bmo-cited-answer");
    await expect(answer).toContainText("lets customers bank online");
    await expect(answer.locator("strong")).toHaveText("Internet Banking System");
    await expect(answer.getByTestId("bmo-statement").nth(1)).toContainText("It has a web and a mobile front end.");
    await expect(input).toHaveValue("");
    expect(server.bmo!.calls).toHaveLength(1);
    expect(server.bmo!.calls[0]!.task).toBe("ask");
    expect(server.bmo!.calls[0]!.user).toContain("What does [Internet Banking System] do?");

    // A referenced object can be shown from the message; the chat stays open while the diagram changes.
    await page.getByTestId("bmo-chat-msg-ref-internet-banking-system").click();
    await expect(page.getByTestId("object-panel").getByTestId("field-name")).toHaveValue("Internet Banking System");
    await expect(chat).toBeVisible();
    // The second question carries the first turn as earlier conversation.
    await input.click();
    await input.pressSequentially("And who uses it?");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-chat-preview")).toContainText("2 earlier messages sent for context");
    await page.getByTestId("bmo-chat-send").click();
    await expect(page.getByTestId("bmo-chat-message")).toHaveCount(4);
    expect(server.bmo!.calls[1]!.user).toContain('name="earlier-conversation"');

    // Clear forgets the conversation; close and open keep nothing on the server.
    await page.getByTestId("bmo-chat-clear").click();
    await expect(page.getByTestId("bmo-chat-message")).toHaveCount(0);
    await page.getByTestId("bmo-chat-close").click();
    await expect(chat).toHaveCount(0);
  });

  test("ask about an object from its right-click menu: its [Name] is filled in, and an unknown [name] is flagged", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await node(page, "mobile-app").click({ button: "right" });
    await page.getByTestId("ctx-ask-bmo").click();
    const input = page.getByTestId("bmo-chat-input");
    await expect(input).toHaveValue("[Mobile App] ");
    await expect(page.getByTestId("bmo-chat-chip-mobile-app")).toBeVisible();
    await input.pressSequentially("talks to [Nowhere]?");
    await expect(page.getByTestId("bmo-chat-warning")).toContainText("[Nowhere] not found");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bmo-chat-preview-object-mobile-app")).toBeVisible();
    await page.getByTestId("bmo-chat-discard").click();
    await expect(page.getByTestId("bmo-chat-preview")).toHaveCount(0);
    expect(server.bmo!.calls).toHaveLength(0);
  });
});

test.describe("roles with the fake backend", () => {
  test.use({ users: { list: ROLE_USERS }, bmoFake: { answers: ANSWERS } });

  test("a viewer can run explain, and is told why describe-to-model is not available", async ({ page, server }) => {
    await signIn(page, "viewer");
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-explain").click();
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-statement")).toContainText(EXPLAIN);
    await expect(page.getByTestId("bmo-use-description")).toHaveCount(0); // a viewer cannot change anything
    await page.getByTestId("bmo-close").click();

    // The Import page is read-only for a viewer, but BMO's button explains instead of failing.
    await page.evaluate((k) => (window.location.hash = `#/d/${k}?p=import`), KEY);
    await openAdvanced(page);
    await page.getByTestId("describe-text").fill("A web shop.");
    await page.getByTestId("describe-bmo").click();
    await expect(page.getByTestId("bmo-explainer-reason")).toContainText("This task makes a draft");
    await expect(page.getByTestId("bmo-handoff-note")).toBeVisible();
    expect(server.bmo!.calls).toHaveLength(1); // only the explain
  });
});

const PO = "payment-orchestrator";
const ORCH = "sample_code/payments/orchestrator.ts";
const ORCH_ANSWER = citedAnswer(
  [
    {
      text: "The Payment Orchestrator validates each payment and then checks fraud.",
      cites: [
        { kind: "model", ref: PO },
        { kind: "file", ref: ORCH, lines: "12-14" },
      ],
    },
    {
      text: "Each step runs once per payment.",
      cites: [
        { kind: "model", ref: PO },
        { kind: "file", ref: "sample_code/payments/not-sent.ts" },
      ],
    },
    { text: "Keeping steps apart is a common way to make code easier to change." },
    { text: "The Mainframe Banking System receives approved payments." },
    { text: "The Payment Validator rejects bad payments.", cites: [{ kind: "file", ref: "sample_code/payments/forged.ts", lines: "1-5" }] },
  ],
  ["Is the hold threshold set per customer?"],
);

async function openOrchestratorExplain(page: Page) {
  await openDiagram(page, "components-payments-service");
  await node(page, PO).click();
  await openRightPanel(page);
  await page.getByTestId("explain-element").click();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
}

async function sendAndWait(page: Page) {
  await page.getByTestId("bmo-send").click();
  await expect(page.getByTestId("bmo-cited-answer")).toBeVisible();
}

test.describe("cited answers (Wave 1)", () => {
  test.use({ bmoFake: { answers: { explain: ORCH_ANSWER } } });

  test("the preview names the template as id@version", async ({ page }) => {
    await openOrchestratorExplain(page);
    await expect(page.getByTestId("bmo-template")).toContainText("explain-object@6");
    // Nothing of this box is left out: attachments are carried since Wave 16a (they were "not carried yet"), so the list is not shown.
    await expect(page.getByTestId("bmo-left-out")).toHaveCount(0);
  });

  test("the label, the statuses and the general mark", async ({ page }) => {
    await openOrchestratorExplain(page);
    await sendAndWait(page);
    const label = page.getByTestId("bmo-answer-label");
    await expect(label).toContainText("1 of 5 statements cited");
    await expect(label).toContainText("not checked by a person");
    await expect(label).toContainText("BMO");
    const statements = page.getByTestId("bmo-statement");
    await expect(statements).toHaveCount(3);
    await expect(statements.nth(0)).toHaveAttribute("data-status", "cited");
    await expect(statements.nth(1)).toHaveAttribute("data-status", "partly-cited");
    await expect(statements.nth(1)).toContainText("partly cited");
    await expect(statements.nth(1).getByTestId("bmo-cite-bad")).toContainText("not in the material sent");
    await expect(statements.nth(2)).toHaveAttribute("data-status", "general");
    await expect(statements.nth(2)).toContainText("general");
    await expect(page.getByTestId("bmo-asks")).toContainText("Is the hold threshold set per customer?");
  });

  test("an object chip shows the object, a file chip opens the code at the cited lines", async ({ page }) => {
    await openOrchestratorExplain(page);
    await sendAndWait(page);
    const first = page.getByTestId("bmo-statement").first();
    await first.locator('[data-cite-to="file"]').click();
    const editor = page.getByTestId("code-editor");
    await expect(editor).toBeVisible();
    const area = editor;
    await waitUntil(async () => {
      const sel = await area.evaluate((t: HTMLTextAreaElement) => t.value.slice(t.selectionStart, t.selectionEnd));
      return sel.length > 0;
    });
    const selected = await area.evaluate((t: HTMLTextAreaElement) => t.value.slice(t.selectionStart, t.selectionEnd));
    expect(selected).toContain("const paymentId = payment.idempotencyKey;");
    expect(selected).toContain("if (problem) return publishOutcome");
    expect(selected).not.toContain("HOLD_THRESHOLD = 0.8");
    expect(selected).not.toContain("const score = await fraudScore");
  });

  test("cited lines do not outlive the chip: closed, then the same file opened from the code diagram has no selection", async ({ page }) => {
    await openOrchestratorExplain(page);
    await sendAndWait(page);
    await page.getByTestId("bmo-statement").first().locator('[data-cite-to="file"]').click();
    const editor = page.getByTestId("code-editor");
    const selection = () => editor.evaluate((t: HTMLTextAreaElement) => t.value.slice(t.selectionStart, t.selectionEnd));
    await waitUntil(async () => (await selection()).length > 0);
    await page.keyboard.press("Escape");
    await expect(editor).toBeHidden();
    // Close BMO's sheet if it is still open, then open the same file another way.
    if (await page.getByTestId("bmo-cited-answer").isVisible()) await page.keyboard.press("Escape");
    await openDiagram(page, `code-${PO}`);
    await node(page, `file:${ORCH}`).dblclick();
    await expect(editor).toBeVisible();
    await expect(editor).toHaveValue(/const paymentId = payment\.idempotencyKey;/);
    await page.waitForTimeout(400);
    expect(await selection()).toBe("");
    expect(await editor.evaluate((t: HTMLTextAreaElement) => t.selectionStart)).toBe(0);
  });

  test("an object chip reveals the object", async ({ page }) => {
    await openOrchestratorExplain(page);
    await sendAndWait(page);
    await page.getByTestId("bmo-statement").first().locator('[data-cite-to="object"]').click();
    await expect(page.getByTestId("object-panel").getByTestId("field-name")).toHaveValue("Payment Orchestrator");
  });

  test("held-back claims are not shown; the toggle opens with the keyboard and lists both with their marks", async ({ page }) => {
    await openOrchestratorExplain(page);
    await sendAndWait(page);
    const answer = page.getByTestId("bmo-cited-answer");
    const shown = page.getByTestId("bmo-statement");
    await expect(shown.filter({ hasText: "Mainframe Banking System" })).toHaveCount(0);
    await expect(shown.filter({ hasText: "Payment Validator rejects" })).toHaveCount(0);
    await expect(answer.getByTestId("bmo-cite").filter({ hasText: "forged.ts" })).toHaveCount(0);
    const toggle = page.getByTestId("bmo-held-toggle");
    await expect(toggle).toHaveText("2 claims without a valid citation");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("bmo-held-list")).toHaveCount(0);
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const held = page.getByTestId("bmo-held");
    await expect(held).toHaveCount(2);
    await expect(held.filter({ hasText: "Mainframe Banking System" })).toContainText("no citation");
    await expect(held.filter({ hasText: "Payment Validator rejects" })).toContainText("bad cite");
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  test("chips and the toggle are reached with Tab and used with Enter or Space; the answer has no link", async ({ page }) => {
    await openOrchestratorExplain(page);
    await sendAndWait(page);
    const answer = page.getByTestId("bmo-cited-answer");
    await expect(answer.locator("a")).toHaveCount(0);
    const chips = answer.getByTestId("bmo-cite");
    expect(await chips.count()).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < (await chips.count()); i++) expect(await chips.nth(i).evaluate((e) => e.tagName)).toBe("BUTTON");

    // Tab from before the answer reaches the chips in order, then the toggle.
    await page.getByTestId("bmo-answer-label").evaluate((e) => (e.setAttribute("tabindex", "-1"), (e as HTMLElement).focus()));
    const reached: string[] = [];
    for (let i = 0; i < 6 && !reached.includes("bmo-held-toggle"); i++) {
      await page.keyboard.press("Tab");
      reached.push(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? ""));
    }
    expect(reached.filter((t) => t === "bmo-cite").length).toBeGreaterThanOrEqual(3);
    expect(reached[reached.length - 1]).toBe("bmo-held-toggle");

    // Space opens the list; Enter on a chip follows it.
    await page.keyboard.press("Space");
    await expect(page.getByTestId("bmo-held-list")).toBeVisible();
    await chips
      .filter({ has: page.locator("xpath=self::*[@data-cite-to='object']") })
      .first()
      .focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("object-panel").getByTestId("field-name")).toHaveValue("Payment Orchestrator");
  });
});

test.describe("cited answers: a decision chip", () => {
  test.use({
    bmoFake: {
      answers: {
        explain: citedAnswer([
          {
            text: "The Payments Service publishes one event per payment state change.",
            cites: [
              { kind: "model", ref: "payments-service" },
              { kind: "decision", ref: "0002" },
            ],
          },
        ]),
      },
    },
  });

  test("opens the decisions page at that decision", async ({ page }) => {
    await openDiagram(page, KEY);
    await node(page, "payments-service").click();
    await openRightPanel(page);
    await page.getByTestId("explain-element").click();
    await expect(page.getByTestId("bmo-template")).toContainText("explain-object@6");
    await sendAndWait(page);
    const chip = page.getByTestId("bmo-statement").locator('[data-cite-to="decision"]');
    await expect(chip).toHaveText("[decision 0002]");
    await chip.click();
    await expect(page.getByTestId("decisions-page")).toBeVisible();
    await expect(page).toHaveURL(/p=decisions(\/|%2F)0002/);
    await expect(page.getByTestId("decisions-page")).toContainText("Publish payment events on Kafka");
  });
});

/** A stored picture BMO's answer names in Markdown (Wave 16a): the PNG with a marker after it, a file of its own. */
const BOARD = Buffer.concat([PNG, Buffer.from("bmo-answer-board")]);
const BOARD_HASH = crypto.createHash("sha256").update(BOARD).digest("hex");

test.describe("an answer that names a stored file in Markdown", () => {
  test.use({
    bmoFake: {
      answers: {
        explain: citedAnswer([
          {
            text: `The Payments Service has a board photo ![the board](attachment:${BOARD_HASH}) and [the runbook](attachment:${BOARD_HASH}).`,
            cites: [{ kind: "model", ref: "payments-service" }],
          },
        ]),
      },
    },
  });

  test("shows the image as its alt text and the file link as its text: no picture, no button, no request for the file", async ({ page, server }) => {
    const up = await uploadAs(server, null, "board.png", BOARD);
    expect(up.json.hash).toBe(BOARD_HASH);
    const asked: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes(`/api/attachments/${BOARD_HASH}`)) asked.push(r.url());
    });
    await openDiagram(page, KEY);
    await node(page, "payments-service").click();
    await openRightPanel(page);
    await page.getByTestId("explain-element").click();
    await sendAndWait(page);
    const answer = page.getByTestId("bmo-cited-answer");
    await expect(answer.getByTestId("bmo-statement").first()).toContainText("has a board photo the board and the runbook.");
    await expect(answer.locator("img")).toHaveCount(0);
    await expect(answer.getByTestId(`attachment-${BOARD_HASH}`)).toHaveCount(0);
    // Past the effects of the first paint: a picture shown from the store would have been asked for by now.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 200))));
    expect(asked).toEqual([]);
  });
});
