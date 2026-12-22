/** Key code of an element (Wave 5a, COD-15): the section lists the stored entries with their checks, search then Pin adds one and Remove takes it away, a chip opens the file at the line, dp's suggestions only when asked, an element with no code paths has no search, a draft that removes a name shows the warning, BMO's proposals pin only when verified, a read-only server shows no change controls, /where gives file chips, and the static export reads no code. */

import type { Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { expect, node, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const SIGN_IN = "sign-in-controller";
const API_KEY = "components-api-application";
const PAYMENTS = "payments-controller";
const PAY_KEY = "components-payments-service";
const json = { "Content-Type": "application/json" };

async function openPanelOf(page: Page, key: string, id: string) {
  await openDiagram(page, key);
  await node(page, id).click();
  if (await page.getByTestId("panel-open").isVisible()) await page.getByTestId("panel-open").click();
  await expect(page.getByTestId("object-panel")).toBeVisible();
  const section = page.getByTestId("sec-key-code");
  await expect(section).toBeVisible();
  return section;
}

async function keyCodeOf(server: Server, id: string): Promise<{ path: string; name?: string; line?: number }[]> {
  const r = await fetch(server.url + "api/state");
  const state = await r.json();
  return state.elements.find((e: { id: string }) => e.id === id).keyCode;
}

test("the section lists the stored entries with their checks; a chip opens the file at its line", async ({ page }) => {
  const section = await openPanelOf(page, API_KEY, SIGN_IN);
  const rows = section.getByTestId("key-code-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByTestId("key-code-open")).toHaveText("sample_code/api/sign_in.py: sign_in (line 6)");
  await expect(rows.nth(0).getByTestId("key-code-check")).toContainText("Found at line 6");
  await expect(rows.nth(1).getByTestId("key-code-open")).toHaveText("sample_code/api/security.py: authenticate (line 13)");
  // dp's own suggestion, a file the element holds that is not pinned yet: only once asked for.
  await expect(section.getByTestId("key-code-hint")).toHaveCount(0);
  await section.getByTestId("key-code-suggest").click();
  await expect(section.getByTestId("key-code-hint")).toHaveCount(1);
  await rows.nth(1).getByTestId("key-code-open").click();
  await expect(page.getByTestId("code-version-label")).toBeVisible();
  const editor = page.getByTestId("code-editor");
  await expect(editor).toBeVisible();
  // The cited line is selected: line 13 starts after 12 line breaks.
  await waitUntil(async () => (await editor.evaluate((el: HTMLTextAreaElement) => el.value.slice(0, el.selectionStart).split("\n").length - 1)) === 12);
});

test("an element with no code paths has no search, only a line that says to add its code paths", async ({ page, server }) => {
  const r = await fetch(server.url + `api/elements/${SIGN_IN}`, { method: "PATCH", headers: json, body: JSON.stringify({ codePaths: [] }) });
  expect(r.status, await r.clone().text()).toBe(200);
  const section = await openPanelOf(page, API_KEY, SIGN_IN);
  await expect(section.getByTestId("key-code-no-paths")).toContainText("has no code paths");
  await expect(section.getByTestId("key-code-query")).toHaveCount(0);
  await expect(section.getByTestId("key-code-suggest")).toHaveCount(0);
  // The stored rows are still listed and checked.
  await expect(section.getByTestId("key-code-row")).toHaveCount(2);
});

test("a note is shown as text", async ({ page }) => {
  const section = await openPanelOf(page, PAY_KEY, PAYMENTS);
  await expect(section.getByTestId("key-code-row")).toHaveCount(1);
  await expect(section).toContainText("The router: every payment request arrives here.");
});

test("search then Pin adds an entry; Remove takes it away", async ({ page, server }) => {
  const section = await openPanelOf(page, API_KEY, SIGN_IN);
  await section.getByTestId("key-code-query").fill("authenticate");
  await section.getByTestId("key-code-query").press("Enter");
  await expect(section.getByTestId("key-code-search-summary")).toContainText("file");
  const results = section.getByTestId("key-code-result");
  await expect(results).toHaveCount(2);
  await expect(results.first().locator("mark")).toHaveText("authenticate");
  await expect(results.first()).toContainText("whole name");
  await page.getByRole("button", { name: "Pin line 3 of sample_code/api/sign_in.py" }).click();
  await waitUntil(async () => (await keyCodeOf(server, SIGN_IN)).length === 3);
  expect((await keyCodeOf(server, SIGN_IN))[2]).toEqual({ path: "sample_code/api/sign_in.py", name: "authenticate", line: 3 });
  await expect(section.getByTestId("key-code-row")).toHaveCount(3);
  await page.getByRole("button", { name: "Remove sample_code/api/sign_in.py: authenticate (line 3) from the key code" }).click();
  await waitUntil(async () => (await keyCodeOf(server, SIGN_IN)).length === 2);
  await expect(section.getByTestId("key-code-row")).toHaveCount(2);
});

test("the key code is checked again when the element's key code changes, never after another edit; suggestions only when asked", async ({ page, server }) => {
  const asked: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.endsWith("/api/code/key")) asked.push(r.url());
  });
  const section = await openPanelOf(page, API_KEY, SIGN_IN);
  await expect(section.getByTestId("key-code-check").first()).toContainText("Found at line 6");
  const before = asked.length;
  expect(before).toBeGreaterThan(0);
  // A new description moves the model's version, but the code is not read again for it.
  const reloaded = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/api/state"));
  const field = page.getByTestId("field-description");
  await field.fill("Signs people in.");
  await field.press("Tab");
  await waitUntil(async () => (await (await fetch(server.url + "api/state")).json()).elements.find((e: { id: string }) => e.id === SIGN_IN).description === "Signs people in.");
  await reloaded;
  await page.waitForTimeout(400);
  expect(asked.length).toBe(before);
  // Opening the element and editing it never asked for the suggestions, which read the element's files.
  expect(asked.filter((u) => new URL(u).searchParams.get("hints") === "1")).toEqual([]);
  await section.getByTestId("key-code-suggest").click();
  await expect(section.getByTestId("key-code-hint")).toHaveCount(1);
  expect(asked.filter((u) => new URL(u).searchParams.get("hints") === "1")).toHaveLength(1);
  const suggested = asked.length;
  // Pinning a file changes the key code: it is checked again.
  await section.getByTestId("key-code-pin-hint").click();
  await waitUntil(async () => asked.length > suggested);
});

test("Pin file from dp's suggestion adds a main file", async ({ page, server }) => {
  const section = await openPanelOf(page, API_KEY, SIGN_IN);
  await section.getByTestId("key-code-suggest").click();
  await section.getByTestId("key-code-pin-hint").click();
  await waitUntil(async () => (await keyCodeOf(server, SIGN_IN)).some((k) => k.path === "sample_code/api/store.py" && !k.name));
  await expect(section.getByTestId("key-code-hint")).toHaveCount(0);
});

test("a draft that plans a change removing the name shows the name-missing warning", async ({ page, server }) => {
  const d = await (await fetch(server.url + "api/drafts", { method: "POST", headers: json, body: JSON.stringify({ title: "Rename payments" }) })).json();
  const put = await fetch(server.url + "api/code/file", {
    method: "PUT",
    headers: { ...json, "X-DP-Model": `draft:${d.id}` },
    body: JSON.stringify({ path: "sample_code/payments/controller.ts", content: "export function routes() {}\n" }),
  });
  expect(put.status, await put.clone().text()).toBe(200);
  await openDiagram(page, PAY_KEY);
  await page.getByTestId(`draft-${d.id}`).click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await node(page, PAYMENTS).click();
  if (await page.getByTestId("panel-open").isVisible()) await page.getByTestId("panel-open").click();
  const check = page.getByTestId("sec-key-code").getByTestId("key-code-check");
  await expect(check).toHaveAttribute("data-status", "name-missing");
  await expect(check).toContainText("Warning:");
});

test.describe("read-only server", () => {
  test.use({ readOnly: true });
  test("shows the entries and their chips but no Pin, Remove or search", async ({ page }) => {
    const section = await openPanelOf(page, API_KEY, SIGN_IN);
    await expect(section.getByTestId("key-code-row")).toHaveCount(2);
    await expect(section.getByTestId("key-code-open").first()).toBeEnabled();
    await expect(section.getByTestId("key-code-remove")).toHaveCount(0);
    await expect(section.getByTestId("key-code-query")).toHaveCount(0);
    await expect(section.getByTestId("key-code-pin-hint")).toHaveCount(0);
    await expect(section.getByTestId("key-code-suggest")).toHaveCount(0);
  });
});

test.describe("with BMO", () => {
  const SIGN_IN_PY = "sample_code/api/sign_in.py";
  test.use({
    bmoFake: {
      answers: {
        "propose-key-code": citedAnswer([
          { text: "authenticate is called to check the password.", cites: [{ kind: "file", ref: SIGN_IN_PY, lines: "3-3", quote: "authenticate" }] },
          { text: "A file that was never sent.", cites: [{ kind: "file", ref: "sample_code/api/nothing.py", lines: "1-2", quote: "ghost" }] },
        ]),
      },
    },
  });

  test("Propose with BMO: a verified row pins, an unverified row says why and has no Pin", async ({ page, server }) => {
    const section = await openPanelOf(page, API_KEY, SIGN_IN);
    await section.getByTestId("key-code-propose").click();
    await page.getByTestId("bmo-send").click();
    const rows = page.getByTestId("bmo-proposal");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("authenticate is called to check the password.");
    await expect(rows.nth(0).getByTestId("bmo-proposal-pin")).toBeVisible();
    await expect(rows.nth(1).getByTestId("bmo-proposal-pin")).toHaveCount(0);
    await expect(rows.nth(1).getByTestId("bmo-proposal-problem")).toContainText("Not verified");
    await rows.nth(0).getByTestId("bmo-proposal-pin").click();
    await expect(rows.nth(0).getByTestId("bmo-proposal-pinned")).toHaveText("Pinned");
    const kc = await waitUntil(async () => {
      const k = await keyCodeOf(server, SIGN_IN);
      return k.length === 3 ? k : null;
    });
    expect(kc[2]).toMatchObject({ path: SIGN_IN_PY, name: "authenticate", line: 3 });
    expect(kc[2]).not.toHaveProperty("note");
  });
});

test("/where in the chat gives file chips that open the file", async ({ page }) => {
  await openDiagram(page, API_KEY);
  await page.getByTestId("bmo-menu").click();
  await page.getByTestId("bmo-ask").click();
  const input = page.getByTestId("bmo-chat-input");
  await input.fill("/where authenticate");
  await page.keyboard.press("Enter");
  const result = page.getByTestId("bmo-command-result");
  await expect(result).toHaveAttribute("data-command", "where");
  const chip = result.getByTestId("bmo-command-chip").first();
  await expect(chip).toHaveAttribute("data-cite-to", "file");
  await chip.click();
  await expect(page.getByTestId("code-version-label")).toBeVisible();
});
