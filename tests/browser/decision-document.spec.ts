/** A decision as a document (REC-04): each of its parts opened where it stands, changed, saved and there after a reload; by keyboard alone; what Escape, leaving, Cancel, a refused save, undo and Ctrl/Cmd+S do with typed text; and where the focus is after each. */

import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, openPart, savePart, test, waitUntil } from "./fixtures.js";
import { addressOf, call, KEY, meanwhile, showDecision, stored } from "./decisionHelpers.js";

const editor = (page: Page): Locator => page.getByTestId("decision-editor");
const record = (page: Page): Locator => page.getByTestId("decision-record");
/** The button that opens a part, or the one that adds it. */
const opener = (page: Page, part: string): Locator => page.getByTestId(`decision-change-${part}`).or(page.getByTestId(`decision-add-${part}`));

/** The window comes back from another program: the page asks whether the files have changed. */
const comeBack = (page: Page): Promise<unknown> => page.evaluate(() => window.dispatchEvent(new Event("focus")));

/** How a part is changed, in which decision of the demo, what it says then, and what is stored. */
interface PartTest {
  id: string;
  /** Saved with Enter or by leaving it; else it has a Save button. */
  line?: true;
  change(page: Page): Promise<void>;
  shows: string;
  is(d: any): unknown;
  value: unknown;
}
const field = (page: Page, part: string) => page.getByTestId(`decision-${part}`);
const typed = (part: string, text: string) => (page: Page) => field(page, part).fill(text);

const PARTS: Record<string, PartTest> = {
  title: { id: "0002", line: true, change: typed("title", "Publish payments on Kafka"), shows: "Publish payments on Kafka", is: (d) => d.title, value: "Publish payments on Kafka" },
  kind: {
    id: "0002",
    change: async (page) => {
      await page.getByTestId("decision-kind").selectOption("policy");
      await field(page, "applies-to").fill("Every team");
    },
    shows: "Every team",
    is: (d) => [d.kind, d.appliesTo],
    value: ["policy", "Every team"],
  },
  date: { id: "0002", line: true, change: typed("date", "2026-11-30"), shows: "2026-11-30", is: (d) => d.date, value: "2026-11-30" },
  "review-by": { id: "0002", line: true, change: typed("review-by", "2027-05-31"), shows: "2027-05-31", is: (d) => d.reviewBy, value: "2027-05-31" },
  "decide-by": { id: "0004", line: true, change: typed("decide-by", "2027-04-30"), shows: "2027-04-30", is: (d) => d.decideBy, value: "2027-04-30" },
  expires: { id: "0005", line: true, change: typed("expires", "2027-06-30"), shows: "2027-06-30", is: (d) => d.expires, value: "2027-06-30" },
  "applies-to": { id: "0006", line: true, change: typed("applies-to", "All of our data"), shows: "All of our data", is: (d) => d.appliesTo, value: "All of our data" },
  deciders: { id: "0004", line: true, change: typed("deciders-input", "Ana"), shows: "Fraud team, Ana", is: (d) => d.deciders, value: ["Fraud team", "Ana"] },
  tags: { id: "0004", line: true, change: typed("tags-input", "vendors"), shows: "vendors", is: (d) => d.tags.at(-1), value: "vendors" },
  about: { id: "0004", line: true, change: async (page) => void (await page.getByTestId("decision-affects-add").selectOption("atm")), shows: "ATM", is: (d) => d.affects.at(-1), value: "atm" },
  replaces: {
    id: "0007",
    line: true,
    change: async (page) => void (await page.getByTestId("decision-supersedes-add").selectOption("0003")),
    shows: "0003 Build statements in a nightly batch",
    is: (d) => d.supersedes,
    value: ["0001", "0003"],
  },
  context: { id: "0002", change: typed("context", "Calls were lost.\n\n- twice"), shows: "Calls were lost.", is: (d) => d.context, value: "Calls were lost.\n\n- twice" },
  decision: { id: "0004", change: typed("decision", "We wait for the trial."), shows: "We wait for the trial.", is: (d) => d.decision, value: "We wait for the trial." },
  alternatives: {
    id: "0007",
    change: async (page) => {
      if (await page.getByTestId("decision-alt-0-name").inputValue()) await page.getByTestId("decision-alt-add").click();
      const last = page.locator('[data-testid^="decision-alt-"][data-testid$="-name"]').last();
      await last.fill("A signed cookie");
    },
    shows: "A signed cookie",
    is: (d) => d.alternatives.at(-1)?.name,
    value: "A signed cookie",
  },
  consequences: { id: "0004", change: typed("consequences", "The rules stay by hand."), shows: "The rules stay by hand.", is: (d) => d.consequences, value: "The rules stay by hand." },
  impacts: {
    id: "0004",
    change: async (page) => {
      await page.getByTestId("impact-0-name").selectOption("Security");
      await page.getByTestId("impact-0-value").fill("1");
    },
    shows: "Security +1",
    is: (d) => d.impacts,
    value: ["Security:+1"],
  },
  compliance: { id: "0004", change: typed("compliance", "Read each quarter."), shows: "Read each quarter.", is: (d) => d.compliance, value: "Read each quarter." },
  assumptions: { id: "0004", change: typed("assumption-new", "Both providers stay in business"), shows: "Both providers stay in business", is: (d) => d.assumptions.length, value: 1 },
  links: {
    id: "0004",
    change: async (page) => {
      await page.getByTestId("decision-link-0-title").fill("Trial plan");
      await page.getByTestId("decision-link-0-target").fill("https://example.com/trial");
    },
    shows: "Trial plan",
    is: (d) => d.links.map((l: any) => [l.kind, l.title, l.target]),
    value: [["web", "Trial plan", "https://example.com/trial"]],
  },
  attachments: {
    id: "0004",
    change: async (page) => {
      await editor(page)
        .getByTestId("attach-input")
        .setInputFiles({ name: "offer.txt", mimeType: "text/plain", buffer: Buffer.from("An offer") });
      await expect(editor(page)).toContainText("offer.txt");
    },
    shows: "offer.txt",
    is: (d) => (d.attachments ?? []).map((a: any) => a.name),
    value: ["offer.txt"],
  },
  triggers: {
    id: "0004",
    change: async (page) => void (await page.locator('[data-testid^="decision-trigger-"][data-testid$="-text"]').last().fill("Fraud doubles")),
    shows: "Fraud doubles",
    is: (d) => d.triggers.at(-1)?.text,
    value: "Fraud doubles",
  },
};

for (const [part, t] of Object.entries(PARTS))
  test(`the part "${part}" is changed where it stands, saved, and there after a reload; the focus is back on its button`, async ({ page, server }) => {
    await showDecision(page, server, t.id);
    const before = await stored(server, t.id);
    expect(t.is(before)).not.toEqual(t.value);
    await openPart(page, part);
    // Its first field has the focus, and it is the only part that is open.
    await expect(editor(page)).toHaveCount(1);
    expect(await editor(page).evaluate((e) => e.contains(document.activeElement))).toBe(true);
    await expect(editor(page)).toHaveAttribute("aria-label", /^[A-Z]/);
    await t.change(page);
    if (t.line) {
      await expect(page.getByTestId("decision-save")).toHaveCount(0);
      // A list of chips takes what is typed with the first Enter; a choice from a list is saved when it is left.
      if (["about", "replaces"].includes(part)) await page.keyboard.press("Tab");
      else await page.keyboard.press("Enter");
      if (["deciders", "tags"].includes(part)) await page.keyboard.press("Enter");
      await expect(editor(page)).toHaveCount(0);
      if (!["about", "replaces"].includes(part)) await expect(page.getByTestId(`decision-change-${part}`)).toBeFocused();
    } else {
      await savePart(page);
      await expect(page.getByTestId(`decision-change-${part}`)).toBeFocused();
    }
    await expect(record(page)).toContainText(t.shows);
    const after = await stored(server, t.id);
    expect(t.is(after)).toEqual(t.value);
    // Nothing else of the decision was sent or changed.
    const changed = Object.keys({ ...before, ...after }).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    const own: Record<string, string[]> = {
      kind: ["appliesTo", "kind"],
      "review-by": ["reviewBy"],
      "decide-by": ["decideBy"],
      "applies-to": ["appliesTo"],
      about: ["affects"],
      replaces: ["supersedes"],
    };
    expect(changed.sort()).toEqual(own[part] ?? [part]);
    await page.reload();
    await expect(record(page)).toContainText(t.shows);
    await expect(editor(page)).toHaveCount(0);
  });

test("every part has a button to change it or to add it, and an empty one is offered once", async ({ page, server }) => {
  await call(server, "POST", "/decisions", { title: "Nothing written yet" });
  const parts = Object.keys(PARTS);
  // What a kind of decision asks for is there in a decision of that kind.
  for (const [id, own] of Object.entries({ "0008": "kind", "0004": "decide-by", "0005": "expires", "0006": "applies-to", "0007": "replaces" })) {
    await showDecision(page, server, id);
    for (const part of [...parts.filter((p) => !["decide-by", "expires", "applies-to", "replaces"].includes(p)), own]) await expect(opener(page, part), `${part} of ${id}`).toHaveCount(1);
  }
});

test.describe("by keyboard alone", () => {
  test("one line of text, a day, chips, a list to choose from, a long text and rows", async ({ page, server }) => {
    const { keyboard } = page;
    await showDecision(page, server, "0004");
    // From the title a Tab goes to its button: no part needs the pointer.
    await page.getByTestId("decision-change-title").focus();
    await keyboard.press("Enter");
    // A short text is selected, to be written anew.
    await keyboard.type("Which fraud provider");
    await keyboard.press("Enter");
    await expect(page.getByTestId("decision-change-title")).toBeFocused();

    await page.getByTestId("decision-change-deciders").focus();
    await keyboard.press("Enter");
    await expect(page.getByTestId("decision-deciders-input")).toBeFocused();
    await keyboard.type("Ana");
    await keyboard.press("Enter");
    await keyboard.type("Bo");
    await keyboard.press("Enter");
    // Backspace in the empty field takes the last one back.
    await keyboard.press("Backspace");
    await keyboard.press("Enter");
    await expect(page.getByTestId("decision-change-deciders")).toBeFocused();

    await page.getByTestId("decision-change-context").focus();
    await keyboard.press("Enter");
    // A long text goes on at its end, Enter is a new line, and Tab leads to Cancel and Save.
    await keyboard.press("Enter");
    await keyboard.type("One more line.");
    await keyboard.press("Tab");
    await expect(page.getByTestId("decision-cancel")).toBeFocused();
    await keyboard.press("Tab");
    await expect(page.getByTestId("decision-save")).toBeFocused();
    await keyboard.press("Enter");
    await expect(page.getByTestId("decision-change-context")).toBeFocused();

    await page.getByTestId("decision-add-triggers").focus();
    await keyboard.press("Enter");
    await keyboard.type("First");
    await page.getByTestId("decision-trigger-add").focus();
    await keyboard.press("Enter");
    await expect(page.getByTestId("decision-trigger-1-text")).toBeFocused();
    await keyboard.type("Second");
    await keyboard.press("Enter");
    // Enter in a row saves, as Save does.
    await expect(page.getByTestId("decision-change-triggers")).toBeFocused();
    await page.getByTestId("decision-trigger-1").focus();
    await keyboard.press("Space");
    await expect(page.getByTestId("decision-trigger-1")).toBeChecked();

    // Chosen from a list with its first letters, then left with Tab.
    await page.getByTestId("decision-change-about").focus();
    await keyboard.press("Enter");
    await expect(page.getByTestId("decision-affects-add").or(editor(page).getByRole("button").first())).not.toHaveCount(0);
    await page.getByTestId("decision-affects-add").focus();
    await keyboard.type("ATM");
    await expect(editor(page)).toContainText("ATM");
    await keyboard.press("Tab");
    await expect(editor(page)).toHaveCount(0);

    // The status: the menu takes the focus, arrows go through it, Escape gives it back.
    await page.getByTestId("decision-status").focus();
    await keyboard.press("Enter");
    await expect(page.getByTestId("decision-status-accepted")).toBeFocused();
    await keyboard.press("ArrowDown");
    await expect(page.getByTestId("decision-status-rejected")).toBeFocused();
    await keyboard.press("Escape");
    await expect(page.getByTestId("decision-status")).toBeFocused();
    await expect(page.getByTestId("decisions-page")).toBeVisible();
    await page.getByTestId("decision-reject").focus();
    await keyboard.press("Enter");
    // Accept and Reject are gone: the focus is on the status.
    await expect(page.getByTestId("decision-reject")).toHaveCount(0);
    await expect(page.getByTestId("decision-status")).toBeFocused();

    const d = await stored(server, "0004");
    expect(d).toMatchObject({ title: "Which fraud provider", deciders: ["Fraud team", "Ana"], status: "rejected" });
    expect(d.context).toMatch(/\nOne more line\.$/);
    expect(d.triggers.map((x: any) => [x.text, x.met])).toEqual([
      ["First", false],
      ["Second", true],
    ]);
    expect(d.affects).toContain("atm");
  });
});

test.describe("typed text that is not saved", () => {
  test("one line: Escape brings the old text back, and leaving it saves it", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    const old = await stored(server, "0002");
    for (const part of ["title", "date", "deciders"]) {
      await openPart(page, part);
      if (part === "deciders") {
        await page.getByTestId("decision-deciders-input").fill("Zoe");
        await page.keyboard.press("Enter");
      } else await field(page, part).fill(part === "date" ? "2026-01-01" : "Not this");
      await page.keyboard.press("Escape");
      await expect(editor(page), part).toHaveCount(0);
      await expect(page.getByTestId(`decision-change-${part}`), part).toBeFocused();
    }
    expect(await stored(server, "0002")).toEqual(old);
    // Left with Tab, and by a press elsewhere: also a name that is half typed.
    await openPart(page, "title");
    await field(page, "title").fill("Left with Tab");
    await page.keyboard.press("Tab");
    await expect(editor(page)).toHaveCount(0);
    await openPart(page, "deciders");
    await page.getByTestId("decision-deciders-input").fill("Zoe");
    await page.getByRole("heading", { name: "Context" }).click();
    await expect(editor(page)).toHaveCount(0);
    await waitUntil(async () => (await stored(server, "0002")).deciders.includes("Zoe"));
    expect((await stored(server, "0002")).title).toBe("Left with Tab");
  });

  test("a title cannot be empty: it says so, and the field keeps the focus", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    await openPart(page, "title");
    await field(page, "title").fill("  ");
    await page.keyboard.press("Enter");
    await expect(editor(page).getByRole("alert")).toHaveText("A decision needs a title.");
    await expect(field(page, "title")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(editor(page)).toHaveCount(0);
    expect((await stored(server, "0002")).title).toContain("Kafka");
  });

  test("a day that is cleared is taken away, but for the day of the decision, which it keeps and says so", async ({ page, server }) => {
    await showDecision(page, server, "0004");
    await openPart(page, "decide-by");
    await field(page, "decide-by").fill("");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("decision-add-decide-by")).toBeFocused();
    expect((await stored(server, "0004")).decideBy).toBe("");
    const { date } = await stored(server, "0004");
    await openPart(page, "date");
    await field(page, "date").fill("");
    await page.keyboard.press("Enter");
    // Not without a word: the person sees that nothing was saved.
    await expect(editor(page).getByRole("alert").or(page.getByTestId("error")).first()).toBeVisible();
    expect((await stored(server, "0004")).date).toBe(date);
  });

  test("a long text: Cancel and Escape ask first, and each answer does what it says", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    const old = (await stored(server, "0002")).context;
    const dialog = page.getByTestId("dialog");
    await openPart(page, "context");
    // Nothing typed: no question.
    await page.getByTestId("decision-cancel").click();
    await expect(editor(page)).toHaveCount(0);
    await expect(page.getByTestId("decision-change-context")).toBeFocused();
    for (const how of ["cancel", "escape"]) {
      await openPart(page, "context");
      await field(page, "context").fill(`Half typed, ${how}`);
      const leave = () => (how === "cancel" ? page.getByTestId("decision-cancel").click() : page.keyboard.press("Escape"));
      await leave();
      await expect(dialog).toContainText("This decision has changes that are not saved.");
      await dialog.getByTestId("dialog-cancel").click();
      await expect(field(page, "context")).toHaveValue(`Half typed, ${how}`);
      await field(page, "context").focus();
      await leave();
      await dialog.getByTestId("dialog-confirm").click();
      await expect(editor(page)).toHaveCount(0);
      await expect(page.getByTestId("decision-change-context")).toBeFocused();
    }
    // Leaving the field does nothing.
    await openPart(page, "context");
    await field(page, "context").fill("Still typing");
    await page.getByRole("heading", { name: "History" }).or(page.locator(".dec-file")).first().click();
    await expect(field(page, "context")).toHaveValue("Still typing");
    expect((await stored(server, "0002")).context).toBe(old);
  });

  test("another part: a line is saved, a long text asks, and Go back has the focus in it", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    await openPart(page, "title");
    await field(page, "title").fill("On the way");
    await page.getByTestId("decision-change-context").click();
    await expect(field(page, "context")).toBeFocused();
    await expect(page.locator(".dec-title")).toHaveText("On the way");
    expect((await stored(server, "0002")).title).toBe("On the way");

    await field(page, "context").fill("Long and not saved");
    await page.getByTestId("decision-change-consequences").click();
    const dialog = page.getByTestId("dialog");
    await expect(dialog).toContainText("not saved");
    await dialog.getByTestId("dialog-cancel").click();
    await expect(field(page, "context")).toHaveValue("Long and not saved");
    await expect(field(page, "context")).toBeFocused();
    await page.getByTestId("decision-change-consequences").click();
    await dialog.getByTestId("dialog-confirm").click();
    await expect(field(page, "consequences")).toBeFocused();
    await expect(field(page, "context")).toHaveCount(0);
    await expect(record(page)).not.toContainText("Long and not saved");
  });

  test("a line that the server refuses keeps the next part closed, with its text", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    await page.route("**/api/decisions/0002", (r) => (r.request().method() === "PUT" ? r.fulfill({ status: 422, json: { detail: "Not today." } }) : r.continue()));
    await openPart(page, "title");
    await field(page, "title").fill("Refused title");
    await page.getByTestId("decision-change-context").click();
    await expect(page.getByText("Not today.").first()).toBeVisible();
    await expect(field(page, "title")).toHaveValue("Refused title");
    await expect(field(page, "context")).toHaveCount(0);
    // A long text too, with Save; and once the server takes it, it is saved.
    await field(page, "title").press("Escape");
    await openPart(page, "context");
    await field(page, "context").fill("Refused text");
    await page.getByTestId("decision-save").click();
    await expect(page.getByText("Not today.").first()).toBeVisible();
    await expect(field(page, "context")).toHaveValue("Refused text");
    await expect(page.getByTestId("decision-save")).not.toHaveAttribute("aria-disabled", "true");
    await page.unroute("**/api/decisions/0002");
    await savePart(page);
    expect((await stored(server, "0002")).context).toBe("Refused text");
  });

  test("Back, a decision in the text, the list and a reload ask about a long text; Go back leaves everything as it was", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    await page.getByTestId("decision-0007").click();
    await expect(record(page).locator(".dec-num").first()).toHaveText("0007");
    const here = page.url();
    await openPart(page, "context");
    await field(page, "context").fill("Not saved yet");
    const dialog = page.getByTestId("dialog");
    const leaves: [string, () => Promise<unknown>][] = [
      [
        "a decision it replaces",
        () =>
          record(page)
            .getByRole("button", { name: /^0001 / })
            .first()
            .click(),
      ],
      ["the list", () => page.getByTestId("decision-0003").click()],
      ["Back", () => page.evaluate(() => window.history.back())],
      ["the diagram", () => page.getByTestId("decisions-close").click()],
      ["an address with another version", () => page.evaluate(() => (window.location.hash = window.location.hash.replace("?", "?m=ref%3AHEAD&")))],
    ];
    for (const [what, leave] of leaves) {
      await leave();
      await expect(dialog, what).toContainText("not saved");
      await dialog.getByTestId("dialog-cancel").click();
      await expect(dialog).toHaveCount(0);
      await expect(field(page, "context"), what).toHaveValue("Not saved yet");
      expect(page.url(), what).toBe(here);
    }
    await page.getByTestId("decision-0003").click();
    await dialog.getByTestId("dialog-confirm").click();
    await expect(record(page).locator(".dec-num").first()).toHaveText("0003");
    await expect(editor(page)).toHaveCount(0);
    expect((await stored(server, "0007")).context).not.toContain("Not saved yet");
  });

  test("a line that is typed when another decision is opened is saved to its own decision", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    await openPart(page, "title");
    await field(page, "title").fill("Typed and left");
    await page.getByTestId("decision-0003").click();
    await expect(record(page).locator(".dec-num").first()).toHaveText("0003");
    await waitUntil(async () => (await stored(server, "0002")).title === "Typed and left");
    expect((await stored(server, "0003")).title).toContain("nightly batch");
  });

  test("Ctrl/Cmd+S saves the open part, from its field and from elsewhere on the page", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    await openPart(page, "context");
    await field(page, "context").fill("Saved with keys");
    await page.keyboard.press("ControlOrMeta+s");
    await expect(editor(page)).toHaveCount(0);
    await expect(page.getByTestId("decision-change-context")).toBeFocused();
    await openPart(page, "consequences");
    await field(page, "consequences").fill("Saved from the list");
    await page.getByTestId("decision-0003").focus();
    await page.keyboard.press("ControlOrMeta+s");
    await expect(editor(page)).toHaveCount(0);
    // A tag that is half typed is part of it.
    await openPart(page, "tags");
    await page.getByTestId("decision-tags-input").fill("half");
    await page.keyboard.press("ControlOrMeta+s");
    await expect(editor(page)).toHaveCount(0);
    expect(await stored(server, "0002")).toMatchObject({ context: "Saved with keys", consequences: "Saved from the list", tags: expect.arrayContaining(["half"]) });
    // With nothing to save it says so, and the part stays.
    await openPart(page, "context");
    await page.keyboard.press("ControlOrMeta+s");
    await expect(editor(page)).toHaveCount(1);
  });
});

test.describe("while a part is open", () => {
  test("an undo of another part keeps the typed text, and the save of it does not bring back what was undone", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    const { title } = await stored(server, "0002");
    await openPart(page, "title");
    await field(page, "title").fill("To be undone");
    await page.keyboard.press("Enter");
    await expect(page.locator(".dec-title")).toHaveText("To be undone");
    await openPart(page, "context");
    await field(page, "context").fill("Typed during the undo");
    // The key belongs to the text while the focus is in it, and to the model from anywhere else.
    await page.getByTestId("decision-0002").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator(".dec-title")).toHaveText(title);
    await expect(field(page, "context")).toHaveValue("Typed during the undo");
    await savePart(page);
    expect(await stored(server, "0002")).toMatchObject({ title, context: "Typed during the undo" });
  });

  test("a change of the file on disk shows around the open part, and the typed text stays", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    await openPart(page, "context");
    await field(page, "context").fill("Typed here");
    const dir = path.join(server.root, "architecture/decisions");
    const file = path.join(
      dir,
      fs.readdirSync(dir).find((f) => f.startsWith("0002"))!,
    );
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/^## Consequences\n\n.*$/m, "## Consequences\n\nWritten in an editor."));
    // The page looks at the files when the window comes back, but not while somebody types: then as the field is left.
    await comeBack(page);
    await expect(record(page)).not.toContainText("Written in an editor.");
    await page.getByTestId("decision-0002").focus();
    await expect(record(page)).toContainText("Written in an editor.");
    await expect(field(page, "context")).toHaveValue("Typed here");
    await savePart(page);
    expect(await stored(server, "0002")).toMatchObject({ context: "Typed here", consequences: expect.stringMatching(/^Written in an editor\./) });
  });

  test("a decision that is deleted meanwhile: the page says that it is gone, and the text can be copied", async ({ page, server }) => {
    await showDecision(page, server, "0003");
    await openPart(page, "context");
    await field(page, "context").fill("Typed for nothing");
    await call(server, "DELETE", "/decisions/0003");
    await page.getByTestId("decision-save").click();
    await expect(page.getByTestId("error")).toContainText("0003");
    // The text is there still, or can be copied: it is the only one there is.
    await expect(async () => {
      const kept = (await field(page, "context").count()) ? await field(page, "context").inputValue() : "";
      if (kept !== "Typed for nothing") await expect(page.getByTestId("error-action")).toHaveText("Copy what you typed", { timeout: 100 });
    }).toPass({ timeout: 4000 });
  });

  test("a decision that is deleted meanwhile, seen as the window comes back: the typed text is not taken away without a word", async ({ page, server }) => {
    await showDecision(page, server, "0003");
    await openPart(page, "context");
    await field(page, "context").fill("Typed for nothing");
    // The focus is not in the field: the page looks at once.
    await page.getByTestId("decision-0003").focus();
    await call(server, "DELETE", "/decisions/0003");
    const asked = page.waitForResponse((r) => r.url().endsWith("/api/state"));
    await comeBack(page);
    await asked;
    await expect(page.getByTestId("error")).toBeVisible();
    const kept = (await field(page, "context").count()) ? await field(page, "context").inputValue() : "";
    if (kept !== "Typed for nothing") await expect(page.getByTestId("error-action")).toHaveText("Copy what you typed");
  });

  test("a part with several fields keeps them all when the decision is gone at the save, and a second save says the same", async ({ page, server }) => {
    await showDecision(page, server, "0004");
    await openPart(page, "alternatives");
    await page.getByTestId("decision-alt-0-name").fill("Another provider");
    await page.getByTestId("decision-alt-0-if").fill("They sign");
    await call(server, "DELETE", "/decisions/0004");
    for (let i = 0; i < 2; i++) {
      await page.getByTestId("decision-save").click();
      await expect(page.getByTestId("error")).toContainText("Decision 0004 is not there any more.");
      await expect(page.getByTestId("decision-alt-0-name")).toHaveValue("Another provider");
      await expect(page.getByTestId("decision-alt-0-if")).toHaveValue("They sign");
      await page.waitForTimeout(300);
    }
    await expect(editor(page)).toBeVisible();
    // Given up, there is nothing to keep: the page shows how it is.
    await page.getByTestId("decision-cancel").click();
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("decision-0004")).toHaveCount(0);
  });

  test("with no part open, a status for a decision that is gone brings the page up to date", async ({ page, server }) => {
    await showDecision(page, server, "0004");
    // Somebody deletes it just as the button is pressed: earlier, and the page may have seen it by itself.
    await page.route("**/api/decisions/0004", async (route) => {
      if ((await call(server, "GET", "/decisions")).some((d: { id: string }) => d.id === "0004")) await call(server, "DELETE", "/decisions/0004");
      await route.continue();
    });
    await page.getByTestId("decision-accept").click();
    await expect(page.getByTestId("error")).toContainText("No decision 0004.");
    await expect(page.getByTestId("decision-0004")).toHaveCount(0);
  });

  test("a decision whose file could not be read before says nothing of a part that was removed, while a new one is typed", async ({ page, server }) => {
    const dir = path.join(server.root, "architecture/decisions");
    const file = path.join(
      dir,
      fs.readdirSync(dir).find((f) => f.startsWith("0003"))!,
    );
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/^---\n/, "---\n<<<<<<< ours\n"));
    await page.goto(`${server.url}#/d/landscape?p=decisions/0003`);
    await expect(page.getByTestId("decision-error")).toBeVisible();
    await page.getByTestId("decision-new").click();
    await page.getByTestId("decision-new-title").fill("Keep the reports");
    await page.getByTestId("decision-new-cancel").focus();
    await call(server, "PUT", "/decisions/0002", { title: "Changed elsewhere" });
    await comeBack(page);
    await expect(page.getByTestId("decision-0002")).toContainText("Changed elsewhere");
    await expect(page.getByTestId("error")).toHaveCount(0);
    await expect(page.getByTestId("decision-new-title")).toHaveValue("Keep the reports");
  });

  test("a decision that the search opens takes the place of the form for a new one, and a title that is typed there is asked about", async ({ page, server }) => {
    await showDecision(page, server, "0004");
    const find = async (words: string, id: string) => {
      // While something is typed the keys are the field's.
      await page.getByTestId("decision-new-cancel").focus();
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("search-input").fill(words);
      await page.getByTestId(`result-decision-${id}`).click();
    };
    await page.getByTestId("decision-new").click();
    await expect(page.getByTestId("decision-new-form")).toBeVisible();
    await find("Mask personal data", "0006");
    await expect(record(page).locator(".dec-num").first()).toHaveText("0006");
    await expect(page.getByTestId("decision-new-form")).toHaveCount(0);
    // The search gave the focus back to a button of the form, which is gone.
    await expect(page.locator(".dec-title")).toBeFocused();
    // Also the decision that the form had taken the place of.
    await page.getByTestId("decision-new").click();
    await find("Mask personal data", "0006");
    await expect(page.getByTestId("decision-new-form")).toHaveCount(0);

    await page.getByTestId("decision-new").click();
    await page.getByTestId("decision-new-title").fill("Keep the reports");
    await find("fraud scoring", "0004");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("decision-new-title")).toHaveValue("Keep the reports");
    await find("fraud scoring", "0004");
    await page.getByTestId("dialog-confirm").click();
    await expect(record(page).locator(".dec-num").first()).toHaveText("0004");
    await expect(page.getByTestId("decision-new-form")).toHaveCount(0);
  });

  test("another part is not opened for a decision that is gone, however slow the server is: what is typed there would go with it", async ({ page, server }) => {
    await showDecision(page, server, "0004");
    await openPart(page, "context");
    await field(page, "context").fill("Typed for nothing");
    await call(server, "DELETE", "/decisions/0004");
    await page.getByTestId("decision-save").click();
    await expect(page.getByTestId("error")).toContainText("Decision 0004 is not there any more.");
    let through!: () => void;
    const held = new Promise<void>((done) => (through = done));
    await page.route("**/api/state", async (route) => {
      await held;
      await route.continue();
    });
    const asked = page.waitForRequest("**/api/state");
    await opener(page, "consequences").click();
    await page.getByTestId("dialog-confirm").click();
    await asked;
    await page.waitForTimeout(300);
    await expect(editor(page)).toHaveCount(0);
    through();
    await expect(page.getByTestId("decision-0004")).toHaveCount(0);
    await expect(editor(page)).toHaveCount(0);
    await expect(page.getByTestId("error")).toContainText("Decision 0004 is not there any more.");
  });

  test("a part with nothing typed gives way to no other part either, when a status said that the decision is gone", async ({ page, server }) => {
    await showDecision(page, server, "0004");
    await openPart(page, "context");
    await page.route("**/api/decisions/0004", async (route) => {
      if ((await call(server, "GET", "/decisions")).some((d: { id: string }) => d.id === "0004")) await call(server, "DELETE", "/decisions/0004");
      await route.continue();
    });
    await page.getByTestId("decision-accept").click();
    await expect(page.getByTestId("error")).toContainText("Decision 0004 is not there any more.");
    await opener(page, "consequences").click();
    await expect(page.getByTestId("decision-0004")).toHaveCount(0);
    await expect(editor(page)).toHaveCount(0);
  });

  test("in a version that still has the decision, nothing says that it is gone", async ({ page, server }) => {
    const { id } = await call(server, "POST", "/drafts", { title: "Another way" });
    await showDecision(page, server, "0004");
    await openPart(page, "context");
    await field(page, "context").fill("Typed for nothing");
    await call(server, "DELETE", "/decisions/0004");
    await page.getByTestId("decision-save").click();
    await expect(page.getByTestId("error")).toContainText("Decision 0004 is not there any more.");
    // A slow answer about the version that is left would come after the other one is shown.
    await page.route("**/api/decisions/0004", async (route) => {
      if (route.request().headers()["x-dp-model"] !== `draft:${id}`) await new Promise((done) => setTimeout(done, 1000));
      await route.continue();
    });
    await page.getByTestId(`draft-${id}`).click();
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("draft-banner")).toBeVisible();
    await expect(record(page).locator(".dec-num").first()).toHaveText("0004");
    await page.waitForTimeout(1200);
    await expect(page.getByTestId("error")).toHaveCount(0);
  });

  test("a decision that is deleted while a new one is typed says nothing of an open part, and the page takes the change in", async ({ page, server }) => {
    await showDecision(page, server, "0003");
    await page.getByTestId("decision-new").click();
    await page.getByTestId("decision-new-title").fill("Keep the reports");
    await page.getByTestId("decision-new-cancel").focus();
    await call(server, "DELETE", "/decisions/0003");
    await comeBack(page);
    await expect(page.getByTestId("decision-0003")).toHaveCount(0);
    await expect(page.getByTestId("error")).toHaveCount(0);
    await expect(page.getByTestId("decision-new-title")).toHaveValue("Keep the reports");
  });

  test("a second assumption, typed while the first is on its way, is added too: with Enter, and with Save", async ({ page, server }) => {
    await showDecision(page, server, "0004");
    await openPart(page, "assumptions");
    let through!: () => void;
    let held = new Promise<void>((done) => (through = done));
    await page.route("**/api/checklist", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    const input = field(page, "assumption-new");
    await input.fill("First");
    await input.press("Enter");
    await input.fill("Second");
    await input.press("Enter");
    through();
    await expect(record(page).locator(".dec-fields .chip")).toHaveCount(2);
    await expect(input).toHaveValue("");
    held = new Promise<void>((done) => (through = done));
    await input.fill("Third");
    await input.press("Enter");
    await input.fill("Fourth");
    await page.getByTestId("decision-save").click();
    through();
    await expect(editor(page)).toHaveCount(0);
    for (const text of ["First", "Second", "Third", "Fourth"]) await expect(record(page)).toContainText(text);
    expect((await stored(server, "0004")).assumptions).toHaveLength(4);
  });

  test("a decision whose file cannot be read meanwhile keeps what is typed, at the save and as the window comes back, until the file is mended", async ({ page, server }) => {
    const dir = path.join(server.root, "architecture/decisions");
    const file = path.join(
      dir,
      fs.readdirSync(dir).find((f) => f.startsWith("0002"))!,
    );
    const whole = fs.readFileSync(file, "utf-8");
    await showDecision(page, server, "0002");
    await openPart(page, "context");
    await field(page, "context").fill("Typed here");
    fs.writeFileSync(file, whole.replace(/^---\n/, "---\n<<<<<<< ours\n"));
    await page.getByTestId("decision-save").click();
    await expect(page.getByTestId("error")).toContainText("The file of decision 0002 cannot be read now");
    await expect(field(page, "context")).toHaveValue("Typed here");
    await page.getByTestId("decision-0002").focus();
    const asked = page.waitForResponse((r) => r.url().endsWith("/api/state"));
    await comeBack(page);
    await asked;
    await expect(page.getByTestId("error")).toContainText("What you typed is still here.");
    await expect(field(page, "context")).toHaveValue("Typed here");
    fs.writeFileSync(file, whole);
    await savePart(page);
    expect(await stored(server, "0002")).toMatchObject({ context: "Typed here" });
  });
});

test("a text that looks like a key is asked about in one line, and Go back keeps the old one", async ({ page, server }) => {
  await showDecision(page, server, "0002");
  const { title } = await stored(server, "0002");
  await openPart(page, "title");
  await field(page, "title").fill("password: " + "hunter2hunter2");
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("dialog");
  await expect(dialog).toContainText("looks like it contains a password or key");
  await dialog.getByTestId("dialog-cancel").click();
  await expect(field(page, "title")).toBeFocused();
  expect((await stored(server, "0002")).title).toBe(title);
  await page.keyboard.press("Enter");
  await dialog.getByTestId("dialog-confirm").click();
  await expect(editor(page)).toHaveCount(0);
  expect((await stored(server, "0002")).title).toContain("password");
});

test("an alternative with a new name keeps its triggers, and the conditions can be watched as they are saved", async ({ page, server }) => {
  await meanwhile(server, "0004", {
    alternatives: [
      { name: "First provider", whyNot: "Slow", wouldChooseIf: ["It gets fast"], notes: "" },
      { name: "Second provider", whyNot: "", wouldChooseIf: [], notes: "Their notes" },
    ],
    triggers: [{ text: "It gets fast", met: false, alternative: "First provider" }],
  });
  await showDecision(page, server, "0004");
  await openPart(page, "alternatives");
  await page.getByTestId("decision-alt-0-name").fill("Provider A");
  await page.getByTestId("decision-alt-1-if").fill("They sign\n\nThey sign");
  await page.getByTestId("decision-watch-conditions").check();
  await savePart(page);
  expect((await stored(server, "0004")).triggers).toEqual([
    { text: "It gets fast", met: false, alternative: "Provider A" },
    { text: "They sign", met: false, alternative: "Second provider" },
  ]);
  // The field for notes stays while its text is cleared, also after a row above it was removed.
  await openPart(page, "alternatives");
  await page.getByRole("button", { name: "Remove this alternative: Provider A" }).click();
  const notes = editor(page).getByLabel("Notes");
  await notes.fill("");
  await expect(notes).toHaveCount(1);
});

test("the address of a decision opens it, and one that is not there says so", async ({ page, server }) => {
  await page.goto(addressOf(server, "0099"));
  await expect(page.getByTestId("decisions-page")).toContainText("There is no decision 0099 in this version of the model.");
  await expect(record(page)).toHaveCount(0);
  expect(page.url()).toContain(KEY);
});
