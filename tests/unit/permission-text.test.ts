/** The server's refusals as a page shows them: the name of a permission without the marks of code, in every error and in the status of BMO. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { decide } from "../../src/server/auth.js";
import { plainPermissions } from "../../ui/src/common/permissionText.js";

const viewer = { user: { name: "vic" }, role: "viewer", roleName: "Viewer", permissions: ["open"], hub: [] } as unknown as Parameters<typeof decide>[1];

describe("a permission on a page", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stands without the marks of code", () => {
    expect(plainPermissions(decide("bmo.run", viewer, "main")!)).toBe("You need the permission bmo.run here: the Viewer role does not hold it.");
    expect(plainPermissions(decide("credentials", viewer, "main")!)).toBe("You need the hub permission credentials here: you do not hold it. Saved credentials are shared by the whole hub.");
    expect(plainPermissions("You need `people.manage` in a project, or the hub permission `hub.admin`, to see who has access.")).toBe(
      "You need the permission people.manage in a project, or the hub permission hub.admin, to see who has access.",
    );
    expect(plainPermissions("To change another person's draft you need `draft.edit.any`.")).toBe("To change another person's draft you need the permission draft.edit.any.");
  });

  it("is called a permission also where the sentence does not need it", () => {
    expect(plainPermissions("Without `edit` you can file a decision only as proposed; someone who holds `edit` (or a draft) changes its status.")).toBe(
      "Without the permission edit you can file a decision only as proposed; someone who holds the permission edit (or a draft) changes its status.",
    );
    expect(plainPermissions("Or `hub.admin`. You can propose the address with `push`.")).toBe("Or the permission hub.admin. You can propose the address with the permission push.");
    expect(plainPermissions("Someone who holds the hub permission `hub.admin`.")).toBe("Someone who holds the hub permission hub.admin.");
  });

  it("other text in such marks stays", () => {
    const other = "Run `dp push`, or give the box the tag `edited`.";
    expect(plainPermissions(other)).toBe(other);
  });

  it("is said so in an error and in BMO's status", async () => {
    // By a name that the type check does not follow: the page's own files import without endings.
    const at = "../../ui/src/api.js";
    const { ApiError, api } = await import(at);
    expect(new ApiError("You need `edit` here: the Viewer role does not hold it.", 403).message).toBe("You need the permission edit here: the Viewer role does not hold it.");
    const answer = (canRun: object) => vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({ enabled: true, canRun }), { headers: { "Content-Type": "application/json" } })));
    answer({ ok: false, reason: "You need `bmo.run` here: the Viewer role does not hold it." });
    expect(await api.bmo()).toEqual({ enabled: true, canRun: { ok: false, reason: "You need the permission bmo.run here: the Viewer role does not hold it." } });
    answer({ ok: true });
    expect(await api.bmo()).toEqual({ enabled: true, canRun: { ok: true } });
  });
});
