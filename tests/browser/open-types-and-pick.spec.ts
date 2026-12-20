/** Files on this computer in settings and in BMO (Wave 16b): the Roles tab section "Files that open on this computer" (shown only where dp may open files; adding a type saves it, a type on the never list is refused with its sentence), and BMO using one referenced text file for one run (offered, picked, masked in the preview and in what the backend receives, not offered without an opener). */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { neverReason } from "../../src/shared/openLists.js";
import { expect, node, openDiagram, test } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const API = "api-application";

// Saving a type writes dp's file outside the project (next to the key file): keep it out of the real home folder.
let saved: string | undefined;
let cfg = "";
test.beforeEach(() => {
  saved = process.env.XDG_CONFIG_HOME;
  cfg = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-cfg-"));
  process.env.XDG_CONFIG_HOME = cfg;
});
test.afterEach(() => {
  if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = saved;
  fs.rmSync(cfg, { recursive: true, force: true });
});

test.describe("the Roles tab with a stand-in opener", () => {
  test.use({ opener: "stub" });

  test("the section shows; a type is added and saved; a never-list type is refused with its sentence", async ({ page, server }) => {
    await page.goto(`${server.url}#/people?tab=roles`);
    const section = page.getByTestId("open-types");
    await expect(section).toBeVisible();
    await expect(section).toContainText("Files that open on this computer");
    await expect(page.getByTestId("open-type-drawio")).toHaveCount(0);
    await page.getByTestId("open-types-input").fill("drawio");
    await page.getByTestId("open-types-add").click();
    await expect(page.getByTestId("open-type-drawio")).toBeVisible();
    await page.getByTestId("open-types-save").click();
    await expect(page.getByTestId("open-types-save")).toBeDisabled();
    // Kept: a reload lists it, and the server says so.
    await page.reload();
    await expect(page.getByTestId("open-type-drawio")).toBeVisible();
    const r = await (await fetch(`${server.url}api/attachments/open-types`)).json();
    expect(r.added).toEqual(["drawio"]);

    await page.getByTestId("open-types-input").fill("sh");
    await page.getByTestId("open-types-add").click();
    await expect(page.getByText(neverReason("sh")!)).toBeVisible();
    await expect(page.getByTestId("open-type-sh")).toHaveCount(0);
    await expect(page.getByTestId("open-types-never")).toBeVisible();
  });
});

test("the Roles tab has no such section without an opener", async ({ page, server }) => {
  await page.goto(`${server.url}#/people?tab=roles`);
  await expect(page.getByTestId("roles-grid")).toBeVisible();
  await expect(page.getByTestId("open-types")).toHaveCount(0);
});

const SECRET = "sk-demo-not-a-real-key-0000000000";
const NOTES = `# On-call notes\nPage the payments lead after 15 minutes.\ntoken: ${SECRET}\n`;
const ANSWER = citedAnswer([{ text: "The API application is on call as described.", cites: [{ kind: "model", ref: API }] }]);

async function setup(server: { url: string }): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-pick-"));
  const file = path.join(dir, "on-call.md");
  fs.writeFileSync(file, NOTES);
  const r = await fetch(`${server.url}api/elements/${API}/attachments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ add: [{ local: file }] }) });
  expect(r.status, await r.text()).toBe(200);
  return file;
}

async function openExplain(page: import("@playwright/test").Page) {
  await openDiagram(page, KEY);
  await node(page, API).click();
  if (await page.getByTestId("panel-open").isVisible()) await page.getByTestId("panel-open").click();
  await page.getByTestId("explain-element").click();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
}

test.describe("BMO and a picked file", () => {
  test.use({ opener: "stub", bmoFake: { answers: { explain: ANSWER } } });

  test("the file is offered, picking it rebuilds the preview with the masked text, and the backend receives no secret", async ({ page, server }) => {
    const file = await setup(server);
    await openExplain(page);
    await expect(page.getByTestId("bmo-local-files")).toBeVisible();
    await expect(page.getByTestId("bmo-local-file")).toHaveCount(0);
    await page.getByTestId("bmo-prompt").locator("summary").click();
    await expect(page.getByTestId("bmo-prompt-user")).not.toContainText("Page the payments lead");
    await page.getByTestId(`bmo-local-pick-${file}`).check();
    const read = page.getByTestId("bmo-local-file");
    await expect(read).toContainText("on-call.md");
    await expect(read).toContainText(`${Buffer.byteLength(NOTES) < 1024 ? `${Buffer.byteLength(NOTES)} B` : `${(Buffer.byteLength(NOTES) / 1024).toFixed(1)} KB`}`);
    await expect(read).toContainText("1 value hidden");
    await expect(page.getByTestId("bmo-prompt-user")).toContainText("Page the payments lead");
    await expect(page.getByTestId("bmo-prompt-user")).not.toContainText(SECRET);
    expect(server.bmo!.calls).toHaveLength(0);
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-statement")).toContainText("on call");
    expect(server.bmo!.calls).toHaveLength(1);
    expect(server.bmo!.calls[0]!.user).toContain("Page the payments lead");
    expect(server.bmo!.calls[0]!.user).not.toContain(SECRET);
  });
});

test.describe("BMO without an opener", () => {
  test.use({ bmoFake: { answers: { explain: ANSWER } } });

  test("no file on this computer is offered", async ({ page, server }) => {
    await setup(server);
    await openExplain(page);
    await expect(page.getByTestId("bmo-local-files")).toHaveCount(0);
  });
});
