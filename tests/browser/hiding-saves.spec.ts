/** A diagram with a box that has no place yet, for a person whose role has a "Cannot see" list (SEC-04, Wave 19): the page lays it out, saves nothing, and does not ask the server over and over. */

import { callAs, expect, node, openDiagram, signIn, test, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";

test.use({
  users: {
    list: [
      { name: "architect", role: "architect" },
      { name: "pat", role: "partner" },
    ],
  },
});

async function did(server: Server, method: string, path: string, body?: unknown): Promise<any> {
  const r = await callAs(server, "architect", method, path, { body });
  expect(r.status, `${method} ${path}: ${JSON.stringify(r.json)}`).toBe(200);
  return r.json;
}

test.beforeEach(async ({ server }) => {
  await did(server, "POST", "/tag-groups", { name: "Audience", values: [{ name: "Internal", color: "#d62728" }] });
  await did(server, "PATCH", "/elements/session-cache", { tags: { Audience: "Internal" } });
  const { roles } = await did(server, "GET", "/roles");
  const partner = { id: "partner", name: "Partner", permissions: ["open", "edit"], defaultLens: "architect", cannotSee: ["Audience: Internal"] };
  await did(server, "PUT", "/roles", { roles: [...roles, partner] });
  // Two boxes that no diagram has a place for: one they see, one they do not.
  for (const name of ["New Queue", "New Vault"]) await did(server, "POST", "/elements", { kind: "container", name, parentId: "internet-banking-system" });
  await did(server, "PATCH", "/elements/new-vault", { tags: { Audience: "Internal" } });
});

for (const [name, sees, saves] of [
  ["architect", true, 1],
  ["pat", false, 0],
] as const) {
  test(`${name}: the new box is placed, with ${saves} save${saves === 1 ? "" : "s"} and no loop`, async ({ server, page }) => {
    await page.goto(server.url);
    await signIn(page, name);
    const calls: string[] = [];
    page.on("request", (r) => {
      const { pathname } = new URL(r.url());
      if (pathname.startsWith("/api/")) calls.push(`${r.method()} ${pathname}`);
    });
    await openDiagram(page, KEY);
    await expect(node(page, "new-queue")).toBeVisible();
    await expect(node(page, "new-vault")).toHaveCount(sees ? 1 : 0);
    const positions = () => calls.filter((c) => c === `PUT /api/diagrams/${KEY}/positions`).length;
    if (saves) await expect.poll(positions).toBe(saves);
    // Long enough for a loop to show: each turn of it took about a tenth of a second here.
    await page.waitForTimeout(1500);
    expect(positions()).toBe(saves);
    expect(calls.filter((c) => c === `GET /api/diagrams/${KEY}`).length).toBeLessThan(6);
    // The two boxes do not lie on each other: the layout is there, only not stored.
    const [a, b] = [await node(page, "new-queue").boundingBox(), await node(page, "api-application").boundingBox()];
    expect(a!.x + a!.width <= b!.x || b!.x + b!.width <= a!.x || a!.y + a!.height <= b!.y || b!.y + b!.height <= a!.y).toBe(true);
  });
}
