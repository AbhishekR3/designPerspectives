/** How a page says that a permission is missing: by its sentence and never by its code name, and the server's refusals without the marks of code. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decide } from "../../src/server/auth.js";
import { PERMISSION_INFO } from "../../src/shared/permissions.js";
import type { AppState } from "../../src/shared/types.js";
import { onlyRead, plainPermissions } from "../../ui/src/common/permissionText.js";

const ROOT = path.resolve(import.meta.dirname, "../..");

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

describe("why a version can only be read", () => {
  const me = { name: "eli" } as unknown as AppState["me"];
  const at = (ref: string, permissions: string[], readOnlyServer = false, who = me) =>
    onlyRead({ me: who, model: { ref }, permissions, readOnlyServer } as unknown as Parameters<typeof onlyRead>[0], "the rules");

  it("is the version, the server, the role with the permission it lacks, or whose draft it is", () => {
    expect(at("ref:v1", ["edit"])).toBe("This is an earlier version from git, so the rules can only be read.");
    expect(at("main", [], true, null)).toBe("This server is read-only, so the rules can only be read.");
    expect(at("main", ["draft.edit"])).toBe("Your role cannot change the main model, so the rules can only be read. That needs the permission “Change the main model”.");
    expect(at("draft:d1", ["open"])).toBe("Your role cannot change a draft, so the rules can only be read. That needs the permission “Change one's own drafts (model, title, description)”.");
    expect(at("draft:d1", ["draft.edit"])).toBe("This draft is somebody else's, so the rules can only be read.");
  });

  it("no sentence of the page names a permission by its code name", () => {
    const names = PERMISSION_INFO.map((p) => p.name.replace(".", "\\.")).join("|");
    const code = new RegExp(`\\b(?:the )?(?:${names}) permissions?\\b|\\bpermissions? (?:${names})\\b(?! (?:the|an?|to)\\b)`, "g");
    const files = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
    const found = files(path.join(ROOT, "ui/src")).flatMap((f) =>
      fs
        .readFileSync(f, "utf-8")
        .split("\n")
        .filter((l) => !/^\s*(?:\/\/|\*|\/\*|\{\/\*)/.test(l) && !/\/\/ .*permission/.test(l))
        .flatMap((l) => (l.match(code) ?? []).map((m) => `${path.relative(ROOT, f)}: ${m}`)),
    );
    expect(found).toEqual([]);
  });
});
