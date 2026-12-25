/** Baseline of the 16 checklist rules (REC-05): the exact result of each, written before Wave 8 moves them into a registry, so the move cannot change one. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkRules, MAX_IDS, type RuleEnv } from "../../src/core/rules/checklist.js";
import { parseDecision } from "../../src/core/decisions.js";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import { toWorkspace, type Workspace } from "../../src/core/workspace.js";
import { CHECKLIST_RULES, type ChecklistCheck, type ChecklistRule } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";

/** Set to make reading the scan throw: the real reader answers null for a file it cannot read, so no file reaches that branch. */
const scanThrows = vi.hoisted(() => ({ message: "" }));
vi.mock("../../src/import/scan.js", async (original) => {
  const real = await original<typeof import("../../src/import/scan.js")>();
  return {
    ...real,
    readEvidence: (dir: string) => {
      if (scanThrows.message) throw new Error(scanThrows.message);
      return real.readEvidence(dir);
    },
  };
});
afterEach(() => {
  scanThrows.message = "";
});

/** The rules that have a case below. The last test compares it with CHECKLIST_RULES. */
const covered = new Set<ChecklistRule>();

type Obj = Record<string, unknown>;
const el = (id: string, more: Obj = {}): Obj => ({ id, name: id.toUpperCase(), ...more });
const rel = (sourceId: string, destinationId: string, description?: string, id = `${sourceId}--${destinationId}`): Obj => ({
  id,
  sourceId,
  destinationId,
  ...(description === undefined ? {} : { description }),
});
const workspace = (people: Obj[] = [], softwareSystems: Obj[] = [], views: Obj = {}): Workspace => toWorkspace({ name: "Baseline", model: { people, softwareSystems }, views });
const mapped = { properties: { "dp.code.paths": '["src/a"]' } };

function env(over: Partial<RuleEnv> = {}): RuleEnv {
  // Nothing is read under a folder that is not there; the import tests pass a temporary one.
  const root = over.root ?? path.join("/nonexistent", "dp-baseline");
  return { workspace: workspace(), sidecar: emptySidecar(), decisions: [], root, modelDir: path.join(root, "architecture"), draftIds: [], ...over };
}

function check(rule: ChecklistRule, over: Partial<RuleEnv> = {}): ChecklistCheck {
  covered.add(rule);
  return checkRules([rule], env(over))[rule]!;
}

const passing = (detail: string): ChecklistCheck => ({ passing: true, count: 0, detail, ids: [] });
const failing = (count: number, detail: string, ids: string[] = []): ChecklistCheck => ({ passing: false, count, detail, ids });

/** A temporary project with these files of `architecture/import/`. */
function project(files: Record<string, unknown>): string {
  const dir = tmpDir();
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, "architecture", "import", name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  }
  return dir;
}

const evidence = (facts: unknown[] = []) => ({ schemaVersion: 1, files: { sizes: [], skipped: [] }, facts, imports: [], notParsed: [], limits: [] });
// A fact without an id or a name makes dp refuse the whole scan.
const sourceFile = (file: string) => ({ level: "c4", id: file, kind: "source-file", name: file, path: file, detail: "" });
const containers = (...ids: string[]) => workspace([], [el("s", { containers: ids.map((id) => el(id, { properties: { "dp.code.paths": JSON.stringify([id]) } })) })]);

const goodDecision = parseDecision("0001-use-a-queue.md", "---\nstatus: proposed\nkind: choice\ndate: 2026-12-19\n---\n\n# Use a queue\n\n## Context\n\n## Decision\n");

describe("model rules", () => {
  it("people: passes with one or more people, fails with none", () => {
    expect(check("people", { workspace: workspace([el("u")]) })).toEqual(passing("1 person in the model."));
    expect(check("people", { workspace: workspace([el("u"), el("v")]) })).toEqual(passing("2 people in the model."));
    expect(check("people")).toEqual(failing(1, "No person in the model yet."));
  });

  it("containers: every system of your own has containers; external systems do not count", () => {
    const ext = el("x", { location: "External" });
    expect(check("containers", { workspace: workspace([], [el("s", { containers: [el("c")] }), ext]) })).toEqual(passing("Every system of yours has containers."));
    expect(check("containers", { workspace: workspace([], [ext]) })).toEqual(failing(1, "No system of your own yet (a system that is not external)."));
    expect(check("containers", { workspace: workspace([], [el("s"), ext]) })).toEqual(failing(1, "1 system without containers: S.", ["s"]));
    expect(check("containers", { workspace: workspace([], [el("a"), el("b"), el("c"), el("d"), el("e")]) })).toEqual(
      failing(5, "5 systems without containers: A, B, C and 2 more.", ["a", "b", "c", "d", "e"]),
    );
  });

  it("descriptions: every object has one; white space is none", () => {
    const d = { description: "Does a thing." };
    expect(check("descriptions", { workspace: workspace([el("u", d)], [el("s", d)]) })).toEqual(passing("Every object has a description."));
    expect(check("descriptions")).toEqual(passing("Every object has a description."));
    expect(check("descriptions", { workspace: workspace([el("u", { description: "  " })], [el("s", d)]) })).toEqual(failing(1, "1 object without a description: U.", ["u"]));
    const four = workspace([el("u")], [el("s", { containers: [el("c", { components: [el("k")] })] })]);
    expect(check("descriptions", { workspace: four })).toEqual(failing(4, "4 objects without a description: U, S, C and 1 more.", ["u", "s", "c", "k"]));
  });

  it("sends at most MAX_IDS ids, with the full count", () => {
    const ids = Array.from({ length: MAX_IDS + 3 }, (_, n) => `p${n}`);
    expect(MAX_IDS).toBe(50);
    expect(check("descriptions", { workspace: workspace(ids.map((id) => el(id))) })).toEqual(failing(53, "53 objects without a description: P0, P1, P2 and 50 more.", ids.slice(0, 50)));
  });

  it("technology: every container and component has one", () => {
    const t = { technology: "Go" };
    expect(check("technology", { workspace: workspace([el("u")], [el("s", { containers: [el("c", { ...t, components: [el("k", t)] })] })]) })).toEqual(
      passing("Every container and component has a technology."),
    );
    expect(check("technology", { workspace: workspace([], [el("s", { containers: [el("c", { technology: " " })] })]) })).toEqual(
      failing(1, "1 container or component without a technology: C.", ["c"]),
    );
    const four = workspace([], [el("s", { containers: [el("c", { components: [el("k"), el("l"), el("m")] })] })]);
    expect(check("technology", { workspace: four })).toEqual(failing(4, "4 containers and components without a technology: C, K, L and 1 more.", ["c", "k", "l", "m"]));
  });

  it("technology: the containers and components of an external system count too", () => {
    const ws = workspace([], [el("x", { location: "External", containers: [el("c", { components: [el("k")] })] })]);
    expect(check("technology", { workspace: ws })).toEqual(failing(2, "2 containers and components without a technology: C, K.", ["c", "k"]));
  });

  it("labels: every line says what flows", () => {
    const people = (rels: Obj[]) => workspace([el("u", { relationships: rels }), el("v")]);
    expect(check("labels", { workspace: people([rel("u", "v", "Reads orders")]) })).toEqual(passing("Every line says what flows."));
    expect(check("labels")).toEqual(passing("Every line says what flows."));
    for (const label of [undefined, "", "uses", " Uses ", "USES"]) {
      expect(check("labels", { workspace: people([rel("u", "v", label)]) }), JSON.stringify(label)).toEqual(failing(1, '1 line with no label or "Uses": U → V.', ["u--v"]));
    }
    const four = people([rel("u", "v", "", "r1"), rel("u", "v", "uses", "r2"), rel("u", "gone", "Uses", "r3"), rel("u", "u", " ", "r4")]);
    expect(check("labels", { workspace: four })).toEqual(failing(4, '4 lines with no label or "Uses": U → V, U → V, U → gone and 1 more.', ["r1", "r2", "r3", "r4"]));
  });

  it('labels: "Uses 2", as dp names a second line, says nothing either', () => {
    // The owner decided it counts as no label: the one result that Wave 8 changed.
    const ws = workspace([el("u", { relationships: [rel("u", "v", "Uses 2")] }), el("v")]);
    expect(check("labels", { workspace: ws })).toEqual(failing(1, '1 line with no label or "Uses": U → V.', ["u--v"]));
  });

  it("code-paths: every container and component of yours is mapped to code", () => {
    expect(check("code-paths", { workspace: workspace([], [el("s", { containers: [el("c", { ...mapped, components: [el("k", mapped)] })] })]) })).toEqual(
      passing("Every container and component of yours is mapped to code."),
    );
    expect(check("code-paths", { workspace: workspace([], [el("s", { containers: [el("c", { properties: { "dp.code.paths": "[]" } })] })]) })).toEqual(
      failing(1, "1 container or component not mapped to code: C.", ["c"]),
    );
    const four = workspace([], [el("s", { containers: [el("c", { components: [el("k"), el("l"), el("m")] })] })]);
    expect(check("code-paths", { workspace: four })).toEqual(failing(4, "4 containers and components not mapped to code: C, K, L and 1 more.", ["c", "k", "l", "m"]));
  });

  it("code-paths: the containers and components of an external system are left out", () => {
    const ws = workspace([], [el("x", { location: "External", containers: [el("c", { components: [el("k")] })] })]);
    expect(check("code-paths", { workspace: ws })).toEqual(passing("Every container and component of yours is mapped to code."));
  });
});

describe("decisions, flows and model errors", () => {
  it("decisions: at least one record, readable or not", () => {
    expect(check("decisions", { decisions: [goodDecision] })).toEqual(passing("1 decision record."));
    expect(check("decisions", { decisions: [goodDecision, parseDecision("bad.md", "x")] })).toEqual(passing("2 decision records."));
    expect(check("decisions")).toEqual(failing(1, "No decision record yet."));
  });

  it("flows: at least one dynamic view", () => {
    const flow = (key: string) => ({ key, relationships: [] });
    expect(check("flows", { workspace: workspace([], [], { dynamicViews: [flow("a")] }) })).toEqual(passing("1 flow."));
    expect(check("flows", { workspace: workspace([], [], { dynamicViews: [flow("a"), flow("b")] }) })).toEqual(passing("2 flows."));
    expect(check("flows")).toEqual(failing(1, "No flow yet."));
  });

  it("model-errors: passes on a clean model, else names the count and the first problem", () => {
    expect(check("model-errors", { workspace: workspace([el("u")]) })).toEqual(passing("dp finds no problem in the model."));
    const one = workspace([el("u"), el("v", { name: "U" })]);
    expect(check("model-errors", { workspace: one })).toEqual(failing(1, '1 problem. First: A person or software system named "U" already exists.'));
    const two = [goodDecision, goodDecision];
    expect(check("model-errors", { workspace: one, decisions: two })).toEqual(failing(2, '2 problems. First: A person or software system named "U" already exists.'));
  });

  it("model-errors: a decision file dp cannot read is a problem", () => {
    expect(check("model-errors", { decisions: [parseDecision("bad.md", "x")] })).toEqual(
      failing(1, '1 problem. First: Decision file "bad.md" cannot be read: the file name must look like 0007-short-title.md.'),
    );
  });
});

describe("a model in which two objects share an ID", () => {
  it("gives every rule's result", () => {
    const ws = workspace([el("u"), el("u", { name: "Other" })], [], { dynamicViews: [{ key: "a", relationships: [] }] });
    const duplicate = failing(1, "The model has two objects with the same ID; fix that first.");
    const root = project({ "evidence.json": evidence([sourceFile("a/1.ts")]) });
    expect(checkRules(CHECKLIST_RULES, env({ workspace: ws, decisions: [goodDecision], root }))).toEqual({
      people: duplicate,
      containers: duplicate,
      descriptions: duplicate,
      technology: duplicate,
      labels: duplicate,
      "code-paths": duplicate,
      decisions: passing("1 decision record."),
      // There is a flow, but listing flows needs the index, so it counts as none.
      flows: failing(1, "No flow yet."),
      "model-errors": failing(1, '1 problem. First: Two elements share the ID "u".'),
      intake: failing(5, "Not answered yet: “System name”, “What is it for?”, “Who are the diagrams for?”, “Who owns what”, “Where it runs”."),
      scan: passing("The code was scanned."),
      "level-c1": failing(1, "The system context (C1) is not marked final yet (Import code page)."),
      "level-c2": failing(1, "The containers (C2) are not marked final yet (Import code page)."),
      "level-c3": failing(1, "The components (C3) are not marked final yet (Import code page)."),
      review: passing("No unverified import item waits."),
      unmapped: passing("No source file is left outside the components."),
    });
  });

  it("only asks for the rules given, each once", () => {
    expect(checkRules(["people", "people"], env())).toEqual({ people: failing(1, "No person in the model yet.") });
    expect(checkRules([], env())).toEqual({});
  });
});

describe("import rules", () => {
  const answered = { system: { name: "Shop", purpose: "Sells." }, audience: "Developers", ownership: "One team", runtime: "A server" };

  it("intake: passes when the five questions are answered, else names what is not", () => {
    expect(check("intake", { root: project({ "intake.json": answered }) })).toEqual(passing("The intake is answered."));
    expect(check("intake", { root: project({}) })).toEqual(failing(5, "Not answered yet: “System name”, “What is it for?”, “Who are the diagrams for?”, “Who owns what”, “Where it runs”."));
    expect(check("intake", { root: project({ "intake.json": { ...answered, runtime: "" } }) })).toEqual(failing(1, "Not answered yet: “Where it runs”."));
  });

  it("intake: a file with problems names how many and the first", () => {
    expect(check("intake", { root: project({ "intake.json": "nonsense" }) })).toEqual(failing(1, "The intake has problems: intake.json is not valid JSON"));
    expect(check("intake", { root: project({ "intake.json": { runtime: 1, audience: 2 } }) })).toEqual(failing(2, "The intake has problems: “Who are the diagrams for?” must be text"));
  });

  it("scan: passes with a scan, fails with none or with one dp cannot read", () => {
    expect(check("scan", { root: project({ "evidence.json": evidence() }) })).toEqual(passing("The code was scanned."));
    expect(check("scan", { root: project({}) })).toEqual(failing(1, "The code has not been scanned yet."));
    // A damaged file is taken for no scan.
    expect(check("scan", { root: project({ "evidence.json": "nonsense" }) })).toEqual(failing(1, "The code has not been scanned yet."));
  });

  it("scan and unmapped: an error while reading the scan is named", () => {
    scanThrows.message = "boom";
    expect(check("scan")).toEqual(failing(1, "The scan cannot be read: boom"));
    expect(check("unmapped")).toEqual(failing(1, "The scan cannot be read: boom"));
  });

  it.each([
    ["c1", "The system context (C1) is"],
    ["c2", "The containers (C2) are"],
    ["c3", "The components (C3) are"],
  ] as const)("level-%s: passes once the level is marked final", (level, what) => {
    const rule = `level-${level}` as const;
    expect(check(rule, { root: project({ "levels.json": { [level]: true } }) })).toEqual(passing(`${what} marked final.`));
    expect(check(rule, { root: project({ "levels.json": { [level]: false } }) })).toEqual(failing(1, `${what} not marked final yet (Import code page).`));
    expect(check(rule, { root: project({ "levels.json": "nonsense" }) })).toEqual(failing(1, "The import state cannot be read: levels.json is not valid JSON."));
    expect(check(rule, { root: project({ "ignore.json": [] }) })).toEqual(failing(1, 'The import state cannot be read: ignore.json must look like {"ignore": ["path", ...]}.'));
  });

  const item = (level: string, decision: string) => ({ kind: "object", name: "A", pointer: "/objects/0", level, checks: [], decision });
  const review = (items: Record<string, unknown>) => ({ schemaVersion: 1, items });

  it("review: counts the pending unverified items over the drafts that hold one", () => {
    const root = project({
      "reviews/one.json": review({ "object:a": item("unverified", "pending"), "object:b": item("unverified", "pending"), "object:c": item("verified", "pending") }),
      "reviews/two.json": review({ "object:d": item("unverified", "pending"), "object:e": item("unverified", "accepted") }),
      "reviews/done.json": review({ "object:f": item("partly", "pending"), "object:g": item("unverified", "rejected") }),
      "reviews/broken.json": "nonsense",
    });
    expect(check("review", { root, draftIds: ["one", "two", "done", "broken", "none"] })).toEqual(failing(3, "3 unverified items wait in 2 import drafts."));
    expect(check("review", { root, draftIds: ["done", "broken", "none"] })).toEqual(passing("No unverified import item waits."));
    // Only the drafts there are count.
    expect(check("review", { root })).toEqual(passing("No unverified import item waits."));
    const single = project({ "reviews/one.json": review({ "object:a": item("unverified", "pending") }) });
    expect(check("review", { root: single, draftIds: ["one"] })).toEqual(failing(1, "1 unverified item wait in 1 import draft."));
  });

  it("unmapped: passes when every source file belongs to a component, and when there is no scan", () => {
    const root = project({ "evidence.json": evidence([sourceFile("a/x.ts")]) });
    const ws = workspace([], [el("s", { containers: [el("a", { properties: { "dp.code.paths": '["a"]' }, components: [el("k", { properties: { "dp.code.paths": '["a/x.ts"]' } })] })] })]);
    expect(check("scan", { root })).toEqual(passing("The code was scanned."));
    expect(check("unmapped", { root, workspace: ws })).toEqual(passing("No source file is left outside the components."));
    expect(check("unmapped", { root: project({}), workspace: containers("a") })).toEqual(passing("No source file is left outside the components."));
  });

  it("unmapped: passes when the import stops above the components, although files are loose", () => {
    const root = project({ "evidence.json": evidence([sourceFile("a/1.ts")]), "intake.json": { depth: "c2" } });
    expect(check("unmapped", { root, workspace: containers("a") })).toEqual(passing("No source file is left outside the components."));
  });

  it("unmapped: counts the containers with loose files and shows the first one's line, with no ids", () => {
    const root = project({ "evidence.json": evidence(["a/1.ts", "a/2.ts", "a/3.ts", "a/4.ts", "b/1.ts"].map(sourceFile)) });
    expect(check("unmapped", { root, workspace: containers("a") })).toEqual(failing(1, 'Container "A" has 4 source files that no component maps (unmapped code): a/1.ts, a/2.ts, a/3.ts, ....'));
    expect(check("unmapped", { root, workspace: containers("b", "a") })).toEqual(failing(2, 'Container "B" has 1 source file that no component maps (unmapped code): b/1.ts.'));
  });
});

describe("coverage", () => {
  it("every rule in CHECKLIST_RULES has a case above", () => {
    // Filled by `check`, one rule at a time: the case that runs every rule at once does not count.
    expect([...covered].sort()).toEqual([...CHECKLIST_RULES].sort());
  });
});
