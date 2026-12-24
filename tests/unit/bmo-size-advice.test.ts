/** The advice of a size refusal (COD-16): each case names only what makes its own prompt smaller. */

import { beforeEach, describe, expect, it } from "vitest";
import { destinationOf, planOptionsOf, planTask, previewOf, type BmoEnv, type Selectors } from "../../src/assistant/runTask.js";
import { parseSettings, type BmoSettings } from "../../src/assistant/settings.js";
import { narrowImport } from "../../src/assistant/tasks.js";
import { planSplit } from "../../src/assistant/turns.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { buildIndex, updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { scanProject } from "../../src/import/importStatus.js";
import { demoDir } from "./helpers.js";

/** Settings with this context window typed. */
function settings(window: number): BmoSettings {
  const r = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": window } });
  if (!r.settings) throw new Error(JSON.stringify(r.errors));
  return r.settings;
}

let env: BmoEnv;
beforeEach(() => {
  const project = new Project(demoDir(), null);
  const disk = new DiskCode(project.codeRoot);
  const drafts = new Drafts(project);
  scanProject(project, drafts, disk);
  env = { project, drafts, disk, view: { src: project, ref: "main", code: disk } };
});

/** The refusal of the task in a window nothing fits in. */
function refusal(sel: Selectors, window = 1_024): string {
  const s = settings(window);
  const pv = previewOf(planTask(env, sel, planOptionsOf(s)), s, destinationOf(s, null));
  expect(pv.tooLarge, JSON.stringify(sel)).not.toBeNull();
  return pv.tooLarge!;
}
/** Only the advice: what follows the size, before "Or use a model ...". */
const advice = (sel: Selectors, window?: number): string => /as a margin\. (.*) Or use a model with a larger context window\.$/.exec(refusal(sel, window))![1]!;

const ask = (more: Partial<Selectors>): Selectors => ({ task: "ask", text: "What talks to the database?", ...more });

describe("a question", () => {
  it.each([
    ["one component: there is nothing smaller to name", { refs: ["payment-validator"] }, "Pick a lens that shows less, or shorten the question."],
    ["one container with components in it", { refs: ["payments-service"] }, "Name one component of it instead, pick a lens that shows less, or shorten the question."],
    ["one system with containers in it", { refs: ["internet-banking-system"] }, "Name one container of it instead, pick a lens that shows less, or shorten the question."],
    ["one system with nothing in it", { refs: ["atm"] }, "Pick a lens that shows less, or shorten the question."],
    ["several objects", { refs: ["payment-validator", "payments-service"] }, "Name fewer objects in the question, pick a lens that shows less, or shorten the question."],
    ["no object and no diagram", {}, "Name the objects you mean in the question, so the overview of the whole model is not sent, or shorten the question."],
  ])("about %s", (_what, more, text) => {
    expect(advice(ask(more))).toBe(text);
  });

  it("about a diagram: name the objects, so the diagram is not sent", () => {
    expect(advice(ask({ diagram: "landscape" }))).toContain("Name the objects you mean");
  });

  it("a part of a split question about components never says to name a component of one", () => {
    const refs = ["payment-validator", "payment-orchestrator", "payments-controller", "security-component", "e-mail-component", "sign-in-controller"];
    const split = planSplit(env, ask({ refs }), planOptionsOf(settings(5_500)));
    expect(split.parts.length).toBeGreaterThan(1);
    for (const p of split.parts)
      expect(advice(p.selectors)).toBe(
        p.covers.length > 1 ? "Name fewer objects in the question, pick a lens that shows less, or shorten the question." : "Pick a lens that shows less, or shorten the question.",
      );
    // The same where a component does not fit in a turn of its own.
    expect(() => planSplit(env, ask({ refs }), planOptionsOf(settings(4_096)))).toThrow(/does not fit in a turn of its own\. .* as a margin\. Pick a lens that shows less, or shorten the question\./);
  });

  it("a part about some of the components of one container: name one of them", () => {
    const split = planSplit(env, ask({ refs: ["api-application"] }), planOptionsOf(settings(7_000)));
    const several = split.parts.filter((p) => p.covers.length > 1);
    expect([split.parts.length > 1, several.length > 0]).toEqual([true, true]);
    for (const p of several) expect(advice(p.selectors)).toBe("Name one component of it instead, pick a lens that shows less, or shorten the question.");
  });
});

describe("one element or relationship", () => {
  it.each([
    ["payment-validator", "Pick a lens that shows less."],
    ["payments-service", "Explain one component of it instead, or pick a lens that shows less."],
    ["internet-banking-system", "Explain one container of it instead, or pick a lens that shows less."],
  ])("explain %s", (element, text) => {
    expect(advice({ task: "explain", lens: "architect", element })).toBe(text);
  });

  it("explain a relationship speaks of no object to choose inside it", () => {
    const [id] = [...buildIndex(env.project.workspace).relationships.keys()];
    expect(advice({ task: "explain", lens: "architect", relationship: id! })).toBe("Pick a lens that shows less.");
  });

  it("explain a diagram: a smaller diagram or one object", () => {
    expect(advice({ task: "explain", lens: "architect", diagram: "landscape" })).toBe("Explain one object or a smaller diagram, or pick a lens that shows less.");
  });
});

describe("a task about the code of one element", () => {
  it.each([
    ["payment-validator", "What the model says of the element always goes in whole: shorten its description."],
    ["payments-service", "Choose a smaller element, such as one component of it."],
  ])("key code of %s", (element, text) => {
    env.project.edit((ws, sc) => updateElement(ws, sc, element, { codePaths: ["sample_code/payments"] }));
    expect(advice({ task: "propose-key-code", element })).toBe(text);
  });
});

describe("a level of an import", () => {
  it.each([
    [{ level: "c1" }, "shorten the intake."],
    [{ level: "c2" }, "shorten the intake."],
    [{ level: "c3", container: "payments-service" }, "shorten the intake or choose a smaller container."],
  ] as const)("%j: only C3 has a container to choose", (more, text) => {
    expect(advice({ task: "import-level", ...more })).toBe(`The model as text, the intake and the feedback always go in whole: ${text}`);
  });

  it("with no window known, the folders and the digest's budget are named, and a container only at C3", () => {
    const digest = "lower its digest budget (settings.passBudgetTokens in architecture/import/intake.json)";
    expect(narrowImport("c1", false)).toBe(`Leave more folders out in the intake, or ${digest}.`);
    expect(narrowImport("c2", false)).toBe(narrowImport("c1", false));
    expect(narrowImport("c3", false)).toBe(`Leave more folders out in the intake, ${digest}, or choose a smaller container.`);
  });
});
