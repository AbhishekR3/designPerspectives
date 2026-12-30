/** The History page in sentences (DRF-06): each name leads to the box, the line, the flow, the decision or the rule it is about, in the version that the commit made, or for what was removed in the one before; the rest of a long commit and the cut at 100; a hub with several projects; and a role with a "Cannot see" list. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import type { Locator, Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { callAs, expect, node, signIn, test as base, type Server } from "./fixtures.js";
import { call, cleanGit, commitAll } from "./decisionHelpers.js";
import { HIDDEN, makePartner, PEOPLE, tagHidden } from "./hidingHelpers.js";

const test = base.extend<{ hub: { url: string; root: string } }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-hub-history-"));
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
cleanGit(test);

const BANK = "internet-banking-system";
async function openHistory(page: Page, url: string): Promise<void> {
  await page.goto(`${url}#/history`);
  await page.getByTestId("history-list").waitFor();
}
const commit = (page: Page, sha: string): Locator => page.getByTestId(`commit-${sha.slice(0, 7)}`);
const says = (page: Page, sha: string): Locator => commit(page, sha).locator(".hist-says > li");
/** The version in the address: the ID of a commit. */
const shown = (page: Page): string | null => new URLSearchParams(new URL(page.url()).hash.split("?")[1] ?? "").get("m");

test("each name leads to what it is about, in the version of the commit; what was removed, to the version before", async ({ page, server }) => {
  test.setTimeout(120_000);
  const first = commitAll(server.root, "first");
  const { id } = await call(server, "POST", "/elements", { kind: "container", name: "Fraud Check", parentId: BANK });
  const line = await call(server, "POST", "/relationships", { sourceId: "payments-service", destinationId: id, description: "Asks before it pays" });
  await call(server, "PATCH", "/decisions/0004/status", { status: "accepted" });
  await call(server, "PATCH", "/rules-settings", { overrides: { "structure/cycle": { off: true } } });
  await call(server, "PUT", "/flows/flow-sign-in", { description: "Another way in" });
  const made = commitAll(server.root, "made");
  await call(server, "DELETE", `/elements/${id}`);
  await call(server, "DELETE", "/decisions/0003");
  await call(server, "DELETE", "/flows/flow-publish-usage-event");
  const gone = commitAll(server.root, "taken away");
  // The model of today has another name for it: the links are not about today.
  await call(server, "PATCH", "/decisions/0004/status", { status: "rejected" });
  commitAll(server.root, "later");
  expect(line.id).toBeTruthy();

  await openHistory(page, server.url);
  await expect(says(page, made).filter({ hasText: "Fraud Check was added." })).toHaveCount(1);
  await expect(says(page, made).filter({ hasText: "Payments Service → Fraud Check (Asks before it pays) was added." })).toHaveCount(1);
  await expect(says(page, made).filter({ hasText: "is now Accepted." })).toContainText("Decision 0004");

  const follow = async (sha: string, sentence: string, version: string) => {
    await openHistory(page, server.url);
    const rest = commit(page, sha).getByTestId(/^history-rest-/);
    if (await rest.count()) await rest.click();
    const at = says(page, sha).filter({ hasText: sentence });
    await expect(at, sentence).toHaveCount(1);
    await at.getByRole("link").click();
    await expect.poll(() => shown(page), { message: sentence }).toBe(`ref:${version}`);
    await expect(page.getByTestId("version-strip")).toBeVisible();
    await expect(page.getByTestId("error")).toHaveCount(0);
  };

  await follow(made, "Fraud Check was added.", made);
  await expect(node(page, id)).toBeVisible();
  await expect(page.locator(".react-flow__node.selected")).toHaveAttribute("data-id", id);
  await follow(made, "Payments Service → Fraud Check", made);
  await expect(node(page, id)).toBeVisible();
  await follow(made, "is now Accepted.", made);
  // As that commit left it, and not as it is today.
  await expect(page.getByTestId("decision-record").locator(".dec-num").first()).toHaveText("0004");
  await expect(page.getByTestId("decision-record").locator(".dec-state")).toContainText("Accepted");
  await follow(made, "was switched off.", made);
  await expect(page.getByTestId("rules-page")).toBeVisible();
  expect(page.url()).toContain("p=rules/structure/cycle");
  await follow(made, "The flow Sign in", made);
  await expect(page).toHaveURL(/#\/d\/flow-sign-in\?/);

  await follow(gone, "Fraud Check was removed.", made);
  await expect(node(page, id)).toBeVisible();
  await follow(gone, "Decision 0003", made);
  await expect(page.getByTestId("decision-record").locator(".dec-num").first()).toHaveText("0003");
  await follow(gone, "The flow Publish usage event was removed.", made);
  await expect(page).toHaveURL(/#\/d\/flow-publish-usage-event\?/);

  // The whole version, compared with the one before; the first commit has none.
  await openHistory(page, server.url);
  await expect(page.getByTestId(`open-commit-${first.slice(0, 7)}`)).toHaveText(/^Open this version →$/);
  await page.getByTestId(`open-commit-${made.slice(0, 7)}`).click();
  await expect.poll(() => shown(page)).toBe(`ref:${made}`);
  expect(page.url()).toContain(`c=ref%3A${first}`);
  await page.goBack();
  await expect(commit(page, made)).toBeVisible();
});

test("a long commit says the first eight, then the rest and back; beyond a hundred it says how many more", async ({ page, server }) => {
  commitAll(server.root, "first");
  for (let i = 0; i < 11; i++) await call(server, "POST", "/elements", { kind: "softwareSystem", name: `Few ${i}` });
  const few = commitAll(server.root, "eleven");
  for (let i = 0; i < 107; i++) await call(server, "POST", "/elements", { kind: "softwareSystem", name: `Many ${i}` });
  const many = commitAll(server.root, "a hundred and seven");
  await call(server, "POST", "/elements", { kind: "softwareSystem", name: "Only one" });
  const one = commitAll(server.root, "one");

  await openHistory(page, server.url);
  const button = commit(page, few).getByTestId(/^history-rest-/);
  const names = (sha: string) => says(page, sha).getByRole("link");
  const first = 8;
  await expect(names(few)).toHaveCount(first);
  await expect(button).toHaveText(`${11 - first} more`);
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(commit(page, few).getByTestId(/^history-more-/)).toHaveCount(0);
  await button.press("Enter");
  await expect(names(few)).toHaveCount(11);
  await expect(button).toHaveText("Show fewer");
  // The button is the same one and keeps the focus: the way back is one press.
  await expect(button).toBeFocused();
  await button.press("Enter");
  await expect(names(few)).toHaveCount(first);

  const rest = commit(page, many).getByTestId(/^history-rest-/);
  await expect(rest).toHaveText(`${107 - first} more`);
  await rest.click();
  await expect(names(many)).toHaveCount(100);
  await expect(commit(page, many).getByTestId(/^history-more-/)).toHaveText("and 7 more: open this version to see them");
  await rest.click();
  await expect(names(many)).toHaveCount(first);
  await expect(commit(page, many).getByTestId(/^history-more-/)).toHaveCount(0);

  // Nothing to ask for where all of it stands there.
  await expect(commit(page, one).getByTestId(/^history-rest-/)).toHaveCount(0);
  await expect(names(one)).toHaveCount(1);
});

test("a commit that only moves boxes, and one that changes no model", async ({ page, server }) => {
  commitAll(server.root, "first");
  await call(server, "PUT", "/diagrams/landscape/positions", { positions: { atm: { x: 1234, y: 567 } } });
  const moved = commitAll(server.root, "moved");
  await call(server, "POST", "/drafts", { title: "A try" });
  const draft = commitAll(server.root, "a draft");
  await openHistory(page, server.url);
  await expect(says(page, moved)).toHaveText(["Boxes or lines were moved or restyled."]);
  // A commit of drafts alone says why it has no sentence.
  await expect(commit(page, draft)).toContainText("No change to the main model (drafts or other files).");
});

test("in a hub one commit says what it changed in each project, and each name leads into its own project", async ({ page, hub }) => {
  const server = { url: hub.url, root: hub.root } as Server;
  const inProject = async (project: string, method: string, p: string, body?: unknown) => {
    const r = await fetch(`${hub.url}api${p}`, { method, headers: { "Content-Type": "application/json", "X-DP-Project": project }, body: body === undefined ? undefined : JSON.stringify(body) });
    expect(r.status, `${project} ${p}`).toBeLessThan(300);
    return r.json();
  };
  commitAll(hub.root, "first", ".");
  // A system of the same name in two of them: the names alone do not say which.
  for (const project of ["payments", "onboarding"]) await inProject(project, "POST", "/elements", { kind: "softwareSystem", name: "Shared name" });
  await inProject("payments", "PATCH", "/decisions/0001/status", { status: "deprecated" });
  const sha = commitAll(hub.root, "in two projects", ".");

  await openHistory(page, server.url);
  const parts = commit(page, sha).locator(".hist-part");
  await expect(parts).toHaveCount(2);
  for (const [id, name] of [
    ["payments", "Payments"],
    ["onboarding", "Customer onboarding"],
  ] as const) {
    const part = parts.filter({ has: page.getByRole("heading", { name, exact: true }) });
    await expect(part).toHaveCount(1);
    await expect(part).toContainText("Shared name was added.");
    await part.getByRole("link", { name: "Shared name" }).click();
    await expect(page).toHaveURL(new RegExp(`pr=${id}(&|$)`));
    await expect.poll(() => shown(page)).toBe(`ref:${sha}`);
    await expect(page.locator(".react-flow__node.selected")).toContainText("Shared name");
    await page.goBack();
    await commit(page, sha).waitFor();
  }
  // One project alone: the other part goes, and so does a commit that does not touch it.
  await page.getByTestId("history-filter-payments").click();
  await expect(parts).toHaveCount(1);
  await parts.getByRole("listitem").filter({ hasText: "is now Deprecated." }).getByRole("link").click();
  await expect(page).toHaveURL(/pr=payments/);
  await expect(page.getByTestId("decision-record")).toContainText("Deprecated");
});

test.describe('a role with a "Cannot see" list', () => {
  test.use({ users: { list: PEOPLE } });
  test("reads the sentences of what it can see, and a fixed one where there is nothing", async ({ page, server }) => {
    const as = async (method: string, p: string, body?: unknown) => {
      const r = await callAs(server, "architect", method, p, { body });
      expect(r.status, `${method} ${p}`).toBe(200);
      return r.json;
    };
    await tagHidden(server);
    await makePartner(server);
    commitAll(server.root, "first");
    await as("PATCH", `/elements/${HIDDEN.id}`, { description: "Told to nobody" });
    const hidden = commitAll(server.root, `About the ${HIDDEN.name}`);
    await as("PATCH", `/elements/${HIDDEN.id}`, { description: "Again" });
    await as("PATCH", "/elements/atm", { description: "Cash" });
    const both = commitAll(server.root, `The ${HIDDEN.name} and the ATM`);

    await page.reload();
    await signIn(page, "pat");
    await openHistory(page, server.url);
    await expect(commit(page, both)).toContainText("ATM: description changed.");
    await expect(says(page, both)).toHaveCount(1);
    await expect(commit(page, hidden)).toContainText("No change in the parts you can see.");
    await expect(page.getByTestId("history-page")).not.toContainText(HIDDEN.name);
    await says(page, both).getByRole("link", { name: "ATM" }).click();
    await expect.poll(() => shown(page)).toBe(`ref:${both}`);
    await expect(page.locator(".react-flow__node.selected")).toHaveAttribute("data-id", "atm");
    await expect(page.locator("#root")).not.toContainText("Told to nobody");
  });
});
