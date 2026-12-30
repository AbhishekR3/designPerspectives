/** The search over everything in a project (Wave 38b, CAN-14): each kind of thing opens from it, by keyboard alone too; what comes from the server comes below what is there, but for something called exactly what was typed, which moves no row that a person went to; an old, slow or failed answer takes nothing away; what shows before anything is typed; characters that are being composed; and what a static export, a small window and a role that does not see everything make of it. */

import fs from "node:fs";
import path from "node:path";
import type { Page, Route } from "@playwright/test";
import { expect, node, openDiagram, sizeTo, test, uploadAs, type Server } from "./fixtures.js";
import { openSite, test as siteTest, watch } from "./exportSite.js";
import { HIDDEN, makePartner, openAs, PEOPLE, tagHidden } from "./hidingHelpers.js";
import { answered, call, current, FIND, group, input, openSearch, options, rowIds, setPins, status } from "./searchHelpers.js";

const KEY = "containers-internet-banking-system";
const dialog = (page: Page) => page.getByRole("dialog", { name: "Search" });

/** A word in one thing of each kind that only the server looks through. Gives the ID of each. */
async function zebras(server: Server) {
  const at = (method: string, p: string, body: unknown) => call(server.url, method, p, body);
  await at("PATCH", "/elements/database", { notes: "First line\nThe **zebra** sleeps here" });
  await at("PATCH", "/relationships/atm--mainframe-banking-system", { notes: "A zebra crosses this line" });
  await at("POST", `/diagrams/${KEY}/stickies`, { text: "Ask the zebra first", x: 40, y: 40 });
  const { stickies } = await at("GET", `/diagrams/${KEY}`, undefined);
  const comment = await at("POST", "/comments", { kind: "question", target: { type: "element", id: "api-application" }, text: "Where does the zebra eat?", author: "Ana" });
  const decision = await at("POST", "/decisions", { title: "Buy a zebra", status: "accepted", context: "We need one." });
  await at("POST", "/reference", { title: "Zebra crossing", kind: "pattern", summary: "Stop before it." });
  const { roles } = await at("GET", "/roles", undefined);
  await at("PUT", "/roles", { roles: [...roles, { ...roles[0], id: "keeper", name: "Zebra keeper", preset: undefined }] });
  fs.writeFileSync(path.join(server.root, "sample_code", "zebra.py"), "# Animals\n\n\ndef feed_zebra(animal):\n    return animal\n");
  const file = await uploadAs(server, null, "zebra-feeding.txt", "Feeding times\nThe zebra eats at noon.\n");
  expect(file.status, JSON.stringify(file.json)).toBe(200);
  await at("POST", "/elements/web-application/attachments", { add: [{ hash: file.json.hash, name: "zebra-feeding.txt" }] });
  return { sticky: stickies.find((s: { text: string }) => s.text.includes("zebra")).id as string, comment: (comment.id ?? comment.thread?.id) as string, decision: decision.id as string };
}

/** Hold the answers of the search until each is let go: `asked` has the text of each request and whether it is the one for files. */
async function holdFind(page: Page) {
  const asked: { q: string; files: boolean; end: (how?: (route: Route) => Promise<void>) => Promise<void> }[] = [];
  await page.route(FIND, async (route) => {
    const url = new URL(route.request().url());
    let go!: (how: (route: Route) => Promise<void>) => void;
    const how = new Promise<(route: Route) => Promise<void>>((r) => (go = r));
    let done!: () => void;
    const ended = new Promise<void>((r) => (done = r));
    asked.push({ q: url.searchParams.get("q")!, files: url.searchParams.get("files") !== "0", end: (f = (r) => r.continue()) => (go(f), ended) });
    // The page may have ended the request meanwhile.
    await (await how)(route).catch(() => undefined);
    done();
  });
  return asked;
}
const busy = (route: Route) => route.fulfill({ status: 500, json: { detail: "The server is busy." } });

test.describe("a hit opens its thing", () => {
  /** Search for `typed`, wait for what is still to come, and press the row. */
  async function pick(page: Page, typed: string, row: string): Promise<void> {
    await openSearch(page, typed);
    await page.getByTestId(row).click();
    await expect(dialog(page)).toHaveCount(0);
  }

  test("an element, a line, a diagram, a flow and a page, which the page itself knows", async ({ page, server }) => {
    setPins(server.root, []);
    await page.reload();
    await openDiagram(page, "landscape");
    await pick(page, "fraud check cl", "result-fraud-check-client");
    await expect(page).toHaveURL(/#\/d\/components-payments-service$/);
    await expect(page.getByTestId("field-name")).toHaveValue("Fraud Check Client");
    await pick(page, "records withdrawals", "result-line-atm--mainframe-banking-system");
    await expect(page.getByTestId("edge-panel")).toContainText("ATM");
    await expect(page.getByTestId("edge-panel")).toContainText("Mainframe Banking System");
    await pick(page, "statement job", "result-components-statement-job");
    await expect(page).toHaveURL(/#\/d\/components-statement-job$/);
    await expect(page.getByTestId("edge-panel")).toHaveCount(0);
    await pick(page, "make a pay", "result-flow-make-a-payment");
    await expect(page).toHaveURL(/#\/d\/flow-make-a-payment$/);
    await expect(page.getByTestId("field-name")).toHaveCount(0);
    await pick(page, "coupling", "result-page-metrics");
    await expect(page.getByTestId("metrics-page")).toBeVisible();
    // From a page over the diagram an element is shown on its diagram, and Back leads to the page.
    await pick(page, "fraud check cl", "result-fraud-check-client");
    await expect(page.getByTestId("metrics-page")).toHaveCount(0);
    await expect(page.getByTestId("field-name")).toHaveValue("Fraud Check Client");
    await page.goBack();
    await expect(page.getByTestId("metrics-page")).toBeVisible();
  });

  test("a note, a sticky note, a comment, a decision and a reference note", async ({ page, server }) => {
    const ids = await zebras(server);
    await page.reload();
    await openDiagram(page, "landscape");
    await pick(page, "zebra", "result-note-database");
    await expect(page).toHaveURL(new RegExp(`#/d/${KEY}$`));
    await expect(page.getByTestId("field-name")).toHaveValue("Database");
    await expect(page.getByTestId("tab-details")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("sec-notes")).toContainText("zebra");
    await openDiagram(page, "landscape");
    await pick(page, "zebra", "result-note-atm--mainframe-banking-system");
    await expect(page.getByTestId("edge-panel")).toContainText("ATM");
    await pick(page, "zebra", `result-sticky-${ids.sticky}`);
    await expect(page).toHaveURL(new RegExp(`#/d/${KEY}$`));
    await expect(page.getByTestId(`sticky-${ids.sticky}`)).toBeFocused();
    await openDiagram(page, "landscape");
    await pick(page, "zebra", `result-comment-${ids.comment}`);
    await expect(page.getByTestId(`thread-${ids.comment}`)).toBeInViewport();
    await expect(page.getByTestId("field-name")).toHaveValue("API Application");
    await pick(page, "zebra", `result-decision-${ids.decision}`);
    await expect(page).toHaveURL(new RegExp(`p=decisions/${ids.decision}`));
    await expect(page.getByTestId("decisions-page")).toContainText("We need one.");
    await pick(page, "zebra", "result-reference-zebra-crossing");
    await expect(page.getByTestId("reference-entry")).toContainText("Zebra crossing");
  });

  test("a role, a section of dp's help, a file at its line and an attached file", async ({ page, server }) => {
    await zebras(server);
    await page.reload();
    await openDiagram(page, KEY);
    await pick(page, "zebra", "result-file:sample_code/zebra.py:4");
    const code = page.getByTestId("code-editor");
    await expect(code).toHaveValue(/def feed_zebra/);
    await expect.poll(() => code.evaluate((el: HTMLTextAreaElement) => el.value.slice(0, el.selectionStart).split("\n").length)).toBe(4);
    await page.keyboard.press("Escape");
    await expect(code).toHaveCount(0);
    await openSearch(page, "zebra");
    await options(page).filter({ hasText: "zebra-feeding.txt" }).click();
    await expect(page.getByTestId("attachment-dialog").getByTestId("attachment-text")).toContainText("The zebra eats at noon.");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("attachment-dialog")).toHaveCount(0);

    await openSearch(page, "apply a draft");
    const help = group(page, "help").getByRole("option").first();
    const title = (await help.locator("span").first().innerText()).trim();
    await help.click();
    const card = page.getByTestId("help-card");
    await expect(card.getByTestId("help-search")).toBeFocused();
    await expect(card.getByTestId("help-result-0")).toContainText(title);
    await page.keyboard.press("Escape");

    await pick(page, "zebra", "result-role-keeper");
    await expect(page).toHaveURL(/#\/people\?tab=roles/);
    await expect(page.getByTestId("people-page")).toContainText("Zebra keeper");
  });

  test("Enter on the first row for a name that is typed opens that element", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openSearch(page, "Statement Job");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("field-name")).toHaveValue("Statement Job");
  });
});

test.describe("by keyboard alone", () => {
  test("the arrows go over the borders of the groups, each row is read out and in sight, and the ends hold", async ({ page, server }) => {
    setPins(server.root, []);
    await openDiagram(page, "landscape");
    await openSearch(page, "payment");
    await answered(page);
    const rows = await rowIds(page);
    expect(rows.length).toBeGreaterThan(20);
    expect(await page.locator('[data-testid^="search-group-"]').count()).toBeGreaterThan(4);
    await expect(input(page)).toHaveAttribute("aria-expanded", "true");
    /** Whether nothing lies over the row, such as the heading of its group. */
    const inSight = () =>
      page.locator('[role="option"][aria-selected="true"]').evaluate((row) => {
        const r = row.getBoundingClientRect();
        return [r.top + 2, r.bottom - 2].every((y) => row.contains(document.elementFromPoint(r.left + r.width / 2, y)));
      });
    expect(await current(page)).toBe(rows[0]);
    for (const [i, row] of rows.entries()) {
      if (i > 0) await page.keyboard.press("ArrowDown");
      expect(await current(page)).toBe(row);
      expect(await inSight(), `${row} on the way down`).toBe(true);
    }
    await page.keyboard.press("ArrowDown");
    expect(await current(page)).toBe(rows.at(-1));
    for (const row of [...rows].reverse().slice(1)) {
      await page.keyboard.press("ArrowUp");
      expect(await current(page)).toBe(row);
      expect(await inSight(), `${row} on the way up`).toBe(true);
    }
    await page.keyboard.press("ArrowUp");
    expect(await current(page)).toBe(rows[0]);
    // The heading of the first group is back too.
    expect(await page.getByTestId("search-results").evaluate((el) => el.scrollTop)).toBe(0);
  });

  test("Home and End move in the text, Tab leads to the × and the buttons and back to the field, Enter opens the row, and Escape closes and gives the focus back", async ({ page }) => {
    await openDiagram(page, "landscape");
    const button = page.getByTestId("search");
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(input(page)).toBeFocused();
    await input(page).pressSequentially("statement");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    const row = await current(page);
    // The keys of the text stay the text's own (which of them move the caret differs from system to system).
    const taken = await input(page).evaluate((el) =>
      ["Home", "End", "ArrowLeft", "ArrowRight", "PageDown"].filter((key) => !el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))),
    );
    expect(taken).toEqual([]);
    await page.keyboard.press("ArrowLeft");
    expect(await input(page).evaluate((el: HTMLInputElement) => el.selectionStart)).toBe("statement".length - 1);
    await page.keyboard.press("Home");
    await page.keyboard.press("End");
    expect(await current(page)).toBe(row);
    // The other stops are the button that closes it and, once all is found, those that show all of a kind.
    await answered(page);
    const buttons = await page.locator('[data-testid^="search-all-"]').evaluateAll((all) => all.map((b) => b.getAttribute("data-testid")));
    expect(buttons.length).toBeGreaterThan(0);
    const stops = ["search-close", ...buttons, "search-input"];
    const focused = () => page.evaluate(() => document.activeElement!.getAttribute("data-testid"));
    for (const [key, way] of [
      ["Tab", stops],
      ["Shift+Tab", [...stops.slice(0, -1).reverse(), "search-input"]],
    ] as const)
      for (const stop of way) {
        await page.keyboard.press(key);
        expect(await focused()).toBe(stop);
      }
    expect(await current(page)).toBe(row);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(button).toBeFocused();

    await page.keyboard.press("Enter");
    await input(page).fill("statement");
    await page.keyboard.press("ArrowDown");
    const second = page.getByTestId((await current(page))!);
    const name = (await second.locator("span").first().innerText()).trim();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByTestId("field-name")).toHaveValue(name);
  });

  test("the row that was chosen stays the chosen one when the notes come and when the files come, and nothing above it moves", async ({ page }) => {
    await openDiagram(page, "landscape");
    const asked = await holdFind(page);
    await openSearch(page, "payment");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    const [row, before] = [await current(page), await rowIds(page)];
    const top = () => page.getByTestId(row!).evaluate((el) => el.getBoundingClientRect().top);
    const place = await top();
    await expect(status(page)).toHaveText("Still searching…");
    await expect.poll(() => asked.length).toBe(1);
    await asked[0]!.end();
    await expect(group(page, "help")).toBeVisible();
    const then = await rowIds(page);
    expect([await current(page), then.slice(0, before.length), await top()]).toEqual([row, before, place]);
    await expect.poll(() => asked.length).toBe(2);
    await expect(status(page)).toHaveText("Still searching…");
    await asked[1]!.end();
    await expect(group(page, "files")).toBeVisible();
    await answered(page);
    const last = await rowIds(page);
    expect([await current(page), last.slice(0, then.length), await top()]).toEqual([row, then, place]);
  });

  /** The ways to the fourth row. */
  const ways: Record<string, (page: Page) => Promise<void>> = {
    "the arrow keys": async (page) => {
      for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
    },
    "the pointer": async (page) => {
      const box = (await options(page).nth(3).boundingBox())!;
      await page.mouse.move(box.x + 60, box.y + 8);
      await page.mouse.move(box.x + 80, box.y + box.height / 2);
    },
  };
  for (const [how, go] of Object.entries(ways))
    test(`a person who went to a row with ${how} has it in the same place when something called exactly what was typed comes above it, and Enter opens it`, async ({ page, server }) => {
      const { id } = await call(server.url, "POST", "/decisions", { title: "Payment", status: "accepted", context: "We need one." });
      await page.reload();
      await openDiagram(page, "landscape");
      const asked = await holdFind(page);
      await openSearch(page, "payment");
      await go(page);
      const [row, before] = [(await current(page))!, await rowIds(page)];
      expect(row).toBe(before[3]);
      const top = () => page.getByTestId(row).evaluate((el) => el.getBoundingClientRect().top);
      const place = await top();
      await expect.poll(() => asked.length).toBe(1);
      await asked[0]!.end();
      const exact = group(page, "exact").getByRole("option");
      await expect(exact).toHaveCount(1);
      // It is above all the others, which are there in their order.
      expect((await rowIds(page)).slice(0, before.length + 1)).toEqual([`result-decision-${id}`, ...before]);
      expect([await current(page), Math.abs((await top()) - place) < 1]).toEqual([row, true]);
      await expect.poll(() => asked.length).toBe(2);
      await asked[1]!.end();
      await expect(group(page, "files")).toBeVisible();
      expect([await current(page), Math.abs((await top()) - place) < 1]).toEqual([row, true]);
      // The new row is one press above the first of the others.
      for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowUp");
      expect(await current(page)).toBe(`result-decision-${id}`);
      await expect(group(page, "exact").getByText("Exactly this name")).toBeInViewport({ ratio: 1 });
      for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
      const name = (await page.getByTestId(row).locator("span").first().innerText()).trim();
      await page.keyboard.press("Enter");
      await expect(dialog(page)).toHaveCount(0);
      await expect(page.getByTestId("field-name")).toHaveValue(name);
    });

  test("a person who only typed sees what comes above the rows: the list stays at its top, and Enter still opens the row that it opened before", async ({ page, server }) => {
    await call(server.url, "POST", "/decisions", { title: "Payment", status: "accepted", context: "We need one." });
    await page.reload();
    await openDiagram(page, "landscape");
    const asked = await holdFind(page);
    await openSearch(page, "payment");
    const first = await current(page);
    await expect.poll(() => asked.length).toBe(1);
    await asked[0]!.end();
    await expect(group(page, "exact").getByRole("option")).toBeInViewport({ ratio: 1 });
    expect([await current(page), await page.getByTestId("search-results").evaluate((el) => el.scrollTop)]).toEqual([first, 0]);
  });

  test("a group whose rows all moved up keeps its heading and its button, and the arrows go past it", async ({ page, server }) => {
    for (const [i, from] of ["atm", "mainframe-banking-system", "e-mail-system", "event-stream", "database", "mobile-app", "web-application"].entries())
      await call(server.url, "POST", "/relationships", { sourceId: from, destinationId: i ? "atm" : "database", description: "Zigzags" });
    await page.reload();
    await openDiagram(page, "landscape");
    await openSearch(page, "zigzags");
    await answered(page);
    await expect(group(page, "exact").getByRole("option")).toHaveCount(5);
    await expect(page.getByTestId("search-all-exact")).toHaveCount(0);
    await expect(group(page, "lines").getByRole("option")).toHaveCount(0);
    await expect(group(page, "lines").getByText("Lines", { exact: true })).toBeVisible();
    await expect(page.getByTestId("search-all-lines")).toHaveText("Show all 7");
    const rows = await rowIds(page);
    for (const row of rows.slice(1)) {
      await page.keyboard.press("ArrowDown");
      expect(await current(page)).toBe(row);
    }
  });

  test("the first row stays chosen too when the first answer is all there is, and a text that changes chooses the first row anew", async ({ page, server }) => {
    await zebras(server);
    await page.reload();
    await openDiagram(page, KEY);
    const asked = await holdFind(page);
    await openSearch(page, "zebra");
    // Only the server finds it: nothing is said to be missing while it looks.
    await expect(status(page)).toHaveText("Still searching…");
    expect(await current(page)).toBeNull();
    await expect(input(page)).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("search-empty")).toHaveCount(0);
    await expect.poll(() => asked.length).toBe(1);
    await asked[0]!.end();
    await expect(options(page).first()).toBeVisible();
    const [first] = await rowIds(page);
    expect(await current(page)).toBe(first);
    await expect.poll(() => asked.length).toBe(2);
    await asked[1]!.end();
    await expect(group(page, "files")).toBeVisible();
    expect(await current(page)).toBe(first);
    await page.keyboard.press("ArrowDown");
    expect(await current(page)).not.toBe(first);
    await input(page).fill("payment");
    expect(await current(page)).toBe((await rowIds(page))[0]);
    // Also when the row that was chosen is still there.
    await page.keyboard.press("ArrowDown");
    const chosen = await current(page);
    await input(page).fill("payments");
    const now = await rowIds(page);
    expect(now.indexOf(chosen!)).toBeGreaterThan(0);
    expect(await current(page)).toBe(now[0]);
  });

  test("Enter that is held down does not open what comes into the list meanwhile, and the next press does", async ({ page, server }) => {
    await zebras(server);
    await page.reload();
    await openDiagram(page, KEY);
    const asked = await holdFind(page);
    await openSearch(page, "zebra");
    await expect.poll(() => asked.length).toBe(1);
    await page.keyboard.down("Enter");
    await asked[0]!.end();
    await expect(options(page).first()).toBeVisible();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toHaveCount(0);
  });
});

test.describe("what comes later", () => {
  test("an answer to an older text never shows, and its request is ended", async ({ page, server }) => {
    await zebras(server);
    await page.reload();
    await openDiagram(page, KEY);
    const ended: string[] = [];
    page.on("requestfailed", (r) => FIND.test(r.url()) && ended.push(new URL(r.url()).searchParams.get("q")!));
    const asked = await holdFind(page);
    await openSearch(page, "zebra");
    await expect.poll(() => asked.length).toBe(1);
    await input(page).fill("mainframe");
    await expect.poll(() => asked.length).toBe(2);
    expect(ended).toEqual(["zebra"]);
    await asked[1]!.end();
    await expect(group(page, "help")).toBeVisible();
    await expect.poll(() => asked.length).toBe(3);
    expect(asked.map((a) => [a.q, a.files])).toEqual([
      ["zebra", false],
      ["mainframe", false],
      ["mainframe", true],
    ]);
    await asked[2]!.end();
    await answered(page);
    const [rows, said] = [await rowIds(page), await status(page).textContent()];
    // The old answer comes last. When something that was asked for after it is there, it would have been shown.
    await asked[0]!.end();
    await page.evaluate(() => fetch("api/state").then((r) => r.text()));
    await expect(status(page)).toHaveText(said!);
    expect(await rowIds(page)).toEqual(rows);
    await expect(options(page).filter({ hasText: /zebra/i })).toHaveCount(0);
    expect(asked).toHaveLength(3);
  });

  test("a first answer that fails leaves what is there and says why; one that fails for the files leaves the notes too; the next text starts anew", async ({ page, server }) => {
    await zebras(server);
    await page.reload();
    await openDiagram(page, KEY);
    const asked = await holdFind(page);
    await openSearch(page, "database");
    const rows = await rowIds(page);
    expect(rows).toContain("result-database");
    await expect.poll(() => asked.length).toBe(1);
    await asked[0]!.end(busy);
    await expect(status(page)).toHaveText("Not everything could be searched. The server is busy.");
    expect(await rowIds(page)).toEqual(rows);
    // Nothing on the page is asked for once more by itself, and the files are not asked for.
    expect(asked).toHaveLength(1);

    await input(page).fill("zebra");
    await expect(status(page)).toHaveText("Still searching…");
    await expect.poll(() => asked.length).toBe(2);
    await asked[1]!.end();
    await expect(page.getByTestId("result-note-database")).toBeVisible();
    await expect.poll(() => asked.length).toBe(3);
    await asked[2]!.end(busy);
    await expect(status(page)).toHaveText("Not everything could be searched. The server is busy.");
    await expect(page.getByTestId("result-note-database")).toBeVisible();

    // Nothing at all is found, and the search failed: it does not say that nothing matches.
    await input(page).fill("qqzzqq");
    await expect.poll(() => asked.length).toBe(4);
    await asked[3]!.end(busy);
    await expect(status(page)).toHaveText("Not everything could be searched. The server is busy.");
    await expect(page.getByTestId("search-empty")).toHaveCount(0);
  });

  test("a kind that a common word of the help left no room for is asked for once more, before anything of the answer shows", async ({ page }) => {
    const asked: (string | null)[] = [];
    await page.route(FIND, (route) => {
      const { searchParams } = new URL(route.request().url());
      if (searchParams.get("files") !== "0") return route.fallback();
      const kinds = searchParams.get("kinds");
      asked.push(kinds);
      const hits = (kind: string, n: number) => Array.from({ length: n }, (_, i) => ({ kind, id: `${kind}-${i}`, title: `Part ${i}`, snippet: "", score: 9 }));
      return route.fulfill({
        json: kinds ? { query: "part", hits: hits("decision", 7), counts: { decision: 7 }, files: null } : { query: "part", hits: hits("doc", 50), counts: { doc: 60, decision: 7 }, files: null },
      });
    });
    await openDiagram(page, "landscape");
    await openSearch(page, "part");
    await answered(page);
    expect(asked).toEqual([null, "decision"]);
    await expect(group(page, "decisions").getByRole("option")).toHaveCount(5);
    await expect(page.getByTestId("search-all-decisions")).toHaveText("Show all 7");
    await expect(page.getByTestId("search-all-help")).toHaveText("Show all 60");
  });

  test("a word typed at normal speed is asked for once, after a pause, and once more for its files", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.clock.install();
    await page.reload();
    await openDiagram(page, "landscape");
    const asked: string[] = [];
    page.on("request", (r) => FIND.test(r.url()) && asked.push(new URL(r.url()).search));
    await openSearch(page);
    await page.clock.pauseAt(new Date(Date.now() + 60_000));
    for (const letter of "payments") {
      await page.keyboard.press(letter);
      // What the page knows is there with each letter.
      await expect(options(page).first()).toBeVisible();
      await page.clock.runFor(150);
    }
    expect(asked).toEqual([]);
    await expect(status(page)).toHaveText("Still searching…");
    await page.clock.runFor(150);
    await expect.poll(() => asked.length).toBe(2);
    await answered(page);
    expect(asked).toEqual(["?q=payments&files=0&docs=use&limit=50", "?q=payments&limit=1"]);
    // The same text again, with a space behind it, is not asked for again.
    await page.keyboard.press("Space");
    await page.clock.runFor(1000);
    expect(asked).toHaveLength(2);
  });

  test("“Still searching…” comes and goes, then the number of rows is said, and nothing found is said only at the end", async ({ page }) => {
    await openDiagram(page, "landscape");
    const asked = await holdFind(page);
    await openSearch(page);
    await expect(status(page)).toHaveText("");
    await expect(status(page)).toHaveAttribute("role", "status");
    await input(page).fill("zzqqzz");
    await expect(status(page)).toHaveText("Still searching…");
    await expect(status(page)).toBeInViewport();
    await expect.poll(() => asked.length).toBe(1);
    await asked[0]!.end();
    await expect.poll(() => asked.length).toBe(2);
    await expect(status(page)).toHaveText("Still searching…");
    await expect(page.getByTestId("search-empty")).toHaveCount(0);
    await asked[1]!.end();
    await expect(page.getByTestId("search-empty")).toHaveText("Nothing matches “zzqqzz”.");
    await expect(status(page)).toHaveText("");
    await input(page).fill("atm");
    await expect.poll(() => asked.length).toBe(3);
    await asked[2]!.end();
    await expect.poll(() => asked.length).toBe(4);
    await asked[3]!.end();
    await expect(status(page)).toHaveText(`${await options(page).count()} results`);
    // Only spaces is nothing typed: nothing is asked.
    await input(page).fill("   ");
    await expect(group(page, "elements")).toBeVisible();
    await expect(status(page)).toHaveText("");
    expect(asked).toHaveLength(4);
  });

  test("the search is of the version shown: a note of a draft is found there, and not on main", async ({ page, server }) => {
    const { id } = await call(server.url, "POST", "/drafts", { title: "Plan" });
    await call(server.url, "PATCH", "/elements/database", { notes: "The zebra sleeps here" }, { "X-DP-Model": `draft:${id}` });
    await page.reload();
    await openDiagram(page, KEY);
    await openSearch(page, "zebra");
    await answered(page);
    await expect(page.getByTestId("search-empty")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByTestId(`draft-${id}`).click();
    await expect(page.getByTestId("draft-banner")).toBeVisible();
    await openSearch(page, "zebra");
    await page.getByTestId("result-note-database").click();
    await expect(page.getByTestId("field-name")).toHaveValue("Database");
    await expect(page.getByTestId("draft-banner")).toBeVisible();
  });
});

/** The buttons beside the headings, by their group, with what they say. */
const buttons = (page: Page): Promise<Record<string, string>> =>
  page.locator('[data-testid^="search-all-"]').evaluateAll((all) => Object.fromEntries(all.map((b) => [b.getAttribute("data-testid")!.replace("search-all-", ""), b.textContent!])));
const showAll = (page: Page, id: string) => page.getByTestId(`search-all-${id}`);
const only = (page: Page) => page.getByTestId("search-only");
/** Every request of the search from now on, as its parameters. */
function watchFind(page: Page): string[] {
  const asked: string[] = [];
  page.on("request", (r) => FIND.test(r.url()) && asked.push(new URL(r.url()).search));
  return asked;
}
const scrolled = (page: Page) => page.getByTestId("search-results").evaluate((el) => el.scrollTop);

test.describe("all of one kind", () => {
  test("a button beside the heading of each kind that has more shows all of it in the same box, and a button leads back to where the list was", async ({ page, server }) => {
    setPins(server.root, []);
    await openDiagram(page, "landscape");
    await openSearch(page, "payment");
    await answered(page);
    const all = await buttons(page);
    // Eleven elements match and ten have room. What is on screen as a whole has no button.
    expect(all).toMatchObject({ elements: "Show all 11", files: expect.stringMatching(/^Show all \d+$/), help: expect.stringMatching(/^Show all \d+$/) });
    expect(all).not.toHaveProperty("flows");
    for (const id of Object.keys(all)) {
      const [head, button] = [(await group(page, id).locator(".search-group-head").boundingBox())!, (await showAll(page, id).boundingBox())!];
      if (head.y < (await page.getByTestId("search-results").boundingBox())!.y + 400)
        expect(Math.abs(head.y + head.height / 2 - (button.y + button.height / 2)), `${id} stands beside its heading`).toBeLessThan(4);
    }
    // A list box holds options and nothing else.
    expect(await page.getByRole("listbox").locator('[data-testid^="search-all-"]').count()).toBe(0);
    await expect(page.getByRole("button", { name: "Show all 11: Elements" })).toBeVisible();

    await page.getByTestId("search-results").evaluate((el) => (el.scrollTop = 120));
    const [rows, asked] = [await rowIds(page), watchFind(page)];
    await showAll(page, "elements").click();
    await expect(only(page)).toHaveText("Elements, 11");
    await expect(options(page)).toHaveCount(11);
    await expect(page.getByRole("listbox", { name: "Elements, 11" })).toBeVisible();
    expect(await scrolled(page)).toBe(0);
    expect(await current(page)).toBe((await rowIds(page))[0]);
    await expect(input(page)).toBeFocused();
    await expect(input(page)).toHaveValue("payment");
    // The ten that were there, in their order, and the one there was no room for.
    expect((await rowIds(page)).slice(0, 10)).toEqual(rows.slice(0, 10));

    await page.getByTestId("search-back").click();
    await expect(only(page)).toHaveCount(0);
    expect(await rowIds(page)).toEqual(rows);
    expect([await scrolled(page), await buttons(page)]).toEqual([120, all]);
    await expect(input(page)).toBeFocused();
    // The page has all of the elements itself, and what the server found before is still there.
    expect(asked).toEqual([]);
  });

  test("all files, each once with its places below it, and a place opens the file at its line", async ({ page, server }) => {
    const part = (i: number) => `function part${i}() {\n  return zebra(${i});\n}\n${`// line ${i}\n`.repeat(60)}`;
    for (let i = 0; i < 14; i++) fs.writeFileSync(path.join(server.root, "sample_code", `f${i}.ts`), `// ${i}\nconst zebra = ${i};\n`);
    fs.writeFileSync(path.join(server.root, "sample_code", "many.ts"), Array.from({ length: 8 }, (_, i) => part(i)).join("\n"));
    await openDiagram(page, "landscape");
    await openSearch(page, "zebra");
    await answered(page);
    await expect(showAll(page, "files")).toHaveText("Show all 15");
    const asked = watchFind(page);
    await showAll(page, "files").click();
    await expect(only(page)).toHaveText("Files, 15");
    expect(asked).toEqual(["?q=zebra&limit=1&files=all"]);
    // Fifteen files are named, and one of them has four more places below it.
    await expect(options(page)).toHaveCount(19);
    const many = options(page).filter({ hasText: "many.ts" });
    await expect(many).toHaveCount(5);
    await expect(many.first()).toContainText("Code · 5 of 8 places");
    await expect(many.nth(1)).toHaveText(/Line \d+ · return zebra\(\d\);$/);
    await expect(status(page)).toHaveText("Files, 15");
    const line = Number(/Line (\d+)/.exec((await many.nth(2).textContent())!)![1]);
    await many.nth(2).click();
    await expect(dialog(page)).toHaveCount(0);
    const code = page.getByTestId("code-editor");
    await expect.poll(() => code.evaluate((el: HTMLTextAreaElement) => el.value.slice(0, el.selectionStart).split("\n").length)).toBe(line);
  });

  test("typing goes on inside the kind, an empty field leads back to all of them, and × closes at once", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openSearch(page, "payment");
    await answered(page);
    await showAll(page, "help").click();
    await expect(only(page)).toHaveText(/^Help, \d+$/);
    const before = await options(page).count();
    expect(before).toBeGreaterThan(5);
    const asked = watchFind(page);
    await input(page).pressSequentially(" service");
    await expect(only(page)).toHaveText(/^Help, \d+$/);
    // Only that kind is asked for, and all there is of it.
    expect(asked.at(-1)).toBe("?q=payment%20service&files=0&docs=use&kinds=doc&limit=1000");
    expect(asked.every((q) => q.includes("kinds=doc"))).toBe(true);
    expect(await options(page).count()).toBeGreaterThan(before);
    expect(new Set((await rowIds(page)).map((id) => id.slice(0, 12)))).toEqual(new Set(["result-help-"]));

    // Nothing of that kind: it says so of the kind, and the way back is still there.
    await input(page).fill("zzqqzz");
    await expect(page.getByTestId("search-empty")).toHaveText("Nothing under “Help” matches “zzqqzz”.");
    await expect(page.getByTestId("search-back")).toBeVisible();

    await input(page).fill("");
    await expect(only(page)).toHaveCount(0);
    await expect(group(page, "elements").getByRole("option")).toHaveCount(10);
    await expect(input(page)).toBeFocused();

    await input(page).fill("payment");
    await showAll(page, "elements").click();
    await expect(only(page)).toHaveText("Elements, 11");
    await page.getByTestId("search-close").click();
    await expect(dialog(page)).toHaveCount(0);
    // It opens anew with all kinds.
    await openSearch(page, "payment");
    await expect(group(page, "elements")).toBeVisible();
    await expect(only(page)).toHaveCount(0);
  });

  test("by keyboard alone: Tab to the button, the arrows in its list, Escape back to the row that was chosen, and the next Escape closes; each step is said", async ({ page }) => {
    await openDiagram(page, "landscape");
    const opener = page.getByTestId("search");
    await opener.focus();
    await page.keyboard.press("Enter");
    await input(page).pressSequentially("payment");
    await answered(page);
    const said = page.getByTestId("search-said");
    await expect(said).toHaveText(/^\d+ results\. The Tab key leads to buttons that show all of a kind$/);
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
    const [row, top] = [await current(page), await scrolled(page)];
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("search-close")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(showAll(page, "elements")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(showAll(page, "lines")).toBeFocused();
    const button = (await showAll(page, "lines").textContent())!;
    const lines = Number(button.replace("Show all ", ""));
    await page.keyboard.press("Enter");
    // The field has the focus, and is described by what is listed.
    await expect(input(page)).toBeFocused();
    await expect(input(page)).toHaveAccessibleDescription(`Lines, ${lines}`);
    await expect(options(page)).toHaveCount(lines);
    await expect(said).toHaveText(`Lines, ${lines}. Only these are listed`);
    const rows = await rowIds(page);
    expect(await current(page)).toBe(rows[0]);
    for (const next of rows.slice(1)) {
      await page.keyboard.press("ArrowDown");
      expect(await current(page)).toBe(next);
    }
    await expect(options(page).last()).toBeInViewport({ ratio: 1 });
    await expect(options(page).last()).toHaveAttribute("aria-posinset", String(lines));
    await expect(options(page).last()).toHaveAttribute("aria-setsize", String(lines));
    // The way back is a stop of its own, after the × and before the field.
    for (const stop of ["search-close", "search-back", "search-input"]) {
      await page.keyboard.press("Tab");
      await expect(page.getByTestId(stop)).toBeFocused();
    }
    await page.keyboard.press("Escape");
    await expect(only(page)).toHaveCount(0);
    expect([await current(page), await scrolled(page)]).toEqual([row, top]);
    await expect(input(page)).toBeFocused();
    await expect(said).toHaveText(/^All kinds are listed again\. \d+ results\./);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test("Enter in the list of one kind opens the row", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openSearch(page, "payment");
    await showAll(page, "elements").click();
    await expect(options(page)).toHaveCount(11);
    for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowDown");
    const last = options(page).last();
    await expect(last).toHaveAttribute("aria-selected", "true");
    const name = (await last.locator("span").first().innerText()).trim();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByTestId("field-name")).toHaveValue(name);
  });

  test("a kind that has more than can be shown says so on the button and in the heading", async ({ page }) => {
    const hits = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: "doc", id: `docs/user-guide.md#part-${i}`, title: `Part ${i}`, snippet: "", score: 1 }));
    await page.route(FIND, (route) => {
      const { searchParams } = new URL(route.request().url());
      if (searchParams.get("files") !== "0") return route.fallback();
      return route.fulfill({ json: { query: "part", hits: hits(Number(searchParams.get("limit"))), counts: { doc: 1_480 }, files: null } });
    });
    await openDiagram(page, "landscape");
    await openSearch(page, "part");
    await expect(showAll(page, "help")).toHaveText("Show 1,000 of 1,480");
    await showAll(page, "help").click();
    await expect(only(page)).toHaveText("Help, the first 1,000 of 1,480");
    await expect(page.getByTestId("search-said")).toHaveText("Help, the first 1,000 of 1,480. Only these are listed");
    // They are drawn as the person comes to them.
    const drawn = await options(page).count();
    expect(drawn).toBeLessThan(200);
    await expect(options(page).first()).toHaveAttribute("aria-setsize", "1000");
    await expect
      .poll(async () => {
        await page.getByTestId("search-results").evaluate((el) => (el.scrollTop = el.scrollHeight));
        return options(page).count();
      })
      .toBe(1_000);
    await expect(options(page).last()).toHaveAttribute("aria-posinset", "1000");
  });

  test("while its answer is on the way the rows that there were stay, one that fails says why, and the next text starts anew", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openSearch(page, "draft");
    await answered(page);
    const rows = await group(page, "help")
      .getByRole("option")
      .evaluateAll((all) => all.map((r) => r.getAttribute("data-testid")));
    const asked = await holdFind(page);
    await showAll(page, "help").click();
    // Not all of the many sections came with the other kinds. No number until it is known that these are all.
    await expect(only(page)).toHaveText("Help");
    await expect(status(page)).toHaveText("Still searching…");
    expect(await rowIds(page)).toEqual(expect.arrayContaining(rows));
    await expect.poll(() => asked.length).toBe(1);
    await asked[0]!.end(busy);
    await expect(status(page)).toHaveText("Not everything could be searched. The server is busy.");
    expect(await rowIds(page)).toEqual(expect.arrayContaining(rows));
    await input(page).fill("drafts");
    await expect.poll(() => asked.length).toBe(2);
    await asked[1]!.end();
    await expect(only(page)).toHaveText(/^Help, \d+$/);
    // Back before an answer came: it is not waited for, and all kinds are asked for with the text as it is now.
    await input(page).fill("draft plan");
    await expect.poll(() => asked.length).toBe(3);
    await page.keyboard.press("Escape");
    await expect(only(page)).toHaveCount(0);
    await expect.poll(() => asked.length).toBe(4);
    await asked[3]!.end();
    await expect(group(page, "help")).toBeVisible();
    const now = await rowIds(page);
    await asked[2]!.end();
    await page.evaluate(() => fetch("api/state").then((r) => r.text()));
    expect(await rowIds(page)).toEqual(now);
    // The last one is for the files among all kinds.
    await expect
      .poll(() => asked.map((a) => [a.q, a.files]))
      .toEqual([
        ["draft", false],
        ["drafts", false],
        ["draft plan", false],
        ["draft plan", false],
        ["draft plan", true],
      ]);
  });

  for (const scheme of ["dark", "light"] as const)
    test(`in a small window (${scheme}) the button stays beside its heading while its rows scroll, and covers no row`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await sizeTo(page, 1024, 700);
      await openDiagram(page, KEY);
      await openSearch(page, "payment");
      await answered(page);
      const list = page.getByTestId("search-results");
      const at = (await list.boundingBox())!;
      for (const top of [0, 60, 150, 300, 600, 900, 1200]) {
        await list.evaluate((el, y) => (el.scrollTop = y), top);
        const seen = await list.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return [...el.querySelectorAll<HTMLElement>("[data-testid^=search-all-]")].flatMap((b) => {
            const r = b.getBoundingClientRect();
            const head = el.querySelector(`[data-testid="${b.dataset.testid!.replace("search-all-", "search-group-")}"] .search-group-head`)!.getBoundingClientRect();
            if (r.bottom <= box.top || r.top >= box.bottom) return [];
            // What is under the middle of the button when its heading is in sight: the button itself.
            const whole = r.top >= box.top && r.bottom <= box.bottom;
            return [{ beside: Math.abs(r.top - head.top) < 1.5, hit: !whole || document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b, inside: r.right <= box.right }];
          });
        });
        if (top === 0) expect(seen.length).toBeGreaterThan(1);
        expect(seen, `scrolled by ${top}`).toEqual(seen.map(() => ({ beside: true, hit: true, inside: true })));
      }
      // Beside the button, in the room that its group has at the right, a press goes to the row.
      await list.evaluate((el) => (el.scrollTop = 0));
      const row = (await options(page).nth(3).boundingBox())!;
      expect(row.y).toBeLessThan(at.y + at.height);
      await page.mouse.click(row.x + row.width - 12, row.y + row.height / 2);
      await expect(dialog(page)).toHaveCount(0);
    });
});

test.describe("before anything is typed", () => {
  test("the pinned diagrams, then what was opened last without the one on screen, then the first elements; Enter opens the first", async ({ page, server }) => {
    setPins(server.root, [KEY, "flow-make-a-payment"]);
    await page.reload();
    for (const key of ["context-atm", "components-payments-service", KEY, "landscape"]) await openDiagram(page, key);
    await openSearch(page);
    await expect(page.locator('[data-testid^="search-group-"]')).toHaveCount(3);
    expect(await page.locator(".search-group-head").allInnerTexts()).toEqual(["Pinned", "Last opened", "Elements"]);
    const names = (id: string) =>
      group(page, id)
        .getByRole("option")
        .evaluateAll((rows) => rows.map((r) => r.getAttribute("data-testid")));
    expect(await names("pinned")).toEqual([`result-${KEY}`, "result-flow-make-a-payment"]);
    // The pinned one was opened too, and stands there once.
    expect(await names("recent")).toEqual(["result-components-payments-service", "result-context-atm"]);
    expect(await names("elements")).toHaveLength(10);
    await expect(status(page)).toHaveText("");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`#/d/${KEY}$`));
  });

  test("with no pins and nothing opened yet there are only the first elements", async ({ page, server }) => {
    setPins(server.root, []);
    await page.reload();
    // The diagram that the app opens first is on screen, so it is not offered either.
    await expect(page.getByTestId("canvas")).toBeVisible();
    await openSearch(page);
    expect(await page.locator(".search-group-head").allInnerTexts()).toEqual(["Elements"]);
  });
});

test.describe("characters that are composed, and other windows", () => {
  test("while a character is being composed nothing is asked, and its Enter and Escape belong to it", async ({ page, server }) => {
    await call(server.url, "PATCH", "/elements/atm", { name: "支払い" });
    await page.reload();
    await openDiagram(page, "landscape");
    const asked: string[] = [];
    page.on("request", (r) => FIND.test(r.url()) && asked.push(new URL(r.url()).searchParams.get("q")!));
    await openSearch(page);
    const keys = await page.context().newCDPSession(page);
    const press = (key: string) => input(page).evaluate((el, k) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, isComposing: true, bubbles: true, cancelable: true })), key);
    await keys.send("Input.imeSetComposition", { text: "支", selectionStart: 1, selectionEnd: 1 });
    await expect(input(page)).toHaveValue("支");
    await expect(page.getByTestId("result-atm")).toBeVisible();
    await press("Enter");
    await press("Escape");
    await expect(dialog(page)).toBeVisible();
    await expect(input(page)).toHaveValue("支");
    // Longer than the pause after which the server is asked.
    await page.waitForFunction((from) => performance.now() - from > 600, await page.evaluate(() => performance.now()));
    expect(asked).toEqual([]);
    await keys.send("Input.insertText", { text: "支払い" });
    await expect(input(page)).toHaveValue("支払い");
    await expect.poll(() => asked).toEqual(["支払い", "支払い"]);
    await answered(page);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("field-name")).toHaveValue("支払い");
  });

  test("Escape closes the search alone: the page under it stays, and the next Escape closes that; over another dialog the search does not open", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.getByTestId("metrics-btn").click();
    await expect(page.getByTestId("metrics-page")).toBeVisible();
    await openSearch(page, "atm");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByTestId("metrics-page")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("metrics-page")).toHaveCount(0);

    await page.getByTestId("new-draft").click();
    const other = page.getByTestId("new-draft-dialog");
    await expect(other).toBeVisible();
    await other.getByRole("button").first().focus();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(dialog(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(other).toHaveCount(0);
  });

  test("rows that move under a pointer that stands still choose nothing; one that is moved chooses, and a click opens", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openSearch(page, "atm");
    const box = (await options(page).nth(2).boundingBox())!;
    const at = { x: box.x + 60, y: box.y + box.height / 2 };
    // Some browsers say that the pointer moved when only what is under it did: the same place once more.
    const moved = () => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)!.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y, bubbles: true })), at);
    await moved();
    expect(await current(page)).toBe((await rowIds(page))[0]);
    await page.mouse.move(at.x, at.y);
    await input(page).fill("payment");
    await moved();
    expect(await current(page)).toBe((await rowIds(page))[0]);
    await answered(page);
    await moved();
    expect(await current(page)).toBe((await rowIds(page))[0]);
    const other = (await options(page).nth(3).boundingBox())!;
    await page.mouse.move(other.x + 80, other.y + other.height / 2);
    expect(await current(page)).toBe((await rowIds(page))[3]);
    // A click keeps the keyboard in the field, and opens what is under it.
    await page.mouse.click(other.x + 80, other.y + other.height / 2);
    await expect(dialog(page)).toHaveCount(0);
  });

  for (const scheme of ["dark", "light"] as const)
    test(`in a small window (${scheme}) nothing is cut off, and the list scrolls inside itself`, async ({ page, server }) => {
      await zebras(server);
      await page.emulateMedia({ colorScheme: scheme });
      await page.reload();
      await sizeTo(page, 1024, 700);
      await openDiagram(page, KEY);
      await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
      await openSearch(page, "payment");
      await answered(page);
      const box = (await dialog(page).boundingBox())!;
      expect([box.x >= 0, box.y >= 0, box.x + box.width <= 1024, box.y + box.height <= 700]).toEqual([true, true, true, true]);
      const list = page.getByTestId("search-results");
      expect(await list.evaluate((el) => [el.scrollHeight > el.clientHeight, el.scrollWidth <= el.clientWidth])).toEqual([true, true]);
      // The last row comes into sight inside the box, and the page behind it does not move.
      for (let i = 1; i < (await options(page).count()); i++) await page.keyboard.press("ArrowDown");
      await expect(options(page).last()).toBeInViewport({ ratio: 1 });
      const last = (await options(page).last().boundingBox())!;
      expect(last.y + last.height).toBeLessThanOrEqual(box.y + box.height);
      expect(await page.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0]);
      // A name, what it is and where it is never lie over each other.
      const over = await options(page).evaluateAll((rows) =>
        rows
          .filter((row) => {
            const [name, kind, where] = [...row.querySelectorAll(":scope > span")].map((s) => s.getBoundingClientRect());
            return name!.right > kind!.left + 0.5 || where!.top < name!.bottom - 2 || kind!.right > row.getBoundingClientRect().right + 0.5;
          })
          .map((row) => row.textContent),
      );
      expect(over).toEqual([]);
    });
});

test.describe("a role that does not see everything", () => {
  test.use({ users: { list: PEOPLE } });

  test("nothing of a hidden part is found or hinted at, and no sentence says that there is nothing", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server);
    const { page, context } = await openAs(browser, server, "pat");
    /** Every answer passes through the test on its way to the page, so what the page has shown the test has read. */
    const answers: string[] = [];
    await page.route(FIND, async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      answers.push(body.replace(/"query":"[^"]*"/, ""));
      await route.fulfill({ response, body });
    });
    await openDiagram(page, KEY);
    await openSearch(page, HIDDEN.name.toLowerCase());
    await answered(page);
    // What the model says and what the files say.
    expect(answers).toHaveLength(2);
    // The words stand in texts that people wrote, and in dp's help; no row is the part, a line to it or a diagram of it.
    expect((await rowIds(page)).filter((id) => id.includes(HIDDEN.id))).toEqual([]);
    expect(answers.join("\n")).not.toContain(HIDDEN.id);
    await expect(page.getByTestId("search-visible-only")).toContainText("visible parts only");
    await input(page).fill("zzqqzz");
    await expect(page.getByTestId("search-empty")).toHaveText("Nothing that you can see matches “zzqqzz”.");
    expect(answers).toHaveLength(4);
    await page.unrouteAll({ behavior: "wait" });
    await context.close();
    const a = await openAs(browser, server, "architect");
    await openDiagram(a.page, KEY);
    await openSearch(a.page, HIDDEN.name.toLowerCase());
    await expect(a.page.getByTestId(`result-${HIDDEN.id}`)).toBeVisible();
    await expect(a.page.getByTestId("search-visible-only")).toHaveCount(0);
    await a.context.close();
  });

  test("all of a kind has nothing hidden and counts nothing hidden, for elements, lines and files", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server);
    const counts: Record<string, Record<string, number>> = {};
    for (const name of ["pat", "architect"]) {
      const { page, context } = await openAs(browser, server, name);
      const answers: string[] = [];
      await page.route(FIND, async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        answers.push(body.replace(/"query":"[^"]*"/, ""));
        await route.fulfill({ response, body });
      });
      await openDiagram(page, KEY);
      await openSearch(page);
      counts[name] = {};
      for (const [typed, id] of [
        ["e", "elements"],
        ["e", "lines"],
        ["payment", "files"],
      ] as const) {
        await input(page).fill(typed);
        await answered(page);
        const all = await buttons(page);
        expect(all, `${name} ${id}`).toHaveProperty(id);
        await showAll(page, id).click();
        await expect(only(page)).toHaveText(/, \d+$/);
        const n = Number(/(\d+)$/.exec((await only(page).textContent())!)![1]);
        // The number of the button is what is there: it tells of nothing more.
        expect(`Show all ${n}`, `${name} ${id}`).toBe(all[id]);
        if (id !== "files") await expect(options(page)).toHaveCount(n);
        counts[name][id] = n;
        const rows = await options(page).evaluateAll((list) => list.map((r) => `${r.getAttribute("data-testid")} ${r.textContent}`));
        if (name === "pat") {
          // A file of a part that they see may name it in its text, which people wrote.
          expect(rows.filter((r) => r.includes(HIDDEN.id) || (id !== "files" && r.includes(HIDDEN.name)))).toEqual([]);
          await expect(page.getByTestId("search-visible-only")).toContainText("visible parts only");
        }
        await page.keyboard.press("Escape");
      }
      if (name === "pat") expect(answers.join("\n")).not.toContain(HIDDEN.id);
      await input(page).fill("zzqqzz");
      await page.unrouteAll({ behavior: "wait" });
      await context.close();
    }
    // The architect sees more of them, so there was something to hide.
    expect(counts.pat!.elements!).toBeLessThan(counts.architect!.elements!);
    expect(counts.pat!.lines!).toBeLessThan(counts.architect!.lines!);
  });

  test("a role is found only by a person who may see the page with the roles", async ({ browser, server }) => {
    for (const [name, sees] of [
      ["architect", true],
      ["engineer", false],
    ] as const) {
      const { page, context } = await openAs(browser, server, name);
      await openDiagram(page, KEY);
      await openSearch(page, "viewer");
      await answered(page);
      await expect(page.getByTestId("result-role-viewer")).toHaveCount(sees ? 1 : 0);
      await context.close();
    }
  });
});

siteTest("a static export has what the page knows: elements, lines, diagrams, flows and pages, and it asks nobody", async ({ page, site }) => {
  const { bad, errors } = watch(page);
  await openSite(page, site, "#/d/landscape");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(input(page)).toHaveAttribute("placeholder", "Find an element, line, diagram, flow or page…");
  for (const [typed, row] of [
    ["fraud check cl", "result-fraud-check-client"],
    ["records withdrawals", "result-line-atm--mainframe-banking-system"],
    ["make a pay", "result-flow-make-a-payment"],
    ["adr", "result-page-decisions"],
  ] as const) {
    await input(page).fill(typed);
    await expect(page.getByTestId(row)).toBeVisible();
    await expect(status(page)).toHaveText(/^\d+ results?$/);
  }
  await input(page).fill("zzqqzz");
  await expect(page.getByTestId("search-empty")).toHaveText(/^Nothing matches “zzqqzz”\. In an export the search looks at elements, lines, diagrams, flows and pages/);
  await input(page).fill("statement job");
  await page.keyboard.press("Enter");
  await expect(node(page, "statement-job")).toBeVisible();
  expect([bad, errors]).toEqual([[], []]);
});

siteTest("in a static export the button shows all of a kind without a request", async ({ page, site }) => {
  const { seen, bad, errors } = watch(page);
  await openSite(page, site, "#/d/landscape");
  await page.keyboard.press("ControlOrMeta+k");
  await input(page).fill("payment");
  expect(await buttons(page)).toMatchObject({ elements: "Show all 11", lines: expect.stringMatching(/^Show all \d+$/) });
  const before = seen.length;
  for (const id of ["elements", "lines", "diagrams"]) {
    const n = Number((await showAll(page, id).textContent())!.replace("Show all ", ""));
    await showAll(page, id).click();
    await expect(only(page)).toHaveText(new RegExp(`, ${n}$`));
    await expect(options(page)).toHaveCount(n);
    await expect(status(page)).toHaveText(new RegExp(`, ${n}$`));
    await page.keyboard.press("Escape");
    await expect(only(page)).toHaveCount(0);
  }
  await expect(dialog(page)).toBeVisible();
  expect([seen.length - before, bad, errors]).toEqual([0, [], []]);
});
