/** A decision as a document (REC-04) for several people and in every version: two who change it at once, a status and a tick that somebody else changed meanwhile, a proposer, a reader, a read-only server, an older version, a draft, and a role with a "Cannot see" list. */

import type { Browser, Locator, Page } from "@playwright/test";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import type { RoleDef } from "../../src/shared/permissions.js";
import { HISTORY_ENDS } from "../../src/shared/hidingWords.js";
import { callAs, expect, openPart, savePart, signIn, test, waitUntil, type Server, type TestUser } from "./fixtures.js";
import { addressOf, call, cleanGit, commitAll, meanwhile, onlyToRead, showDecision, stored } from "./decisionHelpers.js";
import { HIDDEN, makePartner, PEOPLE, tagHidden } from "./hidingHelpers.js";

cleanGit(test);

const editor = (page: Page): Locator => page.getByTestId("decision-editor");
const record = (page: Page): Locator => page.getByTestId("decision-record");
const dialog = (page: Page): Locator => page.getByTestId("dialog");
const field = (page: Page, part: string): Locator => page.getByTestId(`decision-${part}`);
/** Somebody else's change is stored between the press and the look at what is there now: the page cannot know of it before. Gives how to do the next one. */
async function rightAfter(page: Page, id: string): Promise<(change: () => Promise<unknown>) => void> {
  let next: (() => Promise<unknown>) | null = null;
  await page.route(`**/api/decisions/${id}`, async (route) => {
    const change = next;
    next = null;
    await change?.();
    await route.continue();
  });
  return (change) => void (next = change);
}
const conflict = (page: Page) => expect(dialog(page)).toContainText("Save over another change?");

test.describe("two people on one decision", () => {
  test("another part each: both stay, and nobody is asked", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    await openPart(page, "context");
    await field(page, "context").fill("Mine");
    await meanwhile(server, "0002", { consequences: "Theirs", tags: ["theirs"] });
    await savePart(page);
    await expect(dialog(page)).toHaveCount(0);
    expect(await stored(server, "0002")).toMatchObject({ context: "Mine", consequences: "Theirs", tags: ["theirs"] });
    // What the other one wrote is on the page with it.
    await expect(record(page)).toContainText("Theirs");
  });

  test("the kind is saved with the field that it brings and no other: what somebody else wrote in those stays, and nobody is asked", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    await openPart(page, "kind");
    await page.getByTestId("decision-kind").selectOption("policy");
    await field(page, "applies-to").fill("Every team");
    await meanwhile(server, "0002", { expires: "2027-08-01", supersedes: ["0003"] });
    await savePart(page);
    await expect(dialog(page)).toHaveCount(0);
    expect(await stored(server, "0002")).toMatchObject({ kind: "policy", appliesTo: "Every team", expires: "2027-08-01", supersedes: ["0003"] });
  });

  test("the same text: it asks and shows theirs; Go on editing keeps both, and Save mine saves over it", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    await openPart(page, "context");
    await field(page, "context").fill("Mine");
    await meanwhile(server, "0002", { context: "Theirs, in their words" });
    await page.getByTestId("decision-save").click();
    await conflict(page);
    await expect(dialog(page)).toContainText("Somebody else changed the context of this decision meanwhile.");
    await expect(dialog(page)).toContainText("Theirs, in their words");
    // Enter does not save over it: the way back is the one that has the focus.
    await expect(dialog(page).getByTestId("dialog-cancel")).toBeFocused();
    await expect(dialog(page).getByTestId("dialog-cancel")).toHaveText("Go on editing");
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toHaveCount(0);
    await expect(field(page, "context")).toHaveValue("Mine");
    expect((await stored(server, "0002")).context).toBe("Theirs, in their words");
    // It was seen: it is asked again only when it changes again.
    await meanwhile(server, "0002", { context: "Theirs, once more" });
    await page.getByTestId("decision-save").click();
    await expect(dialog(page)).toContainText("Theirs, once more");
    await dialog(page).getByTestId("dialog-confirm").click();
    await expect(editor(page)).toHaveCount(0);
    expect((await stored(server, "0002")).context).toBe("Mine");
  });

  test("the same text, seen and then saved without a second question", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    await openPart(page, "context");
    await field(page, "context").fill("Mine");
    await meanwhile(server, "0002", { context: "Theirs" });
    await page.getByTestId("decision-save").click();
    await dialog(page).getByTestId("dialog-cancel").click();
    await field(page, "context").fill("Theirs, and mine");
    await savePart(page);
    await expect(dialog(page)).toHaveCount(0);
    expect((await stored(server, "0002")).context).toBe("Theirs, and mine");
  });

  test("the same line: leaving it asks, and the text and the focus are still there after Go on editing", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    await openPart(page, "title");
    await field(page, "title").fill("My title");
    await meanwhile(server, "0002", { title: "Their title" });
    await page.getByTestId("decision-change-context").click();
    await conflict(page);
    await expect(dialog(page)).toContainText("Their title");
    await dialog(page).getByTestId("dialog-cancel").click();
    await expect(field(page, "title")).toHaveValue("My title");
    await expect(field(page, "context")).toHaveCount(0);
    await field(page, "title").press("Escape");
    // Given up: what is there is theirs.
    await expect(page.locator(".dec-title")).toHaveText("Their title");
    expect((await stored(server, "0002")).title).toBe("Their title");
  });

  test("the same line in two browsers, both answers: the first is on the page of the second", async ({ page, browser, server }) => {
    const other = await (await browser.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
    await showDecision(page, server, "0002");
    await showDecision(other, server, "0002");
    await openPart(page, "title");
    await openPart(other, "title");
    await field(other, "title").fill("From the other window");
    await field(other, "title").press("Enter");
    await expect(editor(other)).toHaveCount(0);
    await field(page, "title").fill("From this window");
    await field(page, "title").press("Enter");
    await conflict(page);
    await expect(dialog(page)).toContainText("From the other window");
    await dialog(page).getByTestId("dialog-confirm").click();
    await expect(editor(page)).toHaveCount(0);
    await expect(page.locator(".dec-title")).toHaveText("From this window");
    await other.context().close();
  });

  test("the status: Accept asks when somebody else rejected it, Leave it shows theirs, and Save mine accepts", async ({ page, server }) => {
    await showDecision(page, server, "0004");
    const theirs = await rightAfter(page, "0004");
    const reject = () => call(server, "PATCH", "/decisions/0004/status", { status: "rejected" });
    theirs(reject);
    await page.getByTestId("decision-accept").click();
    await conflict(page);
    await expect(dialog(page)).toContainText("Somebody else changed the status of this decision meanwhile.");
    await expect(dialog(page)).toContainText("Rejected");
    await dialog(page).getByRole("button", { name: "Leave it" }).click();
    expect((await stored(server, "0004")).status).toBe("rejected");
    await expect(page.getByTestId("decision-status")).toContainText("Rejected");
    await expect(page.getByTestId("decision-accept")).toHaveCount(0);

    await call(server, "PATCH", "/decisions/0004/status", { status: "proposed" });
    await page.reload();
    await page.getByTestId("decision-accept").waitFor();
    theirs(reject);
    await page.getByTestId("decision-accept").click();
    await dialog(page).getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("decision-status")).toContainText("Accepted");
    expect((await stored(server, "0004")).status).toBe("accepted");
  });

  test("a tick: what somebody added to the list stays, one that is gone is said, and one they ticked is not taken back", async ({ page, server }) => {
    await meanwhile(server, "0004", {
      triggers: [
        { text: "First", met: false },
        { text: "Second", met: false },
      ],
    });
    await showDecision(page, server, "0004");
    const theirs = await rightAfter(page, "0004");
    // Another one stands in front of it now.
    theirs(() =>
      meanwhile(server, "0004", {
        triggers: [
          { text: "New", met: false },
          { text: "First", met: false },
          { text: "Second", met: true },
        ],
      }),
    );
    await page.getByTestId("decision-trigger-0").click();
    await expect(page.getByTestId("decision-trigger-1")).toBeChecked();
    await expect(page.getByTestId("decision-trigger-2")).toBeChecked();
    await expect(page.getByTestId("decision-trigger-0")).not.toBeChecked();
    expect((await stored(server, "0004")).triggers.map((t: any) => [t.text, t.met])).toEqual([
      ["New", false],
      ["First", true],
      ["Second", true],
    ]);

    // Ticked by both: it stays ticked, and nothing is sent that would be a step to undo.
    const sent: string[] = [];
    page.on("request", (r) => void (r.method() === "PUT" && sent.push(r.url())));
    theirs(() =>
      meanwhile(server, "0004", {
        triggers: [
          { text: "New", met: true },
          { text: "First", met: true },
        ],
      }),
    );
    await page.getByTestId("decision-trigger-0").click();
    await expect(page.getByTestId("decision-trigger-2")).toHaveCount(0);
    await expect(page.getByTestId("decision-trigger-0")).toBeChecked();
    expect((await stored(server, "0004")).triggers).toMatchObject([{ met: true }, { met: true }]);
    expect(sent).toEqual([]);

    theirs(() => meanwhile(server, "0004", { triggers: [{ text: "Another", met: false }] }));
    await page.getByTestId("decision-trigger-0").click();
    await expect(page.getByTestId("error")).toContainText("“New” is not there any more");
    await expect(record(page)).toContainText("Another");
    expect((await stored(server, "0004")).triggers).toMatchObject([{ text: "Another", met: false }]);
  });
});

test.describe("a person who may only propose", () => {
  const proposer: RoleDef = { id: "proposer", name: "Proposer", permissions: ["open", "comment", "decision.propose"], defaultLens: "architect", cannotSee: [] };
  test.use({
    users: {
      list: [
        { name: "architect", role: "architect" },
        { name: "pat", role: "proposer" },
        { name: "sam", role: "proposer" },
      ] as TestUser[],
    },
  });

  const propose = async (server: Server, name: string, title: string): Promise<string> => {
    const r = await callAs(server, name, "POST", "/decisions", { body: { title, status: "proposed", triggers: [{ text: "It grows", met: false }] } });
    expect(r.status).toBe(200);
    return r.json.id;
  };

  test("their own proposal opens part by part, with no status to set; another's, and their own once it is accepted, is only to read", async ({ page, server }) => {
    saveRoles(server.root, [...presetRoles(), proposer], null);
    const mine = await propose(server, "pat", "Mine to change");
    const theirs = await propose(server, "sam", "Of somebody else");
    await page.reload();
    await signIn(page, "pat");
    await showDecision(page, server, mine);
    for (const id of ["decision-status", "decision-accept", "decision-reject"]) await expect(page.getByTestId(id)).toHaveCount(0);
    await expect(page.getByTestId("decision-delete")).toHaveText("Withdraw");
    await openPart(page, "title");
    await field(page, "title").fill("Mine, and changed");
    await page.keyboard.press("Enter");
    await expect(page.locator(".dec-title")).toHaveText("Mine, and changed");
    await page.getByTestId("decision-trigger-0").click();
    await expect(page.getByTestId("decision-trigger-0")).toBeChecked();
    await waitUntil(async () => (await callAs(server, "pat", "GET", `/decisions/${mine}`)).json.triggers[0].met);

    await showDecision(page, server, theirs);
    await onlyToRead(page);
    await showDecision(page, server, "0002");
    await onlyToRead(page);

    // Accepted while they write: the server says no, and what they wrote is not lost.
    await showDecision(page, server, mine);
    await openPart(page, "context");
    await field(page, "context").fill("Written too late");
    expect((await callAs(server, "architect", "PATCH", `/decisions/${mine}/status`, { body: { status: "accepted" } })).status).toBe(200);
    await page.getByTestId("decision-save").click();
    await expect(page.getByTestId("error")).toBeVisible();
    await expect(field(page, "context")).toHaveValue("Written too late");
    expect((await callAs(server, "pat", "GET", `/decisions/${mine}`)).json.context).toBe("");
    await field(page, "context").press("Escape");
    await dialog(page).getByTestId("dialog-confirm").click();
    await page.reload();
    await showDecision(page, server, mine);
    await onlyToRead(page);
  });
});

test.describe("somebody who may only read", () => {
  test.use({ users: { list: [{ name: "viewer", role: "viewer" }] } });
  test("a reader has nothing to press but links, and is told what is not written", async ({ page, server }) => {
    commitAll(server.root, "first");
    await signIn(page, "viewer");
    await showDecision(page, server, "0007");
    await onlyToRead(page);
    await expect(page.getByTestId("decision-new")).toHaveCount(0);
    await expect(page.getByTestId("decision-commit")).toHaveCount(1);
    // The decision it replaces is a link.
    await record(page)
      .getByRole("button", { name: /^0001 / })
      .first()
      .click();
    await expect(record(page).locator(".dec-num").first()).toHaveText("0001");
  });
});

test.describe("a read-only server", () => {
  test.use({ readOnly: true });
  test("nobody can change a decision there", async ({ page, server }) => {
    await showDecision(page, server, "0004");
    await onlyToRead(page);
    await expect(page.getByTestId("decision-new")).toHaveCount(0);
  });
});

/** A decision with four commits: made, then its context, then its status with its tags, then its title. The IDs of the commits, oldest first. */
async function past(server: Server): Promise<string[]> {
  const shas = [commitAll(server.root, "first")];
  await meanwhile(server, "0004", { context: "A second look" });
  shas.push(commitAll(server.root, "context"));
  await call(server, "PATCH", "/decisions/0004/status", { status: "accepted" });
  await meanwhile(server, "0004", { tags: ["fraud"] });
  shas.push(commitAll(server.root, "accept"));
  await meanwhile(server, "0004", { title: "The newest title" });
  shas.push(commitAll(server.root, "title"));
  return shas;
}
const commits = (page: Page): Locator => page.getByTestId("decision-commit");

test.describe("versions", () => {
  test("the history says who changed what, and leads to the decision as each commit left it; there it is only to read", async ({ page, server }) => {
    const shas = await past(server);
    await showDecision(page, server, "0004");
    await expect(commits(page)).toHaveCount(4);
    await expect(commits(page).nth(0)).toContainText("Title changed");
    await expect(commits(page).nth(1)).toContainText("Accepted; tags changed");
    await expect(commits(page).nth(2)).toContainText("Context changed");
    await expect(commits(page).nth(3)).toContainText("Added as Proposed");
    await expect(commits(page).nth(3)).toContainText("Ann");
    await expect(page.getByTestId("decision-uncommitted")).toHaveCount(0);

    await commits(page).nth(2).getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`ref(%3A|:)${shas[1]}`));
    // The version that the commit made: its text, and its status of that day.
    await expect(record(page)).toContainText("A second look");
    await expect(record(page).locator(".dec-state")).toContainText("Proposed");
    await expect(page.locator(".dec-title")).not.toHaveText("The newest title");
    await onlyToRead(page);
    // Its history ends there, and the version on screen is no link to itself.
    await expect(commits(page)).toHaveCount(2);
    await expect(commits(page).nth(0).getByRole("link")).toHaveCount(0);
    await expect(commits(page).nth(1).getByRole("link")).toHaveCount(1);
    await page.goBack();
    await expect(page.locator(".dec-title")).toHaveText("The newest title");
    await expect(commits(page)).toHaveCount(4);

    // Changed and not committed, on main only.
    await openPart(page, "title");
    await field(page, "title").fill("Newer than git");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("decision-uncommitted")).toHaveText("Changed since the last commit");
    const { id } = await call(server, "POST", "/decisions", { title: "Only here" });
    await page.goto(addressOf(server, id));
    await page.reload();
    await expect(page.getByTestId("decision-uncommitted")).toHaveText("Not committed yet");
    await expect(commits(page)).toHaveCount(0);
  });

  test("the first five commits show, the rest when it is asked for, and Show fewer takes them away again", async ({ page, server }) => {
    commitAll(server.root, "first");
    for (let i = 1; i <= 7; i++) {
      await meanwhile(server, "0004", { context: `Look ${i}` });
      commitAll(server.root, `look ${i}`);
    }
    await showDecision(page, server, "0004");
    await expect(commits(page)).toHaveCount(5);
    const more = page.getByTestId("decision-history-more");
    await expect(more).toHaveText("3 more");
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await more.click();
    await expect(commits(page)).toHaveCount(8);
    await expect(more).toHaveText("Show fewer");
    await expect(more).toBeFocused();
    await more.click();
    await expect(commits(page)).toHaveCount(5);
    // Another decision starts with its own list.
    await more.click();
    await page.getByTestId("decision-0002").click();
    await expect(commits(page)).toHaveCount(1);
    await page.getByTestId("decision-0004").click();
    await expect(commits(page)).toHaveCount(5);
  });

  test("in a draft the parts change the draft, and the history says that it is the one of the main model", async ({ page, server }) => {
    await past(server);
    const draft = await call(server, "POST", "/drafts", { title: "A try" });
    const id: string = draft.id ?? draft.draft?.id;
    await showDecision(page, server, "0004", `draft:${id}`);
    await expect(page.getByTestId("decision-history").getByRole("heading")).toHaveText(/^History\s+of the main model\s*$/);
    await expect(commits(page)).toHaveCount(4);
    await openPart(page, "context");
    await field(page, "context").fill("Only in the draft");
    await savePart(page);
    await expect(record(page)).toContainText("Only in the draft");
    expect((await stored(server, "0004", `draft:${id}`)).context).toBe("Only in the draft");
    expect((await stored(server, "0004")).context).toBe("A second look");
    // A link of the history leads out of the draft.
    await commits(page).nth(2).getByRole("link").click();
    await expect(record(page)).toContainText("A second look");
    await onlyToRead(page);
  });

  test("outside a git repository there is no history, and no error", async ({ page, server }) => {
    const asked = page.waitForResponse((r) => r.url().endsWith("/api/decisions/0004/history"));
    await showDecision(page, server, "0004");
    expect((await asked).status()).toBe(200);
    await expect(page.getByTestId("decision-history")).toHaveCount(0);
    await expect(page.getByTestId("error")).toHaveCount(0);
  });
});

test.describe('a role with a "Cannot see" list', () => {
  test.use({ users: { list: PEOPLE } });
  const asPat = async (browser: Browser, server: Server, id: string): Promise<Page> => {
    const page = await (await browser.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
    await page.goto(server.url);
    await signIn(page, "pat");
    await showDecision(page, server, id);
    return page;
  };

  test("one sentence stands under every history, whether something was left out or not, and no empty list", async ({ page, browser, server }) => {
    commitAll(server.root, "first");
    await tagHidden(server);
    await makePartner(server);
    commitAll(server.root, "tags");
    // 0002 is about nothing hidden. 0004 was about the hidden box for one commit, and is not any more.
    const put = async (body: unknown) => expect((await callAs(server, "architect", "PUT", "/decisions/0004", { body })).status).toBe(200);
    await put({ affects: [HIDDEN.id] });
    commitAll(server.root, "about it");
    await put({ affects: [] });
    commitAll(server.root, "not about it");
    await put({ context: "Later" });
    commitAll(server.root, "later");

    const pat = await asPat(browser, server, "0002");
    const history = pat.getByTestId("decision-history");
    await expect(history.getByTestId("visible-only")).toHaveText("visible parts only");
    await expect(history).toContainText(HISTORY_ENDS);
    await expect(commits(pat)).toHaveCount(1);
    // The same sentence where something was left out, and nothing about what it was.
    await pat.getByTestId("decision-0004").click();
    await expect(history).toContainText(HISTORY_ENDS);
    expect(await commits(pat).count()).toBeLessThan(5);
    await expect(history).not.toContainText(HIDDEN.name);
    // One with no commit to show, because the last one is where they began to see it: the sentence alone.
    const made = await callAs(server, "architect", "POST", "/decisions", { body: { title: "Not in git", affects: [HIDDEN.id] } });
    commitAll(server.root, "hidden from the start");
    expect((await callAs(server, "architect", "PUT", `/decisions/${made.json.id}`, { body: { affects: [] } })).status).toBe(200);
    commitAll(server.root, "not about it any more");
    await pat.reload();
    await showDecision(pat, server, made.json.id);
    await expect(history).toContainText(HISTORY_ENDS);
    await expect(commits(pat)).toHaveCount(0);
    await expect(history.locator("ul")).toHaveCount(0);
    await pat.context().close();

    // Somebody who sees everything is told nothing of the kind.
    await page.reload();
    await signIn(page, "architect");
    await showDecision(page, server, "0002");
    await expect(commits(page)).toHaveCount(1);
    await expect(page.getByTestId("decision-history")).not.toContainText(HISTORY_ENDS);
    await expect(page.getByTestId("decision-history").getByTestId("visible-only")).toHaveCount(0);
  });

  test("they change what they see, and the rest of the decision stays", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server);
    const pat = await asPat(browser, server, "0004");
    await openPart(pat, "context");
    await field(pat, "context").fill("Written by Pat");
    await savePart(pat);
    const { json } = await callAs(server, "architect", "GET", "/decisions/0004");
    expect(json.context).toBe("Written by Pat");
    await expect(pat.getByTestId("decision-affects-add")).toHaveCount(0);
    await openPart(pat, "about");
    // What they cannot see is not offered.
    await expect(pat.getByTestId("decision-affects-add").locator(`option[value="${HIDDEN.id}"]`)).toHaveCount(0);
    await expect(pat.getByTestId("decision-affects-add").locator('option[value="atm"]')).toHaveCount(1);
    await pat.context().close();
  });
});
