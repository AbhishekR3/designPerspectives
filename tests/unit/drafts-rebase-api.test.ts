/** The two routes that update a draft from main: what they answer, what they refuse in a body, and who may use them. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import type { RebaseChoice, RebasePreview, RebaseSide } from "../../src/shared/types.js";
import { client, Client, demoDir, ok, writeTestUsers } from "./helpers.js";

const ROUTES = ["rebase-preview", "rebase"] as const;
const url = (id: string, route: (typeof ROUTES)[number]) => `/api/drafts/${id}/${route}`;

/** Every file under `dir` with its bytes. */
function filesOf(dir: string, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) Object.assign(out, { [`${prefix}${e.name}/`]: "" }, filesOf(path.join(dir, e.name), `${prefix}${e.name}/`));
    else out[`${prefix}${e.name}`] = fs.readFileSync(path.join(dir, e.name), "base64");
  }
  return out;
}
const draftFiles = (dir: string, id: string) => filesOf(path.join(dir, "architecture", "drafts", id));

const describeAs = async (c: Client, id: string, description: string) => void (await ok(c.patch(`/api/elements/${id}`, { description })));

/** A draft that changed the database; main then changed the web application (no conflict) or the database too (`clash`). */
async function behind(clash: boolean, c?: Client, dir = demoDir()) {
  const who = c ?? client(dir);
  const { id } = await ok(who.post("/api/drafts", { title: "Plan" }));
  await describeAs(who.at(`draft:${id}`), "database", "The draft's words");
  await describeAs(who, clash ? "database" : "web-application", "Main's words");
  return { dir, c: who, id: id as string };
}

const preview = async (c: Client, id: string, choices?: RebaseChoice[]): Promise<RebasePreview> => ok(c.post(url(id, "rebase-preview"), choices ? { choices } : {}));
const chosen = (p: RebasePreview, take: RebaseSide): RebaseChoice[] => p.rows.map((r) => ({ key: r.key, take, of: r.of }));
const description = async (c: Client, id: string) => (await ok(c.get("/api/state"))).elements.find((e: { id: string }) => e.id === id).description as string;

describe("update a draft from main", () => {
  it("previews without writing anything", async () => {
    const { dir, c, id } = await behind(true);
    const before = draftFiles(dir, id);
    const open = await preview(c, id);
    expect(open).toMatchObject({ open: 1, changes: null, rows: [{ key: "el:database", taken: null, open: true }] });
    const decided = await preview(c, id, chosen(open, "main"));
    expect(decided).toMatchObject({ open: 0, rows: [{ taken: "main" }] });
    expect((await ok(c.post(url(id, "rebase-preview")))).open).toBe(1); // no body: no choices
    expect(draftFiles(dir, id)).toEqual(before);
  });

  it("updates a draft without conflicts, as one step the draft can undo", async () => {
    const { c, id } = await behind(false);
    const d = c.at(`draft:${id}`);
    expect(await ok(c.post(url(id, "rebase"), {}))).toEqual({ ok: true, renumbered: [], renamed: [] });
    expect(await description(d, "web-application")).toBe("Main's words");
    expect(await description(d, "database")).toBe("The draft's words");
    expect((await preview(c, id)).behind).toBe(0);
    const again = await c.post(url(id, "rebase"), {});
    expect(again.status).toBe(422);
    expect(again.json().detail).toContain("nothing to update");
    await ok(d.post("/api/undo"));
    expect((await preview(c, id)).behind).toBe(1);
  });

  it("answers 409 with the rows and writes nothing while something is open, then updates with the choice", async () => {
    const { dir, c, id } = await behind(true);
    const before = draftFiles(dir, id);
    const r = await c.post(url(id, "rebase"), {});
    expect(r.status).toBe(409);
    const answer = r.json();
    expect(answer.detail).toContain("cannot be updated from main yet");
    expect(answer.conflicts).toMatchObject([{ key: "el:database" }]);
    expect(answer.rebase).toEqual(await preview(c, id));
    expect(draftFiles(dir, id)).toEqual(before);
    await ok(c.post(url(id, "rebase"), { choices: chosen(answer.rebase, "draft") }));
    expect(await description(c.at(`draft:${id}`), "database")).toBe("The draft's words");
    expect((await preview(c, id)).behind).toBe(0);
  });

  it("does not use a choice made on a row that has changed since", async () => {
    const { dir, c, id } = await behind(true);
    const choices = chosen(await preview(c, id), "draft");
    await describeAs(c, "database", "Main's newer words");
    const before = draftFiles(dir, id);
    const stale = await preview(c, id, choices);
    expect(stale.open).toBe(1);
    expect(stale.rows[0]).toMatchObject({ taken: null, problem: expect.stringContaining("changed since") });
    const r = await c.post(url(id, "rebase"), { choices });
    expect(r.status).toBe(409);
    expect(r.json().rebase.rows[0].problem).toContain("changed since");
    expect(draftFiles(dir, id)).toEqual(before);
  });

  it("refuses a body that is not a list of choices, and writes nothing", async () => {
    const { dir, c, id } = await behind(true);
    const good = chosen(await preview(c, id), "draft")[0]!;
    const before = draftFiles(dir, id);
    const bad: [unknown, string][] = [
      [[], 'only "choices"'],
      ["choices", 'only "choices"'],
      [{ choices: [], code: true }, 'only "choices"'],
      [{ choices: null }, "must be a list"],
      [{ choices: {} }, "must be a list"],
      [{ choices: Array.from({ length: 5001 }, () => good) }, "at most 5000"],
      [{ choices: ["el:database"] }, "choices[0] must be an object"],
      [{ choices: [{ ...good, note: "x" }] }, 'only "key", "take" and "of"'],
      [{ choices: [{ take: good.take, of: good.of }] }, "choices[0].key"],
      [{ choices: [{ ...good, key: 1 }] }, "choices[0].key"],
      [{ choices: [{ ...good, key: "" }] }, "choices[0].key"],
      [{ choices: [{ ...good, key: "k".repeat(2001) }] }, "choices[0].key"],
      [{ choices: [{ ...good, take: "theirs" }] }, "choices[0].take"],
      [{ choices: [{ key: good.key, of: good.of }] }, "choices[0].take"],
      [{ choices: [{ ...good, of: 1 }] }, "choices[0].of"],
      [{ choices: [{ ...good, of: "a".repeat(41) }] }, "choices[0].of"],
      [{ choices: [good, { ...good, take: "main" }] }, "more than one choice"],
      [{ choices: [{ ...good, key: "el:mobile-app" }] }, "nothing to choose"],
    ];
    for (const route of ROUTES) {
      for (const [sent, says] of bad) {
        const r = await c.post(url(id, route), sent);
        expect(r.status, `${route} ${says}`).toBe(422);
        expect(r.json().detail, route).toContain(says);
      }
    }
    expect(draftFiles(dir, id)).toEqual(before);
  });

  it("answers 404 for a draft that does not exist or an ID that is none", async () => {
    const c = client();
    for (const route of ROUTES) {
      for (const id of ["nothing-here", "No%20such", "..%2F.."]) expect((await c.post(url(id, route), {})).status, `${route} ${id}`).toBe(404);
    }
  });

  it("is refused on a read-only server, both routes", async () => {
    const { dir, id } = await behind(false);
    const before = draftFiles(dir, id);
    const c = client(dir, { readOnly: true });
    for (const route of ROUTES) expect((await c.post(url(id, route), {})).status, route).toBe(403);
    expect(draftFiles(dir, id)).toEqual(before);
  });
});

describe("who may update a draft from main", () => {
  const role = (id: string, permissions: ProjectPermission[]): RoleDef => ({ id, name: id, permissions, defaultLens: "architect", cannotSee: [] });

  /** A draft of `alice`'s that main has moved past, with sign-in on. */
  async function signedIn() {
    const dir = demoDir();
    saveRoles(
      dir,
      [
        ...presetRoles(),
        role("own", ["open", "draft.create", "draft.edit"]),
        role("any", ["open", "draft.edit.any"]),
        role("neither", ["open", "draft.create", "draft.discard.any", "draft.apply", "edit"]),
      ],
      null,
    );
    const users = [
      { name: "admin", role: "architect" },
      { name: "alice", role: "own" },
      { name: "bob", role: "own" },
      { name: "carol", role: "any" },
      { name: "dave", role: "neither" },
    ];
    writeTestUsers(dir, users);
    const c = client(dir);
    const [admin, alice] = [await c.as("admin"), await c.as("alice")];
    const { id } = await ok(alice.post("/api/drafts", { title: "Alice's" }));
    await describeAs(admin, "web-application", "Main's words");
    return { dir, c, alice, id: id as string };
  }

  /** Both routes refuse `who` with 403 naming `permission`, and nothing is written. */
  async function refused(dir: string, id: string, who: Client, permission: string) {
    const before = draftFiles(dir, id);
    for (const route of ROUTES) {
      const r = await who.post(url(id, route), {});
      expect(r.status, route).toBe(403);
      expect(r.json().detail, route).toContain(`\`${permission}\``);
    }
    expect(draftFiles(dir, id)).toEqual(before);
  }

  it("`draft.edit` covers one's own draft only", async () => {
    const { dir, c, alice, id } = await signedIn();
    await refused(dir, id, await c.as("bob"), "draft.edit.any");
    await refused(dir, id, await c.as("dave"), "draft.edit");
    for (const route of ROUTES) await ok(alice.post(url(id, route), {}));
  });

  it("`draft.edit.any` covers another person's draft, and the change is recorded in the draft", async () => {
    const { dir, c, id } = await signedIn();
    const carol = await c.as("carol");
    for (const route of ROUTES) await ok(carol.post(url(id, route), {}));
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "architecture", "drafts", id, "draft.json"), "utf-8"));
    expect(meta.changed.by).toBe("carol");
  });

  it("a draft without an author needs `draft.edit.any`", async () => {
    const { dir, c, id } = await signedIn();
    const file = path.join(dir, "architecture", "drafts", id, "draft.json");
    const { author: _, ...meta } = JSON.parse(fs.readFileSync(file, "utf-8"));
    fs.writeFileSync(file, JSON.stringify(meta));
    await refused(dir, id, await c.as("alice"), "draft.edit.any");
    for (const route of ROUTES) await ok((await c.as("carol")).post(url(id, route), {}));
  });
});
