/** The bell's "Since you looked" section and the notices behind it (Wave 34, REC-01): new, seen, dismissed, cleared, opened, two tabs, two people. */

import type { Page } from "@playwright/test";
import { callAs, expect, openDiagram, ROLE_USERS, signIn, test, waitUntil, type Server } from "./fixtures.js";

const T1 = "comment:c-0de0000001";
const T2 = "comment:c-0de0000002";
const T3 = "comment:c-0de0000003";
const DEC = "decision:0004";
/** The demo's three threads and the one decision that needs a look: four notices on a first visit. */
const DEMO_SUBJECTS = [T1, T2, T3, DEC];

const bell = (page: Page) => page.getByTestId("notifications");
const panel = (page: Page) => page.getByTestId("notifications-panel");
const count = (page: Page) => page.getByTestId("notifications-count");
const row = (page: Page, subject: string) => page.getByTestId(`notice-${subject}`);
const rows = (page: Page) => page.locator("[data-notice-row]");

async function openBell(page: Page): Promise<void> {
  await bell(page).click();
  await expect(panel(page)).toBeVisible();
}

/** Reload and wait until the app has read the notices (the bell exists once the project is loaded; a row or the empty line shows when the list is in). */
async function reloadAndOpen(page: Page): Promise<void> {
  await page.reload();
  await page.getByTestId("breadcrumb").waitFor();
  await openBell(page);
}

async function postJson(server: Server, p: string, body: unknown): Promise<any> {
  const r = await fetch(`${server.url}api${p}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(r.status).toBe(200);
  return r.json();
}

test.describe("with the demo's threads", () => {
  test.use({ sampleNotes: true });

  test("a first visit counts every thread and the decision, lists them as New, and opening the bell clears the count for good", async ({ page }) => {
    await expect(count(page)).toHaveText("4");
    await openBell(page);
    await expect(panel(page).locator("[data-notices-head]")).toHaveText("Since you looked");
    for (const s of DEMO_SUBJECTS) {
      await expect(row(page, s)).toBeVisible();
      await expect(row(page, s).locator(".bell-new")).toHaveText("New");
    }
    await expect(row(page, T2)).toContainText("Ana Lima and Tom Becker replied to a question by Priya Shah about E-mail System");
    await expect(row(page, T2)).toContainText("· ");
    await expect(count(page)).toHaveCount(0);

    // After a reload: still no count, the rows stay, and none of them is New any more.
    await reloadAndOpen(page);
    for (const s of DEMO_SUBJECTS) await expect(row(page, s)).toBeVisible();
    await expect(panel(page).locator(".bell-new")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(count(page)).toHaveCount(0);
  });

  test("a dismissed row stays gone after a reload, and comes back as New when someone else writes in the thread", async ({ page, server }) => {
    await expect(count(page)).toHaveText("4");
    await openBell(page);
    await page.getByTestId(`notice-dismiss-${T2}`).click();
    await expect(row(page, T2)).toHaveCount(0);
    await expect(row(page, T1)).toBeVisible();

    await reloadAndOpen(page);
    await expect(row(page, T1)).toBeVisible();
    await expect(row(page, T2)).toHaveCount(0);
    await page.keyboard.press("Escape");

    await postJson(server, "/comments/c-0de0000002/replies", { text: "I checked it with support.", author: "Zed Newcomer" });
    await page.reload();
    await page.getByTestId("breadcrumb").waitFor();
    await expect(count(page)).toHaveText("1");
    await openBell(page);
    await expect(row(page, T2)).toBeVisible();
    await expect(row(page, T2).locator(".bell-new")).toHaveText("New");
    await expect(row(page, T1).locator(".bell-new")).toHaveCount(0);
    await expect(count(page)).toHaveCount(0);
  });

  test("Clear empties the section, also after a reload", async ({ page }) => {
    await expect(count(page)).toHaveText("4");
    await openBell(page);
    await expect(page.getByRole("button", { name: "Clear the list since you looked" })).toBeVisible();
    await page.getByTestId("notices-clear").click();
    await expect(rows(page)).toHaveCount(0);
    await expect(panel(page)).toContainText("Nothing new since you looked.");
    await expect(page.getByTestId("notices-clear")).toHaveCount(0);
    // The button is gone: focus goes to the section's heading, never to the page.
    await expect(panel(page).locator("[data-notices-head]")).toBeFocused();

    await reloadAndOpen(page);
    await expect(panel(page)).toContainText("Nothing new since you looked.");
    await expect(rows(page)).toHaveCount(0);
  });

  test("the record is kept per project in this browser: its key, its shape and what it holds after a dismiss", async ({ page }) => {
    await expect(count(page)).toHaveText("4");
    await openBell(page);
    await page.getByTestId(`notice-dismiss-${T1}`).click();
    const rec = await waitUntil(() =>
      page.evaluate(() => {
        const k = Object.keys(localStorage).find((x) => x.startsWith("dp.notices:"));
        return k ? { key: k, value: JSON.parse(localStorage.getItem(k)!) } : null;
      }),
    );
    expect(rec.key).toMatch(/^dp\.notices:[0-9a-f]+$/);
    expect(rec.value).toMatchObject({ v: 1 });
    expect(Object.keys(rec.value.seen).sort()).toEqual([...DEMO_SUBJECTS].sort());
    expect(Object.keys(rec.value.dismissed)).toEqual([T1]);
  });

  test("a thread row closes the panel and opens the thread", async ({ page }) => {
    await expect(count(page)).toHaveText("4");
    await openBell(page);
    await row(page, T2).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByTestId("thread-c-0de0000002")).toBeVisible();
    await expect(page.getByTestId("thread-c-0de0000002")).toContainText("Do customers get an e-mail for every payment");
  });

  /** Open the thread of the demo about E-mail System, in a window it does not fill, before the coupling figures above it are there; `arrive` lets them come. */
  async function openThreadFirst(page: Page) {
    let arrive = () => {};
    const held = new Promise<void>((resolve) => (arrive = resolve));
    await page.route("**/api/metrics", async (route) => {
      await held;
      await route.continue();
    });
    await page.setViewportSize({ width: 1440, height: 800 });
    await expect(count(page)).toHaveText("4");
    await openBell(page);
    await row(page, T2).click();
    const thread = page.getByTestId("thread-c-0de0000002");
    await expect(thread).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("coupling-ca")).toHaveCount(0);
    return { thread, arrive, top: () => thread.evaluate((e) => e.closest(".panel")!.scrollTop) };
  }

  test("a thread stays in sight when what stands above it in the panel arrives later", async ({ page }) => {
    const { thread, arrive } = await openThreadFirst(page);
    arrive();
    await expect(page.getByTestId("coupling-ca")).toHaveCount(1);
    await page.waitForTimeout(300);
    await expect(thread).toBeInViewport({ ratio: 1 });
  });

  test("a person who scrolls away from the thread is not pulled back to it", async ({ page }) => {
    const { thread, arrive, top } = await openThreadFirst(page);
    await thread.hover();
    await page.mouse.wheel(0, -5000);
    await expect.poll(top).toBe(0);
    arrive();
    await expect(page.getByTestId("coupling-ca")).toHaveCount(1);
    await page.waitForTimeout(300);
    expect(await top()).toBe(0);
  });

  test("the menus of the top bar open above the checklist card; the bar itself stays below it", async ({ page }) => {
    await expect(count(page)).toHaveText("4");
    await page.getByTestId("checklist-open").click();
    const card = page.getByTestId("checklist-card");
    const layer = () => page.getByTestId("topbar").evaluate((e) => Number(getComputedStyle(e).zIndex));
    const cardLayer = await card.evaluate((e) => Number(getComputedStyle(e).zIndex));
    expect(await layer()).toBeLessThan(cardLayer);
    for (const button of ["notifications", "export", "bmo-menu"]) {
      await page.getByTestId(button).click();
      const menu = page.getByTestId("topbar").locator(".pop-menu");
      await expect(menu).toBeVisible();
      // At every height of the menu, what is on top there is the menu.
      const hidden = await menu.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const card = document.querySelector('[data-testid="checklist-card"]')!.getBoundingClientRect();
        const out: number[] = [];
        for (let y = r.top + 4; y < r.bottom - 2; y += 8) if (!el.contains(document.elementFromPoint(r.left + r.width / 2, y))) out.push(y);
        return { out, over: r.bottom > card.top && r.right > card.left };
      });
      expect(hidden, button).toEqual({ out: [], over: true });
      await page.keyboard.press("Escape");
      if (await menu.count()) await page.getByTestId(button).click();
      await expect(menu).toHaveCount(0);
      expect(await layer()).toBeLessThan(cardLayer);
    }
  });

  test("the row of a thread about a line opens a diagram that draws the line, selects the line and shows the thread, resolved or not", async ({ page }) => {
    await expect(count(page)).toHaveText("4");
    // The first diagram does not draw the line from ATM to Mainframe Banking System.
    await expect(page).toHaveURL(/#\/d\/containers-internet-banking-system/);
    const thread = page.getByTestId("thread-c-0de0000003");
    const onLine = async () => {
      await expect(panel(page)).toHaveCount(0);
      await expect(page).toHaveURL(/#\/d\/landscape/);
      await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
      await expect(page.locator(".react-flow__edge.selected")).toHaveAttribute("data-id", "atm--mainframe-banking-system");
      await expect(page.getByTestId("edge-panel")).toContainText("Mainframe Banking System");
      await expect(thread).toBeInViewport();
      await expect(thread).toContainText("a mainframe outage does not stop them");
    };
    await openBell(page);
    await row(page, T3).click();
    await onLine();

    // The same row again, from the diagram that draws the line, with something else selected.
    await page.getByTestId("node-atm").click();
    await expect(page.getByTestId("field-name")).toHaveValue("ATM");
    await expect(thread).toHaveCount(0);
    await openBell(page);
    await row(page, T3).click();
    await onLine();

    // From a page over the diagram (it covers the bell, which the keyboard still reaches): the page closes.
    await page.getByTestId("open-decisions").click();
    await expect(page.getByTestId("decisions-page")).toBeVisible();
    await bell(page).focus();
    await page.keyboard.press("Enter");
    await row(page, T3).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("decisions-page")).toHaveCount(0);
    await onLine();
  });

  test("the list of the open diagram leads to the line of a thread elsewhere too", async ({ page }) => {
    await expect(page).toHaveURL(/#\/d\/containers-internet-banking-system/);
    await page.getByTestId("comments-filter-all").click(); // the demo's idea is resolved
    await page.getByTestId("about-c-0de0000003").click();
    await expect(page).toHaveURL(/#\/d\/landscape/);
    await expect(page.locator(".react-flow__edge.selected")).toHaveAttribute("data-id", "atm--mainframe-banking-system");
    await expect(page.getByTestId("thread-c-0de0000003")).toBeInViewport();
  });

  test("a thread is not shown later when the person stays with unsaved changes", async ({ page, server }) => {
    expect((await fetch(`${server.url}api/comments/c-0de0000002`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "resolved" }) })).status).toBe(
      200,
    );
    await page.reload();
    await page.getByTestId("breadcrumb").waitFor();
    const thread = page.getByTestId("thread-c-0de0000001");
    await thread.getByRole("button", { name: "Edit" }).click();
    await thread.locator("[data-testid^=edit-][data-testid$=-text]").fill("Not saved yet");
    await openBell(page);
    await row(page, T2).click();
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-cancel").click();
    await expect(thread).toBeVisible();
    // Later, for another reason: the object's resolved thread stays folded.
    await page.evaluate(() => (window.location.hash = "#/d/landscape"));
    await page.getByTestId("dialog-confirm").click();
    await page.getByTestId("node-e-mail-system").click();
    await expect(page.getByTestId("field-name")).toHaveValue("E-mail System");
    await expect(page.getByRole("button", { name: /Show 1 resolved/ })).toBeVisible();
    await expect(page.getByTestId("thread-c-0de0000002")).toHaveCount(0);
  });

  test("resolved threads about a diagram and an element, and one whose line was deleted, are shown too", async ({ page, server }) => {
    for (const id of ["c-0de0000001", "c-0de0000002"]) {
      const r = await fetch(`${server.url}api/comments/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "resolved" }) });
      expect(r.status).toBe(200);
    }
    expect((await fetch(`${server.url}api/relationships/atm--mainframe-banking-system`, { method: "DELETE" })).status).toBe(200);
    await page.reload();
    await page.getByTestId("breadcrumb").waitFor();
    await openBell(page);
    await row(page, T2).click();
    await expect(page.getByTestId("field-name")).toHaveValue("E-mail System");
    await expect(page.getByTestId("thread-c-0de0000002")).toBeInViewport();
    await openBell(page);
    await row(page, T1).click();
    await expect(page).toHaveURL(/#\/d\/containers-internet-banking-system/);
    await expect(page.getByTestId("thread-c-0de0000001")).toBeInViewport();
    await openBell(page);
    await row(page, T3).click();
    await expect(page.getByTestId("diagram-comments").getByTestId("thread-c-0de0000003")).toBeInViewport();
  });

  test("a decision row opens the decisions page on that decision", async ({ page }) => {
    await expect(count(page)).toHaveText("4");
    await openBell(page);
    await row(page, DEC).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByTestId("decisions-page")).toBeVisible();
    await expect(page).toHaveURL(/decisions(%2F|\/)0004/);
  });

  test("a draft that fell behind main is listed and opens that draft", async ({ page, server }) => {
    const { id } = await postJson(server, "/drafts", { title: "Plan the cache" });
    const patch = await fetch(`${server.url}api/elements/atm`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ description: "Changed in main" }) });
    expect(patch.status).toBe(200);
    await page.reload();
    await page.getByTestId("breadcrumb").waitFor();
    await expect(count(page)).toHaveText("5");
    await openBell(page);
    const draftRow = page.locator('[data-testid^="notice-draft-behind:"]');
    await expect(draftRow).toHaveCount(1);
    await expect(draftRow).toContainText('The draft "Plan the cache" is 1 change behind the main model.');
    await expect(draftRow).toHaveAttribute("data-testid", new RegExp(`^notice-draft-behind:${id}`));
    await draftRow.click();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByTestId("draft-banner")).toContainText("Draft: Plan the cache");
  });

  test("keyboard: the bell opens with Enter, Tab reaches a row, Enter opens its target, Escape closes the panel", async ({ page }) => {
    await expect(count(page)).toHaveText("4");
    await bell(page).focus();
    await page.keyboard.press("Enter");
    await expect(panel(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(bell(page)).toBeFocused();
    // Escape from a row inside the panel: the row goes with the panel, and focus goes back to the bell.
    await page.keyboard.press("Enter");
    await row(page, T1).focus();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(bell(page)).toBeFocused();

    await bell(page).focus();
    await page.keyboard.press("Enter");
    await expect(panel(page)).toBeVisible();
    // Tab moves on from the bell, through the panel, to the first row's button.
    const onRow = () => page.evaluate(() => !!document.activeElement?.hasAttribute("data-notice-row"));
    for (let i = 0; i < 6 && !(await onRow()); i++) await page.keyboard.press("Tab");
    const subject = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.noticeRow ?? null);
    expect(subject).not.toBeNull();
    await page.keyboard.press("Enter");
    await expect(panel(page)).toHaveCount(0);
    if (subject!.startsWith("decision:")) await expect(page.getByTestId("decisions-page")).toBeVisible();
    else await expect(page.getByTestId(`thread-${subject!.slice("comment:".length)}`)).toBeVisible();
  });

  test("keyboard: after a dismiss, focus is on the next row's button, then on Clear, then on the heading, never on the page", async ({ page }) => {
    await expect(count(page)).toHaveText("4");
    await openBell(page);
    const order = await rows(page).evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.noticeRow!));
    expect(order.sort()).toEqual([...DEMO_SUBJECTS].sort());
    const first = await rows(page).first().getAttribute("data-notice-row");
    const second = await rows(page).nth(1).getAttribute("data-notice-row");

    // Dismiss the first row from its button with the keyboard: the next row's button has focus.
    await page.getByTestId(`notice-dismiss-${first}`).focus();
    await page.keyboard.press("Enter");
    await expect(row(page, first!)).toHaveCount(0);
    await expect(row(page, second!)).toBeFocused();

    // Dismiss the last row: no next row, so the Clear button.
    const last = await rows(page).last().getAttribute("data-notice-row");
    await page.getByTestId(`notice-dismiss-${last}`).focus();
    await page.keyboard.press("Enter");
    await expect(row(page, last!)).toHaveCount(0);
    await expect(page.getByTestId("notices-clear")).toBeFocused();

    // Dismiss the rest, one after the other: focus stays inside the panel, and the last one leaves it on the heading.
    for (let left = await rows(page).count(); left > 0; left--) {
      const s = await rows(page).first().getAttribute("data-notice-row");
      await page.getByTestId(`notice-dismiss-${s}`).focus();
      await page.keyboard.press("Enter");
      await expect(row(page, s!)).toHaveCount(0);
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
    }
    await expect(panel(page).locator("[data-notices-head]")).toBeFocused();
  });

  test("a comment written under the typed name is not news to that person, and is to everyone else", async ({ page, server }) => {
    await page.evaluate(() => localStorage.setItem("dp.commentAuthor", "Pat Typed"));
    await postJson(server, "/comments", { kind: "comment", target: { type: "diagram", id: "landscape" }, text: "Pat's own remark", author: "Pat Typed" });
    await page.reload();
    await page.getByTestId("breadcrumb").waitFor();
    await expect(count(page)).toHaveText("4");
    await openBell(page);
    await expect(rows(page)).toHaveCount(4);
    await expect(panel(page)).not.toContainText("Pat's own remark");
    await page.keyboard.press("Escape");

    // Without the typed name the same comment is a notice (the name is what makes the difference).
    await page.evaluate(() => localStorage.removeItem("dp.commentAuthor"));
    await page.evaluate(() => localStorage.removeItem(Object.keys(localStorage).find((k) => k.startsWith("dp.notices:"))!));
    await page.reload();
    await page.getByTestId("breadcrumb").waitFor();
    await expect(count(page)).toHaveText("5");
    await openBell(page);
    await expect(panel(page)).toContainText("Pat's own remark");
  });

  test("two tabs agree: opening the bell in one clears the count in the other", async ({ page, server }) => {
    await expect(count(page)).toHaveText("4");
    const other = await page.context().newPage();
    await other.goto(server.url);
    await other.getByTestId("breadcrumb").waitFor();
    await expect(count(other)).toHaveText("4");
    await openBell(page);
    await expect(count(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await other.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(count(other)).toHaveCount(0);
    await openBell(other);
    await expect(other.locator(".bell-new")).toHaveCount(0);
    // A dismiss in the second tab leaves the first one's list too.
    await other.getByTestId(`notice-dismiss-${T3}`).click();
    await expect(other.getByTestId(`notice-${T3}`)).toHaveCount(0);
    await bell(page).click();
    await expect(row(page, T1)).toBeVisible();
    await expect(row(page, T3)).toHaveCount(0);
  });

  test("a row that goes while it has focus (another tab dismissed it) leaves focus on the section's heading, not on the page", async ({ page, server }) => {
    await expect(count(page)).toHaveText("4");
    const other = await page.context().newPage();
    await other.goto(server.url);
    await other.getByTestId("breadcrumb").waitFor();
    await openBell(page);
    await row(page, T3).focus();
    await expect(row(page, T3)).toBeFocused();
    await openBell(other);
    await other.getByTestId(`notice-dismiss-${T3}`).click();
    await expect(row(page, T3)).toHaveCount(0);
    await expect(panel(page).locator("[data-notices-head]")).toBeFocused();
  });

  test("a list that changes while focus was never in the panel leaves focus where it is (Safari leaves it on the page after a click on the bell)", async ({ page, server }) => {
    await expect(count(page)).toHaveText("4");
    const other = await page.context().newPage();
    await other.goto(server.url);
    await other.getByTestId("breadcrumb").waitFor();
    await openBell(page);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const onPage = () => page.evaluate(() => document.activeElement === document.body);
    expect(await onPage()).toBe(true);
    await openBell(other);
    await other.getByTestId(`notice-dismiss-${T3}`).click();
    await expect(row(page, T3)).toHaveCount(0);
    // Two frames: React has run its effects for the new list by then.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    expect(await onPage()).toBe(true);
    await expect(panel(page)).toBeVisible();
  });

  test("a failing notices request is quiet: no error, no section, and the bell still works", async ({ page }) => {
    await page.route("**/api/notices**", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) }));
    await page.reload();
    await page.getByTestId("breadcrumb").waitFor();
    await openBell(page);
    await expect(page.getByTestId("error")).toHaveCount(0);
    await expect(count(page)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(0);
    await expect(panel(page)).toContainText("Earlier in this tab");
    await expect(panel(page)).not.toContainText("boom");
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
  });
});

test.describe("signed in, two people", () => {
  test.use({ users: { list: ROLE_USERS } });

  test("a reply by one person in another's thread is news to the thread's author, not to the one who replied", async ({ page, server, browser }) => {
    const made = await callAs(server, "architect", "POST", "/comments", { body: { kind: "question", target: { type: "element", id: "atm" }, text: "Who owns the ATM firmware?" } });
    expect(made.status).toBe(200);
    const replied = await callAs(server, "engineer", "POST", `/comments/${made.json.id}/replies`, { body: { text: "The field team does." } });
    expect(replied.status).toBe(200);
    const subject = `comment:${made.json.id}`;

    await signIn(page, "architect");
    await openBell(page);
    await expect(row(page, subject)).toContainText('engineer replied to "Who owns the ATM firmware?"');
    await expect(row(page, subject).locator(".bell-new")).toHaveText("New");

    const ctx = await browser.newContext();
    const eng = await ctx.newPage();
    try {
      await eng.goto(server.url);
      await signIn(eng, "engineer");
      await openBell(eng);
      await expect(panel(eng).locator("[data-notices-head]")).toBeVisible();
      await expect(row(eng, subject)).toHaveCount(0);
      await expect(eng.getByTestId(`notice-${subject}`)).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });

  test("the record is kept per person: what one person dismissed is still listed for the next one on the same browser", async ({ page }) => {
    await signIn(page, "architect");
    await openBell(page);
    await page.getByTestId("notices-clear").click();
    await expect(rows(page)).toHaveCount(0);
    const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("dp.notices:")));
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/:user:architect$/);
    await page.reload();
    await page.getByTestId("breadcrumb").waitFor();
    await openBell(page);
    await expect(rows(page)).toHaveCount(0);
  });
});

test.describe("signed in, two people who may edit", () => {
  test.use({
    users: {
      list: [
        { name: "architect", role: "architect" },
        { name: "ana", role: "architect" },
      ],
    },
  });

  test("A changed your draft: the draft's author is told when someone else edits it", async ({ page, server }) => {
    const draft = await callAs(server, "architect", "POST", "/drafts", { body: { title: "Cache plan" } });
    expect(draft.status).toBe(200);
    const edit = await callAs(server, "ana", "PATCH", "/elements/atm", { body: { description: "Changed by Ana" }, draft: draft.json.id });
    expect(edit.status).toBe(200);

    await signIn(page, "architect");
    await openBell(page);
    const r = row(page, `draft-changed:${draft.json.id}`);
    await expect(r).toContainText('ana changed your draft "Cache plan".');
    await r.click();
    await expect(page.getByTestId("draft-banner")).toContainText("Draft: Cache plan");
  });
});

test("an error message and the open bell list do not cover each other, and the message can be dismissed", async ({ page }) => {
  // The first automatic layout is saved: a save that succeeds takes the error message away.
  await openDiagram(page, "landscape");
  await page.route("**/api/undo", (route) =>
    route.fulfill({ status: 422, json: { detail: "A message long enough to reach across the window and under the list of the bell, so that the two would overlap." } }),
  );
  for (const width of [1440, 1100]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(800);
    await page.keyboard.press("ControlOrMeta+z");
    const error = page.getByTestId("error");
    await expect(error).toBeVisible();
    await openBell(page);
    const list = (await panel(page).boundingBox())!;
    const message = (await error.boundingBox())!;
    expect(message.y, `at ${width}px`).toBeGreaterThanOrEqual(list.y + list.height);
    await error.getByRole("button", { name: "Dismiss" }).click();
    await expect(error).toHaveCount(0);
    await expect(panel(page)).toBeVisible();
    await bell(page).click();
  }
});
