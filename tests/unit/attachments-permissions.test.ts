/** Wave 16a who may attach: `attach` for the upload and for adding a stored file, the right to change the target as well (edit on main, draft.edit in one's own draft), a local path needing only the target's right, removing a file needing edit on main whatever version is shown, a comment's files changeable by its author or a holder of comment.moderate, and a rule for every new changing route. */
import { describe, expect, it } from "vitest";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import { ROUTE_RULES } from "../../src/server/auth.js";
import { client, demoDir, ok, type Client, type TestUser } from "./helpers.js";
import { ageStoredFiles, PNG } from "./attachmentFiles.js";

const role = (id: string, perms: readonly ProjectPermission[]): RoleDef => ({ id, name: id, permissions: [...perms], defaultLens: "architect", cannotSee: [] });

const ROLES = {
  commenter: role("commenter", ["open", "comment", "attach"]),
  noattach: role("noattach", ["open", "comment", "edit"]),
  editor: role("editor", ["open", "edit", "attach"]),
  drafter: role("drafter", ["open", "draft.create", "draft.edit", "attach"]),
  drafternoattach: role("drafternoattach", ["open", "draft.create", "draft.edit"]),
  moderator: role("moderator", ["open", "comment", "comment.moderate", "attach"]),
};

/** A project with sign-in on: one person per role above (named after it), a second commenter, and a store with one PNG already in it (stored by `admin`). */
async function setup(): Promise<{ c: Client; as: (n: string) => Promise<Client>; hash: string; dir: string }> {
  const dir = demoDir();
  saveRoles(dir, [...presetRoles(), ...Object.values(ROLES)], null);
  const users: TestUser[] = [{ name: "admin", role: "architect" }, ...Object.keys(ROLES).map((r) => ({ name: r, role: r })), { name: "commenter2", role: "commenter" }];
  const c = client(dir, { users });
  const hash = (await ok((await c.as("admin")).upload(PNG, "board.png"))).hash as string;
  return { c, as: (n) => c.as(n), hash, dir };
}
const file = (hash: string) => ({ add: [{ hash, name: "board.png" }] });
const note = (extra: object = {}) => ({ kind: "comment", target: { type: "element", id: "atm" }, text: "photo", ...extra });

describe("the upload", () => {
  it("a person without `attach` is refused, and one with it is not; the store is the project's whatever version the request shows", async () => {
    const { as } = await setup();
    const no = await (await as("noattach")).upload("x", "a.txt");
    expect(no.status).toBe(403);
    expect(no.text).toContain("attach");
    for (const who of ["commenter", "editor", "drafter", "moderator"]) expect((await (await as(who)).upload(`x ${who}`, `${who}.txt`)).status, who).toBe(200);
    // Not signed in at all: refused (sign-in is on).
    const { c } = await setup();
    expect((await c.upload("x", "a.txt")).status).toBe(401);
  });

  it("attach alone changes nothing in the model", async () => {
    const { as, hash } = await setup();
    const p = await as("commenter");
    expect((await p.post("/api/elements/atm/attachments", file(hash))).status).toBe(403);
    expect((await p.post("/api/relationships/x/attachments", file(hash))).status).toBe(403);
    expect((await p.post("/api/diagrams/landscape/attachments", file(hash))).status).toBe(403);
  });
});

describe("a comment", () => {
  it("`attach` and `comment` attach a stored file to a comment and to a reply, but not to a decision, a note or an element", async () => {
    const { as, hash } = await setup();
    const p = await as("commenter");
    const t = await ok(p.post("/api/comments", note({ attachments: file(hash) })));
    expect(t.attachments).toEqual([expect.objectContaining({ hash, by: "commenter" })]);
    const r = await ok(p.post(`/api/comments/${t.id}/replies`, { text: "and here", attachments: file(hash) }));
    expect(r.replies[0].attachments).toHaveLength(1);
    expect((await p.post("/api/decisions", { title: "Use a queue", attachments: file(hash) })).status).toBe(403);
    expect((await p.put("/api/decisions/0001", { attachments: file(hash) })).status).toBe(403);
    expect((await p.patch("/api/elements/atm", { notes: `![x](attachment:${hash})` })).status).toBe(403);
    expect((await p.post("/api/elements/atm/attachments", file(hash))).status).toBe(403);
  });

  it("without `attach`, adding a stored file is refused, while a `{local}` entry needs only the right to comment", async () => {
    const { as, hash } = await setup();
    const p = await as("noattach");
    const stored = await p.post("/api/comments", note({ attachments: file(hash) }));
    expect(stored.status).toBe(403);
    expect(stored.text).toContain("attach");
    const local = await ok(p.post("/api/comments", note({ attachments: { add: [{ local: "~/specs/a.pdf" }] } })));
    expect(local.attachments).toEqual([expect.objectContaining({ local: "~/specs/a.pdf", by: "noattach" })]);
    // The same person can take a file off their own comment (no `attach` needed), whatever it was.
    const gone = await ok(p.patch(`/api/comments/${local.id}`, { attachments: { remove: ["~/specs/a.pdf"] } }));
    expect(gone.attachments).toBeUndefined();
  });

  it("changing a comment's files needs its author or `comment.moderate`", async () => {
    const { as, hash } = await setup();
    const author = await as("commenter");
    const t = await ok(author.post("/api/comments", note({ attachments: file(hash) })));
    const other = await (await as("commenter2")).patch(`/api/comments/${t.id}`, { attachments: { remove: [hash] } });
    expect(other.status).toBe(403);
    const otherAdd = await (await as("commenter2")).patch(`/api/comments/${t.id}`, { attachments: { add: [{ local: "~/x.pdf" }] } });
    expect(otherAdd.status).toBe(403);
    expect((await ok((await as("moderator")).patch(`/api/comments/${t.id}`, { attachments: { remove: [hash] } }))).attachments).toBeUndefined();
    const again = await ok(author.patch(`/api/comments/${t.id}`, { attachments: file(hash) }));
    expect(again.attachments).toHaveLength(1);
    expect((await ok(author.patch(`/api/comments/${t.id}`, { attachments: { remove: [hash] } }))).attachments).toBeUndefined();
  });
});

describe("the model, on main", () => {
  it("`edit` and `attach` attach to an element, a relationship, a diagram, a decision and a note", async () => {
    const { as, hash } = await setup();
    const p = await as("editor");
    expect((await ok(p.post("/api/elements/atm/attachments", file(hash)))).attachments).toHaveLength(1);
    const rel = (await ok(p.get("/api/state"))).relationships[0].id;
    expect((await ok(p.post(`/api/relationships/${rel}/attachments`, file(hash)))).attachments).toHaveLength(1);
    expect((await ok(p.post("/api/diagrams/landscape/attachments", file(hash)))).attachments).toHaveLength(1);
    await ok(p.put("/api/decisions/0001", { attachments: file(hash) }));
    await ok(p.patch("/api/elements/database", { notes: `see ![x](attachment:${hash})` }));
  });

  it("`edit` without `attach` may attach a local path and take a file off, but not add a stored file", async () => {
    const { as, hash } = await setup();
    const p = await as("noattach"); // open, comment, edit
    expect((await p.post("/api/elements/atm/attachments", file(hash))).status).toBe(403);
    expect((await ok(p.post("/api/elements/atm/attachments", { add: [{ local: "~/a/b.pdf" }] }))).attachments).toHaveLength(1);
    expect((await ok(p.post("/api/elements/atm/attachments", { remove: ["~/a/b.pdf"] }))).attachments).toEqual([]);
    expect((await p.post("/api/decisions", { title: "Another", attachments: file(hash) })).status).toBe(403);
  });
});

describe("a draft", () => {
  it("`draft.edit` and `attach` attach inside one's own draft, and not on main", async () => {
    const { as, hash } = await setup();
    const p = await as("drafter");
    const { id } = await ok(p.post("/api/drafts", { title: "Photos" }));
    const inDraft = p.at(`draft:${id}`);
    expect((await ok(inDraft.post("/api/elements/atm/attachments", file(hash)))).attachments).toHaveLength(1);
    expect((await p.post("/api/elements/atm/attachments", file(hash))).status).toBe(403);
    // Another person without draft.edit.any cannot edit it.
    expect((await (await as("commenter")).at(`draft:${id}`).post("/api/elements/atm/attachments", file(hash))).status).toBe(403);
  });

  it("`draft.edit` without `attach`: a local path in the draft, not a stored file", async () => {
    const { as, hash } = await setup();
    const p = await as("drafternoattach");
    const { id } = await ok(p.post("/api/drafts", { title: "Photos" }));
    const inDraft = p.at(`draft:${id}`);
    const refused = await inDraft.post("/api/elements/atm/attachments", file(hash));
    expect(refused.status).toBe(403);
    expect(refused.text).toContain("attach");
    expect((await ok(inDraft.post("/api/elements/atm/attachments", { add: [{ local: "~/a.pdf" }] }))).attachments).toHaveLength(1);
  });

  it("a person who may edit only their own draft cannot attach to another person's draft", async () => {
    const { as, hash, c } = await setup();
    const { id } = await ok((await as("admin")).post("/api/drafts", { title: "Theirs" }));
    expect((await (await as("drafter")).at(`draft:${id}`).post("/api/elements/atm/attachments", file(hash))).status).toBe(403);
    expect(c).toBeTruthy();
  });
});

describe("removing files", () => {
  it("needs `edit` on main whatever version the request shows", async () => {
    const { as, hash, dir } = await setup();
    ageStoredFiles(dir); // past the day of grace a file just uploaded has, so remove-unused may remove it
    const { id } = await ok((await as("drafter")).post("/api/drafts", { title: "D" }));
    // `draft.edit` is not `edit`: not even with a draft shown, not on the store as a whole either.
    const drafter = await as("drafter");
    expect((await drafter.at(`draft:${id}`).delete(`/api/attachments/${hash}`)).status).toBe(403);
    expect((await drafter.delete(`/api/attachments/${hash}`)).status).toBe(403);
    expect((await drafter.at(`draft:${id}`).post("/api/attachments/remove-unused")).status).toBe(403);
    expect((await (await as("commenter")).delete(`/api/attachments/${hash}`)).status).toBe(403);
    // `edit` is enough, with a draft shown too (the store is the project's).
    const editor = await as("editor");
    expect((await editor.at(`draft:${id}`).post("/api/attachments/remove-unused")).status).toBe(200);
    expect((await editor.get(`/api/attachments/${hash}`)).status).toBe(404);
  });

  it("a file something refers to is never removed, by hand or by remove-unused", async () => {
    const { as, hash, dir } = await setup();
    ageStoredFiles(dir); // old enough to be removed if nothing referred to it
    const editor = await as("editor");
    await ok(editor.post("/api/elements/atm/attachments", file(hash)));
    expect((await editor.delete(`/api/attachments/${hash}`)).status).toBe(422);
    expect((await ok(editor.post("/api/attachments/remove-unused"))).removed).toEqual([]);
    expect((await editor.get(`/api/attachments/${hash}`)).status).toBe(200);
  });
});

describe("every changing route has a rule", () => {
  it("each non-GET attachment route is in ROUTE_RULES, and the upload needs `attach`", async () => {
    const c = client(demoDir());
    const routes = c.app.routes.filter((r) => r.method !== "GET" && r.method !== "ALL" && (/attachments/.test(r.path) || r.path === "/api/attachments"));
    expect(routes.length).toBeGreaterThanOrEqual(6);
    for (const r of routes) expect(ROUTE_RULES, `${r.method} ${r.path}`).toHaveProperty([`${r.method} ${r.path}`]);
    expect(ROUTE_RULES["POST /api/attachments"]).toBe("attach");
    expect(ROUTE_RULES["DELETE /api/attachments/:hash"]).toBe("edit");
    expect(ROUTE_RULES["POST /api/attachments/remove-unused"]).toBe("edit");
  });

  it("no changing route of the whole app is without a rule", () => {
    const c = client(demoDir());
    const missing = c.app.routes
      .filter((r) => !["GET", "ALL", "OPTIONS"].includes(r.method) && r.path.startsWith("/api/") && !(`${r.method} ${r.path}` in ROUTE_RULES))
      .map((r) => `${r.method} ${r.path}`);
    expect(missing).toEqual([]);
  });
});
