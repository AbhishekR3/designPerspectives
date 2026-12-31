/** The digest routes (COD-13, Wave 22): their answers and refusals, who may build and read, that they are about main whatever version is shown, and that a GET writes nothing. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { changeUser } from "../../src/core/users.js";
import { DigestShelf } from "../../src/import/digests.js";
import { NO_ACCESS_HERE } from "../../src/server/auth.js";
import { createHubApp } from "../../src/server/hub.js";
import { readAccepted, readProposal, summaryHash, writeProposal } from "../../src/import/digestSummaries.js";
import * as words from "../../src/shared/digestWords.js";
import { NEEDS_WHOLE } from "../../src/shared/hidingWords.js";
import { NO_ACCESS } from "../../src/shared/roleWords.js";
import type { DigestBuildResult, DigestResponse, DigestsResponse } from "../../src/shared/types.js";
import type { RoleDef } from "../../src/shared/permissions.js";
import { initProject, Project } from "../../src/core/project.js";
import { Client, client, demoDir, ok, tmpDir, writeTestUsers, type Res, type TestUser } from "./helpers.js";

/** Runs once, while a build or a look reads the code: dp asks git which files it ignores then. */
const during = vi.hoisted(() => ({ run: null as null | (() => void) }));
vi.mock("../../src/core/gitIgnored.js", async (original) => {
  const real = await original<typeof import("../../src/core/gitIgnored.js")>();
  return {
    ...real,
    gitIgnored: (...args: Parameters<typeof real.gitIgnored>) => {
      const { run } = during;
      during.run = null;
      run?.();
      return real.gitIgnored(...args);
    },
  };
});
afterEach(() => {
  during.run = null;
  vi.restoreAllMocks();
});

const build = async (c: Client, body: unknown = {}): Promise<DigestBuildResult> => ok(c.post("/api/digests/build", body));
const list = async (c: Client): Promise<DigestsResponse> => ok(c.get("/api/digests"));
const digestsOf = (dir: string): string => path.join(dir, "architecture", "import", "digests");

/** Every file and folder below `dir`, with what it holds and when it was written. */
function everything(dir: string): string[] {
  return (fs.readdirSync(dir, { recursive: true }) as string[]).sort().map((rel) => {
    const file = path.join(dir, rel);
    const st = fs.lstatSync(file);
    return st.isFile() ? `${rel} ${st.mtimeMs} ${fs.readFileSync(file).toString("base64")}` : rel;
  });
}

function renameOnDisk(dir: string, id: string, name: string): void {
  const file = path.join(dir, "architecture", "workspace.json");
  const ws = JSON.parse(fs.readFileSync(file, "utf-8")) as { model: { softwareSystems: { containers?: { id: string; name: string }[] }[] } };
  ws.model.softwareSystems.flatMap((s) => s.containers ?? []).find((c) => c.id === id)!.name = name;
  fs.writeFileSync(file, JSON.stringify(ws));
}

describe("the answers", () => {
  it("writes what the model says when the code was read, not what it said before", async () => {
    const dir = demoDir();
    const c = client(dir);
    during.run = () => renameOnDisk(dir, "payments-service", "Renamed Meanwhile");
    await build(c);
    expect(fs.readFileSync(path.join(digestsOf(dir), "payments-service.md"), "utf-8")).toContain("# `Renamed Meanwhile`");
  });

  it("builds, lists and gives one digest with its text", async () => {
    const dir = demoDir();
    const c = client(dir);
    const before = await list(c);
    expect(before.rows.every((r) => r.state === "none")).toBe(true);
    expect(before.map.state).toBe("none");

    const built = await build(c);
    expect(built.refused).toEqual([]);
    expect(built.built).toContain("payments-service");
    const after = await list(c);
    expect(after.rows.every((r) => r.state === "current" && r.here)).toBe(true);
    expect(after.map.state).toBe("current");

    const one = (await ok(c.get("/api/digests/payments-service"))) as DigestResponse;
    expect(one).toMatchObject({ id: "payments-service", level: "c2", state: "current" });
    expect(one.markdown).toContain("Payments Service");
    expect((await build(c)).built).toEqual([]);
  });

  it("builds what is asked: IDs with what is inside, or a level", async () => {
    const c = client();
    const one = await build(c, { ids: ["payments-service", "payments-service"] });
    expect(one.built).toContain("payments-controller");
    expect(one.built).not.toContain("notification-service");
    expect(new Set(one.built).size).toBe(one.built.length);
    const components = await build(client(), { level: "c3" });
    expect(components.built).toContain("channel-router");
    expect(components.built).not.toContain("notification-service");
    const unknown = await build(c, { ids: ["nope", "nope"] });
    expect(unknown.refused).toEqual([{ id: "nope", why: words.noSuchPart("nope") }]);
  });

  it("a build of containers gives each one a digest, also where all its code is in its components", async () => {
    const c = client();
    expect((await build(c, { level: "c2" })).built).toContain("channel-router");
    const containers = (await list(c)).rows.filter((r) => r.level === "c2");
    expect(containers.map((r) => r.state)).toEqual(containers.map(() => "current"));
  });

  it("gives no text where there is no digest, and 404 for what can have none", async () => {
    const c = client();
    expect((await ok(c.get("/api/digests/payments-service"))).markdown).toBeNull();
    // The database is a container, so the answer is not that there is none.
    for (const [id, why] of [...["nope", "internet-banking-system", "atm"].map((x) => [x, words.noSuchPart(x)]), ["database", words.NO_CODE_PATHS]] as [string, string][]) {
      const r = await c.get(`/api/digests/${id}`);
      expect(r.status, id).toBe(404);
      expect(r.json().detail).toBe(why);
    }
  });

  it("refuses a body that is not {}, {ids} or {level}", async () => {
    const dir = demoDir();
    const c = client(dir);
    const bad: [unknown, string][] = [
      [{ id: "payments-service" }, words.unknownField("id")],
      [{ ids: ["a"], level: "c2" }, words.IDS_OR_LEVEL],
      [{ level: "c1" }, words.BAD_LEVEL],
      [{ level: null }, words.BAD_LEVEL],
      [{ ids: [] }, words.BAD_IDS(1000)],
      [{ ids: "payments-service" }, words.BAD_IDS(1000)],
      [{ ids: [1] }, words.BAD_IDS(1000)],
      [{ ids: [""] }, words.BAD_IDS(1000)],
      [{ ids: null }, words.BAD_IDS(1000)],
      [{ ids: Array.from({ length: 1001 }, (_, i) => `p${i}`) }, words.BAD_IDS(1000)],
      [["payments-service"], "The request body must be a JSON object."],
      [null, "The request body must be a JSON object."],
    ];
    for (const [body, detail] of bad) {
      const r = await c.post("/api/digests/build", body);
      expect([r.status, r.json().detail], JSON.stringify(body)?.slice(0, 60)).toEqual([422, detail]);
    }
    expect(fs.existsSync(digestsOf(dir))).toBe(false);
  });

  it("says 422 with the reason when nothing can be built", async () => {
    const dir = demoDir();
    fs.mkdirSync(path.join(dir, "architecture", "import"), { recursive: true });
    fs.writeFileSync(digestsOf(dir), "a file in the folder's place");
    const c = client(dir);
    const r = await c.post("/api/digests/build", {});
    expect(r.status, r.text).toBe(422);
    expect((await list(c)).problem).toBe(r.json().detail);
  });

  it("answers 409 to a second build while one runs", async () => {
    const c = client();
    // Every slice of work is used up at once, so the first build lets the second request in.
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 100));
    const both = await Promise.all([c.post("/api/digests/build", {}), c.post("/api/digests/build", {})]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)!.json().detail).toBe(words.BUILD_RUNS);
    expect((await c.post("/api/digests/build", {})).status).toBe(200);
  });

  it("has no digests in an app that reads no code", async () => {
    const dir = demoDir();
    await build(client(dir));
    const c = client(dir, { noCode: true, readOnly: true });
    const all = await list(c);
    expect(all).toMatchObject({ rows: [], gone: [], problem: words.NO_DIGESTS_IN_COPY });
    expect((await c.get("/api/digests/payments-service")).status).toBe(404);
  });
});

const role = (id: string, over: Partial<RoleDef>): RoleDef => ({ id, name: id, permissions: ["open"], defaultLens: "architect", cannotSee: [], ...over });
const ROLES: RoleDef[] = [
  role("reader", { permissions: ["open", "edit", "bmo.run"] }),
  role("builder", { permissions: ["open", "import"] }),
  role("partial", { permissions: ["open", "import"], cannotSee: ["Database"] }),
];
const USERS: TestUser[] = ["viewer", "engineer", "reader", "builder", "partial"].map((name) => ({ name, role: name }));

function signedIn(): { dir: string; c: Client } {
  const dir = demoDir();
  saveRoles(dir, [...presetRoles(), ...ROLES], null);
  return { dir, c: client(dir, { users: USERS }) };
}

describe("who may", () => {
  it("`import` builds; who only opens the project reads", async () => {
    const { dir, c } = signedIn();
    expect((await c.get("/api/digests")).status).toBe(401);
    expect((await c.post("/api/digests/build", {})).status).toBe(401);
    for (const who of ["viewer", "reader"]) {
      const p = await c.as(who);
      const r = await p.post("/api/digests/build", {});
      expect([r.status, r.json().detail.includes("`import`")], who).toEqual([403, true]);
      expect((await p.post("/api/digests/build", { level: "c9" })).status, who).toBe(403);
      expect((await p.get("/api/digests")).status, who).toBe(200);
      expect((await p.get("/api/digests/payments-service")).status, who).toBe(200);
    }
    expect(fs.existsSync(digestsOf(dir))).toBe(false);
    expect((await (await c.as("builder")).post("/api/digests/build", {})).status).toBe(200);
  });

  it('a role with a "Cannot see" list gets none of the three', async () => {
    const { dir, c } = signedIn();
    await build(await c.as("builder"));
    const p = await c.as("partial");
    for (const r of [await p.get("/api/digests"), await p.get("/api/digests/payments-service"), await p.get("/api/digests/nope"), await p.post("/api/digests/build", {})])
      expect([r.status, r.json().detail]).toEqual([403, NEEDS_WHOLE]);
    expect(fs.existsSync(digestsOf(dir))).toBe(true);
  });

  it("a read-only server builds nothing and answers the reads", async () => {
    const dir = demoDir();
    const c = client(dir, { readOnly: true });
    expect((await c.post("/api/digests/build", {})).status).toBe(403);
    expect((await c.get("/api/digests")).status).toBe(200);
    expect(fs.existsSync(digestsOf(dir))).toBe(false);
  });

  it.each([
    [
      "the permission is taken away",
      (dir: string) =>
        writeTestUsers(
          dir,
          USERS.map((u) => (u.name === "builder" ? { ...u, role: "viewer" } : u)),
        ),
      "`import`",
    ],
    ['the role gets a "Cannot see" list', (dir: string) => saveRoles(dir, [...presetRoles(), ...ROLES.map((r) => (r.id === "builder" ? { ...r, cannotSee: ["Database"] } : r))], null), NEEDS_WHOLE],
    [
      "the account is removed",
      (dir: string) =>
        writeTestUsers(
          dir,
          USERS.filter((u) => u.name !== "builder"),
        ),
      "`import`",
    ],
  ])("writes nothing when %s while the code is read", async (_what, change, said) => {
    const { dir, c } = signedIn();
    const p = await c.as("builder");
    let ran = false;
    during.run = () => {
      ran = true;
      change(dir);
    };
    const r = await p.post("/api/digests/build", {});
    expect(ran).toBe(true);
    expect(r.status, r.text).toBe(403);
    expect(r.json().detail).toContain(said);
    expect(fs.existsSync(digestsOf(dir))).toBe(false);
    expect(fs.existsSync(path.join(dir, ".dp", "digests"))).toBe(false);
  });

  describe("a person who may not see them any more once dP has looked at the digests", () => {
    const ID = "payments-service";
    const TEXT = "It takes a payment and tells the bank.";
    const listed = (dir: string) => saveRoles(dir, [...presetRoles(), ...ROLES.map((r) => (r.id === "reader" ? { ...r, cannotSee: ["Database"] } : r))], null);
    /** The digests are built, a summary waits, and the reader may accept it. */
    async function waiting(): Promise<{ dir: string; reader: Client; hash: string }> {
      const { dir, c } = signedIn();
      await build(await c.as("builder"));
      const fingerprint = new DigestShelf(new Project(dir)).digest(ID).fingerprint!;
      const hash = summaryHash("proposed", writeProposal(dir, ID, { text: TEXT, by: "builder", at: "2026-12-01T00:00:00.000Z", fingerprint, backend: null, model: null }));
      return { dir, reader: await c.as("reader"), hash };
    }
    const ASKED: [string, (c: Client, hash: string) => Promise<Res>][] = [
      ["the list of them", (c) => c.get("/api/digests")],
      ["one of them", (c) => c.get(`/api/digests/${ID}`)],
      ["accepting a summary", (c, hash) => c.post(`/api/digests/${ID}/summary`, { do: "accept", hash })],
      ["discarding one", (c, hash) => c.post(`/api/digests/${ID}/summary`, { do: "discard", hash })],
    ];

    const LOOKS = new Set(ASKED.slice(0, 2).map(([what]) => what));

    it.each(ASKED)('%s, when the role got a "Cannot see" list: 403, with nothing of them, and nothing is changed', async (_what, ask) => {
      const { dir, reader, hash } = await waiting();
      const looked = vi.fn(() => listed(dir));
      during.run = looked;
      const r = await ask(reader, hash);
      expect(looked).toHaveBeenCalledTimes(1);
      expect([r.status, r.json()]).toEqual([403, { detail: NEEDS_WHOLE }]);
      expect([readAccepted(digestsOf(dir), ID), readProposal(dir, ID)?.text]).toEqual([null, TEXT]);
    });

    it.each<[string, (dir: string) => unknown]>([
      [
        "the account is removed",
        (dir) =>
          writeTestUsers(
            dir,
            USERS.filter((u) => u.name !== "reader"),
          ),
      ],
      ["the project has their role no more", (dir) => saveRoles(dir, [...presetRoles(), ...ROLES.filter((r) => r.id !== "reader")], null)],
    ])("when %s: the list and one of them say that they have no access, and a summary is neither accepted nor discarded", async (_what, change) => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      for (const [what, ask] of ASKED) {
        const { dir, reader, hash } = await waiting();
        const looked = vi.fn(() => change(dir));
        during.run = looked;
        const r = await ask(reader, hash);
        expect(looked, what).toHaveBeenCalledTimes(1);
        expect(r.status, what).toBe(403);
        if (LOOKS.has(what)) expect(r.json(), what).toEqual({ detail: NO_ACCESS_HERE });
        expect([readAccepted(digestsOf(dir), ID), readProposal(dir, ID)?.text], what).toEqual([null, TEXT]);
      }
      expect(logged).not.toHaveBeenCalled();
    });

    it("when their role in one project of a hub is taken away: both say that they have no access", async () => {
      const hub = tmpDir();
      const dir = path.join(hub, "shop");
      fs.cpSync(demoDir(), dir, { recursive: true });
      fs.writeFileSync(path.join(hub, "hub.json"), JSON.stringify({ projects: [{ id: "shop", name: "Shop", path: "shop" }] }));
      const users = writeTestUsers(hub, [{ name: "reader", role: "engineer" }]);
      const reader = (await new Client("", {}, createHubApp(hub).app).as("reader")).header("X-DP-Project", "shop");
      await build(reader);
      for (const url of ["/api/digests", `/api/digests/${ID}`]) {
        changeUser(users, "reader", { projects: { shop: "default" } });
        expect((await reader.get(url)).status, url).toBe(200);
        const looked = vi.fn(() => void changeUser(users, "reader", { projects: { shop: NO_ACCESS } }));
        during.run = looked;
        const r = await reader.get(url);
        expect(looked, url).toHaveBeenCalledTimes(1);
        expect([r.status, r.json()], url).toEqual([403, { detail: NO_ACCESS_HERE }]);
      }
    });

    it("also when that is while dP looks again, for the answer to a summary that was accepted", async () => {
      const { dir, reader, hash } = await waiting();
      during.run = () => (during.run = () => listed(dir));
      const r = await reader.post(`/api/digests/${ID}/summary`, { do: "accept", hash });
      expect([r.status, r.json()]).toEqual([403, { detail: NEEDS_WHOLE }]);
      expect(readAccepted(digestsOf(dir), ID)?.text).toBe(TEXT);
    });

    it("a role without one gets all four", async () => {
      for (const [what, ask] of ASKED) {
        const { reader, hash } = await waiting();
        expect((await ask(reader, hash)).status, what).toBe(200);
      }
    });
  });
});

describe("main and the disk", () => {
  const git = (dir: string, ...args: string[]): void => {
    const r = spawnSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" });
    expect(r.status, r.stderr).toBe(0);
  };

  it("a request that shows a draft or a git version gets and builds main's", async () => {
    const dir = demoDir();
    git(dir, "init", "-q");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "one");
    const c = client(dir);
    const draft = (await ok(c.post("/api/drafts", { title: "Other" }))).id as string;
    await ok(c.at(`draft:${draft}`).patch("/api/elements/payments-service", { name: "Draft Payments" }));
    await ok(c.at(`draft:${draft}`).patch("/api/elements/notification-service", { codePaths: [] }));

    for (const [version, name] of [
      ["ref:HEAD", "Main Payments"],
      [`draft:${draft}`, "Other Payments"],
    ] as const) {
      // Changed on disk, and no request has looked at main since.
      renameOnDisk(dir, "payments-service", name);
      const at = c.at(version);
      const rows = (await list(at)).rows;
      expect(rows.find((r) => r.id === "payments-service")!.name, version).toBe(name);
      expect(
        rows.some((r) => r.id === "notification-service"),
        version,
      ).toBe(true);
      expect((await ok(at.get("/api/digests/payments-service"))).name, version).toBe(name);
    }
    renameOnDisk(dir, "payments-service", "Newer Payments");
    const built = await build(c.at(`draft:${draft}`), { ids: ["payments-service", "notification-service"] });
    expect(built.refused).toEqual([]);
    expect(fs.readFileSync(path.join(digestsOf(dir), "payments-service.md"), "utf-8")).toContain("Newer Payments");
    expect((await build(c.at("ref:HEAD"))).refused).toEqual([]);
  });

  it("a GET writes nothing, before a build and after one", async () => {
    const dir = demoDir();
    const c = client(dir);
    const read = async (): Promise<void> => {
      await list(c);
      await ok(c.get("/api/digests/payments-service"));
    };
    let before = everything(dir);
    await read();
    expect(everything(dir)).toEqual(before);
    await build(c);
    fs.appendFileSync(path.join(dir, "sample_code", "statements", "enrich.ts"), "\nexport const more = 1;\n");
    before = everything(dir);
    await read();
    expect((await list(c)).changed).toBeGreaterThan(0);
    expect(everything(dir)).toEqual(before);
  });

  it("answers for a project with no parts", async () => {
    const dir = tmpDir();
    initProject(dir);
    const c = client(dir);
    expect(await list(c)).toMatchObject({ rows: [], noCode: 0 });
    const r = await c.post("/api/digests/build", {});
    expect([r.status, r.json().detail]).toEqual([422, words.NO_PARTS]);
  });
});
