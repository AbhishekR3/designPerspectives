/** The chat's `where <name>` command (Wave 5a): one name-like token is the command, anything else is free text run as find; it searches the code through the file gate, builds no prompt and calls no backend; file chips, limits and the not-available answers. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { nameToken, parseCommand, runLine, type CommandContext } from "../../src/assistant/commands.js";
import { loadCorpus } from "../../src/assistant/help.js";
import { Project } from "../../src/core/project.js";
import { rolesFor } from "../../src/core/roles.js";
import { CODE_SEARCH_QUERY_MAX, type BmoCommandResult, type CodeSearchResult } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";

const line = (l: string) => `/api/bmo/command?line=${encodeURIComponent(l)}`;

function ctxOf(dir: string, search?: CommandContext["search"]): CommandContext {
  const p = new Project(dir);
  return { workspace: p.workspace, decisions: p.decisions, comments: [], roles: rolesFor(dir), corpus: loadCorpus(), ...(search ? { search } : {}) };
}

/** A code file with a name in two spellings, and a second file that holds it as part of a longer name. */
function project(): string {
  const dir = demoDir();
  fs.writeFileSync(path.join(dir, "sample_code/api/orders.py"), "def parse_order(x):\n    return x\n\nvalue = parse_order(1)\n");
  fs.writeFileSync(path.join(dir, "sample_code/api/more.py"), "def parseOrderBatch():\n    return 2\n");
  return dir;
}

describe("parseCommand", () => {
  it("where with exactly one name-like token is the command, with or without a slash", () => {
    for (const name of ["parseOrder", "parse_order", "Orders.create", "Order::save", "Order#total", "$scope", "my-fn", "a1"]) {
      expect(parseCommand(`where ${name}`), name).toEqual({ cmd: "where", args: name });
      expect(parseCommand(`/where ${name}`), name).toEqual({ cmd: "where", args: name });
    }
    expect(parseCommand("  WHERE   parseOrder ")).toEqual({ cmd: "where", args: "parseOrder" });
  });

  it("anything else after where is free text", () => {
    for (const text of ["where", "where parse order", "where is the payments code?", "where a.", "where .a", "where a::", "where a..b", "where a b"]) {
      expect(parseCommand(text), text).toEqual({ freeText: text.trim().replace(/\s+/g, " ") });
    }
  });

  it("nameToken is linear on a long odd token", () => {
    const t = Date.now();
    expect(nameToken(`${"a.".repeat(50_000)}!`)).toBe(false);
    expect(Date.now() - t).toBeLessThan(500);
  });
});

describe("runLine", () => {
  it("says where is not available without a search, and the problem in words when the gate gives one", () => {
    const dir = demoDir();
    const none = runLine("where parseOrder", ctxOf(dir));
    expect(none).toMatchObject({ command: "where", found: false, class: "computed" });
    expect(none.lines[0]?.text).toBe("where is not available here.");
    const bad = runLine(
      "where parseOrder",
      ctxOf(dir, () => ({ problem: "the intake has problems." })),
    );
    expect(bad.lines[0]?.text).toBe("The code cannot be searched: the intake has problems.");
    expect(bad.found).toBe(false);
  });

  it("a token longer than the search limit gives a not-found result that says the limit", () => {
    const r = runLine(
      `where ${"a".repeat(CODE_SEARCH_QUERY_MAX + 1)}`,
      ctxOf(demoDir(), () => ({ problem: "must not be called" })),
    );
    expect(r.found).toBe(false);
    expect(r.lines[0]?.text).toContain(`at most ${CODE_SEARCH_QUERY_MAX} characters`);
    expect(r.query.length).toBeLessThan(100);
  });

  it("a usage line names where", () => {
    expect(runLine("", ctxOf(demoDir())).lines.map((l) => l.text)).toContainEqual(expect.stringMatching(/^where <name>/));
  });
});

describe("the route", () => {
  it("finds the files through the search, with file chips at the first shown line, and calls no backend", async () => {
    const backend = fakeBackend({});
    const c = client(project(), { bmoBackend: backend });
    const r = (await ok(c.get(line("where parseOrder")))) as BmoCommandResult;
    expect(r).toMatchObject({ command: "where", query: "parseOrder", class: "computed", found: true, searchedInstead: false });
    expect(r.code?.files.map((f) => f.path)).toEqual(["sample_code/api/orders.py", "sample_code/api/more.py"]);
    const first = r.lines[0]!;
    expect(first.text).toBe("sample_code/api/orders.py: 2 lines, other naming style, looks like a definition");
    expect(first.chip).toEqual({ label: "sample_code/api/orders.py", target: { to: "file", path: "sample_code/api/orders.py", from: 1, to_: 1 } });
    expect(r.lines[1]?.text).toBe("  1: def parse_order(x):");
    const more = r.lines.find((l) => l.chip?.target.to === "file" && l.chip.target.path.endsWith("more.py"))!;
    expect(more.text).toContain("part of a longer name");
    expect(backend.calls).toEqual([]);
    // The same bytes twice, and the slash form is the same command.
    expect((await c.get(line("where parseOrder"))).text).toBe((await c.get(line("where parseOrder"))).text);
    expect(((await ok(c.get(line("/where parseOrder")))) as BmoCommandResult).code?.files).toHaveLength(2);
  });

  it("nothing found is a not-found result; files closed by the file gate or inside architecture/ are not searched", async () => {
    const dir = project();
    fs.writeFileSync(path.join(dir, "sample_code/api/.env"), "SECRET_PARSE_ORDER=1\n");
    fs.mkdirSync(path.join(dir, "architecture/import/handoff"), { recursive: true });
    fs.writeFileSync(path.join(dir, "architecture/import/handoff/prompt.md"), "parseOrder\n");
    const c = client(dir);
    const r = (await ok(c.get(line("where parseOrder")))) as BmoCommandResult;
    expect(r.code?.files.map((f) => f.path)).toEqual(["sample_code/api/orders.py", "sample_code/api/more.py"]);
    const none = (await ok(c.get(line("where zzzUnknownName")))) as BmoCommandResult;
    expect(none).toMatchObject({ found: false, command: "where" });
    expect(none.lines[0]?.text).toBe('No file of the code holds "zzzUnknownName".');
  });

  it("where with several words is run as find, and says so", async () => {
    const c = client(project());
    const r = (await ok(c.get(line("where parse order")))) as BmoCommandResult;
    expect(r).toMatchObject({ command: "find", searchedInstead: true });
    expect(r.code).toBeUndefined();
    const q = (await ok(c.get(line("where is the payments code?")))) as BmoCommandResult;
    expect(q.command).toBe("find");
  });

  it("a token over the limit answers in words, not with an error", async () => {
    const c = client(project());
    const r = (await ok(c.get(line(`where ${"x".repeat(CODE_SEARCH_QUERY_MAX + 50)}`)))) as BmoCommandResult;
    expect(r).toMatchObject({ command: "where", found: false });
    expect(r.lines[0]?.text).toContain(String(CODE_SEARCH_QUERY_MAX));
  });

  it("works at a draft and says nothing was built or sent (no LLM settings needed)", async () => {
    const c = client(project());
    const { id } = await ok(c.post("/api/drafts", { title: "W" }));
    const r = (await ok(c.at(`draft:${id}`).get(line("where parseOrder")))) as BmoCommandResult;
    expect(r.found).toBe(true);
  });
});

describe("the search result type", () => {
  it("is carried whole in `code`", async () => {
    const r = (await ok(client(project()).get(line("where parse_order")))) as BmoCommandResult;
    const code: CodeSearchResult = r.code!;
    expect(code).toMatchObject({ query: "parse_order", scope: null, more: false });
  });
});
