/** Attached files in the browser (Wave 16a): a PNG on a new comment and on a decision (a file removed in the editor while another uploads stays removed), the thumbnail and its dialog, a PDF in a new tab, a text file read as plain text, a Word file downloaded, a download saved under a name that fits the type the server sends whatever name the model holds, the demo's runbook in the element panel, a person with only open, comment and attach, a panel where nothing can be changed (a read-only server, System Testing), and the keyboard. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import type { RoleDef } from "../../src/shared/permissions.js";
import { docx, PDF, PNG } from "../unit/attachmentFiles.js";
import { callAs, expect, node, openDiagram, openPart, savePart, signIn, test, uploadAs, waitUntil } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const API = "api-application";
const sha = (b: Uint8Array | string) => crypto.createHash("sha256").update(b).digest("hex");
/** A PNG that is its own file: the marker bytes after the picture change its hash. */
const png = (marker: string) => Buffer.concat([PNG, Buffer.from(marker)]);

const openComposer = async (page: Page) => {
  await openDiagram(page, KEY);
  await node(page, API).click({ button: "right" });
  await page.getByTestId("ctx-comment").click();
  const composer = page.getByTestId("new-comment");
  await expect(composer).toBeVisible();
  return composer;
};

/** Put a stored file on an element through the API, as the page would, and load the page again: it may have read the model before the file was there. */
async function attachToElement(page: Page, server: Parameters<typeof uploadAs>[0], id: string, fileName: string, bytes: Uint8Array | string): Promise<string> {
  const up = await uploadAs(server, null, fileName, bytes);
  expect(up.status, JSON.stringify(up.json)).toBe(200);
  const r = await fetch(`${server.url}api/elements/${id}/attachments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ add: [{ hash: up.json.hash, name: fileName }] }),
  });
  expect(r.status).toBe(200);
  await page.reload();
  return up.json.hash;
}

/** The model element `id` in a workspace file's JSON (a box of the model has a name; a view's entry of it does not). */
function elementIn(o: unknown, id: string): { properties?: Record<string, string> } {
  const find = (v: unknown): Record<string, unknown> | undefined => {
    if (!v || typeof v !== "object") return undefined;
    const r = v as Record<string, unknown>;
    if (r.id === id && typeof r.name === "string") return r;
    for (const x of Object.values(r)) {
      const f = find(x);
      if (f) return f;
    }
    return undefined;
  };
  const found = find(o);
  if (!found) throw new Error(`no element ${id}`);
  return found as { properties?: Record<string, string> };
}

test.describe("attached files", () => {
  test("a PNG on a new comment shows as a thumbnail, opens in a dialog, and Escape closes it and returns the focus", async ({ page, server }) => {
    const bytes = png("comment-photo");
    const hash = sha(bytes);
    const composer = await openComposer(page);
    await composer.getByTestId("attach-input").setInputFiles({ name: "whiteboard.png", mimeType: "image/png", buffer: bytes });
    // Shown in the composer before it is posted.
    await expect(composer.getByTestId(`attachment-${hash}`)).toBeVisible();
    await composer.getByTestId("new-comment-text").fill("A photo of the whiteboard.");
    await composer.getByTestId("new-comment-name").fill("Sam");
    await composer.getByTestId("new-comment-submit").click();

    const thread = page.locator("[data-testid^=thread-]").first();
    await expect(thread).toContainText("A photo of the whiteboard.");
    const thumb = thread.getByTestId(`attachment-${hash}`);
    await expect(thumb).toBeVisible();
    await expect(thumb).toHaveAttribute("aria-label", "Open whiteboard.png");
    await expect(thumb.locator("img")).toHaveAttribute("src", /^blob:/);
    // The model is untouched; the file is stored once, on the comment.
    const stored = await (await fetch(`${server.url}api/comments`)).json();
    expect(stored.threads[0].attachments).toEqual([expect.objectContaining({ hash, name: "whiteboard.png", type: "png" })]);
    expect(fs.existsSync(path.join(server.root, "architecture", "attachments", `${hash}.png`))).toBe(true);

    await thumb.click();
    const dialog = page.getByTestId("attachment-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("img")).toHaveAttribute("alt", "whiteboard.png");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(thumb).toBeFocused();
  });

  test("a PNG on a decision: attach in the editor, save, and see it on the decision page", async ({ page, server }) => {
    const bytes = png("decision-photo");
    const hash = sha(bytes);
    await openDiagram(page, KEY);
    await page.getByTestId("open-decisions").click();
    await page.getByTestId("decision-new").click();
    await page.getByTestId("decision-new-title").fill("Keep the board photo");
    await page.getByTestId("decision-new-create").click();
    await openPart(page, "attachments");
    const editor = page.getByTestId("decision-editor");
    await editor.getByTestId("attach-input").setInputFiles({ name: "board.png", mimeType: "image/png", buffer: bytes });
    await expect(editor.getByTestId(`attachment-${hash}`)).toBeVisible();
    await savePart(page);
    const record = page.getByTestId("decision-record");
    await expect(record).toContainText("Keep the board photo");
    await expect(record.getByTestId(`attachment-${hash}`)).toBeVisible();
    const file = fs.readdirSync(path.join(server.root, "architecture", "decisions")).find((f) => f.includes("keep-the-board-photo"))!;
    expect(fs.readFileSync(path.join(server.root, "architecture", "decisions", file), "utf-8")).toContain(`## Attachments\n\n- [board.png](attachment:${hash}) — png, ${bytes.length} bytes,`);
    await record.getByTestId(`attachment-${hash}`).click();
    await expect(page.getByTestId("attachment-dialog")).toBeVisible();
  });

  test("a file removed in the decision editor while another uploads stays removed", async ({ page, server }) => {
    const first = png("decision-first");
    const second = png("decision-second");
    await openDiagram(page, KEY);
    await page.getByTestId("open-decisions").click();
    await page.getByTestId("decision-new").click();
    await page.getByTestId("decision-new-title").fill("Keep one photo");
    await page.getByTestId("decision-new-create").click();
    await openPart(page, "attachments");
    const editor = page.getByTestId("decision-editor");
    await editor.getByTestId("attach-input").setInputFiles({ name: "first.png", mimeType: "image/png", buffer: first });
    await expect(editor.getByTestId(`attachment-${sha(first)}`)).toBeVisible();
    // The next upload waits until the test lets it through; meanwhile the person removes the first file.
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    let uploads = 0;
    await page.route("**/api/attachments", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      uploads++;
      await held;
      await route.continue();
    });
    await editor.getByTestId("attach-input").setInputFiles({ name: "second.png", mimeType: "image/png", buffer: second });
    await waitUntil(async () => uploads === 1);
    await editor.getByTestId(`attachment-remove-${sha(first)}`).click();
    await expect(editor.getByTestId(`attachment-${sha(first)}`)).toHaveCount(0);
    release();
    await expect(editor.getByTestId(`attachment-${sha(second)}`)).toBeVisible();
    await expect(editor.getByTestId(`attachment-${sha(first)}`)).toHaveCount(0);
    await savePart(page);
    await expect(page.getByTestId("decision-record")).toContainText("Keep one photo");
    const file = fs.readdirSync(path.join(server.root, "architecture", "decisions")).find((f) => f.includes("keep-one-photo"))!;
    const text = fs.readFileSync(path.join(server.root, "architecture", "decisions", file), "utf-8");
    expect(text).toContain(`- [second.png](attachment:${sha(second)})`);
    expect(text).not.toContain(sha(first));
  });

  test("a PDF opens in a new tab from a blob address (or downloads, where the browser blocks the tab)", async ({ page, server, context }) => {
    const hash = await attachToElement(page, server, API, "spec.pdf", PDF);
    await openDiagram(page, KEY);
    await node(page, API).click();
    const chip = page.getByTestId("section-attachments").getByTestId(`attachment-${hash}`);
    await expect(chip).toBeVisible();
    // Headless Chromium has no PDF viewer: the new tab may turn straight into a download of the blob, which is still the tab path.
    const downloads: string[] = [];
    page.on("download", (d) => downloads.push(d.suggestedFilename()));
    context.on("page", (p) => p.on("download", (d) => downloads.push(d.suggestedFilename())));
    const opened = context.waitForEvent("page", { timeout: 8000 }).catch(() => null);
    await chip.click();
    const tab = await opened;
    if (tab) {
      await waitUntil(async () => tab.url().startsWith("blob:") || downloads.length > 0 || tab.isClosed());
      if (tab.url().startsWith("blob:")) expect(tab.url()).toMatch(/^blob:http:\/\/127\.0\.0\.1:\d+\//);
    } else {
      // The browser blocked the tab: the page downloads it under the file's own name.
      await waitUntil(async () => downloads.length > 0);
      expect(downloads).toContain("spec.pdf");
    }
    // The page itself did not navigate away.
    await expect(page.getByTestId("attachment-dialog")).toHaveCount(0);
  });

  test("a Markdown file is read in the dialog as plain text: an embedded tag shows as text", async ({ page, server }) => {
    const hash = await attachToElement(page, server, API, "notes.md", "# Runbook\n\nRestart with <b>care</b> and <script>window.__x = 1</script>.\n");
    await openDiagram(page, KEY);
    await node(page, API).click();
    await page.getByTestId("section-attachments").getByTestId(`attachment-${hash}`).click();
    const text = page.getByTestId("attachment-text");
    await expect(text).toBeVisible();
    await expect(text).toContainText("# Runbook");
    await expect(text).toContainText("<b>care</b>");
    await expect(text).toContainText("<script>window.__x = 1</script>");
    expect(await text.locator("b, script").count()).toBe(0);
    expect(await page.evaluate(() => (window as unknown as { __x?: number }).__x)).toBeUndefined();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("attachment-dialog")).toHaveCount(0);
  });

  test("a Word file downloads", async ({ page, server }) => {
    const hash = await attachToElement(page, server, API, "plan.docx", docx());
    await openDiagram(page, KEY);
    await node(page, API).click();
    const download = page.waitForEvent("download");
    await page.getByTestId("section-attachments").getByTestId(`attachment-${hash}`).click();
    expect((await download).suggestedFilename()).toBe("plan.docx");
    await expect(page.getByTestId("attachment-dialog")).toHaveCount(0);
  });

  test("a name that does not fit the file (a model file edited by hand) is saved with the file's own extension added", async ({ page, server }) => {
    const steps = await uploadAs(server, null, "steps.txt", "@echo off\necho hello\n");
    const readme = await uploadAs(server, null, "readme.txt", "Read me first.\n");
    const plan = await uploadAs(server, null, "plan.docx", docx());
    for (const u of [steps, readme, plan]) expect(u.status, JSON.stringify(u.json)).toBe(200);
    // The server refuses such names (attachments-names.test.ts); a file edited by hand can still hold them.
    const entry = (u: { json: { hash: string; size: number } }, name: string, type: string) => ({ hash: u.json.hash, name, type, size: u.json.size, by: "Someone", at: "2026-12-01T10:00:00.000Z" });
    const file = path.join(server.root, "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf-8"));
    const el = elementIn(ws, API);
    el.properties = { ...el.properties, "dp.attachments": JSON.stringify([entry(steps, "fix-build.bat", "text"), entry(plan, "Q3 plan.jar", "docx"), entry(readme, "readme.docx", "docx")]) };
    fs.writeFileSync(file, JSON.stringify(ws, null, 2));
    await openDiagram(page, KEY);
    await node(page, API).click();
    const section = page.getByTestId("section-attachments");
    const dialog = page.getByTestId("attachment-dialog");
    // A text file named as a script reads as text, and is saved as text.
    await section.getByTestId(`attachment-${steps.json.hash}`).click();
    await expect(page.getByTestId("attachment-text")).toContainText("@echo off");
    let download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download" }).click();
    expect((await download).suggestedFilename()).toBe("fix-build.bat.txt");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // An Office file named as a program is saved as what it is.
    download = page.waitForEvent("download");
    await section.getByTestId(`attachment-${plan.json.hash}`).click();
    expect((await download).suggestedFilename()).toBe("Q3 plan.jar.docx");
    // A wrong type in the model changes nothing: the type the server sends decides how a file opens and its saved name.
    await section.getByTestId(`attachment-${readme.json.hash}`).click();
    await expect(page.getByTestId("attachment-text")).toContainText("Read me first.");
    download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download" }).click();
    expect((await download).suggestedFilename()).toBe("readme.docx.txt");
  });

  test("the demo's runbook is in the Payments Service's Attachments section, and reads as text", async ({ page }) => {
    await openDiagram(page, KEY);
    await node(page, "payments-service").click();
    const section = page.getByTestId("section-attachments");
    await expect(section).toContainText("payments-runbook.md");
    await section.getByText("payments-runbook.md").click();
    await expect(page.getByTestId("attachment-text")).toBeVisible();
    await expect(page.getByTestId("attachment-text")).not.toBeEmpty();
  });

  test("a stored file is opened from the project's own address with the sandbox policy", async ({ page, server }) => {
    const hash = await attachToElement(page, server, API, "plan.docx", docx());
    const r = await page.request.get(`${server.url}api/attachments/${hash}`);
    expect(r.headers()["content-security-policy"]).toBe("sandbox; default-src 'none'");
    expect(r.headers()["x-content-type-options"]).toBe("nosniff");
    expect(r.headers()["content-disposition"]).toContain("attachment");
  });

  test("the keyboard: Tab reaches the attach button and a thumbnail, Enter opens it, Escape closes it", async ({ page, server }) => {
    const hash = await attachToElement(page, server, API, "key.png", png("keyboard"));
    await openDiagram(page, KEY);
    await node(page, API).click();
    const active = () => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? "");
    // The panel's own attach button is a button in the tab order, with a name.
    const section = page.getByTestId("section-attachments");
    const attach = section.getByTestId("attach-button");
    await expect(attach).toBeVisible();
    await attach.focus();
    await expect(attach).toBeFocused();
    await expect(attach).toHaveAccessibleName(/Attach files/);
    // Back (Shift+Tab) from the attach button reaches the thumbnail, or the remove button before it, then the thumbnail.
    let reached = false;
    for (let i = 0; i < 4 && !reached; i++) {
      await page.keyboard.press("Shift+Tab");
      reached = (await active()) === `attachment-${hash}`;
    }
    expect(reached).toBe(true);
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("attachment-dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId(`attachment-${hash}`).first()).toBeFocused();
  });

  test("the comment composer's attach button is in the tab order after the text and name", async ({ page }) => {
    const composer = await openComposer(page);
    await composer.getByTestId("new-comment-text").fill("Something to post.");
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      seen.push(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? ""));
    }
    expect(seen).toContain("attach-button");
    expect(seen.indexOf("attach-button")).toBeLessThan(seen.indexOf("new-comment-submit"));
  });
});

test.describe("a person with only open, comment and attach", () => {
  test.use({ users: { list: [{ name: "pat", role: "reader" }] as never } });

  test("sees attach in the comment composer but not in the element panel", async ({ page, server }) => {
    const reader: RoleDef = { id: "reader", name: "Reader", permissions: ["open", "comment", "attach"], defaultLens: "architect", cannotSee: [] };
    saveRoles(server.root, [...presetRoles(), reader], null);
    await page.reload();
    await signIn(page, "pat");
    await openDiagram(page, KEY);

    await node(page, "payments-service").click();
    // The demo's runbook is shown, without a way to attach or remove.
    const section = page.getByTestId("section-attachments");
    await expect(section).toContainText("payments-runbook.md");
    await expect(section.getByTestId("attach-button")).toHaveCount(0);
    await expect(section.locator("[data-testid^=attachment-remove-]")).toHaveCount(0);
    await node(page, API).click();
    await expect(page.getByTestId("section-attachments")).toHaveCount(0);

    await node(page, API).click({ button: "right" });
    await page.getByTestId("ctx-comment").click();
    const composer = page.getByTestId("new-comment");
    await expect(composer.getByTestId("attach-button")).toBeVisible();

    // The server agrees: attaching to the model is refused, and the upload is not.
    const up = await uploadAs(server, "pat", "a.png", png("pat"));
    expect(up.status).toBe(200);
    const refused = await callAs(server, "pat", "POST", `/elements/${API}/attachments`, { body: { add: [{ hash: up.json.hash, name: "a.png" }] } });
    expect(refused.status).toBe(403);
  });
});

test.describe("a panel where nothing can be changed", () => {
  /** The runbook of the demo opens from the panel of Payments Service, by mouse and by keyboard, and nothing there attaches or removes a file. */
  const opensOnly = async (page: Page) => {
    await node(page, "payments-service").click();
    const section = page.getByTestId("section-attachments");
    const file = section.getByRole("button", { name: /payments-runbook\.md/ });
    await expect(file).toBeEnabled();
    const dialog = page.getByTestId("attachment-dialog");
    await file.click();
    await expect(page.getByTestId("attachment-text")).toContainText("Payments");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
    await section.locator(".p-section-head").focus();
    await page.keyboard.press("Tab");
    await expect(file).toBeFocused();
    await page.keyboard.press("Enter");
    // The dialog takes Escape from when it has the focus.
    await expect.poll(() => dialog.evaluateAll((all) => all.some((d) => d.contains(document.activeElement)))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(file).toBeFocused();
    // The two that fold the section and open the file.
    await expect(section.getByRole("button")).toHaveCount(2);
  };

  test.describe("a read-only server", () => {
    test.use({ readOnly: true });

    test("an attached file opens from the panel of an element, and there is no control that attaches or removes one", async ({ page }) => {
      await openDiagram(page, KEY);
      await opensOnly(page);
    });
  });

  test("with System Testing on, an attached file opens from the panel of an element, and there is no control that attaches or removes one until it is off again", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("testing-toggle").click();
    await expect(page.getByTestId("testing-strip")).toBeVisible();
    await opensOnly(page);
    await page.getByTestId("testing-toggle").click();
    await expect(page.getByTestId("testing-strip")).toHaveCount(0);
    await expect(page.getByTestId("section-attachments").getByTestId("attach-button")).toBeVisible();
  });
});
