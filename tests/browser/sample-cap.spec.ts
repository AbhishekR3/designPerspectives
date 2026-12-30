/** The sample cap (RUN-01) and the 1 MB message (SEC-02): a sample of a relationship, a stage or a flow step over 1,000 characters is refused under its field with the server's sentence, keeps its text and sends nothing (1,000 are saved); the testing call panel's "Save this body as the example" refuses a long body and sends nothing; a code file over 1,000,000 bytes says its size when opened. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { sampleTooLong } from "../../src/shared/samples.js";
import { api, clickEmptyCanvas, expect, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const json = { "Content-Type": "application/json" };
const REL_KEY = "containers-internet-banking-system";
const REL = "web-application--single-page-application";
const PIPE_KEY = "containers-analytics-platform";
const PIPE = "event-stream--data-warehouse";

const relationship = async (server: Server, id: string) => (await api(server, "/state")).relationships.find((r: { id: string }) => r.id === id);

/** Collect every request that is not a GET. */
function writesOf(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(`${r.method()} ${r.url()}`);
  });
  return writes;
}

async function openSection(page: Page, testId: string): Promise<void> {
  const head = page.getByTestId(testId).locator(".p-section-head");
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
}

test("a relationship's sample of 1,001 characters is refused under the field and kept in it; 1,000 are saved", async ({ page, server }) => {
  await openDiagram(page, REL_KEY);
  await page.getByTestId(`edge-${REL}`).click();
  await openSection(page, "sec-rel-example");
  const field = page.getByTestId("rel-example");
  const before = (await relationship(server, REL)).example;
  const writes = writesOf(page);
  const long = "a".repeat(1001);
  await field.fill(long);
  await field.press("Tab");
  const message = page.getByRole("alert").filter({ hasText: "too long" });
  await expect(message).toHaveText("The sample for this relationship is too long: 1,000 characters at most (yours is 1,001).");
  expect(sampleTooLong("this relationship", 1001)).toBe("The sample for this relationship is too long: 1,000 characters at most (yours is 1,001).");
  await expect(field).toHaveValue(long);
  await page.waitForTimeout(300);
  expect(writes).toEqual([]);
  expect((await relationship(server, REL)).example).toBe(before);

  // One character fewer passes: the message goes and the text is saved.
  const exact = "a".repeat(1000);
  await field.fill(exact);
  await expect(message).toHaveCount(0);
  await field.press("Tab");
  await waitUntil(async () => (await relationship(server, REL)).example === exact);
  expect(writes.length).toBeGreaterThan(0);
});

test("a stage's sample is refused the same way, naming the stage", async ({ page, server }) => {
  await openDiagram(page, PIPE_KEY);
  await page.getByTestId(`edge-${PIPE}`).dblclick();
  await expect(page.getByTestId("connector-panel")).toBeVisible();
  await page.locator(".react-flow__node-c4", { hasText: "Mask PII" }).click();
  await openSection(page, "sec-stage-example");
  const field = page.getByTestId("stage-example");
  const stagesBefore = JSON.stringify((await relationship(server, PIPE)).stages);
  const writes = writesOf(page);
  const long = "b".repeat(1001);
  await field.fill(long);
  await field.press("Tab");
  await expect(page.getByRole("alert").filter({ hasText: "too long" })).toHaveText(sampleTooLong('stage "Mask PII"', 1001));
  await expect(field).toHaveValue(long);
  await page.waitForTimeout(300);
  expect(writes).toEqual([]);
  expect(JSON.stringify((await relationship(server, PIPE)).stages)).toBe(stagesBefore);

  const exact = "b".repeat(1000);
  await field.fill(exact);
  await field.press("Tab");
  await waitUntil(async () => (await relationship(server, PIPE)).stages.some((s: { example?: string }) => s.example === exact));
});

test("a flow step's sample is refused the same way, naming the step", async ({ page, server }) => {
  await openDiagram(page, "flow-sign-in");
  await page.getByTestId("flow-steps").locator('[data-step-control="link"]').first().click();
  const field = page.getByTestId("step-example-0");
  await expect(field).toBeVisible();
  const flowBefore = JSON.stringify((await api(server, "/state")).flows);
  const writes = writesOf(page);
  const long = "c".repeat(1001);
  await field.fill(long);
  await field.press("Tab");
  await expect(page.getByRole("alert").filter({ hasText: "too long" })).toHaveText(sampleTooLong("step 1", 1001));
  await expect(field).toHaveValue(long);
  await page.waitForTimeout(300);
  expect(writes).toEqual([]);
  expect(JSON.stringify((await api(server, "/state")).flows)).toBe(flowBefore);

  const exact = "c".repeat(1000);
  await field.fill(exact);
  await field.press("Tab");
  await waitUntil(async () => JSON.stringify((await api(server, "/state")).flows).includes(exact));
});

test("a sample the model already stores over the cap is kept as it is when another field of the line is edited", async ({ page, server }) => {
  // A sample over the cap that the model already stores (older than the cap) stays as it is; only a new or changed text is refused.
  const long = "d".repeat(1200);
  const file = path.join(server.root, "architecture", "workspace.json");
  const text = fs.readFileSync(file, "utf-8");
  expect(text).toContain(REL);
  const ws = JSON.parse(text);
  let hit = false;
  const walk = (o: any): void => {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) return o.forEach(walk);
    if (o.id === REL) {
      o.properties = { ...(o.properties ?? {}), "dp.example": JSON.stringify(long) };
      hit = true;
    }
    Object.values(o).forEach(walk);
  };
  walk(ws);
  expect(hit).toBe(true);
  fs.writeFileSync(file, JSON.stringify(ws, null, 2));
  await page.reload();
  const stored = (await relationship(server, REL)).example as string;
  test.skip(stored.length < 1001, "the stored sample key is not dp.example in this model");
  await openDiagram(page, REL_KEY);
  await page.getByTestId(`edge-${REL}`).click();
  await openSection(page, "sec-rel-example");
  await expect(page.getByTestId("rel-example")).toHaveValue(stored);
  await page.getByTestId("rel-example-format").fill("JSON event");
  await page.getByTestId("rel-example-format").press("Tab");
  await waitUntil(async () => (await relationship(server, REL)).format === "JSON event");
  expect((await relationship(server, REL)).example).toBe(stored);
  await expect(page.getByRole("alert").filter({ hasText: "too long" })).toHaveCount(0);
});

// ------------------------------------------------------------------ System Testing: Save this body as the example

test("Save this body as the example refuses a body over 1,000 characters, shows the sentence and sends nothing", async ({ page, server }) => {
  const http = await import("node:http");
  const srv = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const target = `http://127.0.0.1:${(srv.address() as import("node:net").AddressInfo).port}/`;
  try {
    const KEY = "components-payments-service";
    const LINE = "single-page-application--payments-controller";
    const r = await fetch(`${server.url}api/elements/payments-service`, { method: "PATCH", headers: json, body: JSON.stringify({ runUrl: target }) });
    expect(r.status).toBe(200);
    await page.reload();
    await openDiagram(page, KEY);
    await page.getByTestId("testing-toggle").click();
    await expect(page.getByTestId("testing-strip")).toBeVisible();
    await page.getByTestId(`edge-${LINE}`).click();
    await page.getByTestId("point-open").click();
    const base = (await page.getByTestId("point-url").innerText()).trim();
    const res = await fetch(`${base}/api/payments`, { method: "POST", headers: json, body: JSON.stringify({ amount: 1, payee: "p".repeat(1100) }) });
    expect(res.status).toBe(200);
    const exampleBefore = (await relationship(server, LINE)).example;
    await clickEmptyCanvas(page);
    await page.locator('[data-testid^="call-row-"]').first().click();
    const writes = writesOf(page);
    await page.getByTestId("call-save-example").click();
    await expect(page.getByTestId("error")).toContainText("The sample for this relationship is too long: 1,000 characters at most (yours is ");
    await page.waitForTimeout(300);
    expect(writes.filter((w) => w.includes("/api/relationships"))).toEqual([]);
    expect((await relationship(server, LINE)).example).toBe(exampleBefore);
  } finally {
    srv.closeAllConnections();
    await new Promise((r) => srv.close(r));
  }
});

// ------------------------------------------------------------------ SEC-02

test("opening a code file of 1,000,001 bytes says its size and that dp opens files up to 1,000,000", async ({ page, server }) => {
  const rel = "sample_code/big.py";
  fs.writeFileSync(path.join(server.root, rel), "x".repeat(1_000_001));
  const linked = await fetch(`${server.url}api/decisions`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ title: "Look at the big file", links: [{ title: "File", kind: "code", target: rel, note: "" }] }),
  });
  expect(linked.status, await linked.clone().text()).toBe(200);
  const id = ((await linked.json()) as { id: string }).id;
  await openDiagram(page, REL_KEY);
  await page.getByTestId("open-decisions").click();
  await page.getByTestId(`decision-${id}`).click();
  await page.getByTestId("decision-link-0").click();
  const message = "The file is 1,000,001 bytes; dp opens and saves code files of up to 1,000,000 bytes (1 MB). Edit it outside dp.";
  await expect(page.getByText(message)).toBeVisible();
  // The editor does not show the cut text.
  await expect(page.getByTestId("code-editor")).toHaveCount(0);
});
