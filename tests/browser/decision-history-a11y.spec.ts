/** Decisions and History for the keyboard, a screen reader and a small window (REC-04, DRF-06): what each pencil and each link of the history is called, the one line that is read out, a pencil that shows once it has the focus, and no page that scrolls sideways at 200% zoom or 420 px. */

import type { Locator, Page } from "@playwright/test";
import { expect, openPart, outsideWindow, sizeTo, test } from "./fixtures.js";
import { call, cleanGit, commitAll, meanwhile, showDecision } from "./decisionHelpers.js";

cleanGit(test);

/** The words of the parts. By its address: the types of the tests do not read what this file imports in turn. */
let DECISION_PARTS: Record<string, { what: string }> = {};
test.beforeAll(async () => {
  const at: string = "../../ui/src/common/decisionText.js";
  ({ DECISION_PARTS } = await import(at));
});

const record = (page: Page): Locator => page.getByTestId("decision-record");

/** What a screen reader says of each button and link in `root`: its accessible name, and where a link leads. */
const named = (root: Locator): Promise<{ role: string; name: string; leads: string }[]> =>
  root.evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>("button, a[href]")].map((b) => ({
      role: b.tagName === "A" ? "link" : "button",
      name: (b.getAttribute("aria-label") ?? b.textContent ?? "").trim(),
      leads: b.getAttribute("href") ?? b.dataset.testid ?? "",
    })),
  );

test("each pencil says what it changes, each offer what it adds, and no two of them are called the same", async ({ page, server }) => {
  for (const id of ["0002", "0004", "0005", "0006", "0007"]) {
    await showDecision(page, server, id);
    const all = await named(record(page));
    expect(all.length).toBeGreaterThan(10);
    for (const { name, leads } of all) expect(name, leads).not.toBe("");
    const parts = all.filter((x) => /^decision-(change|add)-/.test(x.leads));
    for (const { name, leads } of parts) {
      const [, verb, part] = /^decision-(change|add)-(.*)$/.exec(leads)!;
      const { what } = DECISION_PARTS[part!]!;
      // A fact that is a button says its value too: "Change the date: 2026-02-04".
      expect(name).toMatch(new RegExp(`^${verb === "change" ? "Change" : "Add"} (${what}|where it stands)(:|$)`));
    }
    expect(new Set(parts.map((x) => x.name)).size).toBe(parts.length);
  }
});

test("a pencil shows when it has the focus, not only under the pointer", async ({ page, server }) => {
  await showDecision(page, server, "0002");
  const pencil = page.getByTestId("decision-change-consequences");
  await page.mouse.move(2, 2);
  await page.getByTestId("decision-change-context").focus();
  // Reached with Tab, as somebody without a pointer does.
  for (let i = 0; i < 12 && !(await pencil.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(pencil).toBeFocused();
  await expect.poll(() => pencil.evaluate((e) => Number(getComputedStyle(e).opacity))).toBe(1);
  expect(await pencil.evaluate((e) => getComputedStyle(e).outlineStyle !== "none" || getComputedStyle(e).boxShadow !== "none")).toBe(true);
});

test("one line is read out: which decision is shown and its status, and nothing for a part that is opened", async ({ page, server }) => {
  await showDecision(page, server, "0004");
  const line = page.locator(".dec-detail > [role=status]");
  await expect(line).toHaveCount(1);
  await expect(line).toHaveText(/^Decision 0004, .+: Proposed$/);
  // The document is no live region: it would be read whole after each save.
  expect(await record(page).evaluate((e) => e.closest("[aria-live]") === null && e.querySelector("[aria-live]") === null)).toBe(true);
  await line.evaluate((e) => {
    const said: string[] = [];
    (window as any).said = said;
    new MutationObserver(() => said.push(e.textContent!)).observe(e, { childList: true, characterData: true, subtree: true });
  });
  const said = () => page.evaluate(() => (window as any).said as string[]);
  await openPart(page, "context");
  await page.getByTestId("decision-context").fill("Read by nobody");
  await page.getByTestId("decision-save").click();
  await expect(page.getByTestId("decision-editor")).toHaveCount(0);
  expect(await said()).toEqual([]);
  await page.getByTestId("decision-reject").click();
  await expect(line).toHaveText(/: Rejected$/);
  expect(await said()).toHaveLength(1);
  await page.getByTestId("decision-0002").click();
  await expect(line).toHaveText(/^Decision 0002, .+: Accepted$/);
  expect(await said()).toHaveLength(2);
});

test("the links of a history say what each commit did, with a list, a heading and the time beside them", async ({ page, server }) => {
  commitAll(server.root, "first");
  await meanwhile(server, "0004", { context: "A second look" });
  const second = commitAll(server.root, "second");
  await showDecision(page, server, "0004");
  const history = page.getByRole("region", { name: /^History/ });
  await expect(history.getByRole("heading", { level: 3 })).toHaveText(/^History\s*$/);
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await expect(history.getByRole("link").first()).toHaveAccessibleName("Context changed");
  await expect(history.getByRole("listitem").first().locator("time")).toHaveAttribute("datetime", /^\d{4}-\d\d-\d\dT/);
  await expect(history.getByRole("listitem").first()).toContainText("Ann");

  await page.goto(`${server.url}#/history`);
  const commit = page.getByTestId(`commit-${second.slice(0, 7)}`);
  await expect(commit.getByRole("heading", { level: 2 })).toHaveText("second");
  // The name alone is the link; what happened to it stands around it.
  await expect(commit.locator(".hist-says").getByRole("link")).toHaveAccessibleName(/^0004 /);
  for (const { name } of await named(page.getByTestId("history-page"))) expect(name).not.toBe("");
  // A mark that is only a picture is not read, and does not say more than the words.
  expect(await commit.locator(".hist-mark svg").evaluateAll((all) => all.every((s) => s.getAttribute("aria-hidden") === "true"))).toBe(true);
});

/** What sticks out to the right: of the window, or of a part of the page that scrolls. */
const sideways = (page: Page, root: string): Promise<string[]> =>
  page.evaluate((sel) => {
    const out: string[] = [];
    const name = (e: Element) => `${e.tagName.toLowerCase()}.${(e.getAttribute("class") ?? "").replace(/ /g, ".")}`;
    for (const e of document.querySelectorAll<HTMLElement>(`${sel}, ${sel} *`)) {
      const s = getComputedStyle(e);
      if (s.position === "absolute" && s.clipPath !== "none") continue; // only for a screen reader
      if (e.scrollWidth > e.clientWidth + 1 && ["auto", "scroll"].includes(s.overflowX) && !["PRE", "TEXTAREA"].includes(e.tagName)) out.push(`${name(e)} scrolls by ${e.scrollWidth - e.clientWidth}`);
      const r = e.getBoundingClientRect();
      if (r.width && r.right > window.innerWidth + 1 && !e.closest(".visually-hidden, .sr-only, pre")) out.push(`${name(e)} ends ${Math.round(r.right - window.innerWidth)} beyond the window`);
    }
    // What sticks out of a box without making it wider shows in what scrolls around the page.
    for (let e = document.querySelector(sel)?.parentElement; e; e = e.parentElement)
      if (e.scrollWidth > e.clientWidth + 1) out.push(`${name(e)}, around it, scrolls by ${e.scrollWidth - e.clientWidth}`);
    return out.slice(0, 8);
  }, root);

const fits = async (page: Page, what: string, root: string): Promise<void> => {
  expect(await sideways(page, root), what).toEqual([]);
  expect((await outsideWindow(page)).x, what).toBeLessThanOrEqual(0);
};
const PAGE = '[data-testid="decisions-page"]';

/** A window at 200% zoom has half the pixels of the one it stands for; 420 px is a small phone or a narrow column. */
const SIZES = [
  ["200% zoom", 750, 475],
  ["420 px", 420, 800],
] as const;
/** The name of a class, as a title or an alternative can hold it, and where its file is. */
const LONG = "PaymentConfirmationNotificationServiceImplementation";
const FILE = `src/main/java/com/bigbank/payments/service/${LONG}.java`;
for (const [name, width, height] of SIZES)
  test.describe(name, () => {
    test("each decision of the demo fits, and each part of one while it is open, with its buttons", async ({ page, server }) => {
      test.setTimeout(120_000);
      await sizeTo(page, width, height);
      for (const id of ["0001", "0002", "0003", "0005", "0006", "0007", "0004"]) {
        await showDecision(page, server, id);
        await fits(page, id, PAGE);
      }
      const wide: Record<string, string[]> = {};
      for (const part of Object.keys(DECISION_PARTS)) {
        const opener = page.getByTestId(`decision-change-${part}`).or(page.getByTestId(`decision-add-${part}`));
        if (!(await opener.count())) continue; // another kind of decision has it
        await openPart(page, part);
        const out = await sideways(page, PAGE);
        if (out.length) wide[part] = out;
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("decision-editor")).toHaveCount(0);
      }
      // All of them at once: which part it is says where to look.
      expect(wide).toEqual({});
    });

    for (const [what, body] of Object.entries({
      "a title, tags and people": { title: `Split ${LONG}`, deciders: [LONG], tags: [LONG.toLowerCase()] },
      "a text": { context: `See https://example.com/${FILE}\n\n| Class | Lines |\n| --- | --- |\n| ${LONG} | 1 |`, consequences: LONG },
      "alternatives and when to revisit it": { alternatives: [{ name: LONG, whyNot: LONG, wouldChooseIf: [`${LONG} goes`], notes: LONG }], triggers: [{ text: LONG, met: false, alternative: LONG }] },
      links: {
        links: [
          { kind: "web", title: "Its page", target: `https://example.com/${FILE}`, note: "" },
          { kind: "code", title: "Its file", target: FILE, note: LONG, lines: { from: 1, to: 20 } },
        ],
      },
    }))
      test(`the name of a class or the path of its file in ${what} does not make the page scroll sideways`, async ({ page, server }) => {
        await meanwhile(server, "0004", body);
        await sizeTo(page, width, height);
        await showDecision(page, server, "0004");
        await fits(page, what, PAGE);
      });

    test("History fits, with long names in it", async ({ page, server }) => {
      // Longer than a line of the page at both sizes.
      const name = LONG + LONG;
      commitAll(server.root, "first");
      await call(server, "POST", "/elements", { kind: "softwareSystem", name });
      await meanwhile(server, "0004", { title: `Split ${name}`, context: "Other" });
      commitAll(server.root, `Split ${name}`);
      await sizeTo(page, width, height);
      await page.goto(`${server.url}#/history`);
      await page.getByTestId("history-list").waitFor();
      await expect(page.getByTestId("history-page")).toContainText(name);
      await fits(page, "History", '[data-testid="history-page"]');
    });
  });
