/** The notice that the server runs another version of dp than this page came with (Wave 38c), in a project and on the pages of a hub: said once, not while it is the same; and Reload keeps what is typed: a field that saves by leaving is saved, a form and a comment ask, a save on its way is waited for, a refused one asks. */

import { mergeTests, type Page, type Route } from "@playwright/test";
import { version } from "../../src/core/project.js";
import { api, clickEmptyCanvas, expect, node, openDiagram, ROLE_USERS, type Server, signIn, test as served, waitUntil } from "./fixtures.js";
import { openHubPage, test as inHub } from "./hubFixture.js";

const test = mergeTests(served, inHub);

const KEY = "containers-internet-banking-system";
const BOX = "web-application";
const notice = (page: Page) => page.getByTestId("toast-report");
const reload = (page: Page) => page.getByTestId("report-action");
const description = (page: Page) => page.getByTestId("field-description");

/** From now on every answer about the project or the hub names `dp` as the version of the server. */
async function serverRuns(page: Page, dp: string): Promise<void> {
  const name = async (r: Route) => {
    if (r.request().method() !== "GET") return r.fallback();
    const response = await r.fetch().catch(() => null);
    if (!response) return; // the test is over, and its server with it, while the page still loads
    if (!response.ok()) return r.fulfill({ response });
    await r.fulfill({ response, json: { ...((await response.json()) as object), dp } });
  };
  await page.unroute(/\/api\/(state|hub)(\?|$)/);
  await page.route(/\/api\/(state|hub)(\?|$)/, name);
}

/** The person comes back to this window: the page asks the server what is new. */
async function lookAgain(page: Page): Promise<void> {
  const asked = page.waitForResponse(/\/api\/(state|hub)(\?|$)/);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await asked;
}

/** Marks this page, so that a reload is seen: the mark is gone then. */
const markPage = (page: Page) => page.evaluate(() => void ((window as unknown as { same?: boolean }).same = true));
const isSame = (page: Page) => page.evaluate(() => (window as unknown as { same?: boolean }).same === true);
const reloaded = (page: Page) => waitUntil(async () => !(await isSame(page)));

/** Opens a diagram with a box selected, updates the server, and waits for the notice. */
async function withNotice(page: Page): Promise<void> {
  await openDiagram(page, KEY);
  await node(page, BOX).click();
  await expect(description(page)).toBeVisible();
  await serverRuns(page, "99.1.0");
  await lookAgain(page);
  await expect(notice(page)).toContainText("The server now runs dP 99.1.0. Reload the page to use it.");
  await markPage(page);
}

const saved = async (server: Server) => ((await api(server, "/state")) as { elements: { id: string; description: string }[] }).elements.find((e) => e.id === BOX)!.description;

test("in a project it is said once, stays gone when it is dismissed, and is said again for a third version", async ({ page, server }) => {
  await openDiagram(page, "landscape");
  await lookAgain(page);
  await expect(notice(page)).toHaveCount(0);
  await serverRuns(page, version()); // the same one, named again
  await lookAgain(page);
  await expect(notice(page)).toHaveCount(0);

  await serverRuns(page, "99.1.0");
  await lookAgain(page);
  await expect(notice(page)).toContainText("The server now runs dP 99.1.0. Reload the page to use it.");
  await expect(reload(page)).toHaveText("Reload");
  await notice(page)
    .getByRole("button", { name: /dismiss/i })
    .click();
  await expect(notice(page)).toHaveCount(0);
  // The model has changed, so the page takes the whole answer in, which names the version again.
  const changed = await fetch(`${server.url}api/elements/atm`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Cash machine" }) });
  expect(changed.ok).toBe(true);
  await lookAgain(page);
  await expect(node(page, "atm")).toContainText("Cash machine");
  await expect(notice(page)).toHaveCount(0);

  await serverRuns(page, "99.2.0");
  await lookAgain(page);
  await expect(notice(page)).toContainText("The server now runs dP 99.2.0.");
  // Nothing typed: Reload asks nothing, and the new page says nothing of it, for it came from that version.
  await markPage(page);
  await reload(page).click();
  await reloaded(page);
  await page.getByTestId("breadcrumb").waitFor();
  await lookAgain(page);
  await expect(notice(page)).toHaveCount(0);
});

/** Types into the box "Describe the system" and closes its page: the text is kept for the next time. */
async function describe(page: Page, text: string): Promise<void> {
  await page.evaluate(() => (window.location.hash = "#/d/containers-internet-banking-system?p=import/describe"));
  await page.getByTestId("describe-text").fill(text);
  await page.evaluate(() => (window.location.hash = "#/d/containers-internet-banking-system"));
  await expect(page.getByTestId("describe-text")).toHaveCount(0);
}

test.describe("Reload with something typed", () => {
  test("a field that saves by leaving is saved, by mouse and by keyboard", async ({ page, server }) => {
    await withNotice(page);
    await description(page).fill("Typed before the reload");
    await reload(page).click();
    await reloaded(page);
    await node(page, BOX).waitFor();
    expect(await saved(server)).toBe("Typed before the reload");

    // By keyboard the focus leaves the field on the way to the button.
    await serverRuns(page, "99.3.0");
    await lookAgain(page);
    await markPage(page);
    await node(page, BOX).click();
    await description(page).fill("Typed once more");
    await reload(page).focus();
    await page.keyboard.press("Enter");
    await reloaded(page);
    await node(page, BOX).waitFor();
    expect(await saved(server)).toBe("Typed once more");
  });

  test("also where a press on a button leaves the focus in the field, as in Safari", async ({ page, server }) => {
    await withNotice(page);
    await description(page).fill("Still in the field");
    await reload(page).dispatchEvent("click");
    await reloaded(page);
    await node(page, BOX).waitFor();
    expect(await saved(server)).toBe("Still in the field");
  });

  test("a save that takes its time is waited for", async ({ page, server }) => {
    await withNotice(page);
    let answered = 0;
    await page.route("**/api/elements/**", async (r) => {
      await new Promise((done) => setTimeout(done, 1200));
      await r.continue();
    });
    page.on("requestfinished", (r) => {
      if (r.method() === "PATCH") answered = Date.now();
    });
    await description(page).fill("Slow, and still kept");
    await reload(page).click();
    await page.waitForTimeout(600);
    expect(await isSame(page), "the page is still there while the save is on its way").toBe(true);
    await reloaded(page);
    expect(answered).toBeGreaterThan(0);
    await node(page, BOX).waitFor();
    expect(await saved(server)).toBe("Slow, and still kept");
  });

  test("a save that takes longer than Reload waits is not cut off without a word, one of no field either", async ({ page }) => {
    await withNotice(page);
    await page.route("**/api/**", (r) => (r.request().method() === "GET" ? r.fallback() : undefined)); // a change gets no answer
    await clickEmptyCanvas(page);
    const sent = page.waitForRequest((r) => r.method() !== "GET");
    await page.getByLabel("Pinned").click();
    await sent;
    await reload(page).click();
    await expect(page.getByTestId("dialog")).toBeVisible();
    expect(await isSame(page)).toBe(true);
  });

  test("a form with a Save button asks: Cancel keeps the page and the text, Discard reloads", async ({ page }) => {
    await withNotice(page);
    await page.getByTestId("open-decisions").click();
    await page.getByTestId("decision-new").click();
    await page.getByTestId("decision-new-title").fill("Keep the queue");
    await reload(page).click();
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await expect(page.getByTestId("dialog")).toContainText("The new decision is not made yet.");
    await page.getByTestId("dialog-cancel").click();
    await page.waitForTimeout(300);
    expect(await isSame(page)).toBe(true);
    await expect(page.getByTestId("decision-new-title")).toHaveValue("Keep the queue");
    await reload(page).click();
    await page.getByTestId("dialog-confirm").click();
    await reloaded(page);
    await page.getByTestId("breadcrumb").waitFor();
  });

  test("a comment that was not posted asks, and Cancel leaves it as it is", async ({ page }) => {
    await withNotice(page);
    await page.getByTestId("add-comment").first().click();
    const comment = page.getByTestId("new-comment-text");
    await comment.fill("Why is this one here?");
    await reload(page).click();
    await expect(page.getByTestId("dialog")).toContainText("A text on this page is not saved.");
    await page.getByTestId("dialog-cancel").click();
    expect(await isSame(page)).toBe(true);
    await expect(comment).toHaveValue("Why is this one here?");
    await reload(page).click();
    await page.getByTestId("dialog-confirm").click();
    await reloaded(page);
    await page.getByTestId("breadcrumb").waitFor();
  });

  for (const [what, type] of [
    ["a new item of the checklist", (page: Page) => page.keyboard.press("l").then(() => page.getByTestId("checklist-add-input").fill("Ask who runs it"))],
    [
      "a message to BMO that was not sent",
      async (page: Page) => {
        await page.getByTestId("bmo-menu").click();
        await page.getByTestId("bmo-ask").click();
        await page.getByTestId("bmo-chat-input").fill("Why does the web application need the API?");
      },
    ],
    [
      "a link of a part that was not added",
      async (page: Page) => {
        await node(page, BOX).click();
        await page.locator(".p-section-head", { hasText: "Links" }).click();
        await page.getByPlaceholder("https://").last().fill("https://example.com/runbook");
      },
    ],
    ["what a person writes about the system, also when its page is closed", (page: Page) => describe(page, "Shops order, a warehouse sends")],
  ] as const)
    test(`${what} asks`, async ({ page }) => {
      await withNotice(page);
      await clickEmptyCanvas(page);
      await type(page);
      await reload(page).click();
      await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
      await page.getByTestId("dialog-cancel").click();
      expect(await isSame(page)).toBe(true);
    });

  test("the form of a new project asks", async ({ browser, hub }) => {
    const page = await browser.newPage();
    await openHubPage(page, hub, "home");
    await serverRuns(page, "99.1.0");
    await lookAgain(page);
    await markPage(page);
    await page.getByTestId("project-new").click();
    await page.getByTestId("project-new-name").fill("Cards");
    await reload(page).click();
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-cancel").click();
    expect(await isSame(page)).toBe(true);
    await expect(page.getByTestId("project-new-name")).toHaveValue("Cards");
    await page.close();
  });

  test("pressed twice, Reload asks once", async ({ page }) => {
    await withNotice(page);
    await clickEmptyCanvas(page);
    await page.keyboard.press("l");
    await page.getByTestId("checklist-add-input").fill("Look at the limits");
    await reload(page).dblclick();
    await page.getByTestId("dialog-cancel").click();
    await page.waitForTimeout(600);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    expect(await isSame(page)).toBe(true);
  });

  test("a save that asks a question itself is waited for, however long the answer takes, and then nothing is asked", async ({ page, server }) => {
    await withNotice(page);
    await page.evaluate(() => (window.location.hash += "?p=decisions/0002"));
    await page.getByTestId("decision-change-title").click();
    await page.getByTestId("decision-title").fill("Mine");
    const other = await fetch(`${server.url}api/decisions/0002`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Theirs" }) });
    expect(other.ok).toBe(true);
    await reload(page).click();
    await expect(page.getByTestId("dialog")).toContainText("Save over another change?");
    await page.waitForTimeout(2600);
    await page.getByTestId("dialog-confirm").click();
    await reloaded(page);
    expect(((await api(server, "/decisions/0002")) as { title: string }).title).toBe("Mine");
  });

  test("a save that the server refuses is not lost without a word: Reload asks", async ({ page, server }) => {
    await withNotice(page);
    const before = await saved(server);
    await page.route("**/api/elements/**", (r) => (r.request().method() === "GET" ? r.fallback() : r.fulfill({ status: 422, json: { detail: "Not now: somebody else is saving." } })));
    await description(page).fill("Nobody took this");
    await reload(page).click();
    await expect(page.getByTestId("dialog")).toBeVisible();
    expect(await isSame(page)).toBe(true);
    await page.getByTestId("dialog-cancel").click();
    expect(await isSame(page)).toBe(true);
    expect(await saved(server)).toBe(before);
  });

  test("a refused text that was copied is not lost any more: Reload asks nothing", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await withNotice(page);
    await page.route("**/api/elements/**", (r) => (r.request().method() === "GET" ? r.fallback() : r.fulfill({ status: 422, json: { detail: "Not now: somebody else is saving." } })));
    await description(page).fill("Copied in time");
    await clickEmptyCanvas(page);
    await page.getByTestId("error-action").click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Copied in time");
    await reload(page).click();
    await reloaded(page);
  });

  test("a form and a message that were both typed are one question, and Cancel keeps both", async ({ page }) => {
    await withNotice(page);
    await clickEmptyCanvas(page);
    await page.getByTestId("bmo-menu").click();
    await page.getByTestId("bmo-ask").click();
    await page.getByTestId("bmo-chat-input").fill("Why does the web application need the API?");
    await page.getByTestId("open-decisions").click();
    await page.getByTestId("decision-new").click();
    await page.getByTestId("decision-new-title").fill("Keep the queue");
    await reload(page).click();
    await expect(page.getByTestId("dialog")).toContainText("The new decision is not made yet. A text on this page is not saved.");
    await page.getByTestId("dialog-cancel").click();
    await page.waitForTimeout(300);
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    expect(await isSame(page)).toBe(true);
    await expect(page.getByTestId("decision-new-title")).toHaveValue("Keep the queue");
    await expect(page.getByTestId("bmo-chat-input")).toHaveValue("Why does the web application need the API?");
  });

  test("a file that is being attached is waited for", async ({ page, server }) => {
    await withNotice(page);
    await page.route("**/api/attachments", async (r) => {
      if (r.request().method() !== "POST") return r.fallback();
      await new Promise((done) => setTimeout(done, 1000));
      await r.continue();
    });
    const sent = page.waitForRequest((r) => r.url().endsWith("/api/attachments") && r.method() === "POST");
    const files = page.getByTestId("section-attachments");
    if (!(await files.getByTestId("attach-input").count())) await files.locator(".p-section-head").click();
    await files.getByTestId("attach-input").setInputFiles({ name: "sketch.txt", mimeType: "text/plain", buffer: Buffer.from("A sketch of the shop") });
    await sent;
    await reload(page).click();
    await page.waitForTimeout(500);
    expect(await isSame(page), "the page is still there while the file is on its way").toBe(true);
    await reloaded(page);
    await expect.poll(async () => JSON.stringify(await api(server, "/state"))).toContain("sketch.txt");
  });
});

test("another report covers it and does not take it away", async ({ page }) => {
  await withNotice(page);
  await page.evaluate(() => navigator.clipboard && Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.route("**/api/elements/**", (r) => (r.request().method() === "GET" ? r.fallback() : r.fulfill({ status: 422, json: { detail: "Not now." } })));
  await description(page).fill("To be copied by hand");
  await clickEmptyCanvas(page);
  await page.getByTestId("error-action").click();
  await expect(notice(page)).toContainText("Copying is not allowed here.");
  const dismiss = notice(page).getByRole("button", { name: /dismiss/i });
  await dismiss.click();
  await expect(notice(page)).toContainText("The server now runs dP 99.1.0.");
  await dismiss.click();
  await expect(notice(page)).toHaveCount(0);
});

test.describe("somebody else signs in in this tab", () => {
  test.use({ users: { list: ROLE_USERS } });
  test("the notice went with the sign-out, and is said to the next person, whose page is as old", async ({ page }) => {
    await signIn(page, "architect");
    await openDiagram(page, "landscape");
    await serverRuns(page, "99.1.0");
    await lookAgain(page);
    await expect(notice(page)).toContainText("99.1.0");
    await page.getByTestId("user-chip").click();
    await page.getByTestId("sign-out").click();
    await expect(page.getByTestId("sign-in-name")).toBeVisible();
    await signIn(page, "engineer");
    await expect(notice(page)).toContainText("The server now runs dP 99.1.0.");
  });
});

test("on the pages of a hub it is said too, once, in the project that is opened from there too", async ({ browser, hub }) => {
  const page = await browser.newPage();
  await openHubPage(page, hub, "catalog");
  await lookAgain(page);
  await expect(notice(page)).toHaveCount(0);
  await serverRuns(page, "99.1.0");
  await lookAgain(page);
  await expect(notice(page)).toContainText("The server now runs dP 99.1.0. Reload the page to use it.");
  // Into a project of the hub: the same version is no news there.
  await notice(page)
    .getByRole("button", { name: /dismiss/i })
    .click();
  await page.goto(`${hub.url}#/home`);
  await lookAgain(page);
  await page.getByTestId("project-payments").click();
  await page.getByTestId("breadcrumb").waitFor();
  await page.waitForTimeout(300);
  await expect(notice(page)).toHaveCount(0);
  await page.close();
});
