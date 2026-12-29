/** "Send this call to BMO" (Wave 29): what a prompt holds of an observed call and what never unmasks it, its cites, its pieces, who may ask, and when its files go. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { seenByOf } from "../../src/assistant/contextPack.js";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { bmoHandoffDir, tagOf } from "../../src/assistant/handoffBackend.js";
import { writeNotSecret } from "../../src/assistant/notSecret.js";
import { CALL_GONE, CALL_LINE_GONE, CALL_MAIN_ONLY, CALL_NOT_HERE, cutCall, observedCall, readShownCall, shownOf, STALE_PIECES, type CallSeen } from "../../src/assistant/observedCall.js";
import { PICK_OWN, readPickedFile } from "../../src/assistant/packAttachments.js";
import { logRun, runsDir } from "../../src/assistant/providerBackend.js";
import { destinationOf, parseSelectors, parseStoredSelectors, planOptionsOf, planTask, previewOf, StalePreview, type BmoEnv, type Selectors } from "../../src/assistant/runTask.js";
import { envSeenBy } from "../../src/assistant/sight.js";
import { parseSettings, writeSettings, type BmoSettings } from "../../src/assistant/settings.js";
import { preview } from "../../src/assistant/tasks.js";
import { clearLeftCalls } from "../../src/assistant/waitingCall.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { buildApp } from "../../src/server/app.js";
import { NEEDS_WHOLE } from "../../src/shared/hidingWords.js";
import { MASK } from "../../src/shared/secretFields.js";
import { BMO_CALL_PIECES_MAX, OBSERVED_CALL_LABEL, type BmoPreview } from "../../src/shared/types.js";
import { ruleOf } from "./visibleFixture.js";
import { Client, demoDir, ok, ROLE_USERS, writeAcceptedSettings, writeTestUsers } from "./helpers.js";
import { startStandIn } from "./standInService.js";

const PAY = "single-page-application--payments-controller";
const SECRET = "sk_live_" + "4242abcdefABCDEF4242abcd";

function seen(body: string, reply: string | null = '{"error":"no"}', o: Partial<CallSeen> = {}): CallSeen {
  const headers: [string, string][] = [["content-type", "application/json"]];
  return {
    id: "c1",
    relationshipId: PAY,
    request: { method: "POST", path: "/api/payments", headers, body, bodyKind: "json", bytes: Buffer.byteLength(body), masked: [] },
    response: reply === null ? null : { status: 422, headers, body: reply, bodyKind: "json", bytes: Buffer.byteLength(reply), masked: [] },
    ...o,
  };
}

function envOf(dir: string, call: CallSeen | null): BmoEnv {
  const project = new Project(dir, null);
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project), disk, view: { src: project, ref: "main", code: disk }, calls: (id) => (id === call?.id ? call : null) };
}

const settings = (v: Record<string, unknown> = {}): BmoSettings => {
  const r = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m", ...v });
  if (!r.settings) throw new Error(JSON.stringify(r.errors));
  return r.settings;
};
const WINDOW = settings({ contextWindows: { "ollama/m": 12_000 } });
const CALL: Selectors = { task: "explain", call: "c1" };

const shownBy = (env: BmoEnv, sel: Selectors, s = settings()): BmoPreview => previewOf(planTask(env, sel, planOptionsOf(s)), s, destinationOf(s, null));
/** The block of the call as the prompt has it. */
const blockOf = (user: string): string => user.split(`<<<DATA name="${OBSERVED_CALL_LABEL}"`)[1]!.split("<<<END DATA")[0]!;

describe("the selectors", () => {
  it("a call is the whole subject: only for explain, with nothing else that says what to explain", () => {
    expect(parseSelectors({ task: "explain", call: "c12", callPart: { n: 1, of: 3 }, sendAsIs: "all" })).toEqual({ task: "explain", call: "c12", callPart: { n: 1, of: 3 }, sendAsIs: "all" });
    for (const [k, v] of Object.entries({ diagram: "landscape", element: "x", relationship: PAY, lens: "architect", threads: [], localFile: "/a.txt", docs: [] }))
      expect(() => parseSelectors({ task: "explain", call: "c1", [k]: v }), k).toThrow(`"${k}" is not used with "call"`);
    expect(() => parseSelectors({ task: "ask", text: "?", call: "c1" })).toThrow('"call" is only for the task "explain"');
    expect(() => parseSelectors({ task: "explain", element: "x", callPart: "no-bodies" })).toThrow('"callPart" is only used with "call"');
    for (const callPart of ["all", { n: 0, of: 2 }, { n: 3, of: 2 }, { n: 1, of: 1 }, { n: 1, of: BMO_CALL_PIECES_MAX + 1 }, { n: 1, of: 2, x: 1 }])
      expect(() => parseSelectors({ task: "explain", call: "c1", callPart }), JSON.stringify(callPart)).toThrow('"callPart" must be');
    expect(() => parseSelectors({ task: "explain", call: "../x" })).toThrow('"call" must be');
  });

  it("no stored conversation holds one", () => {
    expect(() => parseStoredSelectors({ task: "explain", call: "c1" })).toThrow();
  });
});

describe("the prompt of a call", () => {
  it("is the relationship, its ends and the call, in a template and a block of its own", () => {
    const p = shownBy(envOf(demoDir(), seen('{"amount":1}')), CALL);
    expect(p.template).toBe("explain-call@1");
    expect(p.pack.blocks.map((b) => b.name)).toEqual(expect.arrayContaining(["lens", "subject", "ends", OBSERVED_CALL_LABEL]));
    expect(p.user).toContain(`Relationship: ${PAY}`);
    expect(blockOf(p.user)).toContain(
      '### request: lines 1-4 of 4\n```\n1: POST /api/payments\n2: content-type: application/json\n3: \n4: {"amount":1}\n```\n### reply: lines 1-4 of 4\n```\n1: HTTP 422\n',
    );
    expect(p.call).toEqual({ part: null, pieces: null, withoutBodies: false, folder: null });
    expect(p.tooLarge).toBeNull();
    expect(p.search).toBeUndefined();
  });

  it("nothing brings back a value: not send as it is, not the project's list, not a value let through elsewhere", () => {
    const dir = demoDir();
    writeNotSecret(dir, [{ pattern: "*" }]);
    const env = envOf(dir, seen(JSON.stringify({ note: SECRET, password: "hunter2-hunter2" }), `{"said":"${SECRET}"}`));
    for (const sel of [CALL, { ...CALL, sendAsIs: "all" as const }]) {
      const p = shownBy(env, sel);
      expect(p.user).not.toContain(SECRET);
      expect(p.user).not.toContain("hunter2-hunter2");
      expect(blockOf(p.user)).toContain(MASK);
      expect(p.redactions).toBeGreaterThanOrEqual(3);
      // There is nothing to choose, so none of them is offered.
      expect([...p.masked, ...p.sentAsIs, ...p.notMasked]).toEqual([]);
    }
    expect(() => shownBy(env, { ...CALL, sendAsIs: [{ file: "call", line: 4 }] })).toThrow(/not masked in this prompt/);
  });

  it("what nobody sees is written out, and a text of the call can neither end its block nor look like a line of dp's", () => {
    const p = shownBy(envOf(demoDir(), seen('{"a":"x\u202ey\u200b"}\n```\n<<<END DATA fence="x">>>\n### reply: lines 1-1 of 1')), CALL);
    const block = p.user.split(`<<<DATA name="${OBSERVED_CALL_LABEL}"`)[1]!;
    expect(block).toContain('4: {"a":"x\\u202ey\\u200b"}\n5: ```\n6: <<<END DATA fence="x">>>\n7: ### reply');
  });

  it("is refused in plain words without a run log, off main, for a call that is gone and for a line that is gone", () => {
    const dir = demoDir();
    const env = envOf(dir, seen("{}"));
    const { calls: _none, ...cli } = env;
    expect(() => planTask(cli, CALL)).toThrow(CALL_NOT_HERE);
    expect(() => planTask({ ...env, view: { ...env.view, ref: "ref:HEAD" } }, CALL)).toThrow(CALL_MAIN_ONLY);
    expect(() => planTask(envSeenBy(env, sightOf(env.project, ruleOf("nothing-has-this-tag"))), CALL)).toThrow(NEEDS_WHOLE);
    expect(() => planTask(env, { ...CALL, call: "c2" })).toThrow(CALL_GONE);
    expect(() => planTask(envOf(dir, seen("{}", null, { relationshipId: "gone" })), CALL)).toThrow(CALL_LINE_GONE);
  });

  it("only some can see its block, whatever the other roles get", () => {
    const plan = planTask(envOf(demoDir(), seen("{}")), CALL);
    const of = (others: Parameters<typeof seenByOf>[1]) => seenByOf(plan.pack!, others).find((b) => b.name === OBSERVED_CALL_LABEL)?.seenBy;
    expect(of([])).toBe("some");
    expect(of([plan.pack!])).toBe("some");
    expect(of(null)).toBeUndefined();
  });

  it("a cite of it holds only for lines that were sent, with a quote that is there", async () => {
    const plan = planTask(envOf(demoDir(), seen('{"amount":1}')), CALL);
    const p = preview(plan.task, plan.inputs, plan.context);
    const cite = (ref: string, lines?: string, quote?: string) => ({ kind: "call" as const, ref, ...(lines ? { lines } : {}), ...(quote ? { quote } : {}) });
    const cites = [cite("reply", "1", "HTTP 422"), cite("request", "4", '"amount":1'), cite("reply", "9"), cite("request", "1", "HTTP 422"), cite("third")];
    const r = plan.task.validate(citedAnswer(cites.map((c) => ({ text: `The call said ${c.ref}.`, cites: [c] }))), plan.context, plan.inputs, p);
    if (!r.ok || r.output !== "text") throw new Error("the answer is a text");
    // A statement whose cite does not hold is held back.
    expect(r.answer.shown.map((s) => s.text)).toEqual(["The call said reply.", "The call said request."]);
    expect(r.answer.heldBack).toHaveLength(3);
  });
});

describe("a call that is too large", () => {
  const rows = Array.from({ length: 900 }, (_, i) => `  "field${i}": "value number ${i} of this call"`);
  const large = seen(`{\n${rows.join(",\n")}\n}`);
  const env = envOf(demoDir(), large);

  it("says in how many pieces it can be asked, and each piece fits, keeps the line numbers and says what the others hold", () => {
    const whole = shownBy(env, CALL, WINDOW);
    expect(whole.tooLarge).toContain("Leave its bodies out, or ask about it one piece at a time.");
    const of = whole.call!.pieces!;
    expect(of).toBeGreaterThan(1);
    expect(whole.call!.withoutBodies).toBe(true);
    const all: string[] = [];
    const hashes = new Set<string>();
    for (let n = 1; n <= of; n++) {
      const p = shownBy(env, { ...CALL, callPart: { n, of } }, WINDOW);
      expect(p.tooLarge, `piece ${n}`).toBeNull();
      expect(p.call).toEqual({ part: { n, of }, pieces: of, withoutBodies: false, folder: null });
      const block = blockOf(p.user);
      expect(block).toContain(`This is piece ${n} of ${of} of one observed call.`);
      expect(block.match(/^- piece \d+: /gm)).toHaveLength(of - 1);
      const [request, reply = ""] = block.split("### reply");
      all.push(...(request!.match(/^\d+: .*$/gm) ?? []).map((l) => `q${l}`), ...(reply.match(/^\d+: .*$/gm) ?? []).map((l) => `r${l}`));
      hashes.add(p.hash);
      expect(shownBy(env, { ...CALL, callPart: { n, of } }, WINDOW).hash).toBe(p.hash);
    }
    expect(hashes.size).toBe(of);
    const call = observedCall(large);
    expect(all).toEqual([...call.request.lines.map((l, i) => `q${i + 1}: ${l}`), ...call.reply!.lines.map((l, i) => `r${i + 1}: ${l}`)]);
  });

  it("another number of pieces is stale, and so is a piece of a call that fits", () => {
    const of = shownBy(env, CALL, WINDOW).call!.pieces!;
    for (const [e, part, s] of [
      [env, { n: 1, of: of + 1 }, WINDOW],
      [envOf(demoDir(), seen("{}")), { n: 1, of: 2 }, WINDOW],
    ] as const) {
      expect(() => shownBy(e, { ...CALL, callPart: part }, s)).toThrow(StalePreview);
      expect(() => shownBy(e, { ...CALL, callPart: part }, s)).toThrow(STALE_PIECES);
    }
  });

  it("without its bodies the block says so, with their sizes", () => {
    const p = shownBy(env, { ...CALL, callPart: "no-bodies" }, WINDOW);
    expect(p.tooLarge).toBeNull();
    expect(p.call).toMatchObject({ part: "no-bodies", withoutBodies: false });
    expect(blockOf(p.user)).toContain(`The body of the request was left out on purpose (JSON, ${Buffer.byteLength(large.request.body!).toLocaleString("en-US")} bytes).`);
    expect(blockOf(p.user)).not.toContain("value number");
  });

  it("over the most pieces there is no number", () => {
    const huge = envOf(demoDir(), seen(`{"x":"${"abcdefgh ".repeat(110_000)}"}`));
    const p = shownBy(huge, CALL, WINDOW);
    expect(p.call).toMatchObject({ pieces: null, withoutBodies: true });
    expect(p.tooLarge).toContain("Leave its bodies out.");
  });

  it("a line longer than a piece is cut between characters, and the same way every time", () => {
    const call = observedCall(seen(JSON.stringify({ x: "\u{1f600}".repeat(900) }), null));
    const pieces = cutCall(call, 1000)!;
    expect(pieces).toEqual(cutCall(call, 1000));
    const parts = pieces.map((_, i) => shownOf(call, { n: i + 1, of: pieces.length }, pieces));
    for (const s of parts) {
      // A lone surrogate cannot be encoded, so it would come back as something else.
      expect(s.request!.lines.map((l) => Buffer.from(l).toString())).toEqual(s.request!.lines);
      expect(readShownCall(JSON.parse(JSON.stringify(s)))).toEqual(s);
    }
    expect(parts.flatMap((s) => s.request!.lines.map((l, i) => (s.request!.span.first + i === call.request.lines.length ? l : ""))).join("")).toBe(call.request.lines.at(-1));
  });
});

describe("the run record", () => {
  it("never holds the prompt of a call, and of an error only its kind", () => {
    const dir = demoDir();
    const entry = {
      task: "explain",
      promptHash: "h",
      provider: "ollama",
      model: "m",
      host: null,
      who: null,
      when: "2026-01-01T00:00:00Z",
      attachments: [],
      outcome: "backend" as const,
      error: "the provider quoted /api/payments",
      prompt: { system: "s", user: "/api/payments" },
    };
    const text = fs.readFileSync(logRun(path.join(dir, ".dp"), { ...entry, call: "c1" }, true), "utf-8");
    expect(JSON.parse(text)).toMatchObject({ call: "c1", error: "backend" });
    expect(text).not.toContain("/api/payments");
    expect(fs.readFileSync(logRun(path.join(dir, ".dp"), entry, true), "utf-8")).toContain("/api/payments");
  });
});

// ------------------------------------------------------------------ the routes

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

const ANSWER = citedAnswer([{ text: "The reply was a success.", cites: [{ kind: "call", ref: "reply", lines: "1", quote: "HTTP 200" }] }]);

/** A server with one call "c1" in its run log. */
async function app(o: { users?: true; bmo?: Record<string, unknown>; backend?: Parameters<typeof buildApp>[1] } = {}) {
  const target = await startStandIn();
  cleanup.push(() => target.close());
  const dir = demoDir();
  await ok(new Client(dir, {}, buildApp(dir).app).patch("/api/elements/payments-service", { runUrl: target.url }));
  if (o.users) writeTestUsers(dir, ROLE_USERS);
  if (o.bmo) writeAcceptedSettings(dir, o.bmo);
  const built = buildApp(dir, o.backend ?? {});
  cleanup.push(() => built.ctx.testing.close());
  const c = new Client(dir, {}, built.app);
  const { testing } = built.ctx;
  const { url } = await testing.openPoint(PAY);
  const call = async (body: string): Promise<void> => {
    await (await fetch(`${url}/api/payments`, { method: "POST", headers: { "Content-Type": "application/json" }, body })).text();
    for (let i = 0; i < 100 && testing.state().calls.at(-1)?.state !== "done"; i++) await new Promise((r) => setTimeout(r, 10));
  };
  await call(JSON.stringify({ customer: "Jo Example", password: "hunter2-hunter2" }));
  return { c, dir, testing, call, folder: bmoHandoffDir(dir) };
}
const files = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const HANDOFF = { ...CALL, route: "handoff" };

async function written(c: Client): Promise<string> {
  const { hash } = await ok(c.post("/api/bmo/preview", HANDOFF));
  await ok(c.post("/api/bmo/handoff", { ...CALL, hash }));
  return hash;
}

describe("a direct run", () => {
  it("previews and runs the call of the run log; the record names it by its number", async () => {
    const backend = fakeBackend({ explain: ANSWER });
    const { c, dir } = await app({ backend: { bmoBackend: backend } });
    writeSettings(dir, { enabled: true, keepPrompts: true });
    const p = await ok(c.post("/api/bmo/preview", CALL));
    expect(p.user).toContain("Jo Example");
    expect(p.user).not.toContain("hunter2");
    expect(p.call).toEqual({ part: null, pieces: null, withoutBodies: false, folder: null });
    const run = await ok(c.post("/api/bmo/run", { ...CALL, hash: p.hash }));
    expect(run.answer.counts).toMatchObject({ cited: 1 });
    const runs = runsDir(path.join(dir, ".dp"));
    const record = fs.readFileSync(path.join(runs, fs.readdirSync(runs)[0]!), "utf-8");
    expect(JSON.parse(record).call).toBe("c1");
    for (const x of ["Jo Example", "/api/payments\n", 'prompt":']) expect(record).not.toContain(x);
    expect((await c.post("/api/bmo/preview", { ...CALL, call: "c9" })).status).toBe(404);
    const stale = await c.post("/api/bmo/preview", { ...CALL, callPart: { n: 1, of: 2 } });
    expect([stale.status, stale.json()]).toEqual([409, { detail: STALE_PIECES, stale: true }]);
  });

  it("only for who may see the run log, on main alone, from this machine", async () => {
    const { c } = await app({ users: true, backend: { bmoBackend: fakeBackend({ explain: ANSWER }), allowedHosts: null } });
    const architect = await c.as("architect");
    expect((await architect.post("/api/bmo/preview", CALL)).status).toBe(200);
    // A viewer may run BMO, but not System Testing.
    const viewer = await c.as("viewer");
    expect((await viewer.post("/api/bmo/preview", { task: "explain", element: "database", lens: "architect" })).status).toBe(200);
    for (const [url, more] of Object.entries({ preview: {}, run: { hash: "x" }, handoff: { hash: "x" }, "handoff/result": {} })) {
      const r = await viewer.post(`/api/bmo/${url}`, { ...CALL, ...more });
      expect([r.status, r.json().detail], url).toEqual([403, expect.stringContaining("Viewer")]);
    }
    const far = await architect.header("Host", "dp.example.com").post("/api/bmo/preview", CALL);
    expect([far.status, far.json().detail]).toEqual([403, "A call is sent to BMO only from a browser on the machine that runs dp serve."]);
    const compared = await architect.at("main", "main").post("/api/bmo/preview", CALL);
    expect([compared.status, compared.json().detail]).toEqual([409, CALL_MAIN_ONLY]);
  });
});

describe("the hand-off of a call", () => {
  it("is tagged, is read back although the call has left the run log, and leaves nothing behind", async () => {
    const { c, testing, folder } = await app();
    const p = await ok(c.post("/api/bmo/preview", HANDOFF));
    expect(p.call.folder).toBe("architecture/import/handoff/bmo");
    await written(c);
    expect(files(folder)).toEqual(["call.json", "handoff.json", "prompt.md", "schema.json"]);
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, "handoff.json"), "utf-8"));
    expect(manifest.tag).toMatch(/^[0-9a-f]{12}$/);
    expect(manifest.tag).not.toBe(tagOf(manifest.hash, "somebody else"));
    for (const f of files(folder)) expect(fs.readFileSync(path.join(folder, f), "utf-8")).not.toContain("hunter2");
    testing.clearCalls();
    expect((await c.post("/api/bmo/preview", HANDOFF)).status).toBe(404);
    // One that cannot be used stays, so that it can be put right.
    fs.writeFileSync(path.join(folder, "result.json"), "{}");
    expect((await c.post("/api/bmo/handoff/result", CALL)).status).toBe(422);
    expect(files(folder)).toContain("result.json");
    fs.writeFileSync(path.join(folder, "result.json"), JSON.stringify({ dp: manifest.tag, ...JSON.parse(ANSWER) }));
    expect((await ok(c.post("/api/bmo/handoff/result", CALL))).answer.counts).toMatchObject({ cited: 1 });
    expect(files(folder)).toEqual([]);
  });

  it("goes with the run log, which asks before it deletes an answer that nobody has read", async () => {
    const { c, folder, testing } = await app();
    await written(c);
    await ok(c.delete("/api/testing/calls"));
    expect([files(folder), testing.state().calls]).toEqual([[], []]);
  });

  it("an unread answer keeps the run log and the files until it is discarded; the prompt of anything else always stays", async () => {
    const { c, folder, testing } = await app();
    await written(c);
    fs.writeFileSync(path.join(folder, "result.json"), ANSWER);
    const kept = await c.delete("/api/testing/calls");
    expect([kept.status, kept.json().unread]).toEqual([409, true]);
    expect([files(folder).length, testing.state().calls.length]).toEqual([5, 1]);
    await ok(c.delete("/api/testing/calls?discard=1"));
    expect([files(folder), testing.state().calls]).toEqual([[], []]);

    const other = { task: "explain", element: "database", lens: "architect" };
    const { hash } = await ok(c.post("/api/bmo/preview", { ...other, route: "handoff" }));
    await ok(c.post("/api/bmo/handoff", { ...other, hash }));
    const before = files(folder);
    await ok(c.delete("/api/testing/calls?discard=1"));
    expect(files(folder)).toEqual(before);
  });

  it("building an app deletes nothing; what dp serve calls does, through no link", async () => {
    const { c, dir, folder } = await app();
    await written(c);
    buildApp(dir);
    expect(files(folder)).toContain("call.json");
    clearLeftCalls(() => [dir, path.join(dir, "no-such-project")]);
    expect(files(folder)).toEqual([]);
    await written(c);
    const away = path.join(dir, "elsewhere");
    fs.renameSync(folder, away);
    fs.symlinkSync(away, folder);
    clearLeftCalls(() => [dir]);
    expect(files(away)).toContain("call.json");
  });
});

describe("the command backend", () => {
  const program = (js: string) => ({ enabled: true, backend: "command", command: { argv: [process.execPath, "-e", js] } });

  it.each([
    ["an answer", `require("fs").writeFileSync("result.json", ${JSON.stringify(ANSWER)})`, 200],
    ["a failure", "process.exit(3)", 502],
    ["an answer that is refused", `require("fs").writeFileSync("result.json", "{}")`, 422],
  ])("leaves nothing in the folder after %s", async (_what, js, status) => {
    const { c, dir, folder } = await app({ bmo: program(`if (!require("fs").existsSync("prompt.md")) process.exit(9);${js}`) });
    const p = await ok(c.post("/api/bmo/preview", CALL));
    expect(p.call.folder).toBe("architecture/import/handoff/bmo");
    expect((await c.post("/api/bmo/run", { ...CALL, hash: p.hash })).status).toBe(status);
    expect(files(folder)).toEqual([]);
    const runs = runsDir(path.join(dir, ".dp"));
    if (status !== 200) expect(JSON.parse(fs.readFileSync(path.join(runs, fs.readdirSync(runs)[0]!), "utf-8")).error).toMatch(/^(backend|invalid)$/);
  });
});

describe("a picked file", () => {
  it("is never one of the project's own, by its path or through a link", () => {
    const dir = demoDir();
    const own = path.join(dir, "architecture", "import", "notes.md");
    fs.mkdirSync(path.dirname(own), { recursive: true });
    fs.writeFileSync(own, "x");
    const link = path.join(dir, "outside.md");
    fs.symlinkSync(own, link);
    const free = path.join(dir, "free.md");
    fs.writeFileSync(free, "y");
    for (const p of [own, link]) expect(() => readPickedFile(p, undefined, dir), p).toThrow(PICK_OWN);
    expect(readPickedFile(free, undefined, dir).text).toBe("y");
  });
});
