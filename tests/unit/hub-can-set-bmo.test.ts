/** Who is told that they may set BMO up (Wave 38b, HUB-07): `canSetBmo` of `GET /api/hub` says for everybody what `PUT /api/bmo/settings` answers them, in one project and in a hub, with and without sign-in. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { removeUser, setHubPermissions, setRole, usersPath } from "../../src/core/users.js";
import { createHubApp } from "../../src/server/hub.js";
import { HUB_PERMISSIONS, PROJECT_PERMISSIONS, type HubPermission, type RoleDef } from "../../src/shared/permissions.js";
import type { HubInfo } from "../../src/shared/types.js";
import { Client, client, ok, writeTestUsers } from "./helpers.js";
import { twoShops } from "./mcpFixture.js";
import { shop } from "./visibleFixture.js";

const part: RoleDef = { id: "part", name: "The part", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee: ["Access: Secret"] };
const ROLES = [...presetRoles(), part];
/** `boss` holds every permission of the hub, so that the others can lose theirs. */
const USERS = [
  { name: "boss", role: "architect" },
  { name: "kim", role: "viewer" },
];
const give = (dir: string, role: string, project: string | null = null): void =>
  void setRole(
    usersPath(dir),
    "kim",
    role,
    project,
    [null, "till", "bank"].map((id) => ({ id, roles: ROLES })),
  );
const hubOf = (dir: string, opts = {}): Client => new Client("", {}, createHubApp(dir, opts).app);

/** What the hub says, after checking that saving the settings is answered the same way. */
async function canSet(c: Client): Promise<boolean> {
  const { canSetBmo } = (await ok(c.get("/api/hub"))) as HubInfo;
  const { status, text } = await c.put("/api/bmo/settings", { enabled: true, backend: "handoff" });
  expect([200, 403], text).toContain(status);
  expect(canSetBmo, text).toBe(status === 200);
  return canSetBmo;
}

/** The two shops as a hub with sign-in on, where kim holds these permissions of the hub. */
function twoWith(...holds: HubPermission[]): string {
  const dir = twoShops();
  for (const id of ["till", "bank"]) saveRoles(path.join(dir, id), ROLES, null);
  writeTestUsers(dir, USERS);
  setHubPermissions(usersPath(dir), "kim", holds);
  return dir;
}

describe("in one project", () => {
  it("with sign-in off everybody may, but not on a read-only server", async () => {
    expect(await canSet(client(shop().root))).toBe(true);
    expect(await canSet(client(shop().root, { readOnly: true }))).toBe(false);
  });

  it("with sign-in on whoever holds `bmo.settings`, whatever else they hold", async () => {
    const dir = shop().root;
    const c = client(dir, { users: USERS });
    const kim = await c.as("kim");
    for (const holds of [[], ["credentials"], ["hub.admin", "credentials"], ["bmo.settings"], [...HUB_PERMISSIONS]] as HubPermission[][]) {
      setHubPermissions(usersPath(dir), "kim", holds);
      expect(await canSet(kim), holds.join()).toBe(holds.includes("bmo.settings"));
    }
    expect(await canSet(await client(dir, { readOnly: true }).as("kim"))).toBe(false);
  });

  it('not with a role that has a "Cannot see" list, though they hold the permission', async () => {
    const dir = shop().root;
    saveRoles(dir, ROLES, null);
    const c = client(dir, { users: USERS });
    setHubPermissions(usersPath(dir), "kim", ["bmo.settings"]);
    expect(await canSet(await c.as("kim"))).toBe(true);
    give(dir, "part"); // which signs them out
    expect(await canSet(await c.as("kim"))).toBe(false);
  });
});

describe("in a hub", () => {
  it("with sign-in off everybody may, but not on a read-only server", async () => {
    expect(await canSet(hubOf(twoShops()))).toBe(true);
    expect(await canSet(hubOf(twoShops(), { readOnly: true }))).toBe(false);
  });

  it("whoever holds `bmo.settings`, also with no more than `open` in the projects, and with no access to one", async () => {
    const dir = twoWith("bmo.settings");
    const c = hubOf(dir);
    const kim = await c.as("kim");
    expect(await canSet(kim)).toBe(true);
    give(dir, "none", "bank");
    expect(await canSet(kim)).toBe(true);
    setHubPermissions(usersPath(dir), "kim", ["hub.admin", "credentials"]);
    expect(await canSet(kim)).toBe(false);
    expect(await canSet(await c.as("boss"))).toBe(true);
    expect(await canSet(await hubOf(dir, { readOnly: true }).as("boss"))).toBe(false);
  });

  it('not with a "Cannot see" list in one of the projects, and again once it is gone or they cannot open that project', async () => {
    const dir = twoWith("bmo.settings");
    const kim = await hubOf(dir).as("kim");
    give(dir, "part", "bank");
    expect(await canSet(kim)).toBe(false);
    give(dir, "none", "bank");
    expect(await canSet(kim)).toBe(true);
    give(dir, "part", "till");
    expect(await canSet(kim)).toBe(false);
    give(dir, "viewer", "till");
    expect(await canSet(kim)).toBe(true);
  });

  it("not while the roles of a project cannot be read, because nobody can tell whether there is such a list", async () => {
    const dir = twoWith("bmo.settings");
    const c = hubOf(dir);
    const kim = await c.as("kim");
    fs.writeFileSync(path.join(dir, "bank", ".dp", "roles-accepted.json"), "{");
    expect(await canSet(kim)).toBe(false);
  });

  it("the answer tells nobody who else may, and who is not signed in or was removed gets none", async () => {
    const dir = twoWith("bmo.settings");
    const c = hubOf(dir);
    const kim = await c.as("kim");
    expect((await c.get("/api/hub")).status).toBe(401);
    removeUser(usersPath(dir), "kim");
    expect((await kim.get("/api/hub")).status).toBe(401);
  });
});
