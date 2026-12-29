/** Going from a project of a hub to its home page, or to another project, while something is on its way: nothing is asked for the project that was left and nothing false is said, while a failure that counts is still told. And the hub's pages: long paths on the home page, the words before a person is removed, and what the Roles tab asks. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { expect, type Page, type Route } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { usersPath } from "../../src/core/users.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { plain as base, ROLE_USERS, test as singleTest, testPassword, writeTestUsers } from "./fixtures.js";

const test = base.extend<{ signedIn: boolean; hub: { url: string; root: string } }>({
  signedIn: [false, { option: true }],
  hub: async ({ signedIn }, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-leaving-"));
    copyDemoHub(root);
    if (signedIn) writeTestUsers(root, ROLE_USERS);
    const { app } = createHubApp(root, { keys: fixedKey("e2e-test-key") });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    await use({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, root });
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  },
});

/** The API calls that failed, as `status path`, and the page's own errors. */
function watchFailures(page: Page): string[] {
  const failed: string[] = [];
  page.on("response", (r) => r.status() >= 400 && failed.push(`${r.status()} ${new URL(r.url()).pathname}`));
  page.on("pageerror", (e) => failed.push(String(e)));
  return failed;
}

/** Hold the answers to `method` calls on `glob` until `release()`; `arrived` ends when the first is held. */
async function holdAnswers(page: Page, glob: string, method: string) {
  let release = () => undefined as void;
  let caught = () => undefined as void;
  const gate = new Promise<void>((r) => (release = r));
  const arrived = new Promise<void>((r) => (caught = r));
  await page.route(glob, async (route: Route) => {
    if (route.request().method() !== method) return route.fallback();
    const response = await route.fetch();
    caught();
    await gate;
    await route.fulfill({ response });
  });
  return { arrived, release: () => release() };
}

/** Open the payments project, choose its own system (the other boxes are copies from the shared catalog) and type a description, the field still in use. */
async function typeDescription(page: Page, url: string, text: string): Promise<void> {
  await page.goto(`${url}#/d/landscape?pr=payments`);
  await page.getByTestId("node-payments").click();
  await expect(page.getByTestId("object-panel")).toBeVisible();
  await page.getByTestId("field-description").fill(text);
}

const descriptions = async (url: string, project: string): Promise<string[]> => {
  const s = await (await fetch(`${url}api/state`, { headers: { "X-DP-Project": project } })).json();
  return (s.elements as { description: string }[]).map((e) => e.description);
};

test("a text changed on the way to Home is saved, and the home page says nothing", async ({ page, hub }) => {
  const failed = watchFailures(page);
  await typeDescription(page, hub.url, "Changed on the way out.");
  const save = await holdAnswers(page, "**/api/elements/**", "PATCH");
  await page.getByTestId("go-home").click();
  await save.arrived;
  await expect(page.getByTestId("home-page")).toBeVisible();
  save.release();
  await page.waitForTimeout(800); // a reload after the answer would have failed by now
  await expect(page.getByTestId("error")).toHaveCount(0);
  expect(failed).toEqual([]);
  expect(await descriptions(hub.url, "payments")).toContain("Changed on the way out.");
});

test("a text changed on the way to another project does not disturb that project", async ({ page, hub }) => {
  const failed = watchFailures(page);
  await typeDescription(page, hub.url, "Changed on the way over.");
  const save = await holdAnswers(page, "**/api/elements/**", "PATCH");
  await page.getByTestId("field-description").blur();
  await save.arrived;
  await page.evaluate(() => (window.location.hash = "#/d/landscape?pr=onboarding"));
  await expect(page.getByTestId("ws-name")).toHaveText("Customer onboarding");
  await page.waitForTimeout(1200); // its own first requests are done: a first layout is saved, and shown again
  let states = 0;
  page.on("request", (r) => /\/api\/state$/.test(r.url()) && states++);
  save.release();
  await page.waitForTimeout(800);
  expect(states).toBe(0); // the view that was left reloads nothing
  await expect(page.getByTestId("error")).toHaveCount(0);
  await expect(page).toHaveURL(/pr=onboarding/);
  expect(failed).toEqual([]);
  expect(await descriptions(hub.url, "payments")).toContain("Changed on the way over.");
});

test("a project left while it opens says nothing", async ({ page, hub }) => {
  const failed = watchFailures(page);
  await page.goto(`${hub.url}#/home`);
  await expect(page.getByTestId("project-payments")).toBeVisible();
  const state = await holdAnswers(page, "**/api/state", "GET");
  await page.evaluate(() => (window.location.hash = "#/d/landscape?pr=payments"));
  await state.arrived;
  await page.evaluate(() => (window.location.hash = "#/home"));
  await expect(page.getByTestId("home-page")).toBeVisible();
  state.release();
  await page.waitForTimeout(800);
  await expect(page.getByTestId("error")).toHaveCount(0);
  expect(failed).toEqual([]);
});

test("the Import page of a project that is left drops its look at the digests, and the next project shows its own", async ({ page, hub }) => {
  const dropped: string[] = [];
  page.on("requestfailed", (r) => r.url().endsWith("/api/digests") && dropped.push(r.headers()["x-dp-project"]!));
  let release = () => undefined as void;
  let caught = () => undefined as void;
  const gate = new Promise<void>((r) => (release = r));
  const arrived = new Promise<void>((r) => (caught = r));
  await page.route("**/api/digests", async (route) => {
    const project = route.request().headers()["x-dp-project"]!;
    if (project === "payments") {
      caught();
      await gate;
    }
    // Nobody waits any more for one that was dropped.
    await route.fulfill({ json: { rows: [], map: { state: "none", why: "" }, gone: [], noCode: 0, changed: 0, notChecked: 0, problem: `Said of ${project}.` } }).catch(() => undefined);
  });
  await page.goto(`${hub.url}#/d/landscape?pr=payments&p=import`);
  await arrived;
  await page.evaluate(() => (window.location.hash = "#/d/landscape?pr=onboarding&p=import"));
  await expect(page.getByTestId("ws-name")).toHaveText("Customer onboarding");
  await expect(page.getByTestId("digests-problem")).toHaveText("Said of onboarding.");
  release();
  await expect.poll(() => dropped).toContain("payments");
  await page.waitForTimeout(500);
  await expect(page.getByTestId("digests-problem")).toHaveText("Said of onboarding.");
  await expect(page.getByTestId("error")).toHaveCount(0);
});

test("a change that was not saved is still told on the home page", async ({ page, hub }) => {
  await typeDescription(page, hub.url, "Never kept.");
  await page.route("**/api/elements/**", async (route) => {
    await new Promise((r) => setTimeout(r, 500));
    await route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ detail: "Refused for the test." }) });
  });
  await page.getByTestId("go-home").click();
  await expect(page.getByTestId("home-page")).toBeVisible();
  await expect(page.getByTestId("error")).toContainText("Refused for the test.");
});

test("a reload that fails while the project is open is still told, with Try again", async ({ page, hub }) => {
  await typeDescription(page, hub.url, "Saved, not shown.");
  let once = false;
  await page.route("**/api/state", (route) => {
    if (once) return route.fallback();
    once = true;
    return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "Server busy" }) });
  });
  await page.getByTestId("field-description").blur();
  await expect(page.getByTestId("error")).toContainText("Saved, but the view could not be refreshed: Server busy");
  await page.getByTestId("error-action").click();
  await expect(page.getByTestId("error")).toHaveCount(0);
});

test("home page: a long path stays inside its box, and a dated entry ends without a dot", async ({ page, hub }) => {
  const long = `/Users/someone/${"averylongfoldername".repeat(6)}/payments`;
  await page.route("**/api/home", async (route) => {
    const response = await route.fetch();
    const home = await response.json();
    home.attention = [{ ...home.attention[0], project: "payments", text: `58 warnings from dp check: "src" does not exist in ${long}` }];
    home.watch = [
      { project: "payments", decision: "0001", title: `Keep ${"unbrokentitle".repeat(8)}`, kind: "review", text: "Review", date: "2027-01-02" },
      { project: "payments", decision: "0002", title: "Use one queue", kind: "trigger", text: "Traffic doubles", date: null },
    ];
    await route.fulfill({ response, json: home });
  });
  await page.goto(`${hub.url}#/home`);
  await expect(page.getByTestId("home-attention")).toContainText(long);
  for (const id of ["home-attention", "home-watch"]) expect(await page.getByTestId(id).evaluate((e) => e.scrollWidth - e.clientWidth), id).toBeLessThanOrEqual(0);
  const rows = page.getByTestId("home-watch").getByRole("listitem");
  await expect(rows.nth(0)).toHaveText(/unbrokentitle Payments$/);
  await expect(rows.nth(1)).toHaveText(/Traffic doubles Payments · 0002 Use one queue$/);
});

test("the Roles tab of a hub asks nothing about opening files on this computer", async ({ page, hub }) => {
  const failed = watchFailures(page);
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("/open-types") && asked.push(r.url()));
  await page.goto(`${hub.url}#/people?tab=roles&project=payments`);
  await expect(page.getByTestId("role-new")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(asked).toEqual([]);
  expect(failed).toEqual([]);
});

test.describe("with sign-in", () => {
  test.use({ signedIn: true });

  test("removing a person says that their stored BMO conversations go too", async ({ page, hub }) => {
    await page.goto(`${hub.url}#/people`);
    await page.getByTestId("sign-in-name").fill("architect");
    await page.getByTestId("sign-in-password").fill(testPassword("architect"));
    await page.getByTestId("sign-in-submit").click();
    await page.getByTestId("person-remove-viewer").click();
    await expect(page.getByTestId("dialog")).toContainText(
      "viewer's account and their stored BMO conversations in every project of this hub are deleted, and their sessions end on their next request.",
    );
    await page.getByTestId("dialog-cancel").click();
    expect(fs.readFileSync(usersPath(hub.root), "utf-8")).toContain("viewer");
  });
});

singleTest.describe("in one project", () => {
  singleTest.use({ users: { list: ROLE_USERS } });
  singleTest("the words before a person is removed name no hub", async ({ page, server }) => {
    await page.goto(`${server.url}#/people`);
    await page.getByTestId("sign-in-name").fill("architect");
    await page.getByTestId("sign-in-password").fill(testPassword("architect"));
    await page.getByTestId("sign-in-submit").click();
    await page.getByTestId("person-remove-viewer").click();
    await expect(page.getByTestId("dialog")).toContainText("viewer's account and their stored BMO conversations are deleted, and their sessions end on their next request.");
  });
});

singleTest("BMO settings: a server at the person's own address has no default model, so the window field only asks for the name", async ({ page }) => {
  await page.getByTestId("breadcrumb").waitFor();
  await page.evaluate(() => (window.location.hash = "#/settings/credentials"));
  await page.getByTestId("bmo-backend-direct").check();
  const now = page.getByTestId("bmo-window-now");
  await page.getByTestId("bmo-provider").selectOption("openai-compatible");
  await expect(now).toHaveText("Name a model first.");
  await page.getByTestId("bmo-provider").selectOption("openai");
  await expect(now).toHaveText("Name a model first (or save without one, to use the provider’s default); then its window can be typed.");
});
