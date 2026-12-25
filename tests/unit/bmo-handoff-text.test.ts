/** Wave 25a: the route status, and BMO's handoff for every task that is not an import (text tasks, the chat, help, a decision from a draft): preview, write, read back, checked like a direct answer. */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { promptHash } from "../../src/assistant/backend.js";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { runsDir } from "../../src/assistant/providerBackend.js";
import { LLM_OFF, NEEDS_LLM, routeFor, writeSettings, type Credentials } from "../../src/assistant/settings.js";
import { CredentialStore } from "../../src/core/credentials.js";
import { removePermission } from "../../src/core/roles.js";
import { ROUTE_RULES } from "../../src/server/auth.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, ROLE_USERS, tmpDir, writeTestUsers } from "./helpers.js";

const DIAGRAM = "containers-internet-banking-system";
const EXPLAIN = { task: "explain", diagram: DIAGRAM, lens: "architect" };
const LINE = "Read architecture/import/handoff/bmo/prompt.md and follow it; write your answer to architecture/import/handoff/bmo/result.json.";
const GOOD = citedAnswer([{ text: "The API Application serves the banking data.", cites: [{ kind: "model", ref: "api-application" }] }]);
const FORGED = citedAnswer([{ text: "The Ledger Service settles every transfer.", cites: [{ kind: "model", ref: "ledger-service" }] }]);

const bmoDir = (dir: string) => path.join(dir, "architecture", "import", "handoff", "bmo");
const importHandoff = (dir: string) => path.join(dir, "architecture", "import", "handoff");
const writeResult = (dir: string, text: string) => fs.writeFileSync(path.join(bmoDir(dir), "result.json"), text);
const runLog = (dir: string): any[] => {
  const d = runsDir(path.join(dir, ".dp"));
  return fs.existsSync(d) ? fs.readdirSync(d).map((f) => JSON.parse(fs.readFileSync(path.join(d, f), "utf-8"))) : [];
};
/** Every file under `dir` with a hash of its content (the run log left out). */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const rel = path.relative(dir, p).split(path.sep).join("/");
      if (rel === ".dp/bmo/runs") continue;
      if (e.isDirectory()) walk(p);
      else out[rel] = createHash("sha1").update(fs.readFileSync(p)).digest("hex");
    }
  };
  walk(dir);
  return out;
}

/** Preview with route "handoff", then write the files; returns both answers. */
async function handoff(c: Client, body: Record<string, unknown>) {
  const pv = await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }));
  const offer = await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
  return { pv, offer };
}

const noCreds: Credentials = { list: () => ({ credentials: [] }) as any, get: () => null as any };

describe("the route status", () => {
  it("default: handoff, ready; direct with a local model: direct; direct without a key: none (needs an LLM); off: none", async () => {
    const dir = demoDir();
    const st = await ok(client(dir).get("/api/bmo"));
    expect(st).toMatchObject({ route: "handoff", routeReady: { ok: true }, backend: "handoff" });
    // canRun stays the direct check.
    expect(st.canRun.ok).toBe(false);

    writeSettings(dir, { enabled: true, backend: "direct", provider: "ollama", model: "llama3" });
    const direct = await ok(client(dir).get("/api/bmo"));
    expect(direct).toMatchObject({ route: "direct", routeReady: { ok: true }, canRun: { ok: true } });

    writeSettings(dir, { enabled: true, backend: "direct", provider: "anthropic" });
    const missing = await ok(client(dir).get("/api/bmo"));
    expect(missing.route).toBe("none");
    expect(missing.routeReady.ok).toBe(false);
    expect(missing.routeReady.reason).toContain(NEEDS_LLM);

    writeSettings(dir, { enabled: false });
    expect(await ok(client(dir).get("/api/bmo"))).toMatchObject({ route: "none", routeReady: { ok: false, reason: LLM_OFF } });
  });

  it("routeFor is the settings alone; a stored key makes the direct route ready", () => {
    const base = { enabled: true, backend: "direct" as const, passBudgetTokens: 100_000, timeoutSeconds: 180, keepPrompts: false, anthropicFallback: true };
    const dir0 = tmpDir();
    expect(routeFor({ ...base, backend: "handoff" }, noCreds, dir0)).toEqual({ route: "handoff", ready: { ok: true } });
    expect(routeFor({ ...base, provider: "anthropic" }, noCreds, dir0).route).toBe("none");
    const dir = tmpDir();
    const store = new CredentialStore(dir);
    store.add({ name: "claude", provider: "anthropic", value: "sk-ant-api03-PLANTEDKEY0123456789abcdefghijkl" });
    expect(routeFor({ ...base, provider: "anthropic" }, store, dir0)).toEqual({ route: "direct", ready: { ok: true } });
    expect(routeFor({ ...base, enabled: false, backend: "handoff" }, store, dir0)).toEqual({ route: "none", ready: { ok: false, reason: LLM_OFF } });
  });

  it("both new routes run with `bmo.run`", () => {
    expect(ROUTE_RULES["POST /api/bmo/handoff"]).toBe("bmo.run");
    expect(ROUTE_RULES["POST /api/bmo/handoff/result"]).toBe("bmo.run");
  });
});

describe("a text task by handoff", () => {
  it("preview (route handoff), write, read result.json back: checked and shown, nothing stored, the run logged as handoff", async () => {
    const dir = demoDir();
    const c = client(dir);
    const before = tree(path.join(dir, "architecture"));
    const { pv, offer } = await handoff(c, EXPLAIN);
    expect(pv.destination).toEqual({ provider: "handoff", model: null, host: null });
    expect(pv.template).toBe("explain-diagram@6");
    expect(pv.system).toContain("architecture/import/handoff/bmo/");
    expect(offer).toMatchObject({ task: "explain", output: "text", folder: "architecture/import/handoff/bmo", instruction: LINE, template: "explain-diagram@6" });
    // The files hold exactly the prompt that was previewed.
    expect(offer.hash).toBe(promptHash(pv.system, pv.user));
    expect(fs.readFileSync(path.join(bmoDir(dir), "prompt.md"), "utf-8")).toBe(offer.prompt);
    expect(offer.prompt).toContain(pv.user.trimEnd());
    expect(JSON.parse(fs.readFileSync(path.join(bmoDir(dir), "handoff.json"), "utf-8")).hash).toBe(offer.hash);
    expect(fs.readFileSync(path.join(dir, "architecture", "import", ".gitignore"), "utf-8")).toContain("handoff/");

    // Nothing yet: a plain refusal.
    const early = await c.post("/api/bmo/handoff/result", EXPLAIN);
    expect(early.status).toBe(409);
    expect(early.json().detail).toMatch(/no result yet/);

    writeResult(dir, GOOD);
    const res = await ok(c.post("/api/bmo/handoff/result", EXPLAIN));
    expect(res.output).toBe("text");
    expect(res.answer.shown).toHaveLength(1);
    expect(res.answer.shown[0].status).toBe("cited");
    expect(res.text).toContain("The API Application serves the banking data.");
    expect(runLog(dir)).toEqual([expect.objectContaining({ task: "explain", provider: "handoff", outcome: "ok", promptHash: offer.hash })]);
    // Only the handoff folder (and the import .gitignore) changed: no draft, no model file.
    const after = tree(path.join(dir, "architecture"));
    for (const k of Object.keys(after)) if (!k.startsWith("import/")) expect(after[k], k).toBe(before[k]);
    expect(fs.existsSync(path.join(dir, "architecture", "drafts"))).toBe(false);

    // A pasted reply goes through the same checks.
    const pasted = await ok(c.post("/api/bmo/handoff/result", { ...EXPLAIN, reply: GOOD }));
    expect(pasted.answer.shown).toHaveLength(1);
  });

  it("a wrong hash writes nothing; an answer for another prompt is refused as stale", async () => {
    const dir = demoDir();
    const c = client(dir);
    const r = await c.post("/api/bmo/handoff", { ...EXPLAIN, hash: "not-the-hash" });
    expect(r.status).toBe(409);
    expect(r.json().stale).toBe(true);
    expect(fs.existsSync(bmoDir(dir))).toBe(false);
    // The direct preview's hash is not the handoff's.
    const direct = await c.post("/api/bmo/preview", EXPLAIN);
    expect(direct.status).toBe(409); // the direct route is not ready by default
    await handoff(c, EXPLAIN);
    writeResult(dir, GOOD);
    // Another lens builds another prompt: the files were written for the first one.
    const other = await c.post("/api/bmo/handoff/result", { ...EXPLAIN, lens: "engineer" });
    expect(other.status).toBe(409);
    expect(other.json()).toEqual({ detail: "The answer was written for another prompt: write the files again.", stale: true });
    expect(runLog(dir)).toEqual([]);
  });

  it("a forged cite is held back", async () => {
    const dir = demoDir();
    const c = client(dir);
    await handoff(c, EXPLAIN);
    writeResult(dir, FORGED);
    const res = await ok(c.post("/api/bmo/handoff/result", EXPLAIN));
    expect(res.answer.shown).toEqual([]);
    expect(res.answer.heldBack).toHaveLength(1);
    expect(res.answer.heldBack[0].status).toBe("bad-cite");
  });

  it("an answer that is not the format is refused with the paste-back text", async () => {
    const dir = demoDir();
    const c = client(dir);
    await handoff(c, EXPLAIN);
    const r = await c.post("/api/bmo/handoff/result", { ...EXPLAIN, reply: "Sure! Here is my answer: the API is great." });
    expect(r.status).toBe(422);
    expect(r.json().pasteBack).toMatch(/dp could not use your answer/);
  });

  it("the chat: the file holds one question and its earlier turns", async () => {
    const dir = demoDir();
    const c = client(dir);
    const body = {
      task: "ask",
      text: "Which container reads the mainframe?",
      refs: ["api-application"],
      history: [
        { role: "you", text: "What does the API Application do?" },
        { role: "bmo", text: "It serves the single-page app." },
      ],
    };
    const { offer } = await handoff(c, body);
    const prompt = fs.readFileSync(path.join(bmoDir(dir), "prompt.md"), "utf-8");
    expect(prompt.match(/<<<DATA name="question"/g)).toHaveLength(1);
    expect(prompt.match(/<<<DATA name="earlier-conversation"/g)).toHaveLength(1);
    for (const t of [body.text, ...body.history.map((h) => h.text)]) expect(prompt).toContain(t);
    expect(offer.task).toBe("ask");
    writeResult(dir, GOOD);
    expect((await ok(c.post("/api/bmo/handoff/result", body))).output).toBe("text");
  });

  it("help by handoff", async () => {
    const dir = demoDir();
    const c = client(dir);
    const body = { task: "help", text: "How do I make a draft?" };
    const { offer } = await handoff(c, body);
    expect(offer.template).toBe("help@4");
    writeResult(dir, citedAnswer([{ text: "General advice." }]));
    expect((await ok(c.post("/api/bmo/handoff/result", body))).output).toBe("text");
  });

  it("the import tasks keep the Import page's handoff", async () => {
    const c = client(demoDir());
    const r = await c.post("/api/bmo/preview", { task: "import-level", level: "c2", route: "handoff" });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("dp scan --prompt, or on the Import page of the app");
    const labels = await c.post("/api/bmo/preview", { task: "suggest-labels", route: "handoff" });
    expect(labels.status).toBe(422);
    expect(labels.json().detail).toContain('on the Import page of the app, under "Use your own coding agent instead"');
    expect(labels.json().detail).not.toContain("dp scan"); // it writes the prompt of a level only
  });
});

describe("what the handoff never does", () => {
  it("with LLM use off nothing is built or written, even with a plugged-in backend", async () => {
    const dir = demoDir();
    writeSettings(dir, { enabled: false });
    const c = client(dir, { bmoBackend: fakeBackend({ explain: GOOD }) });
    const before = tree(dir);
    for (const [route, body] of [
      ["/api/bmo/preview", { ...EXPLAIN, route: "handoff" }],
      ["/api/bmo/handoff", { ...EXPLAIN, hash: "x" }],
      ["/api/bmo/handoff/result", EXPLAIN],
    ] as const) {
      const r = await c.post(route, body);
      expect(r.status, route).toBe(409);
      expect(r.json().detail).toBe(LLM_OFF);
    }
    expect(tree(dir)).toEqual(before);
    expect(fs.existsSync(bmoDir(dir))).toBe(false);
  });

  it("the import handoff in the parent folder survives a text handoff, and the other way round", async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.post("/api/import/scan"));
    await ok(c.post("/api/import/handoff", { task: "import-level", level: "c2" }));
    const parent = () => Object.fromEntries(Object.entries(tree(importHandoff(dir))).filter(([k]) => !k.startsWith("bmo/")));
    const imported = parent();
    expect(imported["handoff.json"]).toBeDefined();
    await handoff(c, EXPLAIN);
    writeResult(dir, GOOD);
    expect(parent()).toEqual(imported);
    // The Import page still sees its own handoff.
    expect((await ok(c.get("/api/import"))).handoff).toMatchObject({ task: "import-level" });
    const ours = tree(bmoDir(dir));
    await ok(c.post("/api/import/handoff", { task: "import-level", level: "c2" }));
    expect(tree(bmoDir(dir))).toEqual(ours);
  });

  it("a folder on the way that is a link is refused, and nothing is written through it", async () => {
    const dir = demoDir();
    const c = client(dir);
    const outside = tmpDir();
    fs.mkdirSync(importHandoff(dir), { recursive: true });
    fs.symlinkSync(outside, bmoDir(dir));
    const pv = await ok(c.post("/api/bmo/preview", { ...EXPLAIN, route: "handoff" }));
    const r = await c.post("/api/bmo/handoff", { ...EXPLAIN, hash: pv.hash });
    expect(r.status).toBe(422);
    expect(r.json().detail).toMatch(/plain folder/);
    expect(fs.readdirSync(outside)).toEqual([]);

    const dir2 = demoDir();
    const outside2 = tmpDir();
    fs.mkdirSync(path.dirname(importHandoff(dir2)), { recursive: true });
    fs.symlinkSync(outside2, importHandoff(dir2));
    const c2 = client(dir2);
    const pv2 = await ok(c2.post("/api/bmo/preview", { ...EXPLAIN, route: "handoff" }));
    expect((await c2.post("/api/bmo/handoff", { ...EXPLAIN, hash: pv2.hash })).status).toBe(422);
    expect(fs.readdirSync(outside2)).toEqual([]);
  });

  it("a read-only server writes no handoff", async () => {
    const dir = demoDir();
    const c = client(dir, { readOnly: true });
    const r = await c.post("/api/bmo/preview", { ...EXPLAIN, route: "handoff" });
    expect(r.status).toBe(403);
    expect((await c.post("/api/bmo/handoff", { ...EXPLAIN, hash: "x" })).status).toBe(403);
    expect(fs.existsSync(bmoDir(dir))).toBe(false);
  });
});

describe("who may hand off", () => {
  it("a role without `bmo.run` is refused on every handoff route", async () => {
    const dir = demoDir();
    writeTestUsers(dir, ROLE_USERS);
    removePermission(dir, ["viewer"], "bmo.run");
    const c = client(dir);
    const view = await c.as("viewer");
    for (const [route, body] of [
      ["/api/bmo/preview", { ...EXPLAIN, route: "handoff" }],
      ["/api/bmo/handoff", { ...EXPLAIN, hash: "x" }],
      ["/api/bmo/handoff/result", EXPLAIN],
    ] as const) {
      const r = await view.post(route, body);
      expect(r.status, route).toBe(403);
      expect(r.json().detail).toMatch(/bmo\.run/);
    }
    expect(fs.existsSync(bmoDir(dir))).toBe(false);
  });

  it("a decision from a draft needs the right to edit that draft, and lands in it as proposed", async () => {
    const dir = demoDir();
    const c = client(dir, { users: [...ROLE_USERS, { name: "engineer2", role: "engineer" }] });
    const eng = await c.as("engineer");
    const eng2 = await c.as("engineer2");
    const { id } = await ok(eng.post("/api/drafts", { title: "Add a ledger" }));
    const on = eng.at(`draft:${id}`);
    await ok(on.post("/api/elements", { kind: "container", parentId: "internet-banking-system", name: "Ledger" }));
    const body = { task: "decision-from-draft" };
    const denied = await eng2.at(`draft:${id}`).post("/api/bmo/preview", { ...body, route: "handoff" });
    expect(denied.status).toBe(403);
    expect((await eng2.at(`draft:${id}`).post("/api/bmo/handoff/result", body)).status).toBe(403);
    const { offer } = await handoff(on, body);
    expect(offer).toMatchObject({ output: "decision", template: "decision-from-draft@2" });
    writeResult(
      dir,
      JSON.stringify({
        title: "Separate ledger service",
        context: "The API writes balances.",
        decision: "Move ledger writes out.",
        alternatives: [{ name: "Keep it", whyNot: "Couples releases." }],
        affects: [],
      }),
    );
    const res = await ok(on.post("/api/bmo/handoff/result", body));
    expect(res.output).toBe("decision");
    expect((await ok(on.get("/api/decisions"))).some((d: any) => d.id === res.decision.id && d.status === "proposed")).toBe(true);
  });

  it("works in a hub, in the project X-DP-Project names", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const { app: hubApp } = createHubApp(dir);
    const on = new Client("", {}, hubApp, { "X-DP-Project": "payments" });
    const st = await ok(on.get("/api/bmo"));
    expect(st.route).toBe("handoff");
    const ws = await ok(on.get("/api/state"));
    const diagram = ws.diagrams.find((d: any) => d.key.startsWith("containers-"))?.key ?? "landscape";
    const body = { task: "explain", diagram, lens: "architect" };
    await handoff(on, body);
    const folder = bmoDir(path.join(dir, "payments"));
    expect(fs.existsSync(path.join(folder, "prompt.md"))).toBe(true);
    fs.writeFileSync(path.join(folder, "result.json"), citedAnswer([{ text: "General advice." }]));
    expect((await ok(on.post("/api/bmo/handoff/result", body))).output).toBe("text");
  });
});

describe("dp bmo run with the backend handoff", () => {
  const tsx = path.resolve("node_modules", ".bin", "tsx");
  const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });

  it("prints the handoff preview, --yes-send writes the files and the one line, --read-result prints the checked answer", () => {
    const dir = demoDir();
    const args = ["bmo", "run", "explain", dir, "--diagram", DIAGRAM];
    const pv = dp(...args);
    expect(pv.status).toBe(1);
    expect(pv.stderr).toContain("would be written to architecture/import/handoff/bmo/");
    expect(pv.stderr).toContain("Nothing was written.");
    expect(fs.existsSync(bmoDir(dir))).toBe(false);
    const early = dp(...args, "--read-result");
    expect(early.status).toBe(1);
    expect(early.stderr).toMatch(/No BMO handoff has been written yet/);

    const w = dp(...args, "--yes-send");
    expect(w.status, w.stderr).toBe(0);
    expect(w.stdout.trim()).toBe(LINE);
    writeResult(dir, GOOD);
    const r = dp(...args, "--read-result");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("- The API Application serves the banking data. [model: api-application]");
    expect(r.stderr).toContain("BMO · handoff ·");
    expect(r.stderr).toContain("dp reads the answer in architecture/import/handoff/bmo/");
    expect(r.stderr).not.toContain("would be written");
    // Another prompt (another lens): refused.
    const other = dp(...args, "--lens", "engineer", "--read-result");
    expect(other.status).toBe(1);
    expect(other.stderr).toContain("The answer was written for another prompt");
    // ask takes --question.
    const ask = dp("bmo", "run", "ask", dir, "--question", "What does the API do?", "--element", "api-application", "--yes-send");
    expect(ask.status, ask.stderr).toBe(0);
    expect(fs.readFileSync(path.join(bmoDir(dir), "prompt.md"), "utf-8")).toContain("What does the API do?");
  });

  it("an import task is sent to where its prompt can be written: dp scan --prompt writes a level only", () => {
    const dir = demoDir();
    const level = dp("bmo", "run", "import-level", dir, "--level", "c2");
    expect([level.status, level.stderr]).toEqual([1, expect.stringContaining("write its prompt with dp scan --prompt, or on the Import page of the app.")]);
    const labels = dp("bmo", "run", "suggest-labels", dir);
    expect([labels.status, labels.stderr]).toEqual([1, expect.stringContaining('write its prompt on the Import page of the app, under "Use your own coding agent instead".')]);
    expect(labels.stderr).not.toContain("dp scan");
  });
});
