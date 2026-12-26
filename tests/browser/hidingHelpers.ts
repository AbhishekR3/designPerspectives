/** Two people on one project (Wave 19): what the tests of hiding share. The demo's Session Cache has the tag "Audience: Internal", and the role Partner cannot see it. */

import type { Browser, BrowserContext, Page } from "@playwright/test";
import { callAs, expect, signIn, type Server, type TestUser } from "./fixtures.js";

export const HIDDEN = { id: "session-cache", name: "Session Cache", tag: "Audience: Internal" };

/** An architect, and a person whose role the project does not have until `makePartner` adds it. */
export const PEOPLE: TestUser[] = [
  { name: "architect", role: "architect" },
  { name: "engineer", role: "engineer" },
  { name: "pat", role: "partner" },
];

export const PARTNER = {
  id: "partner",
  name: "Partner",
  permissions: ["open", "comment", "attach", "edit", "draft.create", "draft.edit", "draft.discard", "draft.apply", "code", "import", "bmo.run", "testing", "checklist"],
  defaultLens: "architect",
  cannotSee: [HIDDEN.tag],
};

async function did(server: Server, method: string, path: string, body?: unknown): Promise<any> {
  const r = await callAs(server, "architect", method, path, { body });
  expect(r.status, `${method} ${path}: ${JSON.stringify(r.json)}`).toBe(200);
  return r.json;
}

/** The tag on the demo's Session Cache. */
export async function tagHidden(server: Server): Promise<void> {
  await did(server, "POST", "/tag-groups", { name: "Audience", values: [{ name: "Internal", color: "#d62728" }] });
  await did(server, "PATCH", `/elements/${HIDDEN.id}`, { tags: { Audience: "Internal" } });
}

/** The role Partner, with its "Cannot see" list. */
export async function makePartner(server: Server, role: Partial<typeof PARTNER> = {}): Promise<void> {
  const { roles } = await did(server, "GET", "/roles");
  await did(server, "PUT", "/roles", { roles: [...roles, { ...PARTNER, ...role }] });
}

/** A browser of their own for one person, signed in. */
export async function openAs(browser: Browser, server: Server, name: string, viewport = { width: 1500, height: 950 }): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.goto(server.url);
  await signIn(page, name);
  return { context, page };
}
