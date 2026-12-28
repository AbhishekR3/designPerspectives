/** The warnings of dp check as findings (Wave 6): each rule once with its target, ID and line, what acknowledging one changes, what goes stale, and every check that did not run or skipped something. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACKS_KEY, findingId } from "../../src/core/ackData.js";
import { projectCodeGate } from "../../src/assistant/fileGate.js";
import { projectRefs, versionRefs } from "../../src/core/attachmentRefs.js";
import { checkProject, dataAccessChecks, projectErrors } from "../../src/core/cliReports.js";
import { CodePlan, DiskCode, GitCode, NO_CODE, OverlayCode, type CodeSource } from "../../src/core/codeFiles.js";
import { expandPaths, missingPaths } from "../../src/core/codeMap.js";
import { ownFolderTest } from "../../src/core/codeView.js";
import { Drafts } from "../../src/core/drafts.js";
import { computeFindings, dataAccess, type FindingsInput } from "../../src/core/findingChecks.js";
import { accessFacts } from "../../src/core/rules/context.js";
import { BOTTLENECK_LINES, checkLines, finish, type FindingsRun } from "../../src/core/findings.js";
import { ACCESS_KEY, ATTACHMENTS_KEY, CATALOG_KEY, CODE_KEY, createElement, createRelationship, DATA_KEY, EXAMPLE_KEY, KEY_CODE_KEY, STAGES_KEY, updateElement } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { sha1 } from "../../src/core/util.js";
import { STEP_DATA_PROPERTY } from "../../src/core/flows.js";
import { defaultIntake, type Intake } from "../../src/import/intake.js";
import { readEvidence, type Evidence } from "../../src/import/scan.js";
import { unmappedCodeWarnings } from "../../src/import/unmappedCode.js";
import { DEFAULT_RULES, RULE_IDS, RULES, ruleState, ruleTitle, type RuleId } from "../../src/shared/rules.js";
import type { Finding, ObjectTarget } from "../../src/shared/types.js";
import { ageStoredFiles } from "./attachmentFiles.js";
import { acknowledge, acknowledgedShop, brokenShop, byHand, check, DECISION, decisionFile, inputOf, LONG, MISSING, NEAR_CAP, put, storeFile, UNUSED, writeIntake, wsFile } from "./findingsFixture.js";
import { demoDir, tmpDir } from "./helpers.js";
import { scanShop, writeAll } from "./importPartsFixture.js";

const element = (id: string): ObjectTarget => ({ type: "element", id });
const API = element("api");
const CARDS = element("cards");
const LINE: ObjectTarget = { type: "relationship", id: "api--cards" };
const BUY: ObjectTarget = { type: "diagram", id: "flow-buy" };
const PROJECT: ObjectTarget = { type: "project" };

const KEY_RULES: RuleId[] = ["key-code/file-missing", "key-code/name-missing", "key-code/outside-paths"];
const PATH_RULES: RuleId[] = ["code/path-hidden", "code/path-own-folder", "code/path-missing"];
const LINK_RULES: RuleId[] = ["decision/link-missing", "decision/link-own-folder"];
const DECISION_RULES: RuleId[] = ["decision/about-gone", ...LINK_RULES, "decision/assumption-gone", "decision/impact-unknown"];
/** The warnings the shop has none of: the two of the characteristics table (Wave 9) and those about contracts (Wave 13, contract-findings.test.ts) have tests of their own. */
const NOT_IN_THE_SHOP: RuleId[] = ["structure/many-driving", "decision/impact-unknown", "contract/breaking", "contract/changed", "contract/unreadable"];
/** dp's own warnings; the empty fields per C4 level and the rules of the checklist have tests of their own (rules-*.test.ts). */
const WARNINGS = RULE_IDS.filter((r) => ruleState(DEFAULT_RULES, r).on && RULES[r].severity === "warning" && RULES[r].category !== "c4" && !NOT_IN_THE_SHOP.includes(r));

/** What is found in the shop, in the order of the lines: the rule, what it is about, its key facts, and the line `dp check` prints. */
const inTheShop = (dir: string): [RuleId, ObjectTarget, string[], string][] => {
  const own = "is in one of the project's own folders (architecture/ or .dp/): dp never reads code there";
  const cap = "dp takes 1,000 at most. Nothing was changed.";
  return [
    ["code/path-hidden", API, [".secret/x"], `"API" points to ".secret/x", a hidden path (a name starting with a dot) that cannot be mapped, so it maps nothing.`],
    ["code/path-own-folder", API, ["architecture/import"], `"API" points to "architecture/import", which ${own}, so it maps nothing.`],
    ["code/path-missing", API, ["src/none"], `"API" points to "src/none", which does not exist in ${dir}.`],
    ["key-code/file-missing", API, ["src/api/gone.ts", "run"], `"API" has key code "src/api/gone.ts", which is not in the code folder.`],
    ["key-code/name-missing", API, ["src/api/a.ts", "lost"], `"API" has key code "lost" in "src/api/a.ts", which is not in the file any more.`],
    ["key-code/outside-paths", API, ["src/worker/w.ts", ""], `"API" has key code "src/worker/w.ts", which is not under its code paths any more.`],
    ["code/path-missing", LINE, ["src/link"], `Relationship "API → Cards" points to "src/link", which does not exist in ${dir}.`],
    ["decision/about-gone", PROJECT, ["use-one-database.md", "old-store"], `Decision 0007 "Use one database" is about "old-store", which is no longer in the model.`],
    ["code/unmapped", API, [], `Container "API" has 1 source file that no component maps (unmapped code): src/api/loose.ts.`],
    ["data/sensitive-delete", CARDS, ["card numbers"], `Sensitive data "card numbers" in Cards can be deleted by 1 person: Ana (can reach, through API).`],
    ["data/nobody-creates", CARDS, ["audit log"], `Nobody creates "audit log" of Cards: lines read, update or delete it, but none creates it.`],
    ["data/not-listed", LINE, ["coupons"], `Relationship "API → Cards" names the data "coupons", which neither end lists.`],
    ["sample/too-long", LINE, ["sample"], `Relationship "API → Cards": its sample is 1,200 characters; ${cap}`],
    ["sample/too-long", LINE, ["stage", "st-1"], `Relationship "API → Cards", stage "Mask": its sample is 1,202 characters; ${cap}`],
    ["sample/too-long", BUY, ["step", sha1(`${LONG}yyy`)], `Flow "Buy", step 2: its sample is 1,203 characters; ${cap}`],
    ["decision/link-own-folder", PROJECT, ["use-one-database.md", "architecture/workspace.json"], `Decision 0007 links to "architecture/workspace.json", which ${own}, so the link opens nothing.`],
    ["decision/link-missing", PROJECT, ["use-one-database.md", "db/schema.sql"], `Decision 0007 links to "db/schema.sql", which does not exist in ${dir}.`],
    ["decision/assumption-gone", PROJECT, ["use-one-database.md", "k-0123456789"], "Decision 0007 cites an assumption that is not in the checklist (k-0123456789)."],
    [
      "attachment/unused",
      PROJECT,
      [UNUSED],
      `1 stored attachment is not used by anything (the main model, a draft, a comment or a reference note): ${UNUSED} (pdf, ${NEAR_CAP} bytes). Someone who holds \`edit\` can remove it (POST /api/attachments/remove-unused removes every file nothing uses), or delete it from architecture/attachments/.`,
    ],
    [
      "attachment/store-near-cap",
      PROJECT,
      [],
      "The stored attachments take 400.0 MB, at or above 80% of the 500.0 MB a project may hold. They are kept in the git repository, which makes it heavy to clone and pull: remove files nothing uses, or files no longer needed.",
    ],
    [
      "attachment/missing",
      PROJECT,
      [MISSING],
      `The attached file "runbook.txt" (${MISSING}) is not in architecture/attachments/ (not pulled yet, or removed by hand), but "API" refers to it. Attach the file again, or take it off there.`,
    ],
  ];
};

const findingsOf = (run: FindingsRun): Finding[] => run.items.map((i) => i.finding);
const byRule = (findings: readonly Finding[], rule: RuleId): Finding[] => findings.filter((f) => f.rule === rule);
const notCheckedRules = (r: { notChecked: { rules: string[] }[] }): string[] => [...new Set(r.notChecked.flatMap((n) => n.rules))].sort();

/** Everything a person reads of findings but their lines: titles, details, evidence, and why something was not checked. */
const shown = (r: { findings?: Finding[]; items?: { finding: Finding }[]; notChecked: unknown }): string =>
  JSON.stringify([(r.findings ?? r.items!.map((i) => i.finding)).map(({ title, detail, evidence, couldNotCheck }) => [title, detail, evidence, couldNotCheck]), r.notChecked]);

/** No path of this computer in `text`: not the project's, not the home folder, nothing that starts at the root. */
function expectNoAbsolutePath(text: string, dir: string): void {
  for (const p of [dir, fs.realpathSync(dir), os.homedir(), os.tmpdir()]) expect(text).not.toContain(p);
  expect(text).not.toMatch(/(^|[\s"'(\\])(~|[A-Za-z]:)?\/[\w.]/);
}

describe("each warning of dp check as a finding", () => {
  it("is found once, about the right object, with an ID of its rule, target and key facts, and prints the line it always did", () => {
    const dir = brokenShop();
    const r = check(dir);
    const want = inTheShop(dir);
    expect(r.errors).toEqual([]);
    expect(r.findings.map((f) => [f.rule, f.target, f.id])).toEqual(want.map(([rule, target, facts]) => [rule, target, findingId(rule, target, facts)]));
    expect(r.warnings).toEqual(want.map(([, , , line]) => line));
    expect(r.findings.every((f) => f.severity === "warning" && f.class === "computed" && f.outcome === "found" && !f.acknowledged)).toBe(true);
    expect(r).toMatchObject({ acknowledged: 0, stale: [], notChecked: [] });
    // One of everything there is, but for the one a small model cannot have (the next test).
    expect([...new Set(r.findings.map((f) => f.rule))].sort()).toEqual(WARNINGS.filter((x) => x !== "data/check-skipped").sort());
    expect(WARNINGS).toHaveLength(19);
  });

  it("says that a model is too large for the check of who can delete sensitive data, and calls no acknowledgement of that check stale", () => {
    const dir = brokenShop();
    acknowledge(dir, byRule(check(dir).findings, "data/sensitive-delete"));
    const { workspace, index } = inputOf(dir);
    const run = finish([dataAccess(index!, accessFacts(index!, { maxSteps: 1 }))], { workspace, index });
    const skipped = byRule(findingsOf(run), "data/check-skipped");
    expect(skipped.map((f) => [f.id, f.target])).toEqual([[findingId("data/check-skipped", PROJECT, []), PROJECT]]);
    expect(checkLines(run.items, "warning")).toEqual(dataAccessChecks(index!, { maxSteps: 1 }).warnings);
    expect(checkLines(run.items, "warning")[0]).toMatch(
      /^The check for sensitive data that people can delete was skipped: the model is too large for it \(1 people, 5 elements and 2 lines; .* 1 steps\)/,
    );
    expect(run.items.some((i) => i.finding.rule === "data/sensitive-delete")).toBe(false);
    expect(run.notChecked).toEqual([{ rules: ["data/sensitive-delete"], reason: "The model is too large to check who can delete sensitive data." }]);
    expect(run.stale).toEqual([]);
  });

  it("the same findings have the same IDs on a second run, and in a copy of the project in another folder", () => {
    const dir = brokenShop();
    const first = check(dir);
    expect(check(dir).findings).toEqual(first.findings);
    const other = tmpDir();
    fs.cpSync(dir, other, { recursive: true, preserveTimestamps: true });
    expect(check(other).findings).toEqual(first.findings);
  });

  it("an acknowledgement stays when an element is renamed, a decision gets another number and a flow gets another step", () => {
    const dir = acknowledgedShop();
    const before = check(dir).findings.map((f) => f.id);
    new Project(dir).edit((ws, sc) => updateElement(ws, sc, "api", { name: "Shop API" }));
    fs.renameSync(decisionFile(dir), decisionFile(dir, "0012-use-one-database.md"));
    byHand(dir, (ws) => {
      const flow = ws.views.dynamicViews[0]!;
      const [first, second] = flow.relationships;
      flow.relationships = [first!, { ...first!, order: "2" }, { ...second!, order: "3" }];
      flow.properties = Object.fromEntries(Object.entries(flow.properties!).map(([k, v]) => [k, v.replace('{"2":', '{"3":')]));
    });
    const after = check(dir);
    expect(after.findings.map((f) => f.id)).toEqual(before);
    expect(after.findings.map((f) => f.title)).toContain('The sample of step 3 of the flow "Buy" is too long');
    expect(after).toMatchObject({ warnings: [], stale: [], acknowledged: before.length });
  });

  it("names in its evidence what the text is about: elements by ID, files with their lines, decisions, flows and attachments", () => {
    const dir = brokenShop();
    const { findings } = check(dir);
    const only = (rule: RuleId, n = 0): Finding => byRule(findings, rule)[n]!;
    expect(only("data/sensitive-delete").evidence).toEqual([
      { element: "ana", fact: "can delete it, through what they can reach" },
      { element: "api", fact: "on the way there" },
    ]);
    expect(only("data/nobody-creates").evidence).toEqual([{ element: "api", fact: "reads it" }]);
    expect(only("key-code/name-missing").evidence).toEqual([{ path: "src/api/a.ts", lines: { from: 1, to: 1 } }, { fact: "Name: lost" }]);
    expect(only("decision/link-missing").evidence).toEqual([{ fact: "Decision 0007: Use one database" }, { path: "db/schema.sql", lines: { from: 10, to: 20 } }]);
    expect(only("sample/too-long", 2).evidence).toEqual([{ fact: "Flow: Buy, step 2" }, { element: "api" }, { element: "cards" }, { fact: "1,203 characters" }]);
    expect(only("attachment/missing").evidence).toEqual([
      { path: `architecture/attachments/${MISSING}.txt`, fact: `"runbook.txt", text, 1,204 bytes` },
      { element: "api", fact: `"API"` },
    ]);
    expect(only("code/path-missing", 1).evidence).toEqual([{ path: "src/link" }, { element: "api" }, { element: "cards" }]);
  });

  it("with an element hidden, no finding is left that shows its name", () => {
    const dir = brokenShop();
    const input = inputOf(dir);
    const all = computeFindings(input).items.length;
    for (const [id, el] of input.index!.elements) {
      const run = computeFindings({ ...input, hidden: new Set([id]) });
      expect([id, new RegExp(`\\b${el.name}\\b`).test(shown(run))]).toEqual([id, false]);
      if (id !== "cart") expect(run.items.length).toBeLessThan(all);
    }
    // Ana is in the evidence of one finding only.
    expect(computeFindings({ ...input, hidden: new Set(["ana"]) }).items).toHaveLength(all - 1);
  });
});

describe("no text of a finding holds a path of this computer", () => {
  it("in the shop, whose lines do name the code folder", () => {
    const dir = brokenShop();
    const r = check(dir);
    expect(r.warnings.join("\n")).toContain(dir);
    expectNoAbsolutePath(shown(r), dir);
  });

  it("nor when somebody wrote one into the model, which dp refuses", () => {
    const dir = brokenShop();
    put(dir, "api", CODE_KEY, [`${dir}/src/api`, "~/private/notes", "C:\\work\\api", "/etc/hosts"]);
    put(dir, "api", KEY_CODE_KEY, [{ path: "/etc/hosts", name: "localhost" }]);
    const r = check(dir);
    expect(byRule(r.findings, "code/path-missing").length).toBeGreaterThanOrEqual(4);
    expect(r.findings.map((f) => f.title)).toContain('"API" points to code that is not there: .../hosts');
    expect(r.warnings).toContain(`"API" points to "/etc/hosts", which does not exist in ${dir}.`);
    expectNoAbsolutePath(shown(r), dir);
  });
});

describe("what acknowledging changes", () => {
  it("an acknowledged warning has no line, is counted, and is still a finding with its reason", () => {
    const dir = brokenShop();
    const before = check(dir);
    const [one] = byRule(before.findings, "data/nobody-creates");
    acknowledge(dir, [one!], "An archive fills it.");
    const after = check(dir);
    expect(after.warnings).toEqual(before.warnings.filter((w) => !w.startsWith("Nobody creates")));
    expect(after.acknowledged).toBe(1);
    expect(after.findings.map((f) => f.id)).toEqual(before.findings.map((f) => f.id));
    expect(after.findings.find((f) => f.id === one!.id)!.acknowledged).toEqual({ reason: "An archive fills it.", by: "Ann", date: "2026-12-23" });
    expect(after.stale).toEqual([]);
  });

  it("with all of them acknowledged there is no warning left", () => {
    const r = check(acknowledgedShop());
    expect(r.warnings).toEqual([]);
    expect(r.acknowledged).toBe(21);
    expect(r).toMatchObject({ stale: [], notChecked: [] });
  });

  it("a line that stands for several files counts those that are not acknowledged", () => {
    const dir = brokenShop();
    const hashes = [1, 2, 3, 4].map((n) => String(n).repeat(64));
    for (const h of hashes) storeFile(dir, h);
    ageStoredFiles(dir);
    const unusedLine = (): string | undefined => check(dir).warnings.find((w) => w.includes("not used by anything"));
    expect(unusedLine()).toMatch(/^5 stored attachments are not used by anything .*, and 2 more\. Someone who holds `edit` can remove them/);
    acknowledge(
      dir,
      byRule(check(dir).findings, "attachment/unused").filter((f) => !f.evidence[0]!.path!.includes(hashes[0]!)),
    );
    expect(unusedLine()).toMatch(new RegExp(`^1 stored attachment is not used by anything \\(.*\\): ${hashes[0]} \\(pdf, 10 bytes\\)\\. Someone who holds \`edit\` can remove it`));
  });

  it("of many missing files nine have a line and the rest are counted, without the acknowledged ones", () => {
    const dir = brokenShop();
    const files = Array.from({ length: 12 }, (_, i) => ({ hash: i.toString(16).padStart(64, "0"), name: `file-${i}.txt`, type: "text", size: 5, by: "Ana", at: "2026-12-01T10:00:00.000Z" }));
    put(dir, "api", ATTACHMENTS_KEY, files);
    const lines = (): string[] => check(dir).warnings.filter((w) => w.includes("architecture/attachments/") && !w.includes("stored attachment"));
    expect(lines()).toHaveLength(10);
    expect(lines().at(-1)).toBe("3 more attached files are not in architecture/attachments/ either.");
    acknowledge(dir, byRule(check(dir).findings, "attachment/missing").slice(0, 2));
    expect(lines()).toHaveLength(10);
    expect(lines().at(-1)).toMatch(/^The attached file "file-11\.txt"/);
  });
});

/** Mend everything in the shop: the acknowledgements stay where they are. */
function mend(dir: string): void {
  put(dir, "api", CODE_KEY, ["src/api", "src/worker"]);
  put(dir, "api", KEY_CODE_KEY, [{ path: "src/api/a.ts", name: "run", line: 1 }]);
  put(dir, "api", ATTACHMENTS_KEY, null);
  put(dir, "cart", CODE_KEY, ["src"]);
  put(dir, "cards", DATA_KEY, [{ name: "audit log", kind: "table" }]);
  put(dir, "api--cards", CODE_KEY, null);
  put(dir, "api--cards", ACCESS_KEY, [{ asset: "audit log", mode: "write", ops: "C" }]);
  put(dir, "api--cards", EXAMPLE_KEY, null);
  // The step stays: it is all that connects the cart to anything.
  put(dir, "api--cards", STAGES_KEY, [{ id: "st-1", name: "Mask", elementId: "cart" }]);
  byHand(dir, (ws) => {
    const flow = ws.views.dynamicViews[0]!;
    flow.properties = Object.fromEntries(Object.entries(flow.properties!).map(([k, v]) => [k, v.replace(`${LONG}yyy`, "short")]));
  });
  fs.writeFileSync(
    decisionFile(dir),
    DECISION.replace("affects: [old-store]", "affects: [cards]")
      .replace("assumptions: [k-0123456789]\n", "")
      .replace(/## Links[\s\S]*$/, ""),
  );
  fs.rmSync(path.join(dir, "architecture", "attachments"), { recursive: true });
  // Every file is open and in the scan, so dp knows that none is unmapped.
  writeIntake(dir, {});
  scanShop(dir);
}

describe("stale acknowledgements", () => {
  it("each one whose finding is gone is stale, with an info line that names what it is on", () => {
    const dir = acknowledgedShop();
    const ids = check(dir).findings.map((f) => f.id);
    mend(dir);
    const r = check(dir);
    expect(r).toMatchObject({ warnings: [], findings: [], acknowledged: 0, notChecked: [] });
    expect(r.stale.map((s) => s.finding).sort()).toEqual([...ids].sort());
    expect(r.infos).toHaveLength(ids.length);
    const line = (rule: string, name: string): string => `The acknowledgement of "${ruleTitle(rule)}" on ${name} is stale: it stands for no finding dp has now. Clear it on the Findings page.`;
    for (const want of [
      line("code/path-hidden", '"API"'),
      line("data/not-listed", 'the relationship "API → Cards"'),
      line("sample/too-long", 'the flow "Buy"'),
      line("attachment/store-near-cap", "the project"),
    ]) {
      expect(r.infos).toContain(want);
    }
  });

  it("a file the intake closes after the scan is not unmapped code any more, and not known to be mapped", () => {
    const dir = acknowledgedShop();
    writeIntake(dir, { mustNotOpen: ["src/api/closed/**", "src/api/loose.ts"] });
    const r = check(dir);
    expect(byRule(r.findings, "code/unmapped")).toEqual([]);
    expect(r.stale).toEqual([]);
    expect(unmappedCodeWarnings(dir, new Project(dir).workspace)).toEqual([]);
  });
});

/** What was not checked, and why; `rules` are all that did not run, or ran in part. `gone`: these findings are not found then. */
interface NotRunCase {
  what: string;
  /** Change the shop's files, or what the checks are given. */
  change: (dir: string) => Partial<FindingsInput> | void;
  rules: RuleId[];
  reason: RegExp;
  gone: RuleId[];
}

const writeFile = (dir: string, rel: string, text: string): void => writeAll(dir, { [rel]: text });

const NOT_RUN: NotRunCase[] = [
  { what: "the home page asks for no key code", change: () => ({ keyCode: undefined }), rules: KEY_RULES, reason: /^Key code was not checked: no code file is opened here\.$/, gone: KEY_RULES },
  {
    what: "there is no gate for key code",
    change: () => ({ keyCode: { problem: "the intake has problems." } }),
    rules: KEY_RULES,
    reason: /^Key code was not checked: the intake has problems\.$/,
    gone: KEY_RULES,
  },
  {
    what: "there is no code to read",
    change: () => ({ code: { source: NO_CODE, own: () => false }, keyCode: { source: NO_CODE, gate: { allows: () => true, closed: () => null, mask: (_: string, text: string) => text } } }),
    rules: [...PATH_RULES, ...KEY_RULES, "code/unmapped", ...LINK_RULES],
    reason: /^There is no code to read, so nothing was checked against it\.$/,
    gone: [...PATH_RULES, ...KEY_RULES, "code/unmapped", ...LINK_RULES],
  },
  {
    what: "the caller has no code for this version",
    change: () => ({ code: { problem: "The code folder is not in the repository." } }),
    rules: [...PATH_RULES, ...KEY_RULES, "code/unmapped", ...LINK_RULES],
    reason: /^The code folder is not in the repository\.$/,
    gone: [...PATH_RULES, ...KEY_RULES, "code/unmapped", ...LINK_RULES],
  },
  {
    what: "the code was never scanned",
    change: (dir) => fs.rmSync(path.join(dir, "architecture", "import", "evidence.json")),
    rules: ["code/unmapped"],
    reason: /no scan of the code/,
    gone: ["code/unmapped"],
  },
  {
    what: "the caller has no scan",
    change: () => ({ scan: { problem: "The scan is not kept in git." } }),
    rules: ["code/unmapped"],
    reason: /^The scan is not kept in git\.$/,
    gone: ["code/unmapped"],
  },
  { what: "the import stops above the components", change: (dir) => writeIntake(dir, { depth: "c2" }), rules: ["code/unmapped"], reason: /stop above the components/, gone: ["code/unmapped"] },
  {
    what: "the ignore list cannot be read",
    change: (dir) => writeFile(dir, "architecture/import/ignore.json", "{ nope"),
    rules: [...KEY_RULES, "code/unmapped"],
    reason: /ignore list/,
    gone: KEY_RULES,
  },
  { what: "the intake cannot be read", change: (dir) => writeFile(dir, "architecture/import/intake.json", "{ nope"), rules: [...KEY_RULES, "code/unmapped"], reason: /intake/, gone: KEY_RULES },
  {
    what: "a decision file cannot be read",
    change: (dir) => fs.writeFileSync(decisionFile(dir), "nothing"),
    rules: DECISION_RULES,
    reason: /^A decision file cannot be read, .*: "0007-use-one-database\.md"\.$/,
    gone: DECISION_RULES,
  },
  {
    what: "a file of the checklist cannot be read",
    change: (dir) => writeFile(dir, "architecture/checklist/k-0123456789.json", "{ nope"),
    rules: ["decision/assumption-gone"],
    reason: /checklist cannot be read/,
    gone: [],
  },
  {
    what: "the checklist cannot be opened",
    change: (dir) => ({
      checklist: {
        open: () => {
          throw new Error(`no access: ${dir}`);
        },
      },
    }),
    rules: ["decision/assumption-gone"],
    reason: /^The checklist cannot be read/,
    gone: ["decision/assumption-gone"],
  },
  {
    what: "the caller has no checklist",
    change: () => ({ checklist: { problem: "The checklist is not kept for this version." } }),
    rules: ["decision/assumption-gone"],
    reason: /not kept for this version/,
    gone: ["decision/assumption-gone"],
  },
  {
    what: "a comment file cannot be read",
    change: (dir) => writeFile(dir, "architecture/comments/th-1.json", "{ nope"),
    rules: ["attachment/unused", "attachment/missing"],
    reason: /comments or reference notes cannot be read/,
    gone: [],
  },
  {
    what: "a reference note cannot be read",
    change: (dir) => writeFile(dir, "architecture/reference/runbook.md", "no front matter"),
    rules: ["attachment/unused", "attachment/missing"],
    reason: /comments or reference notes cannot be read/,
    gone: [],
  },
  {
    what: "nothing is known of what may refer to a file",
    change: (dir) => ({ attachments: { ...(inputOf(dir).attachments as object), sources: { problem: "The comments cannot be opened." } } as never }),
    rules: ["attachment/unused", "attachment/missing"],
    reason: /^The comments cannot be opened\.$/,
    gone: ["attachment/unused", "attachment/missing"],
  },
  {
    what: "the store is no folder dp can list",
    change: (dir) => {
      fs.rmSync(path.join(dir, "architecture", "attachments"), { recursive: true });
      writeFile(dir, "architecture/attachments", "not a folder");
    },
    rules: ["attachment/unused", "attachment/store-near-cap"],
    reason: /^architecture\/attachments\/ is not a folder/,
    gone: ["attachment/unused", "attachment/store-near-cap"],
  },
  {
    what: "the caller has no attachments",
    change: () => ({ attachments: { problem: "A commit does not say which files are stored now." } }),
    rules: ["attachment/unused", "attachment/store-near-cap", "attachment/missing"],
    reason: /^A commit does not say/,
    gone: ["attachment/unused", "attachment/store-near-cap", "attachment/missing"],
  },
];

describe("a check that did not run", () => {
  it.each(NOT_RUN)("$what: the rules and the reason are given, and no acknowledgement is stale", ({ change, rules, reason, gone }) => {
    const dir = acknowledgedShop();
    const over = change(dir) ?? {};
    const run = computeFindings(inputOf(dir, over));
    expect(notCheckedRules(run)).toEqual([...rules].sort());
    expect(run.notChecked.some((n) => reason.test(n.reason))).toBe(true);
    expect(run.stale).toEqual([]);
    const found = new Set(run.items.map((i) => i.finding.rule));
    expect(gone.filter((r) => found.has(r))).toEqual([]);
    expect([...found].sort()).toEqual(WARNINGS.filter((r) => r !== "data/check-skipped" && !gone.includes(r)).sort());
    expectNoAbsolutePath(shown(run), dir);
  });

  it("two objects that share an ID: only what needs no index runs, and nothing is stale", () => {
    const dir = acknowledgedShop();
    const ws = JSON.parse(fs.readFileSync(wsFile(dir), "utf-8"));
    ws.model.people.push({ id: "ana", name: "Twin" });
    fs.writeFileSync(wsFile(dir), JSON.stringify(ws));
    const r = check(dir);
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.findings.map((f) => f.rule)).toEqual(["decision/link-own-folder", "decision/link-missing", "decision/assumption-gone", "attachment/store-near-cap"]);
    expect(r.stale).toEqual([]);
    // Live calls are looked at only where there are some, so never here.
    const on = RULE_IDS.filter((x) => ruleState(DEFAULT_RULES, x).on && x !== "contract/live-shape");
    // The expected impacts of decisions need no index, so that rule ran and found nothing.
    expect(notCheckedRules(r)).toEqual(on.filter((x) => x !== "decision/impact-unknown" && !r.findings.some((f) => f.rule === x)).sort());
    expect(r.notChecked).toEqual([{ rules: expect.any(Array), reason: "Two objects of the model share an ID, so dp cannot tell its objects apart." }]);
  });

  it("a check with nothing to look at did run: a new project says only that its code was not scanned", () => {
    const dir = tmpDir();
    initProject(dir, { name: "New" });
    const r = checkProject(new Project(dir));
    expect(r).toMatchObject({ errors: [], warnings: [], infos: [], findings: [], stale: [] });
    expect(r.notChecked.map((n) => n.rules)).toEqual([["code/unmapped"]]);
  });

  it("dp check without a gate prints no line about key code, and with a gate that has a problem one", () => {
    const dir = brokenShop();
    const full = check(dir);
    const bare = checkProject(new Project(dir));
    expect(bare.warnings).toEqual(full.warnings.filter((w) => !w.startsWith('"API" has key code')));
    expect(bare.infos.filter((i) => i.includes("ey code"))).toEqual([]);
    expect(notCheckedRules(bare)).toEqual([...KEY_RULES].sort());
    const problem = check(dir, { keyCode: { problem: "the ignore list has problems." } });
    expect(problem.warnings).toEqual(bare.warnings);
    expect(problem.infos).toEqual(["Key code was not checked: the ignore list has problems."]);
  });
});

describe("a single finding a check could not tell about is not gone", () => {
  /** The rules of the acknowledgements that are stale, and of the findings, after a change to the shop where all is acknowledged. */
  const after = (change: (dir: string) => void): { stale: string[]; findings: Finding[] } => {
    const dir = acknowledgedShop();
    change(dir);
    const r = check(dir);
    return { stale: r.stale.map((s) => s.rule), findings: r.findings };
  };

  it("a missing code path that now leads into the project's own folders is one of those, and was not looked for", () => {
    const r = after((dir) => fs.symlinkSync(path.join(dir, "architecture"), path.join(dir, "src", "none")));
    expect(r.stale).toEqual([]);
    expect(byRule(r.findings, "code/path-own-folder").map((f) => f.evidence[0]!.path)).toEqual(["architecture/import", "src/none"]);
    expect(byRule(r.findings, "code/path-missing").map((f) => f.target)).toEqual([LINE]);
  });

  it("a decision's missing link that now leads there too", () => {
    const r = after((dir) => fs.symlinkSync(path.join(dir, "architecture"), path.join(dir, "db")));
    expect(r.stale).toEqual([]);
    expect(byRule(r.findings, "decision/link-own-folder").map((f) => f.evidence[1]!.path)).toEqual(["db/schema.sql", "architecture/workspace.json"]);
  });

  it("key code that is outside the code paths now is not looked for in its file", () => {
    const r = after((dir) => put(dir, "api", CODE_KEY, ["src/worker", ".secret/x", "architecture/import", "src/none"]));
    expect(byRule(r.findings, "key-code/outside-paths").length).toBeGreaterThanOrEqual(3);
    // The file that was outside is under them now. (It is also a source file no component maps, so that finding stays.)
    expect(r.stale.sort()).toEqual(["key-code/outside-paths"]);
  });

  it("key code whose file is gone is not looked for by name", () => {
    const r = after((dir) => fs.rmSync(path.join(dir, "src", "api", "a.ts")));
    expect(r.stale).toEqual([]);
    expect(byRule(r.findings, "key-code/name-missing")).toEqual([]);
    expect(byRule(r.findings, "key-code/file-missing").map((f) => f.evidence[1]!.fact)).toEqual(["Name: run", "Name: lost", "Name: run"]);
  });

  it("key code in a file that is closed now was not checked", () => {
    const r = after((dir) => writeIntake(dir, { mustNotOpen: ["src/api/closed/**", "src/api/a.ts"] }));
    expect(byRule(r.findings, "key-code/name-missing")).toEqual([]);
    expect(r.stale).toEqual([]);
  });

  it("a stored file nothing uses is given a day", () => {
    const r = after((dir) => fs.utimesSync(path.join(dir, "architecture", "attachments", `${UNUSED}.pdf`), new Date(), new Date()));
    expect(byRule(r.findings, "attachment/unused")).toEqual([]);
    expect(r.stale).toEqual([]);
  });

  it("a missing file that only a damaged value still names", () => {
    const r = after((dir) => put(dir, "api", ATTACHMENTS_KEY, `[{"hash":"${MISSING}"`));
    expect(byRule(r.findings, "attachment/missing")).toEqual([]);
    expect(r.stale).toEqual([]);
  });

  it("unmapped code where the scan did not see every file: too deep, not listed, not readable, closed, or outside the scope", () => {
    /** The shop scanned again without its loose file and with nothing closed, then the evidence changed as a scan that saw less has it. */
    const rescanned = (change: (e: Evidence) => void = () => undefined, intake: Partial<Intake> = {}) =>
      after((dir) => {
        fs.rmSync(path.join(dir, "src", "api", "loose.ts"));
        fs.rmSync(path.join(dir, "src", "api", "closed"), { recursive: true });
        writeIntake(dir, intake);
        scanShop(dir);
        const e = readEvidence(dir)!;
        change(e);
        fs.writeFileSync(path.join(dir, "architecture", "import", "evidence.json"), JSON.stringify(e));
      });
    const unmapped = (r: { stale: string[] }): boolean => r.stale.includes("code/unmapped");
    // The control: everything was seen, so the finding is gone.
    expect(unmapped(rescanned())).toBe(true);
    const unseen: Record<string, (e: Evidence) => void> = {
      "too deep": (e) => e.limits.push({ kind: "max-depth", path: "src/api/deep", text: "" } as unknown as Evidence["limits"][number]),
      "a folder above it not listed": (e) => e.notParsed.push({ path: "src", reason: "the folder could not be listed" }),
      "all of it not listed": (e) => e.notParsed.push({ path: ".", reason: "the folder could not be listed" }),
      "a file that could not be read": (e) => e.notParsed.push({ path: "src/api/z.ts", reason: "could not be read" }),
      "a file closed when it ran": (e) => e.files.skipped.push({ path: "src/api/closed", reason: "mustNotOpen (src/api/closed)" }),
    };
    for (const [what, change] of Object.entries(unseen)) {
      const r = rescanned(change);
      expect(byRule(r.findings, "code/unmapped"), what).toEqual([]);
      expect(unmapped(r), what).toBe(false);
    }
    // Another folder that was not seen says nothing about this container.
    expect(unmapped(rescanned((e) => e.notParsed.push({ path: "docs", reason: "the folder could not be listed" })))).toBe(true);
    // The scan took in only another folder: said by the intake of now, or not any more.
    const scope = { ...defaultIntake().scope, include: ["src/worker/**"] };
    expect(unmapped(rescanned(undefined, { scope }))).toBe(false);
    const widened = after((dir) => {
      writeIntake(dir, { scope });
      scanShop(dir);
      writeIntake(dir, {});
    });
    expect(byRule(widened.findings, "code/unmapped")).toEqual([]);
    expect(unmapped(widened)).toBe(false);
  });

  it("the sample of a flow step, when the flow's step data cannot be read", () => {
    const dir = acknowledgedShop();
    byHand(dir, (ws) => {
      const props = ws.views.dynamicViews[0]!.properties!;
      props[STEP_DATA_PROPERTY] = props[STEP_DATA_PROPERTY]!.slice(0, -1);
    });
    const r = check(dir);
    expect(byRule(r.findings, "sample/too-long").map((f) => f.target)).toEqual([LINE, LINE]);
    expect(r.stale).toEqual([]);
    expect(r.notChecked).toEqual([{ rules: ["sample/too-long"], reason: expect.stringContaining(STEP_DATA_PROPERTY) }]);
  });

  it("decisions in a folder dp cannot list", () => {
    const dir = acknowledgedShop();
    const folder = path.dirname(decisionFile(dir));
    fs.rmSync(folder, { recursive: true });
    fs.writeFileSync(folder, "not a folder");
    const r = check(dir);
    expect(r.findings.filter((f) => f.rule.startsWith("decision/"))).toEqual([]);
    expect(r.stale).toEqual([]);
    expect(notCheckedRules(r)).toEqual([...DECISION_RULES].sort());
    // No folder at all is a project without decisions.
    fs.rmSync(folder);
    expect(check(dir).stale.map((s) => s.rule)).toEqual(expect.arrayContaining(DECISION_RULES.filter((r) => !NOT_IN_THE_SHOP.includes(r))));
  });

  it("data of a holder that is outside the model or a linked copy now", () => {
    const outside = after((dir) => byHand(dir, (_, idx) => ((idx.el("shop") as { location?: string }).location = "External")));
    expect(byRule(outside.findings, "data/nobody-creates")).toEqual([]);
    expect(outside.stale).not.toContain("data/nobody-creates");
    const linked = after((dir) => put(dir, "cards", CATALOG_KEY, "cards"));
    for (const rule of ["data/nobody-creates", "data/not-listed"] as const) {
      expect(byRule(linked.findings, rule), rule).toEqual([]);
      expect(linked.stale, rule).not.toContain(rule);
    }
    // The data is listed in the catalog only now: whether it is sensitive is not known here.
    const listed = after((dir) => {
      put(dir, "cards", CATALOG_KEY, "cards");
      put(dir, "cards", DATA_KEY, null);
    });
    expect(byRule(listed.findings, "data/sensitive-delete")).toEqual([]);
    expect(listed.stale.filter((r) => r.startsWith("data/"))).toEqual([]);
  });

  it("the entries of a list that cannot be read", () => {
    for (const [key, rules] of [
      [CODE_KEY, ["code/path-hidden", "code/path-own-folder"]],
      [KEY_CODE_KEY, ["key-code/file-missing", "key-code/outside-paths"]],
    ] as const) {
      const dir = acknowledgedShop();
      put(dir, "api", key, "{ nope");
      const r = check(dir);
      expect(r.stale, key).toEqual([]);
      for (const rule of rules) {
        expect(byRule(r.findings, rule), rule).toEqual([]);
        expect(notCheckedRules(r)).toContain(rule);
      }
      expect(r.notChecked.map((n) => n.reason).join("\n")).toContain(`(${key} is not a list)`);
    }
  });

  it("key code past the limits of one look: said so, and nothing about it is stale", () => {
    const dir = acknowledgedShop();
    const gate = projectCodeGate(new Project(dir));
    if ("problem" in gate) throw new Error(gate.problem);
    const cut = computeFindings(inputOf(dir, { keyCode: { ...gate, budget: { ms: 10, bytes: 0 } } }));
    expect(byRule(findingsOf(cut), "key-code/name-missing")).toEqual([]);
    expect(byRule(findingsOf(cut), "key-code/file-missing")).toHaveLength(1); // no file is read for it
    expect(cut.stale).toEqual([]);
    expect(cut.notChecked).toEqual([{ rules: KEY_RULES, reason: expect.stringMatching(/takes too long to read for one look/) }]);
    const whole = computeFindings(inputOf(dir, { keyCode: { ...gate, budget: { ms: 60_000, bytes: 1_000_000 } } }));
    expect(whole).toEqual(computeFindings(inputOf(dir)));
  });

  it("a missing file that another version names, when one version is shown", () => {
    const dir = acknowledgedShop();
    const drafts = new Drafts(new Project(dir));
    drafts.create("Next");
    drafts.get(drafts.ids()[0]!).edit((ws, sc) => updateElement(ws, sc, "api", { name: "Next API" }));
    put(dir, "api", ATTACHMENTS_KEY, null); // main does not refer to it any more, the draft does
    const input = inputOf(dir);
    const { store, sources } = input.attachments as Extract<typeof input.attachments, { store: unknown }>;
    const run = (refs: typeof projectRefs) => computeFindings({ ...input, attachments: { store, sources, refs } });
    const mainShown = run((src) => versionRefs(src.project, src));
    expect(byRule(findingsOf(mainShown), "attachment/missing")).toEqual([]);
    expect(mainShown.stale).toEqual([]);
    expect(byRule(findingsOf(run(projectRefs)), "attachment/missing")[0]!.detail).toContain('Draft "Next": "Next API" refers to it');
  });
});

describe("decisions of the same name", () => {
  it("each has findings of its own, so acknowledging one leaves the other", () => {
    const dir = brokenShop();
    fs.copyFileSync(decisionFile(dir), decisionFile(dir, "0008-use-one-database.md"));
    const gone = (): Finding[] => byRule(check(dir).findings, "decision/about-gone");
    expect(gone().map((f) => f.id)).toEqual(["0007", "0008"].map((n) => findingId("decision/about-gone", PROJECT, [`${n}-use-one-database.md`, "old-store"])));
    acknowledge(dir, [gone()[0]!]);
    expect(gone().map((f) => Boolean(f.acknowledged))).toEqual([true, false]);
  });
});

describe("values that are not what they should be", () => {
  it("a sample that is a number is read as its text", () => {
    const dir = brokenShop();
    byHand(dir, (_, idx) => ((idx.rel("api--cards").properties as Record<string, unknown>)[EXAMPLE_KEY] = 12));
    expect(byRule(check(dir).findings, "sample/too-long").map((f) => f.target)).toEqual([LINE, BUY]);
  });
});

describe("other versions of the code", () => {
  /** The checks' input for a version whose code is `source`, as a request for that version has it. */
  const codeOf = (dir: string, source: CodeSource): Pick<FindingsInput, "code" | "keyCode"> => {
    const project = new Project(dir);
    return { code: { source, own: ownFolderTest(project, source) }, keyCode: projectCodeGate(project, source) };
  };

  it("a draft's planned code: what the plan adds is there, what it takes away is not, and a line names the code folder with the plan", () => {
    const dir = brokenShop();
    const plan = new CodePlan(tmpDir());
    plan.write("src/none/new.ts", "export const n = 1;\n", null);
    plan.write("src/api/a.ts", "export function lost() {}\n", "export function run() {}\n");
    const run = computeFindings(inputOf(dir, codeOf(dir, new OverlayCode(new DiskCode(dir), plan))));
    const findings = findingsOf(run);
    expect(byRule(findings, "code/path-missing").map((f) => f.target)).toEqual([LINE]);
    expect(checkLines(run.items, "warning")).toContain('Relationship "API → Cards" points to "src/link", which does not exist in the code folder with the draft\'s planned code edits.');
    expect(byRule(findings, "code/path-missing")[0]!.detail).toContain("It is not in the code folder with the draft's planned code edits, so the path maps nothing.");
    expect(byRule(findings, "key-code/name-missing").map((f) => f.evidence.at(-1)!.fact)).toEqual(["Name: run"]);
  });

  it("a git commit: the committed files, whatever the folder holds now", () => {
    const dir = brokenShop();
    writeAll(dir, { "src/none/was-here.ts": "export const w = 1;\n" });
    const git = (...args: string[]): string =>
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" }).trim();
    git("init", "-q");
    git("add", "src");
    git("commit", "-q", "-m", "x");
    const sha = git("rev-parse", "HEAD");
    fs.rmSync(path.join(dir, "src"), { recursive: true });
    const at = findingsOf(computeFindings(inputOf(dir, codeOf(dir, new GitCode(dir, "", sha, "commit HEAD")))));
    expect(byRule(at, "code/path-missing").map((f) => f.target)).toEqual([LINE]);
    expect(byRule(at, "key-code/name-missing").map((f) => f.evidence.at(-1)!.fact)).toEqual(["Name: lost"]);
    const now = findingsOf(computeFindings(inputOf(dir)));
    expect(byRule(now, "code/path-missing").map((f) => f.evidence[0]!.path)).toEqual(["src/api", "src/none", "src/api/a.ts", "src/link"]);
    expectNoAbsolutePath(JSON.stringify(at), dir);
  });

  it("missingPaths gives what expandPaths calls missing, for every kind of path and source", () => {
    const dir = brokenShop();
    writeAll(dir, { ".github/workflows/ci.yml": "on: push\n", ".secret/x": "x\n", "node_modules/a/i.js": "1\n" });
    fs.symlinkSync(tmpDir(), path.join(dir, "src", "out"));
    const plan = new CodePlan(tmpDir());
    plan.write("src/planned/a.ts", "1\n", null);
    const paths = [
      "src/api",
      "src/api/",
      "./src/api/a.ts",
      "",
      ".",
      "..",
      "../x",
      "/etc",
      dir,
      ".git",
      ".github",
      ".github/workflows",
      ".github/workflows/ci.yml",
      ".secret/x",
      "node_modules",
      "src/api/a.ts/x",
      "src//api",
      "src/API",
      "src/out",
      "src/planned",
      "gone",
    ];
    for (const code of [dir, null, new DiskCode(dir), new OverlayCode(new DiskCode(dir), plan), NO_CODE]) expect(missingPaths(code, paths)).toEqual(expandPaths(code, paths)[1]);
    expect(missingPaths(dir, paths)).toEqual(missingPaths(new DiskCode(dir), paths));
    expect(missingPaths(dir, [".github/workflows", ".secret/x", "src/api", "gone"])).toEqual([".secret/x", "gone"]);
  });
});

describe("information lines", () => {
  /** A project where the first `n` containers each have a line from five others. */
  function dense(n: number): string {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, "architecture"), { recursive: true });
    fs.copyFileSync(wsFile(demoDir()), wsFile(dir));
    new Project(dir).edit((ws) => {
      createElement(ws, { kind: "softwareSystem", name: "Dense" });
      for (let i = 0; i < n; i++) createElement(ws, { kind: "container", parentId: "dense", name: `Hub ${i}` });
      for (let i = 0; i < 5; i++) {
        createElement(ws, { kind: "container", parentId: "dense", name: `User ${i}` });
        for (let k = 0; k < n; k++) createRelationship(ws, { sourceId: `user-${i}`, destinationId: `hub-${k}`, description: "Calls" });
      }
    });
    return dir;
  }

  it("bottleneck candidates have a line each, ten at most, then how many more; one acknowledged leaves its place to the next", () => {
    const dir = dense(BOTTLENECK_LINES + 1); // and the demo's own candidate, which comes acknowledged
    put(dir, "mainframe-banking-system", ACKS_KEY, null);
    const lines = (): string[] => checkProject(new Project(dir)).infos.filter((i) => /Many parts|bottleneck/.test(i));
    expect(lines()).toHaveLength(BOTTLENECK_LINES + 1);
    expect(lines().at(-1)).toBe("2 more bottleneck candidates are on the Findings page.");
    expect(lines()[0]).toMatch(/^Many parts depend on "Mainframe Banking System": 4 containers and software systems have a line to it: .*\. A suggested risk, not a proven bug\.$/);
    const candidates = byRule(checkProject(new Project(dir)).findings, "structure/bottleneck");
    expect(candidates).toHaveLength(BOTTLENECK_LINES + 2);
    acknowledge(dir, candidates.slice(0, 1));
    expect(lines().at(-1)).toBe("1 more bottleneck candidate is on the Findings page.");
    acknowledge(dir, candidates.slice(1, 2));
    expect(lines()).toHaveLength(BOTTLENECK_LINES);
    // What was silenced is counted, whatever its severity.
    expect(checkProject(new Project(dir)).acknowledged).toBe(2);
  });

  it("come in a fixed order: key code, local links, suggestions, stale acknowledgements, and the comments last", () => {
    const dir = brokenShop();
    acknowledge(dir, byRule(check(dir).findings, "data/not-listed"));
    put(dir, "api--cards", ACCESS_KEY, null);
    put(dir, "api--cards", STAGES_KEY, [{ id: "st-1", name: "Mask", elementId: "nowhere" }]);
    fs.writeFileSync(decisionFile(dir), `${DECISION}- [Notes](local:~/no-such-folder-of-dp/notes.txt)\n`);
    writeFile(dir, "architecture/comments/th-1.json", "{ nope");
    new Project(dir).edit((ws) => {
      for (const n of ["B", "C", "D", "E"]) {
        createElement(ws, { kind: "container", parentId: "shop", name: n });
        createRelationship(ws, { sourceId: n.toLowerCase(), destinationId: "cards", description: "Reads" });
      }
    });
    const { infos } = check(dir, { localLinks: true, comments: true });
    expect(infos).toEqual([
      '"API" key code "run" in "src/api/a.ts" moved from line 3 to line 1.',
      "Decision 0007 links to ~/no-such-folder-of-dp/notes.txt, which is not on this computer.",
      'Stage "Mask" of "API → Cards" names an element that is not in the model (nowhere): the stage leads nowhere.',
      'Many parts depend on "Cards": 5 containers and software systems have a line to it: API, B, C, D, E. A suggested risk, not a proven bug.',
      `The acknowledgement of "${ruleTitle("data/not-listed")}" on the relationship "API → Cards" is stale: it stands for no finding dp has now. Clear it on the Findings page.`,
      expect.stringMatching(/^Comments: .*1 comment file could not be read\.$/),
    ]);
  });

  it("the import status needs the errors only, and gets those of dp check", () => {
    const dir = brokenShop();
    new Drafts(new Project(dir)).create("Next");
    const draft = path.join(dir, "architecture", "drafts", new Drafts(new Project(dir)).ids()[0]!, "workspace.json");
    const ws = JSON.parse(fs.readFileSync(draft, "utf-8"));
    ws.model.people.push({ id: "ana", name: "Twin" });
    fs.writeFileSync(draft, JSON.stringify(ws));
    const errors = projectErrors(new Project(dir));
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((e) => e.startsWith('Draft "Next"'))).toBe(true);
    expect(errors).toEqual(check(dir).errors);
  });
});
