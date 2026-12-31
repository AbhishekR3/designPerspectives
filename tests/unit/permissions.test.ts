/** Wave 26a permission engine: presets, one route per permission from ROUTE_RULES, draft and comment scopes, fixed rules, default lens, held permissions. */
import { describe, expect, it } from "vitest";
import { changeUser, usersPath } from "../../src/core/users.js";
import { parseRoles, presetRoles, saveRoles } from "../../src/core/roles.js";
import { HUB_PERMISSIONS, PERMISSION_INFO, PRESETS, PROJECT_PERMISSIONS, RESERVED_PERMISSIONS, type ProjectPermission, type RoleDef } from "../../src/shared/permissions.js";
import { decide, defaultLensFor, heldPermissions, permissions, READ_ONLY_SERVER, READ_ONLY_VERSION, ROUTE_RULES, type Who } from "../../src/server/auth.js";
import { CODE_ON_MAIN } from "../../src/server/routes/code.js";
import { needsText } from "../../ui/src/common/permissionText.js";
import { canFinalizeImport } from "../../ui/src/pages/importPermissions.js";
import { client, Client, demoDir, ok, type TestUser } from "./helpers.js";

const role = (id: string, perms: readonly ProjectPermission[], defaultLens = "architect"): RoleDef => ({
  id,
  name: id[0]!.toUpperCase() + id.slice(1),
  permissions: [...perms],
  defaultLens,
  cannotSee: [],
});

/** A project with sign-in on: the preset roles plus `custom` (saved and accepted), an architect `admin`, and `users` signed in with `password`. */
function project(custom: RoleDef[], users: TestUser[], opts: { readOnly?: boolean } = {}): { dir: string; c: Client } {
  const dir = demoDir();
  saveRoles(dir, [...presetRoles(), ...custom], null);
  return { dir, c: client(dir, { users: [{ name: "admin", role: "architect" }, ...users], ...opts }) };
}

const without = (p: ProjectPermission): ProjectPermission[] => PROJECT_PERMISSIONS.filter((x) => x !== p && x !== `${p}.any`);

describe("preset roles", () => {
  const byId = (id: string) => PRESETS.find((r) => r.id === id)!;
  it("Architect holds every project permission and starts in the architect lens", () => {
    expect(byId("architect").permissions).toEqual([...PROJECT_PERMISSIONS]);
    expect(PROJECT_PERMISSIONS).toHaveLength(22);
    expect(byId("architect").defaultLens).toBe("architect");
  });
  it("Engineer is today's engineer plus `attach` (Wave 16), in the engineer lens", () => {
    expect([...byId("engineer").permissions].sort()).toEqual(
      ["open", "comment", "attach", "decision.propose", "draft.create", "draft.edit", "draft.discard", "code", "import", "bmo.run", "testing", "checklist"].sort(),
    );
    expect(byId("engineer").defaultLens).toBe("engineer");
  });
  it("Viewer is today's viewer plus `attach` (Wave 16)", () => {
    expect([...byId("viewer").permissions].sort()).toEqual(["attach", "bmo.run", "comment", "open"]);
    expect(byId("viewer").defaultLens).toBe("architect");
  });
  it("every preset that holds `comment` holds `attach` (Wave 16, owner's answer C4)", () => {
    for (const preset of PRESETS) expect(preset.permissions.includes("attach"), preset.id).toBe(preset.permissions.includes("comment"));
  });
  it("there are exactly three presets", () => {
    expect(PRESETS.map((r) => r.id)).toEqual(["architect", "engineer", "viewer"]);
  });
  it("reserved permissions are in no preset, are not project permissions, and a roles file naming one is refused", () => {
    expect([...RESERVED_PERMISSIONS].sort()).toEqual([]); // `commit` was reserved until Wave 17a, `push` until Wave 17c
    for (const r of RESERVED_PERMISSIONS) {
      for (const preset of PRESETS) expect((preset.permissions as readonly string[]).includes(r)).toBe(false);
      expect((PROJECT_PERMISSIONS as readonly string[]).includes(r)).toBe(false);
      expect((PERMISSION_INFO.map((i) => i.name) as string[]).includes(r)).toBe(false);
      expect(() => parseRoles({ roles: [{ id: "x", name: "X", permissions: ["open", r], defaultLens: "architect", cannotSee: [] }] }), r).toThrow(/later version of dP adds/);
    }
  });
  it("the presets, as engine roles, give exactly the rights the 0.6.0 roles had on the API", async () => {
    const c = client(demoDir(), { users: true });
    const eng = await c.as("engineer");
    const viewer = await c.as("viewer");
    expect((await eng.patch("/api/elements/database", { owner: "x" })).status).toBe(403); // engineers: drafts only
    expect((await eng.post("/api/drafts", { title: "d" })).status).toBe(200);
    expect((await viewer.post("/api/drafts", { title: "d" })).status).toBe(403);
    expect((await viewer.post("/api/bmo/preview", {})).status).not.toBe(403);
    expect((await eng.post("/api/import/ignore", {})).status).toBe(403);
  });
});

describe("one route per permission, from ROUTE_RULES", () => {
  // decision.propose rides on the decision routes' `edit` rule (auth.ts PROPOSE_ROUTES; tests/unit/decision-propose.test.ts).
  const NO_ROUTE_OF_THEIR_OWN = ["open", "comment.moderate", "decision.propose", "draft.edit.any", "draft.discard.any"];
  const perms = PROJECT_PERMISSIONS.filter((p) => !NO_ROUTE_OF_THEIR_OWN.includes(p));
  /** What a role that holds `p` alone needs besides: `code` on main needs `edit`; a draft right needs a draft to own. */
  const EXTRA: Partial<Record<ProjectPermission, ProjectPermission[]>> = { code: ["edit"], "draft.edit": ["draft.create"], "draft.discard": ["draft.create"] };
  /** Routes their handler refuses here whatever the role holds, so another route of the same rule is tried: a code file is
   *  never changed on main (Wave 16b), and the open types are set only from the computer that runs dp (openLocal.ts). What
   *  is made of the parts of an import needs `bmo.run` too (Wave 33b, 15b; the next test). */
  const REFUSED_HERE = new Set(["PUT /api/code/file", "PUT /api/attachments/open-types", "POST /api/bmo/conversations/:id/draft", "POST /api/bmo/conversations/:id/cards"]);
  const routeFor = (p: string) => Object.entries(ROUTE_RULES).find(([r, a]) => a === p && !REFUSED_HERE.has(r))![0];
  const fill = (rule: string, draft: string) => {
    const [method, pattern] = rule.split(" ") as [string, string];
    const url = pattern
      .replace(/\{[^}]*\}/g, "")
      .replace("/:key", "/landscape")
      .replace("/drafts/:id", `/drafts/${draft}`)
      .replace("/people/:name", "/people/nobody")
      .replace(/:\w+/g, "x");
    return { method, url };
  };

  it("every project permission but the scoped extras has a rule in ROUTE_RULES, so a new permission is covered or this fails", () => {
    for (const p of perms) expect(Object.values(ROUTE_RULES), p).toContain(p);
    for (const a of Object.values(ROUTE_RULES)) {
      expect([...PROJECT_PERMISSIONS, ...HUB_PERMISSIONS, "credentials.check", "push.accept"], a).toContain(a);
    }
  });

  for (const p of perms) {
    it(`${p}: allowed with only it, refused (403, naming \`${p}\`) without it`, async () => {
      const rule = routeFor(p);
      const { c } = project(
        [role("only", ["open", p, ...(EXTRA[p] ?? [])]), role("lacks", without(p))],
        [
          { name: "only", role: "only" },
          { name: "lacks", role: "lacks" },
        ],
      );
      const admin = await c.as("admin");
      const only = await c.as("only");
      const lacks = await c.as("lacks");
      const own = async (who: Client, title: string) => (await ok(who.post("/api/drafts", { title }))).id as string;
      const adminDraft = await own(admin, "admin draft");
      const [allowedDraft, refusedDraft] = p === "draft.edit" || p === "draft.discard" ? [await own(only, "own draft"), adminDraft] : [adminDraft, adminDraft];
      const allowed = fill(rule, allowedDraft);
      const refused = fill(rule, refusedDraft);
      // The upload's body is a file, not JSON (POST /api/attachments, Wave 16a).
      const send = (who: Client, f: { method: string; url: string }) => (rule === "POST /api/attachments" ? who.upload("a note", "note.txt") : who.req(f.method, f.url, {}));
      const a = await send(only, allowed);
      expect(a.status, `${rule} for a role holding only ${p}: ${a.text}`).not.toBe(403);
      expect(a.status).not.toBe(401);
      const r = await send(lacks, refused);
      expect(r.status, `${rule} for a role without ${p}: ${r.text}`).toBe(403);
      expect(r.json().detail).toContain(`\`${p}\``);
    });
  }

  it("what is made of the parts of an import needs the right to make it and `bmo.run`: `draft.create` for a draft, `import` for the cards of the guided import", async () => {
    const PARTS = { draft: "draft.create", cards: "import" } as const;
    for (const [what, right] of Object.entries(PARTS)) {
      const rule = `POST /api/bmo/conversations/:id/${what}`;
      expect(ROUTE_RULES[rule], rule).toBe(right);
      const { c } = project(
        [role("both", ["open", "bmo.run", right]), role("no-bmo", without("bmo.run")), role("lacks", without(right))],
        ["both", "no-bmo", "lacks"].map((name) => ({ name, role: name })),
      );
      const send = async (who: string) => (await c.as(who)).post(`/api/bmo/conversations/x/${what}`, {});
      expect((await send("both")).status, rule).toBe(404); // there is no such conversation
      for (const [who, named] of [
        ["no-bmo", "bmo.run"],
        ["lacks", right],
      ] as const) {
        const r = await send(who);
        expect(r.status, `${rule}, ${who}`).toBe(403);
        expect(r.json().detail).toContain(`\`${named}\``);
      }
    }
  });

  it("a route with no rule is refused to anyone who lacks a project permission", async () => {
    const { c } = project([role("most", without("people.manage"))], [{ name: "most", role: "most" }]);
    const most = await c.as("most");
    expect(decide(undefined, { user: { name: "m", role: "most" }, role: "most", permissions: without("people.manage"), cannotSee: [], loginRequired: true, readOnlyServer: false }, "main")).toMatch(
      /No permission rule/,
    );
    expect((await most.get("/api/state")).status).toBe(200);
  });
});

describe("refusals name the role as people see it", () => {
  const reviewer: RoleDef = { id: "sec-review", name: "Security reviewer", permissions: ["open", "comment"], defaultLens: "architect", cannotSee: [] };

  it("a missing permission names the role's name in this project, not its id", async () => {
    const { c } = project([reviewer], [{ name: "rita", role: "sec-review" }]);
    const r = await (await c.as("rita")).patch("/api/workspace", { name: "x" });
    expect(r.status).toBe(403);
    expect(r.json().detail).toBe("You need `edit` here: the Security reviewer role does not hold it.");
  });

  it("the no-rule refusal names it too, and a Who without a name falls back to the id", () => {
    const base: Who = { user: { name: "rita", role: "sec-review" }, role: "sec-review", permissions: ["open"], cannotSee: [], loginRequired: true, readOnlyServer: false };
    expect(decide(undefined, { ...base, roleName: "Security reviewer" }, "main")).toBe(
      "No permission rule covers this request, so it needs every project permission: the Security reviewer role does not hold them all.",
    );
    expect(decide("edit", base, "main")).toBe("You need `edit` here: the sec-review role does not hold it.");
  });
});

describe("import.final without edit (the Import page)", () => {
  it("the server lets a role with import.final but no edit change the ignore list, and the page offers it", async () => {
    const { c } = project([role("finisher", ["open", "import", "import.final"])], [{ name: "fin", role: "finisher" }]);
    const fin = await c.as("fin");
    const st = await ok(fin.get("/api/state"));
    expect(st.readOnly).toBe(true); // no `edit`: the version shown is read-only to them
    expect(canFinalizeImport(st)).toBe(true);
    expect((await fin.post("/api/import/ignore", { path: "docs" })).status).not.toBe(403);
    // Without import.final, or on a read-only server, the page does not offer it.
    expect(canFinalizeImport({ ...st, permissions: st.permissions.filter((p: string) => p !== "import.final") })).toBe(false);
    expect(canFinalizeImport({ ...st, readOnlyServer: true })).toBe(false);
  });

  it("the Import page names a missing permission in words, and only where people sign in", () => {
    const me = { name: "bo" } as never;
    expect(needsText({ me }, "import.final")).toBe(" That needs the permission “Finalize or reopen an import level; change what the import ignores”.");
    expect(needsText({ me }, "import")).toMatch(/“Scan code, .*”\.$/);
    expect(needsText({ me: null }, "import.final")).toBe("");
    for (const p of PERMISSION_INFO.filter((x) => x.name.includes("."))) expect(needsText({ me }, p.name), p.name).not.toContain(p.name);
  });
});

describe("no access", () => {
  it("a role without `open`, and a role the project does not define, are refused everything, reading included", async () => {
    const { c } = project(
      [role("blind", ["comment"])],
      [
        { name: "blind", role: "blind" },
        { name: "ghost", role: "undefined-role" },
      ],
    );
    for (const name of ["blind", "ghost"]) {
      const who = await c.as(name);
      expect((await who.get("/api/state")).status, name).toBe(403);
      expect((await who.post("/api/comments", { kind: "comment", target: { type: "diagram", id: "landscape" }, text: "x" })).status, name).toBe(403);
    }
  });
});

describe("draft rules", () => {
  const drafter = role("drafter", ["open", "draft.create", "draft.edit", "draft.discard"]);
  const anyone = role("anyone", ["open", "draft.create", "draft.edit.any", "draft.discard.any"]);
  const setup = () =>
    project(
      [drafter, anyone],
      [
        { name: "alice", role: "drafter" },
        { name: "bob", role: "drafter" },
        { name: "carol", role: "anyone" },
      ],
    );
  const edit = (c: Client) => c.patch("/api/elements/database", { owner: "someone" });

  it("draft.edit changes one's own draft, not another's; draft.edit.any changes anyone's", async () => {
    const { c } = setup();
    const [alice, bob, carol] = [await c.as("alice"), await c.as("bob"), await c.as("carol")];
    const { id } = await ok(alice.post("/api/drafts", { title: "Alice's" }));
    expect((await alice.patch(`/api/drafts/${id}`, { title: "t" })).status).toBe(200);
    const r = await bob.patch(`/api/drafts/${id}`, { title: "t" });
    expect(r.status).toBe(403);
    expect(r.json().detail).toContain("`draft.edit.any`");
    expect((await carol.patch(`/api/drafts/${id}`, { title: "t" })).status).toBe(200);
  });

  it("draft.discard discards one's own draft, not another's; draft.discard.any discards anyone's", async () => {
    const { c } = setup();
    const [alice, bob, carol] = [await c.as("alice"), await c.as("bob"), await c.as("carol")];
    const a = (await ok(alice.post("/api/drafts", { title: "A" }))).id;
    const b = (await ok(alice.post("/api/drafts", { title: "B" }))).id;
    const r = await bob.delete(`/api/drafts/${a}`);
    expect(r.status).toBe(403);
    expect(r.json().detail).toContain("`draft.discard.any`");
    expect((await alice.delete(`/api/drafts/${a}`)).status).toBe(200);
    expect((await carol.delete(`/api/drafts/${b}`)).status).toBe(200);
  });

  it("edit inside a draft follows the draft right for that draft, not `edit`", async () => {
    const { c } = setup();
    const [alice, bob, carol] = [await c.as("alice"), await c.as("bob"), await c.as("carol")];
    const { id } = await ok(alice.post("/api/drafts", { title: "A" }));
    expect((await edit(alice.at(`draft:${id}`))).status).toBe(200);
    expect((await edit(bob.at(`draft:${id}`))).status).toBe(403);
    expect((await edit(carol.at(`draft:${id}`))).status).toBe(200);
  });

  it("a role with `edit` but no draft right cannot edit a draft, and a role with the draft right but no `edit` cannot edit main", async () => {
    const { c } = project([role("editor", ["open", "edit", "draft.create"])], [{ name: "ed", role: "editor" }]);
    const ed = await c.as("ed");
    const { id } = await ok(ed.post("/api/drafts", { title: "mine" }));
    const r = await edit(ed.at(`draft:${id}`));
    expect(r.status).toBe(403);
    expect(r.json().detail).toContain("`draft.edit`");
    expect((await edit(ed)).status).toBe(200);

    const d = setup();
    const alice = await d.c.as("alice");
    const r2 = await edit(alice);
    expect(r2.status).toBe(403);
    expect(r2.json().detail).toContain("`edit`");
  });

  it("code inside a draft needs `code` and the draft right; on main `code` and `edit` are asked first, then main refuses every code change", async () => {
    const codeFile = { path: "src/x.txt", content: "hi", mtime: null };
    const { c } = project(
      [
        role("coder", ["open", "draft.create", "draft.edit", "code"]),
        role("nodraft", ["open", "draft.create", "code"]),
        role("nocode", ["open", "draft.create", "draft.edit", "edit"]),
        role("codeonly", ["open", "code"]),
        role("codeedit", ["open", "code", "edit"]),
      ],
      ["coder", "nodraft", "nocode", "codeonly", "codeedit"].map((n) => ({ name: n, role: n })),
    );
    const put = (who: Client) => who.put("/api/code/file", codeFile);
    for (const [name, ok_] of [
      ["coder", true],
      ["nodraft", false],
      ["nocode", false],
    ] as const) {
      const who = await c.as(name);
      const { id } = await ok(who.post("/api/drafts", { title: name }));
      const r = await put(who.at(`draft:${id}`));
      expect(r.status === 403, `${name}: ${r.text}`).toBe(!ok_);
    }
    const nocode = await put((await c.as("nocode")).at("main"));
    expect(nocode.json().detail).toContain("`code`");
    const codeonly = await put(await c.as("codeonly"));
    expect(codeonly.status).toBe(403);
    expect(codeonly.json().detail).toContain("`edit`");
    // Wave 16b: holding both no longer changes a code file on main; the route says to plan it in a draft.
    const codeedit = await put(await c.as("codeedit"));
    expect(codeedit.status).toBe(403);
    expect(codeedit.json().detail).toBe(CODE_ON_MAIN);
  });
});

describe("comment rules", () => {
  const setup = () =>
    project(
      [role("commenter", ["open", "comment"]), role("moderator", ["open", "comment", "comment.moderate"]), role("mute", ["open"])],
      [
        { name: "alice", role: "commenter" },
        { name: "bob", role: "commenter" },
        { name: "mod", role: "moderator" },
        { name: "mute", role: "mute" },
      ],
    );
  const add = async (who: Client) => (await ok(who.post("/api/comments", { kind: "comment", target: { type: "diagram", id: "landscape" }, text: "hello" }))).id as string;

  it("`comment` adds, and changes and deletes one's own; another person's only with comment.moderate", async () => {
    const { c } = setup();
    const [alice, bob, mod, mute] = [await c.as("alice"), await c.as("bob"), await c.as("mod"), await c.as("mute")];
    expect((await mute.post("/api/comments", { kind: "comment", target: { type: "diagram", id: "landscape" }, text: "x" })).status).toBe(403);
    const id = await add(alice);
    expect((await alice.patch(`/api/comments/${id}`, { text: "edited" })).status).toBe(200);
    const r = await bob.patch(`/api/comments/${id}`, { text: "hijack" });
    expect(r.status).toBe(403);
    expect(r.json().detail).toContain("`comment.moderate`");
    expect((await bob.delete(`/api/comments/${id}`)).status).toBe(403);
    expect((await mod.patch(`/api/comments/${id}`, { text: "moderated" })).status).toBe(200);
    expect((await mod.delete(`/api/comments/${id}`)).status).toBe(200);
    const mine = await add(bob);
    expect((await bob.delete(`/api/comments/${mine}`)).status).toBe(200);
  });
});

describe("fixed rules", () => {
  it("sign-in off: every permission", async () => {
    const st = await ok(client(demoDir()).get("/api/state"));
    expect(st.permissions).toEqual(PERMISSION_INFO.map((i) => i.name));
    expect(st.permissions).toHaveLength(25);
    expect(st.loginRequired).toBe(false);
    expect(st.readOnlyServer).toBe(false);
  });

  it("--read-only: only open and bmo.run, whatever the role, and the state says so", async () => {
    const off = await ok(client(demoDir(), { readOnly: true }).get("/api/state"));
    expect(off.permissions).toEqual(["open", "bmo.run"]);
    expect(off.readOnlyServer).toBe(true);
    const c = client(demoDir(), { users: true, readOnly: true });
    for (const name of ["architect", "engineer", "viewer"]) {
      const who = await c.as(name);
      const st = await ok(who.get("/api/state"));
      expect(st.permissions, name).toEqual(["open", "bmo.run"]);
      expect(st.readOnlyServer).toBe(true);
    }
    const arch = await c.as("architect");
    const r = await arch.patch("/api/elements/database", { owner: "x" });
    expect(r.status).toBe(403);
    expect(r.json().detail).toBe(READ_ONLY_SERVER);
    expect(decide("comment", { user: null, role: "architect", cannotSee: [], loginRequired: false, readOnlyServer: true }, "main")).toBe(READ_ONLY_SERVER);
    expect(decide("bmo.run", { user: null, role: "architect", cannotSee: [], loginRequired: false, readOnlyServer: true }, "main")).toBeNull();
  });

  it("a read-only server leaves a role without bmo.run with only open", async () => {
    const { c } = project([role("plain", ["open", "comment"])], [{ name: "plain", role: "plain" }], { readOnly: true });
    const st = await ok((await c.as("plain")).get("/api/state"));
    expect(st.permissions).toEqual(["open"]);
  });

  it("a git version (ref:) refuses edit and code for every role, and the state's can-flags are off", () => {
    for (const perms of [PROJECT_PERMISSIONS, ["open", "edit", "code", "draft.edit.any"] as const]) {
      const who: Who = { user: { name: "p", role: "r" }, role: "r", permissions: perms, hub: [], cannotSee: [], loginRequired: true, readOnlyServer: false };
      expect(decide("edit", who, "ref:HEAD")).toBe(READ_ONLY_VERSION);
      expect(decide("code", who, "ref:main")).toBe(READ_ONLY_VERSION);
      expect(decide("open", who, "ref:HEAD")).toBeNull();
      const can = permissions(who, "ref:HEAD");
      expect(can.editThis).toBe(false);
      expect(can.openLocal).toBe(false);
      expect(can.discardDraft).toBe(false);
    }
  });
});

describe("default lens from the role", () => {
  const lensOf = async (defaultLens: string) => {
    const { c } = project([role("lensed", ["open"], defaultLens)], [{ name: "lensed", role: "lensed" }]);
    return (await ok((await c.as("lensed")).get("/api/state"))).defaultLens;
  };
  it("starts in the role's lens", async () => {
    expect(await lensOf("engineer")).toBe("engineer");
    expect(await lensOf("architect")).toBe("architect");
    expect(await lensOf("devops")).toBe("devops");
  });
  it("a lens the project lacks (or the removed Overview) falls back to architect", async () => {
    expect(await lensOf("field-work")).toBe("architect");
    expect(await lensOf("overview")).toBe("architect");
  });
  it("the presets start in their own lens", async () => {
    const c = client(demoDir(), { users: true });
    expect((await ok((await c.as("engineer")).get("/api/state"))).defaultLens).toBe("engineer");
    expect((await ok((await c.as("viewer")).get("/api/state"))).defaultLens).toBe("architect");
  });
  it("defaultLensFor: null when sign-in is off", () => {
    expect(defaultLensFor({ user: null, role: "architect", cannotSee: [], loginRequired: false, readOnlyServer: false })).toBeNull();
    expect(defaultLensFor({ user: { name: "a", role: "r" }, role: "r", defaultLens: "engineer", cannotSee: [], loginRequired: true, readOnlyServer: false })).toBe("engineer");
  });
});

describe("AppState.permissions", () => {
  it("lists exactly the permissions held, in the page's order", async () => {
    const { dir, c } = project([role("some", ["code", "open", "comment.moderate", "draft.edit"])], [{ name: "some", role: "some" }]);
    const st = await ok((await c.as("some")).get("/api/state"));
    expect(st.permissions).toEqual(["open", "comment.moderate", "draft.edit", "code"]);
    changeUser(usersPath(dir), "some", { hub: ["credentials"] });
    const st2 = await ok((await c.as("some")).get("/api/state"));
    expect(st2.permissions).toEqual(["open", "comment.moderate", "draft.edit", "code", "credentials"]);
    expect(heldPermissions({ user: null, role: "x", permissions: ["open"], hub: ["hub.admin"], cannotSee: [], loginRequired: true, readOnlyServer: false })).toEqual(["open", "hub.admin"]);
  });

  it("the presets list their bundles", async () => {
    const c = client(demoDir(), { users: true });
    expect((await ok((await c.as("viewer")).get("/api/state"))).permissions).toEqual(["open", "comment", "attach", "bmo.run"]);
    expect((await ok((await c.as("architect")).get("/api/state"))).permissions).toEqual(PERMISSION_INFO.map((i) => i.name));
  });

  it("the state never includes a hash or a password", async () => {
    const dir = demoDir();
    const c = client(dir, { users: true });
    for (const name of ["architect", "viewer"]) {
      const r = await (await c.as(name)).get("/api/state");
      expect(r.text).not.toMatch(/scrypt\$/);
      expect(r.text).not.toMatch(/"(password|hash|passwordHash)"\s*:/);
      expect(Object.keys(r.json().me).sort()).not.toContain("password");
    }
  });

  it("a hub permission is a person's own: a person without `credentials` is refused the credentials routes, naming it", async () => {
    const c = client(demoDir(), { users: true });
    const eng = await c.as("engineer");
    for (const [method, url, perm] of [
      ["POST", "/api/credentials", "credentials"],
      ["PUT", "/api/bmo/settings", "bmo.settings"],
      ["POST", "/api/people", "hub.admin"],
    ] as const) {
      const r = await eng.req(method, url, {});
      expect(r.status, url).toBe(403);
      expect(r.json().detail).toContain(`\`${perm}\``);
    }
  });
});
