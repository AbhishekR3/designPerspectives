/** Wave 3 gaps: a local: link never touches the disk, 0.6.0 decision files round trip through the shared front matter, and the hub's reference notes against a project's. */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseDecision, serializeDecision } from "../../src/core/decisions.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { setRole, usersPath } from "../../src/core/users.js";
import { Client, client, demoDir, ok, tmpDir, writeTestUsers } from "./helpers.js";

afterEach(() => vi.restoreAllMocks());

describe("a local: link", () => {
  it("is stored and listed as text, and no file system call names its path", async () => {
    const c = client(demoDir());
    const marker = "zz-nodisk-marker";
    const seen: string[] = [];
    const watch = (obj: any, names: string[]) => {
      for (const n of names) {
        const orig = obj[n];
        if (typeof orig !== "function") continue;
        vi.spyOn(obj, n).mockImplementation(function (this: unknown, ...args: unknown[]) {
          for (const a of args) if (typeof a === "string" && a.includes(marker)) seen.push(`${n}(${a})`);
          return orig.apply(this, args);
        });
      }
    };
    const names = ["readFileSync", "statSync", "lstatSync", "existsSync", "readdirSync", "realpathSync", "openSync", "accessSync", "readlinkSync", "opendirSync"];
    watch(fs, [...names, ...names.map((n) => n.replace("Sync", "")), "createReadStream"]);
    watch(fs.promises, ["readFile", "stat", "lstat", "access", "readdir", "realpath", "open", "readlink", "opendir"]);

    const links = [
      { title: "Notes", kind: "local", target: `local:~/${marker}/notes.pdf` },
      {
        title: "Abs",
        kind: "local",
        target: `local:/Users/someone/${marker}/spec.pdf`,
      },
    ];
    const made = await ok(c.post("/api/decisions", { title: "Has local links", links }));
    await ok(
      c.put(`/api/decisions/${made.id}`, {
        links: [
          ...links,
          {
            title: "More",
            kind: "local",
            target: `local:~/${marker}/more.pdf`,
          },
        ],
      }),
    );
    const got = await ok(c.get(`/api/decisions/${made.id}`));
    expect(got.links.map((l: any) => l.target)).toEqual([`~/${marker}/notes.pdf`, `/Users/someone/${marker}/spec.pdf`, `~/${marker}/more.pdf`]);
    await ok(c.get("/api/decisions"));
    expect((await c.get(`/api/decisions/${made.id}/markdown`)).status).toBe(200);
    expect(seen).toEqual([]);
  });
});

describe("compat decision files", () => {
  it("every decision file of the 0.6.0 fixture parses and serializes byte for byte", () => {
    const dir = path.join(__dirname, "..", "fixtures", "compat", "0.6.0", "demo", "architecture", "decisions");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".md"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const text = fs.readFileSync(path.join(dir, f), "utf-8");
      expect(serializeDecision(parseDecision(f, text)), f).toBe(text);
    }
  });
});

describe("reference notes in a hub", () => {
  const hub = () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    return dir;
  };

  it("a project entry over a hub entry of the same slug shows overridesHub, the hub's shows overridden", async () => {
    const dir = hub();
    const c = new Client("", {}, createHubApp(dir).app);
    await ok(c.post("/api/hub/reference", { title: "Shared", slug: "dup" }));
    const proj = new Client("", {}, c.app, { "X-DP-Project": "payments" });
    await ok(proj.post("/api/reference", { title: "Mine", slug: "dup" }));
    const rows = (await ok(proj.get("/api/reference"))).entries.filter((e: any) => e.slug === "dup");
    expect(rows.map((e: any) => [e.scope, !!e.overridesHub, !!e.overridden])).toEqual([
      ["project", true, false],
      ["hub", false, true],
    ]);
  });

  it("the hub's list is refused to a signed-in person with no access to any project (the shared catalog counts as one)", async () => {
    const dir = hub();
    writeTestUsers(dir);
    const file = usersPath(dir);
    for (const id of ["onboarding", "payments", "catalog"]) setRole(file, "viewer", "none", id);
    const c = new Client("", {}, createHubApp(dir).app);
    const out = await c.as("viewer");
    expect((await out.get("/api/hub/reference")).status).toBe(403);
    expect((await out.get("/api/hub/reference/anything")).status).toBe(403);
    const boss = await c.as("architect");
    expect((await boss.get("/api/hub/reference")).status).toBe(200);
  });
});
