/** Comments, ideas and questions in the browser (REC-01). */

import fs from "node:fs";
import path from "node:path";
import { callAs, expect, node, openDiagram, ROLE_USERS, signIn, test, waitUntil } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const API = "api-application";

test.describe("comments", () => {
  test("write a question from the right-click menu, answer it, resolve it", async ({ page }) => {
    await openDiagram(page, KEY);
    await node(page, API).click({ button: "right" });
    await page.getByTestId("ctx-comment").click();
    await page.getByTestId("new-comment-kind-question").click();
    await page.getByTestId("new-comment-text").fill("Why is this not behind the gateway?");
    await page.getByTestId("new-comment-name").fill("Sam");
    await page.getByTestId("new-comment-submit").click();
    const thread = page.locator("[data-testid^=thread-]").first();
    await expect(thread).toContainText("Why is this not behind the gateway?");
    await expect(thread).toContainText("Sam");
    // The box now carries a pin, the toolbar the open count.
    await expect(page.getByTestId(`comments-${API}`)).toHaveText(/1/);
    await expect(page.getByTestId("comments-open")).toContainText("1");

    await page.locator("[data-testid^=reply-t], [data-testid^=reply-c]").filter({ hasText: "Reply" }).first().click();
    await page.locator("[data-testid^=reply-box-]").locator("textarea").fill("It is, via the load balancer.");
    await page.locator("[data-testid^=reply-box-][data-testid$=submit]").click();
    await expect(thread).toContainText("It is, via the load balancer.");

    await page.locator("[data-testid^=resolve-]").first().click();
    await expect(page.getByTestId(`comments-${API}`)).toHaveCount(0);
    await expect(page.getByText("Show 1 resolved")).toBeVisible();

    // Nothing was written to the model, so there is nothing to undo.
    expect((await (await fetch(`${new URL(page.url()).origin}/api/state`)).json()).canUndo).toBe(false);
  });

  test("the composer shows how many characters are left only near the limit", async ({ page }) => {
    await openDiagram(page, KEY);
    await node(page, API).click({ button: "right" });
    await page.getByTestId("ctx-comment").click();
    const box = page.getByTestId("new-comment-text");
    const left = page.getByTestId("new-comment-left");
    await box.fill("x".repeat(5800));
    await expect(left).toHaveText("");
    await box.fill("x".repeat(5901));
    await expect(left).toHaveText("99 characters left");
    await box.fill("x".repeat(5999));
    await expect(left).toHaveText("1 character left");
    await box.fill("x".repeat(6001));
    await expect(box).toHaveValue("x".repeat(6000));
    await expect(left).toHaveText("0 characters left");
  });

  test("a paste that is too long is cut with a notice, cleared on the next edit", async ({ page }) => {
    await openDiagram(page, KEY);
    await node(page, API).click({ button: "right" });
    await page.getByTestId("ctx-comment").click();
    const box = page.getByTestId("new-comment-text");
    await box.focus();
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.evaluate(() => navigator.clipboard.writeText("y".repeat(6500)));
    await page.keyboard.press("ControlOrMeta+V");
    await expect(box).toHaveValue("y".repeat(6000));
    await expect(page.getByTestId("new-comment-cut")).toHaveText("Only the first 6,000 characters were kept.");
    await page.keyboard.press("Backspace");
    await expect(page.getByTestId("new-comment-cut")).toHaveCount(0);
  });

  test("the diagram's list shows threads about what it shows and jumps to them", async ({ page, server }) => {
    const edge = (await (await fetch(`${server.url}api/diagrams/${KEY}`)).json()).edges.find((e: any) => !e.derived && e.relationshipIds.length === 1);
    const rel = { id: edge.relationshipIds[0] };
    await fetch(`${server.url}api/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "idea", target: { type: "relationship", id: rel.id }, text: "Batch these calls" }),
    });
    await fetch(`${server.url}api/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "comment", target: { type: "diagram", id: KEY }, text: "Needs a legend" }),
    });
    await openDiagram(page, KEY);
    await page.getByTestId("comments-open").click();
    const list = page.getByTestId("diagram-comments");
    await expect(list).toContainText("Needs a legend");
    await expect(list).toContainText("Batch these calls");
    await page.getByTestId("comments-filter-question").click();
    await expect(list).not.toContainText("Batch these calls");
    await page.getByTestId("comments-filter-open").click();
    await list.getByRole("button", { name: /→/ }).first().click();
    await expect(page.getByTestId("edge-panel")).toContainText("Batch these calls");
  });

  test("a thread file with git conflict markers is named in the list and the bell, and the other threads still show", async ({ page, server }) => {
    await fetch(`${server.url}api/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "comment", target: { type: "diagram", id: KEY }, text: "Still readable" }),
    });
    const folder = path.join(server.root, "architecture", "comments");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "c-00000000aa.json"), '<<<<<<< HEAD\n{"id": "c-00000000aa"}\n=======\n{}\n>>>>>>> other\n');
    await page.reload();
    await openDiagram(page, KEY);
    await page.getByTestId("comments-open").click();
    const notice = page.getByTestId("comments-unreadable");
    await expect(notice).toContainText("1 comment file could not be read");
    await expect(page.getByTestId("diagram-comments")).toContainText("Still readable");
    // Closed at first; the summary opens it from the keyboard.
    const entry = notice.locator("li", { hasText: "architecture/comments/c-00000000aa.json" });
    await expect(entry).toBeHidden();
    await notice.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(entry).toBeVisible();
    await expect(entry).toHaveText("architecture/comments/c-00000000aa.json: it has git conflict markers");
    // The bell lists it under "Now".
    await page.getByTestId("notifications").click();
    await expect(page.getByTestId("notification-comments-unreadable")).toHaveText("1 comment file could not be read.");
  });
});

test.describe("comments with sign-in", () => {
  test.use({ users: { list: ROLE_USERS } });

  test("a viewer can comment on a model they cannot change", async ({ page, server }) => {
    await signIn(page, "viewer");
    await openDiagram(page, KEY);
    await page.getByTestId(`node-${API}`).click();
    await page.getByTestId("add-comment").click();
    await page.getByTestId("new-comment-text").fill("Is this on the roadmap?");
    await expect(page.getByTestId("new-comment-name")).toHaveCount(0); // the signed-in name is used
    await page.getByTestId("new-comment-submit").click();
    await expect(page.locator("[data-testid^=thread-]").first()).toContainText("viewer");
    const saved = await waitUntil(async () => (await callAs(server, "architect", "GET", "/comments")).json.threads[0]);
    expect(saved.author).toBe("viewer");
    // Another person's comment cannot be deleted by a viewer.
    await callAs(server, "engineer", "POST", "/comments", { body: { kind: "comment", target: { type: "element", id: API }, text: "from the engineer" } });
    await page.reload();
    await page.getByTestId(`node-${API}`).click();
    const theirs = page.locator("[data-testid^=thread-]", { hasText: "from the engineer" });
    await expect(theirs).toBeVisible();
    await expect(theirs.locator("[data-testid^=delete-]")).toHaveCount(0);
  });
});
