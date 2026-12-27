/** `dp find --code [--scope ID] [--limit N]` (Wave 5a): the code folder only, text blocks or the exact search result as JSON (byte-stable), exit 0 and 1, the refusals on standard error, and --code apart from --code-root. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FIND_EXIT } from "../../src/cli.js";
import { CODE_SEARCH_LIMIT_MAX, CODE_SEARCH_QUERY_MAX, type CodeSearchResult } from "../../src/shared/types.js";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import { demoDir, tmpDir } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });

/** The demo with a code file, the same name in the handoff prompt, and the API Application's code paths set to the code file. */
function project(): string {
  const dir = demoDir();
  fs.writeFileSync(path.join(dir, "sample_code/api/zebra.py"), "def zebra_marker():\n    return 1\n\nx = zebra_marker()\n");
  fs.mkdirSync(path.join(dir, "architecture/import/handoff"), { recursive: true });
  fs.writeFileSync(path.join(dir, "architecture/import/handoff/prompt.md"), "zebraMarker\n");
  const file = path.join(dir, "architecture", "workspace.json");
  const ws = readWorkspace(file);
  const api = ws.model.softwareSystems.flatMap((s) => s.containers ?? []).find((c) => c.id === "api-application")!;
  api.properties = { ...(api.properties ?? {}), "dp.code.paths": JSON.stringify(["sample_code/api/zebra.py"]) };
  atomicWrite(file, dumpWorkspace(ws));
  return dir;
}

describe("dp find --code", () => {
  it("prints one block per file with its lines, exit 0, the same twice, and skips architecture/", () => {
    const dir = project();
    const a = dp("find", "zebraMarker", "--code", "--path", dir);
    expect(a.status, a.stderr).toBe(FIND_EXIT.found);
    expect(a.stdout).toBe("sample_code/api/zebra.py  (2 lines, other naming style, looks like a definition at line 1)\n  1: def zebra_marker():\n  4: x = zebra_marker()\n");
    expect(dp("find", "zebraMarker", "--code", "--path", dir).stdout).toBe(a.stdout);
  });

  it("prints what a terminal acts on in the code as spaces, and --json gives the text exactly", () => {
    const dir = project();
    fs.writeFileSync(path.join(dir, "sample_code/api/zebra.py"), "zebra_marker = '\u001b[31mred\u001b[0m'\r\n");
    const t = dp("find", "zebraMarker", "--code", "--path", dir);
    expect(t.status, t.stderr).toBe(FIND_EXIT.found);
    // eslint-disable-next-line no-control-regex
    expect(t.stdout).not.toMatch(/[\u0000-\u0008\u000b-\u001f]/);
    expect(t.stdout).toContain("  1: zebra_marker = ' [31mred [0m'");
    const j = JSON.parse(dp("find", "zebraMarker", "--code", "--json", "--path", dir).stdout) as CodeSearchResult;
    expect(j.files[0]?.lines[0]?.text).toContain("\u001b[31mred");
  });

  it("--json is the CodeSearchResult exactly, byte-stable over two runs", () => {
    const dir = project();
    const a = dp("find", "zebraMarker", "--code", "--json", "--path", dir);
    const b = dp("find", "zebraMarker", "--code", "--json", "--path", dir);
    expect(a.status, a.stderr).toBe(0);
    expect(a.stdout).toBe(b.stdout);
    const r = JSON.parse(a.stdout) as CodeSearchResult;
    expect(a.stdout).toBe(JSON.stringify(r, null, 2) + "\n");
    expect(r).toMatchObject({ query: "zebraMarker", scope: null, more: false, cut: null });
    expect(r.files.map((f) => f.path)).toEqual(["sample_code/api/zebra.py"]);
  });

  it("exit 1 when nothing is found, with the JSON still printed", () => {
    const dir = project();
    const t = dp("find", "zzzNoSuchName", "--code", "--path", dir);
    expect([t.status, t.stdout]).toEqual([FIND_EXIT.none, 'No file of the code holds "zzzNoSuchName".\n']);
    const j = dp("find", "zzzNoSuchName", "--code", "--json", "--path", dir);
    expect(j.status).toBe(FIND_EXIT.none);
    expect(JSON.parse(j.stdout).files).toEqual([]);
  });

  it("--scope bounds the search to an element's code paths; --limit cuts the files", () => {
    const dir = project();
    const s = JSON.parse(dp("find", "def", "--code", "--json", "--scope", "api-application", "--path", dir).stdout) as CodeSearchResult;
    expect(s.scope).toBe("api-application");
    expect(s.files.map((f) => f.path)).toEqual(["sample_code/api/zebra.py"]);
    const l = JSON.parse(dp("find", "def", "--code", "--json", "--limit", "1", "--path", dir).stdout) as CodeSearchResult;
    expect([l.files.length, l.more]).toEqual([1, true]);
  });

  it("refuses an unknown scope, a scope with no code paths, a bad limit, a long query and a closed intake with a reason on standard error and exit 1", () => {
    const dir = project();
    const scope = dp("find", "def", "--code", "--scope", "no-such", "--path", dir);
    expect([scope.status, scope.stdout, scope.stderr]).toEqual([1, "", 'No element "no-such" in this model (--scope takes an element ID).\n']);
    // An element with no code paths has no code to search: refused, never "no file holds it".
    const bare = dp("find", "def", "--code", "--scope", "personal-banking-customer", "--path", dir);
    expect([bare.status, bare.stdout, bare.stderr]).toEqual([1, "", '"Personal Banking Customer" has no code paths, so it has no code to search: map its code first.\n']);
    for (const limit of ["0", "x", "1.5", String(CODE_SEARCH_LIMIT_MAX + 1)]) {
      const r = dp("find", "def", "--code", "--limit", limit, "--path", dir);
      expect([limit, r.status, r.stdout, r.stderr]).toEqual([limit, 1, "", `--limit must be a whole number from 1 to ${CODE_SEARCH_LIMIT_MAX}.\n`]);
    }
    const long = dp("find", "a".repeat(CODE_SEARCH_QUERY_MAX + 1), "--code", "--path", dir);
    expect([long.status, long.stdout, long.stderr]).toEqual([1, "", `A code search can be at most ${CODE_SEARCH_QUERY_MAX} characters.\n`]);
    fs.mkdirSync(path.join(dir, "architecture/import"), { recursive: true });
    fs.writeFileSync(path.join(dir, "architecture/import/intake.json"), "{ not json");
    const gate = dp("find", "zebra", "--code", "--path", dir);
    expect([gate.status, gate.stdout]).toEqual([1, ""]);
    expect(gate.stderr).toMatch(/^The code cannot be searched: the import intake or ignore list has problems/);
  });

  it("--scope and --limit without --code are refused, and nothing is searched", () => {
    const dir = project();
    for (const extra of [
      ["--scope", "api-application"],
      ["--limit", "5"],
    ]) {
      const r = dp("find", "payments", ...extra, "--path", dir);
      expect([extra[0], r.status, r.stdout]).toEqual([extra[0], 1, ""]);
      expect(r.stderr).toContain("go with --code");
    }
  });

  it("a folder with no model exits 2, as the other find does", () => {
    expect(dp("find", "x", "--code", "--path", tmpDir()).status).toBe(2);
  });
});

describe("--code and --code-root", () => {
  it("are two flags: --code-root alone still searches the model, and the two together search that folder", () => {
    const dir = project();
    const plain = dp("find", "payments", "--code-root", path.join(dir, "sample_code"), "--path", dir);
    expect(plain.status, plain.stderr).toBe(0);
    expect(plain.stdout).toContain("Payments Service");
    const both = dp("find", "zebraMarker", "--code", "--code-root", path.join(dir, "sample_code"), "--json", "--path", dir);
    expect(both.status, both.stderr).toBe(0);
    expect((JSON.parse(both.stdout) as CodeSearchResult).files.map((f) => f.path)).toEqual(["api/zebra.py"]);
  });
});

describe("the search without --code", () => {
  it("prints a --json of {query, hits, files}: the model first, then what is in files", () => {
    const dir = project();
    expect(Object.keys(JSON.parse(dp("find", "payments", "--json", "--path", dir).stdout))).toEqual(["query", "hits", "files"]);
  });
});
