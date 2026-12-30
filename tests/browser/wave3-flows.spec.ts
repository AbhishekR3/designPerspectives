/** Wave 3 flows in the browser: a person who holds `decision.propose` without `edit`, the hub's Reference notes page and "Copy to this project", and a draft's decision number taken on main. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { expect, type Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { hashPassword, usersPath, writeUsers } from "../../src/core/users.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import { api, openDiagram, openPart, plain as base, ROLE_USERS, savePart, signIn, test as singleTest, testPassword, waitUntil } from "./fixtures.js";

const KEY = "containers-internet-banking-system";

singleTest.describe("a proposer", () => {
  singleTest.use({
    users: {
      list: [
        { name: "pat", role: "proposer" },
        { name: "sam", role: "proposer" },
      ] as never,
    },
  });

  singleTest("files a proposal, can edit and withdraw only their own, and has no Accept", async ({ page, server }) => {
    const perms: ProjectPermission[] = ["open", "comment", "decision.propose"];
    const proposer: RoleDef = {
      id: "proposer",
      name: "Proposer",
      permissions: perms,
      defaultLens: "architect",
      cannotSee: [],
    };
    saveRoles(server.root, [...presetRoles(), proposer], null);
    // Sam's proposal and the demo's accepted decisions are on disk before Pat looks.
    const decs = path.join(server.root, "architecture", "decisions");
    fs.writeFileSync(path.join(decs, "0090-sams-idea.md"), "---\nstatus: proposed\nkind: choice\ndate: 2026-01-01\nproposed-by: sam\n---\n\n# Sam's idea\n");
    await page.reload();
    await signIn(page, "pat");
    await openDiagram(page, KEY);
    await page.getByTestId("open-decisions").click();
    await expect(page.getByTestId("decisions-page")).toBeVisible();
    await expect(page.getByTestId("decision-new")).toContainText("Propose a decision");

    await page.getByTestId("decision-new").click();
    await page.getByTestId("decision-new-title").fill("Use a message queue");
    await page.getByTestId("decision-new-create").click();
    await expect(page.getByTestId("decision-record")).toContainText("Use a message queue");
    // Its parts are theirs to write; its status is not.
    await openPart(page, "context");
    await page.getByTestId("decision-context").fill("Orders come in bursts.");
    await savePart(page);
    await expect(page.getByTestId("decision-record")).toContainText("Orders come in bursts.");
    await expect(page.getByTestId("decision-proposed-by")).toHaveText("pat");
    await expect(page.getByTestId("decision-change-title")).toBeVisible();
    await expect(page.getByTestId("decision-status")).toHaveCount(0);
    await expect(page.getByTestId("decision-delete")).toContainText("Withdraw");
    await expect(page.getByTestId("decision-accept")).toHaveCount(0);

    // Someone else's proposal and an accepted decision show nothing to change, and no Withdraw.
    const changes = page.locator("[data-testid^=decision-change-], [data-testid^=decision-add-]");
    await page.getByTestId("decision-0090").click();
    await expect(page.getByTestId("decision-record")).toContainText("Sam's idea");
    await expect(changes).toHaveCount(0);
    await expect(page.getByTestId("decision-delete")).toHaveCount(0);
    await expect(page.getByTestId("decision-accept")).toHaveCount(0);
    await page.getByTestId("decision-0003").click();
    await expect(changes).toHaveCount(0);
    await expect(page.getByTestId("decision-delete")).toHaveCount(0);

    // Withdraw their own: the proposal goes.
    await page.getByTestId("filter-proposed").click();
    await page.getByTestId("decisions-search").fill("message queue");
    await page
      .locator("[data-testid^='decision-0']", {
        hasText: "Use a message queue",
      })
      .first()
      .click();
    await page.getByTestId("decision-delete").click();
    await page.getByTestId("dialog-confirm").click();
    await expect(page.getByText("Use a message queue")).toHaveCount(0);
  });
});

interface Hub {
  url: string;
  root: string;
}

const hubTest = base.extend<{ hub: Hub }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-ref-"));
    copyDemoHub(root);
    writeUsers(
      usersPath(root),
      ROLE_USERS.map((u) => ({
        name: u.name,
        role: u.role,
        password: hashPassword(testPassword(u.name), { N: 1024, r: 8, p: 1 }),
      })),
    );
    const { app } = createHubApp(root, { keys: fixedKey("e2e-test-key") });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    await use({
      url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`,
      root,
    });
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  },
});

async function hubSignIn(page: Page, url: string, name: string, hash = ""): Promise<void> {
  await page.goto(url + hash);
  await page.getByTestId("sign-in-name").fill(name);
  await page.getByTestId("sign-in-password").fill(testPassword(name));
  await page.getByTestId("sign-in-submit").click();
  await page.getByTestId("user-chip").waitFor();
}

hubTest.describe("the hub's reference notes", () => {
  hubTest("hub.admin adds a note; another person reads it with no edit controls", async ({ page, hub, browser }) => {
    await hubSignIn(page, hub.url, "architect", "#/reference");
    await expect(page.getByTestId("reference-page")).toBeVisible();
    await page.getByTestId("reference-new").click();
    await page.getByTestId("reference-title").fill("Shared pattern");
    await page.getByTestId("reference-field-summary").fill("Seen in every project.");
    await page.getByTestId("reference-save").click();
    await expect(page.getByTestId("reference-hub-shared-pattern")).toBeVisible();
    expect(fs.existsSync(path.join(hub.root, "reference", "shared-pattern.md"))).toBe(true);

    const ctx = await browser.newContext();
    const other = await ctx.newPage();
    await hubSignIn(other, hub.url, "viewer", "#/reference");
    await expect(other.getByTestId("reference-hub-shared-pattern")).toBeVisible();
    await other.getByTestId("reference-hub-shared-pattern").click();
    await expect(other.getByTestId("reference-entry")).toContainText("Seen in every project.");
    for (const id of ["reference-new", "reference-starters", "reference-edit", "reference-delete"]) await expect(other.getByTestId(id)).toHaveCount(0);
    await ctx.close();
  });

  hubTest("a project shows the hub's note and copies it into the project", async ({ page, hub }) => {
    await hubSignIn(page, hub.url, "architect", "#/reference");
    const made = await page.request.post(`${hub.url}api/hub/reference`, {
      data: {
        title: "Shared pattern",
        slug: "shared-pattern",
        summary: "From the hub.",
      },
    });
    expect(made.status()).toBe(200);
    await page.goto(`${hub.url}?pr=payments#/d/landscape?pr=payments`);
    await page.getByTestId("reference-btn").click();
    await page.getByTestId("reference-hub-shared-pattern").click();
    await expect(page.getByTestId("reference-hub-note")).toBeVisible();
    await expect(page.getByTestId("reference-edit")).toHaveCount(0);
    await page.getByTestId("reference-copy").click();
    await expect(page.getByTestId("reference-project-shared-pattern")).toBeVisible();
    expect(fs.existsSync(path.join(hub.root, "payments", "architecture", "reference", "shared-pattern.md"))).toBe(true);
    // The hub's own file is unchanged.
    expect(fs.readFileSync(path.join(hub.root, "reference", "shared-pattern.md"), "utf-8")).toContain("From the hub.");
  });
});

singleTest("a draft's decision number that main took meanwhile is shown before and after applying", async ({ page, server }) => {
  const post = (p: string, body: unknown, model?: string) =>
    fetch(`${server.url}api${p}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(model ? { "X-DP-Model": model } : {}),
      },
      body: JSON.stringify(body),
    }).then((r) => r.json());
  const { id: draft } = await post("/drafts", { title: "Plan" });
  const { id: n } = await post("/decisions", { title: "From the draft" }, `draft:${draft}`);
  const to = String(Number(n) + 1).padStart(4, "0");
  // The same number reaches main another way (a pull).
  fs.writeFileSync(path.join(server.root, "architecture", "decisions", `${n}-pulled.md`), "---\nstatus: proposed\nkind: choice\ndate: 2026-01-01\n---\n\n# Pulled\n");
  await openDiagram(page, KEY);
  await waitUntil(async () => ((await api(server, "/decisions")) as { id: string }[]).some((d) => d.id === n) || null);
  await page.getByTestId(`draft-${draft}`).click();
  await page.getByTestId("draft-apply").click({ timeout: 4000 });
  await expect(page.getByTestId("apply-renumbered")).toContainText(`Decision ${n} "From the draft" will become ${to}`);
  await page.getByTestId("apply-confirm").click();
  await expect(page.getByTestId("apply-renumbered-result")).toContainText(`${n} became ${to}: From the draft`);
});
