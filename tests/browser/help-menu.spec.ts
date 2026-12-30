/** The help menu (Wave 38c): its entries in a project, on a hub's pages and in an export; the way in and back by keyboard with the focus after each step; the tour, what is new and the report of a problem; and that nothing in it names what a person cannot see. */

import fs from "node:fs";
import { mergeTests, type Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { version } from "../../src/core/project.js";
import { REPOSITORY } from "../../src/shared/repository.js";
import { callAs, expect, openDiagram, sizeTo, test as served } from "./fixtures.js";
import { openSite, test as exported, watch } from "./exportSite.js";
import { HIDDEN, makePartner, openAs, PEOPLE, tagHidden } from "./hidingHelpers.js";
import { openHubPage, test as inHub } from "./hubFixture.js";

const test = mergeTests(served, exported, inHub);

const card = (page: Page) => page.getByTestId("help-card");
const button = (page: Page) => page.getByTestId("help");
const entry = (page: Page, id: string) => page.getByTestId(`help-entry-${id}`);
const heading = (page: Page) => card(page).getByRole("heading", { level: 2 });
const entries = (page: Page) => card(page).locator('[data-testid^="help-entry-"]');
const ids = async (page: Page) => (await entries(page).evaluateAll((all) => all.map((e) => e.getAttribute("data-testid")!.slice("help-entry-".length)))) as string[];

/** By keyboard alone: opens each entry, sees where the focus is, and goes back once with Escape and once with the button. */
async function walk(page: Page): Promise<void> {
  for (const id of await ids(page)) {
    const label = await entry(page, id).locator("strong").innerText();
    await entry(page, id).focus();
    await page.keyboard.press("Enter");
    await expect(heading(page), id).toBeFocused();
    await expect(heading(page), id).toHaveText(label);
    await expect(entries(page), id).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(entry(page, id)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(heading(page), id).toBeFocused();
    // The way back stands before the heading.
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByTestId("help-back")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(entry(page, id)).toBeFocused();
  }
}

test.describe("in a project", () => {
  test("the first screen has the search, six entries and the version of dp, and each entry and each licence is reached and left by keyboard", async ({ page }) => {
    await openDiagram(page, "landscape");
    await button(page).press("Enter");
    await expect(card(page)).toBeVisible();
    await expect(button(page)).toHaveAttribute("aria-expanded", "true");
    expect(await ids(page)).toEqual(["work", "tour", "keys", "news", "licences", "report"]);
    await expect(page.getByTestId("help-search")).toBeVisible();
    await expect(page.getByTestId("help-version")).toHaveText(`dp ${version()}`);
    await expect(entry(page, "news")).toContainText(`What is new in ${version()}`);
    await walk(page);

    // Two steps down, and one Escape for each step up.
    await entry(page, "licences").press("Enter");
    const licence = page.getByTestId("help-licences").getByRole("button", { name: /^Inter/ });
    await licence.press("Enter");
    await expect(heading(page)).toHaveText("Inter (the font)");
    await expect(heading(page)).toBeFocused();
    await expect(page.getByTestId("help-licence-text")).toContainText("SIL OPEN FONT LICENSE");
    await page.keyboard.press("Escape");
    await expect(licence).toBeFocused();
    await expect(heading(page)).toHaveText("Licences");
    // The logos: whose they are, and where an owner says that one should go.
    await page
      .getByTestId("help-licences")
      .getByRole("button", { name: /^The logos of technologies/ })
      .press("Enter");
    await expect(page.getByTestId("help-licence-text")).toContainText("All product names, logos and brands belong to their owners.");
    await expect(card(page).getByRole("link", { name: "Open an issue" })).toHaveAttribute("href", "https://github.com/AbhishekR3/designPerspectives/issues");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(entry(page, "licences")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(card(page)).toHaveCount(0);
    await expect(button(page)).toBeFocused();
    await expect(button(page)).toHaveAttribute("aria-expanded", "false");
  });

  test("typing hides the entries, and they are back when the field is empty", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.keyboard.press("?");
    await page.getByTestId("help-search").fill("undo");
    await expect(page.getByTestId("help-result-0")).toBeVisible();
    await expect(entries(page)).toHaveCount(0);
    await page.getByTestId("help-search").fill("");
    await expect(entries(page)).toHaveCount(6);
    await expect(page.getByTestId("help-result-0")).toHaveCount(0);
  });

  test("the key ? opens and closes it, also inside an entry, gives the focus back, and is a letter in a field", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.keyboard.press("?");
    const search = page.getByTestId("help-search");
    await search.focus();
    await search.press("?");
    await expect(search).toHaveValue("?");
    await expect(card(page)).toBeVisible();
    await search.fill("");
    await entry(page, "keys").press("Enter");
    await expect(heading(page)).toBeFocused();
    await page.keyboard.press("?");
    await expect(card(page)).toHaveCount(0);
    await expect(button(page)).toBeFocused();
    // It starts at its first screen again.
    await page.keyboard.press("?");
    await expect(entries(page)).toHaveCount(6);
  });

  test("while the focus is elsewhere on the page Escape goes back too, one step at a time, and the focus stays where it is", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.keyboard.press("?");
    await entry(page, "licences").click();
    await page.getByTestId("help-licences").getByRole("button").first().click();
    const elsewhere = page.getByTestId("open-decisions");
    await elsewhere.focus();
    await page.keyboard.press("Escape");
    await expect(heading(page)).toHaveText("Licences");
    await expect(elsewhere).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(entries(page)).toHaveCount(6);
    await expect(elsewhere).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(card(page)).toHaveCount(0);
    await expect(elsewhere).toBeFocused();
  });

  test.describe("asked for from elsewhere", () => {
    test.use({ bmoFake: { answers: { help: citedAnswer([{ text: "Install it with npm.", cites: [{ kind: "doc", ref: "docs/user-guide.md#install" }] }]) } } });
    test("a chip of BMO's or a row of the search that names a part of the help opens the card on a search for it, also over an entry that is open, and again after another search", async ({
      page,
    }) => {
      await openDiagram(page, "landscape");
      const search = page.getByTestId("help-search");
      const isAsked = async (words: string | RegExp) => {
        await expect(search).toHaveValue(words);
        await expect(heading(page)).toHaveCount(0);
        await expect(page.getByTestId("help-result-0")).toBeVisible();
      };
      const openEntry = async () => {
        await search.fill("");
        await entry(page, "licences").click();
        await page.getByTestId("help-licences").getByRole("button").first().click();
        await expect(page.getByTestId("help-licence-text")).toBeVisible();
      };
      await page.keyboard.press("?");
      await openEntry();
      const askBmo = async () => {
        await page.getByTestId("bmo-menu").click();
        await page.getByTestId("bmo-ask").click();
        await page.getByTestId("bmo-chat-input").fill("How do I install dp?");
        await page.getByTestId("bmo-ask-dp").click();
        await page.getByTestId("bmo-send").click();
        await page.locator('[data-testid="bmo-cite"][data-cite-to="doc"]').first().click();
        await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
        await page.getByRole("button", { name: "Close the chat" }).dispatchEvent("click"); // the card may stand over it
      };
      await askBmo();
      await isAsked("Install");
      // The same words once more, after an entry and after another search.
      await openEntry();
      await askBmo();
      await isAsked("Install");
      await search.fill("sticky");
      await askBmo();
      await isAsked("Install");

      await openEntry();
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type("apply a draft");
      await page.getByTestId("search-group-help").getByRole("option").first().click();
      await isAsked(/apply|draft/i);
      // Opened with its button it is empty: the search was for that one time.
      await button(page).click();
      await button(page).click();
      await expect(search).toHaveValue("");
      await expect(entries(page)).toHaveCount(6);
    });
  });

  /** How many of 9 points of the card have something else in front of them. */
  const covered = (page: Page): Promise<number> =>
    card(page).evaluate((c) => {
      const r = c.getBoundingClientRect();
      const at = [0.1, 0.5, 0.9].flatMap((x) => [0.1, 0.5, 0.9].map((y) => document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)));
      return at.filter((e) => !c.contains(e)).length;
    });

  test("the card is in sight whatever else stands at that side of the diagram: the checklist, and the chat with BMO", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.keyboard.press("l");
    await expect(page.getByTestId("checklist-card")).toBeVisible();
    await page.keyboard.press("?");
    expect.soft(await covered(page), "of 9 points of the card, over the checklist").toBe(0);
    await page.keyboard.press("?");
    await page.getByTestId("checklist-close").click();
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    await expect(page.getByTestId("bmo-chat-input")).toBeVisible();
    await button(page).click();
    expect.soft(await covered(page), "of 9 points of the card, over the chat").toBe(0);
  });

  test("the key on a page over the diagram never opens the card behind that page", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    for (const at of ["review", "decisions", "findings"]) {
      await page.goto(`${server.url}#/d/landscape?p=${at}`);
      await expect(page.locator(`.page h2`).first()).toBeVisible();
      await page.keyboard.press("?");
      await page.waitForTimeout(100);
      if ((await card(page).count()) === 0) continue;
      expect.soft(await covered(page), `of 9 points of the card, on ${at}`).toBe(0);
      await page.keyboard.press("?");
      await expect(card(page)).toHaveCount(0);
    }
  });

  test("over a page Escape closes the card first and the page after it, wherever the keyboard is", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    for (const at of ["review", "decisions", "findings"]) {
      await page.goto(`${server.url}#/d/landscape?p=${at}`);
      const heading = page.locator(".page h1");
      await expect(heading).toBeFocused();
      await page.keyboard.press("?");
      await expect(card(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(card(page)).toHaveCount(0);
      await expect(heading, at).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator(".page"), at).toHaveCount(0);
    }
  });

  test("over a decision it is the same with an entry of the card open and the keyboard in an open part, which keeps its text", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    await page.goto(`${server.url}#/d/landscape?p=decisions/0002`);
    await expect(page.locator(".page h1")).toBeFocused();
    await page.keyboard.press("?");
    await entry(page, "keys").press("Enter");
    await page.getByTestId("decision-change-context").press("Enter");
    const text = page.getByTestId("decision-context");
    await text.fill("Another context");
    for (const open of ["one step back", "closed"]) {
      await page.keyboard.press("Escape");
      await expect(text, open).toHaveValue("Another context");
      await expect(page.getByTestId("dialog"), open).toHaveCount(0);
      await text.focus();
    }
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator(".page")).toBeVisible();
  });

  test("over the checklist its key shows the checklist again, and the next press closes it", async ({ page }) => {
    await openDiagram(page, "landscape");
    const checklist = page.getByTestId("checklist-card");
    await page.keyboard.press("l");
    await expect(checklist).toBeVisible();
    await page.keyboard.press("?");
    await expect(card(page)).toBeVisible();
    await page.keyboard.press("l");
    await expect(card(page)).toHaveCount(0);
    await expect(checklist).toBeVisible();
    await page.keyboard.press("l");
    await expect(checklist).toHaveCount(0);
  });

  test("what is new: the version, its day and the words of the changelog; when dp does not answer it says so", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.route("**/api/help/news", (r) => r.fulfill({ status: 404, json: { detail: "This dp has no list of what is new in it." } }));
    await page.keyboard.press("?");
    await entry(page, "news").click();
    await expect(page.getByTestId("help-news-about")).toHaveText("The list could not be read: This dp has no list of what is new in it.");
    await expect(page.getByTestId("help-news")).toHaveCount(0);
    await page.unroute("**/api/help/news");
    await page.getByTestId("help-back").click();
    await entry(page, "news").click();
    await expect(page.getByTestId("help-news-about")).toHaveText(/^Version \d+\.\d+\.\d+, released on \d{4}-\d{2}-\d{2}\.$/);
    const [first] = /^### .+\n- \**([\w ]{8,})/m.exec(fs.readFileSync("docs/CHANGELOG.md", "utf-8"))!.slice(1);
    await expect(page.getByTestId("help-news")).toContainText(first!);
    await expect(page.getByTestId("help-news").getByRole("heading").first()).toHaveText(/^(Added|Fixed|Changed|Deprecated|Remove)$/);
    expect(await page.getByTestId("help-news").innerText()).not.toMatch(/^#|\*\*|\]\(/m);
  });

  test("a report of a problem: two lines are shown and filled in, nothing of the project or the page is in the address, and opening it asks no server", async ({ page }) => {
    await openDiagram(page, "containers-internet-banking-system");
    await page.getByTestId("node-api-application").click();
    await page.keyboard.press("?");
    const asked: string[] = [];
    page.on("request", (r) => asked.push(`${r.method()} ${r.url()}`));
    await entry(page, "report").click();
    const lines = page.getByTestId("help-report-lines").getByRole("listitem");
    await expect(lines).toHaveCount(2);
    const [dp, browser] = await lines.allInnerTexts();
    expect(dp).toBe(`dp ${version()}`);
    expect(browser).toMatch(/^Chrome on (macOS|Linux|Windows)$/);
    const link = page.getByTestId("help-report-link");
    const at = new URL((await link.getAttribute("href"))!);
    expect(`${at.origin}${at.pathname}`).toBe(`${REPOSITORY}/issues/new`);
    expect([...at.searchParams.keys()]).toEqual(["body"]);
    expect(
      at.searchParams
        .get("body")!
        .split("\n")
        .filter((l) => l && !l.startsWith("## ")),
    ).toEqual(["1.", dp, browser]);
    await expect(page.getByTestId("help-security-link")).toHaveAttribute("href", `${REPOSITORY}/security/advisories/new`);
    for (const of of [link, page.getByTestId("help-security-link")]) {
      await expect(of).toHaveAttribute("rel", "noreferrer");
      await expect(of).toHaveAttribute("target", "_blank");
    }
    await page.waitForTimeout(500);
    expect(asked).toEqual([]);
  });

  test("the tour in the demo: each stop opens its diagram, in the draft that is on screen too, and the card stays", async ({ page, server }) => {
    const made = await fetch(`${server.url}api/drafts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "A plan" }) });
    const { id } = (await made.json()) as { id: string };
    const stops = page.getByTestId("help-tour-stops").getByRole("link");
    for (const model of ["", `m=draft:${id}`]) {
      await page.goto(`${server.url}#/d/landscape${model ? `?${model}` : ""}`);
      await page.reload();
      await page.getByTestId("canvas").waitFor();
      await page.keyboard.press("?");
      await entry(page, "tour").click();
      await expect(stops).toHaveCount(4);
      await expect(page.getByTestId("help-tour-command")).toHaveCount(0);
      for (const [i, key] of ["landscape", "containers-internet-banking-system", "components-payments-service", "flow-make-a-payment"].entries()) {
        await stops.nth(i).press("Enter");
        await expect(page).toHaveURL(new RegExp(`#/d/${key}(\\?|$)`));
        expect(new URL(page.url()).hash.includes(`m=draft`)).toBe(model !== "");
        await expect(page.locator(".react-flow__node").first(), key).toBeVisible();
        await expect(stops).toHaveCount(4);
        await expect(page.getByTestId("diagram-gone")).toHaveCount(0);
      }
      await expect(page.getByTestId("player")).toBeVisible();
    }
  });

  test.describe("another project", () => {
    test.use({ project: "empty", contextOptions: { permissions: ["clipboard-read", "clipboard-write"] } });
    test("the tour is a command to copy, for another port than this page has", async ({ page }) => {
      await page.getByTestId("canvas").waitFor();
      await page.keyboard.press("?");
      await entry(page, "tour").click();
      await expect(page.getByTestId("help-tour-stops")).toHaveCount(0);
      const command = await page.getByTestId("help-tour-command").innerText();
      expect(command).toMatch(/^dp serve bank-demo --demo --port \d+$/);
      expect(command).not.toContain(new URL(page.url()).port);
      await page.getByTestId("help-tour-copy").click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command);
      const whole = page.getByTestId("help-tour-link");
      await expect(whole).toHaveAttribute("href", `${REPOSITORY}/blob/v${version()}/demo/README.md`);
      await expect(whole).toHaveAttribute("rel", "noreferrer");
    });
  });

  test("in a window of 1024x700 it stays in the window, scrolls inside, and the way back stays in sight", async ({ page }) => {
    await openDiagram(page, "landscape");
    await sizeTo(page, 1024, 700);
    await page.keyboard.press("?");
    for (const id of await ids(page)) {
      await entry(page, id).click();
      if (id === "news") await expect(page.getByTestId("help-news")).toBeVisible();
      const at = (await card(page).boundingBox())!;
      expect(at.y + at.height, id).toBeLessThanOrEqual(700);
      expect(at.x + at.width, id).toBeLessThanOrEqual(1024);
      expect(await card(page).evaluate((e) => e.scrollWidth - e.clientWidth), id).toBeLessThanOrEqual(0);
      await card(page).evaluate((e) => (e.scrollTop = e.scrollHeight));
      await expect(page.getByTestId("help-back"), id).toBeInViewport({ ratio: 1 });
      await page.getByTestId("help-back").click();
    }
  });
});

test.describe("a role with a Cannot see list", () => {
  test.use({ users: { list: PEOPLE } });
  test("no entry names what is hidden, no hint links to the People page, and there are no stops when one of them is gone", async ({ browser, server }) => {
    await tagHidden(server);
    // The Payments Service too, which one stop of the tour is about.
    expect((await callAs(server, "architect", "PATCH", "/elements/payments-service", { body: { tags: { Audience: "Internal" } } })).status).toBe(200);
    await makePartner(server);
    const { context, page } = await openAs(browser, server, "pat");
    await openDiagram(page, "landscape");
    await page.keyboard.press("?");
    for (const id of await ids(page)) {
      await entry(page, id).click();
      // What dp says of itself may use any word: the changelog is the same for everybody.
      if (id !== "news") for (const name of [HIDDEN.name, "Payments Service", HIDDEN.tag]) await expect(card(page), id).not.toContainText(name);
      if (id === "work") await expect(card(page).getByRole("link")).toHaveCount(0);
      if (id === "tour") {
        await expect(page.getByTestId("help-tour-stops")).toHaveCount(0);
        await expect(page.getByTestId("help-tour-command")).toBeVisible();
      }
      await page.getByTestId("help-back").click();
    }
    await context.close();
    // The architect, who sees everything, has them.
    const all = await openAs(browser, server, "architect");
    await openDiagram(all.page, "landscape");
    await all.page.keyboard.press("?");
    await entry(all.page, "work").click();
    await expect(all.page.getByTestId("help-link-hint-data-access-page")).toBeVisible();
    await all.page.getByTestId("help-back").click();
    await entry(all.page, "tour").click();
    await expect(all.page.getByTestId("help-tour-stops").getByRole("link")).toHaveCount(4);
    await all.context.close();
  });
});

test.describe("on the pages of a hub", () => {
  /** What the pages have in their head, and whether the bell or the Help button lies on it. */
  const covered = (page: Page) =>
    page.evaluate(() => {
      const bar = document.querySelector(".hub-bell")!;
      const ours = [...bar.querySelectorAll("button")].map((b) => b.getBoundingClientRect());
      return [...document.querySelectorAll<HTMLElement>(".hub-main :is(button, a[href], input, select, summary)")]
        .filter((e) => !bar.contains(e))
        .filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && ours.some((o) => r.left < o.right && o.left < r.right && r.top < o.bottom && o.top < r.bottom);
        })
        .map((e) => e.outerHTML.slice(0, 120));
    });

  test("each page has the button and the key, with the same card, and the button lies on nothing", async ({ page, hub }) => {
    for (const at of ["home", "catalog", "reference", "history", "settings/credentials"]) {
      await openHubPage(page, hub, at);
      await expect(page.locator(".hub-main h1").first()).toBeVisible();
      for (const [w, h] of [
        [1440, 900],
        [1024, 700],
        [760, 700],
      ] as const) {
        await sizeTo(page, w, h);
        expect(await covered(page), `${at} at ${w}`).toEqual([]);
      }
      await page.keyboard.press("?");
      await expect(card(page), at).toBeVisible();
      expect(await ids(page), at).toEqual(["tour", "news", "licences", "report"]);
      await expect(page.getByTestId("help-version")).toHaveText(`dp ${version()}`);
      const box = (await card(page).boundingBox())!;
      expect(box.x >= 0 && box.x + box.width <= 760 && box.y + box.height <= 700, at).toBe(true);
      await page.keyboard.press("?");
      await expect(card(page), at).toHaveCount(0);
      await button(page).click();
      await expect(card(page), at).toBeVisible();
      await button(page).click();
      await expect(card(page), at).toHaveCount(0);
    }
  });

  test("by keyboard as in a project: each step, one Escape for each, and the focus at the button in the end", async ({ page, hub }) => {
    await openHubPage(page, hub, "home");
    await button(page).press("Enter");
    await walk(page);
    await entry(page, "licences").press("Enter");
    await page.getByTestId("help-licences").getByRole("button").nth(1).press("Enter");
    await expect(page.getByTestId("help-licence-text")).toBeVisible();
    for (const left of ["Licences", null]) {
      await page.keyboard.press("Escape");
      if (left) await expect(heading(page)).toHaveText(left);
    }
    await expect(entries(page)).toHaveCount(4);
    await page.keyboard.press("Escape");
    await expect(card(page)).toHaveCount(0);
    await expect(button(page)).toBeFocused();
  });

  test("the search and what is new answer there, with no project open", async ({ page, hub }) => {
    await openHubPage(page, hub, "home");
    await page.keyboard.press("?");
    await page.getByTestId("help-search").fill("shared catalog");
    await expect(page.getByTestId("help-result-0")).toBeVisible();
    await page.getByTestId("help-search").press("Shift+?");
    await expect(card(page)).toBeVisible();
    await page.getByTestId("help-search").fill("");
    await entry(page, "news").click();
    await expect(page.getByTestId("help-news-about")).toContainText("Version ");
    await expect(page.getByTestId("help-news").getByRole("listitem").first()).toBeVisible();
    await page.getByTestId("help-back").click();
    await entry(page, "tour").click();
    await expect(page.getByTestId("help-tour-command")).not.toContainText(new URL(hub.url).port);
  });

  test("not while a dialog is open; and with a dialog or a menu open its Escape comes first", async ({ page, hub }) => {
    await openHubPage(page, hub, "home");
    await page.getByTestId("project-new").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button").first().focus();
    await page.keyboard.press("?");
    await expect(card(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // The card was there first: one Escape for the dialog, one for the card.
    await page.keyboard.press("?");
    await page.getByTestId("project-new").press("Enter");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(card(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(card(page)).toHaveCount(0);
  });

  test.describe("with a sign-in", () => {
    test.use({
      hubUsers: {
        list: [
          { name: "architect", role: "architect" },
          { name: "viewer", role: "viewer" },
        ],
      },
    });
    test("People and permissions has it too, and so has the home page of a person who may only look", async ({ page, hub }) => {
      await openHubPage(page, hub, "people", "architect");
      await expect(page.getByTestId("people-page")).toBeVisible();
      for (const [w, h] of [
        [1440, 900],
        [1024, 700],
      ] as const) {
        await sizeTo(page, w, h);
        expect(await covered(page), `people at ${w}`).toEqual([]);
      }
      await page.keyboard.press("?");
      expect(await ids(page)).toEqual(["tour", "news", "licences", "report"]);
      await page.context().clearCookies();
      await openHubPage(page, hub, "home?again", "viewer");
      await page.keyboard.press("?");
      await entry(page, "news").click();
      await expect(page.getByTestId("help-news-about")).toContainText("Version ");
    });
  });
});

test.describe("in a static export", () => {
  test("only the hints, the keys and the licences, by keyboard too; no version, no address of dp's repository but a licence's, and nothing is asked for", async ({ page, site }) => {
    await page.goto("about:blank"); // away from the server of the test
    const seen = watch(page);
    await openSite(page, site);
    await page.getByTestId("canvas").waitFor();
    // The logos of the diagram come after it, in a file of the export.
    await expect(page.locator("img.tech-logo").first()).toBeAttached();
    await button(page).press("Enter");
    expect(await ids(page)).toEqual(["work", "keys", "licences"]);
    await expect(page.getByTestId("help-search")).toHaveCount(0);
    await expect(page.getByTestId("help-version")).toHaveCount(0);
    const before = seen.seen.length;
    await walk(page);
    await entry(page, "work").press("Enter");
    await expect(card(page).getByRole("link")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await entry(page, "licences").press("Enter");
    const list = page.getByTestId("help-licences").getByRole("button");
    expect(await list.count()).toBeGreaterThan(10);
    for (const name of [/^designPerspectives/, /^elkjs/, /^Inter/, /^The logos of technologies/]) await expect(list.filter({ hasText: name })).toHaveCount(1);
    await list.filter({ hasText: /^elkjs/ }).press("Enter");
    await expect(page.getByTestId("help-licence-text")).toContainText("Eclipse Public License");
    for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
    await expect(card(page)).toHaveCount(0);
    await expect(button(page)).toBeFocused();
    expect(seen.seen.slice(before)).toEqual([]);
    expect(seen.bad).toEqual([]);
    expect(seen.errors).toEqual([]);
  });
});
