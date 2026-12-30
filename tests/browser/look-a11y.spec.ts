/** The new look by keyboard, in Safari's ways and in forced colours: where the focus goes in the decisions, the drafts, the History page and the help card, what says that it is chosen, and what may cover what. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import type { Locator, Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { contrast } from "../../ui/src/colours.js";
import { expect, node, openDiagram, openPart, test } from "./fixtures.js";
import { hexOf, listen } from "./saidHelpers.js";

const CONTAINERS = "containers-internet-banking-system";
const PROPOSED = "0004";

async function openDecision(page: Page, id: string): Promise<void> {
  await page.getByTestId("breadcrumb").waitFor();
  await page.evaluate((n) => (window.location.hash = `#/d/landscape?p=decisions/${n}`), id);
  await expect(page.locator(".dec-title")).toBeVisible();
}

/** From here on a pressed button takes no focus, and what had it loses it, as in Safari. A page that keeps the press for itself keeps the focus there too. */
const asInSafari = (page: Page) =>
  page.evaluate(() =>
    window.addEventListener("mousedown", (e) => {
      if (e.defaultPrevented || !(e.target instanceof Element) || !e.target.closest("button")) return;
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur();
    }),
  );

/** The control has the focus and stands in the window. */
async function focusedInSight(control: Locator): Promise<void> {
  await expect(control).toBeFocused();
  await expect(control).toBeInViewport({ ratio: 1 });
}

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Ana", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: dir, stdio: "ignore" });
function repository(dir: string): void {
  git(dir, "init", "-q", "-b", "main", "--template=");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "first");
}

// ---------------------------------------------------------------- menus

test("a status is chosen with the mouse where a pressed button takes no focus, as in Safari", async ({ page }) => {
  await openDecision(page, PROPOSED);
  await asInSafari(page);
  const button = page.getByTestId("decision-status");
  await button.click();
  await expect(page.getByTestId("decision-status-menu")).toBeVisible();
  await button.click();
  await expect(page.getByTestId("decision-status-menu")).toHaveCount(0);
  await expect(button).toBeFocused();
  await button.click();
  await page.getByTestId("decision-status-accepted").click();
  await expect(button).toContainText("Accepted");
  await expect(button).toBeFocused();
});

test("the menu of a draft works with the mouse there too, and its dialogs give the focus back to its button", async ({ page, server }) => {
  const made = await fetch(`${server.url}api/drafts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Second" }) });
  expect(made.ok).toBe(true);
  await page.reload();
  const button = page.getByTestId("draft-menu-second");
  await button.waitFor();
  await asInSafari(page);
  await button.click();
  await button.click();
  await expect(page.getByTestId("draft-menu-popup-second")).toHaveCount(0);
  await expect(button).toBeFocused();
  for (const row of ["draft-rename", "draft-edit-description", "draft-discard"]) {
    await button.click();
    await page.getByTestId(row).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button, row).toBeFocused();
  }
});

// ---------------------------------------------------------------- the decisions

test("Cancel of a new decision gives the focus back to the button that opened it, also after a question about its title", async ({ page }) => {
  await openDecision(page, PROPOSED);
  const button = page.getByTestId("decision-new");
  for (const title of ["", "Move the reports"]) {
    await button.focus();
    await page.keyboard.press("Enter");
    if (title) await page.getByTestId("decision-new-title").fill(title);
    await page.getByTestId("decision-new-cancel").press("Enter");
    if (title) await page.getByTestId("dialog-confirm").press("Enter");
    await expect(page.getByTestId("decision-new-form")).toHaveCount(0);
    await expect(button).toBeFocused();
  }
});

test("the list of decisions says which filter is on and which decision is open", async ({ page }) => {
  await openDecision(page, PROPOSED);
  await expect(page.getByTestId(`decision-${PROPOSED}`)).toHaveAttribute("aria-current", "true");
  await expect(page.locator('.dec-item[aria-current="true"]')).toHaveCount(1);
  await expect(page.getByTestId("filter-accepted")).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("filter-accepted").click();
  await expect(page.getByTestId("filter-accepted")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('.dec-chips [aria-pressed="true"]')).toHaveCount(1);
  await page.getByTestId("filter-attention").click();
  await expect(page.getByTestId("filter-attention")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('.dec-chips [aria-pressed="true"]')).toHaveCount(1);
});

test("an assumption that was added leaves the focus in its field, where the next one is typed", async ({ page }) => {
  await openDecision(page, PROPOSED);
  await openPart(page, "assumptions");
  const field = page.getByTestId("decision-assumption-new");
  await field.fill("Traffic doubles in a year");
  await page.getByTestId("decision-assumption-new-add").press("Enter");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
});

test("a link that is moved takes the focus with it, and each row of links and alternatives says which one it is", async ({ page }) => {
  await openDecision(page, PROPOSED);
  await openPart(page, "links");
  const title = (i: number) => page.getByTestId(`decision-link-${i}-title`);
  await title(0).fill("First");
  for (const [i, name] of [
    [1, "Second"],
    [2, "Third"],
  ] as const) {
    await page.getByTestId("decision-link-add").click();
    await title(i).fill(name);
  }
  await expect(page.getByRole("group", { name: "Link 1: First" })).toBeVisible();
  await page.getByTestId("decision-link-0-down").press("Enter");
  await expect(title(1)).toHaveValue("First");
  await expect(page.getByTestId("decision-link-1-down")).toBeFocused();
  // At the end of the list the pressed button is off: the other one has the focus.
  await page.keyboard.press("Enter");
  await expect(title(2)).toHaveValue("First");
  await expect(page.getByTestId("decision-link-2-up")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(title(1)).toHaveValue("First");
  await expect(page.getByTestId("decision-link-1-up")).toBeFocused();
  await expect(page.getByRole("group", { name: "Link 2: First" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("dialog-confirm").click();
  await openPart(page, "alternatives");
  await expect(page.getByRole("group", { name: "Alternative 1: Keep the current provider" })).toBeVisible();
});

test("the lists of the decisions, the history and the help are lists in Safari too, which takes one without bullets for none", async ({ page, server }) => {
  repository(server.root);
  await openDecision(page, "0003"); // one with triggers
  await expect(page.locator(".dec-history li").first()).toBeVisible();
  await expect(page.locator(".dec-triggers li").first()).toBeVisible();
  for (const list of await page.locator(".dec-items, .dec-history ul, .dec-triggers").all()) await expect(list).toHaveAttribute("role", "list");
  await page.goto(`${server.url}#/history`);
  await expect(page.locator(".hist-says").first()).toBeVisible();
  for (const list of await page.locator(".hist, .hist-says").all()) await expect(list).toHaveAttribute("role", "list");
  await page.getByTestId("help").click();
  await expect(page.locator(".help-entries")).toHaveAttribute("role", "list");
  await page.getByTestId("help-entry-licences").click();
  await expect(page.locator(".help-entries")).toHaveAttribute("role", "list");
  await page.getByTestId("help-back").click();
  await page.getByTestId("help-entry-report").click();
  await expect(page.getByTestId("help-report-lines")).toHaveAttribute("role", "list");
});

// ---------------------------------------------------------------- the History page

test("the rest of a long list opens and closes with the keyboard, and its button stays in sight", async ({ page, server }) => {
  repository(server.root);
  await page.goto(`${server.url}#/history`);
  const rest = page.locator('[data-testid^="history-rest-"]').first();
  await rest.press("Enter");
  await expect(rest).toHaveText("Show fewer");
  await focusedInSight(rest);
  await rest.press("Enter");
  await expect(rest).toHaveText(/^\d+ more$/);
  await focusedInSight(rest);
  // The name of a box in a sentence is a link, and only its line says so.
  const line = await page
    .locator(".hist-says a")
    .first()
    .evaluate((a) => ({ line: getComputedStyle(a).textDecorationColor, ground: getComputedStyle(a.closest(".hist-item")!).backgroundColor }));
  expect(contrast(hexOf(line.line), hexOf(line.ground))!).toBeGreaterThanOrEqual(3);
});

test("so does the history of a decision, in a low window", async ({ page, server }) => {
  repository(server.root);
  const folder = path.join(server.root, "architecture", "decisions");
  const file = path.join(
    folder,
    fs.readdirSync(folder).find((f) => f.startsWith("0001"))!,
  );
  for (let i = 0; i < 18; i++) {
    fs.appendFileSync(file, `\nNote ${i}.\n`);
    git(server.root, "commit", "-q", "-am", `note ${i}`);
  }
  await page.setViewportSize({ width: 1440, height: 520 });
  await openDecision(page, "0001");
  const more = page.getByTestId("decision-history-more");
  await more.press("Enter");
  await expect(more).toHaveText("Show fewer");
  await focusedInSight(more);
});

// ---------------------------------------------------------------- the diagram

test("a box and a line are called by the names a person knows, and not by their IDs", async ({ page }) => {
  await openDiagram(page, CONTAINERS);
  await expect(page.getByRole("group", { name: "Web Application", exact: true })).toHaveCount(1);
  const lines = await page.locator(".react-flow__edge").evaluateAll((all) => all.map((e) => e.getAttribute("aria-label")));
  expect(lines).toContain("Line from Web Application to Single-Page Application: Delivers to the customer's web browser");
  expect(lines.filter((l) => !/^Line from .+ to .+/.test(l ?? ""))).toEqual([]);
});

test("Delete in the help card is not about the selected box, and outside it is", async ({ page }) => {
  await openDiagram(page, CONTAINERS);
  await node(page, "web-application").click();
  await page.getByTestId("help").click();
  await page.getByTestId("help-entry-licences").focus();
  await page.keyboard.press("Delete");
  await page.waitForTimeout(300);
  await expect(page.getByTestId("dialog")).toHaveCount(0);
  await page.getByTestId("help").focus();
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("dialog")).toContainText("Web Application");
});

// ---------------------------------------------------------------- the help card

test("the arrow keys scroll the help card and leave the selected box where it is", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 560 });
  await openDiagram(page, "landscape");
  const box = page.getByTestId("rf__node-e-mail-system");
  await node(page, "e-mail-system").click();
  const place = await box.evaluate((e) => (e as HTMLElement).style.transform);
  await page.getByTestId("help").click();
  await page.getByTestId("help-entry-keys").press("Enter");
  await expect(page.getByRole("heading", { name: "Keys" })).toBeFocused();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
  await expect.poll(() => page.getByTestId("help-card").evaluate((c) => c.scrollTop)).toBeGreaterThan(0);
  expect(await box.evaluate((e) => (e as HTMLElement).style.transform)).toBe(place);
});

test("the search of the help says how many results it has, and when there are none", async ({ page }) => {
  await openDiagram(page, "landscape");
  await page.getByTestId("help").click();
  const said = await listen(page);
  await page.getByTestId("help-search").fill("lens");
  await expect(page.getByTestId("help-result-0")).toBeVisible();
  const found = await page.locator('[data-testid^="help-result-"]:not([data-testid="help-result-text"])').count();
  await expect.poll(said).toEqual([`${found} results`]);
  await page.getByTestId("help-search").fill("zzqqx");
  await expect.poll(said).toEqual(["Nothing in the help matches."]);
});

// ---------------------------------------------------------------- colours that the system sets, less motion, and what the pointer is on

test("in forced colours a chosen filter, the open decision and a note with the focus are seen", async ({ page, server }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await openDecision(page, PROPOSED);
  /** The line around it, as drawn: none, or its width when its colour can be seen. */
  const line = (l: Locator) =>
    l.evaluate((e) => {
      const s = getComputedStyle(e);
      return s.outlineStyle === "none" || s.outlineColor === "rgba(0, 0, 0, 0)" ? "none" : s.outlineWidth;
    });
  await page.getByTestId("filter-proposed").click();
  await page.getByTestId("decisions-search").focus();
  expect(await line(page.getByTestId("filter-proposed"))).toBe("2px");
  expect(await line(page.getByTestId("filter-accepted"))).toBe("none");
  expect(await line(page.getByTestId(`decision-${PROPOSED}`))).toBe("2px");
  // With the colours of the app nothing of it is seen.
  await page.emulateMedia({ forcedColors: "none" });
  expect(await line(page.getByTestId("filter-proposed"))).toBe("none");
  await page.emulateMedia({ forcedColors: "active" });

  const made = await fetch(`${server.url}api/diagrams/landscape/stickies`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Look here", x: 40, y: 40 }),
  });
  expect(made.ok).toBe(true);
  await page.goto("about:blank");
  await page.goto(`${server.url}#/d/landscape`);
  const sticky = page.locator(".canvas-sticky").first();
  await sticky.focus();
  const ring = await sticky.evaluate((e) => ({ style: getComputedStyle(e).outlineStyle, width: getComputedStyle(e).outlineWidth, shadow: getComputedStyle(e).boxShadow }));
  expect(ring).toEqual({ style: "solid", width: "2px", shadow: "none" });
});

test("the button of a chosen overlay keeps its look under the pointer, where the hover's ground would make its text too faint", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openDiagram(page, CONTAINERS);
  await page.getByTestId("dock-tags").click();
  const chosen = page.getByTestId("overlay-Tier");
  await chosen.click();
  for (const button of [chosen, page.getByTestId("dock-tags")]) {
    await button.hover();
    const seen = await button.evaluate((e) => ({ text: getComputedStyle(e).color, ground: getComputedStyle(e).backgroundColor }));
    expect(contrast(hexOf(seen.text), hexOf(seen.ground))!).toBeGreaterThanOrEqual(4.5);
  }
});

// ---------------------------------------------------------------- the pages of a hub

test("in a narrow window the bell and the help cover no link of the rail, and the History page says which project is chosen", async ({ page }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-look-hub-"));
  copyDemoHub(root);
  const { app } = createHubApp(root, { keys: fixedKey("e2e-test-key") });
  const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
  });
  try {
    await page.goto(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/#/history`);
    await expect(page.getByTestId("history-page")).toBeVisible();
    for (const width of [820, 720, 420]) {
      await page.setViewportSize({ width, height: 800 });
      await expect
        .poll(() =>
          page.evaluate(() => {
            const corner = [...document.querySelectorAll(".hub-bell > *")].map((e) => e.getBoundingClientRect());
            return [...document.querySelectorAll<HTMLElement>(".hub-rail a, .hub-rail button")]
              .filter((e) => {
                const r = e.getBoundingClientRect();
                return r.width > 0 && corner.some((c) => c.left < r.right && c.right > r.left && c.top < r.bottom && c.bottom > r.top);
              })
              .map((e) => e.innerText);
          }),
        )
        .toEqual([]);
    }
    const chosen = page.getByRole("group", { name: "Project" }).locator('[aria-pressed="true"]');
    await expect(chosen).toHaveText("Every project");
    await page.getByTestId("history-filter-payments").click();
    await expect(chosen).toHaveText("Payments");
  } finally {
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a note that is asked for from the list is there at once for somebody who wants less motion", async ({ page, server }) => {
  const made = await fetch(`${server.url}api/diagrams/landscape/stickies`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Look here", x: -900, y: -700 }),
  });
  expect(made.ok).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await openDiagram(page, "landscape");
  const before = await page.locator(".react-flow__viewport").evaluate((v) => (v as HTMLElement).style.transform);
  /** Where the diagram stands in each frame, from the press on. */
  const places = await page.evaluate(async () => {
    const view = document.querySelector<HTMLElement>(".react-flow__viewport")!;
    document.querySelector<HTMLElement>('.sticky-list [data-testid^="sticky-row-"] button')!.click();
    const seen = new Set<string>();
    const end = performance.now() + 500;
    while (performance.now() < end) {
      await new Promise((r) => requestAnimationFrame(r));
      seen.add(view.style.transform);
    }
    return [...seen];
  });
  expect(places.filter((p) => p !== before)).toHaveLength(1);
});
