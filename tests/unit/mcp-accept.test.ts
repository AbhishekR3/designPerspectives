/** The OK a project needs on this computer before a coding agent may ask about it (Wave 36, PRO-12): what it rests on, that one identity's OK serves no other, when it no longer holds, a record that cannot be used, and a project whose files go. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { keyDir } from "../../src/core/credentials.js";
import { acceptMcp, forgetMcp, listMcp, mcpAccepted, mcpWanted, revokeMcp, type McpWanted } from "../../src/core/mcpAccept.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { initProject } from "../../src/core/project.js";
import { createHubApp, initHub } from "../../src/server/hub.js";
import type { RoleDef } from "../../src/shared/permissions.js";
import { Client, ok, tmpDir } from "./helpers.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});

const AT = "2026-12-29T10:00:00.000Z";
const now = (): Date => new Date(AT);
const record = (): string => path.join(keyDir(), "mcp-accepted.json");
const stored = (): Record<string, any[]> => JSON.parse(fs.readFileSync(record(), "utf-8")).accepted;
const folder = (...parts: string[]): string => {
  const dir = path.join(fs.realpathSync(tmpDir()), ...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

const WRITER: RoleDef = { id: "writer", name: "Writer", permissions: ["open", "draft.create", "draft.edit"], defaultLens: "architect", cannotSee: ["Access: Secret"] };
const at = (dir: string, change: Partial<{ role: RoleDef; usersFile: string; code: string | null }> = {}) => ({ role: WRITER, usersFile: path.join(dir, ".dp", "users.json"), code: dir, ...change });
/** What each kind of agent asks for in the project `dir`. */
const reader = (dir: string, change = {}): McpWanted => mcpWanted({ reader: true }, at(dir, change));
const writer = (dir: string, change = {}): McpWanted => mcpWanted({ as: "Writer" }, at(dir, change));
const ann = (dir: string, change = {}): McpWanted => mcpWanted({ user: "ann" }, at(dir, change));

describe("what an OK rests on", () => {
  it("holds the code folder for an agent that only reads, the role's definition too for a role, and the folder of the users file too for a person", () => {
    const [dir, code] = [folder("shop"), folder("code")];
    expect(reader(dir, { code })).toEqual({ who: "reader", code });
    const role = writer(dir, { code });
    expect(role).toEqual({ who: "role", name: "writer", role: expect.stringMatching(/^[0-9a-f]{64}$/), code });
    const users = folder("users");
    expect(ann(dir, { code: null, usersFile: path.join(users, "users.json") })).toEqual({ ...role, who: "user", name: "ann", users, code: null });
  });

  it("changes with what the role is called, may do or cannot see, and not with the order of its lists or the lens it opens with", () => {
    const dir = folder("shop");
    const hash = (change: Partial<RoleDef>): string => (writer(dir, { role: { ...WRITER, ...change } }) as { role: string }).role;
    expect(hash({ permissions: ["draft.edit", "open", "draft.create"], defaultLens: "engineer", cannotSee: ["Access: Secret", "Access: Secret"] })).toBe(hash({}));
    const others = [hash({}), hash({ name: "Author" }), hash({ permissions: ["open"] }), hash({ cannotSee: [] }), hash({ cannotSee: ["Access: Open"] }), hash({ id: "author" })];
    expect(new Set(others).size).toBe(others.length);
  });

  it("takes a folder by its real path, whatever it is reached through, also one that is not there", () => {
    const [dir, code] = [folder("shop"), folder("code")];
    const link = path.join(folder("links"), "code");
    fs.symlinkSync(code, link);
    expect(reader(dir, { code: link })).toEqual({ who: "reader", code });
    expect(ann(dir, { usersFile: path.join(link, "users.json") })).toMatchObject({ users: code });
    expect(reader(dir, { code: path.join(link, "gone") })).toEqual({ who: "reader", code: path.join(code, "gone") });
  });
});

describe("an OK on this computer", () => {
  it("is asked for once for each project, and then holds, through a link to the project too", () => {
    const [dir, other] = [folder("shop"), folder("bank")];
    expect(mcpAccepted(dir, writer(dir))).toBe("none");
    expect(fs.existsSync(record())).toBe(false);
    acceptMcp(dir, writer(dir));
    expect([mcpAccepted(dir, writer(dir)), mcpAccepted(other, writer(dir))]).toEqual(["ok", "none"]);
    const link = path.join(folder("links"), "shop");
    fs.symlinkSync(dir, link);
    expect(mcpAccepted(link, writer(dir))).toBe("ok");
  });

  it("serves the one way of asking it was given for", () => {
    const dir = folder("shop");
    const asked = {
      reader: reader(dir),
      writer: writer(dir),
      author: writer(dir, { role: { ...WRITER, id: "author" } }),
      ann: ann(dir),
      ben: mcpWanted({ user: "ben" }, at(dir)),
      someoneCalledWriter: mcpWanted({ user: "writer" }, at(dir)),
    };
    for (const [name, wanted] of Object.entries(asked)) {
      forgetMcp(dir);
      acceptMcp(dir, wanted);
      expect(Object.fromEntries(Object.entries(asked).map(([k, w]) => [k, mcpAccepted(dir, w)])), name).toEqual(Object.fromEntries(Object.keys(asked).map((k) => [k, k === name ? "ok" : "none"])));
    }
  });

  it("no longer holds when the role, the code folder or the folder of the users file is another now, and holds again when it is as it was", () => {
    const [dir, elsewhere] = [folder("shop"), folder("elsewhere")];
    const more = { ...WRITER, permissions: [...WRITER.permissions, "draft.edit.any" as const] };
    const sees = { ...WRITER, cannotSee: [] };
    for (const wanted of [reader, writer, ann]) acceptMcp(dir, wanted(dir));
    expect([reader(dir, { code: elsewhere }), reader(dir, { code: null })].map((w) => mcpAccepted(dir, w))).toEqual(["changed", "changed"]);
    for (const wanted of [writer, ann]) {
      const changes = [{ role: more }, { role: sees }, { code: elsewhere }, { code: null }];
      expect(changes.map((c) => mcpAccepted(dir, wanted(dir, c)))).toEqual(["changed", "changed", "changed", "changed"]);
      expect(mcpAccepted(dir, wanted(dir))).toBe("ok");
    }
    expect(mcpAccepted(dir, ann(dir, { usersFile: path.join(elsewhere, "users.json") }))).toBe("changed");
    // A role's OK says nothing of a users file, and an agent that only reads has no role that could change.
    expect(mcpAccepted(dir, writer(dir, { usersFile: path.join(elsewhere, "users.json") }))).toBe("ok");
    expect(mcpAccepted(dir, reader(dir, { role: more }))).toBe("ok");
  });

  it("a new one takes the place of the earlier one for the same person, whatever the case of the name", () => {
    const dir = folder("shop");
    acceptMcp(dir, ann(dir), now);
    acceptMcp(dir, mcpWanted({ user: "Ann" }, at(dir, { code: null })));
    expect(stored()[dir]).toHaveLength(1);
    expect(mcpAccepted(dir, ann(dir, { code: null }))).toBe("ok");
    expect(mcpAccepted(dir, ann(dir))).toBe("changed");
  });

  it("the record is written in one order, next to dp's key file, closed to other accounts", () => {
    const top = folder("work");
    const [bank, shop] = ["bank", "shop"].map((n) => path.join(top, n)) as [string, string];
    for (const [dir, wanted] of [
      [shop, ann(shop)],
      [shop, writer(shop)],
      [shop, reader(shop)],
      [bank, reader(bank, { code: null })],
    ] as const)
      acceptMcp(dir, wanted, now);
    const { role } = writer(shop) as { role: string };
    const want = {
      version: 1,
      accepted: {
        [bank]: [{ who: "reader", code: null, at: AT }],
        [shop]: [
          { who: "reader", code: shop, at: AT },
          { who: "role", name: "writer", role, code: shop, at: AT },
          { who: "user", name: "ann", role, users: path.join(shop, ".dp"), code: shop, at: AT },
        ],
      },
    };
    expect(fs.readFileSync(record(), "utf-8")).toBe(JSON.stringify(want, null, 2) + "\n");
    expect(fs.statSync(record()).mode & 0o777).toBe(0o600);
    expect(listMcp()).toEqual(Object.entries(want.accepted).map(([root, entries]) => ({ root, entries })));
  });

  it("is taken back for a project with everything that was accepted there, and for no other, also when the folder is gone", () => {
    const [dir, other] = [folder("shop"), folder("bank")];
    for (const wanted of [reader, ann]) acceptMcp(dir, wanted(dir));
    acceptMcp(other, reader(other));
    fs.rmSync(dir, { recursive: true });
    expect([revokeMcp(dir), revokeMcp(dir)]).toEqual([2, 0]);
    expect(listMcp().map((p) => p.root)).toEqual([other]);
    expect(revokeMcp(other)).toBe(1);
    expect(listMcp()).toEqual([]);
  });
});

describe("a record that cannot be used", () => {
  const good = (dir: string): any => ({ version: 1, accepted: { [dir]: [{ who: "reader", code: dir, at: AT }] } });
  const ROLE = { who: "role", name: "writer", role: "a".repeat(64), code: null, at: AT };
  const USER = { who: "user", name: "ann", role: "a".repeat(64), users: "/users", code: null, at: AT };
  const DAMAGED: Record<string, (dir: string) => unknown> = {
    "not JSON": () => "{ not json",
    "another version": (d) => ({ ...good(d), version: 2 }),
    "a key dp does not know": (d) => ({ ...good(d), more: 1 }),
    "a project that is no whole path": () => good("shop"),
    "no list": (d) => ({ version: 1, accepted: { [d]: { who: "reader", code: null, at: AT } } }),
    "an empty list": (d) => ({ version: 1, accepted: { [d]: [] } }),
    "a kind dp does not know": (d) => ({ version: 1, accepted: { [d]: [{ ...ROLE, who: "admin" }] } }),
    "one entry of two that is none": (d) => ({ version: 1, accepted: { [d]: [ROLE, { who: "reader", at: AT }] } }),
    "the same identity twice": (d) => ({ version: 1, accepted: { [d]: [USER, { ...USER, name: "ANN", code: "/code" }] } }),
    "a hash that is none": (d) => ({ version: 1, accepted: { [d]: [{ ...ROLE, role: "abc" }] } }),
    "a role with a users folder": (d) => ({ version: 1, accepted: { [d]: [{ ...ROLE, users: "/users" }] } }),
    "a person without one": (d) => ({ version: 1, accepted: { [d]: [{ ...USER, users: undefined }] } }),
    "a code folder that is no whole path": (d) => ({ version: 1, accepted: { [d]: [{ ...ROLE, code: "src" }] } }),
    "a reader with a name": (d) => ({ version: 1, accepted: { [d]: [{ who: "reader", name: "ann", code: null, at: AT }] } }),
    "no time": (d) => ({ version: 1, accepted: { [d]: [{ ...ROLE, at: "soon" }] } }),
  };
  /** Write `doc` as the record. */
  function put(doc: unknown, mode = 0o600): string {
    const text = typeof doc === "string" ? doc : JSON.stringify(doc);
    fs.mkdirSync(keyDir(), { recursive: true, mode: 0o700 });
    fs.writeFileSync(record(), text, { mode });
    fs.chmodSync(record(), mode);
    return text;
  }

  it("is read as it is when nothing is wrong with it", () => {
    const dir = folder("shop");
    put({ version: 1, accepted: { [dir]: [USER, ROLE, ...good(dir).accepted[dir]] } });
    expect(mcpAccepted(dir, reader(dir))).toBe("ok");
    expect(listMcp()[0]!.entries).toHaveLength(3);
  });

  it.each(Object.entries(DAMAGED))("%s: it accepts nothing, is never written over, and what dp says names no folder", (_what, make) => {
    const dir = folder("a-private-project");
    const text = put(make(dir));
    for (const ask of [() => mcpAccepted(dir, reader(dir)), () => acceptMcp(dir, reader(dir)), () => revokeMcp(dir), () => listMcp()]) {
      let said: unknown;
      try {
        ask();
      } catch (e) {
        said = e;
      }
      expect(said).toBeInstanceOf(ModelError);
      const { message } = said as ModelError;
      expect(message).toMatch(/^mcp-accepted\.json \(next to dp's key file\) is damaged/);
      expect(message).not.toContain("private");
      expect(message).not.toContain(path.sep);
    }
    expect(() => forgetMcp(dir)).not.toThrow();
    expect(fs.readFileSync(record(), "utf-8")).toBe(text);
  });

  it("nor does one that other accounts can read, or a link", () => {
    const dir = folder("shop");
    put(good(dir), 0o644);
    expect(() => mcpAccepted(dir, reader(dir))).toThrow(/other accounts/);
    const kept = path.join(folder("kept"), "record.json");
    fs.renameSync(record(), kept);
    fs.chmodSync(kept, 0o600);
    fs.symlinkSync(kept, record());
    expect(() => mcpAccepted(dir, reader(dir))).toThrow(/symbolic link/);
    expect(() => forgetMcp(dir)).not.toThrow();
  });
});

it("a hub that deletes a project's files forgets what was accepted there; one that only takes it off its list does not", async () => {
  const dir = path.join(fs.realpathSync(tmpDir()), "hub");
  initHub(dir, { name: "Hub" });
  const { app, hub } = createHubApp(dir);
  const c = new Client("", {}, app);
  const roots = ["till", "bank"].map((id) => path.join(dir, id));
  for (const root of roots) {
    await ok(c.post("/api/hub/projects", { id: path.basename(root), name: path.basename(root), folder: path.basename(root) }));
    acceptMcp(root, reader(root));
  }
  await hub.removeProject("till", { deleteFiles: true });
  expect(fs.existsSync(roots[0]!)).toBe(false);
  expect(listMcp().map((p) => p.root)).toEqual([roots[1]]);
  await hub.removeProject("bank");
  expect(mcpAccepted(roots[1]!, reader(roots[1]!))).toBe("ok");
});

it("a new project that dp makes in a folder starts without the OK of an earlier one there", () => {
  const dir = folder("shop");
  initProject(dir);
  acceptMcp(dir, reader(dir));
  expect(mcpAccepted(dir, reader(dir))).toBe("ok");
  fs.rmSync(dir, { recursive: true });
  initProject(dir);
  expect(mcpAccepted(dir, reader(dir))).toBe("none");
});
