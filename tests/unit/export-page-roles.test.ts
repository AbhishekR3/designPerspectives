/** The roles change after an export was made in the app and before it is downloaded (Wave 38b, SEC-04): the page is refused and gone when what its role cannot see reads differently or is not settled, or when a role has to be named by now, and given when another role changed. */

import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptedPath, presetRoles, rolesPath, saveRoles, serializeRoles } from "../../src/core/roles.js";
import type { RoleDef } from "../../src/shared/permissions.js";
import { smallProject } from "./exportFixture.js";
import { detailOf, fetched, made, ownTmp, served } from "./exportPageFixture.js";
import { GUEST } from "./mcpFixture.js";
import { shop } from "./visibleFixture.js";

let tmp: ReturnType<typeof ownTmp>;
beforeEach(() => {
  tmp = ownTmp();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const ROLES_CHANGED = "What the roles of this project cannot see was changed after this export was made, so dp does not give it out any more. Make it again.";

/** The shop with a hidden vault and the role GUEST, which cannot see it. */
function vault(): string {
  const { root } = shop();
  saveRoles(root, withGuest({}), null);
  return root;
}
const withGuest = (change: Partial<RoleDef>): RoleDef[] => [...presetRoles(), { ...GUEST, ...change }];

describe("the roles change before the download", () => {
  /** Make an export, change something, ask for the file: refused, and the page is gone with its folder. */
  async function refusedAfter(root: string, ask: object, change: () => void): Promise<void> {
    const c = served(root);
    const { hash } = await made(c, ask);
    expect(tmp.left()).toHaveLength(1);
    change();
    const r = await c.post("/api/export/file", { hash, allow: [] });
    expect([r.status, detailOf(r)]).toEqual([409, ROLES_CHANGED]);
    expect(tmp.left()).toEqual([]);
    expect((await fetched(c, hash)).status).toBe(404);
  }

  it("the role it is for cannot see something else, or is removed", async () => {
    const root = vault();
    await refusedAfter(root, { role: GUEST.id }, () => saveRoles(root, withGuest({ cannotSee: ["Access: Open", "Access: Secret"] }), null));
    saveRoles(root, withGuest({}), null);
    await refusedAfter(root, { role: GUEST.id }, () => saveRoles(root, presetRoles(), null));
  });

  it("another role takes its ID or its name", async () => {
    const root = vault();
    const other: RoleDef = { ...GUEST, id: "visitor", name: GUEST.id };
    await refusedAfter(root, { role: GUEST.id }, () => saveRoles(root, [...presetRoles(), other], null));
  });

  it("the file of the roles is changed and nobody accepted it yet, or the accepted copy is gone or broken", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const root = vault();
    await refusedAfter(root, { role: GUEST.id }, () => fs.writeFileSync(rolesPath(root), serializeRoles(withGuest({ cannotSee: ["Access: Open"] }))));
    saveRoles(root, withGuest({}), null);
    await refusedAfter(root, { role: GUEST.id }, () => fs.rmSync(acceptedPath(root)));
    saveRoles(root, withGuest({}), null);
    await refusedAfter(root, { role: GUEST.id }, () => fs.writeFileSync(acceptedPath(root), "{"));
    saveRoles(root, withGuest({}), null);
    await refusedAfter(root, { role: GUEST.id }, () => fs.writeFileSync(rolesPath(root), "{"));
  });

  it("the export is for no role, and then a role is given a list, accepted or not yet", async () => {
    const { dir } = await smallProject();
    await refusedAfter(dir, {}, () => saveRoles(dir, withGuest({}), null));
    saveRoles(dir, presetRoles(), null);
    await refusedAfter(dir, {}, () => fs.writeFileSync(rolesPath(dir), serializeRoles(withGuest({}))));
  });

  it("a change of another role, or one that hides nothing, is no reason to refuse", async () => {
    const root = vault();
    const c = served(root);
    const { hash } = await made(c, { role: GUEST.id });
    saveRoles(root, [...presetRoles().map((r) => ({ ...r, name: `${r.name} 2` })), GUEST], null);
    expect((await fetched(c, hash)).status).toBe(200);

    const { dir } = await smallProject();
    const plain = served(dir);
    const forNobody = await made(plain);
    saveRoles(dir, withGuest({ cannotSee: [] }), null);
    expect((await fetched(plain, forNobody.hash)).status).toBe(200);
  });
});
