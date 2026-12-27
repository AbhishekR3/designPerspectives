/** What has to stay readable where there is little room: buttons keep their words whole in a panel, the project's name and a sticky note's place have a line of their own, a field's error has the error colour, and in the chat the question box, the list of objects and a hidden value's tick box can be seen. */

import type { Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { clickEmptyCanvas, expect, node, openAdvanced, openDiagram, sizeTo, test } from "./fixtures.js";
import { ask, card, input, openChat, useWindow } from "./bmoTurnsHelpers.js";

const KEY = "containers-internet-banking-system";

/** The buttons of the panel whose word stands on two lines, and what runs out of the panel on the right. */
const misfits = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const body of document.querySelectorAll<HTMLElement>(".panel-body")) {
      const right = body.getBoundingClientRect().right;
      for (const b of body.querySelectorAll<HTMLElement>("button:not(.link, .chip)")) {
        const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
        for (let t = walk.nextNode() as Text | null; t; t = walk.nextNode() as Text | null) {
          for (const word of t.data.matchAll(/\S+/g)) {
            const r = document.createRange();
            r.setStart(t, word.index);
            r.setEnd(t, word.index + word[0].length);
            if (new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top))).size > 1) out.push(`broken: ${b.textContent}`);
          }
        }
      }
      for (const e of body.querySelectorAll<HTMLElement>("button, input, select, textarea")) if (e.getBoundingClientRect().right > right + 1) out.push(`outside: ${e.dataset.testid ?? e.textContent}`);
    }
    return out;
  });

for (const [width, panel] of [
  [1280, null],
  [1500, null],
  [1920, null],
  [1500, 240], // the narrowest the panel can be
] as const) {
  test(`buttons keep their words whole at ${width} px, ${panel === null ? "the panel as wide as it comes" : `the panel at ${panel} px`}`, async ({ page }) => {
    if (panel !== null) await page.evaluate((w) => window.localStorage.setItem("dp.rightWidth", String(w)), panel);
    await sizeTo(page, width, 950);
    await page.reload();
    await openDiagram(page, "components-payments-service");
    await node(page, "payments-controller").click();
    await expect(page.getByTestId("key-code-file-pin")).toBeVisible();
    await page.evaluate(() => document.querySelectorAll<HTMLElement>(".panel-body .p-section-head[aria-expanded=false]").forEach((h) => h.click()));
    await expect(page.getByTestId("characteristics")).toBeVisible();
    expect(await misfits(page)).toEqual([]);
    // One line, beside its field: the field gives way, not the button.
    for (const id of ["key-code-file-pin", "code-browse", "key-code-search-run"]) expect((await page.getByTestId(id).boundingBox())!.height, id).toBeLessThan(32);
  });
}

test("the project's name stands on a line of its own under Home", async ({ page }) => {
  const name = page.getByTestId("ws-name");
  await expect(name).toHaveJSProperty("tagName", "BUTTON"); // the person may rename it
  const home = (await page.getByTestId("go-home").boundingBox())!;
  expect((await name.boundingBox())!.y).toBeGreaterThanOrEqual(home.y + home.height - 1);
});

test("a sticky note's row: the text without Markdown marks, and its place on the next line", async ({ page, server }) => {
  const r = await fetch(`${server.url}api/diagrams/${KEY}/stickies`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "**Rate limits** live at the gateway.", x: 10, y: 10, on: "mobile-app" }),
  });
  const { id } = await r.json();
  await openDiagram(page, KEY);
  await clickEmptyCanvas(page);
  const row = page.getByTestId(`sticky-row-${id}`);
  const text = row.getByText("Rate limits live at the gateway.", { exact: true });
  const place = row.getByText("stuck to Mobile App", { exact: true });
  await expect(text).toBeVisible();
  const t = (await text.boundingBox())!;
  expect((await place.boundingBox())!.y).toBeGreaterThanOrEqual(t.y + t.height - 1);
  await expect(row.getByRole("button", { name: "Edit" })).toHaveAccessibleName("Edit the sticky note: Rate limits live at the gateway.");
});

test("a refused field says so in the error colour", async ({ page }) => {
  await openDiagram(page, "landscape");
  await page.evaluate(() => (window.location.hash = "#/d/landscape?p=import"));
  await openAdvanced(page);
  await page.getByTestId("intake-must-not-open").fill("../secret");
  await page.getByTestId("intake-save").click();
  const error = page.getByTestId("intake-error-must-not-open");
  await expect(error).toBeVisible();
  const [is, danger, muted] = await error.evaluate((e) => {
    const probe = document.body.appendChild(document.createElement("i"));
    const colour = (v: string) => ((probe.style.color = `var(${v})`), getComputedStyle(probe).color);
    const all = [getComputedStyle(e).color, colour("--danger"), colour("--muted")];
    probe.remove();
    return all;
  });
  expect(is).toBe(danger);
  expect(is).not.toBe(muted);
});

test.describe("the chat", () => {
  test.use({ bmoFake: { answers: { ask: citedAnswer([{ text: "It holds the bank's systems.", cites: [{ kind: "model", ref: "internet-banking-system" }] }]) } } });

  for (const height of [720, 560]) {
    test(`the question box stays in view under the preview card in a window ${height} px high`, async ({ page }) => {
      await sizeTo(page, 1280, height);
      await openChat(page);
      await ask(page, "How does this diagram work?");
      await expect(input(page)).toBeFocused();
      await expect(input(page)).toBeInViewport({ ratio: 1 });
      const chat = (await page.getByTestId("bmo-chat").boundingBox())!;
      const box = (await input(page).boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(chat.y + chat.height);
      // The card scrolls by itself: its last button can be reached.
      await page.getByTestId("bmo-chat-discard").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("bmo-chat-discard")).toBeInViewport();
      await expect(input(page)).toBeInViewport({ ratio: 1 });
    });
  }

  test("many objects in one question do not push the box out of view", async ({ page, server }) => {
    const { elements } = (await (await fetch(`${server.url}api/state`)).json()) as { elements: { name: string; kind: string }[] };
    const names = [...new Set(elements.filter((e) => ["person", "softwareSystem", "container", "component"].includes(e.kind)).map((e) => e.name))].slice(0, 45);
    await sizeTo(page, 1280, 720);
    await openChat(page);
    await input(page).fill(names.map((n) => `[${n}]`).join(" "));
    await expect(page.getByTestId("bmo-chat-chips").getByRole("button")).toHaveCount(names.length);
    const chat = (await page.getByTestId("bmo-chat").boundingBox())!;
    const box = (await input(page).boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(chat.y + chat.height);
  });

  test("the object a question refers to can be read under the preview card, in a low window too", async ({ page }) => {
    for (const height of [720, 560]) {
      await sizeTo(page, 1280, height);
      if (height === 720) await openChat(page);
      if (height === 720) await ask(page, "What calls [API Application]?");
      await expect(card(page)).toBeVisible();
      const row = (await page.getByTestId("bmo-chat-chips").boundingBox())!;
      const chip = (await page.getByTestId("bmo-chat-chip-api-application").boundingBox())!;
      expect(row.height).toBeGreaterThanOrEqual(chip.height);
      expect(chip.height).toBeGreaterThanOrEqual(20);
      const chat = (await page.getByTestId("bmo-chat").boundingBox())!;
      const box = (await input(page).boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(chat.y + chat.height);
    }
  });

  test("the list of objects after [ can be seen and clicked", async ({ page }) => {
    await openChat(page);
    await input(page).pressSequentially("What does [Internet Banki");
    const first = page.getByTestId("bmo-mention-internet-banking-system");
    // Not only laid out: what stands at its place on the screen is the row itself.
    await expect.poll(() => first.evaluate((e) => ((r) => e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))(e.getBoundingClientRect()))).toBe(true);
    await first.click();
    await expect(input(page)).toHaveValue("What does [Internet Banking System] ");
  });

  test("the reason for planning turns begins with a capital letter", async ({ page, server }) => {
    useWindow(server, 6144);
    await openChat(page);
    await ask(page, "How does this diagram work?");
    await expect(page.getByTestId("bmo-turns-needed")).toHaveText("It does not fit in one turn. Plan the turns: each one is shown before it is sent.");
  });
});

test.describe("the chat, with a value hidden in an attached file", () => {
  test.use({ bmoFake: { answers: { ask: "x" } }, sampleNotes: true });

  test("the tick box of the value can be seen, and the file's long name stays in the card", async ({ page }) => {
    await openChat(page);
    await ask(page, "How does this diagram work?");
    const tick = page.getByTestId("bmo-send-as-is").first();
    await tick.scrollIntoViewIfNeeded();
    const box = (await tick.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(12);
    const outer = (await card(page).boundingBox())!;
    const text = (await page.getByTestId("bmo-masked-item").first().locator("code").boundingBox())!;
    expect(text.x + text.width).toBeLessThanOrEqual(outer.x + outer.width);
    expect(await card(page).evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  });
});

test("another object or flow step in the details panel: its name is in view; a change of the same object leaves the panel where it is", async ({ page }) => {
  const panel = page.getByTestId("panel");
  const top = () => panel.evaluate((e) => e.scrollTop);
  const scrollDown = async () => {
    await panel.evaluate((e) => e.scrollTo(0, 500));
    expect(await top()).toBe(500);
  };
  await openDiagram(page, KEY);
  await node(page, "payments-service").click();
  await expect(page.getByTestId("field-name")).toHaveValue("Payments Service");
  await scrollDown();
  // A change of the same object: the panel stays.
  await page.getByTestId("palette").hover();
  await page.evaluate(() => fetch("/api/elements/payments-service", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ owner: "Payments team" }) }));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("field-owner")).toHaveValue("Payments team");
  expect(await top()).toBe(500);
  // Another object: its name is in view.
  await node(page, "session-cache").click();
  await expect(page.getByTestId("field-name")).toHaveValue("Session Cache");
  await expect(page.getByTestId("field-name")).toBeInViewport();
  expect(await top()).toBe(0);
  // The next step of a flow: what it says stands at the top.
  await openDiagram(page, "flow-make-a-payment");
  await page.getByTestId("step-next").click();
  await expect(page.getByTestId("step-counter")).toHaveValue("0");
  await scrollDown();
  await page.getByTestId("step-next").click();
  await expect.poll(top).toBe(0);
  // A step chosen in the panel's own list: the list, and the focus in it, stay where they are.
  const other = page.getByTestId("flow-steps").getByTitle("Show this step").nth(4);
  await other.focus();
  const at = await top();
  expect(at).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("step-counter")).toHaveValue("4");
  await expect(other).toBeInViewport();
  expect(Math.abs((await top()) - at)).toBeLessThan(60); // its fields open below it
});
