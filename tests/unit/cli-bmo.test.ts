/** `dp bmo status | set | run`: the settings file, the endpoint rules, and a run against a local stand-in for Ollama (no real network). */

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { PROMPT_VERSION, TEMPLATES } from "../../src/assistant/prompts.js";
import { CredentialStore } from "../../src/core/credentials.js";
import { demoDir } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const KEY = "sk-ant-api03-PLANTEDKEY0123456789abcdefghijkl";

interface Out {
  status: number | null;
  stdout: string;
  stderr: string;
}
/** Run `dp` without blocking this process, so a stand-in server in it can answer. */
function dp(...args: string[]): Promise<Out> {
  return new Promise((resolve) => {
    const child = spawn(tsx, ["src/cli.ts", ...args], { env: { ...process.env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

const settingsFile = (dir: string) => path.join(dir, ".dp", "bmo.json");
const readSettingsFile = (dir: string) => JSON.parse(fs.readFileSync(settingsFile(dir), "utf-8"));
const runFiles = (dir: string) => {
  const d = path.join(dir, ".dp", "bmo", "runs");
  return fs.existsSync(d) ? fs.readdirSync(d) : [];
};
/** The model files of a project, to see that a text run changed nothing. */
function modelFiles(dir: string): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = fs.statSync(p).mtimeMs;
    }
  };
  walk(path.join(dir, "architecture"));
  return out;
}

// ------------------------------------------------------------------ a stand-in for Ollama on this computer

let server: http.Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

/** Listens on a free local port; `answer` is the text it returns for each chat request. `status`: answer with this HTTP error instead. */
async function ollama(answer: () => string, status?: number): Promise<{ endpoint: string; requests: { url: string; body: any }[] }> {
  const requests: { url: string; body: any }[] = [];
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      requests.push({ url: req.url ?? "", body: JSON.parse(raw || "null") });
      res.setHeader("content-type", "application/json");
      if (status) {
        res.statusCode = status;
        res.end(JSON.stringify({ error: "model not loaded" }));
        return;
      }
      res.end(JSON.stringify({ model: "llama3", message: { role: "assistant", content: answer() }, done: true, done_reason: "stop", prompt_eval_count: 321, eval_count: 12 }));
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return { endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}

describe("dp bmo status and set", () => {
  it("is on by default and ready through the person's own agent (the handoff route)", async () => {
    const dir = demoDir();
    const r = await dp("bmo", "status", dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("LLM use: on.");
    expect(r.stdout).toContain("route: handoff");
    expect(r.stdout).toContain("backend:     handoff");
    expect(r.stdout).toContain("Ready through your own agent or chat app: dp writes the prompt to a file and reads the answer back.");
    const j = JSON.parse((await dp("bmo", "status", dir, "--json")).stdout);
    expect(j).toMatchObject({ enabled: true, backend: "handoff", provider: null, canRun: { ok: false }, route: "handoff", routeReady: { ok: true } });
    expect(fs.existsSync(settingsFile(dir))).toBe(false);
  });

  it("set writes .dp/bmo.json (mode 0600), changes only what is given, and status never shows a key", async () => {
    const dir = demoDir();
    new CredentialStore(dir).add({ name: "anthropic-key", provider: "anthropic", value: KEY });
    const r = await dp("bmo", "set", dir, "--enabled", "--backend", "direct", "--provider", "anthropic", "--credential", "anthropic-key", "--budget", "50000");
    expect(r.status, r.stderr).toBe(0);
    expect(fs.statSync(settingsFile(dir)).mode & 0o777).toBe(0o600);
    // `enabled` is written every time.
    expect(readSettingsFile(dir)).toEqual({ enabled: true, backend: "direct", provider: "anthropic", credential: "anthropic-key", passBudgetTokens: 50000 });
    // A second set keeps the rest.
    expect((await dp("bmo", "set", dir, "--model", "claude-sonnet-5-5")).status).toBe(0);
    expect(readSettingsFile(dir)).toMatchObject({ provider: "anthropic", model: "claude-sonnet-5-5", passBudgetTokens: 50000 });
    const st = await dp("bmo", "status", dir);
    expect(st.stdout).toContain("LLM use: on.");
    expect(st.stdout).toContain("sends to:    api.anthropic.com");
    expect(st.stdout).toContain("credential:  anthropic-key");
    expect(st.stdout).toContain("A run is possible.");
    for (const out of [st.stdout, st.stderr, (await dp("bmo", "status", dir, "--json")).stdout, r.stdout, r.stderr]) expect(out).not.toContain(KEY);
    expect((await dp("bmo", "set", dir, "--disabled")).status).toBe(0);
    expect(readSettingsFile(dir).enabled).toBe(false);
  });

  it("refuses an endpoint the rules do not allow, and leaves the file as it was", async () => {
    const dir = demoDir();
    expect((await dp("bmo", "set", dir, "--backend", "direct", "--provider", "ollama", "--model", "llama3")).status).toBe(0);
    const before = fs.readFileSync(settingsFile(dir), "utf-8");
    const plain = await dp("bmo", "set", dir, "--endpoint", "http://models.example.com");
    expect(plain.status).toBe(1);
    expect(plain.stderr).toMatch(/must use https/);
    const local = await dp("bmo", "set", dir, "--endpoint", "http://localhost:9999");
    expect(local.status, local.stderr).toBe(0);
    expect(readSettingsFile(dir).endpoint).toBe("http://localhost:9999");
    expect((await dp("bmo", "set", dir, "--endpoint", "http://u:p@localhost:9999")).status).toBe(1);

    expect((await dp("bmo", "set", dir, "--clear-endpoint", "--provider", "anthropic")).status).toBe(0);
    const cloud = await dp("bmo", "set", dir, "--endpoint", "https://gateway.example.com/anthropic");
    expect(cloud.status).toBe(1);
    expect(cloud.stderr).toMatch(/allowCustomEndpoint/);
    const gateway = await dp("bmo", "set", dir, "--endpoint", "https://gateway.example.com/anthropic", "--allow-custom-endpoint");
    expect(gateway.status, gateway.stderr).toBe(0);
    expect(readSettingsFile(dir)).toMatchObject({ endpoint: "https://gateway.example.com/anthropic", allowCustomEndpoint: true });
    expect(before).toContain("ollama");

    for (const bad of [
      ["--enabled", "--disabled"],
      ["--roles", "architect,boss"],
      ["--budget", "five"],
      ["--endpoint", "https://a.example", "--clear-endpoint"],
      ["--provider", "mystery"],
    ]) {
      const r = await dp("bmo", "set", dir, ...bad);
      expect(r.status, bad.join(" ")).toBe(1);
    }
  });
});

describe("dp bmo run", () => {
  async function enable(dir: string, endpoint: string, extra: string[] = []): Promise<void> {
    const r = await dp("bmo", "set", dir, "--enabled", "--backend", "direct", "--provider", "ollama", "--model", "llama3", "--endpoint", endpoint, ...extra);
    expect(r.status, r.stderr).toBe(0);
  }

  it("by default sends nothing: --yes-send writes BMO's handoff for the person's own agent instead", async () => {
    const dir = demoDir();
    const r = await dp("bmo", "run", "explain", dir, "--diagram", "landscape", "--yes-send");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe("Read architecture/import/handoff/bmo/prompt.md and follow it; write your answer to architecture/import/handoff/bmo/result.json.");
    expect(fs.existsSync(path.join(dir, "architecture", "import", "handoff", "bmo", "prompt.md"))).toBe(true);
    expect(runFiles(dir)).toEqual([]);
  });

  it("refuses while LLM use is explicitly off", async () => {
    const dir = demoDir();
    expect((await dp("bmo", "set", dir, "--disabled")).status).toBe(0);
    const r = await dp("bmo", "run", "explain", dir, "--diagram", "landscape");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("BMO cannot run: LLM use is off in the BMO settings.");
  });

  it("without --yes-send shows what would be sent and sends nothing (exit 1)", async () => {
    const dir = demoDir();
    const stand = await ollama(() => "never asked");
    await enable(dir, stand.endpoint);
    const r = await dp("bmo", "run", "explain", dir, "--diagram", "containers-internet-banking-system");
    expect(r.status).toBe(1);
    const host = new URL(stand.endpoint).host;
    expect(r.stderr).toContain(`task explain (template explain-diagram@${TEMPLATES["explain-diagram"].version}, prompt ${PROMPT_VERSION}) would be sent to ollama llama3 at ${host}.`);
    expect(r.stderr).toMatch(/Files in the prompt: 0\./);
    expect(r.stderr).toMatch(/Estimated input: about \d+ tokens/);
    expect(r.stderr).toContain("Nothing was sent. Run the same command with --yes-send");
    expect(r.stdout).toBe("");
    expect(stand.requests).toEqual([]);
    expect(runFiles(dir)).toEqual([]);

    const shown = await dp("bmo", "run", "explain", dir, "--diagram", "landscape", "--show-prompt");
    expect(shown.status).toBe(1);
    expect(shown.stderr).toContain("--- system ---");
    expect(shown.stderr).toContain("Lens: Architect");
    expect(stand.requests).toEqual([]);
    // A wrong selector is a plain message, not a stack.
    const bad = await dp("bmo", "run", "explain", dir, "--diagram", "context-nowhere");
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/No diagram/);
    expect((await dp("bmo", "run", "nonsense", dir)).status).toBe(1);
  });

  it("with --yes-send sends exactly the shown prompt, prints a text answer to stdout, stores nothing but the run log", async () => {
    const dir = demoDir();
    const stand = await ollama(() => citedAnswer([{ text: "Two boxes talk to each other." }]));
    await enable(dir, stand.endpoint);
    const before = modelFiles(dir);
    const r = await dp("bmo", "run", "explain", dir, "--element", "api-application", "--lens", "overview", "--yes-send");
    expect(r.status, r.stderr).toBe(0);
    // Standard output: the statements shown, with their cite marks ("general": it names nothing from the material).
    expect(r.stdout).toBe("- Two boxes talk to each other. (general)\n");
    expect(r.stderr).toContain("BMO · ollama/llama3 · 0 of 1 statement cited · not checked by a person");
    expect(r.stderr).toContain("Used 321 input and 12 output tokens");
    expect(stand.requests).toHaveLength(1);
    expect(stand.requests[0]!.url).toBe("/api/chat");
    expect(stand.requests[0]!.body.messages[1].content).toContain("Object: container api-application");
    expect(stand.requests[0]!.body.messages[1].content).toContain("Lens: Architect"); // the Overview lens is gone (Wave 26): asking for it means Architect
    expect(modelFiles(dir)).toEqual(before);
    const runs = runFiles(dir);
    expect(runs).toEqual(["1.json"]);
    const log = fs.readFileSync(path.join(dir, ".dp", "bmo", "runs", "1.json"), "utf-8");
    expect(JSON.parse(log)).toMatchObject({ task: "explain", provider: "ollama", model: "llama3", outcome: "ok", usage: { inputTokens: 321, outputTokens: 12 } });
    expect(log).not.toContain("Two boxes");
    // The prompt is not in the log (the pack's manifest names what was left out, by ID, but not the text sent).
    expect(log).not.toContain("Object: container api-application");
  });

  it("describe-to-model reads --text-file and prints the new draft's ID; an unusable answer exits 1 with the text to paste back", async () => {
    const dir = demoDir();
    const file = path.join(dir, "description.txt");
    fs.writeFileSync(file, "Customers pay through the Ledger Service, which writes to the database.");
    const user = (note: string) => [{ kind: "user", note }];
    const good = JSON.stringify({
      schemaVersion: 1,
      level: "all",
      objects: [{ id: "ledger-service", type: "container", name: "Ledger Service", parent: "internet-banking-system", evidence: user("the Ledger Service") }],
      relationships: [{ source: "ledger-service", target: "database", description: "Writes ledger entries to", evidence: user("writes to the database") }],
    });
    let answer = good;
    const stand = await ollama(() => answer);
    await enable(dir, stand.endpoint);
    const r = await dp("bmo", "run", "describe-to-model", dir, "--text-file", file, "--yes-send");
    expect(r.status, r.stderr).toBe(0);
    const id = r.stdout.trim();
    expect(fs.existsSync(path.join(dir, "architecture", "drafts", id, "workspace.json"))).toBe(true);
    expect(stand.requests[0]!.body.format).toBeTruthy(); // the answer schema went along
    expect(stand.requests[0]!.body.messages[1].content).toContain("Ledger Service, which writes");
    const drafts = fs.readdirSync(path.join(dir, "architecture", "drafts"));

    answer = JSON.stringify({ schemaVersion: 1, level: "all", objects: [], relationships: [{ source: "nope", target: "database", description: "Uses" }] });
    const bad = await dp("bmo", "run", "describe-to-model", dir, "--text-file", file, "--yes-send");
    expect(bad.status).toBe(1);
    expect(bad.stdout).toBe("");
    expect(bad.stderr).toContain("could not be used");
    expect(bad.stderr).toContain("dp could not use your answer (task describe-to-model");
    expect(fs.readdirSync(path.join(dir, "architecture", "drafts"))).toEqual(drafts);
    expect(runFiles(dir)).toHaveLength(2);
  });

  it("propose-key-code prints the rows dp checked to stdout and the rest, with why, to stderr; nothing is pinned (Wave 5a)", async () => {
    const dir = demoDir();
    const session = "sample_code/payments/session.ts";
    const stand = await ollama(() =>
      citedAnswer([
        { text: "sessionUser checks the session of every request.", cites: [{ kind: "file", ref: session, lines: "7-11", quote: "sessionUser" }] },
        { text: "The orchestrator runs the payment.", cites: [{ kind: "file", ref: "sample_code/payments/orchestrator.ts", lines: "1-5", quote: "runPayment" }] },
      ]),
    );
    await enable(dir, stand.endpoint);
    const before = modelFiles(dir);
    const r = await dp("bmo", "run", "propose-key-code", dir, "--element", "payments-controller", "--yes-send");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`\nKey code to pin (checked by dp against the code that was sent):\n- ${session}: sessionUser (line 7)\n`);
    expect(r.stdout).not.toContain("orchestrator.ts:");
    expect(r.stderr).toContain("1 proposed key code row dp could not check (cannot be pinned):");
    expect(r.stderr).toMatch(/ {2}sample_code\/payments\/orchestrator\.ts: runPayment \(The cite does not hold: .+\)/);
    expect(r.stderr).toContain("Pin a row in the element's Key code section in dp serve.");
    expect(modelFiles(dir)).toEqual(before);
  });

  it("the preview prints file names and the prompt with what a terminal acts on as spaces", async () => {
    const dir = demoDir();
    const model = path.join(dir, "architecture/workspace.json");
    const paths = '[\\"sample_code/pipeline/mask_pii.py\\"]';
    const text = fs.readFileSync(model, "utf-8");
    expect(text).toContain(paths);
    fs.writeFileSync(model, text.replaceAll(paths, '[\\"sample_code/pipeline\\"]'));
    fs.writeFileSync(path.join(dir, "sample_code/pipeline/\u001b[1A\u001b[2Khidden.py"), "COLOUR = '\u001b[31mred'\n");
    const r = await dp("bmo", "run", "propose-key-code", dir, "--element", "pii-masker", "--show-prompt");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/^ {2}sample_code\/pipeline\/ \[1A \[2Khidden\.py {2}\d+ bytes/m);
    expect(r.stderr).toContain("COLOUR = ' [31mred'");
    expect(r.stderr).not.toContain("\u001b");
  });

  it("resolve-imports prints the rows dp checked to stdout and the rest, with why, to stderr; nothing is saved (Wave 5b)", async () => {
    const dir = demoDir();
    const importer = "sample_code/pipeline/mask_pii.py";
    const [events, logs] = ["sample_code/libs_events/common/masking.py", "sample_code/libs_logs/common/masking.py"];
    fs.writeFileSync(path.join(dir, importer), "import common.masking\nimport common.tools\n");
    for (const f of [events, logs, events.replace("masking", "tools"), logs.replace("masking", "tools")]) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), "def redact(value):\n    return value\n");
    }
    const two = (text: string, line: string, target: string) => ({
      text,
      cites: [
        { kind: "file" as const, ref: importer, lines: line },
        { kind: "file" as const, ref: target, lines: "1-2" },
      ],
    });
    const stand = await ollama(() => citedAnswer([two("It redacts an event.", "1", events), two("A file that was never sent.", "2", "sample_code/nope.py")]));
    await enable(dir, stand.endpoint);
    const before = modelFiles(dir);
    const r = await dp("bmo", "run", "resolve-imports", dir, "--element", "pii-masker", "--yes-send");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`\nWhich file each import means (checked by dp against the code that was sent):\n- ${importer}:1 imports "common.masking": ${events} (It redacts an event.)\n`);
    expect(r.stdout).not.toContain("nope.py");
    expect(r.stderr).toContain("1 answer about an import dp could not check:");
    expect(r.stderr).toMatch(/ {2}sample_code\/pipeline\/mask_pii\.py:2 imports "common\.tools" \(A cite does not hold: .+\)/);
    expect(r.stderr).toContain("This is only shown: dp draws no line from it and saves nothing.");
    expect(modelFiles(dir)).toEqual(before);
  });
});

describe("dp bmo eval", () => {
  const CASE = "explain/payments-service";
  const GOOD = (key: string) => path.resolve("demo", "bmo-eval", "answers", key, "good.txt");
  const evalPath = (dir: string, ...p: string[]) => path.join(dir, ".dp", "bmo", "eval", ...p);
  const previewHash = (dir: string): string => JSON.parse(fs.readFileSync(evalPath(dir, "preview", "eval.json"), "utf-8")).combinedHash;
  const reports = (dir: string) => (fs.existsSync(evalPath(dir)) ? fs.readdirSync(evalPath(dir)).filter((f) => f.endsWith(".json")) : []);
  const readReport = (dir: string) => JSON.parse(fs.readFileSync(evalPath(dir, reports(dir)[0]!), "utf-8"));
  async function enable(dir: string, endpoint: string): Promise<void> {
    const r = await dp("bmo", "set", dir, "--enabled", "--backend", "direct", "--provider", "ollama", "--model", "llama3", "--endpoint", endpoint);
    expect(r.status, r.stderr).toBe(0);
  }

  it("--preview with the default handoff settings writes each case folder and eval.json, and sends nothing", async () => {
    const dir = demoDir();
    const r = await dp("bmo", "eval", dir, "--task", "challenge", "--preview");
    expect(r.status, r.stderr).toBe(0);
    const keys = ["challenge/components-payments-service", "challenge/containers-internet-banking-system"];
    for (const k of keys) for (const f of ["prompt.md", "handoff.json"]) expect(fs.existsSync(evalPath(dir, "preview", k, f)), `${k}/${f}`).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(evalPath(dir, "preview", "eval.json"), "utf-8"));
    expect(manifest.combinedHash).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest.cases.map((c: { case: string }) => c.case)).toEqual(keys);
    expect(r.stderr).toContain(manifest.combinedHash);
    expect(reports(dir)).toEqual([]);
    expect(runFiles(dir)).toEqual([]);
  });

  it("without a mode, with two modes or with an unknown case it exits 1 and writes nothing", async () => {
    const dir = demoDir();
    const none = await dp("bmo", "eval", dir, "--case", CASE);
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("Nothing was sent and nothing was written");
    const two = await dp("bmo", "eval", dir, "--case", CASE, "--preview", "--canned");
    expect(two.status).toBe(1);
    const unknown = await dp("bmo", "eval", dir, "--case", "explain/not-a-case", "--preview");
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain("There is no case");
    expect(fs.existsSync(evalPath(dir))).toBe(false);
    expect(fs.existsSync(path.join(dir, ".dp", "bmo"))).toBe(false);
  });

  it("a wrong hash sends nothing; the right hash sends one request per case, writes a report and one run record each", async () => {
    const dir = demoDir();
    const stand = await ollama(() => fs.readFileSync(GOOD("challenge/components-payments-service"), "utf-8"));
    await enable(dir, stand.endpoint);
    const pre = await dp("bmo", "eval", dir, "--task", "challenge", "--preview");
    expect(pre.status, pre.stderr).toBe(0);
    expect(stand.requests).toHaveLength(0);
    const hash = previewHash(dir);
    const wrong = await dp("bmo", "eval", dir, "--task", "challenge", "--yes-send", "0".repeat(40));
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain("Nothing was sent");
    expect(stand.requests).toHaveLength(0);
    expect(reports(dir)).toEqual([]);
    const sent = await dp("bmo", "eval", dir, "--task", "challenge", "--yes-send", hash);
    expect(sent.status, sent.stderr).toBe(0);
    expect(stand.requests).toHaveLength(2);
    expect(reports(dir)).toHaveLength(1);
    expect(readReport(dir).rows).toHaveLength(2);
    expect(readReport(dir).combinedHash).toBe(hash);
    const runs = runFiles(dir);
    expect(runs).toHaveLength(2);
    for (const f of runs) expect(JSON.parse(fs.readFileSync(path.join(dir, ".dp", "bmo", "runs", f), "utf-8")).eval).toBe(hash);
    expect(stand.requests.every((r) => r.url === "/api/chat")).toBe(true);
  });

  it("a handoff round trip scores a copied good answer full and a case without a result as no-answer (exit 0)", async () => {
    const dir = demoDir();
    const key = "challenge/components-payments-service";
    expect((await dp("bmo", "eval", dir, "--task", "challenge", "--preview")).status).toBe(0);
    fs.copyFileSync(GOOD(key), evalPath(dir, "preview", key, "result.json"));
    const r = await dp("bmo", "eval", dir, "--task", "challenge", "--yes-send", previewHash(dir), "--json");
    expect(r.status, r.stderr).toBe(0);
    const rows = JSON.parse(r.stdout).rows as { case: string; reply: string; full: boolean }[];
    expect(rows.find((x) => x.case === key)).toMatchObject({ reply: "complete", full: true });
    expect(rows.find((x) => x.case !== key)).toMatchObject({ reply: "no-answer", full: false });
    expect(reports(dir)).toHaveLength(1);
    expect(runFiles(dir)).toEqual([]);
  });

  it("a preview with --task then a send without it is refused", async () => {
    const dir = demoDir();
    expect((await dp("bmo", "eval", dir, "--task", "challenge", "--preview")).status).toBe(0);
    const r = await dp("bmo", "eval", dir, "--yes-send", previewHash(dir));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Nothing was sent");
    expect(reports(dir)).toEqual([]);
  });

  it("a second preview keeps a result.json whose prompt is unchanged", async () => {
    const dir = demoDir();
    expect((await dp("bmo", "eval", dir, "--case", CASE, "--preview")).status).toBe(0);
    const result = evalPath(dir, "preview", CASE, "result.json");
    fs.copyFileSync(GOOD(CASE), result);
    expect((await dp("bmo", "eval", dir, "--case", CASE, "--preview")).status).toBe(0);
    expect(fs.readFileSync(result, "utf-8")).toBe(fs.readFileSync(GOOD(CASE), "utf-8"));
    // a preview of another case leaves this case's folder and its result.json; eval.json lists only the new preview
    expect((await dp("bmo", "eval", dir, "--case", "ask/overview", "--preview")).status).toBe(0);
    expect(fs.readFileSync(result, "utf-8")).toBe(fs.readFileSync(GOOD(CASE), "utf-8"));
    expect(fs.existsSync(evalPath(dir, "preview", "ask/overview", "prompt.md"))).toBe(true);
    expect(JSON.parse(fs.readFileSync(evalPath(dir, "preview", "eval.json"), "utf-8")).cases.map((c: { case: string }) => c.case)).toEqual(["ask/overview"]);
  });

  it("a filtered preview removes only folders of cases that match the filter and are no longer cases", async () => {
    const dir = demoDir();
    expect((await dp("bmo", "eval", dir, "--case", CASE, "--preview")).status).toBe(0);
    const result = evalPath(dir, "preview", CASE, "result.json");
    fs.copyFileSync(GOOD(CASE), result);
    // folders dp wrote for cases that were removed since: one of the filtered task, one of another task
    for (const gone of ["challenge/removed-case", "explain/removed-case"]) {
      fs.mkdirSync(evalPath(dir, "preview", gone), { recursive: true });
      fs.copyFileSync(evalPath(dir, "preview", CASE, "handoff.json"), evalPath(dir, "preview", gone, "handoff.json"));
      fs.writeFileSync(evalPath(dir, "preview", gone, "result.json"), "{}");
    }
    const r = await dp("bmo", "eval", dir, "--task", "challenge", "--preview");
    expect(r.status, r.stderr).toBe(0);
    expect(fs.existsSync(evalPath(dir, "preview", "challenge/removed-case"))).toBe(false);
    expect(fs.existsSync(evalPath(dir, "preview", "explain/removed-case", "result.json"))).toBe(true);
    expect(fs.readFileSync(result, "utf-8")).toBe(fs.readFileSync(GOOD(CASE), "utf-8"));
    // an unfiltered preview takes away what is no longer a case, and keeps the result of an unchanged prompt
    expect((await dp("bmo", "eval", dir, "--preview")).status).toBe(0);
    expect(fs.existsSync(evalPath(dir, "preview", "explain/removed-case"))).toBe(false);
    expect(fs.readFileSync(result, "utf-8")).toBe(fs.readFileSync(GOOD(CASE), "utf-8"));
  });

  it("a send that stops early exits 1: two backend failures in a row stop it and the rest are not run", async () => {
    const dir = demoDir();
    const stand = await ollama(() => "", 400);
    await enable(dir, stand.endpoint);
    expect((await dp("bmo", "eval", dir, "--task", "explain", "--preview")).status).toBe(0);
    const r = await dp("bmo", "eval", dir, "--task", "explain", "--yes-send", previewHash(dir), "--json");
    expect(r.status).toBe(1);
    expect(stand.requests).toHaveLength(2);
    expect((JSON.parse(r.stdout).rows as { reply: string }[]).map((x) => x.reply)).toEqual(["error", "error", "not-run", "not-run", "not-run"]);
    expect(r.stderr).toContain("The run stopped at explain/payments-service: the backend failed twice in a row");
    expect(r.stderr).toContain("3 cases were not run");
    expect(reports(dir)).toHaveLength(1);
  });

  it("the printed send command quotes a path a shell would split", async () => {
    const dir = path.join(demoDir(), "it's here");
    fs.mkdirSync(dir);
    const r = await dp("bmo", "eval", dir, "--case", CASE, "--preview");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain(`--case explain/payments-service --yes-send ${previewHash(dir)} '${dir.replace("it's", `it'\\''s`)}'`);
  });

  it("--canned exits 0 with no settings and writes nothing", async () => {
    const dir = demoDir();
    const r = await dp("bmo", "eval", "--canned", "--case", CASE);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("payments-service");
    const all = await dp("bmo", "eval", dir, "--canned", "--task", "suggest-labels");
    expect(all.status, all.stderr).toBe(0);
    expect(fs.existsSync(path.join(dir, ".dp"))).toBe(false);
  });

  describe("never writes or deletes through a link", () => {
    /** A folder beside the project that a link may point at: `a/b/file.txt` and an `explain/x/` with a handoff.json. */
    function victim(base: string): { dir: string; snapshot: () => string[] } {
      const v = path.join(base, "victim");
      fs.mkdirSync(path.join(v, "a", "b"), { recursive: true });
      fs.writeFileSync(path.join(v, "a", "b", "file.txt"), "keep me");
      fs.mkdirSync(path.join(v, "explain", "x"), { recursive: true });
      fs.writeFileSync(path.join(v, "explain", "x", "handoff.json"), JSON.stringify({ task: "explain", promptVersion: PROMPT_VERSION, output: "text", hash: "0", files: [] }));
      const snapshot = () => fs.readdirSync(v, { recursive: true, encoding: "utf-8" }).sort();
      return { dir: v, snapshot };
    }
    /** A project folder (no model needed) inside a fresh temporary folder, with a victim beside it. */
    function project(): { dir: string; v: ReturnType<typeof victim> } {
      const base = demoDir();
      const dir = path.join(base, "project");
      fs.mkdirSync(dir);
      return { dir, v: victim(base) };
    }

    it("refuses a preview when .dp/bmo/eval/preview is a link, and leaves what it leads to as it was", async () => {
      const { dir, v } = project();
      fs.mkdirSync(evalPath(dir), { recursive: true });
      fs.symlinkSync(v.dir, evalPath(dir, "preview"));
      const before = v.snapshot();
      const r = await dp("bmo", "eval", dir, "--preview");
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("is a link");
      expect(v.snapshot()).toEqual(before);
      expect(fs.readFileSync(path.join(v.dir, "a", "b", "file.txt"), "utf-8")).toBe("keep me");
      expect(fs.existsSync(path.join(v.dir, "explain", "x", "handoff.json"))).toBe(true);
      expect(fs.existsSync(path.join(v.dir, "eval.json"))).toBe(false);
    });

    it("refuses a preview when .dp itself is a link", async () => {
      const { dir, v } = project();
      fs.symlinkSync(v.dir, path.join(dir, ".dp"));
      const before = v.snapshot();
      const r = await dp("bmo", "eval", dir, "--preview");
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("is a link");
      expect(v.snapshot()).toEqual(before);
    });

    it("with a linked .dp/bmo/eval, --canned still runs (it writes nothing) but --preview and --yes-send refuse", async () => {
      const { dir, v } = project();
      fs.mkdirSync(path.join(dir, ".dp", "bmo"), { recursive: true });
      fs.symlinkSync(v.dir, evalPath(dir));
      const before = v.snapshot();
      const canned = await dp("bmo", "eval", dir, "--canned", "--case", CASE);
      expect(canned.status, canned.stderr).toBe(0);
      const pre = await dp("bmo", "eval", dir, "--case", CASE, "--preview");
      expect(pre.status).toBe(1);
      expect(pre.stderr).toContain("is a link");
      const hash = /Combined hash: ([0-9a-f]{40})/.exec(pre.stderr)?.[1];
      expect(hash).toBeDefined();
      const send = await dp("bmo", "eval", dir, "--case", CASE, "--yes-send", hash!);
      expect(send.status).toBe(1);
      expect(send.stderr).toContain("is a link");
      expect(v.snapshot()).toEqual(before);
      expect(fs.readdirSync(path.join(dir, ".dp", "bmo"))).toEqual(["eval"]);
    });

    it("a re-preview leaves a linked case folder and a folder dp did not write", async () => {
      const { dir, v } = project();
      expect((await dp("bmo", "eval", dir, "--case", CASE, "--preview")).status).toBe(0);
      fs.symlinkSync(path.join(v.dir, "explain", "x"), evalPath(dir, "preview", "explain", "linked-case"));
      fs.mkdirSync(evalPath(dir, "preview", "explain", "not-dps"));
      fs.writeFileSync(evalPath(dir, "preview", "explain", "not-dps", "notes.txt"), "mine");
      const before = v.snapshot();
      const r = await dp("bmo", "eval", dir, "--task", "explain", "--preview");
      expect(r.status, r.stderr).toBe(0);
      expect(fs.lstatSync(evalPath(dir, "preview", "explain", "linked-case")).isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(evalPath(dir, "preview", "explain", "not-dps", "notes.txt"), "utf-8")).toBe("mine");
      expect(v.snapshot()).toEqual(before);
    });
  });
});
