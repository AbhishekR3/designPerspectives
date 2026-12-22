/** Wave 5b (COD-10): the resolve-imports task: the block that lists the imports, the code that is sent for them (the line of each import included), the checked rows and why a row is not verified, and the files a BMO evaluation case lays over the sample code. No network. */

import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { verifyAnswer, type CiteIndex } from "../../src/assistant/citations.js";
import { objectExcerpts } from "../../src/assistant/codeExcerpts.js";
import { EvalError, parseCase } from "../../src/assistant/eval.js";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { choicesFrom, importExcerptOptions, importFiles, importsBlockText, IMPORT_RANGE_MAX } from "../../src/assistant/importChoices.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { AMBIGUOUS_CANDIDATES_MAX, AMBIGUOUS_MAX, type AmbiguousImport, type BmoCite, type ImportChoice } from "../../src/shared/types.js";
import fs from "node:fs";
import path from "node:path";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

const APP = "src/app.py";
const A = "a/common/masking.py";
const B = "b/common/masking.py";
const imp = (line: number, spec: string, candidates: string[], file = APP): AmbiguousImport => ({ file, line, spec, candidates, matches: candidates.length });
const ONE = imp(3, "common.masking", [A, B]);
const TWO = imp(4, "common.retry", ["a/common/retry.py", "b/common/retry.py"]);
const LISTED = [ONE, TWO];

/** A cite index as if these files had been sent, each with 40 lines. */
function indexOf(files: string[]): CiteIndex {
  return {
    objects: new Map(),
    notes: new Map(),
    files: files.map((p) => ({ path: p, first: 1, lines: Array.from({ length: 40 }, (_, i) => `line ${i + 1}`) })),
    decisions: new Map(),
    facts: new Map(),
    names: [],
    numbers: new Set(),
  };
}

const file = (ref: string, lines?: string): BmoCite => ({ kind: "file", ref, ...(lines ? { lines } : {}) });
const SENT = [APP, A, B, "a/common/retry.py", "b/common/retry.py", "other/x.py"];

function rows(statements: { text: string; cites: BmoCite[] }[], listed: AmbiguousImport[] = LISTED, sent: string[] = SENT): ImportChoice[] {
  const answer = verifyAnswer({ statements, unknowns: [] }, indexOf(sent), { template: "resolve-imports@1" });
  return choicesFrom(answer, listed);
}
const one = (...cites: BmoCite[]) => rows([{ text: "It means this one.", cites }]);

describe("the rows of a resolve-imports answer", () => {
  it("a row is verified when one cite covers the import's line and the other is in a candidate; its values come from the list", () => {
    expect(rows([{ text: "It means\nthe first copy.", cites: [file(APP, "1-3"), file(`./${A}`, "1-5")] }])).toEqual([
      { file: APP, line: 3, spec: "common.masking", target: A, why: "It means the first copy.", verified: true },
    ]);
  });

  it.each([
    ["a path that was not sent", [file(APP, "3"), file("forged/masking.py", "1")], "A cite does not hold: not in the material sent."],
    ["lines that were not sent", [file(APP, "3"), file(A, "90-95")], "A cite does not hold: lines 90-95 were not sent."],
    ["a few lines around the import", [file(APP, "1-3"), file(A, "1")], null],
    ["a file that is no candidate", [file(APP, "3"), file("other/x.py", "1")], "The file of the other cite is not one of the files this import matches."],
    ["the same file twice", [file(APP, "3"), file(APP, "10")], "Both cites are in the importing file: one must be in the file the import means."],
    ["one place only", [file(APP, "3")], "A statement must cite two places in files: the import's line and the file it means."],
  ] as const)("%s", (_name, cites, problem) => {
    const r = one(...cites);
    expect(r).toHaveLength(1);
    if (problem === null) expect(r[0]).toMatchObject({ verified: true });
    else expect(r[0]).toEqual({ file: APP, line: 3, spec: "common.masking", target: null, why: "It means this one.", verified: false, problem });
  });

  it("an import cite over the line limit is not verified", () => {
    const r = rows([{ text: "Long.", cites: [file(APP, "1-25"), file(A, "1")] }], [ONE]);
    expect(r[0]).toMatchObject({ verified: false, target: null, problem: `The cite of the import covers 25 lines; cite at most ${IMPORT_RANGE_MAX} lines.` });
  });

  it("a cite that covers two imports is not verified when the file tells which one is meant, and makes no row when it does not", () => {
    expect(one(file(APP, "3-4"), file(A, "1"))).toEqual([
      expect.objectContaining({ line: 3, verified: false, target: null, problem: "The cite covers 2 listed imports; cite the line of one import." }),
    ]);
    expect(one(file(APP, "3-4"), file("other/x.py", "1"))).toEqual([]);
  });

  it("a cite of the candidate that holds another listed import does not take the row, in either order", () => {
    const inCandidate = imp(2, "common.other", ["other/x.py", "other/y.py"], A);
    for (const cites of [
      [file(A, "1-3"), file(APP, "3")],
      [file(APP, "3"), file(A, "1-3")],
    ]) {
      expect(rows([{ text: "The first copy.", cites }], [ONE, inCandidate])).toEqual([expect.objectContaining({ file: APP, line: 3, target: A, verified: true })]);
    }
  });

  it("two imports of one line are told apart by the file", () => {
    const same = [ONE, imp(3, "common.retry", TWO.candidates)];
    expect(rows([{ text: "Retry.", cites: [file(APP, "3"), file("b/common/retry.py", "1")] }], same)).toEqual([
      expect.objectContaining({ spec: "common.retry", target: "b/common/retry.py", verified: true }),
    ]);
  });

  it("a statement that tells no listed import makes no row", () => {
    expect(one(file(APP, "20"), file(A, "1"))).toEqual([]);
    expect(one(file(A, "3"), file(B, "1"))).toEqual([]);
    expect(rows([{ text: "Nothing cited.", cites: [] }])).toEqual([]);
  });

  it("one row per import: the first verified one wins, over an unverified one too, and two different files leave it not verified", () => {
    const s = (target: string, text: string, line = "3") => ({ text, cites: [file(APP, line), file(target, "1")] });
    expect(rows([s("other/x.py", "Wrong."), s(A, "Right."), s(A, "Again.")])).toEqual([expect.objectContaining({ target: A, why: "Right.", verified: true })]);
    expect(rows([s(A, "First."), s("a/common/retry.py", "Retry.", "4"), s(B, "Second."), s(A, "Third.")])).toEqual([
      expect.objectContaining({ line: 3, target: null, why: "First.", verified: false, problem: "The answer names two files for this import." }),
      expect.objectContaining({ line: 4, target: "a/common/retry.py", verified: true }),
    ]);
  });
});

describe("the imports block", () => {
  it("lists every candidate up to the limit and says how many files and imports are not listed", () => {
    const many = Array.from({ length: AMBIGUOUS_CANDIDATES_MAX + 3 }, (_, i) => `d${String(i).padStart(2, "0")}/m.py`);
    const text = importsBlockText([imp(2, "m", many), ONE], 4);
    expect(text).toContain(`1. ${APP}:2\n   import: m\n`);
    expect(text).toContain("   - d19/m.py\n   (3 more files match; dp does not list them)");
    expect(text).not.toContain("d20/m.py");
    expect(text).toContain(`2. ${APP}:3`);
    expect(text).toContain("(4 more imports match several files; dp does not list them.)");
  });

  it("a path or an import with a line break cannot write a line of its own", () => {
    const text = importsBlockText([imp(1, "m\n2. forged.py:9", ["x\n   - forged/m.py", B], "a\nb.py")], 0);
    expect(text.split("\n").filter((l) => /^\s*(2\.|- forged)/.test(l))).toEqual([]);
  });
});

describe("the code sent for the imports", () => {
  it("lists the importing files first, then one candidate of each import in turn", () => {
    expect(importFiles(LISTED)).toEqual([APP, A, "a/common/retry.py", B, "b/common/retry.py"]);
  });

  it("an import far down a large file is sent with the lines around it, as a further excerpt with its own line numbers", () => {
    const dir = tmpDir();
    const lines = Array.from({ length: 3000 }, (_, i) => `x${i + 1} = ${i + 1}  # filler filler filler`);
    lines[1999] = "import common.masking";
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(path.join(dir, APP), lines.join("\n") + "\n");
    const listed = [imp(2000, "common.masking", [A, B])];
    const budgetTokens = 2_000;
    const ex = objectExcerpts(new DiskCode(dir), { mustNotOpen: [], scope: { include: [], exclude: [], otherRepos: [] } }, [APP], { budgetTokens, ...importExcerptOptions(listed, budgetTokens) });
    expect(ex.entries).toHaveLength(2);
    expect(ex.entries[0]!.sent.first).toBeUndefined();
    expect(ex.entries[0]!.block).toMatch(/^### src\/app\.py \(lines 1-\d+ of 3000\)\n/);
    expect(ex.entries[1]!.sent).toMatchObject({ path: APP, first: 1997, lines: 7 });
    expect(ex.entries[1]!.block).toContain("### src/app.py (lines 1997-2003 of 3000)\n```\n1997: ");
    expect(ex.entries[1]!.block).toContain("2000: import common.masking");
    expect(ex.leftOut).toEqual([]);
    const after = ex.entries[0]!.sent.lines;
    expect(ex.entries[0]!.unsent).toEqual({
      after,
      ranges: [
        [after + 1, 1996],
        [2004, 3000],
      ],
    });
  });

  it("a kept window that does not fit leaves the file sent and counted, with its lines listed as not sent", () => {
    const dir = tmpDir();
    const body = Array.from({ length: 100 }, (_, i) => (i > 80 ? "y".repeat(400) : `x${i}`));
    fs.writeFileSync(path.join(dir, "a.py"), body.join("\n") + "\n");
    fs.writeFileSync(path.join(dir, "b.py"), "b = 1\n");
    const ex = objectExcerpts(new DiskCode(dir), { mustNotOpen: [], scope: { include: [], exclude: [], otherRepos: [] } }, ["a.py", "b.py"], {
      budgetTokens: 100,
      maxFileBytes: 100,
      maxFiles: 1,
      keep: () => [90],
    });
    expect(ex.entries.map((e) => e.sent.path)).toEqual(["a.py"]);
    const after = ex.entries[0]!.sent.lines;
    expect(ex.entries[0]!.unsent).toEqual({ after, ranges: [[after + 1, 100]] });
    // The file counts as one of the files read, so the next one is over the limit.
    expect(ex.leftOut).toEqual([{ path: "b.py", reason: "only 1 files are read for one question" }]);
  });
});

describe("the preview of a file cut before a kept line", () => {
  it("lists the lines that are not sent", async () => {
    const dir = project();
    const lines = Array.from({ length: 3000 }, (_, i) => `x${i + 1} = ${i + 1}  # filler filler filler`);
    lines[1999] = "import common.masking";
    write(dir, MASK_PY, lines.join("\n") + "\n");
    const pv = await ok(clientOf(dir).post("/api/bmo/preview", BODY));
    expect(block(pv.user, "manifest")).toMatch(/mask_pii\.py, lines \d+-1996, 2004-3000.*cut after line \d+/);
  });
});

describe("the files of an evaluation case", () => {
  const text = (files: unknown) =>
    JSON.stringify({ id: "x", task: "resolve-imports", about: "x", selectors: { element: "e" }, draft: null, expect: { facts: [], unknowns: [], forbidden: [] }, canned: ["good"], files });

  it("takes text under sample_code/", () => {
    expect(parseCase(text({ "sample_code/a/b.py": "x = 1\n" }), "resolve-imports/x.json").files).toEqual({ "sample_code/a/b.py": "x = 1\n" });
  });

  it.each(["../x.py", "/etc/x", "sample_code/../x.py", "architecture/workspace.json", "sample_code/.env", "sample_code//x.py", "sample_code\\x.py", "sample_code/a\nb.py", "sample_code/"])(
    "refuses the path %j",
    (p) => {
      expect(() => parseCase(text({ [p]: "x" }), "resolve-imports/x.json")).toThrow(EvalError);
    },
  );

  it("refuses anything that is not text", () => {
    expect(() => parseCase(text({ "sample_code/a.py": 1 }), "resolve-imports/x.json")).toThrow(/must be text/);
    expect(() => parseCase(text([]), "resolve-imports/x.json")).toThrow(EvalError);
  });
});

// ------------------------------------------------------------------ on a project

const ID = "pii-masker";
const MASK_PY = "sample_code/pipeline/mask_pii.py";
const EVENTS = "sample_code/libs_events/common/masking.py";
const LOGS = "sample_code/libs_logs/common/masking.py";
const THIRD = "sample_code/libs_audit/common/masking.py";
const BODY = { task: "resolve-imports", element: ID };

function write(dir: string, rel: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}

/** The demo, where the PII Masker's file imports `common.masking` and two folders hold it. */
function project(): string {
  const dir = demoDir();
  write(dir, MASK_PY, "import common.masking\n\n\ndef mask(events):\n    return [common.masking.redact(e) for e in events]\n");
  write(dir, EVENTS, "def redact(event):\n    return dict(event)\n");
  write(dir, LOGS, "def redact(line):\n    return line.strip()\n");
  return dir;
}

const meant = { text: "It redacts an event.", cites: [file(MASK_PY, "1"), file(EVENTS, "1-2")] };
const ANSWER = citedAnswer([meant, { text: "A file that was never sent.", cites: [file(MASK_PY, "1"), file("sample_code/nope.py", "1")] }]);
const clientOf = (dir: string, answer = ANSWER) => client(dir, { bmoBackend: fakeBackend({ "resolve-imports": answer }) });

/** The data block `name` of a prompt's user text. */
const block = (user: string, name: string): string => user.split(`<<<DATA name="${name}"`)[1]?.split("<<<END DATA")[0] ?? "";

describe("the list of a run", () => {
  it("names the import and every candidate, and sends the import's line and the candidates", async () => {
    const pv = await ok(clientOf(project()).post("/api/bmo/preview", BODY));
    expect(pv.template).toBe("resolve-imports@1");
    expect(pv.pack.blocks.map((b: { name: string }) => b.name)).toEqual(["manifest", "subject", "imports", "code"]);
    expect(block(pv.user, "imports")).toContain(`1. ${MASK_PY}:1\n   import: common.masking\n   candidate files:\n   - ${EVENTS}\n   - ${LOGS}\n`);
    const code = block(pv.user, "code");
    expect(code).toContain(`### ${MASK_PY} (5 lines)\n\`\`\`\n1: import common.masking\n`);
    for (const f of [EVENTS, LOGS]) expect(code).toContain(`### ${f} (2 lines)`);
  });

  it("a file the gate closes is no candidate and is named nowhere in the prompt", async () => {
    const dir = project();
    write(dir, THIRD, "def redact(audit):\n    return audit\n");
    write(dir, "architecture/import/ignore.json", JSON.stringify({ ignore: ["sample_code/libs_audit/**"] }));
    const pv = await ok(clientOf(dir).post("/api/bmo/preview", BODY));
    expect(block(pv.user, "imports")).toContain(`   - ${EVENTS}\n   - ${LOGS}\n`);
    expect(pv.system + pv.user).not.toContain("libs_audit");
  });

  it("the preview hash changes when a candidate is added, and the old hash no longer runs", async () => {
    const dir = project();
    const c = clientOf(dir);
    const a = await ok(c.post("/api/bmo/preview", BODY));
    write(dir, THIRD, "def redact(audit):\n    return audit\n");
    const b = await ok(c.post("/api/bmo/preview", BODY));
    expect(block(b.user, "imports")).toContain(THIRD);
    expect(b.hash).not.toBe(a.hash);
    expect((await c.post("/api/bmo/run", { ...BODY, hash: a.hash })).status).toBe(409);
  });

  it("lists the first imports and counts the rest", async () => {
    const dir = project();
    const names = Array.from({ length: AMBIGUOUS_MAX + 2 }, (_, i) => `m${String(i).padStart(2, "0")}`);
    write(dir, MASK_PY, names.map((n) => `import common.${n}\n`).join(""));
    for (const n of names) for (const lib of ["libs_events", "libs_logs"]) write(dir, `sample_code/${lib}/common/${n}.py`, "x = 1\n");
    const pv = await ok(clientOf(dir).post("/api/bmo/preview", BODY));
    const imports = block(pv.user, "imports");
    expect(imports).toContain(`${AMBIGUOUS_MAX}. ${MASK_PY}:${AMBIGUOUS_MAX}\n`);
    expect(imports).not.toContain(`import: common.m${AMBIGUOUS_MAX}\n`);
    expect(imports).toContain("(2 more imports match several files; dp does not list them.)");
  });

  it("is the draft's in a draft, with its planned files", async () => {
    const dir = project();
    const c = clientOf(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Audit" }));
    const draft = c.at(`draft:${id}`);
    await ok(draft.post("/api/code/file", { path: THIRD, content: "def redact(audit):\n    return audit\n" }));
    expect(block((await ok(draft.post("/api/bmo/preview", BODY))).user, "imports")).toContain(THIRD);
    expect(block((await ok(c.post("/api/bmo/preview", BODY))).user, "imports")).not.toContain(THIRD);
  });

  it("is that commit's at a git version", async () => {
    const dir = project();
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir });
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "start");
    write(dir, THIRD, "def redact(audit):\n    return audit\n");
    const c = clientOf(dir);
    const then = block((await ok(c.at("ref:HEAD").post("/api/bmo/preview", BODY))).user, "imports");
    expect(then).toContain(LOGS);
    expect(then).not.toContain(THIRD);
    expect(block((await ok(c.post("/api/bmo/preview", BODY))).user, "imports")).toContain(THIRD);
  });
});

describe("a resolve-imports run", () => {
  const rowsOf = [{ file: MASK_PY, line: 1, spec: "common.masking", target: EVENTS, why: "It redacts an event.", verified: true }];

  it("gives the checked rows and saves nothing", async () => {
    const dir = project();
    const read = () => ["workspace.json", "designperspectives.json"].map((f) => fs.readFileSync(path.join(dir, "architecture", f), "utf-8"));
    const before = read();
    const c = clientOf(dir);
    const pv = await ok(c.post("/api/bmo/preview", BODY));
    const res = await ok(c.post("/api/bmo/run", { ...BODY, hash: pv.hash }));
    expect(res.imports).toEqual(rowsOf);
    expect(read()).toEqual(before);
    expect(fs.existsSync(path.join(dir, "architecture", "drafts"))).toBe(false);
  });

  it("the same answer through the handoff, read from its file or pasted, gives the same rows", async () => {
    const dir = project();
    const c = client(dir);
    const pv = await ok(c.post("/api/bmo/preview", { ...BODY, route: "handoff" }));
    await ok(c.post("/api/bmo/handoff", { ...BODY, hash: pv.hash }));
    write(dir, "architecture/import/handoff/bmo/result.json", ANSWER);
    expect((await ok(c.post("/api/bmo/handoff/result", BODY))).imports).toEqual(rowsOf);
    expect((await ok(c.post("/api/bmo/handoff/result", { ...BODY, reply: ANSWER }))).imports).toEqual(rowsOf);
  });
});

describe("refusals", () => {
  const detail = async (dir: string, body: Record<string, unknown> = BODY, opts: { noCode?: boolean } = {}) => {
    const r = await client(dir, { bmoBackend: fakeBackend({ "resolve-imports": ANSWER }), ...opts }).post("/api/bmo/preview", body);
    expect(r.status, r.text).toBe(422);
    return r.json().detail as string;
  };

  it("no element, an unknown one, a diagram or a relationship", async () => {
    const dir = project();
    expect(await detail(dir, { task: "resolve-imports" })).toContain('"element"');
    expect(await detail(dir, { ...BODY, element: "no-such" })).toBe('There is no element "no-such" in this version of the model.');
    for (const k of ["diagram", "relationship"]) expect(await detail(dir, { ...BODY, [k]: "x" })).toContain(`"${k}" is not used by "resolve-imports"`);
  });

  it("no code paths", async () => {
    const dir = project();
    await ok(client(dir).patch(`/api/elements/${ID}`, { codePaths: [] }));
    expect(await detail(dir)).toContain("map its code first");
  });

  it("no code to read", async () => {
    expect(await detail(project(), BODY, { noCode: true })).toContain("There is no code to read");
  });

  it("the gate cannot be built", async () => {
    const dir = project();
    write(dir, "architecture/import/intake.json", "{ not json");
    expect(await detail(dir)).toMatch(/^Unclear imports cannot be asked about now: the import intake or ignore list has problems/);
  });

  it("no import that matches several files", async () => {
    const dir = project();
    fs.rmSync(path.join(dir, LOGS));
    expect(await detail(dir)).toBe('No import in the code of "PII Masker" matches several files, so there is nothing to ask.');
  });
});
