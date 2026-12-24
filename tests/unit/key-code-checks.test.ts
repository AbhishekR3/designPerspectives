/** Key code checks and hints (Wave 5a, COD-15): each status and rule, moved lines, masking, one read per file, the five hint signals and their caps, closed files, a draft's planned code, `dp check` lines through the gate, the challenge task's lints and `dp check --hub`. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { projectCodeGate, searchGate } from "../../src/assistant/fileGate.js";
import { planTask, type BmoEnv } from "../../src/assistant/runTask.js";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { checkProject } from "../../src/core/cliReports.js";
import { CodePlan, DiskCode, OverlayCode, type CodeGate, type CodeSource } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { checkKeyCode, keyCodeHints, keyCodeResponse, KEY_CODE_HINTS_MAX, LANGUAGE_FILES_MAX } from "../../src/core/keyCode.js";
import { buildIndex, CODE_KEY, KEY_CODE_KEY, setJson } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { writeIntake, intakePath } from "../../src/import/intake.js";
import { checkHubFolder, copyDemoHub } from "../../src/server/hub.js";
import { KEY_CODE_RULES, type KeyCodeEntry } from "../../src/shared/types.js";
import { demoDir, tmpDir } from "./helpers.js";

const ID = "payments-service";
const NAME = "Payments Service";
const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

function write(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}

/** A demo project (code folder = project folder) with files, and the payments service given code paths and key code. */
function world(files: Record<string, string>, codePaths: string[], keyCode: KeyCodeEntry[], intake?: unknown) {
  const dir = demoDir();
  write(dir, files);
  if (intake !== undefined) writeIntake(dir, intake);
  const project = new Project(dir);
  project.edit((ws) => {
    const el = buildIndex(ws).elements.get(ID);
    if (!el) throw new Error("no payments service");
    setJson(el, CODE_KEY, codePaths);
    setJson(el, KEY_CODE_KEY, keyCode);
  });
  const code = new DiskCode(project.codeRoot);
  const env = { project, drafts: new Drafts(project, null), disk: code, view: { src: project, ref: "main" as const, code } } satisfies BmoEnv;
  const gate = searchGate(env);
  if ("problem" in gate) throw new Error(gate.problem);
  return { dir, project, code, env, gate, el: { name: NAME, codePaths, keyCode } };
}

const A = "export function convert() {}\n\nclass Converter {\n  convert() {}\n}\nconst x = 1;\nconvert();\n";

describe("checkKeyCode", () => {
  const entries: KeyCodeEntry[] = [
    { path: "kc/a.ts" }, // 0 a file, no name
    { path: "kc/a.ts", name: "Converter.convert" }, // 1 no stored line: the definition in the class it names
    { path: "kc/a.ts", name: "Converter::convert", line: 4 }, // 2 the second definition, where it is pinned
    { path: "kc/a.ts", name: "convert", line: 2 }, // 3 moved to the definition
    { path: "kc/a.ts", name: "convert", line: 5 }, // 4 moved to the nearest definition
    { path: "kc/a.ts", name: "Converter#convert", line: 6 }, // 5 moved to the nearest definition, though the use on line 7 is nearer
    { path: "kc/a.ts", name: "Convert" }, // 6 letter case kept
    { path: "kc/a.ts", name: "conver" }, // 7 whole token only
    { path: "kc/gone.ts" }, // 8 file-missing
    { path: "other/b.ts" }, // 9 outside-paths
  ];

  it("gives every status and rule, in the order of the entries", () => {
    const w = world({ "kc/a.ts": A }, ["kc"], entries);
    const got = checkKeyCode(w.code, w.gate, w.el);
    expect(got.map((g) => g.entry)).toEqual(entries);
    expect(got.map((g) => [g.status, g.line, g.rule])).toEqual([
      ["ok", undefined, undefined],
      ["ok", 4, undefined],
      ["ok", 4, undefined],
      ["moved", 1, undefined],
      ["moved", 4, undefined],
      ["moved", 4, undefined],
      ["name-missing", undefined, KEY_CODE_RULES.nameMissing],
      ["name-missing", undefined, KEY_CODE_RULES.nameMissing],
      ["file-missing", undefined, KEY_CODE_RULES.fileMissing],
      ["outside-paths", undefined, KEY_CODE_RULES.outsidePaths],
    ]);
    expect(Object.values(KEY_CODE_RULES)).toEqual(["key-code/file-missing", "key-code/name-missing", "key-code/outside-paths"]);
    expect(got[1]?.text).toBe("Defined at line 4.");
    expect(got[3]?.text).toBe("Defined at line 1 (pinned at line 2).");
    expect(got[6]?.text).toBe('"Convert" is not in the file any more.');
    expect(got[8]?.text).toBe("The file is not there any more.");
  });

  it("moves to the nearest occurrence, the earlier one on a tie", () => {
    const text = "x\nfoo\nx\nx\nx\nfoo\nx\n"; // foo on lines 2 and 6
    const w = world({ "kc/t.ts": text }, ["kc"], []);
    const at = (line: number) => checkKeyCode(w.code, w.gate, { codePaths: ["kc"], keyCode: [{ path: "kc/t.ts", name: "foo", line }] })[0];
    expect(at(4)).toMatchObject({ status: "moved", line: 2 });
    expect(at(5)).toMatchObject({ status: "moved", line: 6 });
    expect(at(2)).toMatchObject({ status: "ok", line: 2 });
  });

  it("is not-checked without a code folder, under a missing code path, and for a closed file, which never says whether it exists", () => {
    const w = world({ "kc/a.ts": A, "kc/private/p.ts": "convert\n" }, ["kc"], [], { mustNotOpen: ["kc/private/**"] });
    const none: CodeSource = { hasRoot: false, label: "nothing", kind: () => null, list: () => [], read: () => null };
    expect(checkKeyCode(none, w.gate, { codePaths: ["kc"], keyCode: [{ path: "kc/a.ts", name: "convert" }] })[0]).toMatchObject({
      status: "not-checked",
      text: "Not checked: there is no code folder.",
    });
    const under = checkKeyCode(w.code, w.gate, { codePaths: ["kc"], keyCode: [{ path: "kc/a.ts" }] }, { missingPaths: ["kc"] })[0];
    expect(under?.status).toBe("not-checked");
    const closed = checkKeyCode(w.code, w.gate, { codePaths: ["kc"], keyCode: [{ path: "kc/private/p.ts", name: "convert" }, { path: "kc/private/never-there.ts" }, { path: "kc/.hidden.ts" }] });
    expect(closed.map((c) => c.status)).toEqual(["not-checked", "not-checked", "not-checked"]);
    expect(closed[0]?.text).toBe(closed[1]?.text.replace("never-there", "p"));
    expect(closed[0]?.text).toMatch(/must-not-open/);
    expect(closed.map((c) => c.rule)).toEqual([undefined, undefined, undefined]);
    // Under a closed code path, an entry says the same whether that code path is there or missing (the closed test comes first).
    const closedPath = { codePaths: ["kc/private"], keyCode: [{ path: "kc/private/p.ts" }] };
    const there = checkKeyCode(w.code, w.gate, closedPath)[0];
    expect(there?.text).toMatch(/must-not-open/);
    expect(checkKeyCode(w.code, w.gate, closedPath, { missingPaths: ["kc/private"] })[0]).toEqual(there);
    // A gate that allows no file after the file is found: not-checked as well.
    const shut: CodeGate = { allows: () => false, closed: () => null, mask: (_r, t) => t };
    expect(checkKeyCode(w.code, shut, { codePaths: ["kc"], keyCode: [{ path: "kc/a.ts" }] })[0]?.status).toBe("not-checked");
    // A text that cannot be masked cannot be read as text.
    const unmaskable: CodeGate = { allows: () => true, closed: () => null, mask: () => null };
    expect(checkKeyCode(w.code, unmaskable, { codePaths: ["kc"], keyCode: [{ path: "kc/a.ts", name: "convert" }] })[0]).toMatchObject({
      status: "not-checked",
      text: "Not checked: the file cannot be read as text.",
    });
  });

  it("reads a pinned secret value as name-missing, never found", () => {
    const w = world({ "kc/s.ts": `const token = "${TOKEN}";\nconst other = 1;\n` }, ["kc"], []);
    const [r] = checkKeyCode(w.code, w.gate, { codePaths: ["kc"], keyCode: [{ path: "kc/s.ts", name: TOKEN, line: 1 }] });
    expect(r).toMatchObject({ status: "name-missing", rule: KEY_CODE_RULES.nameMissing });
    expect(r?.line).toBeUndefined();
  });

  it("reads each distinct file once per call", () => {
    const w = world({ "kc/a.ts": A, "kc/b.ts": A }, ["kc"], []);
    const reads: string[] = [];
    const counting: CodeSource = {
      hasRoot: true,
      label: w.code.label,
      kind: (rel) => w.code.kind(rel),
      list: (rel) => w.code.list(rel),
      read: (rel) => {
        reads.push(rel);
        return w.code.read(rel);
      },
      resolved: (rel) => w.code.resolved(rel),
    };
    const keyCode = [
      { path: "kc/a.ts", name: "convert" },
      { path: "kc/a.ts", name: "Converter.convert" },
      { path: "kc/a.ts" },
      { path: "kc/b.ts", name: "convert" },
      { path: "kc/b.ts", name: "convert", line: 5 },
    ];
    expect(checkKeyCode(counting, w.gate, { codePaths: ["kc"], keyCode }).map((c) => c.status)).toEqual(["ok", "ok", "ok", "ok", "moved"]);
    expect(reads.sort()).toEqual(["kc/a.ts", "kc/b.ts"]);
  });

  it("checks a draft's planned code: a name the plan removes is name-missing", () => {
    const w = world({ "kc/a.ts": A }, ["kc"], []);
    const plan = new CodePlan(tmpDir());
    plan.write("kc/a.ts", "export function other() {}\n", A);
    plan.write("kc/new.ts", "export function fresh() {}\n", null);
    const overlay = new OverlayCode(w.code, plan);
    const planned = searchGate({ project: w.project, view: { code: overlay } });
    if ("problem" in planned) throw new Error(planned.problem);
    const keyCode = [
      { path: "kc/a.ts", name: "convert" },
      { path: "kc/a.ts", name: "other" },
      { path: "kc/new.ts", name: "fresh" },
    ];
    expect(checkKeyCode(w.code, w.gate, { codePaths: ["kc"], keyCode }).map((c) => c.status)).toEqual(["ok", "name-missing", "file-missing"]);
    expect(checkKeyCode(overlay, planned, { codePaths: ["kc"], keyCode }).map((c) => c.status)).toEqual(["name-missing", "ok", "ok"]);
  });

  it("keyCodeResponse with a problem: every entry not-checked, no hints", () => {
    const w = world({ "kc/a.ts": A }, ["kc"], []);
    const el = { name: NAME, codePaths: ["kc"], keyCode: [{ path: "kc/a.ts" }] };
    const r = keyCodeResponse(w.code, { problem: "the intake has problems." }, ID, el);
    expect(r).toEqual({
      owner: ID,
      entries: [{ entry: { path: "kc/a.ts" }, status: "not-checked", text: "Not checked: the intake has problems." }],
      hints: [],
      hintsCut: null,
      languages: [],
      languagesCut: null,
    });
    expect(keyCodeResponse(w.code, w.gate, ID, el)).toMatchObject({ owner: ID, entries: [{ status: "ok" }] });
  });
});

describe("keyCodeHints", () => {
  const lines = (n: number) => "const x = 1;\n".repeat(n);
  const FILES: Record<string, string> = {
    "kc/payments/payments_service.ts": lines(3), // name
    "kc/payments/payments.ts": lines(2), // folder "payments"
    "kc/shared/ledger.ts": lines(4), // used by three other files
    "kc/shared/rare.ts": lines(4), // named in two other files only
    "kc/payments/u1.ts": 'import l from "./ledger"; import r from "./rare";\n',
    "kc/payments/u2.ts": 'import l from "./ledger"; import r from "./rare";\n',
    "kc/shared/u3.ts": "// see order-service and ledger\n",
    "kc/shared/big.ts": lines(50),
  };
  const PATHS = ["kc/payments", "kc/shared"];

  it("gives each signal in order, each file once, with its reason, and not for a control", () => {
    const w = world(FILES, PATHS, []);
    const r = keyCodeHints(w.code, w.gate, { name: NAME, codePaths: PATHS, keyCode: [] });
    expect(r.cut).toBeNull();
    expect(r.hints).toEqual([
      { path: "kc/payments/payments_service.ts", signal: "name", why: "Named like this element." },
      { path: "kc/payments/payments.ts", signal: "folder", why: 'Named like its folder "payments".' },
      { path: "kc/shared/ledger.ts", signal: "used", why: "Its name appears in 3 other files of this element." },
      { path: "kc/shared/big.ts", signal: "longest", why: "The longest file of this element (50 lines)." },
    ]);
    expect(r.hints.some((h) => h.path === "kc/shared/rare.ts")).toBe(false);
    expect(keyCodeHints(w.code, w.gate, { name: NAME, codePaths: PATHS, keyCode: [] })).toEqual(r);
  });

  it("says what is longer than the longest file it gives: pinned files, the other suggested files and tests, and files it did not look at", () => {
    const files = { "kc/a.ts": lines(19), "kc/b.ts": lines(15), "kc/c.ts": lines(11), "kc/d.ts": lines(5) };
    const w = world(files, ["kc"], []);
    const why = (pins: string[], src: typeof w = w) =>
      keyCodeHints(src.code, src.gate, { name: NAME, codePaths: ["kc"], keyCode: pins.map((p) => ({ path: p })) }).hints.find((h) => h.signal === "longest");
    expect(why([])).toMatchObject({ path: "kc/a.ts", why: "The longest file of this element (19 lines)." });
    expect(why(["kc/a.ts", "kc/b.ts"])).toMatchObject({ path: "kc/c.ts", why: "The longest file of this element (11 lines), apart from pinned files." });
    // A shorter file that is pinned changes nothing.
    expect(why(["kc/d.ts"])).toMatchObject({ path: "kc/a.ts", why: "The longest file of this element (19 lines)." });
    const more = world({ ...files, "kc/payments_service.ts": lines(30), "kc/tests/huge.ts": lines(40) }, ["kc"], []);
    expect(why([], more)).toMatchObject({ path: "kc/a.ts", why: "The longest file of this element (19 lines), apart from the other suggested files and tests." });
    expect(why(["kc/a.ts"], more)).toMatchObject({ path: "kc/b.ts", why: "The longest file of this element (15 lines), apart from pinned files, the other suggested files and tests." });
    // The clock runs out after the first files: a longer one may be among the rest.
    let t = 0;
    const cut = keyCodeHints(w.code, w.gate, { name: NAME, codePaths: ["kc"], keyCode: [] }, { now: () => (t += 10), budgetMs: 45 });
    expect(cut.cut).not.toBeNull();
    expect(cut.hints.find((h) => h.signal === "longest")?.why).toMatch(/^The longest file of this element that was looked at \(\d+ lines\)\.$/);
    // A file over dp's size limit is never read, so dp cannot say which file is the longest; a binary file has no lines to count.
    const big = world({ ...files, "kc/schema.sql": "select 1;\n".repeat(110_000) }, ["kc"], []);
    expect(why([], big)).toMatchObject({ path: "kc/a.ts", why: "The longest file of this element that was looked at (19 lines)." });
    const binary = world({ ...files, "kc/logo.bin": "\0\0\0\n" }, ["kc"], []);
    expect(why([], binary)).toMatchObject({ path: "kc/a.ts", why: "The longest file of this element (19 lines)." });
  });

  it("counts a name joined by a dash as a word, and other names spelled the same way as one name", () => {
    const files = {
      "kc/order-service.ts": "x\n",
      "kc/a.ts": "order-service\n",
      "kc/b.ts": "order-service\n",
      "kc/c.ts": "uses order-service here\n",
      "kc/PaymentsService.java": "x\n",
      "kc/Payments Service.md": "x\n",
    };
    const w = world(files, ["kc"], []);
    const hints = keyCodeHints(w.code, w.gate, { name: NAME, codePaths: ["kc"], keyCode: [] }).hints;
    expect(hints.map((h) => [h.path, h.signal])).toEqual([
      ["kc/Payments Service.md", "name"],
      ["kc/PaymentsService.java", "name"],
      ["kc/order-service.ts", "used"],
      ["kc/a.ts", "longest"],
    ]);
  });

  it("gives at most five, pinned files none, and none without code paths or a code folder", () => {
    const many: Record<string, string> = {};
    for (let i = 0; i < 7; i++) many[`kc/d${i}/payments_service.ts`] = "x\n";
    const w = world(many, ["kc"], []);
    const all = keyCodeHints(w.code, w.gate, { name: NAME, codePaths: ["kc"], keyCode: [] }).hints;
    expect(all).toHaveLength(KEY_CODE_HINTS_MAX);
    expect(all.map((h) => h.path)).toEqual([0, 1, 2, 3, 4].map((i) => `kc/d${i}/payments_service.ts`));
    const pinned = keyCodeHints(w.code, w.gate, { name: NAME, codePaths: ["kc"], keyCode: [{ path: "kc/d0/payments_service.ts" }] }).hints;
    expect(pinned.map((h) => h.path)).not.toContain("kc/d0/payments_service.ts");
    expect(pinned).toHaveLength(KEY_CODE_HINTS_MAX);
    expect(keyCodeHints(w.code, w.gate, { name: NAME, codePaths: [], keyCode: [] })).toEqual({ hints: [], cut: null });
    const none: CodeSource = { hasRoot: false, label: "nothing", kind: () => null, list: () => [], read: () => null };
    expect(keyCodeHints(none, w.gate, { name: NAME, codePaths: ["kc"], keyCode: [] })).toEqual({ hints: [], cut: null });
  });

  it("gives no hint for a closed file and does not count it", () => {
    const w = world({ "kc/payments_service.ts": "x\n", "kc/private/payments_service.ts": "x\n", "kc/id_rsa": "x\n" }, ["kc"], [], { mustNotOpen: ["kc/private/**"] });
    const r = keyCodeHints(w.code, w.gate, { name: NAME, codePaths: ["kc"], keyCode: [] });
    expect(r.hints.map((h) => h.path)).toEqual(["kc/payments_service.ts"]);
    expect(r.cut).toBeNull();
  });

  it("says when the time limit cut the look, and how many files it looked at", () => {
    const w = world(FILES, PATHS, []);
    let t = 0;
    // The look at the clock after the first file is gated is past the limit: no file was read, so it says so (never "0 of 0").
    const r = keyCodeHints(w.code, w.gate, { name: NAME, codePaths: PATHS, keyCode: [] }, { now: () => (t += 600), budgetMs: 1000 });
    expect(r.cut).toBe("Hints looked at no file: hints stopped at their time limit of 1 second.");
    // One tick per look at the clock: the first round gates 5 of the 8 files (half of the budget), and the limit falls after
    // the fourth is read.
    let u = 0;
    const r2 = keyCodeHints(w.code, w.gate, { name: NAME, codePaths: PATHS, keyCode: [] }, { now: () => u++, budgetMs: 10 });
    expect(r2.cut).toBe("Hints looked at 4 of at least 5 files: hints stopped at their time limit of 0.01 seconds.");
  });
});

describe("dp check lines", () => {
  const FILES = { "kc/a.ts": A, "kc/private/p.ts": "convert\n" };

  it("warns for a missing file, a missing name and a file outside the code paths; an info for a moved name; nothing for ok", () => {
    const keyCode = [
      { path: "kc/gone.ts" },
      { path: "kc/a.ts", name: "vanished" },
      { path: "other/x.ts" },
      { path: "kc/a.ts", name: "convert", line: 2 },
      { path: "kc/a.ts", name: "convert", line: 4 },
      { path: "kc/a.ts", name: "convert", line: 5 },
      { path: "kc/a.ts" },
    ];
    const w = world(FILES, ["kc"], keyCode);
    const gate = projectCodeGate(w.project);
    const r = checkProject(w.project, { keyCode: gate });
    const mine = (list: string[]) => list.filter((m) => m.includes(`"${NAME}"`));
    expect(mine(r.warnings)).toEqual([
      `"${NAME}" has key code "kc/gone.ts", which is not in ${w.code.label}.`,
      `"${NAME}" has key code "vanished" in "kc/a.ts", which is not in the file any more.`,
      `"${NAME}" has key code "other/x.ts", which is not under its code paths any more.`,
    ]);
    expect(mine(r.infos)).toEqual([`"${NAME}" key code "convert" in "kc/a.ts" moved from line 2 to line 1.`, `"${NAME}" key code "convert" in "kc/a.ts" moved from line 5 to line 4.`]);
    // Without a gate: no key-code line at all.
    const bare = checkProject(w.project);
    expect([...bare.warnings, ...bare.infos].some((m) => m.includes("key code"))).toBe(false);
  });

  it("does not warn a second time for a key code under a missing code path, and never names a closed file", () => {
    const w = world(
      FILES,
      ["kc/gone", "kc/private"],
      [
        { path: "kc/gone/x.ts", name: "a" },
        { path: "kc/private/p.ts", name: "convert" },
      ],
      { mustNotOpen: ["kc/private/**"] },
    );
    const r = checkProject(w.project, { keyCode: projectCodeGate(w.project) });
    expect(r.warnings.filter((m) => m.includes(`"${NAME}"`))).toEqual([`"${NAME}" points to "kc/gone", which does not exist in ${w.project.codeRoot}.`]);
    expect([...r.warnings, ...r.infos].some((m) => m.includes("key code"))).toBe(false);
  });

  it("says once that key code was not checked when the gate cannot be built", () => {
    const w = world(FILES, ["kc"], [{ path: "kc/a.ts" }]);
    fs.mkdirSync(path.dirname(intakePath(w.dir)), { recursive: true });
    fs.writeFileSync(intakePath(w.dir), "{");
    const gate = projectCodeGate(w.project);
    expect("problem" in gate).toBe(true);
    const r = checkProject(w.project, { keyCode: gate });
    expect(r.infos.filter((i) => i.startsWith("Key code was not checked: "))).toHaveLength(1);
    expect(r.warnings.some((m) => m.includes("key code"))).toBe(false);
  });

  it("dp check --hub passes the gate for each project", () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    const root = path.join(hub, "payments");
    const project = new Project(root);
    let name = "";
    project.edit((ws) => {
      const el = buildIndex(ws).elements.values().next().value;
      if (!el) throw new Error("no element");
      name = el.name;
      setJson(el, KEY_CODE_KEY, [{ path: "no/such/file.ts" }]);
    });
    const r = checkHubFolder(hub);
    expect(r.warnings).toContain(`[payments] "${name}" has key code "no/such/file.ts", which is not in ${new DiskCode(project.codeRoot).label}.`);
  });
});

describe("the challenge task's lint lines", () => {
  it("name a missing key-code file, and never a closed one", () => {
    const w = world({ "kc/a.ts": A, "kc/private/p.ts": "x\n" }, ["kc"], [{ path: "kc/gone.ts" }, { path: "kc/private/p.ts" }, { path: "kc/private/nothing.ts", name: "z" }], {
      mustNotOpen: ["kc/private/**"],
    });
    const planned = planTask(w.env, { task: "challenge", diagram: "containers-internet-banking-system" });
    const inputs: unknown = planned.inputs;
    const lints = typeof inputs === "object" && inputs !== null && "lints" in inputs && Array.isArray(inputs.lints) ? inputs.lints.map(String) : [];
    expect(lints.filter((l) => l.includes("key code"))).toEqual([`Warning: "${NAME}" has key code "kc/gone.ts", which is not in ${w.code.label}.`]);
    expect(lints.join("\n")).not.toContain("private");
  });

  it("name no folder of this computer, and no warning that is acknowledged", () => {
    const w = world({}, ["src/gone", "src/known"], []);
    const planned = () => JSON.stringify(planTask(w.env, { task: "challenge", diagram: "containers-internet-banking-system" }).inputs);
    expect(planned()).toContain('points to \\"src/gone\\", which does not exist in the code folder.');
    expect(planned()).not.toContain(w.dir);
    const known = checkProject(w.project).findings.find((f) => f.title.includes("src/known"))!;
    w.project.edit((ws) => void acknowledgeFinding(ws, buildIndex(ws), known.target, { finding: known.id, reason: "Known.", date: "2026-12-23" }));
    expect(planned()).toContain("src/gone\\\", which");
    expect(planned()).not.toContain("src/known\\\", which");
  });
});

describe("key code follows the definition", () => {
  const FILES = {
    "kc/moved.ts": "convert();\n\nexport function convert() {}\n",
    "kc/two.ts": "function go() {}\n\ngo();\n\n\n\n\n\nfunction go() {}\n",
    "kc/classes.py": "class A:\n    def run(self):\n        pass\n\n\nclass B:\n    def run(self):\n        pass\n\n\nB().run()\n",
    "kc/plain.md": "function convert() {}\n\nconvert\n",
  };
  const check = (keyCode: KeyCodeEntry[]) => {
    const w = world(FILES, ["kc"], []);
    return checkKeyCode(w.code, w.gate, { codePaths: ["kc"], keyCode }).map((c) => [c.status, c.line, c.def ?? false, c.text]);
  };

  it("moves a pin on a call to the definition, and keeps one on the definition", () => {
    expect(
      check([
        { path: "kc/moved.ts", name: "convert", line: 1 },
        { path: "kc/moved.ts", name: "convert", line: 3 },
        { path: "kc/moved.ts", name: "convert" },
      ]),
    ).toEqual([
      ["moved", 3, true, "Defined at line 3 (pinned at line 1)."],
      ["ok", 3, true, "Found at line 3."],
      ["ok", 3, true, "Defined at line 3."],
    ]);
  });

  it("takes the nearest of two definitions, and for Class.method the one inside the class", () => {
    expect(
      check([
        { path: "kc/two.ts", name: "go", line: 3 },
        { path: "kc/two.ts", name: "go", line: 7 },
        { path: "kc/classes.py", name: "B.run" },
        { path: "kc/classes.py", name: "A.run", line: 7 },
        { path: "kc/classes.py", name: "run", line: 11 },
      ]).map((c) => c.slice(0, 2)),
    ).toEqual([
      ["moved", 1],
      ["moved", 9],
      ["ok", 7],
      ["moved", 2],
      ["moved", 7],
    ]);
  });

  it("is as before for a language without patterns", () => {
    expect(
      check([
        { path: "kc/plain.md", name: "convert", line: 3 },
        { path: "kc/plain.md", name: "convert", line: 2 },
      ]),
    ).toEqual([
      ["ok", 3, false, "Found at line 3."],
      ["moved", 1, false, "Moved to line 1 (pinned at line 2)."],
    ]);
  });
});

describe("entry points, tests and languages", () => {
  const MAIN = "public class Start {\n  public static void main(String[] args) {}\n}\n";

  it("suggests an entry point before a used file, and never a test file as the longest", () => {
    const w = world({ "kc/Start.java": MAIN, "kc/tests/huge.ts": "const x = 1;\n".repeat(40), "kc/a.ts": "const x = 1;\n" }, ["kc"], []);
    const hints = keyCodeHints(w.code, w.gate, { name: NAME, codePaths: ["kc"], keyCode: [] }).hints;
    expect(hints).toEqual([
      { path: "kc/Start.java", signal: "entry", why: "It has a main method." },
      { path: "kc/a.ts", signal: "longest", why: "The longest file of this element (1 lines), apart from the other suggested files and tests." },
    ]);
  });

  const languages = (w: ReturnType<typeof world>, codePaths: string[]) => keyCodeResponse(w.code, w.gate, ID, { name: NAME, codePaths, keyCode: [] });

  it("counts the code files per language, most first, and no closed file", () => {
    const files = { "kc/a.ts": "", "kc/b.ts": "", "kc/c.py": "", "kc/d.java": "", "kc/e.md": "", "kc/f.sql": "", "kc/private/g.ts": "" };
    const w = world(files, ["kc"], [], { mustNotOpen: ["kc/private/**"] });
    expect(languages(w, ["kc"])).toMatchObject({
      languages: [
        { language: "TypeScript", files: 2 },
        { language: "Java", files: 1 },
        { language: "Python", files: 1 },
      ],
      languagesCut: null,
    });
    expect(languages(w, [])).toMatchObject({ languages: [], languagesCut: null });
  });

  it("counts in the first files only, and says so", () => {
    const names = Array.from({ length: LANGUAGE_FILES_MAX + 1 }, (_, i) => `kc/f${String(i).padStart(4, "0")}.ts`);
    const many: CodeSource = { hasRoot: true, label: "many", kind: () => "file", list: () => [], read: () => "", files: (o) => names.slice(0, o?.max) };
    const open: CodeGate = { allows: () => true, closed: () => null, mask: (_r, t) => t };
    const r = keyCodeResponse(many, open, ID, { name: NAME, codePaths: ["kc"], keyCode: [] });
    expect([r.languages, r.languagesCut]).toEqual([[{ language: "TypeScript", files: LANGUAGE_FILES_MAX }], "Counted in the first 2,000 files."]);
  });
});
