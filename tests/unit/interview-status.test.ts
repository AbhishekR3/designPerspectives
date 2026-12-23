/** The disk work of the import interview (COD-17, Wave 15a): loading the plan's inputs, a save of all or nothing, a rejection in the review, what a path closed after the scan takes away, and what BMO's prompts leave out. The plan is made by hand here; the last part uses the real one. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { candidateOf, folderOf, shopDir, scanShop, writeAll } from "./importPartsFixture.js";
import { tmpDir } from "./helpers.js";
import { buildInputs, levelSetup } from "../../src/assistant/importTasks.js";
import { importUnits } from "../../src/assistant/importParts.js";
import { ChecklistStore, checklistPath } from "../../src/core/checklist.js";
import { CredentialStore } from "../../src/core/credentials.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { analyse, defaultState, type InterviewOutcome, type ModelSnapshot } from "../../src/import/analysis.js";
import { defaultIntake, intakePath, parseIntake, readIntake, unreadableFile, writeIntake, type Intake } from "../../src/import/intake.js";
import type { InterviewInputs, InterviewPlan } from "../../src/import/interview.js";
import { cardIds, fill } from "../../src/import/interviewFamilies.js";
import { interviewPath, readInterview, writeInterview, emptyInterview } from "../../src/import/interviewState.js";
import { TEXTS } from "../../src/import/interviewTexts.js";
import {
  analysisTable,
  bmoSizeFor,
  buildOverview,
  interviewResponse,
  InterviewRefused,
  loadInterview,
  reopenCards,
  saveInterview,
  scanProject,
  type SaveOptions,
} from "../../src/import/importStatus.js";
import { openOnly } from "../../src/import/openOnly.js";
import { additionsOf, evidencePath, type Evidence, type Fact, type Level } from "../../src/import/scan.js";
import { DONT_KNOW, REJECTED_IN_REVIEW, type InterviewAnswer, type InterviewCard, type InterviewSection, type InterviewValue } from "../../src/shared/types.js";

/** The plan and what the answers say, made by a test; null: the real ones. */
const hand = vi.hoisted(() => ({ plan: null as null | ((i: any) => unknown), outcomes: null as null | ((file: any, open: any) => unknown) }));
vi.mock("../../src/import/interview.js", async (original) => {
  const real = await original<typeof import("../../src/import/interview.js")>();
  return {
    ...real,
    planInterview: (i: InterviewInputs) => (hand.plan ? hand.plan(i) : real.planInterview(i)),
    outcomesOf: (...a: Parameters<typeof real.outcomesOf>) => (hand.outcomes ? hand.outcomes(a[0], a[1]) : real.outcomesOf(...a)),
    interviewModel: (ws: Parameters<typeof real.interviewModel>[0]) => (hand.plan || hand.outcomes ? { elements: [], relationships: [] } : real.interviewModel(ws)),
    interviewSummary: (...a: Parameters<typeof real.interviewSummary>) => (hand.plan ? { interview: { questions: 0, levels: {}, problem: a[2] }, rejected: [] } : real.interviewSummary(...a)),
  };
});
afterEach(() => {
  hand.plan = hand.outcomes = null;
  vi.restoreAllMocks();
});

const NOW = "2026-12-23T09:00:00.000Z";
const LATER = "2026-12-23T10:00:00.000Z";
const ANN: SaveOptions = { who: "Ann", now: NOW, mayLoosen: false };

const card = (id: string, over: Partial<InterviewCard> = {}): InterviewCard => ({
  id,
  step: 1,
  group: "g",
  question: `What is ${id}?`,
  why: "Because.",
  saw: [],
  basis: "computed",
  choices: [{ key: "set", label: "Save" }],
  fields: [],
  backed: true,
  of: "-",
  state: "open",
  ...over,
});

/** A small plan: the name, the closed paths, the left-out folders, a card per known system, one per unknown package, a standing one. */
function simplePlan(i: InterviewInputs): InterviewPlan {
  const systems = [...new Set(i.open.facts.flatMap((f) => (f.kind === "service-dependency" && f.system ? [f.system] : [])))];
  const more = additionsOf(i.open);
  const cards = [
    card("about:name", { fields: [{ key: "name", label: "Name", kind: "text", max: 100, value: i.intake.system.name || i.rootName, required: true }] }),
    card("about:closed", { choices: [{ key: "yes", label: "Yes", fields: [{ key: "globs", label: "Globs", kind: "text", max: 5000, lines: 4, required: true }] }] }),
    card("about:folders", {
      fields: [{ key: "folders", label: "Folders", kind: "each", value: "keep", items: more.skippedComponents.map((s) => ({ id: s.path, label: s.path })), options: ["keep", "back", "leave"].map((id) => ({ id, label: id })) }], // prettier-ignore
    }),
    ...systems.map((s) =>
      card(cardIds.system(s), { of: `of ${s}`, choices: [{ key: "yes", label: "Yes" }], fields: [{ key: "description", label: "Description", kind: "text", max: 300, value: `${s} service` }] }),
    ),
    ...more.unknownDependencies.map((u) =>
      card(cardIds.package(u.ecosystem, u.name), {
        of: "dep",
        choices: [{ key: "system", label: "Outside", fields: [{ key: "name", label: "Name", kind: "text", max: 100, required: true }, { key: "remember", label: "Next", kind: "ticks", options: [{ id: "yes", label: "Know it" }] }] }], // prettier-ignore
      }),
    ),
    card("c1:ask:support", { choices: [{ key: "yes", label: "Yes", fields: [{ key: "rows", label: "Rows", kind: "rows", max: 3, columns: [{ key: "name", label: "Name", max: 40 }, { key: "path", label: "Path", max: 200 }] }] }] }), // prettier-ignore
  ];
  const counts = { total: 0, answered: 0, unknown: 0, left: 0, standing: 0, cards: { total: 0, left: 0 } };
  const section: InterviewSection = { id: "c1", level: "c1", title: "C1", state: "open", groups: [], pages: [], cards, lists: {}, counts, ready: 0 };
  return { sections: [section], own: { id: null, name: "", sure: true }, proposals: new Map(), listedAs: new Map(), rescan: null, resume: null, dropped: [] };
}

/** A project with a little code, scanned. */
function shop(files: Record<string, string> = {}): { dir: string; project: Project; drafts: Drafts; scan: () => void } {
  const dir = tmpDir();
  initProject(dir);
  writeAll(dir, {
    "package.json": JSON.stringify({ name: "shop", dependencies: { stripe: "1", libfoo: "1" }, scripts: { start: "node src/a.js" } }),
    "src/a.js": "export const a = 1;\n",
    "src/b.js": "export const b = 2;\n",
    ...files,
  });
  const project = new Project(dir);
  const drafts = new Drafts(project);
  const scan = () => void scanProject(project, drafts, new DiskCode(dir));
  return { dir, project, drafts, scan };
}

/** Every file of the project's model folder with its bytes and time: to show that nothing was written. */
const tree = (dir: string): string[] =>
  fs
    .readdirSync(path.join(dir, "architecture"), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name))
    .sort()
    .map((p) => `${p} ${fs.statSync(p).mtimeMs}\n${fs.readFileSync(p, "utf-8")}`);

const refusal = (run: () => unknown): InterviewRefused => {
  try {
    run();
  } catch (e) {
    if (e instanceof InterviewRefused) return e;
    throw e;
  }
  throw new Error("it was not refused");
};

const set = (values: object = {}) => ({ choice: "set", of: "-", values });

describe("with a plan made by hand", () => {
  beforeEach(() => {
    hand.plan = simplePlan;
    hand.outcomes = () => ({});
  });

  describe("loading", () => {
    it("has no plan before the first scan, and a look writes nothing", () => {
      const { dir, project, drafts } = shop();
      const before = tree(dir);
      const l = loadInterview(project, drafts);
      expect(l).toEqual({ problem: null, file: emptyInterview(), inputs: null, plan: null });
      expect(interviewResponse(l)).toEqual({ sections: null, problem: null, rescan: null, resume: null, context: {}, dropped: [] });
      expect(buildOverview(project, drafts)).toMatchObject({ evidence: null, analysis: null, interview: null, rejected: [], bmoSize: null });
      expect(refusal(() => saveInterview(project, drafts, { answers: { "about:name": set() } }, ANN))).toMatchObject({ status: 422, message: TEXTS.noScan });
      expect(tree(dir)).toEqual(before);
    });

    it("reads the scan once, and again when the file is another one", () => {
      const { project, drafts, dir, scan } = shop();
      scan();
      const read = vi.spyOn(fs, "readFileSync");
      const reads = () => read.mock.calls.filter(([p]) => String(p) === evidencePath(dir)).length;
      const first = loadInterview(project, drafts).inputs!.evidence;
      expect(loadInterview(project, drafts).inputs!.evidence).toBe(first);
      const known = reads();
      expect(known).toBeLessThanOrEqual(1);
      writeAll(dir, { "src/c.js": "export const c = 3;\n" });
      scan();
      const again = loadInterview(project, drafts).inputs!.evidence;
      expect(again).not.toBe(first);
      expect(again.files.total).toBe(first.files.total + 1);
      // Taken away: there is no scan any more, whatever dp remembers.
      fs.rmSync(evidencePath(dir));
      expect(loadInterview(project, drafts).inputs).toBeNull();
    });

    it("leaves out what was closed after the scan, but keeps the scan as it was", () => {
      const { project, drafts, dir, scan } = shop({ "clients/secret.js": "export const s = 1;\n" });
      scan();
      fs.writeFileSync(intakePath(dir), JSON.stringify({ schemaVersion: 1, mustNotOpen: ["clients/"] }));
      const i = loadInterview(project, drafts).inputs!;
      expect(JSON.stringify(i.evidence)).toContain("clients/secret.js");
      expect(JSON.stringify(i.open)).not.toContain("clients");
      expect(i.analysis.levels.find((l) => l.level === "c4")!.candidates).toBe(i.open.facts.filter((f) => f.level === "c4").length);
      expect(i.inputs.base).not.toBe(additionsOf(i.evidence).inputs.base);
    });

    it("compares the roots of the containers on main, or else those the scan found by itself", () => {
      const { project, drafts, scan } = shop();
      scan();
      const none = loadInterview(project, drafts).inputs!;
      expect(none.inputs).toEqual(additionsOf(none.evidence).inputs);
      expect(none.rootName).toBe(path.basename(project.codeRoot));

      const code = shop();
      const ws = JSON.parse(fs.readFileSync(path.join(code.dir, "architecture", "workspace.json"), "utf-8"));
      ws.model = { softwareSystems: [{ id: "s", name: "Shop", containers: [{ id: "api", name: "API", properties: { "dp.code": '["."]' } }] }] };
      fs.writeFileSync(path.join(code.dir, "architecture", "workspace.json"), JSON.stringify(ws));
      code.project.reloadIfChanged();
      code.scan();
      const whole = loadInterview(code.project, code.drafts).inputs!;
      expect(whole.inputs.roots).toEqual(["."]);
      expect(additionsOf(whole.evidence).inputs).toEqual(whole.inputs);
    });

    it("says so when the questions cannot be made, and the rest of the page and a new scan go on", () => {
      const { project, drafts, scan } = shop();
      scan();
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      hand.plan = () => {
        throw new TypeError("x is not\nthere");
      };
      const l = loadInterview(project, drafts);
      expect(l).toMatchObject({ plan: null, problem: fill(TEXTS.noPlan, { reason: "x is not there" }) });
      expect(interviewResponse(l)).toMatchObject({ sections: null, problem: l.problem });
      expect(buildOverview(project, drafts)).toMatchObject({ analysis: { schemaVersion: 1 }, interview: { questions: 0, problem: l.problem } });
      expect(refusal(() => saveInterview(project, drafts, { answers: { "about:name": set() } }, ANN))).toMatchObject({ status: 422, message: l.problem });
      expect(logged).toHaveBeenCalled();
      hand.plan = simplePlan;
      scan();
      expect(loadInterview(project, drafts).problem).toBeNull();
    });

    it("names only drafts that are still there", () => {
      const { dir, project, drafts, scan } = shop();
      scan();
      const id = drafts.create("From the interview");
      writeInterview(dir, { ...emptyInterview(), drafts: { c1: { draftId: id, at: NOW }, c2: { draftId: "gone", at: NOW } } });
      expect(loadInterview(project, drafts).inputs!.openDrafts).toEqual({ c1: { draftId: id, title: "From the interview" } });
    });

    it("says why nothing can be saved, and shows the questions all the same", () => {
      const { dir, project, drafts, scan } = shop();
      scan();
      const problem = () => loadInterview(project, drafts).problem;
      expect(problem()).toBeNull();
      fs.writeFileSync(intakePath(dir), '{"depth": "c9"}');
      expect(problem()).toMatch(/^The intake has problems, so answers are not saved: depth /);
      fs.rmSync(intakePath(dir));
      fs.mkdirSync(intakePath(dir));
      expect(problem()).toBe("architecture/import/intake.json cannot be read, so dp does not write over it: it is not a file. Fix or remove that file, then try again.");
      fs.writeFileSync(interviewPath(dir), "{");
      expect(problem()).toMatch(/^architecture\/import\/interview\.json cannot be read/);
      const l = loadInterview(project, drafts);
      expect(l.plan!.sections[0]!.cards.length).toBeGreaterThan(0);
      expect(l.file).toEqual(emptyInterview());

      const before = tree(dir);
      const e = refusal(() => saveInterview(project, drafts, { answers: { "about:name": set({ name: "Shop" }) } }, ANN));
      expect(e).toMatchObject({ status: 422, message: l.problem });
      expect(() => reopenCards(project, ["c1:system:Stripe"], "Ann", NOW)).toThrow(ModelError);
      expect(tree(dir)).toEqual(before);
    });
  });

  describe("saving", () => {
    it("writes the intake, the answers and the checklist, and answers with the interview as it is then", () => {
      const { dir, project, drafts, scan } = shop();
      scan();
      const r = saveInterview(
        project,
        drafts,
        {
          answers: { "about:name": set({ name: "Web Shop" }), "c1:ask:support": { choice: DONT_KNOW, of: "-" } },
          approve: { "c1:system:Stripe": "of Stripe" },
          context: { c1: { text: "Old code." } },
        },
        ANN,
      );
      expect(r).toMatchObject({ skipped: [], notes: [], problem: null, context: { c1: { text: "Old code.", by: "Ann", at: NOW } } });
      expect(r.sections![0]!.cards[0]!.fields[0]).toMatchObject({ value: "Web Shop" });
      expect(readIntake(dir).intake.system.name).toBe("Web Shop");
      const { file } = readInterview(dir);
      expect(file.answers["about:name"]).toEqual({ choice: "set", by: "Ann", at: NOW });
      expect(file.answers["c1:system:Stripe"]).toMatchObject({ choice: "yes", of: "of Stripe", all: true, taken: { description: "scan" } });
      const items = new ChecklistStore(checklistPath(dir)).list();
      expect(items.map((i) => i.text)).toEqual(["What is c1:ask:support?"]);

      // The same again: not one file is written.
      const before = tree(dir);
      saveInterview(project, drafts, { answers: { "about:name": set({ name: "Web Shop" }) } }, { ...ANN, who: "Bob", now: LATER });
      expect(tree(dir)).toEqual(before);
      // Somebody knows by now.
      saveInterview(project, drafts, { answers: { "c1:ask:support": { choice: "yes", of: "-" } } }, ANN);
      expect(new ChecklistStore(checklistPath(dir)).list()).toEqual([]);
    });

    it("saves nothing when one value does not hold", () => {
      const { dir, project, drafts, scan } = shop();
      scan();
      const before = tree(dir);
      const cases: [object, string][] = [
        [{ answers: { "about:name": { ...set({ name: "X" }), by: "Eve" } } }, "/answers/about:name/by"],
        [{ answers: { "about:name": set({ name: "Web Shop" }), "c1:system:Stripe": { choice: "yes", of: "old" } } }, "/answers/c1:system:Stripe/of"],
        [{ answers: { "about:name": set({ name: "Web Shop" }), "about:closed": { choice: "yes", of: "-", values: { globs: "" } } } }, "/answers/about:closed/values/globs"],
        [{ answers: { "about:name": set({ name: "Web Shop" }) }, context: { c1: { text: "password: hunter2hunter2" } } }, "/context/c1/text"],
      ];
      for (const [body, pointer] of cases) {
        const e = refusal(() => saveInterview(project, drafts, body, ANN));
        expect(e.status).toBe(422);
        expect(e.errors.map((x) => x.pointer)).toEqual([pointer]);
        expect(e.message).toBe(e.errors[0]!.message);
      }
      expect(tree(dir)).toEqual(before);
    });

    it("looks for a file only where dp may look", () => {
      const { dir, project, drafts, scan } = shop({ "clients/a.js": "export const s = 1;\n" });
      fs.mkdirSync(path.dirname(intakePath(dir)), { recursive: true });
      fs.writeFileSync(intakePath(dir), JSON.stringify({ schemaVersion: 1, mustNotOpen: ["clients/"] }));
      scan();
      const save = (p: string) => () => saveInterview(project, drafts, { answers: { "c1:ask:support": { choice: "yes", of: "-", values: { rows: [{ name: "A", path: p }] } } } }, ANN);
      // The same words for a closed file that is there and for one that is not.
      const [there, not] = [refusal(save("clients/a.js")).message, refusal(save("clients/b.js")).message];
      expect(there.replace("a.js", "b.js")).toBe(not);
      expect(there).toMatch(/is not opened/);
      expect(refusal(save("architecture/workspace.json")).message).toMatch(/is not opened/);
      expect(refusal(save("src/none.js")).message).toMatch(/is not in the code folder/);
      expect(save("src")).not.toThrow();
    });

    it("puts the intake back when the answers cannot be written", () => {
      const { dir, project, drafts, scan } = shop();
      scan();
      const before = tree(dir).map((t) => t.replace(/ \d+(\.\d+)?\n/, "\n"));
      const real = fs.renameSync;
      vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
        if (String(to).endsWith("interview.json")) throw new Error("the disk is full");
        real(from, to);
      });
      expect(() => saveInterview(project, drafts, { answers: { "about:name": set({ name: "Web Shop" }) } }, ANN)).toThrow("the disk is full");
      expect(tree(dir).map((t) => t.replace(/ \d+(\.\d+)?\n/, "\n"))).toEqual(before);
      expect(fs.existsSync(intakePath(dir))).toBe(false);
    });

    it("keeps the answers when the checklist cannot be written, and says so", () => {
      const { dir, project, drafts, scan } = shop();
      scan();
      fs.writeFileSync(checklistPath(dir), "not a folder");
      const r = saveInterview(project, drafts, { answers: { "c1:ask:support": { choice: DONT_KNOW, of: "-" } } }, ANN);
      expect(r.notes).toHaveLength(1);
      expect(r.notes[0]).toMatch(/^The checklist could not take this question: /);
      expect(r.notes[0]).not.toContain(dir);
      expect(readInterview(dir).file.answers["c1:ask:support"]!.choice).toBe(DONT_KNOW);
    });

    it("closes a path at once, and says so", () => {
      const { dir, project, drafts, scan } = shop();
      scan();
      const r = saveInterview(project, drafts, { answers: { "about:closed": { choice: "yes", of: "-", values: { globs: "src/b.js" } } } }, ANN);
      expect(r.notes).toEqual([expect.stringContaining("src/b.js")]);
      expect(readIntake(dir).intake.mustNotOpen).toEqual(["src/b.js"]);
      expect(JSON.stringify(loadInterview(project, drafts).inputs!.open)).not.toContain("src/b.js");
    });

    it("answers the question the next scan would ask about a package that is known from now on", () => {
      const { dir, project, drafts, scan } = shop();
      scan();
      const dep = cardIds.package("npm", "libfoo");
      const r = saveInterview(project, drafts, { answers: { [dep]: { choice: "system", of: "dep", values: { name: "Foo", remember: { yes: ["yes"], no: [] } } } } }, ANN);
      expect(readIntake(dir).intake.services).toEqual([{ match: { npm: ["libfoo"] }, system: "Foo", category: expect.any(String) }]);
      const answer = readInterview(dir).file.answers[cardIds.system("Foo")]!;
      expect(answer).toEqual({ choice: "yes", values: { description: "Foo service" }, taken: { description: "scan" }, of: "of Foo", by: "Ann", at: NOW });
      expect(r.sections![0]!.cards.some((c) => c.id === cardIds.system("Foo"))).toBe(false);
      scan();
      const card = loadInterview(project, drafts).plan!.sections[0]!.cards.find((c) => c.id === cardIds.system("Foo"))!;
      expect(card.of).toBe(answer.of);
    });
  });

  it("a rejection opens the cards again; nothing rejected writes nothing", () => {
    const { dir, project, drafts, scan } = shop();
    scan();
    reopenCards(project, [], "Ann", NOW);
    expect(fs.existsSync(interviewPath(dir))).toBe(false);
    saveInterview(project, drafts, { approve: { "c1:system:Stripe": "of Stripe" } }, ANN);
    reopenCards(project, ["c1:system:Stripe"], "Bob", LATER);
    const a = readInterview(dir).file.answers["c1:system:Stripe"]!;
    expect(a).toMatchObject({ choice: REJECTED_IN_REVIEW, values: { description: "Stripe service" }, by: "Bob", at: LATER });
    expect(a.all).toBeUndefined();
  });

  describe("scanning", () => {
    it("adds a left-out folder back once a person said so", () => {
      const { project, drafts, scan } = shop({
        "src/tests/x.js": "export const x = 1;\n",
        "src/tests/y.js": "export const y = 1;\n",
        "src/orders/x.js": "export const x = 1;\n",
        "src/orders/y.js": "export const y = 1;\n",
      });
      scan();
      const [left] = additionsOf(loadInterview(project, drafts).inputs!.evidence).skippedComponents;
      expect(left?.path).toBe("src/tests");
      saveInterview(project, drafts, { answers: { "about:folders": set({ folders: { "src/tests": "back" } }) } }, ANN);
      expect(loadInterview(project, drafts).inputs!.inputs.addBack).toEqual(["src/tests"]);
      scan();
      const { evidence, inputs } = loadInterview(project, drafts).inputs!;
      expect(additionsOf(evidence).inputs.addBack).toEqual(["src/tests"]);
      expect(additionsOf(evidence).inputs).toEqual(inputs);
      expect(evidence.facts.filter((f) => f.kind === "component-dir").map((f) => f.path)).toContain("src/tests");
    });

    it("is refused while the intake is there and cannot be read: what it closes is not known", () => {
      const { dir, scan } = shop();
      fs.mkdirSync(intakePath(dir), { recursive: true });
      expect(scan).toThrow(/The intake cannot be read, so the scan is not run/);
      expect(fs.existsSync(evidencePath(dir))).toBe(false);
    });
  });
});

describe("with the real plan", () => {
  const cardsOf = (l: ReturnType<typeof loadInterview>) => new Map(l.plan!.sections.flatMap((s) => s.cards.map((c) => [c.id, c] as const)));

  it("takes everything dp backs in one save, and the same save again writes nothing", () => {
    const { dir, project, drafts, scan } = shop();
    scan();
    const open = [...cardsOf(loadInterview(project, drafts)).values()].filter((c) => c.backed && c.state === "open");
    expect(open.map((c) => c.id)).toContain("c1:system:Stripe");
    const r = saveInterview(project, drafts, { approve: Object.fromEntries(open.map((c) => [c.id, c.of])) }, ANN);
    const after = cardsOf(loadInterview(project, drafts));
    const skipped = new Set(r.skipped.map((s) => s.id));
    for (const c of open) if (!skipped.has(c.id)) expect(after.get(c.id)?.state, c.id).toBe("answered");
    expect(skipped.has("c1:system:Stripe")).toBe(false);

    const before = tree(dir);
    const again = Object.fromEntries(
      Object.entries(readInterview(dir).file.answers).map(([id, a]) => [id, { choice: a.choice, of: after.get(id)!.of, ...(a.values ? { values: a.values } : {}) }] as const),
    );
    const said = saveInterview(project, drafts, { answers: again }, { ...ANN, who: "Bob", now: LATER });
    expect(said.sections).toEqual(r.sections);
    expect(tree(dir)).toEqual(before);
  });

  it("a no is a rejection in the numbers, and Finalize and BMO hear of it", () => {
    const { project, drafts, scan } = shop();
    scan();
    const { of } = cardsOf(loadInterview(project, drafts)).get("c1:system:Stripe")!;
    saveInterview(project, drafts, { answers: { "c1:system:Stripe": { choice: "no", of } } }, ANN);
    const o = buildOverview(project, drafts);
    expect(o.rejected).toEqual([{ id: "c1:system:Stripe", level: "c1", name: "Stripe", by: "Ann" }]);
    expect(o.analysis!.levels[0]!.items.find((c) => c.id === "c1:system:Stripe")!.status).toBe("rejected");
    expect(o.interview!.questions).toBeGreaterThan(0);
    expect(levelSetup(project, new DiskCode(project.codeRoot), { level: "c1" }).rejected).toEqual(["c1:system:Stripe"]);
    reopenCards(project, ["c1:system:Stripe"], "Bob", LATER);
    expect(cardsOf(loadInterview(project, drafts)).get("c1:system:Stripe")).toMatchObject({ state: "changed", note: TEXTS.rejectedInReview });
    expect(buildOverview(project, drafts).rejected).toEqual([]);
  });

  it("a package known from now on is found, and answered, by the next scan", () => {
    const { project, drafts, scan } = shop();
    scan();
    const packages = cardIds.packages(".");
    const first = cardsOf(loadInterview(project, drafts)).get(packages)!;
    saveInterview(project, drafts, { answers: { [packages]: { choice: "some", of: first.of, values: { items: { yes: ["npm:libfoo"], no: [] } } } } }, ANN);
    const dep = cardIds.package("npm", "libfoo");
    const { of } = cardsOf(loadInterview(project, drafts)).get(dep)!;
    saveInterview(project, drafts, { answers: { [dep]: { choice: "system", of, values: { name: "Foo", remember: { yes: ["yes"], no: [] } } } } }, ANN);
    scan();
    const l = loadInterview(project, drafts);
    expect(l.plan!.rescan).toBeNull();
    expect(cardsOf(l).get(cardIds.system("Foo"))?.state).toBe("answered");
    expect(l.plan!.dropped).toEqual([]);
  });

  it("what was said of a package known from now on, its line and its description, goes with it", () => {
    const { dir, project, drafts, scan } = shop();
    scan();
    const packages = cardIds.packages(".");
    const dep = cardIds.package("npm", "libfoo");
    const say = (id: string, choice: string, values: Record<string, InterviewValue>, o = ANN) =>
      saveInterview(project, drafts, { answers: { [id]: { choice, of: cardsOf(loadInterview(project, drafts)).get(id)!.of, values } } }, o);
    say(packages, "some", { items: { yes: ["npm:libfoo"], no: [] } });
    say(dep, "system", { name: "Foo", remember: { yes: ["yes"], no: [] } });
    say(`${dep}~line`, "yes", { label: "Books parcels with", way: "both", owner: "vendor" }, { ...ANN, who: "Bob", now: LATER });
    say(`${dep}~about`, "set", { description: "Prints the parcel labels." }, { ...ANN, who: "Bob", now: LATER });
    scan();
    const l = loadInterview(project, drafts);
    const foo = cardIds.system("Foo");
    const cards = cardsOf(l);
    expect([foo, `${foo}~line`].map((id) => cards.get(id)?.state)).toEqual(["answered", "answered"]);
    expect(cards.get(foo)!.answer).toMatchObject({ choice: "yes", values: { description: "Prints the parcel labels." } });
    expect(l.file.answers[foo]!.taken).toBeUndefined();
    expect(l.file.answers[`${foo}~line`]).toMatchObject({
      choice: "yes",
      values: { label: "Books parcels with", way: "both", owner: "vendor" },
      by: "Bob",
      at: LATER,
      of: cards.get(`${foo}~line`)!.of,
    });
    expect(Object.keys(l.file.answers).filter((id) => id.startsWith(`${dep}~`))).toEqual([]);
    // An answer that is there already stays, and another scan writes nothing.
    const text = fs.readFileSync(interviewPath(dir), "utf-8");
    scan();
    expect(fs.readFileSync(interviewPath(dir), "utf-8")).toBe(text);
  });

  it("nothing is moved to a card that somebody answered", () => {
    const line = (label: string) => ({ choice: "yes", values: { label, way: "out" }, by: "Ann", at: NOW });
    const dep = cardIds.package("npm", "libfoo");
    const foo = cardIds.system("Foo");
    const { dir, project, drafts, scan } = shop();
    scan();
    const answers: Record<string, InterviewAnswer> = {
      [dep]: { choice: "system", values: { name: "Foo", remember: { yes: ["yes"], no: [] } }, by: "Ann", at: NOW },
      [`${dep}~line`]: line("Of the package"),
      [`${dep}~about`]: { choice: "set", values: { description: "Of the package." }, by: "Ann", at: NOW },
      [foo]: { choice: "yes", values: { description: "Of the system." }, by: "Ann", at: NOW },
      [`${foo}~line`]: line("Of the system"),
    };
    writeInterview(dir, { ...emptyInterview(), answers });
    writeIntake(dir, { ...readIntake(dir).intake, services: [{ match: { npm: ["libfoo"] }, system: "Foo", category: "other" }] });
    const text = fs.readFileSync(interviewPath(dir), "utf-8");
    scan();
    expect(cardsOf(loadInterview(project, drafts)).get(foo)).toBeDefined();
    expect(fs.readFileSync(interviewPath(dir), "utf-8")).toBe(text);
  });
});

// ---------------------------------------------------------------- the evidence and the analysis

const fact = (level: Level, kind: string, p: string, name = p, more: Partial<Fact> = {}): Fact => ({ id: `${kind}:${p}:${name}`, level, kind, name, path: p, ...more });
const evidenceWith = (over: Partial<Evidence>): Evidence => ({
  schemaVersion: 2,
  reader: 1,
  codeRoot: ".",
  facts: [],
  files: { total: 9, byLanguage: {}, notAnalysable: {}, binary: 0, skipped: [], sizes: [] },
  imports: [],
  ambiguous: { count: 0, imports: [] },
  notParsed: [],
  limits: [],
  ...over,
});
const intakeWith = (over: Partial<Pick<Intake, "mustNotOpen">> & { exclude?: string[]; include?: string[] }): Intake => {
  const i = defaultIntake();
  return { ...i, mustNotOpen: over.mustNotOpen ?? [], scope: { ...i.scope, exclude: over.exclude ?? [], include: over.include ?? [] } };
};

describe("openOnly", () => {
  const evidence = evidenceWith({
    facts: [
      fact("c1", "service-dependency", "a/package.json", "stripe", { system: "Stripe" }),
      fact("c1", "service-dependency", "x/package.json", "sentry", { system: "Sentry" }),
      fact("c3", "component-dir", "a/src"),
      fact("c3", "component-dir", "x/src"),
      fact("c3", "component-dir", "one"),
      fact("c4", "source-file", "a/src/a.js"),
      fact("c4", "source-file", "x/src/x.js"),
      fact("c4", "source-file", "one/only.js"),
    ],
    files: { total: 9, byLanguage: { js: 3 }, notAnalysable: {}, binary: 0, skipped: [{ path: "x/vendor", reason: "ignored folder" }], sizes: [["a/README.md", 5], ["x/README.md", 5]] }, // prettier-ignore
    imports: [["a/src", "one", 2], ["a/src", "x/src", 1]], // prettier-ignore
    ambiguous: { count: 7, imports: [{ file: "a/src/a.js", line: 1, module: "m", candidates: ["a/m.js", "x/m.js"] }] } as unknown as Evidence["ambiguous"],
    notParsed: [{ path: "x/pom.xml", reason: "no XML" }, { path: "a/pom.xml", reason: "no XML" }], // prettier-ignore
    limits: [{ kind: "maxFiles", detail: "too many" }, { kind: "maxFileBytes", path: "x/big.json", detail: "too large" }], // prettier-ignore
    unknownDependencies: [{ ecosystem: "npm", name: "foo", path: "x/package.json" }, { ecosystem: "npm", name: "bar", path: "a/package.json" }], // prettier-ignore
    composeParts: [{ path: "x/compose.yml", name: "db", line: 1 }],
    composeLinks: [{ path: "x/compose.yml", line: 2, from: "web", to: "db", by: "env" }],
    ownerRules: [{ path: "CODEOWNERS", line: 1, pattern: "*", owners: ["@a"] }],
    packages: [{ path: "x/package.json", ecosystem: "npm", name: "x" }],
    readmes: [{ path: "x/README.md", line: 1, text: "X" }],
    skippedComponents: [{ path: "x/tests", segment: "tests", root: ".", files: 2 }],
    importExamples: [["a/src", "x/src", "a/src/a.js", 1], ["a/src", "one", "a/src/a.js", 2]], // prettier-ignore
  });

  it("is the same object when nothing is closed, or when what is closed is in none of it", () => {
    expect(openOnly(evidence, intakeWith({}))).toBe(evidence);
    expect(openOnly(evidence, intakeWith({ mustNotOpen: ["nothing/"] }))).toBe(evidence);
  });

  for (const [what, intake] of [
    ["mustNotOpen", intakeWith({ mustNotOpen: ["x/"] })],
    ["scope.exclude", intakeWith({ exclude: ["x"] })],
    ["scope.include", intakeWith({ include: ["a/**", "one/**"] })],
  ] as const)
    it(`drops everything at a path that ${what} closes, from every list`, () => {
      const before = JSON.stringify(evidence);
      const open = openOnly(evidence, intake);
      expect(JSON.stringify(evidence)).toBe(before);
      const { files, ...rest } = open;
      expect(JSON.stringify(rest)).not.toMatch(/"x\//);
      expect(files).toEqual({ ...evidence.files, sizes: [["a/README.md", 5]] });
      expect(open.facts.map((f) => f.path)).toEqual(["a/package.json", "a/src", "one", "a/src/a.js", "one/only.js"]);
      expect(open.imports).toEqual([["a/src", "one", 2]]);
      expect(open.ambiguous).toEqual({ count: 6, imports: [] });
      expect(open.limits).toEqual([{ kind: "maxFiles", detail: "too many" }]);
      expect(additionsOf(open)).toMatchObject({
        composeParts: [],
        composeLinks: [],
        packages: [],
        readmes: [],
        skippedComponents: [],
        ownerRules: what === "scope.include" ? [] : evidence.ownerRules,
      });
      expect(open.importExamples).toEqual([["a/src", "one", "a/src/a.js", 2]]);
    });

  it("drops a component folder when each of its files is closed one by one", () => {
    expect(openOnly(evidence, intakeWith({ mustNotOpen: ["**/only.js"] })).facts.map((f) => f.path)).not.toContain("one");
  });

  it("takes evidence of before Wave 15a, and stays quick on a hostile glob and path", () => {
    const old = evidenceWith({ facts: [fact("c4", "source-file", "x/a.js"), fact("c4", "source-file", `${"a/".repeat(20_000)}b.js`)] });
    const started = performance.now();
    expect(openOnly(old, intakeWith({ mustNotOpen: ["x/", "**/*a*a*a*a*a*a*z"] }))).toMatchObject({ facts: [] });
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe("the analysis with the answers of the interview", () => {
  const evidence = evidenceWith({
    facts: [
      fact("c2", "dockerfile", "api/Dockerfile", "api"),
      fact("c2", "dockerfile", "web/Dockerfile", "web"),
      fact("c2", "dockerfile", "job/Dockerfile", "job"),
      fact("c4", "source-file", "main.py"),
      fact("c4", "source-file", "lib/util.py"),
    ],
  });
  const model = (codePaths: string[] = []): ModelSnapshot => ({
    elements: [{ id: "back-end", name: "Back end", kind: "container", parent: "s", external: false, description: "", technology: "", codePaths }],
    relationships: [],
  });
  const c2 = (outcomes: Record<string, InterviewOutcome>, ignore: string[] = [], m = model()) => {
    const level = analyse(evidence, m, defaultIntake(), { ...defaultState(), ignore, outcomes }).levels.find((l) => l.level === "c2")!;
    return Object.fromEntries(level.items.map((c) => [c.id, [c.status, c.matchedBy ?? null]]));
  };

  it("takes ignored first, then what is in the model, then what was rejected", () => {
    const rejected = { "c2:api": "rejected", "c2:web": "rejected", "c2:job": "rejected" } as const;
    expect(c2(rejected, ["c2:web"], model(["api"]))).toEqual({ "c2:api": ["accepted", "back-end"], "c2:job": ["rejected", null], "c2:web": ["ignored", null] });
    expect(c2({})).toEqual({ "c2:api": ["left", null], "c2:job": ["left", null], "c2:web": ["left", null] });
  });

  it("knows the element an answer became under any name, only while it is there", () => {
    expect(c2({ "c2:api": { element: "back-end" } })["c2:api"]).toEqual(["accepted", "back-end"]);
    expect(c2({ "c2:api": { element: "gone" } })["c2:api"]).toEqual(["left", null]);
  });

  it('counts every file as covered by a code path "."', () => {
    const unmapped = (paths: string[]) => analyse(evidence, model(paths), defaultIntake(), defaultState()).totals.unmappedFiles;
    expect([unmapped(["."]), unmapped(["lib"]), unmapped([])]).toEqual([0, 1, 2]);
  });
});

describe("what BMO would read", () => {
  it("is said only once a person connected an LLM, with the cost where a price is set", () => {
    const dir = tmpDir();
    const analysis = analyse(
      evidenceWith({ facts: [fact("c4", "source-file", "a.js", "a.js", { detail: "javascript; 4000 bytes" })] }),
      { elements: [], relationships: [] },
      defaultIntake(),
      defaultState(),
    );
    const size = (settings: object | string | null, given: typeof analysis | null = analysis) => {
      fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
      if (settings === null) fs.rmSync(path.join(dir, ".dp", "bmo.json"), { force: true });
      else fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), typeof settings === "string" ? settings : JSON.stringify(settings));
      return bmoSizeFor(given, { creds: new CredentialStore(dir), root: dir });
    };
    // A fresh install has the handoff: always ready, and nobody chose it.
    expect(size(null)).toBeNull();
    expect(size({ enabled: true })).toBeNull();
    expect(size({ enabled: true, contextWindows: { handoff: 200_000 } })).toEqual({ cost: null });
    const direct = { enabled: true, backend: "direct", provider: "ollama", model: "m" };
    expect(size(direct)).toEqual({ cost: null });
    expect(size({ ...direct, pricePerMTok: { input: 2, output: 4 } })).toEqual({ cost: (analysis.totals.tokens * 2) / 1_000_000 });
    expect(size({ ...direct, enabled: false })).toBeNull();
    expect(size({ enabled: true, backend: "direct", provider: "anthropic" })).toBeNull();
    // A command a cloned folder brought is not one a person accepted here.
    expect(size({ enabled: true, backend: "command", command: { argv: ["agent"] } })).toBeNull();
    expect(size("{ no json")).toBeNull();
    expect(size(direct, null)).toBeNull();
    expect(bmoSizeFor(analysis, null)).toBeNull();

    expect(analysisTable(analysis)).not.toContain("BMO");
    expect(analysisTable(analysis, { cost: null })).toMatch(/^BMO would read about \d+ tokens in \d+ pass(es)?\.$/m);
    expect(analysisTable(analysis, { cost: 0.5 })).toContain("That is about 0.5000 in the price's currency (input only).");
  });
});

describe("an intake.json dp cannot read", () => {
  it("is never written over; one with problems is, as that is how a person mends it", () => {
    const dir = tmpDir();
    const f = intakePath(dir);
    expect(unreadableFile(f)).toBeNull();
    fs.mkdirSync(f, { recursive: true });
    expect(() => writeIntake(dir, {})).toThrow(/intake\.json cannot be read, so dp does not write over it: it is not a file/);
    expect(fs.statSync(f).isDirectory()).toBe(true);
    fs.rmdirSync(f);
    fs.symlinkSync("nowhere.json", f);
    expect(() => writeIntake(dir, {})).toThrow(/a link to a file that is not there/);
    fs.rmSync(f);
    fs.writeFileSync(f, "{ no json");
    writeIntake(dir, { system: { name: "Shop" } });
    expect(parseIntake(JSON.parse(fs.readFileSync(f, "utf-8"))).intake.system.name).toBe("Shop");
  });
});

describe("BMO's prompts", () => {
  const promptOf = (dir: string, level: "c2" | "c3" = "c2") => {
    const project = new Project(dir);
    const code = new DiskCode(project.codeRoot);
    const setup = levelSetup(project, code, { level, ...(level === "c3" ? { container: "orders" } : {}) });
    return { setup, inputs: buildInputs(project, new Drafts(project), code, { task: "import-level", level }, { setup }) };
  };

  it("are the same byte for byte with an interview in which nothing was rejected", () => {
    const dir = shopDir();
    const before = promptOf(dir);
    hand.outcomes = () => ({ [candidateOf("orders")]: { element: "gone" } }) satisfies Record<string, InterviewOutcome>;
    writeInterview(dir, { ...emptyInterview(), answers: { "about:name": { choice: "set", by: "Ann", at: NOW } } });
    const after = promptOf(dir);
    expect(after.setup.rejected).toEqual([]);
    expect(JSON.stringify(after.inputs)).toBe(JSON.stringify(before.inputs));
  });

  it("ask in parts about no candidate a person rejected, unless it is on the ignore list or in the model anyway", () => {
    const dir = shopDir();
    const all = importUnits({ setup: promptOf(dir).setup })!.units.map((u) => u.id);
    expect(all).toContain(candidateOf("stock"));
    writeInterview(dir, { ...emptyInterview(), answers: { x: { choice: "no", by: "Ann", at: NOW } } });
    hand.outcomes = () => ({ [candidateOf("stock")]: "rejected" }) satisfies Record<string, InterviewOutcome>;
    const { setup, inputs } = promptOf(dir);
    expect(setup.rejected).toEqual([candidateOf("stock")]);
    expect((inputs as { ignore?: string[] }).ignore).toEqual([candidateOf("stock")]);
    expect(importUnits({ setup })!.units.map((u) => u.id)).toEqual(all.filter((id) => id !== candidateOf("stock")));
    writeAll(dir, { "architecture/import/ignore.json": JSON.stringify({ ignore: [candidateOf("stock")] }) });
    expect(promptOf(dir).setup.rejected).toEqual([]);
  });

  it("name nothing that was closed after the scan", () => {
    const dir = shopDir();
    scanShop(dir);
    expect(JSON.stringify(promptOf(dir).inputs)).toContain("services/stock/");
    fs.writeFileSync(intakePath(dir), JSON.stringify({ schemaVersion: 1, mustNotOpen: ["services/stock/", `${folderOf("export")}/`] }));
    const { setup, inputs } = promptOf(dir);
    const digest = (inputs as { digest: { text: string; leftOut: { path: string }[] } }).digest;
    // The compose file is open, and its own text names the folder; no fact and no file of it is there.
    expect(digest.text).not.toContain("services/stock/");
    expect(digest.leftOut.some((l) => l.path.startsWith("services/stock"))).toBe(false);
    expect(setup.evidence.facts.some((f) => f.path.startsWith("services/stock/"))).toBe(false);
    expect(setup.evidence.facts.some((f) => f.path === "docker-compose.yml" && f.name === "stock")).toBe(true);
  });
});
