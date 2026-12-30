/** One main button (Wave 38c, CAN-13): of the filled buttons that a person sees, no page and no dialog has more than one: the pages and dialogs of a project, of a draft, of an empty project and of a hub that an address or a press or two opens. */

import { mergeTests, type Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { answer, ask, openChat, plan, QUESTION, runNext, useWindow } from "./bmoTurnsHelpers.js";
import { api, expect, ROLE_USERS, signIn, test as served, type Server } from "./fixtures.js";
import { openHubPage, test as inHub } from "./hubFixture.js";
import { answered, answersOf, FIRST, openAt, row, scanned, STRIPE } from "./interviewHelpers.js";

const test = mergeTests(served, inHub);

/** A place: what it is called in a failure, its address after the version, what is pressed there (a test ID, or a selector with a character that no test ID has), and what is then on screen. */
type Place = [name: string, at: string, press: string[], shows: string];

const selector = (id: string) => (/[[. :]/.test(id) ? id : `[data-testid="${id}"]`);

/**
 * The filled buttons in sight, for each dialog, for the chat with BMO (a card beside whatever is open) and for the page (the rest):
 * `button.primary`, and whatever else can be pressed and has the same fill. One under a dialog or behind a page over the diagram is not in sight; one
 * further down in a list that scrolls is, as a person gets there.
 */
const mainButtons = (page: Page): Promise<Record<string, string[]>> =>
  page.evaluate(() => {
    const probe = document.createElement("i");
    probe.style.background = "var(--primary)";
    document.body.append(probe);
    const fill = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const found: Record<string, string[]> = {};
    for (const b of document.querySelectorAll<HTMLElement>('button, a, summary, [role="button"], input[type="submit"]')) {
      if (!b.classList.contains("primary") && getComputedStyle(b).backgroundColor !== fill) continue;
      if (!b.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      b.scrollIntoView({ block: "center" });
      const r = b.getBoundingClientRect();
      const on = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!on || !(b.contains(on) || on.contains(b))) continue;
      const own = b.closest<HTMLElement>('[role="dialog"], dialog, [data-testid="bmo-chat"]');
      const where = own ? `"${own.getAttribute("aria-label") ?? own.querySelector("h2, h3")?.textContent ?? ""}"` : "the page";
      (found[where] ??= []).push(b.dataset.testid ?? b.textContent!.trim());
    }
    return found;
  });

/** What is on screen now: each place with more than one main button that is not in `KNOWN`, named. `seen` gets every one that was found, so that a test can say that the count finds them. */
async function here(page: Page, name: string, seen: string[] = []): Promise<string[]> {
  await page.waitForTimeout(250); // what a page asks the server for after it opens
  const found = Object.entries(await mainButtons(page));
  seen.push(...found.flatMap(([, ids]) => ids));
  return found.filter(([, ids]) => ids.length > 1 && KNOWN[name] !== ids.join(", ")).map(([where, ids]) => `${name}: ${where} has ${ids.length} (${ids.join(", ")})`);
}

/** Every place in turn, each from a fresh page. */
async function tooMany(page: Page, base: string, places: Place[], seen: string[] = []): Promise<string[]> {
  const wrong: string[] = [];
  for (const [name, at, press, shows] of places) {
    await page.goto("about:blank");
    await page.goto(base + at);
    for (const id of press) await page.locator(selector(id)).first().click({ timeout: 5000 });
    await expect(page.locator(selector(shows)).first(), name).toBeVisible();
    wrong.push(...(await here(page, name, seen)));
  }
  return wrong;
}

/**
 * Where two may stay. The card on the empty landscape of a draft says how to begin, and the strip above it holds "Apply…", which a draft always has:
 * the card is gone with the first box. (The other one is "This diagram is not in the model any more" in a draft, which no address and no press leads
 * to: somebody else has to remove the diagram while a text is half typed.)
 */
const KNOWN: Record<string, string> = { "the empty landscape of a draft": "draft-apply, empty-add-system" };

const DIAGRAM = "#/d/containers-internet-banking-system";
const at = (p: string) => `?p=${p}`;

/** The pages over the diagram, by address. */
const PAGES: Place[] = [
  ["the diagram", "", [], "canvas"],
  ["Model", at("model"), [], "model-page"],
  ["Data access", at("access"), [], "access-page"],
  ["Coupling", at("metrics"), [], "metrics-page"],
  ["Coupling, figures of the scan", at("metrics/scan"), [], "metrics-page"],
  ["Characteristics", at("characteristics"), [], "characteristics-page"],
  ["Characteristics of one system", at("characteristics/internet-banking-system"), [], "characteristics-page"],
  ["Dependencies", at("dependencies/api-application"), [], "dependencies-page"],
  ["Notes", at("notes"), [], "notes-page"],
  ["Findings", at("findings"), [], "findings-page"],
  ["Rules", at("rules"), [], "rules-page"],
  ["Review", at("review"), [], "review-page"],
  ["Library", at("reference"), [], "reference-page"],
  ["Decisions", at("decisions"), [], "decisions-page"],
  ["Import code", at("import"), [], "import-page"],
  ["Import code, the steps by hand", at("import"), ["[data-testid='import-advanced'] > summary"], "import-scan"],
  ["the guided import", at("import/interview"), [], "interview-page"],
  ["Talk it through", at("import/talk"), [], "talk-page"],
];

/** Forms in a page, a press away: each has a main button of its own, so the one of its page steps back. */
const FORMS: Place[] = [
  ["a new review", at("review/new"), [], "review-form"],
  ["a new decision", at("decisions"), ["decision-new"], "decision-new-form"],
  ["a decision being edited", at("decisions/0002"), ["decision-edit"], "decision-save"],
  ["a new note of the library", at("reference"), ["reference-new"], "reference-editor"],
];

/** The dialogs, cards and menus that open from the diagram. */
const DIALOGS: Place[] = [
  ["New draft", "", ["new-draft"], "new-draft-dialog"],
  ["New tag group", "", ["new-tag-group"], "tg-save"],
  ["New lens", "", ["new-lens"], "lens-save"],
  ["the list of characteristics", "", ["sidebar-characteristics"], "char-save"],
  ["Cost settings", "", ["sidebar-cost"], "cost-save"],
  ["the name of the workspace", "", ["ws-name"], "dialog"],
  ["Search", "", ["search"], "search-input"],
  ["the help card", "", ["help"], "help-card"],
  ["the bell", "", ["notifications"], "notifications-panel"],
  ["the key", "", ["key-toggle"], "key-rows"],
  ["Settings", "", ["settings-btn"], "settings"],
  ["Export as a page", "", ["export", "export-page-open"], "export-page"],
  ["the checklist", "", ["checklist-open"], "checklist-card"],
  ["System Testing", "", ["testing-toggle"], "testing-strip"],
  ["Intercept points", "", ["testing-toggle", "testing-points"], "testing-setup"],
  ["Move to", "", ["node-payments-service", "move-element"], "move-dialog"],
  ["Delete", "", ["node-payments-service", "delete-element"], "dialog"],
  ["Connect an LLM, for a box", "", ["node-payments-service", "explain-element"], "bmo-connect"],
  ["BMO about a box, for the person's own agent", "", ["node-payments-service", "explain-element", "bmo-connect-use-handoff"], "bmo-handoff-write"],
  ["the chat with BMO", "", ["node-payments-service", "ask-element"], "bmo-chat"],
];

const FLOWS: Place[] = [
  ["a flow", "", [], "flow-panel"],
  ["a variant of a flow", "", ["make-variant"], "variant-dialog"],
];

/** What a draft adds to the diagram. */
const DRAFT_DIALOGS: Place[] = [
  ["Apply", "", ["draft-apply"], "apply-confirm"],
  ["Coding plan", "", ["draft-plan"], "plan-summary"],
  ["Discard", "", ["draft-discard"], "dialog"],
  ["the description of the draft", "", ["[data-testid^='draft-menu-']", "draft-edit-description"], "edit-draft-dialog"],
  ["Move to, in a draft", "", ["node-payments-service", "move-element"], "move-dialog"],
  ["the chat with BMO, in a draft", "", ["node-payments-service", "ask-element"], "bmo-chat"],
];

const HUB_PAGES: Place[] = [
  ["Home", "#/home", [], "home-page"],
  ["Shared catalog", "#/catalog", [], "catalog-page"],
  ["Library of the hub", "#/reference", [], "reference-page"],
  ["a new note of the hub's library", "#/reference", ["reference-new"], "reference-editor"],
  ["History", "#/history", [], "history-page"],
  ["Credentials", "#/settings/credentials", [], "credentials-page"],
  ["a new credential", "#/settings/credentials", ["credential-new"], "credential-form"],
  ["Back up credentials", "#/settings/credentials", ["cred-backup"], "cred-backup-dialog"],
  ["Restore credentials", "#/settings/credentials", ["cred-restore"], "cred-restore-dialog"],
  ["New project", "#/home", ["project-new"], "project-new-dialog"],
  ["Settings of a project", "#/home", ["project-settings-payments"], "project-settings-dialog"],
  ["Remove a project", "#/home", ["project-remove-payments"], "remove-project-dialog"],
  ["Connect an LLM", "#/home", ["home-bmo-connect"], "home-bmo-connect-dialog"],
  ["the help card on a page of the hub", "#/home", ["help"], "help-card"],
  ["Home, as a list", "#/home", ["view-list"], "project-list"],
];
const PEOPLE_PAGES: Place[] = [
  ["People", "#/people", [], "people-grid"],
  ["Add person", "#/people", ["person-add"], "person-add-dialog"],
  ["Roles", "#/people?tab=roles", [], "roles-grid"],
  ["New role", "#/people?tab=roles", ["role-new"], "role-new-dialog"],
];

test.describe("a project", () => {
  // As `dp serve` runs on a person's own computer: a page can be exported there.
  test.use({ localAdmin: true });

  test("no page has more than one, and each that waits for a step has one", async ({ page, server }) => {
    const seen: string[] = [];
    expect(await tooMany(page, server.url + DIAGRAM, [...PAGES, ...FORMS], seen)).toEqual([]);
    // The count sees them: each of these is the one its page is there for.
    for (const id of ["review-new", "review-start", "reference-starters-empty", "reference-save", "decision-new", "decision-new-create", "decision-save", "import-guide", "iv-scan", "talk-ask"])
      expect(seen, id).toContain(id);
  });

  test("no dialog and no card has more than one, and a form has one", async ({ page, server }) => {
    const seen: string[] = [];
    expect(await tooMany(page, server.url + DIAGRAM, DIALOGS, seen)).toEqual([]);
    for (const id of ["draft-create", "tg-save", "lens-save", "char-save", "cost-save", "dialog-confirm", "export-make", "move-confirm", "bmo-connect-use-handoff", "bmo-handoff-write"])
      expect(seen, id).toContain(id);
  });

  // "Continue" of the strip stays above every page over the diagram, also with no call to go on with.
  test("a page over the diagram has one while calls are tested: its own, and not also the one that lets a call go on", async ({ page, server }) => {
    const tested = PAGES.filter(([name]) => /^(Review|Library|Decisions|Import code)$/.test(name)).map(([name, where, press, shows]): Place => [
      `${name}, with the test mode on`,
      `${where}&t=1`,
      press,
      shows,
    ]);
    expect(tested).toHaveLength(4);
    expect(await tooMany(page, server.url + DIAGRAM, tested)).toEqual([]);
  });
});

test.describe("what BMO shows", () => {
  test.use({ bmoFake: { answers: { ask: answer, explain: citedAnswer([{ text: "It takes payments.", cites: [{ kind: "model", ref: "payments-service" }] }]) } } });

  test("the window and the chat have one at each step, and the chat one of its own beside a page", async ({ page, server }) => {
    useWindow(server, 8192);
    const seen: string[] = [];
    const wrong = await tooMany(page, server.url + DIAGRAM, [["the preview of a request", "", ["node-payments-service", "explain-element"], "bmo-send"]], seen);
    await page.getByTestId("bmo-send").click();
    await expect(page.getByTestId("bmo-sheet")).toContainText("It takes payments.");
    wrong.push(...(await here(page, "an answer of BMO's", seen)));
    await page.getByTestId("bmo-close").click();

    await openChat(page);
    await ask(page, QUESTION);
    wrong.push(...(await here(page, "a question that is too large", seen)));
    await plan(page);
    wrong.push(...(await here(page, "the plan of its turns", seen)));
    await runNext(page, server);
    wrong.push(...(await here(page, "the answer to the first turn", seen)));
    expect(wrong).toEqual([]);
    for (const id of ["bmo-send", "bmo-close", "bmo-turns-plan-turns", "bmo-turns-next"]) expect(seen, id).toContain(id);
  });
});

test.describe("a draft", () => {
  test.use({ sampleDraft: true });
  const inDraft = async (server: Server): Promise<(p: Place) => Place> => {
    const [draft] = (await api(server, "/state")).drafts as { id: string }[];
    return ([name, where, press, shows]) => [name, `?m=draft:${draft!.id}&c=base${where.replace("?", "&")}`, press, shows];
  };

  test("the diagram and what opens from it have one each", async ({ page, server }) => {
    const seen: string[] = [];
    expect(await tooMany(page, server.url + DIAGRAM, [PAGES[0]!, ...DRAFT_DIALOGS].map(await inDraft(server)), seen)).toEqual([]);
    expect(await tooMany(page, `${server.url}#/d/flow-make-a-payment`, FLOWS.map(await inDraft(server)), seen)).toEqual([]);
    for (const id of ["draft-apply", "apply-confirm", "variant-create", "move-confirm"]) expect(seen, id).toContain(id);
  });

  // "Apply…" of the strip stays above every page over the diagram, beside the button of that page.
  test("a page over the diagram has one: its own, and not also the one that applies the draft", async ({ page, server }) => {
    expect(await tooMany(page, server.url + DIAGRAM, [...PAGES, ...FORMS].map(await inDraft(server)))).toEqual([]);
  });
});

test.describe("a person who may propose and not edit", () => {
  test.use({ users: { list: ROLE_USERS } });
  const ON_MAIN: Place[] = [...PAGES, FORMS[0]!];
  test.beforeEach(async ({ page }) => {
    await signIn(page, "engineer");
    expect((await page.evaluate(() => fetch("/api/state").then((r) => r.json()))).permissions).toEqual(expect.not.arrayContaining(["edit"]));
  });

  test("the menu of the person and what it opens", async ({ page, server }) => {
    const places: Place[] = [
      ["the menu of the person", "", ["user-chip"], "user-menu"],
      ["What can I do here?", "", ["user-chip", "what-can-i-do"], "what-can-do-dialog"],
    ];
    expect(await tooMany(page, server.url + DIAGRAM, places)).toEqual([]);
  });

  // "Start a draft" of the banner stays above every page over the diagram, beside the button of that page.
  test("a page over the main model has one: its own, and not also the one that starts a draft", async ({ page, server }) => {
    expect(await tooMany(page, server.url + DIAGRAM, ON_MAIN)).toEqual([]);
  });
});

test.describe("an empty project", () => {
  test.use({ project: "empty" });
  const EMPTY = PAGES.filter(([name]) => !/one system|Dependencies/.test(name)).map((p): Place => (p[0] === "the diagram" ? ["the empty landscape", "", [], "empty-state"] : p));
  test("no page has more than one, and in a draft the empty landscape has the two that are known", async ({ page, server }) => {
    expect(await tooMany(page, `${server.url}#/d/landscape`, EMPTY)).toEqual([]);
    const { id } = (await (await fetch(server.url + "api/drafts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "First" }) })).json()) as {
      id: string;
    };
    const seen: string[] = [];
    expect(await tooMany(page, `${server.url}#/d/landscape?m=draft:${id}`, [["the empty landscape of a draft", "", [], "empty-state"]], seen)).toEqual([]);
    expect(seen).toEqual(["draft-apply", "empty-add-system"]);
  });

  test("the guided import has one at each step, up to the draft it makes", async ({ page, server }) => {
    scanned(server.root);
    answered(server.root, ...FIRST);
    await page.reload();
    const seen: string[] = [];
    const wrong: string[] = [];
    for (const place of ["", "about", "about|about:name", "c1"]) {
      await openAt(page, place);
      wrong.push(...(await here(page, `the guided import at "${place}"`, seen)));
    }
    await openAt(page, "c1|rows:lines");
    await row(page, `${STRIPE}~line`).getByTestId("iv-field-label").fill("Pays books through");
    wrong.push(...(await here(page, "a page of answers with one that is not saved", seen)));
    await page.getByTestId("iv-save").click();
    await expect.poll(() => answersOf(server)).toContain(`${STRIPE}~line`);
    await openAt(page, "c1");
    await page.getByTestId("iv-build-run").click();
    await expect(page.getByTestId("import-open-draft")).toBeVisible();
    wrong.push(...(await here(page, "a draft was made from the answers", seen)));
    await openAt(page, "about");
    await openAt(page, "c1");
    await expect(page.getByTestId("iv-open-draft")).toBeVisible();
    wrong.push(...(await here(page, "a part with a draft that is open", seen)));
    await page.getByTestId("iv-open-draft").click();
    await expect(page.getByTestId("draft-banner")).toBeVisible();
    wrong.push(...(await here(page, "the review of what was imported", seen)));
    expect(wrong).toEqual([]);
    for (const id of ["iv-save", "draft-apply"]) expect(seen, id).toContain(id);
  });
});

test.describe("a hub", () => {
  test("no page and no dialog has more than one", async ({ page, hub }) => {
    const seen: string[] = [];
    expect(await tooMany(page, hub.url, HUB_PAGES, seen)).toEqual([]);
    for (const id of ["project-new", "credential-new", "credential-save", "cred-backup-save", "cred-restore-save", "project-new-create", "project-settings-save", "remove-project-confirm"])
      expect(seen, id).toContain(id);
  });

  test.describe("with sign-in on", () => {
    test.use({ hubUsers: { list: ROLE_USERS } });
    test("People and permissions has one on each tab, and its dialogs too", async ({ page, hub }) => {
      await openHubPage(page, hub, "people", "architect");
      const seen: string[] = [];
      expect(await tooMany(page, hub.url, PEOPLE_PAGES, seen)).toEqual([]);
      for (const id of ["person-add", "person-add-submit", "role-new-add"]) expect(seen, id).toContain(id);
    });
  });

  test.describe("with no project", () => {
    test.use({ hubKind: "empty" });
    test("the home page has one", async ({ page, hub }) => {
      const seen: string[] = [];
      expect(await tooMany(page, hub.url, HUB_PAGES.slice(0, 1), seen)).toEqual([]);
      expect(seen).toEqual(["project-new"]);
    });
  });
});
