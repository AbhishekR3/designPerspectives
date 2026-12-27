/** Live calls held against the example data (Wave 13): names and types only, for a person who may watch calls, on main; never a value in an answer or on disk, and nothing without a session. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { buildApp } from "../../src/server/app.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { Finding, FindingsResponse } from "../../src/shared/types.js";
import { payShop, put } from "./contractFixture.js";
import { Client, ok, ROLE_USERS, writeTestUsers } from "./helpers.js";
import { startStandIn } from "./standInService.js";

const LINE = "web--payments";
/** What is in a call and must appear nowhere. */
const VALUE = "Zq9-private-value";

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

/** The shop with `example` on the line from Web to Payments, a stand-in as Payments, and a server on it. */
async function shop(example: unknown, users = false, before?: (dir: string) => void): Promise<{ dir: string; c: Client }> {
  const target = await startStandIn();
  cleanup.push(() => target.close());
  const dir = payShop();
  put(dir, LINE, "dp.example", JSON.stringify(example));
  put(dir, "payments", "dp.run.url", target.url);
  before?.(dir);
  if (users) writeTestUsers(dir, [...ROLE_USERS, { name: "guest", role: "guest" as never }]);
  const built = buildApp(dir, { allowedHosts: ["localhost", "127.0.0.1", "dp.lan"] });
  cleanup.push(() => built.ctx.testing.close());
  return { dir, c: new Client(dir, {}, built.app) };
}

/** One call from Web through an intercept point. The stand-in answers {method, path, body}. */
async function call(c: Client, body: unknown, at = "/api/payments"): Promise<void> {
  const point = await ok(c.post("/api/testing/points", { relationshipId: LINE }));
  const r = await fetch(point.url.replace(/\/$/, "") + at, { method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
  await r.arrayBuffer();
}

const findings = async (c: Client): Promise<FindingsResponse> => ok(c.get("/api/findings"));
const live = async (c: Client): Promise<Finding[]> => (await findings(c)).findings.filter((f) => f.rule === "contract/live-shape");

/** Every file under `dir`, as one text. */
const onDisk = (dir: string): string =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "utf-8"))
    .join("\n");

describe("the last call of a relationship against its example data", () => {
  it("says nothing without a session, and names what is different after a call that is not alike, never a value", async () => {
    const { dir, c } = await shop({ orderId: "a", amount: 1 });
    const before = (await c.get("/api/findings")).text;
    expect(before).not.toContain("contract/live-shape");
    await call(c, { orderId: VALUE, currency: VALUE });
    const [finding, ...more] = await live(c);
    expect(more).toEqual([]);
    expect(finding).toMatchObject({ target: { type: "relationship", id: LINE }, severity: "info", title: 'The last call of "Web → Payments" does not look like its example data' });
    expect(finding!.detail).toContain('Only in the call: "currency". Only in the example data: "amount".');
    expect((await c.get("/api/findings")).text).not.toContain(VALUE);
    expect(onDisk(dir)).not.toContain(VALUE);
    expect(onDisk(dir)).not.toContain("currency");
  });

  it("says nothing when the request or the answer is alike, and takes the last call", async () => {
    const { c } = await shop({ orderId: "a", amount: 1 });
    await call(c, { nothing: true });
    expect(await live(c)).toHaveLength(1);
    await call(c, { orderId: VALUE, amount: 5 });
    expect(await live(c)).toEqual([]);
    // The answer alone is alike.
    const other = await shop({ method: "GET", path: "/", body: null });
    await call(other.c, { nothing: true });
    expect(await live(other.c)).toEqual([]);
  });

  it("takes a hidden value for no type, and a body that is no JSON for nothing", async () => {
    const { c } = await shop({ password: 5 });
    await call(c, { password: 77 });
    expect(await live(c)).toEqual([]);
    const other = await shop({ orderId: "a" });
    await call(other.c, `{"cut": "${VALUE}`);
    // The answer echoes the text as a string: it is compared, the request is not.
    expect((await live(other.c))[0]!.detail).toContain("Compared with the answer.");
  });

  it("is for a person who may watch the calls, on main: everybody else gets the same bytes as with no session", async () => {
    const guest: RoleDef = { id: "guest", name: "Guest", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee: ["Access: Secret"] };
    const { c } = await shop({ amount: 1 }, true, (dir) => {
      new Project(dir).edit((ws, sc) => {
        sc.tagGroups.push({ name: "Access", values: [{ name: "Secret", color: "#aabbcc" }] });
        updateElement(ws, sc, "app", { tags: { Access: "Secret" } });
      });
      saveRoles(dir, [...presetRoles(), guest], null);
    });
    const architect = await c.as("architect");
    const viewer = await c.as("viewer");
    const hidden = await c.as("guest");
    const [viewerBefore, guestBefore] = [(await viewer.get("/api/findings")).text, (await hidden.get("/api/findings")).text];
    await call(architect, { currency: "x" });
    expect(await live(architect)).toHaveLength(1);
    // A browser on another machine may not watch calls, whoever signed in there.
    expect(await live(architect.header("Host", "dp.lan"))).toEqual([]);
    expect((await viewer.get("/api/findings")).text).toBe(viewerBefore);
    expect((await hidden.get("/api/findings")).text).toBe(guestBefore);
    const draft = await ok(architect.post("/api/drafts", { title: "Plan" }));
    expect(await live(architect.at(`draft:${draft.id}`))).toEqual([]);
    // An acknowledgement of it is not called stale for one who is shown no calls.
    const [finding] = await live(architect);
    await ok(architect.post("/api/findings/acknowledge", { finding: finding!.id, reason: "The example is old." }));
    expect((await findings(viewer)).stale).toEqual([]);
  });
});
