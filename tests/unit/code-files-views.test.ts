/** Code files in each version of the model (Wave 16b): on main every route that would change a code file is refused (403) and nothing on disk changes, at a git commit the file is the commit's with no `original` and is read-only, and in a draft only a planned file has `original` (the code folder's file as it is now). */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CODE_ON_MAIN } from "../../src/server/routes/code.js";
import { client, demoDir, ok } from "./helpers.js";

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const REL = "sample_code/api/accounts.py";

/** The whole code folder as bytes, to see that nothing changed. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(root, p)] = fs.readFileSync(p, "utf-8");
    }
  };
  walk(path.join(root, "sample_code"));
  return out;
}

describe("on main", () => {
  it("saving, planning a new file, removing and reverting a code file are all refused, and the code folder is as it was", async () => {
    const dir = demoDir();
    const c = client(dir);
    const before = snapshot(dir);
    const f = await ok(c.get("/api/code/file", { path: REL }));
    const put = await c.put("/api/code/file", { path: REL, content: "# x\n", mtime: f.mtime });
    expect([put.status, put.json().detail]).toEqual([403, CODE_ON_MAIN]);
    const post = await c.post("/api/code/file", { path: "sample_code/api/new.py", content: "x = 1\n" });
    const del = await c.delete(`/api/code/file?path=${REL}`);
    const revert = await c.post("/api/code/revert", { path: REL });
    for (const r of [post, del, revert]) {
      expect(r.status, r.text).toBeGreaterThanOrEqual(400);
      expect(r.status).toBeLessThan(500);
    }
    expect(snapshot(dir)).toEqual(before);
    expect(fs.existsSync(path.join(dir, "sample_code/api/new.py"))).toBe(false);
  });
});

describe("in a draft", () => {
  it("a planned deletion has original equal to the code folder's file; a file with no plan has no original key", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Remove" }));
    const d = c.at(`draft:${id}`);
    const gone = "sample_code/api/email_sender.py";
    const disk = fs.readFileSync(path.join(dir, gone), "utf-8");
    await ok(d.delete(`/api/code/file?path=${gone}`));
    const del = await ok(d.get("/api/code/file", { path: gone }));
    expect(del.planned).toBe("deleted");
    expect(del.original.content).toBe(disk);
    expect(typeof del.original.mtime).toBe("number");
    const plain = await ok(d.get("/api/code/file", { path: REL }));
    expect(plain.planned).toBeNull();
    expect(plain).not.toHaveProperty("original");
    // Reverting the plan takes `original` away again.
    await ok(d.post("/api/code/revert", { path: gone }));
    expect(await ok(d.get("/api/code/file", { path: gone }))).not.toHaveProperty("original");
    expect(fs.readFileSync(path.join(dir, gone), "utf-8")).toBe(disk);
  });

  it("applying a draft with code writes a planned new file and a planned change, and removes a planned deletion", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Code" }));
    const d = c.at(`draft:${id}`);
    const opened = await ok(d.get("/api/code/file", { path: REL }));
    await ok(d.put("/api/code/file", { path: REL, content: "# planned\n", mtime: opened.mtime }));
    await ok(d.post("/api/code/file", { path: "sample_code/api/fresh.py", content: "y = 2\n" }));
    expect(fs.existsSync(path.join(dir, "sample_code/api/fresh.py"))).toBe(false);
    await ok(c.post(`/api/drafts/${id}/apply`, { code: true }));
    expect(fs.readFileSync(path.join(dir, REL), "utf-8")).toBe("# planned\n");
    expect(fs.readFileSync(path.join(dir, "sample_code/api/fresh.py"), "utf-8")).toBe("y = 2\n");
  });
});

describe.skipIf(!hasGit)("at a git commit", () => {
  it("the file is the commit's, read-only, with no original, even when the code folder has moved on; no route changes it", async () => {
    const dir = demoDir();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    const sha = git(dir, "rev-parse", "HEAD");
    const committed = fs.readFileSync(path.join(dir, REL), "utf-8");
    fs.writeFileSync(path.join(dir, REL), "# later\n");
    const at = client(dir).at(`ref:${sha}`);
    const f = await ok(at.get("/api/code/file", { path: REL }));
    expect(f).toMatchObject({ path: REL, content: committed, planned: null, readOnly: true });
    expect(f).not.toHaveProperty("original");
    const put = await at.put("/api/code/file", { path: REL, content: "# x\n", mtime: 0 });
    expect(put.status).toBe(403);
    expect((await at.post("/api/code/file", { path: "sample_code/new.py", content: "x\n" })).status).toBeGreaterThanOrEqual(400);
    expect((await at.delete(`/api/code/file?path=${REL}`)).status).toBeGreaterThanOrEqual(400);
    expect((await at.post("/api/code/revert", { path: REL })).status).toBeGreaterThanOrEqual(400);
    expect(fs.readFileSync(path.join(dir, REL), "utf-8")).toBe("# later\n");
  });
});
