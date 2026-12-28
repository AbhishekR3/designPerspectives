/** Wave 2b: BMO's fixed commands (find, help, show, notes, decisions about): parsing, free text run as find, ambiguous names, byte-stable results, and the GET-only routes that never call a backend. */

import { describe, expect, it } from "vitest";
import { parseCommand, runLine, type CommandContext } from "../../src/assistant/commands.js";
import { loadCorpus } from "../../src/assistant/help.js";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { defaultSettings, writeSettings } from "../../src/assistant/settings.js";
import { rolesFor } from "../../src/core/roles.js";
import { Project } from "../../src/core/project.js";
import type { BmoCommandResult, CommentThread } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";

const thread: CommentThread = {
  id: "c-1",
  kind: "question",
  target: { type: "element", id: "api-application" },
  diagram: null,
  author: "Ed",
  at: "2026-01-01T10:00:00.000Z",
  text: "Why does the gateway retry zebra requests?",
  status: "open",
  replies: [{ id: "r-1", author: "Vi", at: "2026-01-02T10:00:00.000Z", text: "Because of the mainframe." }],
};

function ctxOf(dir: string, show = false): CommandContext {
  const p = new Project(dir);
  return {
    workspace: p.workspace,
    decisions: p.decisions,
    comments: [thread],
    roles: rolesFor(dir),
    corpus: loadCorpus(),
    ...(show ? { show: (t) => `pack for ${t.id}` } : {}),
  };
}

describe("parseCommand", () => {
  it("a command word starts a command; anything else is free text", () => {
    expect(parseCommand("find  payments api")).toEqual({ cmd: "find", args: "payments api" });
    expect(parseCommand("Notes")).toEqual({ cmd: "notes", args: "" });
    expect(parseCommand("decisions about api-application")).toEqual({ cmd: "decisions", args: "about api-application" });
    expect(parseCommand("why is the api slow?")).toEqual({ freeText: "why is the api slow?" });
  });

  it("a leading / is the same command; decisions without about is free text", () => {
    expect(parseCommand("/find payments")).toEqual({ cmd: "find", args: "payments" });
    expect(parseCommand(" /Notes ")).toEqual({ cmd: "notes", args: "" });
    expect(parseCommand("/decisions about api-application")).toEqual({ cmd: "decisions", args: "about api-application" });
    expect(parseCommand("decisions on caching")).toEqual({ freeText: "decisions on caching" });
    expect(parseCommand("decisions")).toEqual({ freeText: "decisions" });
    expect(parseCommand("decisions aboutness")).toEqual({ freeText: "decisions aboutness" });
    expect(parseCommand("decisions about")).toEqual({ cmd: "decisions", args: "about" });
    expect(parseCommand("/why is it slow")).toEqual({ freeText: "/why is it slow" });
  });
});

describe("the commands", () => {
  const dir = demoDir({ withSampleNotes: true });
  const c = ctxOf(dir, true);
  const lines = (r: BmoCommandResult) => r.lines.map((l) => l.text);

  it("every command gives the same result twice, computed and with no BMO label", () => {
    for (const line of ["find payments", "help drafts", "show api-application", "notes api-application", "notes", "decisions about payments-service", "what is zebra"]) {
      const a = runLine(line, c);
      expect(JSON.stringify(a), line).toBe(JSON.stringify(runLine(line, c)));
      expect(a.class).toBe("computed");
    }
  });

  it("find: names, comment threads (all of them) and roles are searched; hits are ranked, with chips for objects", () => {
    const r = runLine("find zebra", c);
    expect(r.found).toBe(true);
    expect(r.hits[0]).toMatchObject({ kind: "comment", id: "c-1", target: { to: "comment", id: "c-1" } });
    expect(runLine("find payments", c).hits.some((h) => h.kind === "element" && h.target?.to === "object")).toBe(true);
    expect(runLine("find architect", c).hits.some((h) => h.kind === "role")).toBe(true);
    expect(runLine("find zzzqq", c)).toMatchObject({ found: false, hits: [] });
    expect(runLine("find payments", c).hits.length).toBeLessThanOrEqual(20);
  });

  it("free text runs as find and says so", () => {
    const r = runLine("where is the zebra thing", c);
    expect(r).toMatchObject({ command: "find", searchedInstead: true });
    expect(runLine("find zebra", c).searchedInstead).toBe(false);
  });

  it("help searches the docs only", () => {
    const r = runLine("help draft", c);
    expect(r.found).toBe(true);
    expect(r.hits.every((h) => h.kind === "doc")).toBe(true);
  });

  it("show prints what the context callback gives; an unknown or ambiguous object lists what it is", () => {
    expect(runLine("show api-application", c).lines.map((l) => l.text)).toContain("pack for api-application");
    expect(runLine("show nothing-here", c).found).toBe(false);
    const dup = runLine("show landscape", c);
    expect(dup.found).toBe(true);
  });

  it("notes: an object's thread with its replies; decisions about an object", () => {
    const n = runLine("notes api-application", c);
    expect(lines(n).some((t) => t.startsWith("question by Ed (open)"))).toBe(true);
    expect(lines(n).some((t) => t.includes("reply by Vi"))).toBe(true);
    const d = runLine("decisions about payments-service", c);
    expect(d.found).toBe(true);
    expect(d.lines[1]!.chip?.target.to).toBe("decision");
    expect(runLine("decisions about", c).found).toBe(false);
  });

  it("decisions without about runs as find", () => {
    expect(runLine("decisions on caching", c)).toMatchObject({ command: "find", searchedInstead: true });
  });

  it("notes: a relationship's note is left out when its source or destination is hidden", () => {
    const rel = "fraud-check-client--fraud-detection-system";
    const ids = (r: BmoCommandResult) => r.lines.map((l) => (l.chip?.target.to === "object" ? l.chip.target.id : null));
    expect(ids(runLine("notes", c))).toContain(rel);
    const hiding = { ...c, hidden: { ids: new Set(["fraud-detection-system"]), paths: [] } };
    expect(ids(runLine("notes", hiding))).not.toContain(rel);
    expect(ids(runLine("notes", hiding))).toContain("single-page-application--sign-in-controller");
  });
});

describe("the routes", () => {
  it("are GET only, answer without BMO settings, and never call a backend", async () => {
    const dir = demoDir();
    const backend = fakeBackend({});
    const c = client(dir, { bmoBackend: backend });
    const f = await ok(c.get("/api/find?q=payments"));
    expect(f.hits.length).toBeGreaterThan(0);
    expect((await ok(c.get("/api/help/search?q=draft"))).hits[0]).toHaveProperty("heading");
    const cmd = await ok(c.get(`/api/bmo/command?line=${encodeURIComponent("find payments")}`));
    expect(cmd).toMatchObject({ command: "find", class: "computed", searchedInstead: false });
    const free = await ok(c.get(`/api/bmo/command?line=${encodeURIComponent("tell me about payments")}`));
    expect(free.searchedInstead).toBe(true);
    const md = await c.get("/api/context?target=api-application");
    expect(md.status).toBe(200);
    expect(md.headers.get("content-type")).toContain("text/markdown");
    expect(md.text).toContain("# Context for");
    expect((await ok(c.get("/api/context?target=landscape&format=json"))).target.id).toBe("landscape");
    expect((await c.get("/api/context?target=no-such")).status).toBe(404);
    expect((await c.get("/api/context?target=landscape&for=bogus")).status).toBe(422);
    expect((await c.get("/api/find")).status).toBe(422);
    // A long pasted chat line (up to the question limit) is searched; /api/find keeps its shorter limit.
    const long = `${"payments ".repeat(400)}`.slice(0, 3000);
    expect((await ok(c.get(`/api/bmo/command?line=${encodeURIComponent(long)}`))).command).toBe("find");
    expect((await c.get(`/api/bmo/command?line=${encodeURIComponent("x".repeat(4001))}`)).status).toBe(422);
    expect((await c.get(`/api/find?q=${encodeURIComponent(long)}`)).status).toBe(422);
    for (const route of ["/api/find?q=x", "/api/context?target=landscape", "/api/help/search?q=x", "/api/bmo/command?line=x"]) {
      expect((await c.post(route, {})).status, route).not.toBe(200);
    }
    expect(backend.calls).toEqual([]);
  });

  it("an excerpt of dp's docs is plain text, an image by its words, in find and in help", () => {
    const corpus = [{ id: "README.md#keep", file: "README.md", heading: "Keep every version", text: 'Press **Commit**.\n\n![The window "Commit the wombat".](docs/images/commit.png)' }];
    for (const line of ["find wombat", "help wombat"]) {
      const [hit] = runLine(line, { ...ctxOf(demoDir()), corpus }).hits.filter((h) => h.kind === "doc");
      expect(hit?.snippet, line).toBe('The window "Commit the wombat".');
    }
  });

  it("work with LLM use off", async () => {
    const dir = demoDir();
    writeSettings(dir, { ...defaultSettings(), enabled: false });
    const c = client(dir);
    expect((await ok(c.get("/api/find?q=payments"))).hits.length).toBeGreaterThan(0);
    expect((await ok(c.get("/api/context?target=landscape&format=json"))).blocks.length).toBeGreaterThan(0);
  });
});
