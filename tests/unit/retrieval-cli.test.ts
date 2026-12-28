/** `dp find` with the files of the code folder and the attached files (Wave 14b): the model first, then "In files", the JSON, why there is no code, the exit codes, the stored index that the next run reads, what does not reach a terminal, and a folder dp cannot write. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FIND_EXIT } from "../../src/cli.js";
import { INDEX_FILE, INDEX_FOLDER } from "../../src/assistant/retrieval/store.js";
import type { FindResponse } from "../../src/shared/types.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";
import { everything, write } from "./retrievalFixture.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });
const json = (...args: string[]): FindResponse => JSON.parse(dp("find", ...args, "--json").stdout) as FindResponse;

const ZEBRA = "sample_code/api/zebra.py";
function project(): string {
  const dir = demoDir();
  write(dir, { [ZEBRA]: "# Counts them.\ndef zebra_marker():\n    return 1\n" });
  return dir;
}
const indexOf = (dir: string): string => path.join(dir, INDEX_FOLDER, INDEX_FILE);

describe("what it prints", () => {
  it("the hits in the model first, then the files under their heading", () => {
    const dir = project();
    const r = dp("find", "payments", "--path", dir);
    expect([r.status, r.stderr]).toEqual([FIND_EXIT.found, ""]);
    const lines = r.stdout.trimEnd().split("\n");
    const at = lines.indexOf("In files");
    expect(lines[0]).toMatch(/^element: Payments Service/);
    expect(at).toBeGreaterThan(1);
    expect(lines.slice(0, at).every((l) => /^(element|relationship|sticky|decision|comment|role|reference [\w-]+|doc \S+): /.test(l))).toBe(true);
    expect(lines.slice(at + 1).length).toBeGreaterThan(0);
    for (const l of lines.slice(at + 1)) expect(l).toMatch(/^sample_code\/\S+, line \d+( \(.+\))? — /);
  });

  it("--json is {query, hits, files}, the same bytes twice and as GET /api/find", async () => {
    const dir = project();
    const a = dp("find", "payments", "--json", "--path", dir);
    const r = JSON.parse(a.stdout) as FindResponse;
    expect(a.stdout).toBe(JSON.stringify(r, null, 2) + "\n");
    expect(Object.keys(r)).toEqual(["query", "hits", "files"]);
    expect(r.files.cut).toBeNull();
    expect(dp("find", "payments", "--json", "--path", dir).stdout).toBe(a.stdout);
    expect(r.files).toEqual((await ok(client(dir).get("/api/find", { q: "payments" }))).files);
  });

  it("a code folder that is missing is said once, on standard error; --json says it in the JSON too", () => {
    const dir = project();
    const gone = path.join(tmpDir(), "gone");
    const said = `No code: There is no folder ${gone}.\n`;
    const r = dp("find", "payments", "--code-root", gone, "--path", dir);
    expect([r.status, r.stderr]).toEqual([FIND_EXIT.found, said]);
    expect(r.stdout).toMatch(/^element: Payments Service/);
    expect(r.stdout).not.toContain("not searched");
    const j = dp("find", "payments", "--json", "--code-root", gone, "--path", dir);
    expect([j.status, j.stderr]).toEqual([FIND_EXIT.found, said]);
    expect((JSON.parse(j.stdout) as FindResponse).files).toMatchObject({ cut: null, problem: "The code was not searched: The code folder is not there any more." });
  });

  it("exit 0 when only a file has the words, 1 when nothing has", () => {
    const dir = project();
    const only = dp("find", "zebraMarker", "--path", dir);
    expect([only.status, only.stderr]).toEqual([0, ""]);
    expect(only.stdout).toBe(`Nothing in the model, its records and dp's docs has these words.\nIn files\n${ZEBRA}, line 2 (zebra_marker) — def zebra_marker():\n`);
    const none = dp("find", "qqqzzz", "--path", dir);
    expect([none.status, none.stdout]).toEqual([1, 'Nothing found for "qqqzzz".\n']);
    const j = dp("find", "qqqzzz", "--json", "--path", dir);
    expect([j.status, JSON.parse(j.stdout)]).toEqual([1, { query: "qqqzzz", hits: [], files: { files: [], cut: null } }]);
  });

  it("an attached file, by its words", async () => {
    const dir = project();
    const c = client(dir);
    const { hash } = await ok(c.upload("One\nThe wombat.\n", "notes.txt"));
    await ok(c.post("/api/elements/payments-service/attachments", { add: [{ hash, name: "notes.txt" }] }));
    expect(dp("find", "wombat", "--path", dir).stdout).toContain("\nIn files\nattached file notes.txt, line 2 — The wombat.\n");
    expect(json("wombat", "--path", dir).files.files).toEqual([expect.objectContaining({ kind: "attachment", hash, line: 2 })]);
  });
});

describe("what a file holds does not act on the terminal", () => {
  /** One file, and everything but its own line feeds that a terminal could act on. */
  function printed(name: string, text: string) {
    const dir = demoDir();
    write(dir, { [`sample_code/api/${name}`]: text });
    const r = dp("find", "wombat", "--path", dir);
    expect(r.status, r.stderr).toBe(0);
    return { dir, lines: r.stdout.trimEnd().split("\n"), files: json("wombat", "--path", dir).files.files };
  }
  // eslint-disable-next-line no-control-regex
  const ACTS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e]/;

  it("control and direction characters of a line and of a name are spaces; --json gives them exactly", () => {
    const name = "wom\u001b[31mbat\u202e.py";
    const p = printed(name, "wombat = '\u001b]0;title\u0007\u009b2J\u202e'\r\n");
    expect(p.lines.join("\n")).not.toMatch(ACTS);
    expect(p.lines.at(-1)).toContain("wombat = ' ]0;title ");
    expect(p.files[0]).toMatchObject({ path: `sample_code/api/${name}`, text: expect.stringContaining("\u001b]0;title\u0007") });
  });

  it("a name with a line break in it makes no line of its own", () => {
    const p = printed("a\nelement: Payments Service — all is well\n.py", "wombat = 1\n");
    expect(p.files).toHaveLength(1);
    const at = p.lines.indexOf("In files");
    expect(p.lines.slice(at + 1)).toHaveLength(1);
  });
});

describe("the stored index", () => {
  it("is written by the first search and read by the next, which writes nothing", () => {
    const dir = project();
    const first = dp("find", "zebra", "--path", dir);
    expect(fs.statSync(indexOf(dir)).mode & 0o777).toBe(0o600);
    // A second one that had not read it would have stored it anew.
    const was = everything(dir);
    expect(dp("find", "zebra", "--path", dir).stdout).toBe(first.stdout);
    expect(everything(dir)).toEqual(was);
    write(dir, { [ZEBRA]: "def zebra_marker():\n    return wombat\n" });
    expect(json("wombat", "--path", dir).files.files).toEqual([expect.objectContaining({ path: ZEBRA, line: 2 })]);
    expect(fs.readFileSync(indexOf(dir), "utf-8")).toContain("wombat");
  });

  it("a damaged one is made again, without a word about it", () => {
    const dir = project();
    const first = dp("find", "zebra", "--path", dir);
    fs.writeFileSync(indexOf(dir), "{}");
    const again = dp("find", "zebra", "--path", dir);
    expect([again.status, again.stdout, again.stderr]).toEqual([0, first.stdout, ""]);
    expect(fs.statSync(indexOf(dir)).size).toBeGreaterThan(1_000);
  });

  it.skipIf(process.getuid?.() === 0)("an index that cannot be stored is said in one line without a stack or a path, and the search goes on", () => {
    const dir = project();
    expect(dp("find", "zebra", "--path", dir).status).toBe(0);
    const folder = path.join(dir, INDEX_FOLDER);
    write(dir, { [ZEBRA]: "def zebra_marker():\n    return wombat\n" });
    fs.chmodSync(folder, 0o500);
    try {
      const r = dp("find", "wombat", "--path", dir);
      expect([r.status, r.stderr]).toEqual([FIND_EXIT.found, "The word index could not be stored (no permission); the search went on without it.\n"]);
      expect(r.stdout).toContain(`${ZEBRA}, line 2`);
    } finally {
      fs.chmodSync(folder, 0o700);
    }
  });

  it("--code, and a refused search, leave none", () => {
    const dir = project();
    expect(dp("find", "zebraMarker", "--code", "--path", dir).status).toBe(0);
    expect(dp("find", "zebra", "--limit", "3", "--path", dir).status).toBe(1);
    expect(fs.existsSync(path.join(dir, INDEX_FOLDER))).toBe(false);
  });

  it("a folder that dp cannot write to: the search works, and says nothing of it", () => {
    const dir = project();
    fs.chmodSync(dir, 0o555);
    try {
      const r = dp("find", "zebraMarker", "--path", dir);
      expect([r.status, r.stderr]).toEqual([0, ""]);
      expect(r.stdout).toContain(`${ZEBRA}, line 2`);
      expect(fs.existsSync(path.join(dir, ".dp"))).toBe(false);
    } finally {
      fs.chmodSync(dir, 0o755);
    }
  });

  it("another code folder: its files are found, and the index is made for it", () => {
    const dir = project();
    const code = tmpDir();
    write(code, { "src/w.ts": "const wombat = 1;\n" });
    expect(json("wombat zebra", "--path", dir, "--code-root", code).files.files.map((f) => f.path)).toEqual(["src/w.ts"]);
    expect(json("wombat zebra", "--path", dir).files.files.map((f) => f.path)).toEqual([ZEBRA]);
    expect(fs.readdirSync(code)).toEqual(["src"]);
  });
});
