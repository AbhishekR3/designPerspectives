/** Digests of the code on the Import page (COD-13): building all, what is out of date and one, reading a text, what dp refuses or cannot check, who may build, when it looks, by keyboard, in a narrow window, and not in a static export. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { Project } from "../../src/core/project.js";
import { buildDigests } from "../../src/import/digests.js";
import * as words from "../../src/shared/digestWords.js";
import type { DigestsResponse } from "../../src/shared/types.js";
import * as text from "../../ui/src/common/digestsText.js";
import { at, buildAll, codeFile, digestFile, folder, openDigest, openDigests } from "./digestsHelpers.js";
import { openSite, test as onSite } from "./exportSite.js";
import { callAs, expect, openAdvanced, ROLE_USERS, signIn, sizeTo, test, waitUntil } from "./fixtures.js";
import { makePartner, openAs, PEOPLE } from "./hidingHelpers.js";

const isBuild = (r: { method(): string; url(): string }) => r.method() === "POST" && r.url().endsWith("/api/digests/build");
const isLook = (r: { method(): string; url(): string }) => r.method() === "GET" && r.url().endsWith("/api/digests");

/** A build is over when the list says what it did. */
const idle = async (page: Page) => {
  await expect(at.all(page)).toHaveAttribute("aria-busy", "false");
  await expect(at.look(page)).toHaveAttribute("aria-busy", "false");
};

test("nothing is there yet; build all; a changed file shows after a look, and only what is out of date is built", async ({ page, server }) => {
  await openDigests(page);
  await expect(page.getByTestId("import-section-digests").locator(".pill-badge")).toHaveText("works without an LLM");
  await expect(at.head(page)).toHaveText("5 containers and 27 components: 32 not built.");
  await expect(page.getByTestId("digests-map")).toHaveCount(0);
  // The containers first, the rest on request, and nothing to open.
  await expect(at.rows(page)).toHaveCount(5);
  await expect(page.getByTestId("digests-list").getByRole("button", { name: /^Open/ })).toHaveCount(0);
  await expect(at.row(page, "payments-service")).toContainText("not built");
  await expect(at.due(page)).toHaveCount(0);
  await expect(at.all(page)).toHaveText("Build digests");
  await expect(page.getByTestId("digests-no-code")).toHaveText(/^9 more containers and components have no code path/);

  await at.all(page).click();
  await expect(at.built(page)).toHaveText("32 digests are new or changed.");
  await expect(at.head(page)).toHaveText("5 containers and 27 components: 32 up to date.");
  await expect(page.getByTestId("digests-map")).toHaveText("Map of the code: up to date.");
  await expect(at.all(page)).toHaveText("Build all again");
  expect(fs.existsSync(digestFile(server, "payments-service.md"))).toBe(true);
  await expect(at.row(page, "payments-service")).toContainText(/up to date\s*8 code files · built \d{4}-\d\d-\d\d/);
  await idle(page);

  fs.appendFileSync(codeFile(server, "payments/publisher.ts"), "\nexport function publishTwice() {}\n");
  await at.look(page).click();
  const publisher = at.row(page, "event-publisher");
  await expect(publisher).toHaveAttribute("data-state", "changed");
  await expect(publisher).toContainText("out of date");
  await expect(publisher).toContainText("1 file changed: sample_code/payments/publisher.ts.");
  await expect(at.row(page, "payments-service")).toContainText("1 part inside is out of date.");
  await expect(at.head(page)).toHaveText("5 containers and 27 components: 30 up to date, 2 out of date.");
  // The one that needs a look came to the containers; what the last build did is not how they stand any more.
  await expect(at.rows(page)).toHaveCount(6);
  await expect(at.built(page)).toHaveCount(0);

  const asked = page.waitForRequest(isBuild);
  await expect(at.due(page)).toHaveText("Build the 2 out of date again");
  await at.due(page).click();
  expect((await asked).postDataJSON()).toEqual({ ids: ["event-publisher"] });
  await expect(at.built(page)).toHaveText("1 digest is new or changed.");
  await expect(at.head(page)).toHaveText("5 containers and 27 components: 32 up to date.");
  await expect(at.due(page)).toHaveCount(0);
  expect(fs.readFileSync(digestFile(server, "event-publisher.md"), "utf-8")).toContain("publishTwice");
});

test("one row is built by itself; all parts show on request; the readiness report says how many are out of date after a scan", async ({ page, server }) => {
  await buildAll(server);
  fs.appendFileSync(codeFile(server, "payments/publisher.ts"), "\nexport const a = 1;\n");
  fs.appendFileSync(codeFile(server, "pipeline/mask_pii.py"), "\nA = 1\n");
  await openDigests(page);
  const toggle = page.getByTestId("digests-show-all");
  await expect(toggle).toHaveText("Show all 32 parts");
  await toggle.click();
  await expect(at.rows(page)).toHaveCount(32);
  await expect(page.getByTestId("digests-shown")).toHaveText("All 32 parts are shown.");
  await expect(page.getByRole("list", { name: "Components of Payments Service" }).getByRole("listitem")).toHaveCount(5);
  await toggle.click();
  await expect(at.row(page, "channel-router")).toHaveCount(0);

  const again = page.getByRole("button", { name: "Build again the digest of Event Publisher" });
  await again.focus();
  await page.keyboard.press("Enter");
  await expect(at.built(page)).toHaveText("1 digest is new or changed.");
  // It needs no look any more, and stays in the short list for who pressed its button.
  await expect(at.row(page, "event-publisher")).toHaveAttribute("data-state", "current");
  await expect(again).toBeFocused();
  await expect(page.getByTestId("digests-shown")).toContainText("Those you opened or built stay in the list.");
  await expect(at.row(page, "payments-service")).toHaveAttribute("data-state", "current");
  await expect(at.row(page, "pipeline-worker")).toHaveAttribute("data-state", "changed");

  // What a scan finds goes into the digests: dp looks again by itself after one.
  await idle(page);
  await openAdvanced(page);
  await expect(page.getByTestId("readiness-digests")).toHaveCount(0);
  const looked = page.waitForRequest(isLook);
  await page.getByTestId("import-scan").click();
  await looked;
  const line = page.getByTestId("readiness-digests");
  await expect(line).toHaveText("2 digests of the code are out of date, and BMO is told so.");
  await at.all(page).click();
  await expect(at.head(page)).toHaveText("5 containers and 27 components: 32 up to date.");
  await expect(line).toHaveCount(0);
});

test("a digest opens as text, whatever the model and the code say; one that names a closed path shows why, and no text", async ({ page, server }) => {
  const named = "Publisher <img src=x onerror=alert(1)> [here](https://example.com/)";
  expect((await callAs(server, "architect", "PATCH", "/elements/event-publisher", { body: { name: named } })).status).toBe(200);
  await buildAll(server);
  // dp writes every name as code, so no link comes out of one. Were one there all the same, the page opens nothing from it.
  await page.route(
    (url) => url.pathname === "/api/digests/event-publisher",
    async (route) => {
      const answer = await (await route.fetch()).json();
      await route.fulfill({ json: { ...answer, markdown: `${answer.markdown}\n[a page](https://example.com/)\n` } });
    },
  );
  await openDigests(page);
  await page.getByTestId("digests-show-all").click();
  const open = page.getByRole("button", { name: `Open the digest of ${named}`, exact: true });
  await open.click();
  const dialog = page.getByRole("dialog", { name: `Digest of ${named}` });
  await expect(dialog.getByTestId("digest-about")).toContainText("up to date");
  await expect(dialog.getByTestId("digest-about")).toContainText("2 code files · built 2026-12-01");
  await expect(dialog.getByTestId("digest-markdown")).toContainText("sample_code/payments/publisher.ts");
  await expect(dialog.getByTestId("digest-markdown").getByRole("heading", { level: 3 }).first()).toContainText("Publisher <img");
  await expect(dialog.getByTestId("digest-markdown")).toContainText("a page (https://example.com/)");
  await expect(dialog.locator("img, a")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();

  // Closing the path on this page is enough: dp looks again.
  await openAdvanced(page);
  await page.getByTestId("intake-must-not-open").fill("sample_code/notifications");
  await page.getByTestId("intake-save").click();
  const router = at.row(page, "channel-router");
  await expect(router).toHaveAttribute("data-state", "closed");
  await expect(router).toContainText(words.NAMES_CLOSED);
  await expect(router).not.toContainText("code file");
  await expect(at.head(page)).toContainText("4 name a closed path");
  await page.getByTestId("digest-open-channel-router").click();
  await expect(page.getByTestId("digest-about")).toHaveText(new RegExp(`^\\s*names a closed path\\s*${words.NAMES_CLOSED.replace(/[.]/g, "\\.")}$`));
  await expect(page.getByTestId("digest-markdown")).toHaveCount(0);
});

test("code that is not here is not called up to date, and what dP refuses to build says why", async ({ page, server }) => {
  await buildAll(server);
  // As after a clone: the digests came with the project, and this computer has no record of them.
  fs.rmSync(path.join(server.root, ".dp", "digests"), { recursive: true });
  fs.rmSync(codeFile(server, "notifications"), { recursive: true });
  // A file of somebody's own in the place of a digest's text.
  fs.writeFileSync(digestFile(server, "event-publisher.md"), "My own notes.\n");
  fs.writeFileSync(digestFile(server, "old-part.summary.md"), "Accepted once.\n");
  await openDigests(page);
  const router = at.row(page, "channel-router");
  await expect(router).toHaveAttribute("data-state", "not-checked");
  await expect(router).toContainText(words.NOT_HERE);
  await expect(at.head(page)).toHaveText("5 containers and 27 components: 28 up to date, 4 not checked.");
  await expect(page.getByTestId("digests-map")).toHaveText(`Map of the code: not checked. ${words.MAP_NOT_HERE}`);
  await expect(at.row(page, "payments-service")).toContainText("not built on this computer");
  await expect(page.getByTestId("digests-not-here")).toContainText("not as facts that it can cite");
  await expect(at.row(page, "event-publisher").getByTestId("digest-text-problem")).toHaveText(words.textProblem("other", "event-publisher.md"));
  // Nothing dp could not check is offered as out of date.
  await expect(at.due(page)).toHaveCount(0);

  await at.all(page).click();
  const refused = page.getByTestId("digests-not-built").getByRole("listitem");
  await expect(refused).toHaveCount(4);
  await expect(refused.filter({ hasText: "Channel Router" })).toHaveText(`Channel Router: ${words.NOT_HERE_KEPT}`);
  await expect(refused.filter({ hasText: "Event Publisher" })).toHaveText(`Event Publisher: ${words.NOT_DPS}`);
  await expect(at.built(page)).toContainText("28 digests are unchanged.");
  await expect(at.built(page)).toContainText(words.MAP_KEPT);
  await expect(at.row(page, "payments-service")).not.toContainText("not built on this computer");
  expect(fs.readFileSync(digestFile(server, "event-publisher.md"), "utf-8")).toBe("My own notes.\n");
});

test("while another build runs, this one is refused in the server's words", async ({ page, server }) => {
  await openDigests(page);
  // Builds of the same project one after another, in the server's own process: there is always one that runs.
  const other = new Project(server.root);
  let over = false;
  const running = (async () => {
    while (!over) await buildDigests(other, { today: "2026-12-01" });
  })();
  await at.all(page).click();
  await expect(page.getByTestId("digests-refused")).toHaveText(words.BUILD_RUNS);
  await expect(page.getByTestId("digests-refused")).toHaveRole("alert");
  await expect(at.built(page)).toHaveCount(0);
  over = true;
  await running;
  await idle(page);
  await at.all(page).click();
  await expect(at.built(page)).toHaveText("32 digests are unchanged.");
  await expect(page.getByTestId("digests-refused")).toHaveCount(0);
});

test("a build is asked for once, and the page stays usable meanwhile", async ({ page, server }) => {
  await buildAll(server);
  await openDigests(page);
  let builds = 0;
  page.on("request", (r) => void (builds += Number(isBuild(r))));
  let go = (): void => {};
  const held = new Promise<void>((r) => (go = r));
  await page.route(
    (url) => url.pathname === "/api/digests/build",
    async (route) => {
      await held;
      await route.continue();
    },
  );
  await at.all(page).focus();
  await page.keyboard.press("Enter");
  await expect(at.all(page)).toHaveAttribute("aria-busy", "true");
  const said = page.getByTestId("digests-result");
  await expect(said).toHaveRole("status");
  await expect(said).toHaveText("Reading the code and building the digests. You can go on working here.");
  await page.keyboard.press("Enter");
  const one = page.getByTestId("digest-build-api-application");
  await expect(one).toHaveAttribute("aria-disabled", "true");
  await expect(one).toHaveAccessibleDescription(text.BUILDING);
  await one.focus();
  await page.keyboard.press("Enter");
  // Reading one works.
  await page.getByTestId("digest-open-api-application").click();
  await expect(page.getByTestId("digest-markdown")).toBeVisible();
  await page.keyboard.press("Escape");
  go();
  await expect(said).toHaveText("32 digests are unchanged.");
  await idle(page);
  await expect(one).not.toHaveAttribute("aria-disabled", "true");
  expect(builds).toBe(1);
});

test("dP looks once at a time; a change of the model drops the look that runs and starts another, and nothing looks by itself", async ({ page, server }) => {
  await openDigests(page);
  const looks: string[] = [];
  page.on("request", (r) => void (isLook(r) && looks.push("asked")));
  page.on("requestfailed", (r) => void (isLook(r) && looks.push("dropped")));
  const held: (() => void)[] = [];
  await page.route(
    (url) => url.pathname === "/api/digests",
    async (route) => {
      await new Promise<void>((r) => held.push(r));
      await route.continue().catch(() => undefined); // dropped by then
    },
  );
  await at.look(page).focus();
  await page.keyboard.press("Enter");
  await expect(at.look(page)).toHaveAttribute("aria-busy", "true");
  await page.keyboard.press("Enter");
  // The old list stays meanwhile.
  await expect(at.rows(page)).toHaveCount(5);
  await expect(page.getByTestId("digests-looking")).toHaveCount(0);
  expect(looks).toEqual(["asked"]);

  expect((await callAs(server, "architect", "PATCH", "/elements/payments-service", { body: { name: "Renamed Elsewhere" } })).status).toBe(200);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const three = ["asked", "asked", "dropped"];
  await expect.poll(() => [...looks].sort()).toEqual(three);
  await waitUntil(async () => held.length === 2);
  held.forEach((r) => r());
  await expect(at.row(page, "payments-service")).toContainText("Renamed Elsewhere");
  await idle(page);
  await page.waitForTimeout(1500);
  expect([...looks].sort()).toEqual(three);
});

test("why dP cannot look at the digests stands where the list would be, and Look again takes it away", async ({ page, server }) => {
  fs.mkdirSync(path.dirname(folder(server)), { recursive: true });
  fs.writeFileSync(folder(server), "a file in the folder's place");
  await openDigests(page);
  await expect(page.getByTestId("digests-problem")).toHaveText(words.folderRefused("architecture/import/digests"));
  await expect(page.getByTestId("digests-list")).toHaveCount(0);
  await expect(at.head(page)).toHaveCount(0);
  await expect(at.all(page)).toHaveCount(0);
  fs.rmSync(folder(server));
  await at.look(page).click();
  await expect(at.rows(page)).toHaveCount(5);
  await expect(page.getByTestId("digests-problem")).toHaveCount(0);
  await expect(page.getByTestId("digests-said")).toHaveText("5 containers and 27 components: 32 not built.");
});

test("without the code the digests can still be read: the list says once that dP cannot check them, and offers no build", async ({ page, server }) => {
  await buildAll(server);
  await page.route(
    (url) => url.pathname === "/api/digests",
    async (route) => {
      const answer = (await (await route.fetch()).json()) as DigestsResponse;
      const rows = answer.rows.map((r) => ({ ...r, state: "not-checked", why: words.NO_CODE_HERE }));
      await route.fulfill({ json: { ...answer, rows, map: { state: "not-checked", why: words.NO_CODE_HERE }, problem: words.NO_CODE_HERE } });
    },
  );
  await openDigests(page);
  await expect(page.getByTestId("digests-problem")).toHaveText(words.NO_CODE_HERE);
  await expect(at.head(page)).toHaveText("5 containers and 27 components: 32 not checked.");
  await expect(page.getByTestId("digests-map")).toHaveText("Map of the code: not checked.");
  await expect(at.rows(page)).toHaveCount(5);
  await expect(page.getByText(words.NO_CODE_HERE)).toHaveCount(1);
  await expect(page.getByTestId("digests").getByRole("button", { name: /^Build/ })).toHaveCount(0);
  await openDigest(page, "payments-service");
  await expect(page.getByTestId("digest-markdown")).toContainText("sample_code/payments");
});

test("Look again says what it found while the page shows it: a build takes that away, and each look that fails says why", async ({ page }) => {
  await openDigests(page);
  const said = page.getByTestId("digests-said");
  await expect(said).toHaveRole("status");
  await at.look(page).click();
  await expect(said).toHaveText("5 containers and 27 components: 32 not built.");
  await at.all(page).click();
  await expect(at.head(page)).toHaveText("5 containers and 27 components: 32 up to date.");
  await expect(said).toBeEmpty();
  await idle(page);
  await at.look(page).click();
  await expect(said).toHaveText("5 containers and 27 components: 32 up to date.");

  await page.route(
    (url) => url.pathname === "/api/digests",
    (route) => route.fulfill({ status: 500, json: { detail: "The disk is full." } }),
  );
  const error = page.getByTestId("digests-error");
  await at.look(page).click();
  await expect(error).toContainText("The disk is full.");
  await expect(error).toHaveRole("alert");
  await expect(said).toBeEmpty();
  // An alert is read out when it comes: the same words have to come again.
  await error.evaluate((e) => e.setAttribute("data-first", ""));
  await at.look(page).click();
  await expect(page.locator('[data-testid="digests-error"]:not([data-first])')).toContainText("The disk is full.");
});

test("what dP refused to build is read out once: opening the rest of it is no news", async ({ page, server }) => {
  await buildAll(server);
  const written = fs.readdirSync(folder(server)).filter((f) => /^[a-z].*\.md$/.test(f));
  for (const f of written) fs.writeFileSync(digestFile(server, f), "My own notes.\n");
  await openDigests(page);
  await at.all(page).click();
  const rest = page.getByTestId("digests-result").locator("details");
  await expect(rest).toHaveAttribute("aria-live", "off");
  await rest.locator("summary").click();
  await expect(rest.getByRole("listitem").first()).toBeVisible();
});

test("a button or a row that goes by itself leaves the focus in the section", async ({ page, server }) => {
  await buildAll(server);
  const file = codeFile(server, "payments/publisher.ts");
  const before = fs.readFileSync(file);
  fs.appendFileSync(file, "\nexport const a = 1;\n");
  await openDigests(page);
  let go = (): void => {};
  const hold = async (pathname: string) => {
    const held = new Promise<void>((r) => (go = r));
    await page.route(
      (url) => url.pathname === pathname,
      async (route) => {
        await held;
        await route.continue();
      },
    );
  };
  // The person looks at a row while dp looks again. The row needs no look any more: the focus is on the one in its place.
  await hold("/api/digests");
  fs.writeFileSync(file, before);
  await at.look(page).focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("digest-build-event-publisher").focus();
  go();
  await expect(at.row(page, "event-publisher")).toHaveCount(0);
  await expect(page.getByTestId("digest-open-notification-service")).toBeFocused();

  // The button for what is out of date, which another one made needless.
  fs.appendFileSync(file, "\nexport const b = 1;\n");
  await at.look(page).click();
  await expect(at.due(page)).toBeVisible();
  await hold("/api/digests/build");
  await at.all(page).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+Tab");
  await expect(at.due(page)).toBeFocused();
  await expect(at.due(page)).toHaveAccessibleDescription(text.BUILDING);
  go();
  await expect(at.due(page)).toHaveCount(0);
  await expect(at.all(page)).toBeFocused();
});

test("by keyboard alone: build, look, build what is out of date, read a long text and come back", async ({ page, server }) => {
  await openDigests(page);
  await at.all(page).focus();
  await page.keyboard.press("Space");
  await expect(at.built(page)).toHaveText("32 digests are new or changed.");
  // The button has another name now, and still has the focus.
  await expect(at.all(page)).toHaveText("Build all again");
  await expect(at.all(page)).toBeFocused();
  await idle(page);
  fs.appendFileSync(codeFile(server, "payments/publisher.ts"), "\nexport const a = 1;\n");
  await page.keyboard.press("Tab");
  await expect(at.look(page)).toBeFocused();
  expect(await at.look(page).evaluate((e) => getComputedStyle(e).outlineStyle)).not.toBe("none");
  await page.keyboard.press("Enter");
  await expect(at.due(page)).toBeVisible();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(at.due(page)).toBeFocused();
  await page.keyboard.press("Enter");
  // Its button goes when everything is up to date: the focus is on the one beside it.
  await expect(at.due(page)).toHaveCount(0);
  await expect(at.all(page)).toBeFocused();
  await sizeTo(page, 1100, 400);
  await page.getByTestId("digests-show-all").click();
  await page.getByTestId("digest-open-payments-controller").focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("digest-dialog");
  await expect(dialog.getByTestId("digest-markdown")).toBeVisible();
  await expect(dialog.getByRole("region", { name: "Digest of Payments Controller" })).toBeFocused();
  await page.keyboard.press("End");
  await expect.poll(() => dialog.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  // Past the way to ask BMO for a summary, to the end of the dialog.
  await page.keyboard.press("Tab");
  await expect(dialog.getByTestId("digest-summarise")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Close" }).last()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("digest-open-payments-controller")).toBeFocused();
});

test("in a narrow window nothing is cut off", async ({ page, server }) => {
  await buildAll(server);
  fs.appendFileSync(codeFile(server, "payments/types.ts"), "\nexport type More = 1;\n");
  await sizeTo(page, 390, 800);
  await openDigests(page);
  const section = page.getByTestId("import-section-digests");
  expect(await section.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  const box = (await section.boundingBox())!;
  // The buttons stand below the text of their row, which keeps the whole width.
  const about = (await at.row(page, "payments-service").getByText("8 code files").boundingBox())!;
  expect((await page.getByTestId("digest-open-payments-service").boundingBox())!.y).toBeGreaterThanOrEqual(about.y + about.height);
  for (const button of await section.getByRole("button").all()) {
    const b = (await button.boundingBox())!;
    expect(b.x >= box.x && b.x + b.width <= box.x + box.width).toBe(true);
  }
});

test("while a draft is on screen the section says that the digests are about the main model", async ({ page, server }) => {
  await buildAll(server);
  const made = await callAs(server, "architect", "POST", "/drafts", { body: { title: "Try" } });
  expect(made.status).toBe(200);
  await callAs(server, "architect", "PATCH", "/elements/payments-service", { body: { name: "Only In The Draft" }, draft: made.json.id });
  await openDigests(page);
  await expect(page.getByTestId("import-section-digests")).not.toContainText("the version you are looking at");
  await page.goto(`${server.url}#/d/landscape?m=draft:${made.json.id}&p=import`);
  const asked = page.waitForRequest(isLook);
  await page.reload();
  expect((await asked).headers()["x-dp-model"]).toBe("main");
  await expect(page.getByTestId("import-section-digests")).toContainText("The digests are about the main model, not about the version you are looking at.");
  await expect(at.row(page, "payments-service")).toContainText("Payments Service");
});

test.describe("roles", () => {
  test.use({ users: { list: [...ROLE_USERS, ...PEOPLE.filter((p) => p.role === "partner")] } });

  test("who may not build reads the list and the texts, and has no button to build", async ({ page, server }) => {
    await buildAll(server);
    fs.appendFileSync(codeFile(server, "payments/publisher.ts"), "\nexport const a = 1;\n");
    await signIn(page, "viewer");
    await openDigests(page);
    await expect(page.getByTestId("import-readonly")).toHaveText(
      "Your role cannot scan or import here. That needs the permission “Scan code, fill the intake, check an import file, make an import draft”. You can read what is on this page.",
    );
    await expect(at.head(page)).toHaveText("5 containers and 27 components: 30 up to date, 2 out of date.");
    await expect(page.getByTestId("digests").getByRole("button", { name: /build/i })).toHaveCount(0);
    await at.look(page).click();
    await page.getByTestId("digest-open-event-publisher").click();
    await expect(page.getByTestId("digest-about")).toContainText("1 file changed");
    await expect(page.getByTestId("digest-markdown")).toBeVisible();
  });

  test('a role with a "Cannot see" list is not told of digests, and the page does not ask for them', async ({ browser, server }) => {
    await buildAll(server);
    await makePartner(server);
    const { page, context } = await openAs(browser, server, "pat");
    const asked: string[] = [];
    page.on("request", (r) => void (r.url().includes("/api/digests") && asked.push(r.url())));
    await page.evaluate(() => (window.location.hash = "#/d/landscape?p=import"));
    await expect(page.getByTestId("import-load-error")).toBeVisible();
    await expect(page.getByTestId("import-page")).not.toContainText(/digest/i);
    expect(asked).toEqual([]);
    await context.close();
  });
});

onSite("a static export has no digests", async ({ page, site }) => {
  await openSite(page, site, "#/d/landscape?p=import");
  await page.getByTestId("breadcrumb").waitFor();
  await expect(page.getByTestId("import-page")).toHaveCount(0);
  await expect(page.getByTestId("digests")).toHaveCount(0);
});
