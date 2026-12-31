/** A hub of projects in the browser (HUB-03, HUB-04, HUB-06 and SEC-06): home page, project, shared catalog, credentials. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { expect } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { initProject, staticDir } from "../../src/core/project.js";
import { hashPassword, usersPath, writeUsers } from "../../src/core/users.js";
import { copyDemoHub, createHubApp, initHub } from "../../src/server/hub.js";
import { plain as base, ROLE_USERS, sizeTo, testPassword } from "./fixtures.js";

const test = base.extend<{ hub: { url: string; root: string } }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-hub-"));
    copyDemoHub(root);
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

test("home page: projects, what needs a look, into a project and back", async ({ page, hub }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(hub.url);
  await expect(page).toHaveURL(/#\/home$/);
  await expect(page.getByTestId("project-onboarding")).toContainText("Customer onboarding");
  await expect(page.getByTestId("project-payments")).toContainText("Payments");
  const attention = page.getByTestId("home-attention");
  await expect(attention).toContainText("audit_log");
  // The demo's drifted copy was brought up to date by the hub, and the home page says where.
  await expect(attention).not.toContainText("Identity Provider");
  const updates = page.getByTestId("home-catalog-updates");
  await expect(updates).toContainText("Identity Provider");
  await expect(page.getByTestId("home-shared")).toContainText("Written by several");
  await page.getByTestId("view-list").click();
  await expect(page.getByTestId("project-list")).toContainText("Payments");
  await page.getByTestId("view-grid").click();

  // The link opens the project on that element: a linked copy, in step with the catalog.
  await updates.getByRole("link", { name: "Payments" }).click();
  await expect(page).toHaveURL(/pr=payments/);
  await expect(page.getByTestId("catalog-linked")).toContainText("Identity Provider");
  await expect(page.getByTestId("catalog-drift-note")).toHaveCount(0);

  await page.getByTestId("go-home").click();
  await expect(page.getByTestId("home-page")).toBeVisible();
  expect(errors).toEqual([]);
});

test("new project from a template, opened at once", async ({ page, hub }) => {
  await page.goto(`${hub.url}#/home`);
  await page.getByTestId("project-new").click();
  await page.getByTestId("project-new-name").fill("Cards");
  await page.getByTestId("project-new-create").click();
  await expect(page).toHaveURL(/pr=cards/);
  await expect(page.getByTestId("ws-name")).toHaveText("Cards");
  expect(JSON.parse(fs.readFileSync(path.join(hub.root, "hub.json"), "utf-8")).projects.map((p: { id: string }) => p.id)).toContain("cards");
});

test("shared catalog: who reads and writes each table; add a shared element to a project", async ({ page, hub }) => {
  await page.goto(`${hub.url}#/catalog`);
  await expect(page.getByTestId("asset-audit_log")).toContainText("written by 2 projects");
  await page.getByTestId("data-filter-writers").click();
  await expect(page.getByTestId("catalog-assets").locator("tbody tr")).toHaveCount(1);
  await page.getByTestId("add-to-e-mail-service").selectOption("onboarding");
  await expect(page).toHaveURL(/pr=onboarding.*|reveal=/);
  await expect(page.getByTestId("catalog-linked")).toContainText("E-mail Service");
});

test("data access on a line, and credentials that never show their value", async ({ page, hub }) => {
  const get = async (p: string) => (await fetch(`${hub.url}api${p}`, { headers: { "X-DP-Project": "onboarding" } })).json();
  const state = await get("/state");
  const rel = state.relationships.find((r: { sourceId: string; destinationId: string }) => r.sourceId === "document-check" && r.destinationId === "customer-db");
  // A diagram with a line that stands for this relationship alone (here the one of the component; higher up it is drawn together with others).
  let key = "";
  let edgeId = "";
  for (const d of state.diagrams) {
    const dia = await get(`/diagrams/${d.key}`);
    const e = dia.edges?.find((x: { relationshipIds: string[] }) => x.relationshipIds.length === 1 && x.relationshipIds[0] === rel.id);
    if (e) {
      key = d.key;
      edgeId = e.id;
      break;
    }
  }
  expect(key).not.toBe("");
  await page.goto(`${hub.url}#/d/${key}?pr=onboarding`);
  await page.getByTestId(`edge-${edgeId}`).click({ force: true });
  const sec = page.getByTestId("sec-data-access");
  await expect(sec).toContainText("Data of Customer DB");
  // Letters (C, R, U, D): kyc_checks has the letters it was given, accounts has none until one is ticked.
  for (const [l, on] of [
    ["C", true],
    ["R", true],
    ["U", true],
    ["D", false],
  ] as const) {
    if (on) await expect(page.getByTestId(`access-kyc_checks-${l}`)).toBeChecked();
    else await expect(page.getByTestId(`access-kyc_checks-${l}`)).not.toBeChecked();
  }
  await expect(page.getByTestId("access-accounts-R")).not.toBeChecked();
  await page.getByTestId("access-accounts-R").click();
  await expect(page.getByTestId("access-accounts-R")).toBeChecked();
  expect((await get("/state")).relationships.find((r: { id: string }) => r.id === rel.id).dataAccess).toContainEqual({ asset: "accounts", mode: "read", ops: "R" });

  await page.goto(`${hub.url}#/settings/credentials`);
  await page.getByTestId("credential-new").click();
  await page.getByTestId("credential-name").fill("tracker");
  await page.getByTestId("credential-provider").selectOption("other");
  await page.getByTestId("credential-value").fill("tracker-secret-value-0000wxyz");
  await page.getByTestId("credential-save").click();
  await expect(page.getByTestId("credential-tracker")).toBeVisible();
  await expect(page.getByTestId("credentials-sealed")).toContainText("They are sealed: only the account that runs dP can read them, with the key from DP_SECRET_KEY.");
  await expect(page.locator("body")).not.toContainText("tracker-secret-value");
  await expect(page.locator("body")).not.toContainText("wxyz");
});

test("a catalog change reaches every project; the home page lists it", async ({ page, hub }) => {
  const res = await fetch(`${hub.url}api/elements/customer-db`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-DP-Project": "catalog" },
    body: JSON.stringify({ description: "Customers, accounts and the audit log." }),
  });
  expect(res.status).toBe(200);
  await page.goto(`${hub.url}#/home`);
  const box = page.getByTestId("home-catalog-updates");
  await expect(box).toContainText("Customer DB");
  await expect(box).toContainText("Customer onboarding");
  await box.locator("li").filter({ hasText: "Customer DB" }).getByRole("link", { name: "Payments" }).click();
  await expect(page.getByTestId("field-description")).toHaveValue("Customers, accounts and the audit log.");
});

test("history: commits with what they changed, and what is not committed", async ({ page, hub }) => {
  const { execFileSync } = await import("node:child_process");
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=Ana", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: hub.root, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "Hub demo");
  await fetch(`${hub.url}api/elements/ledger-worker`, { method: "PATCH", headers: { "Content-Type": "application/json", "X-DP-Project": "payments" }, body: JSON.stringify({ owner: "Ledger team" }) });
  await page.goto(`${hub.url}#/history`);
  await expect(page.getByTestId("history-list")).toContainText("Hub demo");
  await expect(page.getByTestId("uncommitted-payments")).toContainText("not committed yet");
  // What the commit changed stands under it without a press: the first 8 sentences of each project, and a button with how many more there are.
  const [first] = (await (await fetch(`${hub.url}api/history`)).json()).commits as { changes: { project: string; summary: { added: number; changed: number; removed: number }; items: unknown[] }[] }[];
  const parts = first!.changes.map((c) => ({ project: c.project, shown: c.items.length, all: c.summary.added + c.summary.changed + c.summary.removed }));
  expect(parts.some((p) => p.all > 8)).toBe(true);
  const says = page.getByTestId("history-list").locator(".hist-says li:not(:has(button))");
  await expect(says).toHaveCount(parts.reduce((n, p) => n + Math.min(8, p.shown), 0));
  for (const p of parts) {
    const rest = page.getByTestId(`history-rest-${p.project}`);
    if (p.all <= 8) {
      await expect(rest).toHaveCount(0);
      continue;
    }
    await expect(rest).toHaveText(`${p.all - 8} more`);
    await rest.click();
    // The server sends at most 100: names plus "more" are what the marks (+N ~N −N) count.
    const line = page.getByTestId(`history-more-${p.project}`);
    if (p.all > p.shown) await expect(line).toHaveText(`and ${p.all - p.shown} more: open this version to see them`);
    else await expect(line).toHaveCount(0);
  }
  await expect(page.getByTestId("history-list")).toContainText("Customer DB was added.");
  await expect(says).toHaveCount(parts.reduce((n, p) => n + p.shown + (p.all > p.shown ? 1 : 0), 0));
  // The other projects have no box here, so the page says that more than their models may wait; one project chosen has its box.
  await expect(page.getByTestId("history-may-wait")).toContainText("Only changes to the models show here.");
  await page.getByTestId("history-filter-onboarding").click();
  await expect(page.getByTestId("uncommitted-payments")).toHaveCount(0);
  await expect(page.getByTestId("gitcommit-box-onboarding")).toBeVisible();
  await expect(page.getByTestId("history-may-wait")).toHaveCount(0);
});

// ---------------------------------------------------------------- the small things on the hub pages

/** A hub server on a folder the test prepared itself; returns its URL and how to stop it. */
async function startHub(root: string): Promise<{ url: string; stop(): Promise<void> }> {
  const { app } = createHubApp(root, { keys: fixedKey("e2e-test-key") });
  const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`,
    stop: async () => {
      (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
      await new Promise((r) => srv.close(r));
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test("a new hub: the demo project, then a second project; the rail and the page count the same and the card opens it", async ({ page }, testInfo) => {
  testInfo.skip(staticDir() === null, "UI not built");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-newhub-"));
  initHub(root, { name: "my-hub" });
  const h = await startHub(root);
  try {
    await page.goto(h.url);
    await expect(page.getByTestId("hub-shell")).toContainText("1 project");
    await expect(page.getByTestId("project-demo")).toBeVisible();
    await page.getByTestId("project-new").click();
    await page.getByTestId("project-new-name").fill("EPCAT");
    await page.getByTestId("project-new-create").click();
    await expect(page).toHaveURL(/pr=epcat/);
    await page.getByTestId("go-home").click();
    await expect(page.getByTestId("home-page")).toContainText("2 projects and a shared catalog");
    await expect(page.locator(".hub-brand")).toContainText("2 projects");
    await expect(page.getByTestId("rail-project-epcat")).toBeVisible();
    // The card is a link into the project; a second visit works like the first.
    for (let i = 0; i < 2; i++) {
      await page.getByTestId("project-epcat").click();
      await expect(page).toHaveURL(/pr=epcat/);
      await expect(page.getByTestId("ws-name")).toHaveText("EPCAT");
      await page.getByTestId("go-home").click();
      await expect(page.getByTestId("home-page")).toBeVisible();
    }
  } finally {
    await h.stop();
  }
});

test("a project added elsewhere shows in the rail when the window gets the focus, and its card opens it", async ({ page, hub }) => {
  await page.goto(`${hub.url}#/home`);
  await expect(page.getByTestId("project-payments")).toBeVisible();
  const before = await page.locator(".hub-brand").innerText();
  // Another tab, a colleague or the CLI adds a project.
  const made = await fetch(`${hub.url}api/hub/projects`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "cards", name: "Cards", template: "empty" }) });
  expect(made.status).toBe(200);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("project-cards")).toBeVisible();
  await expect(page.getByTestId("rail-project-cards")).toBeVisible();
  expect(await page.locator(".hub-brand").innerText()).not.toBe(before);
  await page.getByTestId("project-cards").click();
  await expect(page).toHaveURL(/pr=cards/);
  await expect(page.getByTestId("ws-name")).toHaveText("Cards");
});

test("a link to a project this page has not heard of asks the server first; one that does not exist says so, and links still work after", async ({ page, hub }) => {
  await page.goto(`${hub.url}#/home`);
  await expect(page.getByTestId("project-payments")).toBeVisible();
  await fetch(`${hub.url}api/hub/projects`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "cards", name: "Cards", template: "empty" }) });
  // No focus event: the page still has the old list, and the link names the new project.
  await page.evaluate(() => (window.location.hash = "#/d/landscape?pr=cards"));
  await expect(page.getByTestId("ws-name")).toHaveText("Cards");

  await page.evaluate(() => (window.location.hash = "#/d/landscape?pr=no-such-project"));
  await expect(page).toHaveURL(/#\/home$/);
  await expect(page.getByTestId("error")).toContainText('no project "no-such-project"');
  // The same bad link again is answered again (it used to do nothing the second time), and a good one opens.
  await page.evaluate(() => (window.location.hash = "#/d/landscape?pr=no-such-project"));
  await expect(page).toHaveURL(/#\/home$/);
  await page.getByTestId("project-payments").click();
  await expect(page).toHaveURL(/pr=payments/);
});

test("a decision on the home page opens that decision, not the diagram under it", async ({ page, hub }) => {
  await page.goto(`${hub.url}#/home`);
  await page.getByTestId("home-decisions").getByRole("link").first().click();
  await expect(page).toHaveURL(/p=decisions\//);
  await expect(page.getByTestId("decisions-page")).toBeVisible();
  await expect(page.getByTestId("decision-record")).toBeVisible();
});

test("a card says its contents once, and a refresh that fails keeps the page", async ({ page, hub }) => {
  await page.goto(`${hub.url}#/home`);
  const card = page.getByTestId("project-payments");
  await expect(card).toBeVisible();
  const text = await card.innerText();
  const stats = /\d+ systems?/.exec(text)?.[0];
  expect(stats).toBeTruthy();
  expect(text.split(stats!).length - 1).toBe(1);
  // The server stops answering: the loaded page stays, with a message.
  await page.route("**/api/home", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "Down for the test." }) }));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("error")).toContainText("could not be refreshed");
  await expect(card).toBeVisible();
});

test("the bell on the hub pages keeps an error after it is dismissed", async ({ page, hub }) => {
  await page.goto(`${hub.url}#/home`);
  await expect(page.getByTestId("project-payments")).toBeVisible();
  await page.evaluate(() => (window.location.hash = "#/d/landscape?pr=no-such-project"));
  await expect(page.getByTestId("error")).toContainText("no-such-project");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByTestId("notifications-count")).toHaveText("1");
  await page.getByTestId("notifications").click();
  await expect(page.getByTestId("notifications-panel")).toContainText("no-such-project");
  // The bell does not sit on the page's own button.
  const bell = (await page.getByTestId("notifications").boundingBox())!;
  const add = (await page.getByTestId("project-new").boundingBox())!;
  expect(add.x + add.width <= bell.x || add.y >= bell.y + bell.height).toBe(true);
});

test("New project on a folder that already holds a model asks first, and a create whose answer is lost still shows the project", async ({ page, hub }) => {
  // A folder with a model that the hub does not list yet.
  initProject(path.join(hub.root, "legacy"), { demo: false, name: "Old model" });
  await page.goto(`${hub.url}#/home`);
  await page.getByTestId("project-new").click();
  await page.getByTestId("project-new-name").fill("Legacy");
  await page.getByTestId("project-new-create").click();
  const ask = page.getByTestId("dialog");
  await expect(ask).toContainText("already holds a model");
  await expect(ask).toContainText("Old model");
  // No: nothing is added.
  await page.getByTestId("dialog-cancel").click();
  await expect(page.getByTestId("project-new-dialog")).toContainText("Not created");
  expect(JSON.parse(fs.readFileSync(path.join(hub.root, "hub.json"), "utf-8")).projects.map((p: { id: string }) => p.id)).not.toContain("legacy");
  // Yes: the model in the folder is the project.
  await page.getByTestId("project-new-create").click();
  await page.getByTestId("dialog-confirm").click();
  await expect(page).toHaveURL(/pr=legacy/);
  await expect(page.getByTestId("ws-name")).toHaveText("Old model"); // the model is kept as it is, its own name included

  // A create that works on the server while the browser gets an error: the rail and the page show the project all the same.
  await page.getByTestId("go-home").click();
  await page.route("**/api/hub/projects", async (r) => {
    await r.fetch();
    await r.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ detail: "The answer was lost." }) });
  });
  await page.getByTestId("project-new").click();
  await page.getByTestId("project-new-name").fill("Cards");
  await page.getByTestId("project-new-create").click();
  await expect(page.getByTestId("project-new-dialog")).toContainText("The answer was lost.");
  await expect(page.getByTestId("rail-project-cards")).toBeVisible();
  await page.getByTestId("project-new-dialog").getByRole("button", { name: "Cancel" }).click();
  await page.getByTestId("project-cards").click();
  await expect(page).toHaveURL(/pr=cards/);
});

test("hub pages load after the draft that was open is deleted", async ({ page, hub }) => {
  const h = { "Content-Type": "application/json", "X-DP-Project": "payments" };
  const made = await fetch(`${hub.url}api/drafts`, { method: "POST", headers: h, body: JSON.stringify({ title: "Plan" }) });
  const id = (await made.json()).id as string;
  await page.goto(`${hub.url}#/d/landscape?pr=payments&m=draft%3A${id}`);
  await expect(page.getByTestId("draft-banner")).toContainText("Draft: Plan");
  await page.getByTestId("go-home").click();
  await expect(page.getByTestId("home-page")).toBeVisible();
  await fetch(`${hub.url}api/drafts/${id}`, { method: "DELETE", headers: h });
  // Moving inside the app, then a reload: neither sends the deleted draft.
  await page.getByTestId("rail-catalog").click();
  await expect(page.getByTestId("catalog-page")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("catalog-page")).toBeVisible();
  await expect(page.getByText("No draft")).toHaveCount(0);
  await page.getByTestId("rail-history").click();
  await expect(page.getByTestId("history-list")).toBeAttached();
  await expect(page.getByText("No draft")).toHaveCount(0);
});

test("moving straight from one project's draft to another's opens that draft, not its main model", async ({ page, hub }) => {
  const mk = async (project: string, title: string) => {
    const r = await fetch(`${hub.url}api/drafts`, { method: "POST", headers: { "Content-Type": "application/json", "X-DP-Project": project }, body: JSON.stringify({ title }) });
    return (await r.json()).id as string;
  };
  const a = await mk("payments", "Plan A");
  const b = await mk("onboarding", "Plan B");
  await page.goto(`${hub.url}#/d/landscape?pr=payments&m=draft%3A${a}`);
  await expect(page.getByTestId("draft-banner")).toContainText("Draft: Plan A");
  await page.evaluate((h) => (window.location.hash = h), `#/d/landscape?pr=onboarding&m=draft%3A${b}`);
  await expect(page.getByTestId("draft-banner")).toContainText("Draft: Plan B");
});

test("hub-level calls carry no version headers, so a credential note saves while a draft was open", async ({ page, hub }) => {
  const made = await fetch(`${hub.url}api/drafts`, { method: "POST", headers: { "Content-Type": "application/json", "X-DP-Project": "payments" }, body: JSON.stringify({ title: "Plan" }) });
  const id = (await made.json()).id as string;
  const seen: { url: string; model: string | undefined }[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (/^\/api\/(credentials|hub|home|catalog|history)/.test(u.pathname)) seen.push({ url: u.pathname, model: r.headers()["x-dp-model"] });
  });
  await page.goto(`${hub.url}#/d/landscape?pr=payments&m=draft%3A${id}`);
  await expect(page.getByTestId("draft-banner")).toContainText("Draft: Plan");
  await page.getByTestId("go-home").click();
  await expect(page.getByTestId("home-page")).toBeVisible();
  await fetch(`${hub.url}api/drafts/${id}`, { method: "DELETE", headers: { "X-DP-Project": "payments" } });
  await page.goto(`${hub.url}#/settings/credentials`);
  await page.getByTestId("credential-new").click();
  await page.getByTestId("credential-name").fill("tracker");
  await page.getByTestId("credential-provider").selectOption("other");
  await page.getByTestId("credential-value").fill("tracker-secret-value-0000wxyz");
  await page.getByTestId("credential-save").click();
  await expect(page.getByTestId("credential-tracker")).toBeVisible();
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter((x) => x.model !== undefined)).toEqual([]);
});

// ---------------------------------------------------------------- remove a project, and start from a copy (Wave 24)

test("remove a project from its card and delete its files: step 2 lists the paths; the card and the folder go", async ({ page, hub }) => {
  await page.goto(`${hub.url}#/home`);
  const card = page.getByTestId("project-payments");
  await expect(card).toBeVisible();
  await card.hover();
  await page.getByTestId("project-remove-payments").click();
  await expect(page.getByTestId("remove-project-dialog")).toBeVisible();
  // Step 1 keeps the files; deleting them is a separate step that lists every path.
  await expect(page.getByTestId("remove-project-paths")).toHaveCount(0);
  await page.getByTestId("remove-project-delete-files").click();
  await expect(page.getByTestId("remove-project-paths")).toContainText("payments");
  expect(fs.existsSync(path.join(hub.root, "payments"))).toBe(true);
  await page.getByTestId("remove-project-delete").click();
  await expect(page.getByTestId("remove-project-dialog")).toHaveCount(0);
  await expect(page.getByTestId("project-payments")).toHaveCount(0);
  await expect(page.getByTestId("project-onboarding")).toBeVisible();
  expect(fs.existsSync(path.join(hub.root, "payments"))).toBe(false);
  expect(JSON.parse(fs.readFileSync(path.join(hub.root, "hub.json"), "utf-8")).projects.map((p: { id: string }) => p.id)).not.toContain("payments");
});

test("remove a project keeping its files: the card goes, the folder stays; Cancel changes nothing", async ({ page, hub }) => {
  await page.goto(`${hub.url}#/home`);
  await page.getByTestId("project-payments").hover();
  await page.getByTestId("project-remove-payments").click();
  await page.getByTestId("remove-project-cancel").click();
  await expect(page.getByTestId("remove-project-dialog")).toHaveCount(0);
  await expect(page.getByTestId("project-payments")).toBeVisible();
  await page.getByTestId("project-payments").hover();
  await page.getByTestId("project-remove-payments").click();
  await page.getByTestId("remove-project-confirm").click();
  await expect(page.getByTestId("project-payments")).toHaveCount(0);
  expect(fs.existsSync(path.join(hub.root, "payments", "architecture", "workspace.json"))).toBe(true);
  expect(JSON.parse(fs.readFileSync(path.join(hub.root, "hub.json"), "utf-8")).projects.map((p: { id: string }) => p.id)).not.toContain("payments");
});

test("the Remove button of a card is reachable with the keyboard, and so is the one in the list", async ({ page, hub }) => {
  await page.goto(`${hub.url}#/home`);
  await page.getByTestId("project-payments").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("project-remove-payments")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("remove-project-dialog")).toBeVisible();
  await page.getByTestId("remove-project-cancel").click();
  await page.getByTestId("view-list").click();
  await page.getByTestId("project-remove-row-payments").click();
  await expect(page.getByTestId("remove-project-dialog")).toBeVisible();
});

test("new project as a copy of another project: it opens, and its folder holds the model", async ({ page, hub }) => {
  await page.goto(`${hub.url}#/home`);
  await page.getByTestId("project-new").click();
  await page.getByTestId("project-new-name").fill("Payments v2");
  await page.getByTestId("project-new-copy").check();
  await page.getByTestId("project-new-copy-from").selectOption("payments");
  await page.getByTestId("project-new-create").click();
  await expect(page).toHaveURL(/pr=payments-v2/);
  expect(fs.existsSync(path.join(hub.root, "payments-v2", "architecture", "workspace.json"))).toBe(true);
  await page.getByTestId("go-home").click();
  await expect(page.getByTestId("project-payments-v2")).toBeVisible();
});

test("a person without hub.admin sees no Remove button", async ({ page }, testInfo) => {
  testInfo.skip(staticDir() === null, "UI not built");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-noadmin-"));
  copyDemoHub(root);
  writeUsers(
    usersPath(root),
    ROLE_USERS.map((u) => ({ name: u.name, role: u.role, password: hashPassword(testPassword(u.name), { N: 1024, r: 8, p: 1 }) })),
  );
  const h = await startHub(root);
  try {
    await page.goto(h.url);
    await page.getByTestId("sign-in-name").fill("engineer");
    await page.getByTestId("sign-in-password").fill(testPassword("engineer"));
    await page.getByTestId("sign-in-submit").click();
    await expect(page.getByTestId("project-payments")).toBeVisible();
    await page.getByTestId("project-payments").hover();
    await expect(page.getByTestId("project-remove-payments")).toHaveCount(0);
    await page.getByTestId("view-list").click();
    await expect(page.getByTestId("project-remove-row-payments")).toHaveCount(0);
  } finally {
    await h.stop();
  }
});

test("home page: one column at 900px wide, two at 901px", async ({ page, hub }) => {
  await page.goto(hub.url);
  await expect(page.getByTestId("project-onboarding")).toBeVisible();
  const columns = () => page.locator(".hub").evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(" ").length);
  await sizeTo(page, 900, 800);
  expect(await columns()).toBe(1);
  await sizeTo(page, 901, 800);
  expect(await columns()).toBe(2);
});

/** A comment in one project of a hub, written through the API (`X-DP-Project`); `cookie`: a signed-in person's session. */
async function commentIn(url: string, project: string, text: string, opts: { author?: string; cookie?: string } = {}): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/json", "X-DP-Project": project };
  if (opts.cookie) headers.Cookie = opts.cookie;
  const r = await fetch(`${url}api/comments`, {
    method: "POST",
    headers,
    body: JSON.stringify({ kind: "comment", target: { type: "diagram", id: "landscape" }, text, ...(opts.author ? { author: opts.author } : {}) }),
  });
  expect(r.status).toBe(200);
}

test("home page: a card says how many notices are new, and opening that project's bell clears it", async ({ page, hub }) => {
  await commentIn(hub.url, "onboarding", "Is the landscape up to date?", { author: "Pat Remote" });
  await page.goto(`${hub.url}#/home`);
  const pill = page.getByTestId("project-notices-onboarding");
  await expect(pill).toHaveText(/^[1-9]\d* new since you looked$/);
  await expect(pill).toHaveAttribute("title", /new since you looked$/);
  // The pill shows in the list view too.
  await page.getByTestId("view-list").click();
  await expect(page.getByTestId("project-list").getByTestId("project-notices-onboarding")).toBeVisible();
  await page.getByTestId("view-grid").click();

  await page.getByTestId("project-onboarding").click();
  await expect(page).toHaveURL(/pr=onboarding/);
  await page.getByTestId("notifications").click();
  await expect(page.getByTestId("notice-comment:" + (await commentIdIn(hub.url, "onboarding")))).toContainText("Pat Remote started a comment");
  await page.keyboard.press("Escape");

  await page.getByTestId("go-home").click();
  await expect(page.getByTestId("home-page")).toBeVisible();
  await expect(page.getByTestId("project-onboarding")).toBeVisible();
  await expect(page.getByTestId("project-notices-onboarding")).toHaveCount(0);
});

async function commentIdIn(url: string, project: string): Promise<string> {
  const r = await fetch(`${url}api/comments`, { headers: { "X-DP-Project": project } });
  return (await r.json()).threads[0].id;
}

test("home page: a project the person cannot open shows no card and no pill", async ({ page }, testInfo) => {
  testInfo.skip(staticDir() === null, "UI not built");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-notices-"));
  copyDemoHub(root);
  const hash = (name: string) => hashPassword(testPassword(name), { N: 1024, r: 8, p: 1 });
  const users = (viewerProjects?: Record<string, string>) =>
    writeUsers(usersPath(root), [
      { name: "architect", role: "architect", password: hash("architect") },
      { name: "viewer", role: "viewer", password: hash("viewer"), ...(viewerProjects ? { projects: viewerProjects } : {}) },
    ]);
  users();
  const h = await startHub(root);
  try {
    const session = async (name: string) => {
      const login = await fetch(`${h.url}api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, password: testPassword(name) }) });
      return (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    };
    // The viewer starts a thread in each project and the architect answers in both: news for the viewer in both.
    const viewer = await session("viewer");
    const architect = await session("architect");
    for (const project of ["onboarding", "payments"]) {
      await commentIn(h.url, project, "Who signs off on refunds?", { cookie: viewer });
      const threads = (await (await fetch(`${h.url}api/comments`, { headers: { "X-DP-Project": project, Cookie: viewer } })).json()).threads;
      const reply = await fetch(`${h.url}api/comments/${threads[0].id}/replies`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-DP-Project": project, Cookie: architect },
        body: JSON.stringify({ text: "The owner does." }),
      });
      expect(reply.status).toBe(200);
    }
    // Then the viewer loses access to Payments.
    users({ payments: "none" });

    await page.goto(h.url);
    await page.getByTestId("sign-in-name").fill("viewer");
    await page.getByTestId("sign-in-password").fill(testPassword("viewer"));
    await page.getByTestId("sign-in-submit").click();
    await expect(page.getByTestId("project-onboarding")).toBeVisible();
    await expect(page.getByTestId("project-notices-onboarding")).toBeVisible();
    await expect(page.getByTestId("project-payments")).toHaveCount(0);
    await expect(page.getByTestId("project-notices-payments")).toHaveCount(0);
  } finally {
    await h.stop();
  }
});
