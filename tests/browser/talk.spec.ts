/** "Talk it through" (Wave 20) in the browser: the rounds, a run previewed and sent, answers by choice, words and keyboard, more questions, going deeper, and all of it still there after a reload. A fake backend; no model, no network. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { api, confirmDialog, expect, node, openDiagram, ROLE_USERS, signIn, test, type Server } from "./fixtures.js";

let run = 0;
/** A new run asks new things: dp leaves a repeated question out. */
const answer = (): string => {
  run++;
  const why = { text: "The model shows this system and its containers.", cites: [{ kind: "model", ref: "internet-banking-system" }] };
  return JSON.stringify({
    statements: [{ text: "Internet Banking System is one of the systems here.", cites: [{ kind: "model", ref: "internet-banking-system" }] }],
    questions: [
      { text: `Who is called first when it fails, run ${run}?`, kind: "choice", options: ["The team that builds it", "An operations team"], why, about: "" },
      { text: `What is planned for it next, run ${run}?`, kind: "text", options: [], why: { text: "Nothing in the model says.", cites: [] }, about: "" },
      { text: `Why is it split this way, run ${run}?`, kind: "text", options: [], why, about: "" },
    ],
  });
};

test.use({ bmoFake: { answers: { talk: answer } } });
test.beforeEach(() => void (run = 0));

const SYSTEM = "internet-banking-system";
const questions = (page: Page) => page.getByTestId("talk-question");
const roundName = (page: Page) => page.getByTestId("talk-round-name");

async function openTalk(page: Page): Promise<void> {
  await openDiagram(page, "landscape");
  await page.evaluate((id) => (window.location.hash = `#/d/landscape?p=import/talk/${id}`), SYSTEM);
  await expect(roundName(page)).toHaveText("Internet Banking System");
}

async function ask(page: Page, button = "talk-ask"): Promise<void> {
  await page.getByTestId(button).click();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  await page.getByTestId("bmo-send").click();
  await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
}

test("from the Import page: a round is asked, answered and kept over a reload", async ({ page, server }) => {
  await openDiagram(page, "landscape");
  await page.evaluate(() => (window.location.hash = "#/d/landscape?p=import"));
  await page.getByTestId("import-talk").click();
  await expect(page.getByRole("heading", { level: 1, name: "Talk it through" })).toBeVisible();
  await page.getByTestId(`talk-item-${SYSTEM}`).click();
  await expect(page.getByTestId("talk-progress")).toContainText("0 finished");
  // No sign-in: nobody else to hide it from.
  await expect(page.getByTestId("talk-private")).toHaveCount(0);

  await page.getByTestId("talk-ask").click();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  expect(server.bmo!.calls).toHaveLength(0);
  await page.getByTestId("bmo-send").click();
  await expect(questions(page)).toHaveCount(3);
  await expect(page.locator('[data-testid="talk-turn"] h3')).toBeFocused();
  await expect(page.getByTestId("talk-said")).toContainText("asks 3 questions");
  await expect(questions(page).nth(1)).toContainText("(no evidence given)");

  // By choice: the card folds, and the next open question has the focus.
  await questions(page).nth(0).getByLabel("An operations team").check();
  await questions(page).nth(0).getByTestId("talk-save").click();
  await expect(questions(page).nth(0).getByTestId("talk-reply")).toContainText("You picked: An operations team");
  await expect(questions(page).nth(1).getByRole("heading")).toBeFocused();
  await expect(page.getByTestId("talk-said")).toHaveText("Saved.");

  // By words, saved with Ctrl+S.
  await questions(page).nth(1).getByTestId("talk-text").fill("A new sign-in next year.");
  await questions(page).nth(1).getByTestId("talk-text").press("Control+s");
  await expect(questions(page).nth(1).getByTestId("talk-reply")).toContainText("A new sign-in next year.");
  await questions(page).nth(2).getByTestId("talk-skip").click();
  await expect(questions(page).nth(2).getByTestId("talk-reply")).toContainText("You skipped this.");
  await page.getByTestId("talk-keep").click();
  await expect(page.getByTestId("talk-keep")).toHaveAccessibleName(/^Kept for the next rounds: /);

  await page.reload();
  await expect(roundName(page)).toHaveText("Internet Banking System");
  await expect(questions(page).nth(1).getByTestId("talk-reply")).toContainText("A new sign-in next year.");
  await expect(page.getByTestId("talk-keep")).toHaveText("Kept");
  // An answered question still says why it was asked, folded.
  await questions(page).nth(0).getByTestId("talk-why-folded").locator("summary").click();
  await expect(questions(page).nth(0).getByTestId("talk-why-folded")).toContainText("The model shows this system");

  // More questions is another run about the same part.
  await ask(page, "talk-more");
  await expect(page.getByTestId("talk-turn")).toHaveCount(2);
  await expect(questions(page)).toHaveCount(6);

  // Next part, then enough for now, and on again.
  await page.getByTestId("talk-next-round").click();
  await expect(roundName(page)).not.toHaveText("Internet Banking System");
  await page.getByTestId("talk-enough").click();
  await expect(page.getByTestId("talk-enough-note")).toBeVisible();
  await page.getByTestId("talk-enough").click();
  await expect(page.getByTestId("talk-enough-note")).toHaveCount(0);

  await page.getByTestId("talk-start-again").click();
  await confirmDialog(page);
  await expect(page.getByTestId("talk-start-again")).toHaveCount(0);
  await expect(page.getByTestId("talk-turn")).toHaveCount(0);
});

test("leaving a typed answer asks first, and a part can be skipped, finished and gone deeper into", async ({ page }) => {
  await openTalk(page);
  await ask(page);
  await questions(page).nth(1).getByTestId("talk-text").fill("Half a thought");
  await page.getByTestId("talk-next-round").click();
  await expect(page.getByRole("dialog")).toContainText("Your answer to a question is not saved.");
  await page.keyboard.press("Escape");
  await expect(roundName(page)).toHaveText("Internet Banking System");
  await expect(questions(page).nth(1).getByTestId("talk-text")).toHaveValue("Half a thought");
  await questions(page).nth(1).getByTestId("talk-unknown").click();
  await confirmDialog(page);
  await expect(questions(page).nth(1).getByTestId("talk-reply")).toContainText("do not know");

  await page.getByTestId("talk-done-round").click();
  await expect(page.getByTestId("talk-round-state")).toContainText("Done");
  await page.getByTestId("talk-next-round").click();
  await page.getByTestId("talk-skip-round").click();
  await expect(page.getByTestId("talk-round-state")).toContainText("Skipped");

  // Back to the system, which has parts without a round.
  await page.getByTestId(`talk-item-${SYSTEM}`).click();
  await page.getByRole("button", { name: "Go deeper: Database" }).click();
  await expect(roundName(page)).toHaveText("Database");
});

test("a button that leaves out a typed answer asks first, and one with nothing typed does not", async ({ page }) => {
  await openTalk(page);
  await ask(page);
  const [box, reply] = [questions(page).nth(1).getByTestId("talk-text"), questions(page).nth(1).getByTestId("talk-reply")];
  await box.fill("The sign-in is new next year.");
  for (const button of ["talk-skip", "talk-unknown"]) {
    await questions(page).nth(1).getByTestId(button).click();
    await page.getByTestId("dialog-cancel").click();
    await expect(box).toHaveValue("The sign-in is new next year.");
    await expect(reply).toHaveCount(0);
  }
  await questions(page).nth(1).getByTestId("talk-unknown").click();
  await confirmDialog(page);
  await expect(reply).toHaveText("You said you do not know.");
  await questions(page).nth(2).getByTestId("talk-unknown").click();
  await expect(questions(page).nth(2).getByTestId("talk-reply")).toHaveText("You said you do not know.");
});

test("a talk whose file was changed outside dp is said to be unreadable, and a new one starts", async ({ page, server }) => {
  await openTalk(page);
  await ask(page);
  await expect(page.getByTestId("talk-not-read")).toHaveCount(0);
  const root = path.join(server.root, ".dp", "bmo", "conversations");
  const [file] = (fs.readdirSync(root, { recursive: true, encoding: "utf-8" }) as string[]).filter((f) => path.basename(f).startsWith("talk-"));
  fs.writeFileSync(path.join(root, file!), fs.readFileSync(path.join(root, file!), "utf-8").replace("one of the systems", "one of the best systems"));
  await page.reload();
  await expect(page.getByTestId("talk-not-read")).toContainText("dp cannot read what you said here before");
  await ask(page);
  await expect(page.getByTestId("talk-not-read")).toHaveCount(0);
});

test("the right-click menu opens the round of a part", async ({ page }) => {
  await openDiagram(page, "landscape");
  await page.getByTestId(`node-${SYSTEM}`).click({ button: "right" });
  await page.getByTestId("ctx-talk").click();
  await expect(roundName(page)).toHaveText("Internet Banking System");
});

test("the whole path works with the keyboard", async ({ page }) => {
  await openTalk(page);
  const press = async (testId: string, key = "Enter") => {
    await page.getByTestId(testId).focus();
    await page.keyboard.press(key);
  };
  await press("talk-ask");
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  await press("bmo-send");
  await expect(page.locator('[data-testid="talk-turn"] h3')).toBeFocused();
  // Tab goes from the answer's heading into the first question.
  for (let i = 0; i < 8 && !(await page.evaluate(() => document.activeElement?.getAttribute("type") === "radio")); i++) await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab"); // the box for own words
  await page.keyboard.press("Tab"); // Save
  await page.keyboard.press("Enter");
  await expect(questions(page).nth(0).getByTestId("talk-reply")).toContainText("You picked");
  await expect(questions(page).nth(1).getByRole("heading")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.type("Typed with keys only.");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(questions(page).nth(2).getByRole("heading")).toBeFocused();
  // Past the chips of the reason, the box and Save.
  for (let i = 0; i < 8 && !(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "talk-skip")); i++) await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(questions(page).nth(2).getByTestId("talk-reply")).toContainText("You skipped this.");
  // Nothing is left to answer: the focus is on what can be done next.
  await expect(page.getByTestId("talk-next-round")).toBeFocused();
});

async function post(server: Server, path: string, body: unknown): Promise<any> {
  const r = await fetch(`${server.url}api${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(r.ok).toBe(true);
  return r.json();
}

/** The first question answered with an option alone, the second in words, the third skipped. */
async function answerAll(page: Page): Promise<void> {
  await questions(page).nth(0).getByLabel("An operations team").check();
  await questions(page).nth(0).getByTestId("talk-save").click();
  await questions(page).nth(1).getByTestId("talk-text").fill("A new sign-in next year.");
  await questions(page).nth(1).getByTestId("talk-save").click();
  await questions(page).nth(2).getByTestId("talk-skip").click();
  await expect(questions(page).nth(2).getByTestId("talk-reply")).toBeVisible();
}

test("an answer becomes a note, a decision, a checklist item and a description, and the checklist's own item is ticked", async ({ page, server }) => {
  await post(server, "/checklist/starters/import", {});
  await openTalk(page);
  await ask(page);
  await page.getByTestId("talk-to-questions").click();
  await expect(page.getByTestId("talk-to-questions")).toHaveText("3 questions to answer");
  await expect(questions(page).nth(0).getByRole("heading")).toBeFocused();
  await answerAll(page);
  await expect(page.getByTestId("talk-to-questions")).toHaveCount(0);

  // A note: what the dialog shows, changed by hand, is what the element then holds.
  const first = questions(page).nth(0);
  // Escape closes the list, not the talk.
  await first.getByTestId("talk-use").press("Enter");
  await expect(first.getByTestId("talk-use-note")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(first.getByTestId("talk-use-note")).toHaveCount(0);
  await expect(first.getByTestId("talk-use")).toBeFocused();
  await expect(page.getByTestId("talk-page")).toBeVisible();
  await first.getByTestId("talk-use").press("Enter");
  await first.getByTestId("talk-use-note").press("Enter");
  const box = page.getByTestId("talk-dialog-text");
  await expect(box).toHaveValue("Chosen: An operations team\n\n> BMO asked (not checked): Who is called first when it fails, run 1?");
  await expect(page.getByTestId("talk-dialog-who")).toHaveText("This becomes part of the model.");
  await page.keyboard.press("Escape");
  await expect(first.getByTestId("talk-use")).toBeFocused();
  await first.getByTestId("talk-use").click();
  await first.getByTestId("talk-use-note").click();
  await box.fill("Operations is called first.");
  await page.getByTestId("talk-dialog-ok").click();
  await expect(first.getByTestId("talk-used-note")).toHaveText("Saved as a note on Internet Banking System.");
  await expect.poll(async () => JSON.stringify(await api(server, "/notes"))).toContain("Operations is called first.");
  // The same words again are refused, and the dialog stays.
  await first.getByTestId("talk-use").click();
  await first.getByTestId("talk-use-note").click();
  await box.fill("Operations is called first.");
  await page.getByTestId("talk-dialog-ok").click();
  await expect(page.getByTestId("talk-dialog-error")).toContainText("in the note already");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await confirmDialog(page);

  const second = questions(page).nth(1);
  await second.getByTestId("talk-use").click();
  await second.getByTestId("talk-use-decision").click();
  await page.getByTestId("talk-dialog-title").fill("Sign-in changes next year");
  await page.getByTestId("talk-dialog-ok").click();
  await expect(second.getByTestId("talk-used-decision")).toContainText("Proposed as decision");
  await expect.poll(async () => JSON.stringify((await api(server, "/state")).decisions)).toContain("Sign-in changes next year");

  const third = questions(page).nth(2);
  await third.getByTestId("talk-to-checklist").click();
  await expect(box).toHaveValue("Find out: Why is it split this way, run 1?");
  await page.getByTestId("talk-dialog-ok").click();
  await expect(third.getByTestId("talk-to-checklist")).toHaveText("On the checklist");

  // The description box: only typed words, and what was typed there before stays.
  await page.getByTestId("talk-close").click();
  await page.getByTestId("import-advanced").locator("> summary").click();
  await page.getByTestId("describe-text").fill("Typed before.");
  await page.getByTestId("import-talk").click();
  await page.getByTestId(`talk-item-${SYSTEM}`).click();
  await page.getByTestId("talk-describe").click();
  await expect(page.getByTestId("describe-text")).toBeFocused();
  await expect(page.getByTestId("describe-text")).toHaveValue("Typed before.\n\nAbout Internet Banking System: A new sign-in next year.");
  await expect(page.getByTestId("describe-from-talk")).toContainText("your own words");
  await expect(page.getByTestId("describe-from-talk")).toContainText("1 answer you picked");

  await page.getByTestId("import-talk").click();
  await expect(page.getByTestId("talk-tick")).toHaveCount(0);
  await page.getByTestId("talk-enough").click();
  await page.getByTestId("talk-tick").click();
  await expect(page.getByTestId("talk-tick")).toHaveCount(0);
  const items = (await api(server, "/checklist")).items as { starter?: string; status: string; text: string; source: string }[];
  expect(items.find((i) => i.starter === "talk-through")?.status).toBe("done");
  expect(items.find((i) => i.text.startsWith("Find out: "))?.source).toBe("bmo");
});

test("an answer that looks like a secret is refused and stays in the box", async ({ page }) => {
  await openTalk(page);
  await ask(page);
  const box = questions(page).nth(1).getByTestId("talk-text");
  const made = "token " + "sk_live_" + "4eC39HqLyjWZpTEMPqDc9XzKq1";
  await box.fill(made);
  await questions(page).nth(1).getByTestId("talk-save").click();
  await expect(questions(page).nth(1).getByTestId("talk-error")).toContainText("secret");
  await expect(box).toHaveValue(made);
});

/** Each thing a person can do with an answer is off, and says why. */
async function allOff(page: Page, why: RegExp): Promise<void> {
  await answerAll(page);
  await questions(page).nth(0).getByTestId("talk-use").click();
  for (const what of ["note", "decision"]) {
    await expect(page.getByTestId(`talk-use-${what}`)).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId(`talk-use-${what}-off`)).toContainText(why);
  }
  await expect(page.getByTestId("talk-to-checklist")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("talk-to-checklist-off")).toContainText(why);
  await expect(page.getByTestId("talk-describe")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("talk-describe-off")).toContainText(why);
}

test.describe("a viewer, who may talk and change nothing", () => {
  test.use({ users: { list: ROLE_USERS } });
  test("sees that the talk is theirs alone, and why each action is off", async ({ page }) => {
    await signIn(page, "viewer");
    await openTalk(page);
    await expect(page.getByTestId("talk-private")).toContainText("Only you");
    await ask(page);
    await allOff(page, /Your role cannot/);
  });
});

test.describe("a read-only server", () => {
  test.use({ readOnly: true });
  test("the talk works and nothing can be written from it", async ({ page }) => {
    await openTalk(page);
    await ask(page);
    await allOff(page, /read-only/);
  });
});

test.describe("a model with more parts than rounds", () => {
  test.use({ project: "empty" });
  test("a part without a round gets one", async ({ page, server }) => {
    const system = await post(server, "/elements", { kind: "softwareSystem", name: "Shop" });
    for (let i = 1; i <= 42; i++) {
      const c = await post(server, "/elements", { kind: "container", name: `Service ${i}`, parentId: system.id });
      await post(server, "/elements", { kind: "component", name: `Part ${i}`, parentId: c.id });
    }
    await page.reload();
    await openDiagram(page, "landscape");
    await page.evaluate(() => (window.location.hash = "#/d/landscape?p=import/talk"));
    await page.getByTestId("talk-listed").locator("summary").click();
    const add = page.getByTestId("talk-listed").getByRole("button").first();
    const name = (await add.getAttribute("aria-label"))!.replace("Add a round for ", "");
    await add.click();
    await expect(roundName(page)).toHaveText(name);
  });
});

test("the focus is not lost when the button that was pressed is replaced or gone", async ({ page }) => {
  await openTalk(page);
  // The window is left without sending: the button that opened it is another one now.
  await page.getByTestId("talk-ask").press("Enter");
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
  await expect(page.getByTestId("talk-ask")).toBeFocused();

  await page.getByTestId("talk-skip-round").press("Enter");
  await expect(page.getByTestId("talk-unskip-round")).toBeFocused();
  await expect(page.getByTestId("talk-said")).toHaveText("Skipped.");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("talk-skip-round")).toBeFocused();

  await page.getByTestId("talk-next-round").press("Enter");
  await expect(roundName(page)).not.toHaveText("Internet Banking System");
  await expect(roundName(page)).toBeFocused();
  await page.getByTestId(`talk-item-${SYSTEM}`).press("Enter");
  await expect(page.getByTestId(`talk-item-${SYSTEM}`)).toBeFocused();
  await page.getByRole("button", { name: "Go deeper: Database" }).press("Enter");
  await expect(roundName(page)).toHaveText("Database");
  await expect(roundName(page)).toBeFocused();

  await page.getByTestId("talk-close").press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Import code" })).toBeFocused();
});

test("an answer that is changed or taken back keeps the person at its question, and controls are named", async ({ page }) => {
  await openTalk(page);
  await ask(page);
  const first = questions(page).nth(0);
  const asked = "Who is called first when it fails, run 1?";
  await expect(first.getByRole("group", { name: `${asked} You can always answer in your own words.` })).toBeVisible();
  await expect(questions(page).nth(1).getByTestId("talk-text")).toHaveAccessibleDescription("What is planned for it next, run 1?");
  await answerAll(page);
  await first.getByTestId("talk-change").press("Enter");
  await first.getByTestId("talk-save").press("Enter");
  await expect(first.getByTestId("talk-change")).toBeFocused();
  await first.getByTestId("talk-change").press("Enter");
  await first.getByTestId("talk-take-back").press("Enter");
  await expect(first.getByRole("heading")).toBeFocused();
  await expect(page.getByTestId("talk-said")).toHaveText("The answer is taken back.");
});

test("long names fit a narrow window, and small buttons are large enough to press", async ({ page, server }) => {
  const name = `Ledger${"ReconciliationService".repeat(5)}`;
  await post(server, "/elements", { kind: "container", name, parentId: SYSTEM });
  await openTalk(page);
  await ask(page);
  await answerAll(page);
  await page.setViewportSize({ width: 380, height: 700 });
  const wide = () => page.evaluate(() => [...document.querySelectorAll(".talk-body, .talk-nav, .talk-main")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className));
  await expect.poll(wide).toEqual([]);
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".talk-page button, .talk-page summary")]
      .filter((e) => e.offsetParent !== null && e.getBoundingClientRect().height < 24)
      .map((e) => `${e.textContent} ${e.getBoundingClientRect().height}`),
  );
  expect(small).toEqual([]);
});

/** The talk as another window would change it: the same person, the same project. */
async function elsewhere(server: Server, change: Record<string, unknown>): Promise<void> {
  const talk = await api(server, "/bmo/talk");
  const r = await fetch(`${server.url}api/bmo/talk`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rev: talk.rev, ...change }) });
  expect(r.ok).toBe(true);
}

test("an answer from another window does not take away what is being typed", async ({ page, server }) => {
  await openTalk(page);
  await ask(page);
  const second = questions(page).nth(1);
  await second.getByTestId("talk-text").fill("What I was writing.");
  await elsewhere(server, { do: "reply", turn: 1, question: 2, reply: { text: "From the other window." } });
  await second.getByTestId("talk-save").click();
  await expect(second.getByTestId("talk-error")).toContainText("changed meanwhile");
  await expect(second.getByTestId("talk-text")).toHaveValue("What I was writing.");
  await expect(second.getByTestId("talk-saved-meanwhile")).toContainText("From the other window.");
  // Still asked about on the way out, and a second press saves it.
  await page.getByTestId("talk-next-round").click();
  await expect(page.getByRole("dialog")).toContainText("not saved");
  await page.keyboard.press("Escape");
  await second.getByTestId("talk-save").click();
  await expect(second.getByTestId("talk-reply")).toContainText("What I was writing.");
});

test("what is typed while a save is on its way stays, and the focus is not moved", async ({ page }) => {
  await openTalk(page);
  await ask(page);
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/bmo/talk", async (route) => {
    if (route.request().method() === "PATCH") await held;
    await route.continue();
  });
  const second = questions(page).nth(1);
  const third = questions(page).nth(2).getByTestId("talk-text");
  await second.getByTestId("talk-text").fill("First part.");
  await second.getByTestId("talk-save").click();
  await second.getByTestId("talk-text").fill("First part. And more.");
  release();
  await expect(page.getByTestId("talk-said")).toContainText("not saved yet");
  await expect(second.getByTestId("talk-text")).toHaveValue("First part. And more.");
  await expect(second.getByTestId("talk-text")).toBeFocused();

  // And with the person at another question by the time it is saved: they stay there.
  let again = () => {};
  const heldAgain = new Promise<void>((r) => (again = r));
  await page.unroute("**/api/bmo/talk");
  await page.route("**/api/bmo/talk", async (route) => {
    if (route.request().method() === "PATCH") await heldAgain;
    await route.continue();
  });
  await second.getByTestId("talk-save").click();
  await third.fill("Typing here");
  again();
  await expect(second.getByTestId("talk-reply")).toContainText("And more.");
  await expect(third).toBeFocused();
});

test("an answer that dp does not keep still shows its reason and BMO's questions", async ({ page }) => {
  await openTalk(page);
  await page.route("**/api/bmo/run", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), conversation: { stored: false, reason: "The talk was deleted meanwhile." } } });
  });
  await page.getByTestId("talk-ask").click();
  await page.getByTestId("bmo-send").click();
  const note = page.getByTestId("bmo-talk-not-stored");
  await expect(note).toContainText("The talk was deleted meanwhile.");
  await expect(note).toContainText("What is planned for it next, run 1?");
  await expect(note).toContainText("Options: The team that builds it");
  await expect(note).toContainText("Why BMO asks:");
});

test("what was done with an answer goes when the talk starts again", async ({ page }) => {
  await openTalk(page);
  await ask(page);
  await answerAll(page);
  const second = questions(page).nth(1);
  await second.getByTestId("talk-use").click();
  await second.getByTestId("talk-use-note").click();
  await page.getByTestId("talk-dialog-ok").click();
  await expect(second.getByTestId("talk-used-note")).toBeVisible();
  await page.getByTestId("talk-start-again").click();
  await confirmDialog(page);
  await expect(page.getByTestId("talk-turn")).toHaveCount(0);
  await ask(page);
  await answerAll(page);
  await expect(page.getByTestId("talk-used-note")).toHaveCount(0);
});

test("a part that is gone and was never answered can be skipped, and is not offered again", async ({ page, server }) => {
  await openTalk(page);
  await page.getByTestId("talk-item-analytics-platform").click();
  await page.getByTestId("talk-ask").click();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("talk-round-state")).toContainText("Not asked yet");
  const gone = await fetch(`${server.url}api/elements/analytics-platform`, { method: "DELETE" });
  expect(gone.ok).toBe(true);
  await page.reload();
  await expect(page.getByTestId("talk-gone")).toBeVisible();
  await page.getByTestId("talk-skip-round").click();
  await expect(page.getByTestId("talk-round-state")).toContainText("Skipped");
});

test("done with a part is offered only while a question of it has no answer", async ({ page }) => {
  await openTalk(page);
  await ask(page);
  const done = page.getByTestId("talk-done-round");
  await done.click();
  await expect(done).toHaveText("Not done with this part yet");
  await done.click();
  await expect(done).toHaveText("Done with this part");
  await answerAll(page);
  await expect(page.getByTestId("talk-round-state")).toContainText("Done");
  await expect(done).toHaveCount(0);
});

test("the sheet of a round names no diagram and no lens", async ({ page }) => {
  await openTalk(page);
  await page.getByTestId("talk-ask").click();
  await expect(page.getByTestId("bmo-template")).toContainText("Template talk");
  await expect(page.getByTestId("bmo-scope")).toHaveCount(0);
  // dp chose them, not the person.
  await expect(page.getByTestId("bmo-holds-objects")).toHaveText(/^Parts of the model \(\d+\)/);
});

test.describe("with a real route", () => {
  test.use({ bmoFake: null });
  test("a value let through for the own agent is hidden again when the sheet of a round switches to the LLM", async ({ page, server }) => {
    fs.appendFileSync(path.join(server.root, "sample_code", "api", "sign_in.py"), '\nDB_PASSWORD = "hunter2hunter2"\n');
    const settings = { backend: "direct", provider: "ollama", model: "m" };
    const put = await fetch(`${server.url}api/bmo/settings`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) });
    expect(put.ok).toBe(true);
    await page.evaluate(() => window.localStorage.setItem("dp.bmoConnect", "handoff"));
    await openDiagram(page, "landscape");
    await page.evaluate(() => (window.location.hash = "#/d/landscape?p=import/talk/api-application"));
    await page.getByTestId("talk-add-here").or(page.getByTestId("talk-ask")).first().waitFor();
    await page.getByTestId("talk-ask").click();
    await expect(page.getByTestId("bmo-turns-no-all")).toHaveText("You can leave them hidden. dp stores the answer in your conversation, so what goes as it is has to be ticked one by one.");
    const box = page.getByTestId("bmo-masked-item").filter({ hasText: "DB_PASSWORD" }).getByTestId("bmo-send-as-is");
    await box.click();
    await expect(box).toBeChecked();
    await page.getByTestId("bmo-sheet").getByTestId("bmo-connected-switch").click();
    await expect(page.getByTestId("bmo-send")).toBeVisible();
    await expect(box).not.toBeChecked();
    await expect(page.getByTestId("bmo-prompt-user")).not.toContainText("hunter2hunter2");
    // The model's window is asked about (no prompt goes with it); nothing else goes out.
    expect(server.outgoing.filter((c) => !c.endsWith("/api/show"))).toEqual([]);
  });
});

const pageHash = (page: Page) => page.evaluate(() => window.location.hash);

test("Back returns from the diagram to the talk, at the question whose chip was pressed, and one more Back leaves it", async ({ page }) => {
  await openTalk(page);
  await ask(page);
  const third = questions(page).nth(2);
  // The system is on the landscape, which is the diagram under the page.
  await third.getByTestId("bmo-cite").click();
  await expect(page.getByTestId("talk-page")).toHaveCount(0);
  await expect(page.getByTestId("field-name")).toHaveValue("Internet Banking System");
  expect(await pageHash(page)).not.toContain("p=");
  await page.goBack();
  await expect(roundName(page)).toHaveText("Internet Banking System");
  await expect(third.getByRole("heading")).toBeFocused();
  await expect(third.getByRole("heading")).toBeInViewport();
  // The diagram's keys must not act on a box that the page covers.
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByTestId("talk-page")).toHaveCount(0);
});

test("a typed answer that is too long stays whole, and the page says by how much", async ({ page, server }) => {
  await openTalk(page);
  await ask(page);
  const second = questions(page).nth(1);
  const box = second.getByTestId("talk-text");
  const long = `${"word ".repeat(820)}end`;
  await box.fill(long);
  await expect(box).toHaveValue(long);
  await expect(second.getByTestId("talk-too-long")).toHaveText("This answer is 103 characters too long: at most 4,000 can be saved. Shorten it, or keep the rest somewhere else.");
  await expect(box).toHaveAccessibleDescription(/103 characters too long/);
  await expect(page.getByTestId("talk-said")).toContainText("103 characters too long");
  await second.getByTestId("talk-save").click();
  await expect(second.getByTestId("talk-error")).toContainText("Not saved. This answer is 103 characters too long");
  await expect(box).toHaveValue(long);
  expect((await api(server, "/bmo/talk")).rounds.find((r: { id: string }) => r.id === SYSTEM).turns[0].replies ?? {}).toEqual({});
  await box.fill(long.slice(200));
  await expect(second.getByTestId("talk-too-long")).toHaveCount(0);
  await second.getByTestId("talk-save").click();
  await expect(second.getByTestId("talk-reply")).toContainText("word end");
});

test("Ctrl+S in a question with nothing typed says that everything is saved", async ({ page }) => {
  await openTalk(page);
  await ask(page);
  await questions(page).nth(1).getByTestId("talk-text").press("Control+s");
  await expect(page.locator(".toast-layer")).toContainText("Everything is saved; nothing to do");
});

test("a round that was only looked at takes in what was said since when BMO is asked", async ({ page }) => {
  await openTalk(page);
  await ask(page);
  await page.getByTestId("talk-item-api-application").click();
  await page.getByTestId("talk-ask").click();
  await expect(page.getByTestId("bmo-prompt-user")).not.toContainText("MT-SINCE-1");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("talk-round-state")).toContainText("Not asked yet");
  await expect(page.getByTestId("talk-item-api-application")).toContainText("Not asked yet");
  await expect(page.getByTestId("talk-ask-again")).toHaveCount(0);

  await page.getByTestId(`talk-item-${SYSTEM}`).click();
  await questions(page).nth(1).getByTestId("talk-text").fill("MT-SINCE-1");
  await questions(page).nth(1).getByTestId("talk-save").click();
  await expect(questions(page).nth(1).getByTestId("talk-reply")).toBeVisible();
  await page.getByTestId("talk-item-api-application").click();
  await expect(page.getByTestId("talk-ask")).toHaveText("Ask BMO about this part");
  await page.getByTestId("talk-ask").click();
  await expect(page.getByTestId("bmo-prompt-user")).toContainText("MT-SINCE-1");
});

test("a part that is done stays done when more questions are only looked at", async ({ page }) => {
  await openTalk(page);
  await ask(page);
  await answerAll(page);
  await expect(page.getByTestId("talk-round-state")).toHaveText(/Done$/);
  await page.getByTestId("talk-more").click();
  await expect(page.getByTestId("bmo-send")).toBeVisible();
  await page.getByTestId("bmo-cancel").click();
  await expect(page.getByTestId("bmo-cancel")).toHaveCount(0);
  for (const again of [false, true]) {
    if (again) await page.reload();
    await expect(page.getByTestId("talk-round-state")).toHaveText(/Done$/);
    await expect(page.getByTestId(`talk-item-${SYSTEM}`)).toContainText("Done");
    await expect(page.getByTestId("talk-progress")).toContainText("1 finished");
    await expect(page.getByTestId("talk-more")).toBeVisible();
  }
});

test("what is said of an answer follows from what is there: after a reload, an undo, in another version and when it was deleted", async ({ page, server }) => {
  const draft = await post(server, "/drafts", { title: "Later" });
  await openTalk(page);
  await ask(page);
  await answerAll(page);
  const [first, second, third] = [0, 1, 2].map((i) => questions(page).nth(i)) as [ReturnType<Page["getByTestId"]>, ReturnType<Page["getByTestId"]>, ReturnType<Page["getByTestId"]>];
  await first.getByTestId("talk-use").click();
  await first.getByTestId("talk-use-note").click();
  await page.getByTestId("talk-dialog-ok").click();
  await expect(first.getByTestId("talk-used-note")).toHaveText("Saved as a note on Internet Banking System.");
  await second.getByTestId("talk-use").click();
  await second.getByTestId("talk-use-decision").click();
  await page.getByTestId("talk-dialog-title").fill("Sign-in changes next year");
  await page.getByTestId("talk-dialog-ok").click();
  const decided = second.getByTestId("talk-used-decision");
  await expect(decided).toContainText(/Proposed as decision \d{4}\./);
  await third.getByTestId("talk-to-checklist").click();
  await page.getByTestId("talk-dialog-text").fill("Ask the team why it is split");
  await page.getByTestId("talk-dialog-ok").click();
  await expect(third.getByTestId("talk-to-checklist")).toHaveText("On the checklist");

  // "Open it" and Back, then a reload: still said.
  await second.getByTestId("talk-open-decision").click();
  await expect(page).toHaveURL(/p=decisions\/\d{4}/);
  await page.goBack();
  await expect(decided).toContainText("Proposed as decision");
  await page.reload();
  await expect(first.getByTestId("talk-used-note")).toHaveText("Saved as a note on Internet Banking System.");
  await expect(decided).toContainText("Proposed as decision");

  // A draft made before has neither the note nor the decision.
  await page.evaluate((id) => (window.location.hash = `#/d/landscape?m=draft:${id}&c=base&p=import/talk/internet-banking-system`), draft.id);
  await expect(page.getByTestId("talk-about-main")).toBeVisible();
  await expect(first.getByTestId("talk-reply")).toBeVisible();
  await expect(decided).toHaveCount(0);
  await expect(first.getByTestId("talk-used-note")).toHaveCount(0);
  await page.evaluate(() => (window.location.hash = "#/d/landscape?p=import/talk/internet-banking-system"));
  await expect(decided).toContainText("Proposed as decision");

  // Undone on main: the decision goes, the note stays; then the note goes too.
  await post(server, "/undo", {});
  await page.reload();
  await expect(first.getByTestId("talk-used-note")).toBeVisible();
  await expect(decided).toHaveCount(0);
  await post(server, "/undo", {});
  await page.reload();
  await expect(first.getByTestId("talk-reply")).toBeVisible();
  await expect(first.getByTestId("talk-used-note")).toHaveCount(0);
});

test("a task that was deleted is not said to be on the checklist", async ({ page, server }) => {
  await openTalk(page);
  await ask(page);
  await answerAll(page);
  const button = questions(page).nth(2).getByTestId("talk-to-checklist");
  await button.click();
  await page.getByTestId("talk-dialog-ok").click();
  await expect(button).toHaveText("On the checklist");
  const items = (await api(server, "/checklist")).items as { id: string; text: string }[];
  const made = items.find((i) => i.text.startsWith("Find out: "))!;
  expect((await fetch(`${server.url}api/checklist/${made.id}`, { method: "DELETE" })).ok).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(button).toHaveText("Add to the checklist");
});

test("what is typed is kept to be copied when the talk was started again in another window", async ({ page, server }) => {
  await openTalk(page);
  await ask(page);
  const talk = await api(server, "/bmo/talk");
  await questions(page).nth(1).getByTestId("talk-text").fill("A long thought of mine.");
  expect((await fetch(`${server.url}api/bmo/conversations/${talk.conversation}`, { method: "DELETE" })).ok).toBe(true);
  await questions(page).nth(1).getByTestId("talk-save").click();
  await expect(questions(page)).toHaveCount(0);
  await expect(page.getByTestId("talk-lost")).toContainText("What you typed was not saved: copy it");
  await expect(page.getByTestId("talk-lost")).toContainText("What is planned for it next, run 1?");
  await expect(page.getByTestId("talk-lost-text")).toHaveValue("A long thought of mine.");
  // It is asked about on the way out, and can be put away.
  await page.getByTestId("talk-close").click();
  await expect(page.getByRole("dialog")).toContainText("What you typed under a question that is gone is not saved.");
  await page.keyboard.press("Escape");
  await page.getByTestId("talk-lost-close").click();
  await expect(page.getByTestId("talk-lost")).toHaveCount(0);
});

test("files that dp could not delete when the talk starts again are named", async ({ page }) => {
  await openTalk(page);
  await ask(page);
  await page.route("**/api/bmo/conversations/*", async (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), left: "architecture/import/handoff/bmo/" } });
  });
  await page.getByTestId("talk-start-again").click();
  await confirmDialog(page);
  await expect(page.getByTestId("talk-files-left")).toContainText("are still in architecture/import/handoff/bmo/");
});

test("the list of code that no part has speaks of folders and files", async ({ page }) => {
  await page.route("**/api/bmo/talk", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), unread: ["worker", "scripts/run.ts"] } });
  });
  await openTalk(page);
  await page.getByTestId("talk-unread").locator("summary").click();
  await expect(page.getByTestId("talk-unread")).toContainText("Code no round reads (2)");
  await expect(page.getByTestId("talk-unread")).toContainText("No part of the model has these folders and files.");
});

test("a part that only a draft has is explained once, on the page", async ({ page, server }) => {
  const draft = await post(server, "/drafts", { title: "New part" });
  const r = await fetch(`${server.url}api/elements`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-DP-Model": `draft:${draft.id}` },
    body: JSON.stringify({ kind: "container", name: "Fresh Service", parentId: SYSTEM }),
  });
  const { id } = await r.json();
  await openDiagram(page, "landscape");
  await page.evaluate((d) => (window.location.hash = `#/d/containers-internet-banking-system?m=draft:${d}&c=base`), draft.id);
  await node(page, id).click({ button: "right" });
  await page.getByRole("menuitem", { name: /Talk about this part/ }).click();
  await expect(page.getByTestId("talk-no-round")).toContainText("This part is not in the main model");
  await expect(page.locator(".toast.error, .toast-layer [role=alert]")).toHaveCount(0);
});

test.describe("an answer that cites a part which is deleted later", () => {
  test.use({
    bmoFake: {
      answers: {
        talk: JSON.stringify({
          statements: [{ text: "The database holds the accounts.", cites: [{ kind: "model", ref: "database" }] }],
          questions: [{ text: "Who looks after the database?", kind: "text", options: [], why: { text: "It has no owner.", cites: [{ kind: "model", ref: "database" }] }, about: "" }],
        }),
      },
    },
  });
  test("its chip says that the part is gone, and does not close the talk", async ({ page, server }) => {
    await openTalk(page);
    await ask(page);
    await expect(page.getByTestId("bmo-cite").first()).toBeVisible();
    expect((await fetch(`${server.url}api/elements/database`, { method: "DELETE" })).ok).toBe(true);
    await page.reload();
    const gone = page.getByTestId("bmo-cite-gone");
    await expect(gone.first()).toContainText("[model: database] not in this version");
    await expect(page.getByTestId("bmo-cite")).toHaveCount(0);
    await gone.first().click();
    await expect(page.getByTestId("talk-page")).toBeVisible();
  });
});

test.describe("a run that only asks", () => {
  test.use({
    bmoFake: {
      answers: {
        talk: JSON.stringify({
          statements: [],
          questions: [{ text: "What is it for?", kind: "text", options: [], why: { text: "Nothing says.", cites: [{ kind: "model", ref: SYSTEM }] }, about: "" }],
        }),
      },
    },
  });
  test("is not shown as an answer that failed", async ({ page }) => {
    await openTalk(page);
    await ask(page);
    await expect(questions(page)).toHaveCount(1);
    await expect(page.getByTestId("talk-only-asks")).toContainText("only questions this time");
    await expect(page.getByTestId("talk-turn")).not.toContainText("0 of 0");
    await expect(page.getByTestId("talk-turn")).not.toContainText("No statement with a valid citation");
  });
});

test.describe("the way in from the diagram", () => {
  test.use({ users: { list: ROLE_USERS } });
  test("is a button of its own for who may ask BMO and not import, and Import code for the others", async ({ page }) => {
    await signIn(page, "viewer");
    await expect(page.getByTestId("open-import")).toHaveCount(0);
    await page.getByTestId("open-talk").click();
    await expect(page.getByRole("heading", { level: 1, name: "Talk it through" })).toBeVisible();
    // Back to where they came from: there is no Import page for them.
    await expect(page.getByTestId("talk-close")).toHaveText("Diagram");
    await page.getByTestId("talk-close").click();
    await expect(page.getByTestId("talk-page")).toHaveCount(0);
    await expect(page.getByTestId("open-talk")).toBeFocused();
  });
  test("who can import sees Import code alone", async ({ page }) => {
    await signIn(page, "architect");
    await expect(page.getByTestId("open-import")).toBeVisible();
    await expect(page.getByTestId("open-talk")).toHaveCount(0);
  });
});

test.describe("by the person's own agent", () => {
  test.use({ bmoFake: null });
  const folder = (server: Server) => path.join(server.root, "architecture", "import", "handoff", "bmo");
  async function openByAgent(page: Page): Promise<void> {
    await page.evaluate(() => window.localStorage.setItem("dp.bmoConnect", "handoff"));
    await openTalk(page);
  }

  test("a prompt that was written stays as it is, and the page says that newer answers are not in it", async ({ page, server }) => {
    await openByAgent(page);
    await page.getByTestId("talk-ask").click();
    await expect(page.getByTestId("bmo-handoff-keeps")).toContainText("An answer that is there already is kept");
    // The limit is more than the budget: it is said what comes on top of it.
    await expect(page.getByTestId("bmo-size")).toContainText(/A run takes at most [\d,]+ \(the budget in the BMO settings plus room for the fixed text and the model\)\./);
    await page.getByTestId("bmo-handoff-write").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    const reply = JSON.stringify({
      statements: [],
      questions: [{ text: "What is it for?", kind: "text", options: [], why: { text: "Nothing says.", cites: [] }, about: "" }],
    });
    await page.getByTestId("bmo-handoff-offer").locator("details summary").click();
    await page.getByTestId("bmo-paste").fill(reply);
    await page.getByTestId("bmo-paste-check").click();
    await expect(questions(page)).toHaveCount(1);

    await page.getByTestId("talk-item-api-application").click();
    await page.getByTestId("talk-ask").click();
    await page.getByTestId("bmo-handoff-write").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("talk-round-state")).toContainText("Prepared, no answer yet");
    await expect(page.getByTestId("talk-ask")).toHaveText("Show what will be sent");
    await expect(page.getByTestId("talk-written-before")).toHaveText("The files for your agent are written. What you said after that is not in them.");

    await page.getByTestId(`talk-item-${SYSTEM}`).click();
    await questions(page).nth(0).getByTestId("talk-text").fill("MT-SINCE-2");
    await questions(page).nth(0).getByTestId("talk-save").click();
    await expect(questions(page).nth(0).getByTestId("talk-reply")).toBeVisible();
    // Another browser, which remembers nothing of it, finds the same way to the answer.
    await page.evaluate(() => {
      window.localStorage.clear();
      window.localStorage.setItem("dp.bmoConnect", "handoff");
    });
    await page.reload();
    await page.getByTestId("talk-item-api-application").click();
    await expect(page.getByTestId("talk-round-state")).toContainText("Prepared, no answer yet");
    await expect(page.getByTestId("talk-ask")).toHaveText("Show what will be sent");
    await page.getByTestId("talk-ask").click();
    await expect(page.getByTestId("bmo-prompt-user")).toBeAttached();
    await expect(page.getByTestId("bmo-prompt-user")).not.toContainText("MT-SINCE-2");
    await page.keyboard.press("Escape");
    // Made anew, it holds what was said since, and nothing of it is in files yet.
    await page.getByTestId("talk-ask-again").click();
    await expect(page.getByTestId("bmo-prompt-user")).toContainText("MT-SINCE-2");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("talk-ask-again")).toHaveCount(0);
    expect(fs.existsSync(path.join(folder(server), "prompt.md"))).toBe(true);

    // More questions for a part that is done: it stays done, and the page says that the files are written.
    await page.getByTestId(`talk-item-${SYSTEM}`).click();
    await page.getByTestId("talk-more").click();
    await page.getByTestId("bmo-handoff-write").click();
    await expect(page.getByTestId("bmo-handoff-offer")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("talk-round-state")).toHaveText(/Done · files written$/);
    await expect(page.getByTestId("talk-ask-again")).toBeVisible();
  });
});
