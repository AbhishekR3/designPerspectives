/** Small faults of the look and the wording (Wave 32b): what a page says with the server gone, a page's head and columns where there is little room, BMO's buttons and problems in sight in the chat, a note on a hidden box, and sentences that name only what a reader has. */

import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, openDiagram, sizeTo, test } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const json = { "Content-Type": "application/json" };

/** Whether the middle of a thing is what a press there would reach: not scrolled away, not under something else. */
const inSight = (thing: Locator) =>
  thing.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const top = document.elementFromPoint(b.left + b.width / 2, b.top + Math.min(b.height / 2, 20));
    return !!top && el.contains(top);
  });
const box = async (l: Locator) => (await l.boundingBox())!;

test("with the server gone, a change says that dp does not answer, not what the browser calls it", async ({ page }) => {
  await openDiagram(page, KEY);
  await page.getByTestId("node-mobile-app").click();
  await page.route("**/api/**", (r) => r.abort("connectionrefused"));
  await page.getByTestId("field-name").fill("Phone app");
  await page.getByTestId("field-name").press("Tab");
  await expect(page.getByText("The server does not answer. Check that dp is still running, then try again.").first()).toBeVisible();
  await expect(page.getByText("Failed to fetch")).toHaveCount(0);
});

test("the head of Findings in a small window: the counts keep clear of the version's name", async ({ page, server }) => {
  const made = await fetch(`${server.url}api/drafts`, { method: "POST", headers: json, body: JSON.stringify({ title: "Move the payments of the bank to a service of their own this spring" }) });
  const { id } = (await made.json()) as { id: string };
  for (const width of [1100, 900, 800, 700]) {
    await sizeTo(page, width, 760);
    await page.goto(`${server.url}#/d/landscape?m=draft:${id}&p=findings`);
    await expect(page.getByTestId("findings-count")).not.toHaveText("");
    const name = await box(page.locator(".page-sub"));
    for (const part of [page.getByTestId("findings-count"), page.getByTestId("findings-rules"), page.getByTestId("findings-review"), page.getByTestId("findings-reload")]) {
      const b = await box(part);
      const apart = b.x >= name.x + name.width || b.y >= name.y + name.height;
      expect(apart, `at ${width} px`).toBe(true);
      expect(b.x + b.width, `at ${width} px`).toBeLessThanOrEqual(width);
    }
  }
});

test.describe("the page area is narrow, though the window is not", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("dp.leftWidth", "420");
      localStorage.setItem("dp.rightWidth", "720");
    });
    await sizeTo(page, 1200, 800);
  });

  test("Rules: the facts of a rule stand in one column", async ({ page, server }) => {
    await page.goto(`${server.url}#/d/landscape?p=rules/c4%2Funconnected`);
    await page.reload();
    await expect(page.getByTestId("canvas-wrap")).toHaveAttribute("data-cw", "xs");
    const facts = page.locator(".rule-facts").first();
    await expect(facts).toBeVisible();
    expect(await facts.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length)).toBe(1);
  });
});

test.describe("the chat in a low window", () => {
  test.use({ bmoFake: { answers: { ask: "x" } } });

  test("Send stays in sight however long the preview is, and goes with the keyboard too", async ({ page, server }) => {
    await sizeTo(page, 1280, 640);
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    await page.getByTestId("bmo-chat-input").fill("What does [Internet Banking System] do, and who uses [Mobile App]?");
    await page.getByTestId("bmo-chat-input").press("Enter");
    const send = page.getByTestId("bmo-chat-send");
    await expect(send).toBeVisible();
    expect(await inSight(send)).toBe(true);
    // The whole prompt open: the card scrolls, the row stays.
    await page.getByTestId("bmo-chat-prompt").locator("summary").click();
    expect(await inSight(send)).toBe(true);
    await send.click();
    await expect.poll(() => server.bmo!.calls.length).toBe(1);
  });

  test("what has the keyboard in the preview is never behind that row", async ({ page }) => {
    await sizeTo(page, 1280, 480);
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    await page.getByTestId("bmo-chat-input").fill("What does [Internet Banking System] do, and who uses [Mobile App]?");
    await page.getByTestId("bmo-chat-input").press("Enter");
    await expect(page.getByTestId("bmo-chat-send")).toBeVisible();
    const card = page.getByTestId("bmo-chat-preview");
    /** How much of the focused thing the row covers, in pixels of its height. A long text that scrolls by itself may run on under the row. */
    const covered = () =>
      card.evaluate((el) => {
        const row = el.querySelector(".bmo-chat-actions")!;
        const at = document.activeElement!;
        if (!el.contains(at) || row.contains(at)) return null;
        const [a, b] = [at.getBoundingClientRect(), row.getBoundingClientRect()];
        if (a.height > 60) return a.top < b.top - 16 ? 0 : a.height;
        return Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      });
    await page.getByTestId("bmo-chat-prompt").locator("summary").click();
    await card.locator("button, summary").first().focus();
    let seen = 0;
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("Tab");
      const n = await covered();
      if (n === null) continue;
      seen++;
      expect(n, await page.evaluate(() => document.activeElement!.outerHTML.slice(0, 80))).toBeLessThanOrEqual(1);
    }
    expect(seen).toBeGreaterThan(1);
  });
});

test.describe("with your own agent, in a low window", () => {
  test.use({ bmoFake: null });

  test("why an answer could not be read is brought into sight", async ({ page, server }) => {
    fs.mkdirSync(path.join(server.root, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "handoff" }));
    await page.evaluate(() => window.localStorage.setItem("dp.bmoConnect", "handoff"));
    await page.reload();
    await sizeTo(page, 1280, 640);
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    await page.getByTestId("bmo-chat-input").fill("What does [Internet Banking System] do?");
    await page.getByTestId("bmo-chat-input").press("Enter");
    await page.getByTestId("bmo-chat-handoff-write").click();
    await page.getByTestId("bmo-chat-handoff-read").click();
    const problems = page.getByTestId("bmo-chat-handoff-problems");
    await expect(problems).toBeVisible();
    await expect.poll(() => inSight(problems)).toBe(true);
  });
});

test("a note on a box that a filter hides stays where it was", async ({ page, server }) => {
  const key = "components-api-application";
  const made = await fetch(`${server.url}api/diagrams/${key}/stickies`, { method: "POST", headers: json, body: JSON.stringify({ text: "Ask the auditors", on: "security-component", x: 20, y: 90 }) });
  const { id } = (await made.json()) as { id: string };
  await openDiagram(page, key);
  const card = page.getByTestId(`sticky-${id}`);
  await expect(card).toBeVisible();
  await page.getByTestId("dock-tags").click();
  await page.getByTestId("overlay-Risk").click();
  await page.getByTestId("chip-High").click();
  const before = await box(card);
  await page.getByTestId("filter-hide").click();
  await expect(page.getByTestId("node-security-component")).toHaveCount(0);
  await expect(card).toBeVisible();
  const after = await box(card);
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
});

test.describe("read-only", () => {
  test.use({ readOnly: true });

  const text = (page: Page) => page.locator("body").innerText();

  test("no sentence tells a reader to use what they do not have", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("node-mobile-app").click();
    await page.getByTestId("node-web-application").click({ modifiers: ["Shift"] });
    await expect(page.getByTestId("multi-panel")).toContainText("Click empty canvas to clear the selection.");
    expect(await text(page)).not.toContain("Drag one of them");
    await openDiagram(page, "code-fraud-check-client");
    await expect(page.getByTestId("code-outside-help")).toContainText("no file is known.");
    expect(await text(page)).not.toContain("Leaves from file");
  });
});
