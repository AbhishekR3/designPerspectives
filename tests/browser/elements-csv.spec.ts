/** Elements as CSV (PRO-24): the Download menu saves elements.csv (byte order mark, CRLF, the header, the same bytes as the shared writer over /api/state), also read-only and from the exported page (which asks for nothing but file: GETs); a name that starts with = comes out with an apostrophe. */

import fs from "node:fs";
import type { Page } from "@playwright/test";
import { elementsCsv } from "../../src/shared/elementsCsv.js";
import { api, expect, openDiagram, test as serverTest, type Server } from "./fixtures.js";
import { openSite, test as siteTest, watch } from "./exportSite.js";

const test = serverTest;
const HEADER = "ID,Name,Type,Parent ID,Parent,Technology,Owner,Owner inherited from,Tag: Risk,Tag: Lifecycle,Tag: Tier,Tag: Hosting\r\n";

/** Open the Download menu and press "Elements as CSV"; the saved file's name and text. */
async function download(page: Page): Promise<{ name: string; bytes: Buffer }> {
  await page.getByTestId("export").click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-csv").click()]);
  return { name: dl.suggestedFilename(), bytes: fs.readFileSync((await dl.path())!) };
}

async function expectedCsv(server: Server): Promise<string> {
  const state = await api(server, "/state");
  return elementsCsv(state.elements, state.tagGroups, { bom: true });
}

async function check(page: Page, server: Server): Promise<void> {
  await openDiagram(page, "landscape");
  const { name, bytes } = await download(page);
  expect(name).toBe("elements.csv");
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = bytes.toString("utf-8");
  expect(text.startsWith(`\uFEFF${HEADER}`)).toBe(true);
  expect(text.endsWith("\r\n")).toBe(true);
  expect(text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  const lines = text.split("\r\n").filter(Boolean);
  const elements = (await api(server, "/state")).elements.length;
  expect(lines.length).toBe(elements + 1);
  // An element with no owner of its own shows its ancestor's, and names the ancestor.
  expect(lines.some((l) => l.startsWith("sign-in-controller,Sign In Controller,Component,api-application,API Application,") && l.includes("Digital Channels team,api-application,"))).toBe(true);
  expect(text).toBe(await expectedCsv(server));
}

test("the Download menu saves elements.csv: a byte order mark, CRLF lines, the header, and the writer's own bytes", async ({ page, server }) => {
  await check(page, server);
});

test.describe("read-only", () => {
  test.use({ readOnly: true });
  test("the file is still offered and the same", async ({ page, server }) => {
    await check(page, server);
  });
});

test("a name that starts with = is written with a leading apostrophe", async ({ page, server }) => {
  const r = await fetch(`${server.url}api/elements/api-application`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "=SUM(A1)" }) });
  expect(r.status).toBe(200);
  await page.reload();
  await openDiagram(page, "landscape");
  const { bytes } = await download(page);
  const text = bytes.toString("utf-8");
  expect(text).toContain("\r\napi-application,'=SUM(A1),Container,");
  // The name of the parent column of its children says the same.
  expect(text).toContain(",api-application,'=SUM(A1),");
  expect(text).toBe(await expectedCsv(server));
});

siteTest.describe("an exported page", () => {
  siteTest("downloads elements.csv and sends nothing but file: GETs", async ({ page, site }) => {
    const w = watch(page);
    await openSite(page, site);
    const { name, bytes } = await download(page);
    expect(name).toBe("elements.csv");
    const text = bytes.toString("utf-8");
    expect(text.startsWith(`\uFEFF${HEADER}`)).toBe(true);
    expect(text.split("\r\n").length).toBeGreaterThan(40);
    expect(text).toContain("\r\nsign-in-controller,Sign In Controller,Component,");
    expect(w.bad).toEqual([]);
    expect(w.errors).toEqual([]);
  });
});
