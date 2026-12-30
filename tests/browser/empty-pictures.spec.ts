/** The faded picture above the words of an empty page (Wave 38c), as the browser draws it: which page has which, nothing of it for a screen reader, every shape in a colour of the theme, none where only a filter hides everything, and the way on in sight in a window of 1024x700. */

import fs from "node:fs";
import path from "node:path";
import { mergeTests, type Locator, type Page } from "@playwright/test";
import { expect, sizeTo, test as served } from "./fixtures.js";
import { openHubPage, test as inHub } from "./hubFixture.js";

const test = mergeTests(served, inHub);

const go = (page: Page, hash: string) => page.evaluate((h) => (window.location.hash = h), hash);

/** Each empty page of an empty project: its address, its test ID, the kind of its picture, and the buttons and links that lead on from it. */
const PAGES = [
  ["#/d/landscape?p=model", "model-empty", "table", []],
  ["#/d/landscape?p=dependencies", "dependencies-empty", "neighbours", []],
  ["#/d/landscape?p=notes", "notes-empty", "notes", []],
  ["#/d/landscape?p=access", "access-empty", "matrix", []],
  ["#/d/landscape?p=metrics", "metrics-empty", "table", []],
  ["#/d/landscape?p=metrics/scan", "metrics-no-scan", "table", []],
  ["#/d/landscape?p=characteristics", "characteristics-empty", "stars", []],
  ["#/d/landscape?p=review", "review-none", "verdicts", ["review-new"]],
  ["#/d/landscape?p=reference", "reference-empty", "document", ["reference-starters-empty", "reference-new"]],
  ["#/d/landscape?p=import/talk", "talk-empty", "talk", []],
  ["#/catalog", "catalog-no-data", "table", []],
  ["#/history", "history-no-git", "history", []],
  ["#/settings/credentials", "credentials-empty", "keys", ["credential-new"]],
] as const;

/** Every shape of a picture that is painted in a colour the theme on screen has no name for; black is what a shape with no rule gets. */
const offTheme = (picture: Locator): Promise<string[]> =>
  picture.evaluate((svg) => {
    const names = new Set<string>();
    for (const sheet of document.styleSheets)
      for (const rule of sheet.cssRules) if (rule instanceof CSSStyleRule && /:root|\[data-theme/.test(rule.selectorText)) for (const p of rule.style) if (p.startsWith("--")) names.add(p);
    const probe = document.body.appendChild(document.createElement("i"));
    const known = new Set<string>(["none"]);
    for (const n of names) {
      probe.style.color = "";
      probe.style.color = `var(${n})`;
      known.add(getComputedStyle(probe).color);
    }
    // What the page itself writes in is no answer: a name that is no colour gives it.
    probe.remove();
    const shapes = [...svg.querySelectorAll("rect, circle, path, ellipse, line, polygon, polyline")];
    if (shapes.length < 5) return [`only ${shapes.length} shapes`];
    return shapes.flatMap((e) => {
      const { fill, stroke } = getComputedStyle(e);
      const bad = [fill, stroke].filter((c) => !known.has(c) || c === "rgb(0, 0, 0)");
      return bad.length || (fill === "none" && stroke === "none") ? [`${e.tagName}.${e.getAttribute("class")}: ${fill}, ${stroke}`] : [];
    });
  });

/** All of a thing is in the window, and nothing lies over its middle. */
async function inSight(page: Page, thing: Locator, what: string): Promise<void> {
  await expect(thing, what).toBeVisible();
  const { width, height } = page.viewportSize()!;
  const seen = await thing.evaluate((e) => {
    const r = e.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, free: !!top && (e.contains(top) || top.contains(e)) };
  });
  expect(seen.free, `${what} is covered`).toBe(true);
  expect(seen.left >= 0 && seen.top >= 0 && seen.right <= width && seen.bottom <= height, `${what} is in the window: ${JSON.stringify(seen)}`).toBe(true);
}

test.describe("in an empty project", () => {
  test.use({ project: "empty" });

  test("each empty page has the picture of its kind, which a screen reader does not hear of, in the colours of both themes", async ({ page }) => {
    await page.getByTestId("breadcrumb").waitFor();
    const drawn: Record<string, string[]> = {};
    for (const theme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      for (const [at, testId, kind] of PAGES) {
        await go(page, at);
        const empty = page.getByTestId(testId);
        const picture = empty.locator("svg.empty-picture");
        await expect(picture, at).toHaveCount(1);
        await expect(picture, at).toHaveAttribute("data-picture", kind);
        await expect(picture, at).toHaveAttribute("aria-hidden", "true");
        await expect(empty.getByRole("img"), at).toHaveCount(0);
        expect(await empty.ariaSnapshot(), at).not.toMatch(/img|graphics|svg/);
        expect(await picture.evaluate((e) => e.textContent), `${at}: a text in the picture`).toBe("");
        expect(await offTheme(picture), `${at}, ${theme}`).toEqual([]);
        (drawn[at] ??= []).push(await picture.evaluate((e) => [...e.querySelectorAll("*")].map((s) => getComputedStyle(s).fill + getComputedStyle(s).stroke).join()));
      }
    }
    for (const [at, [dark, light]] of Object.entries(drawn)) expect(dark, `${at} has colours of its own for each theme`).not.toBe(light);
  });

  test("in a window of 1024x700 the words, and each button of the page, are in sight below the picture", async ({ page }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await sizeTo(page, 1024, 700);
    for (const [at, testId, , buttons] of PAGES) {
      await go(page, at);
      const empty = page.getByTestId(testId);
      await expect(empty.locator("svg.empty-picture"), at).toBeVisible();
      await inSight(page, empty.getByRole("heading"), `the heading of ${at}`);
      await inSight(page, empty.locator("p").last(), `the words of ${at}`);
      for (const b of buttons) await inSight(page, page.getByTestId(b), `${b} of ${at}`);
      for (const [i, link] of (await empty.locator("a, button").all()).entries()) await inSight(page, link, `way ${i + 1} on from ${at}`);
    }
  });
});

test.describe("on the home page of an empty hub", () => {
  test.use({ hubKind: "empty" });
  test("there are cards above the words, and New project is in sight in a window of 1024x700", async ({ browser, hub }) => {
    const page = await browser.newPage();
    await page.setViewportSize({ width: 1024, height: 700 });
    await openHubPage(page, hub, "home");
    const picture = page.getByTestId("home-empty").locator("svg.empty-picture");
    await expect(picture).toHaveAttribute("data-picture", "cards");
    await expect(picture).toHaveAttribute("aria-hidden", "true");
    expect(await offTheme(picture)).toEqual([]);
    await inSight(page, page.getByTestId("home-empty").getByRole("heading"), "the heading");
    await inSight(page, page.getByTestId("project-new"), "New project");
    await page.close();
  });
});

test("no picture where only a filter or a search hides everything", async ({ page, server }) => {
  const file = path.join(server.root, "architecture", "workspace.json");
  fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/(\\"sensitive\\": ?)true/g, "$1false"));
  await page.reload();
  await page.getByTestId("breadcrumb").waitFor();
  const none = async (what: string) => expect(await page.locator("svg.empty-picture").count(), what).toBe(0);
  await go(page, "#/d/landscape?p=access");
  await page.getByLabel("Sensitive data only").check();
  await expect(page.getByTestId("access-empty")).toContainText("No data matches the filters");
  await none("Data access");
  await go(page, "#/catalog");
  await page.getByTestId("data-filter-sensitive").click();
  await expect(page.getByTestId("catalog-no-match")).toBeVisible();
  await none("the catalog");
  for (const p of ["model", "notes", "characteristics", "metrics"]) {
    await go(page, `#/d/landscape?p=${p}`);
    const search = page.locator('.page input[type="search"]').first();
    if ((await search.count()) === 0) continue;
    await search.fill("zzqqzz");
    await page.waitForTimeout(150);
    await none(p);
  }
});
