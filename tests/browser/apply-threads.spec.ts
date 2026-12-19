/** Applying a draft that removes a box offers to delete the comment threads about it, and reports what was deleted (REC-01, Wave 2a). */

import { expect, openDiagram, test, waitUntil } from "./fixtures.js";

test("applying a draft that deletes a box with a comment thread deletes the thread when ticked", async ({ page, server }) => {
  const json = { "Content-Type": "application/json" };
  const thread = await (
    await fetch(`${server.url}api/comments`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ kind: "comment", target: { type: "element", id: "mobile-app" }, text: "Retire the mobile app?", author: "Tester" }),
    })
  ).json();
  const draft = await (await fetch(`${server.url}api/drafts`, { method: "POST", headers: json, body: JSON.stringify({ title: "Drop mobile" }) })).json();
  const del = await fetch(`${server.url}api/elements/mobile-app`, { method: "DELETE", headers: { "X-DP-Model": `draft:${draft.id}` } });
  expect(del.ok).toBe(true);

  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId(`draft-${draft.id}`).click();
  await expect(page.getByTestId("draft-banner")).toContainText("Drop mobile");
  await page.getByTestId("draft-apply").click({ timeout: 4000 });
  await expect(page.getByTestId("apply-threads")).toBeVisible();
  await expect(page.getByTestId("apply-delete-threads")).toBeChecked();
  await page.getByTestId("apply-threads-list").locator("summary").click();
  await expect(page.getByTestId("apply-threads-list")).toContainText("Retire the mobile app?");
  await page.getByTestId("apply-confirm").click();
  await expect(page.getByTestId("apply-threads-result")).toContainText("Deleted 1 comment thread");
  await page.getByTestId("apply-result-done").click();
  await expect(page.getByTestId("draft-banner")).toHaveCount(0);

  const main = await waitUntil(async () => {
    const els = (await (await fetch(`${server.url}api/state`)).json()).elements as { id: string }[];
    return els.some((e) => e.id === "mobile-app") ? null : els;
  });
  expect(main.length).toBeGreaterThan(0);
  const threads = (await (await fetch(`${server.url}api/comments`)).json()).threads as { id: string }[];
  expect(threads.some((t) => t.id === thread.id)).toBe(false);
});
