/** The shown owner (MOD-18: an element with no owner of its own shows its ancestor's as the Owner field's placeholder, with a link to the ancestor; typing overrides it, clearing brings it back) and tag group descriptions (a count, a 200-character limit that sends nothing when passed, and the description in the sidebar, the dock and the panel). */

import type { Page } from "@playwright/test";
import { api, expect, node, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const DIAGRAM = "components-api-application";
/** A component with no owner of its own, in a container (api-application) whose owner is "Digital Channels team". */
const CHILD = "sign-in-controller";
const PARENT = "api-application";

const stored = async (server: Server, id: string) => (await api(server, "/state")).elements.find((e: any) => e.id === id);

test("an element with no owner shows its ancestor's as a placeholder; the link selects the ancestor", async ({ page, server }) => {
  expect((await stored(server, CHILD)).owner).toBe("");
  expect((await stored(server, PARENT)).owner).toBe("Digital Channels team");
  await openDiagram(page, DIAGRAM);
  await node(page, CHILD).click();
  const owner = page.getByTestId("field-owner");
  await expect(owner).toHaveValue("");
  await expect(owner).toHaveAttribute("placeholder", "Digital Channels team");
  await expect(page.getByTestId("owner-inherited")).toContainText("Inherited from");
  await expect(page.getByTestId("owner-inherited-from")).toHaveText("API Application");
  // Shown, never stored.
  expect((await stored(server, CHILD)).owner).toBe("");

  await page.getByTestId("owner-inherited-from").click();
  // The panel is now the ancestor's: its own owner is in the field, and it has no "Inherited from" line.
  await expect(page.getByTestId("field-owner")).toHaveValue("Digital Channels team");
  await expect(page.getByTestId("owner-inherited")).toHaveCount(0);
});

test("the link is reached and pressed by keyboard", async ({ page }) => {
  await openDiagram(page, DIAGRAM);
  await node(page, CHILD).click();
  await page.getByTestId("owner-inherited-from").focus();
  await expect(page.getByTestId("owner-inherited-from")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("owner-inherited")).toHaveCount(0);
  await expect(page.getByTestId("field-owner")).toHaveValue("Digital Channels team");
});

test("typing an owner overrides the inherited one and is saved; clearing it brings the inherited one back", async ({ page, server }) => {
  await openDiagram(page, DIAGRAM);
  await node(page, CHILD).click();
  const owner = page.getByTestId("field-owner");
  await owner.fill("Identity team");
  await owner.press("Tab");
  await waitUntil(async () => (await stored(server, CHILD)).owner === "Identity team");
  await expect(page.getByTestId("owner-inherited")).toHaveCount(0);
  expect((await stored(server, PARENT)).owner).toBe("Digital Channels team");

  await owner.fill("");
  await owner.press("Tab");
  await waitUntil(async () => (await stored(server, CHILD)).owner === "");
  await expect(page.getByTestId("owner-inherited-from")).toHaveText("API Application");
  await expect(owner).toHaveAttribute("placeholder", "Digital Channels team");
});

test.describe("read-only", () => {
  test.use({ readOnly: true });
  test("the inherited owner is still shown, and its link still works", async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    await node(page, CHILD).click();
    await expect(page.getByTestId("owner-inherited")).toBeVisible();
    await page.getByTestId("owner-inherited-from").click();
    await expect(page.getByTestId("owner-inherited")).toHaveCount(0);
  });
});

// ------------------------------------------------------------------ tag group descriptions

const GROUP = "Hosting";
const MAX = 200;

async function openGroup(page: Page, name = GROUP): Promise<void> {
  await page.getByTestId(`taggroup-${name}`).click();
  await expect(page.getByTestId("taggroup-description")).toBeVisible();
}

test("a tag group's description is typed with a count, saved, and shown in the sidebar, the dock and the panel", async ({ page, server }) => {
  await openDiagram(page, DIAGRAM);
  await openGroup(page);
  const field = page.getByTestId("taggroup-description");
  await expect(field).toHaveValue(/Where it runs/);
  const text = "Where the element runs: cloud, data centre or partner";
  await field.fill(text);
  await expect(page.getByTestId("taggroup-description-count")).toHaveText(`${text.length} / ${MAX}`);
  await expect(page.getByTestId("taggroup-description-error")).toHaveCount(0);
  await page.getByTestId("tg-save").click();
  await expect(field).toHaveCount(0);
  await waitUntil(async () => (await api(server, "/state")).tagGroups.find((g: any) => g.name === GROUP).description === text);

  const row = page.getByTestId(`taggroup-${GROUP}`);
  await expect(row).toHaveAttribute("aria-description", text);
  expect(await row.getAttribute("title")).toContain(text);

  await page.getByTestId("dock-tags").click();
  const tab = page.getByTestId(`overlay-${GROUP}`);
  await expect(tab).toHaveAttribute("aria-description", text);
  await expect(tab).toHaveAttribute("title", text);

  await node(page, CHILD).click();
  const select = page.getByTestId(`tag-${GROUP}`);
  await expect(select).toHaveAttribute("aria-description", text);
  await expect(select).toHaveAttribute("title", text);
});

test("the count follows the typed text and the saved description is the text", async ({ page, server }) => {
  await openDiagram(page, DIAGRAM);
  await openGroup(page);
  await page.getByTestId("taggroup-description").fill("one two");
  await expect(page.getByTestId("taggroup-description-count")).toHaveText(`7 / ${MAX}`);
  await page.getByTestId("tg-save").click();
  await waitUntil(async () => (await api(server, "/state")).tagGroups.find((g: any) => g.name === GROUP).description === "one two");
});

test("a description of 201 characters is refused in the dialog, keeps its text and sends nothing; 200 are saved", async ({ page, server }) => {
  await openDiagram(page, DIAGRAM);
  const before = (await api(server, "/state")).tagGroups.find((g: any) => g.name === GROUP).description;
  await openGroup(page);
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(`${r.method()} ${r.url()}`);
  });
  const field = page.getByTestId("taggroup-description");
  const long = "d".repeat(MAX + 1);
  await field.fill(long);
  await expect(field).toHaveValue(long); // no maxLength: a paste is never cut
  await expect(page.getByTestId("taggroup-description-count")).toHaveText(`${MAX + 1} / ${MAX}`);
  await page.getByTestId("tg-save").click();
  await expect(page.getByTestId("taggroup-description-error")).toHaveText(`A tag group's description is at most ${MAX} characters (yours is ${MAX + 1}).`);
  await expect(field).toHaveValue(long);
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await page.waitForTimeout(300);
  expect(writes).toEqual([]);
  expect((await api(server, "/state")).tagGroups.find((g: any) => g.name === GROUP).description).toBe(before);

  // Cut to the limit: the message goes and the save works.
  await field.fill("d".repeat(MAX));
  await expect(page.getByTestId("taggroup-description-error")).toHaveCount(0);
  await page.getByTestId("tg-save").click();
  await waitUntil(async () => (await api(server, "/state")).tagGroups.find((g: any) => g.name === GROUP).description === "d".repeat(MAX));
});

test("emptying a description removes it, and the sidebar row has no description text", async ({ page, server }) => {
  await openDiagram(page, DIAGRAM);
  await openGroup(page);
  await page.getByTestId("taggroup-description").fill("");
  await page.getByTestId("tg-save").click();
  await waitUntil(async () => !(await api(server, "/state")).tagGroups.find((g: any) => g.name === GROUP).description);
  await expect(page.getByTestId(`taggroup-${GROUP}`)).not.toHaveAttribute("aria-description", /.+/);
});
