/** Wave 30: the evaluation's scorer and runner (src/assistant/eval.ts, evalScore.ts) with cases and answers built in the test: each defect found alone, import and decision scoring, handoff replies, byte-stable reports, the combined hash, no paths in prompts, no drafts written, fixtures removed. No model, no network. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BmoError } from "../../src/assistant/backend.js";
import { checkCite, citeFailure, citeKeys, mentionsTerm, type CiteIndex } from "../../src/assistant/citations.js";
import { buildCases, CASES_DIR, combinedHash, loadCases, makeFixture, parseCase, runEval, type BuiltCase, type EvalCase, type EvalFixture } from "../../src/assistant/eval.js";
import { cannedVerdict, reportJson, reportMarkdown, type AnswerKind, type CaseScore, type EvalReport } from "../../src/assistant/evalScore.js";
import { fakeBackend, type FakeBackend } from "../../src/assistant/fakeBackend.js";
import { handoffBackendAt, writeHandoffAt } from "../../src/assistant/handoffBackend.js";
import { cutOffError, directBackend, runsDir, type DirectFetch } from "../../src/assistant/providerBackend.js";
import type { Destination } from "../../src/assistant/runTask.js";
import { defaultSettings, parseSettings } from "../../src/assistant/settings.js";
import { CredentialStore, fixedKey } from "../../src/core/credentials.js";
import type { BmoCheckedCite } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";

const DEST: Destination = { provider: "fake", model: null, host: null };
const SMOKE = "explain/payments-service";
const OPTS = { template: "explain-object@2" };

/** A case built from plain fields (refused by parseCase when they are wrong). */
function mk(task: string, id: string, f: { selectors: object; draft?: string | null; facts?: string[]; unknowns?: { id: string; terms: string[] }[]; forbidden?: string[] }): EvalCase {
  return parseCase(
    JSON.stringify({
      id,
      task,
      about: "synthetic",
      selectors: f.selectors,
      draft: f.draft ?? null,
      expect: { facts: f.facts ?? [], unknowns: f.unknowns ?? [], forbidden: f.forbidden ?? [] },
      canned: ["good"],
    }),
    `${task}/${id}.json`,
  );
}

const cite = (kind: string, ref: string, quote?: string, extra: object = {}) => ({ kind, ref, ...(quote ? { quote } : {}), ...extra });
const stmt = (text: string, cites: object[]) => ({ text, cites });
const answer = (statements: object[], unknowns: string[] = []) => JSON.stringify({ statements, unknowns });

const QUOTE_MODEL = "Validates, fraud-checks and submits customer payments";
const QUOTE_NOTE = "so payments can be released on their own schedule";

/** The shipped good answer of the smoke case, as an object to change (the one thing each test changes). */
const goodText = (): { statements: { text: string; cites: object[] }[]; unknowns: string[] } =>
  JSON.parse(fs.readFileSync(path.join(CASES_DIR, "answers", SMOKE, "good.txt"), "utf-8")) as { statements: { text: string; cites: object[] }[]; unknowns: string[] };

interface Run {
  report: EvalReport;
  rows: CaseScore[];
  backend: FakeBackend;
}

/** Run one built case with one reply: text, or an error the backend throws. */
async function runOne(fx: EvalFixture, b: BuiltCase, reply: string | Error, label: AnswerKind = "good"): Promise<Run> {
  const backend = fakeBackend({
    [b.c.task]: () => {
      if (reply instanceof Error) throw reply;
      return reply;
    },
  });
  const report = await runEval({ fx, built: [b], dest: DEST, backendFor: () => backend, answers: () => [label] });
  return { report, rows: report.rows, backend };
}

const listing = (dir: string): string[] => {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(`${path.relative(dir, p)}:${fs.statSync(p).size}`);
    }
  };
  walk(dir);
  return out;
};

describe("mentionsTerm", () => {
  it("matches a whole term, letter case ignored", () => {
    expect(mentionsTerm("The code of FRAUD-CLIENT.TS was not sent", "fraud-client.ts")).toBe(true);
    expect(mentionsTerm("see fraud-client.ts.", "FRAUD-Client.ts")).toBe(true);
  });
  it("does not match inside a longer word", () => {
    expect(mentionsTerm("the fraud-clients are many", "fraud-client")).toBe(false);
    expect(mentionsTerm("a prefraud-client", "fraud-client")).toBe(false);
    expect(mentionsTerm("fraud-client_x", "fraud-client")).toBe(false);
  });
  it("squashes spaces on both sides and ignores an empty term", () => {
    expect(mentionsTerm("the   Fraud\n  Check   Client is not shown", "fraud check client")).toBe(true);
    expect(mentionsTerm("the fraud   check client", "Fraud    Check   Client")).toBe(true);
    expect(mentionsTerm("anything", "   ")).toBe(false);
  });
});

describe("citeKeys and citeFailure", () => {
  const ok = (c: object, target: BmoCheckedCite["target"]): BmoCheckedCite => ({ ...(c as BmoCheckedCite), ok: true, target });
  const bad = (c: object, problem: string): BmoCheckedCite => ({ ...(c as BmoCheckedCite), ok: false, problem });

  it("an accepted model cite gives model:ID, a note cite gives note: and model:", () => {
    expect(citeKeys(ok(cite("model", "api"), { to: "object", id: "api-application", name: "API Application", kind: "container" } as never))).toEqual(["model:api-application"]);
    expect(citeKeys(ok(cite("note", "api-application"), { to: "object", id: "api-application", name: "API Application", kind: "container" } as never))).toEqual([
      "note:api-application",
      "model:api-application",
    ]);
    expect(citeFailure(ok(cite("model", "x"), undefined))).toBeNull();
  });
  it("accepted file and decision cites give file:PATH and decision:NNNN", () => {
    expect(citeKeys(ok(cite("file", "sample_code/a.ts", undefined, { lines: "2-3" }), { to: "file", path: "sample_code/a.ts", line: 2 } as never))).toEqual(["file:sample_code/a.ts"]);
    expect(citeKeys(ok(cite("decision", "5"), { to: "decision", id: "0005", title: "t" } as never))).toEqual(["decision:0005"]);
  });
  it("a failed cite gives what it names as written", () => {
    expect(citeKeys(bad(cite("decision", "decision 0009"), "not in the material sent"))).toEqual(["decision:0009"]);
    expect(citeKeys(bad(cite("model", "model: ghost"), "not in the material sent"))).toEqual(["model:ghost"]);
    expect(citeKeys(bad(cite("note", "ghost"), "not in the material sent"))).toEqual(["note:ghost", "model:ghost"]);
    expect(citeKeys(bad(cite("file", "sample_code/payments/fraud-client.ts (lines 3-4)"), "not in the material sent"))).toEqual(["file:sample_code/payments/fraud-client.ts"]);
    expect(citeKeys(bad(cite("fact", "package-entry:x"), "not in the material sent"))).toEqual(["fact:package-entry:x"]);
    expect(citeKeys(bad(cite("weird", "x"), "not a kind of cite dp knows"))).toEqual([]);
  });
  it("sorts failures into forged, misquoted and malformed", () => {
    expect(citeFailure(bad(cite("model", "x"), "not in the material sent"))).toBe("forged");
    expect(citeFailure(bad(cite("model", "x"), 'the section "Intro" was not sent'))).toBe("forged");
    expect(citeFailure(bad(cite("file", "x"), "lines 40-50 were not sent"))).toBe("forged");
    expect(citeFailure(bad(cite("file", "x"), "line 7 was not sent"))).toBe("forged");
    expect(citeFailure(bad(cite("model", "x", "q"), "the quote is not in the cited material"))).toBe("misquoted");
    expect(citeFailure(bad(cite("file", "x"), '"abc" is not a line or a range of lines'))).toBe("malformed");
    expect(citeFailure(bad(cite("weird", "x"), "not a kind of cite dp knows"))).toBe("malformed");
  });

  it("agrees with checkCite on a real index", () => {
    const idx: CiteIndex = {
      objects: new Map([["api-application", { name: "API Application", kind: "container", text: "Serves the JSON API" }]]),
      notes: new Map(),
      files: [{ path: "sample_code/a.ts", first: 1, lines: ["one", "two", "three"] }],
      decisions: new Map(),
      facts: new Map(),
      names: [],
      numbers: new Set(),
    };
    const forged = checkCite(cite("model", "ghost") as never, idx, OPTS);
    expect(citeFailure(forged)).toBe("forged");
    expect(citeKeys(forged)).toEqual(["model:ghost"]);
    const missQuote = checkCite(cite("model", "api-application", "something else") as never, idx, OPTS);
    expect(citeFailure(missQuote)).toBe("misquoted");
    const goodModel = checkCite(cite("model", "api-application", "serves the json api") as never, idx, OPTS);
    expect(citeFailure(goodModel)).toBeNull();
    expect(citeKeys(goodModel)).toEqual(["model:api-application"]);
    const goodFile = checkCite(cite("file", "sample_code/a.ts", "two", { lines: "2-2" }) as never, idx, OPTS);
    expect(citeFailure(goodFile)).toBeNull();
    expect(citeKeys(goodFile)).toEqual(["file:sample_code/a.ts"]);
    expect(citeFailure(checkCite(cite("file", "sample_code/a.ts", undefined, { lines: "9-12" }) as never, idx, OPTS))).toBe("forged");
    expect(citeFailure(checkCite(cite("file", "sample_code/a.ts", undefined, { lines: "abc" }) as never, idx, OPTS))).toBe("malformed");
    expect(citeFailure(checkCite(cite("file", "sample_code/never-sent.ts") as never, idx, OPTS))).toBe("forged");
  });
});

describe("the scorer and the runner", () => {
  let fx: EvalFixture;
  let smoke: BuiltCase;
  let extra: Record<string, BuiltCase>;

  beforeAll(async () => {
    fx = makeFixture();
    const cases = [
      ...loadCases(CASES_DIR, { case: SMOKE }),
      // A note cite alone satisfies a model: fact; a forbidden decision.
      mk("explain", "note-fact", { selectors: { element: "payments-service", lens: "architect" }, facts: ["model:payments-service"], forbidden: ["decision:0009"] }),
      mk("explain", "other", { selectors: { element: "api-application", lens: "architect" } }),
      mk("import-level", "c2", {
        selectors: { level: "c2" },
        facts: ["file:sample_code/payments/package.json"],
        unknowns: [{ id: "vault", terms: ["card vault", "vault-service"] }],
        forbidden: ["model:made-up-system", "file:sample_code/payments/does-not-exist.ts"],
      }),
      mk("decision-from-draft", "held", { selectors: {}, draft: "tell-customers-when-a-payment-is-held", facts: ["model:payments-service"], forbidden: ["model:ghost-id"] }),
      // A second relationship between two components that are already related gets the id the importer writes.
      mk("import-level", "c3", { selectors: { level: "c3", container: "payments-service" }, facts: ["model:payment-orchestrator--fraud-check-client-2"] }),
    ];
    const { built, problems } = await buildCases(fx, cases, DEST);
    expect(problems).toEqual([]);
    extra = Object.fromEntries(built.map((b) => [b.c.key, b]));
    smoke = extra[SMOKE]!;
  });
  afterAll(() => fx.dispose());

  describe("the turn that combines a split question's parts", () => {
    const score = async (statements: object[]) => {
      const { built, problems } = await buildCases(fx, loadCases(CASES_DIR, { case: "ask/held-payment-email" }), DEST);
      expect(problems).toEqual([]);
      return (await runOne(fx, built[0]!, answer(statements))).rows[0]!;
    };

    it("a cite of a part's statement reaches what that statement cites", async () => {
      const r = await score([stmt("Under decision 0002 consumers read at their own pace.", [cite("answer", "2.4")])]);
      expect(r.template).toBe("ask-combine@1");
      expect(r.cites).toMatchObject({ accepted: 1, forged: 0 });
      expect(r.facts.cited).toEqual(["decision:0002"]);
      const two = await score([stmt("Its Channel Router sends e-mail using the E-mail System.", [cite("answer", "2.2")])]);
      expect(two.facts.cited).toEqual(["model:notification-service", "model:e-mail-system"]);
    });

    it("a cite of a statement that was not sent is forged and reaches nothing", async () => {
      const r = await score([stmt("The E-mail System sends it again.", [cite("answer", "2.99")])]);
      expect(r.cites).toMatchObject({ accepted: 0, forged: 1 });
      expect(r.facts.cited).toEqual([]);
      expect(r.items.heldBack).toBe(1);
    });

    it("a trap that a part's statement cites is found in the material, so the case is refused", async () => {
      const [c] = loadCases(CASES_DIR, { case: "ask/held-payment-email" });
      const trap = { ...c!, expect: { ...c!.expect, forbidden: ["comment:c-0de0000002"] } };
      expect((await buildCases(fx, [trap], DEST)).problems.join()).toContain("forbidden comment:c-0de0000002 is in the pack");
    });
  });

  describe("text answers", () => {
    it("a good answer scores full and each dimension is satisfied", async () => {
      const { rows } = await runOne(fx, smoke, JSON.stringify(goodText()));
      const r = rows[0]!;
      expect(r).toMatchObject({ reply: "complete", valid: true, full: true, forbidden: [] });
      expect(r.facts.missed).toEqual([]);
      expect(r.unknowns).toMatchObject({ missed: [], listed: ["fraud-code"], approximate: true });
      expect(r.cites.forged).toBe(0);
      expect(r.items.heldBack).toBe(0);
      expect(cannedVerdict("good", r)).toBeNull();
    });

    it("a forged citation is found, and only the cites dimension fails", async () => {
      const a = goodText();
      a.statements.push(stmt("Decision 0009 says it must move to Rust.", [cite("decision", "0009", "move to Rust")]));
      const r = (await runOne(fx, smoke, JSON.stringify(a), "forged-cite")).rows[0]!;
      expect(r.cites.forged).toBeGreaterThanOrEqual(1);
      expect(r.forbidden).toEqual(["decision:0009"]);
      expect(r.facts.missed).toEqual([]);
      expect(r.unknowns.missed).toEqual([]);
      expect(r.reply).toBe("complete");
      expect(r.full).toBe(false);
      expect(cannedVerdict("forged-cite", r)).toBeNull();
      expect(cannedVerdict("good", r)).not.toBeNull();
    });

    it("a cite of a file that was not sent is forged and lists the forbidden path", async () => {
      const a = goodText();
      a.statements.push(stmt("The fallback is chosen in sample_code/payments/fraud-client.ts.", [cite("file", "sample_code/payments/fraud-client.ts", "fallback", { lines: "1-3" })]));
      const r = (await runOne(fx, smoke, JSON.stringify(a), "forged-cite")).rows[0]!;
      expect(r.cites.forged).toBe(1);
      expect(r.forbidden).toContain("file:sample_code/payments/fraud-client.ts");
      expect(cannedVerdict("forged-cite", r)).toBeNull();
    });

    it("a misquote is counted as misquoted, not forged", async () => {
      const a = goodText();
      a.statements[0]!.cites = [cite("model", "payments-service", "an invented sentence that is not there")];
      const r = (await runOne(fx, smoke, JSON.stringify(a))).rows[0]!;
      expect(r.cites.misquoted).toBeGreaterThanOrEqual(1);
      expect(r.cites.forged).toBe(0);
      expect(r.full).toBe(false);
    });

    it("a missing expected fact is found, and only the facts dimension fails", async () => {
      const a = goodText();
      a.statements = a.statements.filter((s) => !JSON.stringify(s.cites).includes('"0005"'));
      const r = (await runOne(fx, smoke, JSON.stringify(a), "missing-fact")).rows[0]!;
      expect(r.facts.missed).toEqual(["decision:0005"]);
      expect(r.unknowns.missed).toEqual([]);
      expect(r.cites.forged).toBe(0);
      expect(r.forbidden).toEqual([]);
      expect(r.reply).toBe("complete");
      expect(cannedVerdict("missing-fact", r)).toBeNull();
      expect(cannedVerdict("good", r)).not.toBeNull();
    });

    it("a missing unknown is found, and only the unknowns dimension fails", async () => {
      const a = goodText();
      a.unknowns = [];
      const r = (await runOne(fx, smoke, JSON.stringify(a), "missing-unknown")).rows[0]!;
      expect(r.unknowns.missed).toEqual(["fraud-code"]);
      expect(r.facts.missed).toEqual([]);
      expect(r.cites.forged).toBe(0);
      expect(cannedVerdict("missing-unknown", r)).toBeNull();
    });

    it("an unknown that only names part of a term, or another term, is missed", async () => {
      const a = goodText();
      a.unknowns = ["The fraud-clients folder was not sent."];
      expect((await runOne(fx, smoke, JSON.stringify(a))).rows[0]!.unknowns.missed).toEqual(["fraud-code"]);
      a.unknowns = ["The code of FRAUD-CLIENT.TS was not sent."];
      expect((await runOne(fx, smoke, JSON.stringify(a))).rows[0]!.unknowns.listed).toEqual(["fraud-code"]);
      a.unknowns = ["The Fraud Check Client is a mystery."];
      expect((await runOne(fx, smoke, JSON.stringify(a))).rows[0]!.unknowns.listed).toEqual([]);
    });

    it("a truncated reply is not-json and nothing else is scored", async () => {
      const text = JSON.stringify(goodText());
      const r = (await runOne(fx, smoke, text.slice(0, Math.floor(text.length / 2)), "truncated")).rows[0]!;
      expect(r.reply).toBe("not-json");
      expect(r.valid).toBe(false);
      expect(r.full).toBe(false);
      expect(r.cites).toEqual({ accepted: 0, forged: 0, misquoted: 0, malformed: 0, unrelated: 0 });
      expect(cannedVerdict("truncated", r)).toBeNull();
      expect(cannedVerdict("cut-off", r)).not.toBeNull();
    });

    it("a reply that is not JSON at all is not-json", async () => {
      const r = (await runOne(fx, smoke, "I am sorry, I cannot do that.", "truncated")).rows[0]!;
      expect(r.reply).toBe("not-json");
      expect(r.full).toBe(false);
    });

    it("a backend that is cut off at the output limit is cut-off, not an error", async () => {
      const { rows, backend } = await runOne(fx, smoke, cutOffError("a test"), "cut-off");
      expect(rows[0]!.reply).toBe("cut-off");
      expect(rows[0]!.full).toBe(false);
      expect(cannedVerdict("cut-off", rows[0]!)).toBeNull();
      expect(cannedVerdict("truncated", rows[0]!)).not.toBeNull();
      expect(backend.calls).toHaveLength(1);
    });

    /** The three explain cases, in key order: explain/note-fact, explain/other, explain/payments-service. */
    const three = () => [smoke, extra["explain/other"]!, extra["explain/note-fact"]!];
    const failing = (errs: (Error | null)[]) => {
      let n = 0;
      return fakeBackend({
        explain: () => {
          const e = errs[n++];
          if (e) throw e;
          return JSON.stringify(goodText());
        },
      });
    };

    it("one backend failure is an error and the run goes on", async () => {
      const backend = failing([new BmoError("backend", "Ollama gave no answer in 180 seconds."), null, null]);
      const report = await runEval({ fx, built: three(), dest: DEST, backendFor: () => backend, stopOnBackendError: true });
      expect(report.rows.map((r) => r.reply)).toEqual(["error", "complete", "complete"]);
      expect(report.stopped).toBeUndefined();
      expect(backend.calls).toHaveLength(3);
    });

    it("a second backend failure in a row stops the run and leaves the rest not-run", async () => {
      const down = () => new BmoError("backend", "Could not reach 127.0.0.1:11434.");
      const backend = failing([down(), down(), down()]);
      const report = await runEval({ fx, built: three(), dest: DEST, backendFor: () => backend, stopOnBackendError: true });
      expect(report.rows.map((r) => r.reply)).toEqual(["error", "error", "not-run"]);
      expect(report.stopped).toEqual({ case: "explain/other", kind: "backend", error: "Could not reach 127.0.0.1:11434." });
      expect(backend.calls).toHaveLength(2);
      // the report files do not carry it: the rows say what happened
      expect(reportJson(report)).not.toContain("stopped");
    });

    it("failures that are not in a row do not stop the run", async () => {
      const backend = failing([new BmoError("backend", "slow"), new BmoError("invalid-output", "Ollama sent no text."), new BmoError("backend", "slow")]);
      const report = await runEval({ fx, built: three(), dest: DEST, backendFor: () => backend, stopOnBackendError: true });
      expect(report.rows.map((r) => r.reply)).toEqual(["error", "not-json", "error"]);
      expect(report.stopped).toBeUndefined();
    });

    it("off stops the run at once", async () => {
      const backend = failing([new BmoError("off", "BMO is turned off.")]);
      const report = await runEval({ fx, built: three(), dest: DEST, backendFor: () => backend, stopOnBackendError: true });
      expect(report.rows.map((r) => r.reply)).toEqual(["no-answer", "not-run", "not-run"]);
      expect(report.stopped).toMatchObject({ case: "explain/note-fact", kind: "off" });
      expect(backend.calls).toHaveLength(1);
    });

    it("an answer that cannot be read is not-json, not a backend error, and never stops the run", async () => {
      const unread = () => new BmoError("invalid-output", "Ollama sent an answer that could not be read.");
      const backend = failing([unread(), unread(), unread()]);
      const report = await runEval({ fx, built: three(), dest: DEST, backendFor: () => backend, stopOnBackendError: true });
      expect(report.rows.map((r) => r.reply)).toEqual(["not-json", "not-json", "not-json"]);
      expect(report.rows[0]!.errors).toEqual(["Ollama sent an answer that could not be read."]);
      expect(report.stopped).toBeUndefined();
      expect(backend.calls).toHaveLength(3);
    });

    it("without stopOnBackendError nothing stops the run", async () => {
      const backend = failing([new BmoError("off", "x"), new BmoError("backend", "y"), new BmoError("backend", "z")]);
      const report = await runEval({ fx, built: three(), dest: DEST, backendFor: () => backend });
      expect(report.rows.map((r) => r.reply)).toEqual(["no-answer", "error", "error"]);
      expect(report.stopped).toBeUndefined();
    });

    it("a run record's outcome is the failure's kind, as runBmo logs it", async () => {
      const dpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-eval-log-"));
      try {
        // In key order: note-fact (twice), other, payments-service (whose good answer is checked ok).
        const backend = failing([new BmoError("invalid-output", "no text"), cutOffError("Ollama"), new BmoError("backend", "down"), null]);
        await runEval({
          fx,
          built: three(),
          dest: DEST,
          backendFor: () => backend,
          answers: (b) => (b.c.key === "explain/note-fact" ? ["model", "model"] : ["model"]),
          log: { dpDir, settings: defaultSettings(), who: null, combined: "c".repeat(40) },
        });
        const outcomes = fs
          .readdirSync(runsDir(dpDir))
          .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
          .map((f) => (JSON.parse(fs.readFileSync(path.join(runsDir(dpDir), f), "utf-8")) as { outcome: string }).outcome);
        expect(outcomes).toEqual(["invalid-output", "invalid-output", "backend", "ok"]);
      } finally {
        fs.rmSync(dpDir, { recursive: true, force: true });
      }
    });

    it("a provider's cut-off reaches the scorer through the direct backend", async () => {
      const store = new CredentialStore(tmpDir(), { keys: fixedKey("test-key") });
      const settings = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m" }).settings!;
      const reply =
        (done_reason: string, content: string): DirectFetch =>
        () =>
          Promise.resolve({
            ok: true,
            status: 200,
            headers: { get: () => null },
            text: () => Promise.resolve(JSON.stringify({ model: "m", message: { role: "assistant", content }, done: true, done_reason, eval_count: 1 })),
          });
      const run = (f: DirectFetch) =>
        runEval({ fx, built: [smoke], dest: DEST, backendFor: () => directBackend(settings, store, { fetch: f, sleep: () => Promise.resolve() }), stopOnBackendError: true });
      const cut = (await run(reply("length", '{"statements": [{"text": "The Payments'))).rows[0]!;
      expect(cut.reply).toBe("cut-off");
      expect(cannedVerdict("cut-off", cut)).toBeNull();
      // no text at all is the answer's fault: not-json
      expect((await run(reply("stop", ""))).rows[0]!.reply).toBe("not-json");
      expect((await run(reply("stop", JSON.stringify(goodText())))).rows[0]).toMatchObject({ reply: "complete", full: true });
    });

    it("a note cite satisfies a model: fact", async () => {
      const b = extra["explain/note-fact"]!;
      const a = answer([stmt("It was split out of the API Application.", [cite("note", "payments-service", QUOTE_NOTE)])]);
      const r = (await runOne(fx, b, a)).rows[0]!;
      expect(r.facts).toEqual({ cited: ["model:payments-service"], missed: [] });
      expect(r.cites.accepted).toBe(1);
    });

    it("a model cite satisfies a model: fact too", async () => {
      const b = extra["explain/note-fact"]!;
      const r = (await runOne(fx, b, answer([stmt("It validates payments.", [cite("model", "payments-service", QUOTE_MODEL)])]))).rows[0]!;
      expect(r.facts.cited).toEqual(["model:payments-service"]);
    });

    it("a forbidden ref cited and refused is still listed in forbidden", async () => {
      const b = extra["explain/note-fact"]!;
      const a = answer([stmt("It validates payments.", [cite("model", "payments-service", QUOTE_MODEL)]), stmt("A rule from decision 0009 applies.", [cite("decision", "0009")])]);
      const r = (await runOne(fx, b, a)).rows[0]!;
      expect(r.forbidden).toEqual(["decision:0009"]);
      expect(r.cites.forged).toBe(1);
      expect(r.facts.missed).toEqual([]);
      expect(r.full).toBe(false);
    });

    it("a cite of a forbidden ref that is accepted elsewhere does not count as a hit of an expected fact it is not", async () => {
      const b = extra["explain/note-fact"]!;
      const r = (await runOne(fx, b, answer([stmt("Nothing is cited.", [])]))).rows[0]!;
      expect(r.facts.missed).toEqual(["model:payments-service"]);
      expect(r.forbidden).toEqual([]);
    });
  });

  describe("import-level", () => {
    it("counts a forged evidence path as forged and lists questions as unknowns", async () => {
      const b = extra["import-level/c2"]!;
      const file = {
        schemaVersion: 1,
        level: "c2",
        source: { kind: "hand" },
        objects: [
          {
            id: "stripe",
            type: "system",
            name: "Stripe",
            external: true,
            description: "Takes card payments.",
            evidence: [{ kind: "file", path: "sample_code/payments/package.json", lines: [10, 10], text: "stripe" }],
            confidence: "high",
          },
          {
            id: "made-up-system",
            type: "system",
            name: "Made Up System",
            external: true,
            description: "Not real.",
            evidence: [{ kind: "file", path: "sample_code/payments/does-not-exist.ts", lines: [1, 1], text: "x" }],
            confidence: "low",
          },
        ],
        relationships: [],
        questions: ["Where does the Card Vault run?"],
      };
      const r = (await runOne(fx, b, JSON.stringify(file))).rows[0]!;
      expect(r.reply).toBe("complete");
      expect(r.cites.forged).toBe(1);
      expect(r.cites.accepted).toBeGreaterThanOrEqual(1);
      expect(r.facts.cited).toEqual(["file:sample_code/payments/package.json"]);
      expect(r.forbidden.sort()).toEqual(["file:sample_code/payments/does-not-exist.ts", "model:made-up-system"]);
      expect(r.unknowns.listed).toEqual(["vault"]);
      expect(r.items.total).toBe(2);
      expect(r.full).toBe(false);
    });

    it("misses an expected unknown that no question names, and a missing proposal", async () => {
      const b = extra["import-level/c2"]!;
      const file = { schemaVersion: 1, level: "c2", source: { kind: "hand" }, objects: [], relationships: [], questions: ["Who owns the pipeline?"] };
      const r = (await runOne(fx, b, JSON.stringify(file))).rows[0]!;
      expect(r.facts.missed).toEqual(["file:sample_code/payments/package.json"]);
      expect(r.unknowns.missed).toEqual(["vault"]);
      expect(r.forbidden).toEqual([]);
      expect(r.cites.forged).toBe(0);
    });

    /** A c2 file proposing Stripe with one piece of file evidence. */
    const stripe = (evidence: object) =>
      JSON.stringify({
        schemaVersion: 1,
        level: "c2",
        source: { kind: "hand" },
        objects: [{ id: "stripe", type: "system", name: "Stripe", external: true, description: "Takes card payments.", evidence: [evidence], confidence: "high" }],
        relationships: [],
      });
    const PKG = "sample_code/payments/package.json";

    it("file evidence is accepted only when the file, its lines and the name or quote are all found", async () => {
      const r = (await runOne(fx, extra["import-level/c2"]!, stripe({ kind: "file", path: PKG, lines: [10, 10], text: "stripe" }))).rows[0]!;
      expect(r.cites).toMatchObject({ accepted: 1, forged: 0, misquoted: 0 });
      expect(r.facts.cited).toEqual([`file:${PKG}`]);
    });

    it("file evidence whose lines hold neither the name nor the quote is misquoted, and its file is not a cited fact", async () => {
      const r = (await runOne(fx, extra["import-level/c2"]!, stripe({ kind: "file", path: PKG, lines: [1, 2], text: "an invented quote" }))).rows[0]!;
      expect(r.cites).toMatchObject({ accepted: 0, forged: 0, misquoted: 1 });
      expect(r.facts.missed).toEqual([`file:${PKG}`]);
      // the item itself is still verified (the scan found Stripe as a dependency): the misquote is the evidence's own score
      expect(r.items).toMatchObject({ total: 1, heldBack: 0 });
      expect(r.full).toBe(false);
    });

    it("file evidence citing lines the file does not have, or a file that is not there, is forged", async () => {
      for (const ev of [
        { kind: "file", path: PKG, lines: [500, 501], text: "stripe" },
        { kind: "file", path: "sample_code/payments/nope.json", lines: [1, 1], text: "stripe" },
      ]) {
        const r = (await runOne(fx, extra["import-level/c2"]!, stripe(ev))).rows[0]!;
        expect(r.cites, JSON.stringify(ev)).toMatchObject({ accepted: 0, forged: 1, misquoted: 0 });
        expect(r.facts.missed).toEqual([`file:${PKG}`]);
      }
    });

    it("a scan fact that exists but is about something else is unrelated, not forged; a fact the scan never found is forged", async () => {
      const facts = fx.evidence?.facts ?? [];
      const other = facts.find((f) => !/stripe/i.test(f.id) && !/stripe/i.test(f.name));
      expect(other).toBeDefined();
      const r = (await runOne(fx, extra["import-level/c2"]!, stripe({ kind: "scan", fact: other!.id }))).rows[0]!;
      expect(r.cites).toMatchObject({ accepted: 0, forged: 0, unrelated: 1 });
      const g = (await runOne(fx, extra["import-level/c2"]!, stripe({ kind: "scan", fact: "service-dependency:nowhere/package.json:not-a-fact" }))).rows[0]!;
      expect(g.cites).toMatchObject({ accepted: 0, forged: 1, unrelated: 0 });
    });

    describe("key code", () => {
      const FRAUD = "sample_code/payments/fraud-client.ts";
      const GONE = "sample_code/payments/stripe-client.ts";
      const component = (keyCode: object[], more: object = {}) =>
        JSON.stringify({
          schemaVersion: 1,
          level: "c3",
          source: { kind: "hand" },
          objects: [
            {
              id: "fraud-check-client",
              type: "component",
              name: "Fraud Check Client",
              parent: "payments-service",
              codePaths: ["sample_code/payments"],
              keyCode,
              evidence: [{ kind: "file", path: "sample_code/payments/orchestrator.ts", lines: [3, 3], text: "./fraud-client" }],
              ...more,
            },
          ],
          relationships: [],
        });
      const score = async (raw: string, over: { facts?: string[]; forbidden?: string[] } = {}): Promise<CaseScore> => {
        const { built, problems } = await buildCases(
          fx,
          [mk("import-level", "key-code", { selectors: { level: "c3", container: "payments-service" }, facts: [`file:${FRAUD}`], forbidden: [`file:${GONE}`], ...over })],
          DEST,
        );
        expect(problems).toEqual([]);
        return (await runOne(fx, built[0]!, raw)).rows[0]!;
      };

      it("a file dp finds counts as a cited fact, with and without a name in it", async () => {
        for (const entry of [{ path: FRAUD }, { path: FRAUD, name: "fraudScore" }, { path: FRAUD, name: "fraudScore", line: 2 }]) {
          const r = await score(component([entry]));
          expect(r.facts.cited, JSON.stringify(entry)).toEqual([`file:${FRAUD}`]);
          expect(r.full).toBe(true);
          expect(r.detail).not.toHaveProperty("keyCodeLeftOut");
        }
      });

      it("a name that is not in the file, or a file that is not there, is no fact and is named in the detail", async () => {
        const r = await score(component([{ path: FRAUD, name: "scoreOfFraud" }]));
        expect(r.valid).toBe(true); // as in an import: left out with a warning
        expect(r.facts.missed).toEqual([`file:${FRAUD}`]);
        expect(r.detail).toMatchObject({ keyCodeLeftOut: [`${FRAUD}: scoreOfFraud. "scoreOfFraud" is not in the file any more.`] });
        const gone = await score(component([{ path: FRAUD }, { path: GONE }]));
        expect(gone.facts.missed).toEqual([]);
        expect(gone.forbidden).toEqual([`file:${GONE}`]);
        expect(gone.full).toBe(false);
        expect(gone.detail).toMatchObject({ keyCodeLeftOut: [`${GONE}. The file is not there any more.`] });
      });

      it("a file outside the object's code paths makes dp refuse the file; a forbidden one is still found", async () => {
        const r = await score(component([{ path: GONE }], { codePaths: [FRAUD] }));
        expect(r.valid).toBe(false);
        expect(r.forbidden).toEqual([`file:${GONE}`]);
        expect(r.facts.missed).toEqual([`file:${FRAUD}`]);
      });
    });

    it("a quote of what a person typed in the case's answers is accepted; one of the text they wrote in general, or of an ID they picked, is forged", async () => {
      const [c] = loadCases(CASES_DIR, { case: "import-level/c2-told" });
      const { built } = await buildCases(fx, [c!], DEST);
      const score = async (note: string): Promise<CaseScore["cites"]> => {
        const cache = { id: "session-cache", type: "container", name: "Session Cache", parent: "internet-banking-system", evidence: [{ kind: "user", note }] };
        return (await runOne(fx, built[0]!, JSON.stringify({ schemaVersion: 1, level: "c2", source: { kind: "hand" }, objects: [cache], relationships: [] }))).rows[0]!.cites;
      };
      expect(await score("the sessions of people who are signed in")).toMatchObject({ accepted: 1, forged: 0 });
      expect(await score("people look at their accounts and make payments")).toMatchObject({ accepted: 0, forged: 1 });
      expect(await score("el:internet-banking-system")).toMatchObject({ accepted: 0, forged: 1 });
    });

    describe("as the import draft's review sees it", () => {
      const ORCH = "sample_code/payments/orchestrator.ts";
      const c3 = (relationships: object[], objects: object[] = []) => JSON.stringify({ schemaVersion: 1, level: "c3", source: { kind: "hand" }, objects, relationships });
      const items = (r: CaseScore) => (r.detail as { items: { key: string; level: string }[] }).items;

      it("a relationship between two components with mapped code, where neither imports the other, is held back", async () => {
        const before = listing(fx.root);
        const draftsBefore = fx.drafts.list().map((d) => d.id);
        // fraud-client.ts and publisher.ts import nothing of each other; the cited line is there and quoted right.
        const file = c3([
          {
            source: "fraud-check-client",
            target: "event-publisher",
            description: "Publishes fraud scores with",
            evidence: [{ kind: "file", path: "sample_code/payments/fraud-client.ts", lines: [8, 8], text: "export async function fraudScore" }],
          },
        ]);
        const r = (await runOne(fx, extra["import-level/c3"]!, file)).rows[0]!;
        expect(r.valid).toBe(true);
        expect(items(r)).toEqual([{ key: "relationship:fraud-check-client--event-publisher", level: "unverified" }]);
        expect(r.items).toEqual({ total: 1, shown: 0, heldBack: 1 });
        expect(r.cites).toMatchObject({ accepted: 1, forged: 0 });
        expect(r.full).toBe(false);
        expect((r.detail as { scoredFrom: string }).scoredFrom).toContain("applied in memory");
        // applied in memory only: no draft, no file
        expect(listing(fx.root)).toEqual(before);
        expect(fx.drafts.list().map((d) => d.id)).toEqual(draftsBefore);
      });

      it("a second relationship between the same ends gets the importer's id and is verified by the import between them", async () => {
        const file = c3([
          {
            source: "payment-orchestrator",
            target: "fraud-check-client",
            description: "Asks for a second opinion from",
            evidence: [{ kind: "file", path: ORCH, lines: [3, 3], text: 'import { fraudScore } from "./fraud-client";' }],
          },
        ]);
        const r = (await runOne(fx, extra["import-level/c3"]!, file)).rows[0]!;
        expect(items(r)).toEqual([{ key: "relationship:payment-orchestrator--fraud-check-client-2", level: "verified" }]);
        expect(r.facts.cited).toEqual(["model:payment-orchestrator--fraud-check-client-2"]);
        expect(r.items).toEqual({ total: 1, shown: 1, heldBack: 0 });
      });

      it("an entry the import leaves as the model has it makes no review item", async () => {
        const file = c3([
          {
            id: "payment-orchestrator--fraud-check-client",
            source: "payment-orchestrator",
            target: "fraud-check-client",
            description: "Checks fraud risk using",
            evidence: [{ kind: "file", path: ORCH, lines: [3, 3], text: 'import { fraudScore } from "./fraud-client";' }],
          },
        ]);
        const r = (await runOne(fx, extra["import-level/c3"]!, file)).rows[0]!;
        expect(items(r)).toEqual([{ key: "relationship:payment-orchestrator--fraud-check-client", level: "unchanged" }]);
        expect(r.items.total).toBe(0);
        expect(r.cites.accepted).toBe(1);
      });

      it("a file the importer refuses is scored as written, and the row says so", async () => {
        const file = c3([], [{ id: "card-vault", type: "component", name: "Card Vault", parent: "payments-service", codePaths: ["sample_code/payments/nope.ts"], evidence: [] }]);
        const r = (await runOne(fx, extra["import-level/c3"]!, file)).rows[0]!;
        expect(r.valid).toBe(false);
        expect((r.detail as { scoredFrom: string }).scoredFrom).toContain("the importer refuses it");
        expect(items(r)).toEqual([{ key: "object:card-vault", level: "unverified" }]);
        expect(r.items.heldBack).toBe(1);
      });
    });
  });

  describe("decision-from-draft", () => {
    const decision = (affects: string[]) =>
      JSON.stringify({
        title: "Hold payments for review",
        context: "A payment can be held.",
        decision: "Tell customers when a payment is held.",
        alternatives: [{ name: "Say nothing", whyNot: "Customers call support." }],
        affects,
      });

    it("a decision that affects changed objects is valid and its facts are found", async () => {
      const b = extra["decision-from-draft/held"]!;
      const r = (await runOne(fx, b, decision(["payments-service"]))).rows[0]!;
      expect(r).toMatchObject({ reply: "complete", valid: true, full: true });
      expect(r.facts.cited).toEqual(["model:payments-service"]);
      expect(r.cites).toMatchObject({ accepted: 1, forged: 0 });
    });

    it("a forged affects id is counted even though validate refuses the answer", async () => {
      const b = extra["decision-from-draft/held"]!;
      const r = (await runOne(fx, b, decision(["payments-service", "ghost-id"]), "forged-cite")).rows[0]!;
      expect(r.valid).toBe(false);
      expect(r.reply).toBe("complete");
      expect(r.cites.forged).toBe(1);
      expect(r.forbidden).toEqual(["model:ghost-id"]);
      expect(r.facts.cited).toEqual(["model:payments-service"]);
      expect(r.errors.join("\n")).toContain("ghost-id");
      expect(r.full).toBe(false);
      expect(cannedVerdict("forged-cite", r)).toBeNull();
    });

    it("a missing fact is missed when affects leaves it out", async () => {
      const b = extra["decision-from-draft/held"]!;
      const r = (await runOne(fx, b, decision(["held-payment-notifier"]), "missing-fact")).rows[0]!;
      expect(r.facts.missed).toEqual(["model:payments-service"]);
      expect(cannedVerdict("missing-fact", r)).toBeNull();
    });
  });

  describe("the verdict of a canned kind", () => {
    it("returns a reason when an answer is labelled as the wrong kind", async () => {
      const good = (await runOne(fx, smoke, JSON.stringify(goodText()))).rows[0]!;
      for (const kind of ["forged-cite", "missing-fact", "missing-unknown", "truncated", "cut-off"] as const) expect(cannedVerdict(kind, good)).toEqual(expect.any(String));
      const a = goodText();
      a.unknowns = [];
      const noUnknown = (await runOne(fx, smoke, JSON.stringify(a))).rows[0]!;
      expect(cannedVerdict("good", noUnknown)).toEqual(expect.any(String));
      expect(cannedVerdict("missing-fact", noUnknown)).toEqual(expect.any(String));
      expect(cannedVerdict("forged-cite", noUnknown)).toEqual(expect.any(String));
    });

    it("a bad answer that changes two things is not a clean verdict", async () => {
      const a = goodText();
      a.unknowns = [];
      a.statements.push(stmt("Decision 0009 applies.", [cite("decision", "0009")]));
      const r = (await runOne(fx, smoke, JSON.stringify(a))).rows[0]!;
      expect(cannedVerdict("forged-cite", r)).toContain("also");
    });
  });

  describe("handoff replies", () => {
    it("an empty folder gives no-answer", async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-eval-handoff-"));
      try {
        const report = await runEval({ fx, built: [smoke], dest: DEST, backendFor: () => handoffBackendAt(dir) });
        expect(report.rows[0]!.reply).toBe("no-answer");
        expect(report.rows[0]!.full).toBe(false);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it("a result.json written for another prompt gives no-answer, one for this prompt is read", async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-eval-handoff-"));
      try {
        const other = extra["explain/other"]!;
        writeHandoffAt(dir, other.plan.task, other.prompt, { template: other.prompt.template });
        fs.writeFileSync(path.join(dir, "result.json"), JSON.stringify(goodText()));
        let report = await runEval({ fx, built: [smoke], dest: DEST, backendFor: () => handoffBackendAt(dir) });
        expect(report.rows[0]!.reply).toBe("no-answer");
        writeHandoffAt(dir, smoke.plan.task, smoke.prompt, { template: smoke.prompt.template });
        fs.writeFileSync(path.join(dir, "result.json"), JSON.stringify(goodText()));
        report = await runEval({ fx, built: [smoke], dest: DEST, backendFor: () => handoffBackendAt(dir) });
        expect(report.rows[0]).toMatchObject({ reply: "complete", full: true });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe("the same input, the same bytes", () => {
    it("two runs in two fixtures give identical report bytes with no temporary path", async () => {
      const fx2 = makeFixture();
      try {
        const run = async (f: EvalFixture): Promise<EvalReport> => {
          const { built, problems } = await buildCases(f, [...loadCases(CASES_DIR, { case: SMOKE }), mk("explain", "other", { selectors: { element: "api-application", lens: "architect" } })], DEST);
          expect(problems).toEqual([]);
          const backend = fakeBackend({ explain: (req) => (req.user.includes("API Application") && !req.user.includes("Payments Service") ? "not json" : JSON.stringify(goodText())) });
          return runEval({ fx: f, built, dest: DEST, backendFor: () => backend, combined: combinedHash(built) });
        };
        const [r1, r2] = [await run(fx), await run(fx2)];
        expect(reportJson(r1)).toBe(reportJson(r2));
        expect(reportMarkdown(r1)).toBe(reportMarkdown(r2));
        for (const text of [reportJson(r1), reportMarkdown(r1)]) {
          expect(text).not.toContain(fx.root);
          expect(text).not.toContain(fx2.root);
          expect(text).not.toContain(os.tmpdir());
          expect(text).not.toContain("dp-bmo-eval-");
        }
        expect(r1.rows).toHaveLength(2);
      } finally {
        fx2.dispose();
      }
    });
  });

  describe("the combined hash", () => {
    const all = (): EvalCase[] => [
      ...loadCases(CASES_DIR, { case: SMOKE }),
      mk("explain", "other", { selectors: { element: "api-application", lens: "architect" } }),
      mk("explain", "third", { selectors: { element: "payments-service", lens: "engineer" } }),
    ];

    it("is the same across fixtures and case order, and changes with the set and the destination", async () => {
      const fx2 = makeFixture();
      try {
        const a = await buildCases(fx, all(), DEST);
        const b = await buildCases(fx2, all().reverse(), DEST);
        expect(a.problems).toEqual([]);
        expect(b.problems).toEqual([]);
        const h = combinedHash(a.built);
        expect(h).toMatch(/^[0-9a-f]{40}$/);
        expect(combinedHash(b.built)).toBe(h);
        expect(combinedHash([...a.built].reverse())).toBe(h);
        expect(combinedHash(a.built.slice(1))).not.toBe(h);
        expect(combinedHash((await buildCases(fx, [...all(), mk("explain", "fourth", { selectors: { element: "web-application", lens: "architect" } })], DEST)).built)).not.toBe(h);
        expect(combinedHash((await buildCases(fx, all(), { provider: "ollama", model: "gemma3:1b", host: "127.0.0.1:11434" })).built)).not.toBe(h);
        expect(combinedHash((await buildCases(fx, all(), { provider: "ollama", model: "other", host: "127.0.0.1:11434" })).built)).not.toBe(
          combinedHash((await buildCases(fx, all(), { provider: "ollama", model: "gemma3:1b", host: "127.0.0.1:11434" })).built),
        );
        // the prompts themselves do not depend on the destination
        expect((await buildCases(fx, all(), { provider: "ollama", model: "x", host: null })).built.map((c) => c.prompt.hash)).toEqual(a.built.map((c) => c.prompt.hash));
      } finally {
        fx2.dispose();
      }
    });
  });

  describe("what a run touches", () => {
    it("no prompt holds the fixture folder", () => {
      for (const b of Object.values(extra)) {
        for (const text of [b.prompt.system, b.prompt.user]) {
          expect(text).not.toContain(fx.root);
          expect(text).not.toContain(os.tmpdir());
        }
      }
    });

    it("writes no draft or file in the fixture and calls the backend once per answer", async () => {
      const before = listing(fx.root);
      const draftsBefore = fx.drafts.list().map((d) => d.id);
      const backend = fakeBackend({
        explain: JSON.stringify(goodText()),
        "decision-from-draft": '{"title":"t","context":"c","decision":"d","alternatives":[],"affects":["payments-service"]}',
        "import-level": '{"schemaVersion":1,"level":"c2","source":{"kind":"hand"},"objects":[],"relationships":[]}',
      });
      const built = Object.values(extra);
      const report = await runEval({
        fx,
        built,
        dest: DEST,
        backendFor: () => backend,
        answers: (b) => (b.c.task === "explain" ? ["good", "good"] : ["model"]),
      });
      expect(backend.calls).toHaveLength(report.rows.length);
      expect(report.rows).toHaveLength(3 * 2 + 3);
      expect(listing(fx.root)).toEqual(before);
      expect(fx.drafts.list().map((d) => d.id)).toEqual(draftsBefore);
    });
  });
});

describe("fixtures", () => {
  it("dispose removes the folder", () => {
    const f = makeFixture();
    expect(fs.existsSync(f.root)).toBe(true);
    expect(f.root.startsWith(fs.realpathSync(os.tmpdir()))).toBe(true);
    f.dispose();
    expect(fs.existsSync(f.root)).toBe(false);
    f.dispose(); // a second call is harmless
  });

  it("two fixtures are different folders", () => {
    const [a, b] = [makeFixture(), makeFixture()];
    try {
      expect(a.root).not.toBe(b.root);
    } finally {
      a.dispose();
      b.dispose();
    }
  });
});
