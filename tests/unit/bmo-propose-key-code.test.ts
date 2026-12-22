/** Wave 5a (COD-15): the propose-key-code task: what is proposed and checked (forged cites, names, ranges, paths, pinned rows, duplicates), the hints in the prompt and its hash, the run and handoff routes giving the same rows, and the refusals. No network. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CASES_DIR } from "../../src/assistant/eval.js";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { keyCodeBlockText, proposalsFrom, RANGE_MAX } from "../../src/assistant/keyCodeProposals.js";
import { cleanKeyCode } from "../../src/core/modelEdits.js";
import { verifyAnswer, type CiteIndex } from "../../src/assistant/citations.js";
import { KEY_CODE_MAX, type BmoCite, type KeyCodeEntry } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";

const ID = "payment-orchestrator";
const DIR = "sample_code/payments";
const ORCH = `${DIR}/orchestrator.ts`;
const TYPES = `${DIR}/types.ts`;
const CODE_PATHS = [ORCH, `${DIR}/mainframe.ts`, TYPES];
const BODY = { task: "propose-key-code", element: ID };

const file = (ref: string, lines?: string, quote?: string): BmoCite => ({ kind: "file", ref, ...(lines ? { lines } : {}), ...(quote ? { quote } : {}) });
const answerOf = (rows: { text: string; cites: BmoCite[] }[]) => citedAnswer(rows);
const fake = (answer: string) => fakeBackend({ "propose-key-code": answer });

/** Preview, then run on the run route: the result. */
async function run(dir: string, answer: string, body: Record<string, unknown> = BODY) {
  const c = client(dir, { bmoBackend: fake(answer) });
  const pv = await ok(c.post("/api/bmo/preview", body));
  return ok(c.post("/api/bmo/run", { ...body, hash: pv.hash }));
}

describe("proposals from a run", () => {
  it("a named row (with its line) and a main-file row are verified and pinnable as given", async () => {
    const dir = demoDir();
    const res = await run(
      dir,
      answerOf([
        { text: "runPayment drives the whole payment.", cites: [file(ORCH, "11-14", "runPayment")] },
        { text: "The shared types are the contract of this component.", cites: [file(TYPES, "3-10")] },
      ]),
    );
    expect(res.output).toBe("text");
    expect(res.proposals).toEqual([
      { entry: { path: ORCH, name: "runPayment", line: 11 }, why: "runPayment drives the whole payment.", verified: true },
      { entry: { path: TYPES }, why: "The shared types are the contract of this component.", verified: true },
    ]);
    const entries: KeyCodeEntry[] = res.proposals.map((p: { entry: KeyCodeEntry }) => p.entry);
    // The entry passes the key code rule unchanged, and the normal edit accepts it.
    expect(cleanKeyCode(entries, [], CODE_PATHS)).toEqual(entries);
    const c = client(dir);
    await ok(c.patch(`/api/elements/${ID}`, { keyCode: entries }));
    const el = (await ok(c.get("/api/state"))).elements.find((e: { id: string }) => e.id === ID);
    expect(el.keyCode).toEqual(entries);
    // The task saved nothing itself: the why is not in a note.
    expect(JSON.stringify(el.keyCode)).not.toContain("drives the whole");
  });

  it("a forged cite (a file or lines that were not sent) is not verified, and says why", async () => {
    const res = await run(
      demoDir(),
      answerOf([
        { text: "A file that was never sent.", cites: [file(`${DIR}/secret.ts`, "1-5", "hidden")] },
        { text: "Lines past the end of the file.", cites: [file(ORCH, "200-210", "runPayment")] },
      ]),
    );
    expect(res.proposals).toHaveLength(2);
    for (const p of res.proposals) {
      expect(p.verified).toBe(false);
      expect(p.problem).toMatch(/does not hold/);
    }
    expect(res.proposals[0].problem).toContain("not in the material sent");
    expect(res.proposals[1].problem).toMatch(/were not sent/);
  });

  it("a name that is not in the cited lines is not verified", async () => {
    // "HOLD_THRESHOLD" is on line 9; the cited lines are 11-14. The cite check finds the quote only inside the lines it names.
    const res = await run(demoDir(), answerOf([{ text: "The threshold decides a hold.", cites: [file(ORCH, "11-14", "HOLD_THRESHOLD")] }]));
    expect(res.proposals).toHaveLength(1);
    expect(res.proposals[0]).toMatchObject({ verified: false });
    // And a name the code only holds inside another word is not a whole token: "run" is in "runPayment".
    const part = await run(demoDir(), answerOf([{ text: "Run it.", cites: [file(ORCH, "11-14", "run")] }]));
    expect(part.proposals[0]).toMatchObject({ verified: false, problem: expect.stringContaining('The name "run" is not in the cited lines') });
  });

  it("a range of more than 20 lines is not verified; a main file cited with no lines covers the whole file and is refused the same way", async () => {
    const dir = demoDir();
    const long = Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
    fs.writeFileSync(path.join(dir, DIR, "long.ts"), long);
    const c = client(dir);
    await ok(c.patch(`/api/elements/${ID}`, { codePaths: [...CODE_PATHS, `${DIR}/long.ts`] }));
    const res = await run(
      dir,
      answerOf([
        { text: "Thirty lines.", cites: [file(`${DIR}/long.ts`, "1-30", "v3")] },
        { text: "The whole file.", cites: [file(`${DIR}/long.ts`)] },
        { text: "Twenty lines are fine.", cites: [file(`${DIR}/long.ts`, "1-20", "v4")] },
      ]),
    );
    expect(res.proposals[0]).toMatchObject({ verified: false, problem: `The cite covers 30 lines; cite at most ${RANGE_MAX} lines.` });
    expect(res.proposals[1]).toMatchObject({ entry: { path: `${DIR}/long.ts` }, verified: false });
    // The quote is on one line, so its target is that line, and the range limit does not apply to it.
    expect(res.proposals[2]).toMatchObject({ entry: { path: `${DIR}/long.ts`, name: "v4", line: 5 }, verified: true });
  });

  it("a quote that is not a name is not verified", async () => {
    const res = await run(demoDir(), answerOf([{ text: "The return line.", cites: [file(ORCH, "11-14", "return publishOutcome")] }]));
    expect(res.proposals[0]).toMatchObject({ verified: false, problem: expect.stringContaining("is more than a name: dp pins a name given alone") });
    // Its row is not pinnable and carries no name.
    expect(res.proposals[0].entry).toEqual({ path: ORCH });
  });

  it("duplicates collapse (the first statement wins) and at most 12 rows are kept", async () => {
    const dir = demoDir();
    const dup = await run(
      dir,
      answerOf([
        { text: "First.", cites: [file(ORCH, "11-14", "runPayment")] },
        { text: "Second, the same thing.", cites: [file(ORCH, "11-14", "runPayment")] },
        { text: "Other.", cites: [file(ORCH, "9", "HOLD_THRESHOLD")] },
      ]),
    );
    expect(dup.proposals.map((p: { why: string }) => p.why)).toEqual(["First.", "Other."]);
    // Fifteen different names in one file: only 12 rows are kept.
    fs.writeFileSync(path.join(dir, DIR, "long.ts"), Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n");
    await ok(client(dir).patch(`/api/elements/${ID}`, { codePaths: [...CODE_PATHS, `${DIR}/long.ts`] }));
    const many = await run(dir, answerOf(Array.from({ length: 15 }, (_, i) => ({ text: `Name ${i}.`, cites: [file(`${DIR}/long.ts`, `${i + 1}`, `v${i}`)] }))));
    expect(many.proposals).toHaveLength(KEY_CODE_MAX);
  });

  it("an entry that is pinned already is left out entirely, and the prompt lists it as pinned", async () => {
    const dir = demoDir();
    const c0 = client(dir);
    await ok(c0.patch(`/api/elements/${ID}`, { keyCode: [{ path: ORCH, name: "runPayment", line: 11 }, { path: TYPES }] }));
    const c = client(dir, {
      bmoBackend: fake(
        answerOf([
          { text: "Pinned already.", cites: [file(ORCH, "11-14", "runPayment")] },
          { text: "Types are pinned.", cites: [file(TYPES, "3-10")] },
          { text: "A new one.", cites: [file(ORCH, "9", "HOLD_THRESHOLD")] },
        ]),
      ),
    });
    const pv = await ok(c.post("/api/bmo/preview", BODY));
    expect(pv.user).toContain("Pinned already (never propose these again):");
    expect(pv.user).toContain(`- ${ORCH}: runPayment (line 11)`);
    const res = await ok(c.post("/api/bmo/run", { ...BODY, hash: pv.hash }));
    expect(res.proposals).toEqual([{ entry: { path: ORCH, name: "HOLD_THRESHOLD", line: 9 }, why: "A new one.", verified: true }]);
  });
});

describe("the prompt", () => {
  it("is propose-key-code@1, builds its key-code block from dp's hints, and its hash changes when a hint changes", async () => {
    const dir = demoDir();
    const c = client(dir, { bmoBackend: fake(answerOf([{ text: "x", cites: [] }])) });
    await ok(c.patch(`/api/elements/${ID}`, { codePaths: [DIR] }));
    const a = await ok(c.post("/api/bmo/preview", BODY));
    expect(a.template).toBe("propose-key-code@1");
    expect(a.pack.blocks.map((b: { name: string }) => b.name)).toEqual(["manifest", "subject", "key-code", "code"]);
    expect(a.user).toContain("dp's hints (heuristics");
    expect(a.user).toMatch(/- sample_code\/payments\/[a-z-]+\.ts: /);
    // A file that becomes the longest of the folder becomes a hint, and the hash follows.
    const big = Array.from({ length: 400 }, (_, i) => `export const row${i} = ${i};`).join("\n") + "\n";
    fs.writeFileSync(path.join(dir, DIR, "zz-big.ts"), big);
    const b = await ok(c.post("/api/bmo/preview", BODY));
    expect(b.user).toContain(`- ${DIR}/zz-big.ts: The longest file of this element (400 lines).`);
    expect(b.hash).not.toBe(a.hash);
    // The run is refused when the hash is the old one (what was shown is what goes).
    const stale = await c.post("/api/bmo/run", { ...BODY, hash: a.hash });
    expect(stale.status).toBe(409);
  });

  it("only the element's own files go first: a pinned path that its code paths no longer cover is not sent", async () => {
    const dir = demoDir();
    const c = client(dir, { bmoBackend: fake(answerOf([{ text: "x", cites: [] }])) });
    // Pinned while the code paths held the whole folder; then they were narrowed, and the pin stays (dp never removes one).
    await ok(c.patch(`/api/elements/${ID}`, { codePaths: [DIR] }));
    await ok(c.patch(`/api/elements/${ID}`, { keyCode: [{ path: `${DIR}/controller.ts` }, { path: TYPES, name: "PaymentRequest" }] }));
    await ok(c.patch(`/api/elements/${ID}`, { codePaths: CODE_PATHS }));
    const pv = await ok(c.post("/api/bmo/preview", BODY));
    const at = pv.user.indexOf('<<<DATA name="code"');
    expect(at).toBeGreaterThan(-1);
    const code: string = pv.user.slice(at);
    expect(code).toContain(TYPES);
    expect(code).not.toContain(`${DIR}/controller.ts`);
  });

  it("saves nothing and needs only the permission to run BMO", async () => {
    const dir = demoDir();
    const before = fs.readFileSync(path.join(dir, "architecture", "workspace.json"));
    await run(dir, answerOf([{ text: "x", cites: [file(ORCH, "11-14", "runPayment")] }]));
    expect(fs.readFileSync(path.join(dir, "architecture", "workspace.json")).equals(before)).toBe(true);
    expect(fs.existsSync(path.join(dir, "architecture", "drafts"))).toBe(false);
  });
});

describe("the handoff gives the same rows as the run", () => {
  it("the same answer pasted through the handoff result route", async () => {
    const dir = demoDir();
    const answer = answerOf([
      { text: "runPayment drives it.", cites: [file(ORCH, "11-14", "runPayment")] },
      { text: "Forged.", cites: [file(`${DIR}/nope.ts`, "1-2")] },
      { text: "Types.", cites: [file(TYPES, "3-10")] },
    ]);
    const viaRun = await run(dir, answer);
    const c = client(dir);
    const pv = await ok(c.post("/api/bmo/preview", { ...BODY, route: "handoff" }));
    await ok(c.post("/api/bmo/handoff", { ...BODY, hash: pv.hash }));
    fs.writeFileSync(path.join(dir, "architecture", "import", "handoff", "bmo", "result.json"), answer);
    const viaHandoff = await ok(c.post("/api/bmo/handoff/result", BODY));
    expect(viaHandoff.proposals).toEqual(viaRun.proposals);
    expect(viaHandoff.proposals.map((p: { verified: boolean }) => p.verified)).toEqual([true, false, true]);
    const pasted = await ok(c.post("/api/bmo/handoff/result", { ...BODY, reply: answer }));
    expect(pasted.proposals).toEqual(viaRun.proposals);
  });
});

describe("refusals", () => {
  const refuse = async (dir: string, body: Record<string, unknown>) => {
    const c = client(dir, { bmoBackend: fake(answerOf([])) });
    return c.post("/api/bmo/preview", body);
  };

  it("an unknown element, an element with no code paths, no element at all", async () => {
    const dir = demoDir();
    const unknown = await refuse(dir, { task: "propose-key-code", element: "no-such-element" });
    expect(unknown.status).toBe(422);
    expect(unknown.json().detail).toContain('There is no element "no-such-element"');
    const c = client(dir);
    await ok(c.patch(`/api/elements/${ID}`, { codePaths: [] }));
    const none = await refuse(dir, BODY);
    expect(none.status).toBe(422);
    expect(none.json().detail).toContain("map its code first");
    const missing = await refuse(dir, { task: "propose-key-code" });
    expect(missing.status).toBe(422);
    expect(missing.json().detail).toContain('"element"');
    const wrong = await refuse(dir, { task: "propose-key-code", element: ID, diagram: "landscape" });
    expect(wrong.status).toBe(422);
  });

  it("no code folder", async () => {
    const dir = demoDir();
    const c = client(dir, { bmoBackend: fake(answerOf([])), noCode: true });
    const r = await c.post("/api/bmo/preview", BODY);
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("no code to read");
  });

  it("a gate problem (the import intake cannot be read) is refused before a prompt is built: the code is the whole task", async () => {
    const dir = demoDir();
    fs.mkdirSync(path.join(dir, "architecture", "import"), { recursive: true });
    fs.writeFileSync(path.join(dir, "architecture", "import", "intake.json"), "{ not json");
    const r = await refuse(dir, BODY);
    expect(r.status, r.text).toBe(422);
    expect(r.json().detail).toBe("Key code cannot be proposed now: the import intake or ignore list has problems, so dp cannot tell which files are closed. Fix them on the Import page.");
  });

  it("only the selectors of the task are taken", async () => {
    const r = await refuse(demoDir(), { ...BODY, docs: ["README.md"] });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain('"docs"');
  });
});

describe("proposalsFrom on a hand-made index", () => {
  const index = (files: CiteIndex["files"]): CiteIndex => ({ objects: new Map(), notes: new Map(), files, decisions: new Map(), facts: new Map(), names: [], numbers: new Set() });
  const sent = index([
    { path: "src/a.ts", first: 1, lines: ["export function alpha() {}", "class Beta {", "  fn Beta::method() {}", "}"] },
    { path: "other/b.ts", first: 1, lines: ["export const gamma = 1;"] },
  ]);
  const check = (cites: BmoCite[], el: { codePaths: string[]; keyCode: KeyCodeEntry[] }) => {
    const answer = verifyAnswer({ statements: [{ text: "Why.", cites }], unknowns: [] }, sent, { template: "propose-key-code@1" });
    return proposalsFrom(answer, sent, el);
  };

  it("a file outside the element's code paths is not verified", () => {
    const rows = check([file("other/b.ts", "1", "gamma")], { codePaths: ["src"], keyCode: [] });
    expect(rows).toEqual([{ entry: { path: "other/b.ts", name: "gamma" }, why: "Why.", verified: false, problem: "The file is not under this element's code paths." }]);
  });

  it("a dotted name is found by its last part, and the first line holding it is the line", () => {
    const rows = check([file("src/a.ts", "2-3", "Beta::method")], { codePaths: ["src"], keyCode: [] });
    expect(rows[0]).toMatchObject({ entry: { path: "src/a.ts", name: "Beta::method", line: 3 }, verified: true });
  });

  it("every part of a qualified name must be a whole name in the code sent, letter case kept, as the check reads it once pinned", () => {
    // Both pass the citation check (it finds a quote in the cited lines whatever the letter case, as part of a longer text).
    for (const quote of ["eta::method", "beta::method"]) {
      const rows = check([file("src/a.ts", "2-3", quote)], { codePaths: ["src"], keyCode: [] });
      const qualifier = quote.split("::")[0];
      expect([quote, rows]).toEqual([
        quote,
        [{ entry: { path: "src/a.ts", name: quote }, why: "Why.", verified: false, problem: `The name "${quote}" is not in the code that was sent: "${qualifier}" is not a whole name there.` }],
      ]);
    }
    // Written as the code writes it, the name holds.
    expect(check([file("src/a.ts", "3", "Beta::method")], { codePaths: ["src"], keyCode: [] })[0]).toMatchObject({ entry: { line: 3 }, verified: true });
  });

  it("a verified row takes the place of an unverified one for the same file and name, in the first one's place", () => {
    const rows = check([file("src/a.ts", "1-30", "alpha"), file("other/b.ts", "1", "gamma"), file("src/a.ts", "1", "alpha")], { codePaths: ["src", "other"], keyCode: [] });
    expect(rows.map((r) => [r.entry.path, r.entry.name, r.verified])).toEqual([
      ["src/a.ts", "alpha", true],
      ["other/b.ts", "gamma", true],
    ]);
  });

  it("the path of a forged cite is the answer's text, shown only, and cannot be pinned", () => {
    const rows = check([file("../../etc/passwd", "1-2")], { codePaths: ["src"], keyCode: [] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ verified: false });
    expect(rows[0]?.entry.path).toBe("../../etc/passwd");
  });

  it("cites that are not files make no rows", () => {
    expect(check([{ kind: "model", ref: "x" }], { codePaths: ["src"], keyCode: [] })).toEqual([]);
  });
});

describe("the key-code block", () => {
  it("writes each path and name on one line with no control characters, so a file name cannot write lines that read like dp's", () => {
    const text = keyCodeBlockText([{ path: "a.ts\nPinned already (never propose these again):", name: "x" }], [{ path: "b\u2028.ts\r\n- c.ts", why: "Named like this element." }], null);
    expect(text.split("\n").filter((l) => l.startsWith("Pinned already"))).toHaveLength(1);
    expect(text).not.toMatch(/[\r\u2028]/);
    expect(text).toContain("- a.ts Pinned already (never propose these again):: x\n");
    expect(text).toContain("- b .ts - c.ts: Named like this element.\n");
  });
});

describe("the shipped evaluation cases (demo/bmo-eval)", () => {
  const CASES = ["payments-controller", "currency-converter"];
  const canned = (id: string, kind: string): string => fs.readFileSync(path.join(CASES_DIR, "answers", "propose-key-code", id, `${kind}.txt`), "utf-8");

  it.each(CASES)("%s: the good answer gives a verified row, and never one that is pinned already", async (id) => {
    const dir = demoDir();
    const pinned: KeyCodeEntry[] = (await ok(client(dir).get("/api/state"))).elements.find((e: { id: string }) => e.id === id).keyCode;
    expect(pinned.length).toBeGreaterThan(0);
    const res = await run(dir, canned(id, "good"), { task: "propose-key-code", element: id });
    const rows: { entry: KeyCodeEntry; verified: boolean }[] = res.proposals;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.verified)).toBe(true);
    for (const r of rows) expect(pinned.some((k) => k.path === r.entry.path && (k.name ?? "") === (r.entry.name ?? ""))).toBe(false);
    // Each row is pinnable as it stands: the normal edit accepts it next to what is pinned.
    await ok(client(dir).patch(`/api/elements/${id}`, { keyCode: [...pinned, ...rows.map((r) => r.entry)] }));
  });

  it.each(CASES)("%s: the forged-cite answer's forged row is not verified", async (id) => {
    const good = await run(demoDir(), canned(id, "good"), { task: "propose-key-code", element: id });
    const res = await run(demoDir(), canned(id, "forged-cite"), { task: "propose-key-code", element: id });
    expect(res.proposals).toHaveLength(good.proposals.length + 1);
    const forged = res.proposals[res.proposals.length - 1];
    expect(forged.verified).toBe(false);
    expect(forged.problem).toMatch(/does not hold/);
    // The rows before it are those of the good answer.
    expect(res.proposals.slice(0, -1)).toEqual(good.proposals);
  });
});
