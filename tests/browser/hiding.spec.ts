/** What a role cannot see, on the page (SEC-04, SEC-08, Wave 19): two people on one diagram, the "Cannot see" lists of the Roles tab, BMO's preview, drafts and history in part, and the built-in lenses. */

import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { callAs, expect, node, openDiagram, sizeTo, test, type Server } from "./fixtures.js";
import { HIDDEN, makePartner, openAs, PEOPLE, tagHidden } from "./hidingHelpers.js";

const KEY = "containers-internet-banking-system";
/** Its name as the model writes it, and its ID. (Decision 0001 of the demo says "session cache" in its text: words that people typed stay.) */
const ANYWHERE = new RegExp(`.{0,80}(${HIDDEN.name}|${HIDDEN.id}).{0,80}`);
const answer = JSON.stringify({ statements: [{ text: "It serves the pages.", cites: [{ kind: "model", ref: "api-application" }] }], unknowns: [] });

/** Every answer of the server to this page from now on, as text. */
function answersTo(page: Page): string[] {
  const all: string[] = [];
  page.on("response", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/"))
      void r.text().then(
        (t) => all.push(t),
        () => undefined,
      );
  });
  return all;
}

/** The hidden element is nowhere on the page: not in a text, a title, a label or an ID. */
const nowhere = async (page: Page) => expect(ANYWHERE.exec(await page.content())?.[0]).toBeUndefined();

async function comment(server: Server, id: string, text: string): Promise<string> {
  const r = await callAs(server, "architect", "POST", "/comments", { body: { kind: "question", target: { type: "element", id }, text } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.id ?? r.json.thread?.id;
}

test.use({ users: { list: PEOPLE } });

test.describe("one diagram, two people", () => {
  test.beforeEach(async ({ server }) => {
    await tagHidden(server);
    await makePartner(server);
  });

  test("the architect sees the box and who cannot; the other sees neither the box nor its name, and is told that something is left out", async ({ browser, server }) => {
    const a = await openAs(browser, server, "architect");
    await openDiagram(a.page, KEY);
    await node(a.page, HIDDEN.id).click();
    const seen = a.page.getByTestId("element-seen");
    await expect(seen).toContainText("Only some");
    await expect(seen).toHaveAttribute("aria-label", "Only some roles can see this: Architect, Engineer, Viewer");
    await expect(a.page.locator('[data-testid^="hidden-links-"]')).toHaveCount(0);
    // The tag that hides goes with the box: the question before a delete says what that means.
    await a.page.keyboard.press("Delete");
    const question = a.page.getByRole("dialog");
    await expect(question).toContainText("A role that cannot see all of this will then see what was about it, such as a decision.");
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(a.page.getByTestId("visible-only")).toHaveCount(0);
    // A line to it is for the same people.
    const { edges } = (await callAs(server, "architect", "GET", `/diagrams/${KEY}`)).json;
    const line = edges.find((e: { source: string; target: string }) => e.source === "api-application" && e.target === HIDDEN.id);
    await a.page.getByTestId(`edge-${line.id}`).click({ force: true });
    await expect(a.page.locator('[data-testid^="line-seen-"]').first()).toHaveAttribute("aria-label", "Only some roles can see this: Architect, Engineer, Viewer");
    // Another box is for everyone, and says nothing.
    await node(a.page, "database").click();
    await expect(a.page.getByTestId("field-name")).toHaveValue("Database");
    await expect(seen).toHaveCount(0);
    await a.page.keyboard.press("Delete");
    await expect(question).toContainText("Its connections are deleted too.");
    await expect(question).not.toContainText("A role that");
    await question.getByRole("button", { name: "Cancel" }).click();
    await a.page.getByTestId("user-chip").click();
    await expect(a.page.getByTestId("role-hides")).toHaveCount(0);
    await a.context.close();

    const p = await openAs(browser, server, "pat");
    const answers = answersTo(p.page);
    await p.page.reload();
    await openDiagram(p.page, KEY);
    await expect(node(p.page, "api-application")).toBeVisible();
    await expect(node(p.page, HIDDEN.id)).toHaveCount(0);
    // One mark on the neighbour, with the same words in its panel.
    const mark = p.page.getByTestId("hidden-links-api-application");
    await expect(mark).toHaveAttribute("aria-label", "connects to parts you cannot see");
    await expect(p.page.getByTestId("hidden-links-database")).toHaveCount(0);
    await node(p.page, "api-application").click();
    await expect(p.page.getByTestId("element-hidden-links")).toHaveText(/connects to parts you cannot see/i);
    await expect(p.page.getByTestId("element-seen")).toHaveCount(0);
    // The one line in the user menu.
    await p.page.getByTestId("user-chip").click();
    await expect(p.page.getByTestId("role-hides")).toHaveText("Your role does not show you everything in this project.");
    await p.page.keyboard.press("Escape");
    // A total says what it is a total of.
    await p.page.getByTestId("dock-cost").click();
    await p.page.getByTestId("overlay-@cost").click();
    await expect(p.page.getByTestId("cost-total")).toContainText("visible parts only");
    await nowhere(p.page);
    expect(answers.length).toBeGreaterThan(3);
    expect(answers.map((t) => ANYWHERE.exec(t)?.[0]).filter(Boolean)).toEqual([]);
    await p.context.close();
  });

  test("the keyboard reaches the names of the roles that see a box, and the tooltip stays until the focus leaves", async ({ browser, server }) => {
    await comment(server, "api-application", "Who owns this?");
    const { page, context } = await openAs(browser, server, "architect");
    await openDiagram(page, KEY);
    await node(page, HIDDEN.id).click();
    const seen = page.getByTestId("element-seen");
    await expect(seen).toHaveText("Only some");
    await page.mouse.move(750, 20);
    await page.getByTestId("ask-element").focus();
    await page.keyboard.press("Shift+Tab");
    await expect(seen).toBeFocused();
    const tip = page.getByTestId("tooltip");
    await expect(tip).toHaveText("Only some roles can see this: Architect, Engineer, Viewer");
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("ask-element")).toBeFocused();
    await expect(tip).toHaveCount(0);
    // Escape takes the tooltip away and leaves the focus.
    await page.keyboard.press("Shift+Tab");
    await expect(tip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    // "Anyone" says all there is to say: written out, and no stop for the keyboard on every comment.
    await page.getByTestId("comments-open").click();
    const anyone = page.locator('[data-testid^="thread-seen-"]').first();
    await expect(anyone).toHaveText("Anyone");
    await expect(anyone).not.toHaveAttribute("tabindex");
    await context.close();
  });

  test("the user menu by keyboard: the line is heard with the first item, and the focus comes back to the button", async ({ browser, server }) => {
    const { page, context } = await openAs(browser, server, "pat");
    const chip = page.getByTestId("user-chip");
    await chip.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    const first = page.getByTestId("what-can-i-do");
    await expect(first).toBeFocused();
    await expect(first).toHaveAccessibleDescription("Your role does not show you everything in this project.");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("user-menu")).toHaveCount(0);
    await expect(chip).toBeFocused();
    // The dialog of the first item gives the focus back too.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("what-can-i-do-list")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("what-can-i-do-list")).toHaveCount(0);
    await expect(chip).toBeFocused();
    await context.close();
  });

  test("a name that must stay as it is says why", async ({ browser, server }) => {
    const { page, context } = await openAs(browser, server, "pat");
    await page.getByRole("button", { name: /^Audience/ }).click();
    const why = /Your role does not show you everything in this project\. So you can add values here/;
    for (const id of ["tg-name", "tg-value-0"]) {
      await expect(page.getByTestId(id)).toHaveAttribute("readonly", "");
      await expect(page.getByTestId(id)).toHaveAccessibleDescription(why);
    }
    await page.getByTestId("tg-add-value").click();
    await expect(page.getByTestId("tg-value-1")).toBeEditable();
    await expect(page.getByTestId("tg-value-1")).toHaveAccessibleDescription("");
    await context.close();
  });

  test("the box with the mark keeps its place and its size, and the mark covers no text", async ({ browser, server }) => {
    const p = await openAs(browser, server, "pat");
    await openDiagram(p.page, KEY);
    const at = async (id: string) => (await p.page.getByTestId(id).boundingBox())!;
    const box = await at("node-api-application");
    const mark = await at("hidden-links-api-application");
    // At the lower right corner, half outside the box.
    expect(mark.x + mark.width).toBeLessThanOrEqual(box.x + box.width + 1);
    expect(mark.y + mark.height).toBeGreaterThan(box.y + box.height);
    const texts = await node(p.page, "api-application").evaluate((el) => {
      const range = document.createRange();
      const out: { x: number; y: number; r: number; b: number }[] = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      // Zoomed out, a box holds some texts only for a screen reader, cut to nothing or moved out of their mark (Wave 38c): nothing can cover those.
      const cut = (e: Element): boolean => e !== el && (getComputedStyle(e).clipPath !== "none" || cut(e.parentElement!));
      while (walk.nextNode()) {
        const around = walk.currentNode.parentElement!;
        if (cut(around)) continue;
        const { left, right } = around.getBoundingClientRect();
        range.selectNodeContents(walk.currentNode);
        for (const r of range.getClientRects()) if (r.left < right && r.right > left) out.push({ x: r.left, y: r.top, r: r.right, b: r.bottom });
      }
      return out;
    });
    expect(texts.length).toBeGreaterThan(0);
    const over = texts.filter((t) => t.x < mark.x + mark.width && t.r > mark.x && t.y < mark.y + mark.height && t.b > mark.y);
    expect(over).toEqual([]);
    await p.context.close();
  });

  test("what needs the whole project is not offered, and the pages say that they show a part", async ({ browser, server }) => {
    const p = await openAs(browser, server, "pat");
    const refused: string[] = [];
    p.page.on("response", (r) => r.status() === 403 && refused.push(new URL(r.url()).pathname));
    await openDiagram(p.page, KEY);
    // The role has `import` and `testing`, but not while it has a list.
    await expect(p.page.getByTestId("open-import")).toHaveCount(0);
    await expect(p.page.getByRole("button", { name: "Test", exact: true })).toHaveCount(0);
    for (const [page, heading] of [
      ["model", "Model"],
      ["dependencies/api-application", "Dependencies"],
      ["metrics", "Metrics"],
      ["findings", "Findings"],
      ["access", "Data access"],
      ["characteristics", "Characteristics"],
    ] as const) {
      await p.page.evaluate((h) => (window.location.hash = h), `#/d/${KEY}?p=${page}`);
      await expect(p.page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
      await expect(p.page.getByTestId("visible-only").first()).toHaveText("visible parts only");
    }
    await p.page.evaluate((h) => (window.location.hash = h), `#/d/${KEY}?p=metrics/scan`);
    await expect(p.page.getByText("From the code scan")).toHaveCount(0);
    await p.page.evaluate((h) => (window.location.hash = h), `#/d/${KEY}?p=access`);
    await expect(p.page.getByTestId("access-link-people")).toHaveCount(0);
    await p.page.evaluate(() => (window.location.hash = "#/home"));
    await expect(p.page.locator('[data-testid^="project-visible-only-"]').first()).toHaveText("visible parts only");
    await p.page.evaluate(() => (window.location.hash = "#/catalog"));
    await expect(p.page.getByTestId("catalog-visible-only")).toHaveText("visible parts only");
    await expect(p.page.getByTestId("rail-people")).toHaveCount(0);
    expect(refused).toEqual([]);
    await p.context.close();
  });

  test("a flow with steps the person cannot see says so in the list and in the player", async ({ browser, server }) => {
    const { flows } = (await callAs(server, "architect", "GET", "/state")).json;
    const flow = flows.find((f: { title: string }) => f.title === "Make a payment");
    const p = await openAs(browser, server, "pat");
    await openDiagram(p.page, KEY);
    await p.page.getByTestId("flows-menu").click();
    await expect(p.page.getByTestId(`flow-hidden-${flow.key}`)).toHaveAttribute("aria-label", "has steps you cannot see");
    await p.page.evaluate((k) => (window.location.hash = `#/d/${k}`), flow.key);
    await expect(p.page.getByTestId("player-hidden-steps")).toContainText(/has steps you cannot see/i);
    await nowhere(p.page);
    await p.context.close();
  });

  test("a comment thread: who can read it, and no name of what the reader cannot see", async ({ browser, server }) => {
    const about = await comment(server, HIDDEN.id, "Is this fast enough?");
    const other = await comment(server, "api-application", "Who owns this?");
    const a = await openAs(browser, server, "architect");
    await openDiagram(a.page, KEY);
    await node(a.page, HIDDEN.id).click();
    await expect(a.page.getByTestId(`thread-seen-${about}`)).toHaveAttribute("aria-label", "Everyone who can open this project can see this");
    await a.context.close();

    const p = await openAs(browser, server, "pat");
    await openDiagram(p.page, KEY);
    await p.page.getByTestId("comments-open").click();
    await expect(p.page.getByTestId(`thread-${other}`)).toContainText("API Application");
    const thread = p.page.getByTestId(`thread-${about}`);
    await expect(thread).toContainText("Is this fast enough?");
    await expect(p.page.getByTestId(`thread-seen-${about}`)).toHaveAttribute("aria-label", "Everyone who can open this project can see this");
    await nowhere(p.page);
    await p.context.close();
  });

  test("a draft with changes the person cannot see: its fixed title, and nothing that needs all of it", async ({ browser, server }) => {
    const made = await callAs(server, "architect", "POST", "/drafts", { body: { title: "A faster Session Cache", description: "" } });
    const id = made.json.id as string;
    const change = await callAs(server, "architect", "PATCH", `/elements/${HIDDEN.id}`, { body: { description: "Holds sessions for an hour." }, draft: id });
    expect(change.status, JSON.stringify(change.json)).toBe(200);
    const p = await openAs(browser, server, "pat");
    await openDiagram(p.page, KEY);
    const list = p.page.getByTestId("draft-list");
    await expect(list).toContainText("A draft with parts you cannot see");
    const row = list.getByRole("button", { name: "A draft with parts you cannot see", exact: true });
    // Its ID here is a stand-in: no folder and no command has it.
    await expect(row).toHaveAttribute("title", "A draft with parts you cannot see");
    await row.click();
    await expect(p.page.getByTestId("draft-in-part")).toHaveText("This contains parts you cannot see; ask someone who can.");
    for (const act of ["draft-apply", "draft-update", "draft-rename", "draft-discard"]) await expect(p.page.getByTestId(act)).toHaveCount(0);
    await expect(p.page.getByText("No changes in the parts you can see.")).toBeVisible();
    await p.page.getByTestId("draft-plan").click();
    const plan = p.page.getByRole("dialog");
    await expect(plan).toContainText("Write the code on a branch, check progress here, then apply the draft.");
    await expect(plan).not.toContainText("dp plan");
    await nowhere(p.page);
    await p.context.close();
  });

  test("a commit with changes the person cannot see: its fixed subject", async ({ browser, server }) => {
    const env = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Ann",
      GIT_AUTHOR_EMAIL: "ann@example.com",
      GIT_COMMITTER_NAME: "Ann",
      GIT_COMMITTER_EMAIL: "ann@example.com",
    };
    const git = (...args: string[]) => execFileSync("git", args, { cwd: server.root, env, stdio: "ignore" });
    git("init", "-q", "-b", "main", "--template=");
    git("add", "-A");
    git("commit", "-q", "-m", "First");
    await callAs(server, "architect", "PATCH", `/elements/${HIDDEN.id}`, { body: { description: "Holds sessions for an hour." } });
    git("commit", "-q", "-a", "-m", "Session Cache keeps sessions longer");
    await callAs(server, "architect", "PATCH", "/elements/database", { body: { description: "The accounts." } });
    git("commit", "-q", "-a", "-m", "Say what the database holds");
    const p = await openAs(browser, server, "pat");
    await p.page.evaluate(() => (window.location.hash = "#/history"));
    await expect(p.page.getByText("Say what the database holds")).toBeVisible();
    await expect(p.page.getByText("A change with parts you cannot see").first()).toBeVisible();
    await expect(p.page.getByRole("button", { name: /^Commit/ })).toHaveCount(0);
    await nowhere(p.page);
    await p.context.close();
  });
});

test.describe("the lists on the Roles tab", () => {
  test("from adding an entry to in force: the marks while editing, the words before saving, and the other person's next look", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server, { cannotSee: [] });
    const p = await openAs(browser, server, "pat");
    await openDiagram(p.page, KEY);
    await expect(node(p.page, HIDDEN.id)).toBeVisible();

    const a = await openAs(browser, server, "architect");
    await a.page.goto(`${server.url}#/people?tab=roles`);
    await a.page.getByTestId("cannot-see-group").scrollIntoViewIfNeeded();
    await expect(a.page.getByTestId("roles-save")).toBeDisabled();
    await expect(a.page.getByTestId("kept-partner-testing")).toHaveCount(0);
    const input = a.page.getByTestId("cannot-see-input-partner");
    // The tags of the model are offered.
    const offered = await a.page.locator(`datalist[id="${await input.getAttribute("list")}"] option`).evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value));
    expect(offered).toContain(HIDDEN.tag);
    await input.fill(HIDDEN.tag);
    await input.press("Enter");
    const cell = a.page.getByTestId("cannot-see-partner");
    await expect(cell).toContainText(HIDDEN.tag);
    await expect(cell).toContainText("Only some");
    await expect(cell).not.toContainText("matches nothing now");
    // At once, before anything is saved: what the role is given but does not have while it has a list.
    await expect(a.page.getByTestId("kept-partner-testing")).toContainText('kept back while this role has a "Cannot see" list');
    await expect(a.page.getByTestId("kept-partner-edit")).toHaveCount(0);
    // Free text too, and dp says that nothing has it now.
    await input.fill("Audience: Board");
    await input.press("Enter");
    await expect(a.page.getByTestId("cannot-see-partner-Audience: Board")).toContainText("matches nothing now");

    await a.page.getByTestId("roles-save").click();
    await expect(a.page.getByTestId("roles-diff")).toContainText(HIDDEN.tag);
    await a.page.getByTestId("roles-save-confirm").click();
    await expect(a.page.getByTestId("roles-save-dialog")).toHaveCount(0);
    await expect(a.page.getByTestId("roles-save")).toBeDisabled();
    const stored = (await callAs(server, "architect", "GET", "/roles")).json.roles.find((r: { id: string }) => r.id === "partner");
    expect(stored.cannotSee).toEqual(["Audience: Board", HIDDEN.tag]);

    await p.page.reload();
    await openDiagram(p.page, KEY);
    await expect(p.page.getByTestId("hidden-links-api-application")).toBeVisible();
    await expect(node(p.page, HIDDEN.id)).toHaveCount(0);
    await nowhere(p.page);
    await p.context.close();
    await a.context.close();
  });

  test("the keyboard alone: add, hear about a double, take out, and nothing is left to save", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server);
    const { page, context } = await openAs(browser, server, "architect");
    await page.goto(`${server.url}#/people?tab=roles`);
    const input = page.getByTestId("cannot-see-input-partner");
    await input.focus();
    await page.keyboard.type("Risk: Hihg");
    await page.keyboard.press("Enter");
    // Said at once, and again with the button that takes it out: most often it is a slip of the pen.
    await expect(page.getByTestId("cannot-see-partner").getByRole("status")).toHaveText("Risk: Hihg added. It matches nothing now.");
    await page.keyboard.press("Shift+Tab");
    const slip = page.getByRole("button", { name: "Remove Risk: Hihg from what Partner cannot see" });
    await expect(slip).toBeFocused();
    await expect(slip).toHaveAccessibleDescription("matches nothing now");
    await page.keyboard.press("Enter");
    await input.focus();
    await page.keyboard.type("Risk: High");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("cannot-see-partner-Risk: High")).toBeVisible();
    await expect(page.getByTestId("cannot-see-partner").getByRole("status")).toHaveText("Risk: High added.");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    // The same tag in another case is the same tag.
    await page.keyboard.type("risk:high");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("cannot-see-partner").getByRole("status")).toHaveText("risk:high is in the list already.");
    await expect(page.getByTestId("cannot-see-partner").getByRole("listitem")).toHaveCount(2);
    // Back to the button of the last entry, in the order of the file, and out with it: the next one has the keyboard.
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Remove Risk: High from what Partner cannot see" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("cannot-see-partner-Risk: High")).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Remove ${HIDDEN.tag} from what Partner cannot see` })).toBeFocused();
    await expect(page.getByTestId("roles-save")).toBeDisabled();
    // The last one out: the field has the keyboard, and the role has its permissions back.
    await page.keyboard.press("Enter");
    await expect(input).toBeFocused();
    await expect(page.getByTestId("kept-partner-testing")).toHaveCount(0);
    await expect(page.getByTestId("roles-save")).toBeEnabled();
    // What is typed counts when the field is left.
    await page.keyboard.type(HIDDEN.tag);
    await page.keyboard.press("Tab");
    await expect(page.getByTestId(`cannot-see-partner-${HIDDEN.tag}`)).toBeVisible();
    await expect(page.getByTestId("roles-save")).toBeDisabled();
    await context.close();
  });

  test("after a save the keyboard is back at the Save button", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server);
    const { page, context } = await openAs(browser, server, "architect");
    await page.goto(`${server.url}#/people?tab=roles`);
    const save = page.getByTestId("roles-save");
    // Nothing to save yet: it can be reached and does nothing.
    await save.focus();
    await expect(save).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("roles-save-dialog")).toHaveCount(0);
    await page.getByTestId("cannot-see-input-viewer").fill("Audience: Internal");
    await page.keyboard.press("Enter");
    await save.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("roles-save-confirm")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("roles-save-dialog")).toHaveCount(0);
    await expect(save).toBeDisabled();
    // A browser takes the focus from a button that became disabled when it next draws the page.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(save).toBeFocused();
    await context.close();
  });

  test("a tag that is typed and in no list yet is unsaved: Ctrl/Cmd+S says to save, and leaving asks", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server, { cannotSee: [] });
    const { page, context } = await openAs(browser, server, "architect");
    await page.goto(`${server.url}#/people?tab=roles`);
    const input = page.getByTestId("cannot-see-input-partner");
    await input.fill(HIDDEN.tag);
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.getByTestId("toast-info")).toContainText("The role changes are not saved. Use its Save button.");
    await expect(page.getByTestId(`cannot-see-partner-${HIDDEN.tag}`)).toBeVisible();
    await expect(page.getByTestId("roles-save")).toBeEnabled();
    // The roles that have no list see it, whatever is in the others.
    await expect(page.getByTestId("cannot-see-by-partner")).toHaveAttribute("aria-label", "Only some roles can see this. The roles with no list see it: Architect, Engineer, Viewer");
    await context.close();
  });

  test("a narrow window keeps the lists in reach", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server);
    const { page, context } = await openAs(browser, server, "architect");
    await sizeTo(page, 700, 800);
    await page.goto(`${server.url}#/people?tab=roles`);
    const input = page.getByTestId("cannot-see-input-partner");
    await input.scrollIntoViewIfNeeded();
    await input.click();
    await expect(input).toBeFocused();
    // The heads of the table are out of the window by now, so the cell says itself whose list it is.
    await expect(page.getByTestId("roles-grid").locator("thead")).not.toBeInViewport();
    await expect(page.getByTestId("cannot-see-partner").getByText("Partner cannot see")).toBeInViewport();
    // The table moves sideways with the keyboard; what the lists do is under it, and wraps.
    await expect(page.getByRole("region", { name: "Table of roles" })).toHaveAttribute("tabindex", "0");
    await sizeTo(page, 320, 800);
    const about = page.getByTestId("cannot-see-about");
    await about.scrollIntoViewIfNeeded();
    const box = (await about.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    await context.close();
  });
});

test.describe("BMO's preview", () => {
  test.use({ bmoFake: { answers: { explain: answer, ask: answer } } });

  test("says who it was built for and what it holds; a person who sees all is told what only some can see", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server);
    const p = await openAs(browser, server, "pat");
    await openDiagram(p.page, KEY);
    await node(p.page, "api-application").click();
    await p.page.getByTestId("explain-element").click();
    await expect(p.page.getByTestId("bmo-built-for")).toHaveText("Built for Partner: parts you cannot see are left out.");
    await expect(p.page.getByTestId("bmo-holds-object").or(p.page.getByTestId("bmo-holds").getByText("What it is about")).first()).toBeVisible();
    await expect(p.page.getByTestId("bmo-holds").locator('[data-seen="some"]')).toHaveCount(0);
    await nowhere(p.page);
    await p.page.keyboard.press("Escape");
    // The chat shows the same two things; the question is the person's own.
    await p.page.getByTestId("ask-element").click();
    await p.page.getByTestId("bmo-chat-input").fill("What does [API Application] do?");
    await p.page.keyboard.press("Enter");
    await expect(p.page.getByTestId("bmo-chat-preview").getByTestId("bmo-built-for")).toBeVisible();
    await expect(p.page.getByTestId("bmo-holds-question").getByRole("img")).toHaveAttribute("aria-label", /^Only you/);
    await expect(p.page.getByTestId("bmo-holds-question")).toContainText("Only you");
    await nowhere(p.page);
    await p.context.close();

    const a = await openAs(browser, server, "architect");
    await openDiagram(a.page, KEY);
    await node(a.page, HIDDEN.id).click();
    await a.page.getByTestId("explain-element").click();
    await expect(a.page.getByTestId("bmo-holds")).toBeVisible();
    await expect(a.page.getByTestId("bmo-built-for")).toHaveCount(0);
    await expect(a.page.getByTestId("bmo-holds").locator('[data-seen="some"]').first()).toHaveAttribute("aria-label", /^Only some/);
    // The state is written beside the symbol.
    await expect(a.page.getByTestId("bmo-holds").locator('[data-seen="some"]').first()).toHaveText("Only some");
    await a.context.close();
  });
});

test.describe("a stored question from before the role had its list", () => {
  test.use({ bmoFake: { answers: { ask: JSON.stringify({ statements: [{ text: "The Session Cache holds them.", cites: [{ kind: "model", ref: HIDDEN.id }] }], unknowns: [] }) } } });

  test("keeps its place and says why it is not shown; it cannot be asked again", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server, { cannotSee: [] });
    const { page, context } = await openAs(browser, server, "pat");
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    await page.getByTestId("bmo-chat-input").fill("What does [Session Cache] hold?");
    await page.keyboard.press("Enter");
    await page.getByTestId("bmo-chat-send").click();
    await expect(page.locator('[data-testid="bmo-chat-message"][data-role="bmo"]')).toContainText("The Session Cache holds them.");

    const { roles } = (await callAs(server, "architect", "GET", "/roles")).json;
    const put = await callAs(server, "architect", "PUT", "/roles", { body: { roles: roles.map((r: { id: string }) => (r.id === "partner" ? { ...r, cannotSee: [HIDDEN.tag] } : r)) } });
    expect(put.status, JSON.stringify(put.json)).toBe(200);
    await page.reload();
    await openDiagram(page, KEY);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    await page.getByTestId("bmo-conv-toggle").click();
    await page.getByTestId("bmo-conv-item").first().getByTestId("bmo-conv-open").click();
    const turn = page.getByTestId("bmo-turn-not-shown");
    await expect(turn).toContainText("This question and its answer are not shown");
    await expect(turn.getByRole("button")).toHaveCount(0);
    await nowhere(page);
    await context.close();
  });
});

test("the hand-off to the person's own agent asks for the pasted answer only", async ({ browser, server }) => {
  await tagHidden(server);
  await makePartner(server);
  const { page, context } = await openAs(browser, server, "pat");
  await openDiagram(page, KEY);
  await node(page, "api-application").click();
  await page.getByTestId("explain-element").click();
  await page.getByTestId("bmo-connect-use-handoff").click();
  await expect(page.getByTestId("bmo-built-for")).toBeVisible();
  await page.getByTestId("bmo-handoff-write").click();
  await expect(page.getByText("When your agent is done, paste its answer here.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Read the answer" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Check", exact: true })).toBeVisible();
  await context.close();
});

test.describe("with sign-in off", () => {
  test.use({ users: null });

  test("the page says nothing of who can see what", async ({ page }) => {
    await openDiagram(page, KEY);
    await node(page, "api-application").click();
    await expect(page.getByTestId("field-name")).toHaveValue("API Application");
    await expect(page.locator("[data-seen]")).toHaveCount(0);
    await expect(page.getByTestId("visible-only")).toHaveCount(0);
    await expect(page.locator('[data-testid^="hidden-links-"]')).toHaveCount(0);
  });

  const LENSES = [
    { id: "devops", overlay: "@tech", tab: "tech", shown: ["sec-characteristics", "sec-usage"], left: ["sec-cost", "sec-tradeoffs"], technology: true },
    { id: "security", overlay: "@char:Security", tab: "char", shown: ["sec-sensitive", "sec-characteristics", "sec-tradeoffs"], left: ["sec-cost", "sec-code"], technology: true },
    { id: "business", overlay: "@cost", tab: "cost", shown: ["sec-cost", "sec-tradeoffs"], left: ["sec-code", "sec-sensitive", "sec-usage"], technology: false },
  ];
  for (const lens of LENSES)
    test(`the built-in lens ${lens.id} starts with its colours and shows its own sections`, async ({ page }) => {
      await page.getByTestId("breadcrumb").waitFor();
      await page.getByTestId("lens-select").selectOption(lens.id);
      await openDiagram(page, KEY);
      if (!(await page.getByTestId(`overlay-${lens.overlay}`).count())) await page.getByTestId(`dock-${lens.tab}`).click();
      await expect(page.getByTestId(`overlay-${lens.overlay}`)).toHaveAttribute("aria-pressed", "true");
      await node(page, "api-application").click();
      await expect(page.getByTestId("field-name")).toHaveValue("API Application");
      for (const id of lens.shown) await expect(page.getByTestId(id), id).toHaveCount(1);
      for (const id of lens.left) await expect(page.getByTestId(id), id).toHaveCount(0);
      await expect(page.getByTestId("field-technology")).toHaveCount(lens.technology ? 1 : 0);
    });

  test("the help says what each built-in lens is for", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.keyboard.press("?");
    await page.getByTestId("help-entry-work").click();
    const names = await page.getByTestId("help-lenses").getByRole("rowheader").allTextContents();
    expect(names).toEqual(["Engineer", "Architect", "DevOps", "Security", "Business"]);
  });
});
