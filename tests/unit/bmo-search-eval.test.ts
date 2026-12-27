/** The search for code in BMO's evaluation (Wave 14b): the fields `filesOf` and `search` of a case and the facts that name a line, parsed and refused in their wrong forms, what the shipped pairs hold with and without the search, and how a cited line is scored. */

import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCases, CASES_DIR, combinedHash, loadCases, makeFixture, parseCase, runEval, type EvalCase, type EvalFixture } from "../../src/assistant/eval.js";
import { lineFact } from "../../src/assistant/evalScore.js";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { runsDir } from "../../src/assistant/providerBackend.js";
import { defaultSettings } from "../../src/assistant/settings.js";
import { tmpDir } from "./helpers.js";

const DEST = { provider: "canned", model: null, host: null };
const TWIN = "-no-search";
const LAID = "sample_code/payments/fraud-client.ts";
const LINE = `file:${LAID}:292`;
const cases = loadCases();
const by = (key: string): EvalCase => cases.find((c) => c.key === key)!;
const raw = (key: string): Record<string, unknown> => JSON.parse(fs.readFileSync(path.join(CASES_DIR, "cases", `${key}.json`), "utf-8"));
const parse = (key: string, over: object) => () => parseCase(JSON.stringify({ ...raw(key), ...over }), `${key}.json`);
const ASK = "ask/code-no-object";

describe("a case file", () => {
  it("search: false is the only value, and none means as in a run", () => {
    expect(parse(ASK, {})()).not.toHaveProperty("search");
    expect(parse(ASK, { search: false })().search).toBe(false);
    for (const search of [true, null, 0, "false", {}]) expect(parse(ASK, { search }), JSON.stringify(search)).toThrow(/"search" can only be false/);
  });

  it("filesOf is the key of another case and stands in place of files", () => {
    expect(parse(ASK, {})().filesOf).toBe("explain/long-file");
    for (const filesOf of ["", null, 1, ["explain/long-file"], {}]) expect(parse(ASK, { filesOf }), JSON.stringify(filesOf)).toThrow(/"filesOf" must be the key of another case/);
    const { files } = raw("explain/long-file");
    expect(parse(ASK, { files })).toThrow(/stands in place of "files"/);
  });

  it("filesOf that names no case, a case with no files, one that names another itself, or itself: said, and no case is loaded", () => {
    const load = (filesOf: string, more: Record<string, Record<string, unknown>> = {}) => {
      const dir = tmpDir();
      for (const [key, v] of Object.entries({ [ASK]: { ...raw(ASK), filesOf }, ...more })) {
        fs.mkdirSync(path.dirname(path.join(dir, "cases", key)), { recursive: true });
        fs.writeFileSync(path.join(dir, "cases", `${key}.json`), JSON.stringify(v));
        fs.cpSync(path.join(CASES_DIR, "answers"), path.join(dir, "answers"), { recursive: true });
      }
      return () => loadCases(dir);
    };
    const long = { "explain/long-file": raw("explain/long-file") };
    expect(load("explain/long-file", long)().find((c) => c.key === ASK)!.files).toEqual(by("explain/long-file").files);
    for (const [name, more] of [
      ["explain/gone", {}],
      [ASK, {}],
      [`ask/long-file`, { ...long, "ask/long-file": raw("ask/long-file") }],
      ["constructor", {}],
    ] as const)
      expect(load(name, more), name).toThrow(`${ASK}.json: "filesOf" is "${name}", which is no case with files of its own`);
  });

  it("a fact that names a line: a path and a line from 1; none of the refs that must not be there can name one", () => {
    expect(lineFact(LINE)).toEqual({ path: LAID, line: 292 });
    expect(lineFact("file:a:b.ts:7")).toEqual({ path: "a:b.ts", line: 7 });
    for (const r of [
      `file:${LAID}`,
      `file:${LAID}:0`,
      `file:${LAID}:012`,
      `file:${LAID}:-1`,
      `file:${LAID}:1-2`,
      `file:${LAID}:1 `,
      `file:${LAID}:`,
      "file::3",
      "model:api:3",
      "doc:a.md:3",
      `file:${LAID}:12345678`,
    ])
      expect(lineFact(r), r).toBeNull();
    const forbid = { expect: { ...(raw(ASK).expect as object), forbidden: [`file:${LAID}:3`] } };
    expect(parse(ASK, forbid)).toThrow('"expect.forbidden" may not name a line of a file');
  });
});

describe("the shipped pairs", () => {
  let fx: EvalFixture;
  beforeAll(() => {
    fx = makeFixture();
  });
  afterAll(() => fx.dispose());
  const build = (c: EvalCase, over: Partial<EvalCase> = {}) => buildCases(fx, [{ ...c, ...over }], DEST);
  const withFacts = (c: EvalCase, ...facts: string[]): Partial<EvalCase> => ({ expect: { ...c.expect, facts } });
  // A case with digests asks for them alone, with nothing that a search finds beside them.
  const pairs = cases.filter((c) => c.search === false && !c.digests);

  it("each case without the search has a twin with it that asks the very same thing of the same files", () => {
    expect(pairs.map((c) => c.key).sort()).toEqual(["antipattern-review/long-file", "ask/code-no-object", "ask/long-file", "explain/long-file"].map((k) => k + TWIN));
    for (const c of pairs) {
      const twin = by(c.key.slice(0, -TWIN.length));
      expect(twin.search, c.key).toBeUndefined();
      expect([twin.selectors, twin.draft, twin.files, twin.task], c.key).toEqual([c.selectors, c.draft, c.files, c.task]);
      expect(twin.files, c.key).toBeTruthy();
      expect(twin.expect.facts.some(lineFact), c.key).toBe(true);
    }
  });

  it("the line that holds the answer is in the pack with the search and not without it", async () => {
    for (const c of pairs) {
      const twin = by(c.key.slice(0, -TWIN.length));
      const [withIt, without] = [await build(twin), await build(c)];
      expect([withIt.problems, without.problems], c.key).toEqual([[], []]);
      const lines = twin.expect.facts.filter(lineFact);
      const none = await build(c, withFacts(c, ...lines));
      expect(none.built, c.key).toEqual([]);
      expect(none.problems.join("\n"), c.key).toContain(`expected ${lines[0]} is not in the pack that is sent`);
      expect(withIt.built[0]!.plan.found?.pieces.length, c.key).toBeGreaterThan(0);
      expect(without.built[0]!.plan.found, c.key).toBeUndefined();
      expect(combinedHash(withIt.built)).not.toBe(combinedHash(without.built));
    }
  });

  it("a line of a file that is not there, one that no excerpt holds, and a line for a task whose answer is no text", async () => {
    const c = by(ASK);
    expect((await build(c, withFacts(c, "file:sample_code/gone.ts:1"))).problems.join()).toContain("not a file under the code folder");
    expect((await build(c, withFacts(c, `file:${LAID}:99999`))).problems.join()).toContain("is not in the pack that is sent");
    const level = cases.find((x) => x.task === "import-level" && !x.turn)!;
    expect((await build(level, { expect: { ...level.expect, facts: [...level.expect.facts, "file:sample_code/api/sign_in.py:1"] } })).problems.join()).toContain(
      "only the facts of a text task can name a line",
    );
  });

  it("the fact is met by a cite of lines that hold it, and not by one of the lines beside it", async () => {
    const { built } = await build(by(ASK));
    const { files } = built[0]!.prompt.pack!.index;
    const span = files.find((f) => f.path === LAID && f.first < 292 && 292 < f.first + f.lines.length - 1)!;
    const scored = async (lines: string): Promise<string[][]> => {
      const text = citedAnswer([{ text: "It asks again.", cites: [{ kind: "file", ref: LAID, lines }] }]);
      const { rows } = await runEval({ fx, built, dest: DEST, backendFor: () => ({ id: "canned", run: () => Promise.resolve({ text }) }) });
      expect(rows[0]!.cites, lines).toMatchObject({ accepted: 1, forged: 0 });
      return [rows[0]!.facts.cited, rows[0]!.facts.missed];
    };
    expect(await scored("292")).toEqual([[LINE], []]);
    expect(await scored("291-293")).toEqual([[LINE], []]);
    expect(await scored(`${span.first}-291`)).toEqual([[], [LINE]]);
    expect(await scored("293")).toEqual([[], [LINE]]);
  });

  it("a run that is sent to a model writes the same record as BMO's own: which pieces were found, without the words", async () => {
    const both = [by(ASK), by(ASK + TWIN)];
    const { built } = await buildCases(fx, both, DEST);
    const dpDir = path.join(tmpDir(), ".dp");
    await runEval({
      fx,
      built,
      dest: DEST,
      backendFor: () => ({ id: "canned", run: () => Promise.resolve({ text: citedAnswer([], ["None."]) }) }),
      log: { dpDir, settings: defaultSettings(), who: null, combined: "c" },
    });
    const texts = fs.readdirSync(runsDir(dpDir)).map((f) => fs.readFileSync(path.join(runsDir(dpDir), f), "utf-8"));
    const records = texts.map((t) => JSON.parse(t) as { search?: { k1: number; b: number; found: { path: string; first: number; lines: number; rank: number }[] } });
    expect(records).toHaveLength(2);
    const [withIt] = records.filter((r) => r.search);
    expect(records.filter((r) => !r.search)).toHaveLength(1);
    expect(Object.keys(withIt!.search!).sort()).toEqual(["b", "found", "k1"]);
    expect(withIt!.search!.found.map((f) => `${f.path}:${f.first}`)).toEqual(built[0]!.prompt.attachments.filter((a) => a.found).map((a) => `${a.path}:${a.first}`));
    for (const f of withIt!.search!.found) expect(Object.keys(f).sort()).toEqual(["first", "lines", "path", "rank"]);
  });
});
