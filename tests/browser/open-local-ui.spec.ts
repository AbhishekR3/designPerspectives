/** References to files on this computer in the page (Wave 16b): the path beside a name that differs from it, Open as one click with no dialog and one recorded call, the dialog that references a file (name from the path, the server's refusal shown), a local reference on a comment and on a decision, and a hub that offers Copy path and never Open. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import type { Page } from "@playwright/test";
import { PDF } from "../unit/attachmentFiles.js";
import { staticDir } from "../../src/core/project.js";
import { fixedKey } from "../../src/core/credentials.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { expect, node, openDiagram, plain as base, type Server, test } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const API = "api-application";

function pdf(name = "report.pdf"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-local-"));
  const file = path.join(dir, name);
  fs.writeFileSync(file, PDF);
  return file;
}

async function post(server: Server, p: string, body: unknown): Promise<any> {
  const r = await fetch(`${server.url}api${p}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(r.status, await r.clone().text()).toBe(200);
  return r.json();
}

const select = async (page: Page) => {
  await openDiagram(page, KEY);
  await node(page, API).click();
  if (await page.getByTestId("panel-open").isVisible()) await page.getByTestId("panel-open").click();
  await expect(page.getByTestId("panel")).toBeVisible();
};

/** Select the element and open its Attachments section (closed while nothing is attached). */
const selectAndOpenSection = async (page: Page) => {
  await select(page);
  const head = page.getByTestId("section-attachments").locator(".p-section-head");
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
};

test.describe("with a stand-in opener", () => {
  test.use({ opener: "stub" });

  // A name equal to its path cannot be stored (a name holds no "/"), so only the differing case is reachable from the page.
  test("a name that differs from the path shows the path beside it", async ({ page, server }) => {
    const named = pdf("report.pdf");
    await post(server, `/elements/${API}/attachments`, { add: [{ local: named, name: "Quarterly report" }] });
    await select(page);
    const a = page.getByTestId(`attachment-${named}`);
    await expect(a).toContainText("Quarterly report");
    await expect(a).toContainText(named);
    expect((await a.innerText()).split(named).length - 1).toBe(1);
  });

  test("Open is one click with no dialog, one recorded call whose last argument is the real path, and nothing else starts", async ({ page, server }) => {
    const file = pdf();
    await post(server, `/elements/${API}/attachments`, { add: [{ local: file }] });
    await select(page);
    const chip = page.getByTestId(`attachment-${file}`);
    await chip.getByTestId("attachment-open").click();
    await expect.poll(() => server.opened!.length).toBe(1);
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    const call = server.opened![0]!;
    expect(call.args.at(-1)).toBe(fs.realpathSync(file));
    // The stand-in saw one program and the path as one argument.
    expect(call.args.filter((x) => x === fs.realpathSync(file))).toHaveLength(1);
    await page.waitForTimeout(300);
    expect(server.opened).toHaveLength(1);
  });

  test("Reference a file on this computer: the name starts as the last part of the path, the chip has Open and Copy path", async ({ page, server }) => {
    const file = pdf("budget.pdf");
    await selectAndOpenSection(page);
    await page.getByTestId("reference-local-button").first().click();
    await expect(page.getByTestId("reference-local-dialog")).toBeVisible();
    await page.getByTestId("reference-local-path").fill(file);
    await expect(page.getByTestId("reference-local-name")).toHaveValue("budget.pdf");
    await page.getByTestId("reference-local-save").click();
    await expect(page.getByTestId("reference-local-dialog")).toHaveCount(0);
    const chip = page.getByTestId(`attachment-${file}`);
    await expect(chip).toBeVisible();
    await expect(chip.getByTestId("attachment-open")).toBeVisible();
    await expect(chip.getByTestId("attachment-copy-path")).toBeVisible();
    const el = (await (await fetch(`${server.url}api/state`)).json()).elements.find((e: { id: string }) => e.id === API);
    expect(el.attachments).toEqual([expect.objectContaining({ local: file, name: "budget.pdf" })]);
    await chip.getByTestId("attachment-open").click();
    await expect.poll(() => server.opened!.length).toBe(1);
  });

  test("a relative path shows the server's refusal in the dialog and adds nothing", async ({ page, server }) => {
    await selectAndOpenSection(page);
    await page.getByTestId("reference-local-button").first().click();
    await page.getByTestId("reference-local-path").fill("docs/plan.pdf");
    await page.getByTestId("reference-local-save").click();
    // The server's sentence shows (in the dialog or as a notice) and the dialog stays open.
    await expect(page.getByText(/must be an absolute path/).first()).toBeVisible();
    await expect(page.getByTestId("reference-local-dialog")).toBeVisible();
    const el = (await (await fetch(`${server.url}api/state`)).json()).elements.find((e: { id: string }) => e.id === API);
    expect(el.attachments ?? []).toEqual([]);
    await page.getByTestId("reference-local-dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("reference-local-dialog")).toHaveCount(0);
  });

  test("a local reference on a comment shows as a chip after posting, and Open records one call", async ({ page, server }) => {
    const file = pdf("notes.pdf");
    await openDiagram(page, KEY);
    await node(page, API).click({ button: "right" });
    await page.getByTestId("ctx-comment").click();
    const composer = page.getByTestId("new-comment");
    await composer.getByTestId("reference-local-button").click();
    await page.getByTestId("reference-local-path").fill(file);
    await page.getByTestId("reference-local-save").click();
    await composer.getByTestId("new-comment-text").fill("See the notes.");
    await composer.getByTestId("new-comment-name").fill("Sam");
    await composer.getByTestId("new-comment-submit").click();
    const thread = page.locator('[data-testid^="thread-"]').first();
    await expect(thread).toContainText("See the notes.");
    const chip = thread.getByTestId(`attachment-${file}`);
    await expect(chip).toBeVisible();
    const stored = await (await fetch(`${server.url}api/comments`)).json();
    expect(JSON.stringify(stored)).toContain(file);
    await chip.getByTestId("attachment-open").click();
    await expect.poll(() => server.opened!.length).toBe(1);
    expect(server.opened![0]!.args.at(-1)).toBe(fs.realpathSync(file));
  });

  test("a decision's local: link shows Open and Copy path on the Decisions page; Open records one call", async ({ page, server }) => {
    const file = pdf("design.pdf");
    const made = await post(server, "/decisions", { title: "Keep the design", links: [{ title: "Design", kind: "local", target: file, note: "" }] });
    await page.goto(server.url);
    await openDiagram(page, KEY);
    await page.getByTestId("open-decisions").click();
    await page.getByTestId(`decision-${made.id}`).click();
    await expect(page.getByTestId("decision-link-copy-0")).toBeVisible();
    await page.getByTestId("decision-link-open-0").click();
    await expect.poll(() => server.opened!.length).toBe(1);
    expect(server.opened![0]!.args.at(-1)).toBe(fs.realpathSync(file));
  });
});

test.describe("without an opener", () => {
  test("a decision's local: link has only Copy path", async ({ page, server }) => {
    const file = pdf("design.pdf");
    const made = await post(server, "/decisions", { title: "Keep the design", links: [{ title: "Design", kind: "local", target: file, note: "" }] });
    await page.goto(server.url);
    await openDiagram(page, KEY);
    await page.getByTestId("open-decisions").click();
    await page.getByTestId(`decision-${made.id}`).click();
    await expect(page.getByTestId("decision-link-copy-0")).toBeVisible();
    await expect(page.getByTestId("decision-link-open-0")).toHaveCount(0);
  });
});

const hubTest = base.extend<{ hub: { url: string; root: string } }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-hub-"));
    copyDemoHub(root);
    const { app } = createHubApp(root, { keys: fixedKey("e2e-test-key") });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    await use({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, root });
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  },
});

hubTest("in a hub a local reference shows Copy path and no Open", async ({ page, hub }) => {
  const file = pdf("hub.pdf");
  const h = { "Content-Type": "application/json", "X-DP-Project": "onboarding" };
  const state = await (await fetch(`${hub.url}api/state`, { headers: h })).json();
  const el = state.elements.find((e: { kind: string }) => e.kind === "container") ?? state.elements[0];
  const r = await fetch(`${hub.url}api/elements/${el.id}/attachments`, { method: "POST", headers: h, body: JSON.stringify({ add: [{ local: file }] }) });
  expect(r.status, await r.text()).toBe(200);
  const diagram = (state.diagrams as { key: string }[]).find((d) => d.key.startsWith("containers-"))?.key ?? (state.diagrams as { key: string }[])[0]!.key;
  await page.goto(`${hub.url}#/d/${diagram}?pr=onboarding`);
  await page.getByTestId(`node-${el.id}`).click();
  const chip = page.getByTestId(`attachment-${file}`);
  await expect(chip).toBeVisible();
  await expect(chip.getByTestId("attachment-copy-path")).toBeVisible();
  await expect(chip.getByTestId("attachment-open")).toHaveCount(0);
});
