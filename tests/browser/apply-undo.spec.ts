/** After the apply of a draft is undone or done again in the UI: what the notice says, what comes back on screen, and its button. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { acceptedPath, presetRoles, rolesPath, serializeRoles } from "../../src/core/roles.js";
import { api, callAs, clickEmptyCanvas, expect, node, openDiagram, ROLE_USERS, signIn, test, waitUntil, type Server } from "./fixtures.js";

async function call(server: Server, method: string, p: string, body?: unknown, draft?: string): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (draft) headers["X-DP-Model"] = `draft:${draft}`;
  const r = await fetch(server.url + "api" + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  expect(r.ok, `${method} ${p}: ${r.status}`).toBe(true);
  return r.json();
}

const report = (page: Page) => page.getByTestId("toast-report");

test("undo of an apply says that the draft and the comment are back and offers the draft; redo says it is applied again", async ({ page, server }) => {
  const id = (await call(server, "POST", "/drafts", { title: "Payments split" })).id as string;
  await call(server, "DELETE", "/elements/atm", undefined, id);
  await call(server, "POST", "/comments", { kind: "comment", target: { type: "element", id: "atm" }, diagram: "landscape", text: "Still needed?", author: "Sam" });
  const threads = async (): Promise<number> => (await api(server, "/comments")).threads.length;
  const before = await threads();
  await openDiagram(page, "landscape");
  await page.getByTestId(`draft-${id}`).click();
  await page.getByTestId("draft-apply").click();
  await page.getByTestId("apply-confirm").click();
  await page.getByTestId("apply-result-done").click();
  await waitUntil(async () => (await threads()) < before);

  await page.getByTestId("undo").click();
  await expect(report(page)).toContainText('The apply of "Payments split" is undone.');
  await expect(report(page)).toContainText("The draft is back, and so ");
  await expect(page.getByTestId(`draft-${id}`)).toBeVisible();
  await expect(page.getByTestId("draft-main")).toHaveClass(/active/);
  expect(await threads()).toBe(before);

  await page.getByTestId("redo").click();
  await expect(page.getByTestId("toast-info")).toContainText('The draft "Payments split" is applied again.');
  await expect(report(page)).toHaveCount(0);
  await expect(page.getByTestId(`draft-${id}`)).toHaveCount(0);

  await page.getByTestId("undo").click();
  await report(page).getByRole("button", { name: "Open the draft" }).press("Enter");
  await expect(page.getByTestId("draft-banner")).toContainText("Draft: Payments split");
  await expect(report(page)).toHaveCount(0);
  await expect(page.getByTestId("draft-plan")).toBeFocused();
});

test("a second undo right after it does not take the button of the notice away", async ({ page, server }) => {
  await call(server, "PATCH", "/elements/atm", { description: "Main words" });
  const id = (await call(server, "POST", "/drafts", { title: "Plan" })).id as string;
  await call(server, "PATCH", "/elements/mainframe-banking-system", { description: "Draft words" }, id);
  await call(server, "POST", `/drafts/${id}/apply`);
  await openDiagram(page, "landscape");
  await expect(page.getByTestId("undo")).toBeEnabled();
  // The view is slow to come: the second step is taken before the first one's reload is there.
  await page.route("**/api/state", async (r) => {
    await new Promise((done) => setTimeout(done, 400));
    await r.continue();
  });
  const undone = page.waitForResponse((r) => r.url().endsWith("/api/undo"));
  await page.getByTestId("undo").click();
  await undone;
  await page.getByTestId("undo").click();
  await expect(report(page)).toContainText('The apply of "Plan" is undone.');
  await expect(page.getByTestId("undo")).toBeDisabled(); // both are taken
  await report(page).getByRole("button", { name: "Open the draft" }).click();
  await expect(page.getByTestId("draft-banner")).toContainText("Draft: Plan");
});

test("when a file of the model changed outside dp, Undo writes nothing and the page says once where the copy of the apply is", async ({ page, server }) => {
  const id = (await call(server, "POST", "/drafts", { title: "Plan" })).id as string;
  await call(server, "PATCH", "/elements/atm", { description: "Draft words" }, id);
  await call(server, "POST", `/drafts/${id}/apply`);
  await openDiagram(page, "landscape");
  await expect(page.getByTestId("undo")).toBeEnabled();
  const file = path.join(server.root, "architecture", "workspace.json");
  const changed = fs.readFileSync(file, "utf-8").replace("Draft words", "Words of an editor");
  fs.writeFileSync(file, changed);

  await page.getByTestId("undo").click();
  await expect(report(page)).toContainText('Files of the model were changed outside dp, so the apply of draft "Plan" cannot be undone here any more.');
  await expect(report(page)).toContainText(".dp/trash/apply-1");
  await expect(page.getByTestId("undo")).toBeDisabled();
  expect(fs.readFileSync(file, "utf-8")).toBe(changed);
  expect(fs.existsSync(path.join(server.root, ".dp", "trash", "apply-1", "draft", "draft.json"))).toBe(true);

  await report(page).getByRole("button", { name: "Dismiss" }).click();
  await page.reload();
  await expect(page.getByTestId("undo")).toBeDisabled();
  await expect(node(page, "atm")).toBeVisible();
  await expect(report(page)).toHaveCount(0);
});

test("the notice is a live region that is there before it, and dismissing it gives the focus back", async ({ page, server }) => {
  const id = (await call(server, "POST", "/drafts", { title: "Plan" })).id as string;
  await call(server, "DELETE", "/elements/atm", undefined, id);
  await openDiagram(page, "landscape");
  const region = page.locator(".toast-live");
  await expect(region).toHaveRole("status");
  await expect(report(page)).toHaveCount(0);
  await page.getByTestId(`draft-${id}`).click();
  await page.getByTestId("draft-apply").click();
  await page.getByTestId("apply-confirm").click();
  await expect(page.getByTestId(`draft-${id}`)).toHaveCount(0);
  await page.getByTestId("undo").click();
  await expect(region).toContainText('The apply of "Plan" is undone.');

  const before = page.getByTestId("checklist-open");
  await before.focus();
  await report(page).getByRole("button", { name: "Dismiss" }).focus();
  await page.keyboard.press("Enter");
  await expect(report(page)).toHaveCount(0);
  await expect(before).toBeFocused();
});

test("the notice stays, takes the place of the message that the draft is applied, and lies over neither Undo nor Redo in any usual window", async ({ page, server }) => {
  const id = (await call(server, "POST", "/drafts", { title: "Split the payments service into one part for cards and one for bank transfers, and move the ledger" })).id as string;
  await call(server, "DELETE", "/elements/atm", undefined, id);
  await openDiagram(page, "landscape");
  await page.getByTestId(`draft-${id}`).click();
  await page.getByTestId("draft-apply").click();
  await page.getByTestId("apply-confirm").click();
  await expect(page.getByTestId("toast-success")).toContainText("Applied ");
  await page.getByTestId("undo").click();
  await expect(report(page)).toBeVisible();
  expect(await page.getByTestId("toast-success").count()).toBe(0);
  await page.getByTestId("metrics-btn").click();
  await expect(report(page)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("metrics-page")).toHaveCount(0);

  const box = async (testId: string) => (await page.getByTestId(testId).boundingBox())!;
  for (const [width, height] of [
    [1024, 768],
    [1280, 800],
    [1440, 900],
    [1600, 900],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height });
    // Beside or below both buttons, once the top area has taken its new shape.
    const free = async (button: string): Promise<boolean> => {
      const [b, r] = [await box(button), await box("toast-report")];
      return b.x + b.width <= r.x || r.x + r.width <= b.x || b.y + b.height <= r.y;
    };
    await waitUntil(async () => (await free("undo")) && (await free("redo")));
    await expect(report(page)).toBeInViewport({ ratio: 1 });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByTestId("redo").click({ timeout: 5000 });
  await expect(report(page)).toHaveCount(0);
  await expect(page.getByTestId("toast-info")).toHaveCount(1);
  await page.getByTestId("undo").click();
  await expect(report(page)).toBeVisible();
  expect(await page.getByTestId("toast-info").count()).toBe(0);
});

test("a choice whose preview cannot be fetched does not let the draft be updated until it is asked again", async ({ page, server }) => {
  const id = (await call(server, "POST", "/drafts", { title: "Plan" })).id as string;
  await call(server, "PATCH", "/elements/atm", { description: "Draft words" }, id);
  await call(server, "PATCH", "/elements/atm", { description: "Main words" });
  await openDiagram(page, "landscape");
  await page.getByTestId(`draft-${id}`).click();
  await page.getByTestId("strip-update").click();
  const dialog = page.getByTestId("update-dialog");
  await dialog.getByTestId("choose-main").check();
  const confirm = dialog.getByTestId("update-confirm");
  await expect(confirm).not.toHaveAttribute("aria-disabled", "true");

  await page.route("**/rebase-preview", (r) => r.fulfill({ status: 500, contentType: "application/json", body: '{"detail":"The server is busy."}' }));
  await dialog.getByTestId("choose-draft").check();
  await expect(dialog.getByTestId("update-error")).toContainText("The server is busy.");
  await expect(confirm).toHaveAttribute("aria-disabled", "true");

  await page.unroute("**/rebase-preview");
  await dialog.getByTestId("update-retry").click();
  await expect(confirm).not.toHaveAttribute("aria-disabled", "true");
});

for (const [kind, key] of [
  ["a code diagram", "code-sign-in-controller"],
  ["a connector diagram", "connector-mainframe-banking-system--statement-store"],
] as const) {
  test(`redo works after a person only looked at ${kind} whose boxes had no place, in the draft and on main, and not after they moved a box`, async ({ page, server }) => {
    const id = (await call(server, "POST", "/drafts", { title: "Plan" })).id as string;
    await call(server, "PATCH", "/elements/atm", { description: "Draft words" }, id);
    await call(server, "POST", `/drafts/${id}/apply`);
    const saves: string[] = [];
    page.on("response", (r) => {
      if (r.request().method() === "PUT" && r.url().includes(`/diagrams/${key}/`)) saves.push(`${r.request().headers()["x-dp-model"] ?? "main"} ${r.url().split(`${key}/`)[1]}`);
    });
    await openDiagram(page, "landscape");
    const undone = async () => {
      await page.getByTestId("undo").click();
      await report(page).getByRole("button", { name: "Open the draft" }).click();
      await expect(page.getByTestId("draft-banner")).toContainText("Draft: Plan");
    };
    await undone();
    await openDiagram(page, `${key}?m=draft%3A${id}`);
    await expect.poll(() => saves).toEqual([`draft:${id} layout?auto=true`]);
    await expect(page.getByTestId("undo")).toBeDisabled(); // it is no step of the draft

    // Main shows the same diagram now, and its boxes have no place there either.
    await page.getByTestId("draft-main").click();
    await expect.poll(() => saves).toEqual([`draft:${id} layout?auto=true`, "main layout?auto=true"]);
    await page.getByTestId("redo").click();
    await expect(page.getByTestId("toast-info")).toContainText('The draft "Plan" is applied again.');
    await expect(page.getByTestId(`draft-${id}`)).toHaveCount(0);

    await undone();
    await openDiagram(page, `${key}?m=draft%3A${id}`);
    const box = (await page.locator(".react-flow__node").first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 12);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 90, box.y + 80, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => saves.at(-1)).toBe(`draft:${id} layout`);
    await page.getByTestId("draft-main").click();
    await page.getByTestId("redo").click();
    await expect(page.getByRole("alert")).toContainText('The draft "Plan" was changed since its apply was undone');
    await expect(page.getByTestId(`draft-${id}`)).toBeVisible();
  });
}

test.describe("for a person who may change main and not apply drafts", () => {
  test.use({ users: { list: ROLE_USERS } });
  test("Undo of an apply is not offered, and says why; their own next change is theirs to undo", async ({ page, server }) => {
    const roles = serializeRoles(presetRoles().map((r) => (r.id === "engineer" ? { ...r, permissions: [...r.permissions.filter((p) => p !== "draft.apply" && p !== "edit"), "edit" as const] } : r)));
    for (const f of [rolesPath(server.root), acceptedPath(server.root)]) {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, roles);
    }
    const { id } = (await callAs(server, "architect", "POST", "/drafts", { body: { title: "Plan" } })).json as { id: string };
    await callAs(server, "architect", "PATCH", "/elements/atm", { body: { description: "Draft words" }, draft: id });
    expect((await callAs(server, "architect", "POST", `/drafts/${id}/apply`)).status).toBe(200);
    await signIn(page, "engineer");
    await openDiagram(page, "landscape");
    const undo = page.getByTestId("undo");
    const why = "The last change on main is the apply of a draft. That needs the permission “Apply a draft to main”.";
    await expect(undo).toHaveAttribute("aria-disabled", "true");
    await expect(undo).toHaveAttribute("title", why);
    await undo.press("Enter");
    await expect(page.getByTestId("toast-info")).toContainText(why);
    await expect(page.getByTestId("error")).toHaveCount(0);
    await clickEmptyCanvas(page);
    await page.locator(".react-flow__pane").click({ button: "right", position: { x: 700, y: 500 } });
    await expect(page.getByTestId("ctx-undo")).toBeDisabled();
    await page.keyboard.press("Escape");
    // Their own change is the last one now.
    await callAs(server, "engineer", "PATCH", "/elements/atm", { body: { description: "Own words" } });
    await page.reload();
    await expect(undo).toHaveAttribute("title", "Undo (Ctrl/Cmd+Z)");
    await undo.click();
    await expect.poll(async () => (await callAs(server, "engineer", "GET", "/state")).json.elements.find((e: { id: string }) => e.id === "atm").description).toBe("Draft words");
  });
});
