/** The 1 MB message (Wave 27, SEC-02): a code file of 1,000,001 bytes is refused with its size, to open on main, at a git version and in a draft, and to save in a draft; a file of exactly 1,000,000 bytes opens; the git version is never shown cut. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkSize, GitCode, MAX_BYTES, tooLargeMessage } from "../../src/core/codeFiles.js";
import { readCodeFile } from "../../src/core/codeMap.js";
import { client, demoDir, ok } from "./helpers.js";

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const REL_OVER = "sample_code/big_over.ts";
const REL_EXACT = "sample_code/big_exact.ts";
const OVER = "The file is 1,000,001 bytes; dp opens and saves code files of up to 1,000,000 bytes (1 MB). Edit it outside dp.";
const text = (n: number) => "a".repeat(n - 1) + "\n";

function withBigFiles(): string {
  const dir = demoDir();
  fs.writeFileSync(path.join(dir, REL_OVER), text(1_000_001));
  fs.writeFileSync(path.join(dir, REL_EXACT), text(1_000_000));
  return dir;
}

describe("the message", () => {
  it("gives the exact size in bytes with thousands separators, the limit and what to do", () => {
    expect(MAX_BYTES).toBe(1_000_000);
    expect(tooLargeMessage(1_000_001)).toBe(OVER);
    expect(tooLargeMessage(5_242_880)).toBe("The file is 5,242,880 bytes; dp opens and saves code files of up to 1,000,000 bytes (1 MB). Edit it outside dp.");
  });

  it("counts bytes, not characters", () => {
    expect(() => checkSize("é".repeat(500_000))).not.toThrow(); // 1,000,000 bytes
    expect(() => checkSize("é".repeat(500_000) + "a")).toThrow("The file is 1,000,001 bytes");
    expect(() => checkSize("é".repeat(500_001))).toThrow("The file is 1,000,002 bytes");
  });
});

describe("on main", () => {
  it("1,000,001 bytes is refused with the message, 1,000,000 opens whole", async () => {
    const dir = withBigFiles();
    const c = client(dir);
    const r = await c.get("/api/code/file", { path: REL_OVER });
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe(OVER);
    const f = await ok(c.get("/api/code/file", { path: REL_EXACT }));
    expect(f.content).toHaveLength(1_000_000);
    expect(f.readOnly).toBe(true);
  });

  it("readCodeFile of the code level says the same", () => {
    const dir = withBigFiles();
    expect(() => readCodeFile(dir, REL_OVER)).toThrow(OVER);
    expect(readCodeFile(dir, REL_EXACT).content).toHaveLength(1_000_000);
  });
});

describe("at a git version", () => {
  it("is refused with the size, never shown cut; exactly 1,000,000 bytes opens; the file's later change does not matter", async () => {
    const dir = withBigFiles();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "big files");
    const sha = git(dir, "rev-parse", "HEAD");
    fs.writeFileSync(path.join(dir, REL_OVER), "small now\n");
    const at = client(dir).at(`ref:${sha}`);
    const r = await at.get("/api/code/file", { path: REL_OVER });
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe(OVER);
    expect(r.text).not.toContain("aaaa");
    const f = await ok(at.get("/api/code/file", { path: REL_EXACT }));
    expect(f.content).toHaveLength(1_000_000);
    expect(f.readOnly).toBe(true);
    // A file that is not there is the old answer.
    const none = await at.get("/api/code/file", { path: "sample_code/none.ts" });
    expect(none.status).toBe(422);
    expect(none.json().detail).toBe("No such file in this version.");
  });

  it("sizeOf finds the size without reading the file", () => {
    const dir = withBigFiles();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "big files");
    const code = new GitCode(dir, "", git(dir, "rev-parse", "HEAD"), "HEAD");
    expect(code.sizeOf(REL_OVER)).toBe(1_000_001);
    expect(code.sizeOf(REL_EXACT)).toBe(1_000_000);
    expect(code.sizeOf("sample_code/none.ts")).toBeNull();
    expect(code.sizeOf("sample_code")).toBeNull();
  });
});

describe("in a draft", () => {
  it("opening is refused like on main", async () => {
    const dir = withBigFiles();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Big" }));
    const d = c.at(`draft:${id}`);
    const r = await d.get("/api/code/file", { path: REL_OVER });
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe(OVER);
    expect((await ok(d.get("/api/code/file", { path: REL_EXACT }))).content).toHaveLength(1_000_000);
  });

  it("saving 1,000,001 bytes is refused with the message and plans nothing; 1,000,000 is planned", async () => {
    const dir = demoDir();
    const rel = "sample_code/api/accounts.py";
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Save big" }));
    const d = c.at(`draft:${id}`);
    const f = await ok(d.get("/api/code/file", { path: rel }));
    const r = await d.put("/api/code/file", { path: rel, content: text(1_000_001), mtime: f.mtime });
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe(OVER);
    expect((await ok(d.get("/api/code/file", { path: rel }))).planned).toBeNull();
    await ok(d.put("/api/code/file", { path: rel, content: text(1_000_000), mtime: f.mtime }));
    const planned = await ok(d.get("/api/code/file", { path: rel }));
    expect(planned.planned).toBe("changed");
    expect(planned.content).toHaveLength(1_000_000);
    // A multi-byte file of 1,000,001 bytes is refused by bytes, not characters.
    const bytes = await d.put("/api/code/file", { path: rel, content: "é".repeat(500_000) + "a", mtime: null });
    expect(bytes.status).toBe(422);
    expect(bytes.json().detail).toBe(OVER);
    // A new file the same.
    const fresh = await d.post("/api/code/file", { path: "sample_code/api/fresh.py", content: text(1_000_001) });
    expect(fresh.status).toBe(422);
    expect(fresh.json().detail).toBe(OVER);
    expect(fs.existsSync(path.join(dir, "sample_code/api/fresh.py"))).toBe(false);
  });
});
