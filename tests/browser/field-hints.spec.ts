/** What to write in an empty field, said beside it (Wave 32b, MOD-16): under the description, the technology and a line's label, only while the finding is open. */

import path from "node:path";
import type { Page } from "@playwright/test";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import type { FindingsResponse } from "../../src/shared/types.js";
import { api, expect, node, openDiagram, test, type Server } from "./fixtures.js";

const DIAGRAM = "containers-internet-banking-system";
const BOX = "api-application";
const LINE = "web-application--single-page-application";

/** An API with neither a description nor a technology, and a line between two containers that says nothing. */
function emptyFields(server: Server): void {
  const file = path.join(server.root, "architecture", "workspace.json");
  const ws = readWorkspace(file) as any;
  const containers = ws.model.softwareSystems.flatMap((s: any) => s.containers ?? []);
  const box = containers.find((c: any) => c.id === BOX);
  delete box.description;
  delete box.technology;
  const line = containers.flatMap((c: any) => c.relationships ?? []).find((r: any) => r.id === LINE);
  line.description = "Uses";
  delete line.technology;
  atomicWrite(file, dumpWorkspace(ws));
}

const hints = (page: Page) => page.getByTestId("field-hint");
const openBox = async (page: Page) => {
  await openDiagram(page, DIAGRAM);
  await node(page, BOX).click();
  await expect(page.getByTestId("field-name")).toHaveValue("API Application");
};

test("an empty description and technology say what to write, until something is there; nothing is held up", async ({ page, server }) => {
  emptyFields(server);
  await openBox(page);
  await expect(hints(page)).toHaveText(["Say in one sentence what it does.", "Say what it is built with."]);
  // Read out with the field.
  await expect(page.getByTestId("field-description")).toHaveAccessibleDescription("Say in one sentence what it does.");
  await expect(page.getByTestId("field-technology-input")).toHaveAccessibleDescription("Say what it is built with.");
  // Another field is saved as ever.
  await page.getByTestId("field-name").fill("API");
  await page.getByTestId("field-name").press("Enter");
  await expect.poll(async () => JSON.stringify((await api(server, "/state")).elements)).toContain('"name":"API"');
  await expect(hints(page)).toHaveCount(2);

  await page.getByTestId("field-description").fill("Serves the web and the mobile app.");
  await page.getByTestId("field-description").blur();
  await expect(hints(page)).toHaveText(["Say what it is built with."]);
  await page.getByTestId("field-technology-input").fill("Java");
  await page.getByTestId("field-technology-input").press("Enter");
  await expect(hints(page)).toHaveCount(0);
  // A box that has both says nothing.
  await node(page, "single-page-application").click();
  await expect(page.getByTestId("field-name")).toHaveValue("Single-Page Application");
  await expect(hints(page)).toHaveCount(0);
});

test("a line says it too, for a label that says nothing and for its technology", async ({ page, server }) => {
  emptyFields(server);
  await openDiagram(page, DIAGRAM);
  await page.getByTestId(`edge-${LINE}`).click();
  await expect(hints(page)).toHaveCount(2);
  await expect(hints(page).first()).toContainText("Say what one does with the other");
  await expect(hints(page).last()).toContainText("Say how they talk");
});

test("a rule that is off and an acknowledged finding say nothing", async ({ page, server }) => {
  emptyFields(server);
  const found = (await api(server, "/findings")) as FindingsResponse;
  const mine = found.findings.find((f) => f.rule === "descriptions" && "id" in f.target && f.target.id === BOX)!;
  const send = async (method: string, to: string, body: unknown) => {
    const r = await fetch(`${server.url}api${to}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect(r.ok, await r.text()).toBe(true);
  };
  await send("POST", "/findings/acknowledge", { finding: mine.id, reason: "It is known." });
  await openBox(page);
  await expect(hints(page)).toHaveText(["Say what it is built with."]);
  await send("PATCH", "/rules-settings", { overrides: { technology: { off: true } } });
  await page.reload();
  await openBox(page);
  await expect(hints(page)).toHaveCount(0);
});

test.describe("a read-only server", () => {
  test.use({ readOnly: true });
  test("says nothing: there is no field to fill", async ({ page, server }) => {
    emptyFields(server);
    await openDiagram(page, DIAGRAM);
    await node(page, BOX).click();
    await expect(page.getByTestId("field-name")).toHaveValue("API Application");
    await expect.poll(async () => ((await api(server, "/findings")) as FindingsResponse).findings.some((f) => f.rule === "descriptions")).toBe(true);
    await page.waitForLoadState("networkidle");
    await expect(hints(page)).toHaveCount(0);
  });
});
