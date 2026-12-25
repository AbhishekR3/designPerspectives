/** The rules of the preset "Structure" and the number of services of a system (Wave 8b, MOD-20): what each one finds, its near misses, its limits, what it says it could not check, and its acknowledgements; loops also held against a second, simple calculation over models at random from a seed. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { parseDecision } from "../../src/core/decisions.js";
import { computeFindings, type ComputedFindings } from "../../src/core/findingChecks.js";
import { checkLines, SHARED_ID } from "../../src/core/findings.js";
import { modelMetrics } from "../../src/core/metrics.js";
import { ARCH_KEY, buildIndex, createElement, createRelationship, TAG_PREFIX, updateElement, type Index } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { readRules } from "../../src/core/rules/settings.js";
import { stableJson } from "../../src/core/util.js";
import { toWorkspace, type Workspace } from "../../src/core/workspace.js";
import { PRESETS, type RuleId, type RulesSettings } from "../../src/shared/rules.js";
import type { Decision, DecisionStatus, Finding, FindingsResponse, MetricRow, TagGroup } from "../../src/shared/types.js";
import { acknowledge, check, DAY } from "./findingsFixture.js";
import { client, ok, tmpDir } from "./helpers.js";

// ------------------------------------------------------------------ models

type Obj = Record<string, unknown>;
/** An element named like its ID in capitals, unless `more` says otherwise. */
const el = (id: string, more: Obj = {}): Obj => ({ id, name: id.toUpperCase(), ...more });
/** One with a symbol, as "Type" on the page stores it. */
const symbol = (id: string, type: string, more: Obj = {}): Obj => el(id, { ...more, properties: { [ARCH_KEY]: type } });
/** One with a value of the tag group "Layer". */
const layer = (id: string, value: string, more: Obj = {}): Obj => el(id, { ...more, properties: { [`${TAG_PREFIX}Layer`]: value } });
/** `n` elements: "x1", "x2", ... */
const many = (n: number, prefix: string, make: (id: string) => Obj = el): Obj[] => Array.from({ length: n }, (_, i) => make(`${prefix}${i + 1}`));
/** A system with these containers. */
const system = (id: string, ...containers: Obj[]): Obj => el(id, { containers });
const outside = (id: string, more: Obj = {}): Obj => el(id, { location: "External", ...more });

/** Systems, people and lines: "api>db" is a line from api to db with the ID "api--db"; the second between the same two is "api--db-2". */
function model(systems: Obj[], lines: readonly string[] = [], people: Obj[] = []): Workspace {
  const seen = new Map<string, number>();
  const made = lines.map((text) => {
    const [sourceId = "", destinationId = ""] = text.split(">");
    const n = (seen.get(text) ?? 0) + 1;
    seen.set(text, n);
    return { id: `${sourceId}--${destinationId}${n === 1 ? "" : `-${n}`}`, sourceId, destinationId, description: "Calls", technology: "HTTPS" };
  });
  const withLines = (e: Obj): Obj => ({
    ...e,
    relationships: made.filter((l) => l.sourceId === e.id),
    ...(e.containers ? { containers: (e.containers as Obj[]).map(withLines) } : {}),
    ...(e.components ? { components: (e.components as Obj[]).map(withLines) } : {}),
  });
  return toWorkspace({ name: "Structure", model: { people: people.map(withLines), softwareSystems: systems.map(withLines) }, views: {} });
}

const decision = (n: number, status: string, affects: readonly string[], more: string[] = []): Decision =>
  parseDecision(`000${n}-choice-${n}.md`, ["---", `status: ${status}`, "kind: choice", "date: 2026-12-01", `affects: [${affects.join(", ")}]`, ...more, "---", "", `# Choice ${n}`, ""].join("\n"));

// ------------------------------------------------------------------ one run

interface Options {
  presets?: string[];
  overrides?: RulesSettings["overrides"];
  tagGroups?: TagGroup[];
  decisions?: Decision[];
  noDecisions?: string;
  decisionsDir?: string;
}

const NOT_HERE = { problem: "Not looked at here." };

/** All checks on the model, as `dp check` and the Findings page run them, with the presets of this file's rules on. */
function run(ws: Workspace, { presets = ["structure", "microservices"], overrides = {}, tagGroups = [], decisions = [], ...more }: Options = {}): ComputedFindings {
  let index: Index | null = null;
  try {
    index = buildIndex(ws);
  } catch {
    /* two objects share an ID */
  }
  return computeFindings({
    workspace: ws,
    index,
    decisions,
    rules: { presets, overrides },
    tagGroups,
    characteristics: [],
    code: NOT_HERE,
    scan: NOT_HERE,
    attachments: NOT_HERE,
    checklist: NOT_HERE,
    ...more,
  });
}
const of = (r: ComputedFindings, rule: RuleId): Finding[] => r.items.map((i) => i.finding).filter((f) => f.rule === rule);
const targetId = (f: Finding): string => (f.target.type === "project" ? "project" : f.target.id);
const targets = (r: ComputedFindings, rule: RuleId): string[] => of(r, rule).map(targetId);
const titles = (r: ComputedFindings, rule: RuleId): string[] => of(r, rule).map((f) => f.title);
/** What dp says it did not check of the rule. */
const unchecked = (r: ComputedFindings, rule: RuleId): string[] => r.notChecked.filter((n) => n.rules.includes(rule)).map((n) => n.reason);
/** The elements a finding shows, in its order. */
const shown = (f: Finding | undefined): string[] => (f?.evidence ?? []).flatMap((e) => (e.element === undefined ? [] : [e.element]));
const limit = (rule: RuleId, params: Record<string, number | string | string[]>): RulesSettings["overrides"] => ({ [rule]: { params } });

// ------------------------------------------------------------------ the presets

/** A model in which each of the rules finds something, with the options of `EACH_OPTIONS`. */
const eachModel = (): Workspace =>
  model(
    [
      system("shop", symbol("page", "web"), layer("rows", "Data", { name: "Rows Manager" }), layer("top", "Screen")),
      system("store", symbol("db", "database"), symbol("s1", "service"), symbol("s2", "service")),
      system("hubs", el("a"), el("b"), el("hub"), el("c"), el("d")),
    ],
    ["page>db", "rows>top", "top>rows", "a>hub", "b>hub", "hub>c", "hub>d"],
  );
const LAYERS: TagGroup[] = [{ name: "Layer", values: ["Screen", "Logic", "Data"].map((name) => ({ name, color: "#888888" })) }];
const LAYERS_ON = limit("structure/layers", { group: "Layer" });
const EACH_OPTIONS: Options = {
  tagGroups: LAYERS,
  decisions: [decision(1, "accepted", ["page"])],
  overrides: {
    ...LAYERS_ON,
    ...limit("structure/many-dependents", { from: 2 }),
    ...limit("structure/many-dependencies", { from: 2 }),
    ...limit("structure/god-component", { dependents: 2, dependencies: 2 }),
    ...limit("structure/too-many-services", { from: 2 }),
  },
};
const STRUCTURE = PRESETS.structure.rules;
const NEW: readonly RuleId[] = [...STRUCTURE, "structure/too-many-services"];

describe("the presets", () => {
  const ruled = (r: ComputedFindings): string[] => NEW.filter((rule) => of(r, rule).length > 0);
  const said = (r: ComputedFindings): string[] => NEW.filter((rule) => unchecked(r, rule).length > 0);

  it("with no rules block none of these rules finds or says anything", () => {
    const { presets, overrides } = readRules({});
    const r = run(eachModel(), { ...EACH_OPTIONS, presets, overrides });
    expect([ruled(r), said(r)]).toEqual([[], []]);
    const limits = run(eachModel(), { ...EACH_OPTIONS, presets });
    expect([ruled(limits), said(limits)]).toEqual([[], []]); // a limit alone switches nothing on
  });

  it('"Structure" reaches its eight rules, and "Microservices" the number of services', () => {
    expect(ruled(run(eachModel(), { ...EACH_OPTIONS, presets: ["structure"] }))).toEqual([...STRUCTURE]);
    expect(ruled(run(eachModel(), { ...EACH_OPTIONS, presets: ["microservices"] }))).toEqual(["structure/too-many-services"]);
  });

  it("a rule is switched on alone, and off while its preset is on", () => {
    const alone = run(eachModel(), { ...EACH_OPTIONS, presets: [], overrides: { "structure/cycle": { off: false } } });
    expect(ruled(alone)).toEqual(["structure/cycle"]);
    const without = run(eachModel(), { ...EACH_OPTIONS, presets: ["structure"], overrides: { ...EACH_OPTIONS.overrides, "structure/cycle": { off: true } } });
    expect(ruled(without)).toEqual(STRUCTURE.filter((rule) => rule !== "structure/cycle"));
  });

  it("two objects that share an ID: nothing is found, and each rule says it was not checked", () => {
    const r = run(model([system("shop", symbol("api", "web"), symbol("api", "database"))], ["api>api"]), EACH_OPTIONS);
    for (const rule of NEW) expect([of(r, rule), unchecked(r, rule)], rule).toEqual([[], [SHARED_ID]]);
  });
});

// ------------------------------------------------------------------ loops

const CYCLE = "structure/cycle";
type LoopLevel = "component" | "container" | "system";
/** The ID of the finding about the loop of this level whose first box is `id`. */
const loopId = (id: string, level: LoopLevel): string => findingId(CYCLE, { type: "element", id }, [level]);
const ids = (r: ComputedFindings, rule: RuleId): string[] => of(r, rule).map((f) => f.id);

describe("loops of dependencies", () => {
  const shop = (...more: Obj[]): Obj => system("shop", el("web", { components: [el("page")] }), el("api", { components: [el("cart"), el("price")] }), el("db", { components: [el("rows")] }), ...more);

  it("a loop is one finding, about its first box in the order of the model", () => {
    const r = run(model([shop()], ["db>web", "api>db", "web>api", "web>api"]));
    expect(of(r, CYCLE)).toMatchObject([
      {
        id: loopId("web", "container"),
        target: { type: "element", id: "web" },
        severity: "warning",
        class: "computed",
        title: "The lines go round in a loop: WEB → API → DB → WEB",
      },
    ]);
    expect(of(r, CYCLE)[0]!.evidence).toEqual([
      { element: "web", fact: "has 2 lines to the next one" },
      { element: "api", fact: "has 1 line to the next one" },
      { element: "db", fact: "has 1 line to the first one" },
    ]);
    expect(unchecked(r, CYCLE)).toEqual([]);
    expect(checkLines(r.items, "warning").filter((l) => l.includes("loop"))).toEqual(["1 loop of dependencies: WEB → API → DB → WEB."]);
  });

  it("lines that never come back are none, however many ways there are", () => {
    expect(targets(run(model([shop()], ["web>api", "api>db", "web>db", "web>api", "page>cart", "cart>rows", "price>rows"])), CYCLE)).toEqual([]);
  });

  it("a loop of components is told at their level only, not again for the containers they are in", () => {
    const r = run(model([shop()], ["cart>rows", "rows>cart"]));
    expect(titles(r, CYCLE)).toEqual(["The lines go round in a loop: CART → ROWS → CART"]);
    expect(ids(r, CYCLE)).toEqual([loopId("cart", "component")]);
  });

  it("components of one container make a loop too", () => {
    expect(targets(run(model([shop()], ["price>cart", "cart>price"])), CYCLE)).toEqual(["cart"]);
  });

  it("lines of components that close only between the containers are a loop of the containers", () => {
    const r = run(model([shop()], ["cart>rows", "rows>price"]));
    expect(titles(r, CYCLE)).toEqual(["The lines go round in a loop: API → DB → API"]);
    expect(ids(r, CYCLE)).toEqual([loopId("api", "container")]);
    expect(of(r, CYCLE)[0]!.detail).toContain("A line of a component counts for its container here.");
  });

  it("a loop through containers of two systems is one finding, not one per diagram that draws it, nor one more for the systems", () => {
    const bank = system("bank", el("gate", { components: [el("lock")] }));
    expect(ids(run(model([shop(), bank], ["api>gate", "gate>api"])), CYCLE)).toEqual([loopId("api", "container")]);
    expect(ids(run(model([shop(), bank], ["cart>lock", "lock>cart"])), CYCLE)).toEqual([loopId("cart", "component")]);
  });

  it("a loop of containers is left out only when one loop of components goes through all of them", () => {
    const all = run(model([shop()], ["page>cart", "cart>rows", "rows>page"]));
    expect(targets(all, CYCLE)).toEqual(["page"]);
    // Two loops of components, each through two of the three containers: neither tells of the loop of all three.
    const parts = run(model([shop()], ["page>cart", "cart>page", "price>rows", "rows>price"]));
    expect(targets(parts, CYCLE).sort()).toEqual(["page", "price", "web"]);
    // The loop of components leaves the third container out.
    const third = run(model([shop()], ["cart>rows", "rows>cart", "web>api", "api>web"]));
    expect(targets(third, CYCLE).sort()).toEqual(["cart", "web"]);
    expect(shown(of(third, CYCLE).find((f) => targetId(f) === "web")).sort()).toEqual(["api", "db", "web"]);
  });

  it("an acknowledgement of one loop never covers another that starts at the same box, also once the first one is gone", () => {
    // api ↔ rows, a component of db, is one loop; the containers api, db and mq are the other, and close without the first one too.
    const rest = ["cart>rows", "rows>price", "db>mq", "mq>db"];
    const both = (): Workspace => model([shop(el("mq"))], ["api>rows", "rows>api", ...rest]);
    const mended = (): Workspace => model([shop(el("mq"))], rest);
    const [detailed, coarse] = [loopId("api", "component"), loopId("api", "container")];
    expect(ids(run(both()), CYCLE)).toEqual([detailed, coarse]);
    expect(ids(run(mended()), CYCLE)).toEqual([coarse]);

    /** Each loop with whether it is silent, and what is stale, once this one is acknowledged. */
    const after = (ws: Workspace, finding: string): { silent: [string, boolean][]; stale: string[] } => {
      acknowledgeFinding(ws, buildIndex(ws), { type: "element", id: "api" }, { finding, reason: "Known.", by: "Ann", date: DAY });
      const r = run(ws);
      return { silent: of(r, CYCLE).map((f) => [f.id, f.acknowledged !== undefined]), stale: r.stale.map((a) => a.finding) };
    };
    expect(after(both(), detailed)).toEqual({ silent: [[detailed, true], [coarse, false]], stale: [] }); // prettier-ignore
    expect(after(both(), coarse)).toEqual({ silent: [[detailed, false], [coarse, true]], stale: [] }); // prettier-ignore
    // The first loop is mended: its acknowledgement is stale and covers nothing, that of the other stays where it is.
    expect(after(mended(), detailed)).toEqual({ silent: [[coarse, false]], stale: [detailed] });
    expect(after(mended(), coarse)).toEqual({ silent: [[coarse, true]], stale: [] });
  });

  it("loops with a box in common are one finding with all of their boxes, and loops apart are one each", () => {
    const joined = of(run(model([shop()], ["web>api", "api>web", "api>db", "db>api"])), CYCLE);
    expect(joined.map((f) => f.title)).toEqual(["3 boxes depend on each other in loops, for example WEB → API → WEB"]);
    expect(shown(joined[0])).toEqual(["web", "api", "db"]);
    const apart = run(model([shop(el("mq"))], ["mq>db", "db>mq", "web>api", "api>web"]));
    expect(targets(apart, CYCLE)).toEqual(["web", "db"]);
  });

  it("software systems drawn without containers are in loops of each level, by what else is in them", () => {
    const systems = [shop(), outside("bank"), outside("mail")];
    expect(ids(run(model(systems, ["mail>bank", "bank>mail"])), CYCLE)).toEqual([loopId("bank", "system")]);
    expect(ids(run(model(systems, ["mail>api", "api>mail"])), CYCLE)).toEqual([loopId("api", "container")]);
    expect(ids(run(model(systems, ["mail>cart", "cart>mail"])), CYCLE)).toEqual([loopId("cart", "component")]);
  });

  /** A second system with two containers, beside the shop. */
  const bank = system("bank", el("gate"), el("ledger"));

  it("two systems with containers whose lines close only between the systems are a loop of the systems", () => {
    const r = run(model([shop(), bank], ["api>gate", "ledger>web", "cart>ledger"]));
    expect(of(r, CYCLE)).toMatchObject([{ id: loopId("shop", "system"), target: { type: "element", id: "shop" }, severity: "warning", title: "The lines go round in a loop: SHOP → BANK → SHOP" }]);
    expect(of(r, CYCLE)[0]!.evidence).toEqual([
      { element: "shop", fact: "has 2 lines to the next one" },
      { element: "bank", fact: "has 1 line to the first one" },
    ]);
    expect(of(r, CYCLE)[0]!.detail).toContain("A line of a part counts for its system here.");
    expect(unchecked(r, CYCLE)).toEqual([]);
  });

  it("the same loop is found, as the same finding, when its lines are drawn at the whole systems", () => {
    for (const lines of [
      ["shop>bank", "bank>shop"],
      ["api>bank", "gate>api"],
      ["shop>gate", "bank>web"],
    ]) {
      const r = run(model([shop(), bank], lines));
      expect([ids(r, CYCLE), unchecked(r, CYCLE)], lines.join(" ")).toEqual([[loopId("shop", "system")], []]);
    }
  });

  it("no loop of systems: lines one way only, a loop within one system, and one that a loop of containers already tells", () => {
    expect(ids(run(model([shop(), bank], ["api>gate", "web>ledger", "shop>bank", "gate>ledger"])), CYCLE)).toEqual([]);
    expect(ids(run(model([shop(), bank], ["api>web", "web>api", "api>gate"])), CYCLE)).toEqual([loopId("web", "container")]);
    expect(ids(run(model([shop(), bank], ["api>gate", "gate>api", "shop>bank", "ledger>web"])), CYCLE)).toEqual([loopId("api", "container")]);
    // A third system in the loop: the one of containers does not go through it.
    const third = run(model([shop(), bank, system("post", el("van"))], ["api>gate", "gate>api", "ledger>van", "van>web"]));
    expect(ids(third, CYCLE)).toEqual([loopId("api", "container"), loopId("shop", "system")]);
    expect(shown(of(third, CYCLE)[1])).toEqual(["shop", "bank", "post"]);
  });

  it("no loop goes through a person", () => {
    const people = [el("ana"), el("ben")];
    for (const lines of [
      ["ana>api", "api>ana"],
      ["api>ana", "ana>db", "db>api"],
      ["cart>ana", "ana>rows", "rows>cart"],
      ["ana>ben", "ben>ana"],
      ["shop>ana", "ana>bank", "bank>shop"],
      ["api>ana", "ana>gate", "ledger>web"],
    ])
      expect(targets(run(model([shop(), bank], lines, people)), CYCLE), lines.join(" ")).toEqual([]);
    expect(shown(of(run(model([shop()], ["api>db", "db>api", "api>ana", "ana>db"], people)), CYCLE)[0])).toEqual(["api", "db"]);
  });

  it("a line between a box and what it is inside of closes none; a line from a box to itself, which only a file edited by hand has, is one", () => {
    expect(targets(run(model([shop()], ["cart>api", "api>cart"])), CYCLE)).toEqual([]);
    expect(titles(run(model([shop()], ["api>api"])), CYCLE)).toEqual(['"API" has a line to itself']);
    expect(titles(run(model([shop()], ["cart>cart"])), CYCLE)).toEqual(['"CART" has a line to itself']);
    expect(titles(run(model([shop()], ["shop>shop"])), CYCLE)).toEqual(['"SHOP" has a line to itself']);
  });

  // ---- a second calculation

  /** Random numbers from a seed, the same on every computer (mulberry32). */
  function dice(seed: number): (n: number) => number {
    let a = seed;
    return (n) => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
    };
  }
  /** Two systems with two containers each, two systems drawn without any, and a person: what each box is in, in the order of the model. */
  const INSIDE: Record<string, string> = { own: "", a: "own", a1: "a", a2: "a", b: "own", b1: "b", b2: "b", other: "", c: "other", c1: "c", c2: "c", d: "other", mail: "", bank: "" };
  const PARTS = Object.keys(INSIDE);
  const part = (id: string): Obj => el(id, { components: [el(`${id}1`), el(`${id}2`)] });
  const randomModel = (lines: string[]): Workspace => model([system("own", part("a"), part("b")), system("other", part("c"), el("d")), outside("mail"), outside("bank")], lines, [el("ana")]);
  /** A box with all it is in, itself first: ["a1", "a", "own"]. */
  const chain = (id: string): string[] => (id ? [id, ...chain(INSIDE[id] ?? "")] : []);
  /** Whether it is a component, a container or a system. */
  const LEVELS: LoopLevel[] = ["component", "container", "system"];
  const levelOf = (id: string): LoopLevel => LEVELS[3 - chain(id).length]!;
  /**
   * What a box counts as at each level, "" for nothing: itself, whatever it is; its container, or the system that is drawn without
   * one; its system. A whole system that has containers is none of them, so it is in no loop between containers.
   */
  const countsAs: Record<LoopLevel, (id: string) => string> = {
    component: (id) => id,
    container: (id) => (levelOf(id) === "system" ? (id === "own" || id === "other" ? "" : id) : chain(id).at(-2)!),
    system: (id) => chain(id).at(-1)!,
  };

  /** Groups of boxes that each get to every other one, by trying every way: slow and simple. */
  function loopsOf(edges: [string, string][]): string[][] {
    const reach = new Set(edges.map(([a, b]) => `${a}>${b}`));
    for (const via of PARTS) for (const a of PARTS) if (reach.has(`${a}>${via}`)) for (const b of PARTS) if (reach.has(`${via}>${b}`)) reach.add(`${a}>${b}`);
    const groups = PARTS.map((a) => PARTS.filter((b) => a === b || (reach.has(`${a}>${b}`) && reach.has(`${b}>${a}`))));
    return groups.filter((g, i) => g.length > 1 && g[0] === PARTS[i]);
  }

  /** The loops as they are to be told: at each level those with a box of that level in them, less the ones that one loop of a more detailed level goes through. */
  function expectedLoops(edges: [string, string][]): { level: LoopLevel; members: string[]; told: boolean }[] {
    const all: { level: LoopLevel; members: string[]; told: boolean }[] = [];
    for (const level of LEVELS) {
      const at = countsAs[level];
      const lifted = edges.map(([a, b]): [string, string] => [at(a), at(b)]).filter(([a, b]) => a && b && a !== b);
      const detailed = all.map((l) => l.members);
      for (const members of loopsOf(lifted).filter((g) => g.some((id) => levelOf(id) === level)))
        all.push({ level, members, told: !detailed.some((d) => members.every((id) => d.some((x) => chain(x).includes(id)))) });
    }
    return all;
  }

  it("600 models at random: each loop once, at the most detailed level where it closes, about its first box", () => {
    const next = dice(20261224);
    const count = { component: 0, container: 0, system: 0, leftOut: 0, sameBox: 0 };
    for (let n = 0; n < 600; n++) {
      const boxes = [...PARTS, "ana"];
      const lines = Array.from({ length: 3 + next(12) }, () => [boxes[next(boxes.length)]!, boxes[next(boxes.length)]!] as [string, string]).filter(
        ([a, b]) => !chain(a).includes(b) && !chain(b).includes(a),
      );
      const all = expectedLoops(lines.filter((l) => !l.includes("ana")));
      const told = all.filter((l) => l.told);
      const names = lines.map((l) => l.join(">"));
      const r = run(randomModel(names));
      const found = of(r, CYCLE).map((f) => ({ id: f.id, about: targetId(f), boxes: shown(f).sort() }));
      expect(found, names.join(" ")).toEqual(told.map(({ level, members }) => ({ id: loopId(members[0]!, level), about: members[0], boxes: [...members].sort() })));
      expect(unchecked(r, CYCLE)).toEqual([]);
      for (const { level } of told) count[level]++;
      count.leftOut += all.length - told.length;
      count.sameBox += told.length - new Set(told.map((l) => l.members[0])).size;
    }
    // Each kind came up often enough to mean something.
    for (const [kind, times] of Object.entries(count)) expect(times, kind).toBeGreaterThan(kind === "sameBox" ? 0 : 50);
  });
});

// ------------------------------------------------------------------ layers

const LAYER = "structure/layers";

describe("lines against the layers", () => {
  const boxes = (): Obj[] => [system("shop", layer("web", "Screen", { components: [el("page"), layer("cache", "Data")] }), layer("api", "Logic"), layer("db", "Data", { components: [el("rows")] }))];
  const layered = (lines: string[], options: Options = {}): ComputedFindings => run(model(boxes(), lines), { tagGroups: LAYERS, overrides: LAYERS_ON, ...options });

  it("finds a line that goes up, by one layer or by more; not one down, along, or past a layer", () => {
    const r = layered(["db>web", "api>web", "web>api", "api>db", "web>db", "rows>db", "page>web"]);
    expect(targets(r, LAYER).sort()).toEqual(["api--web", "db--web"]);
    const f = of(r, LAYER).find((x) => targetId(x) === "db--web")!;
    expect(f).toMatchObject({
      id: findingId(LAYER, { type: "relationship", id: "db--web" }, []),
      severity: "warning",
      class: "computed",
      title: 'The line "DB → WEB" goes from "Data" up to "Screen"',
    });
    expect(shown(f)).toEqual(["db", "web"]);
    expect(unchecked(r, LAYER)).toEqual([]);
  });

  it("a box with no value takes the one of what it is inside of, its own one counts before that", () => {
    const r = layered(["rows>page", "cache>page", "page>rows", "page>cache"]);
    expect(targets(r, LAYER).sort()).toEqual(["cache--page", "rows--page"]);
    expect(of(r, LAYER).find((f) => targetId(f) === "rows--page")!.title).toBe('The line "ROWS → PAGE" goes from "Data" up to "Screen"');
    // From the system, over the container, to the component.
    const deep = model([layer("front", "Screen", { containers: [el("site", { components: [el("form")] })] }), layer("back", "Data", { containers: [el("store")] })], ["store>form", "form>store"]);
    expect(targets(run(deep, { tagGroups: LAYERS, overrides: LAYERS_ON }), LAYER)).toEqual(["store--form"]);
  });

  it("the order of the group's values decides, and which group is chosen", () => {
    const upsideDown: TagGroup[] = [{ name: "Layer", values: [...LAYERS[0]!.values].reverse() }];
    expect(targets(layered(["db>web", "web>db"], { tagGroups: upsideDown }), LAYER)).toEqual(["web--db"]);
    const other: TagGroup[] = [...LAYERS, { name: "Ring", values: LAYERS[0]!.values }];
    const r = layered(["db>web"], { tagGroups: other, overrides: limit(LAYER, { group: "Ring" }) });
    expect([targets(r, LAYER), unchecked(r, LAYER)]).toEqual([[], [expect.stringContaining('No box has a value of the tag group "Ring"')]]);
  });

  it("says that nothing was checked while no group is chosen, or when the chosen one is not in the model", () => {
    const none = layered(["db>web"], { overrides: {} });
    expect([targets(none, LAYER), unchecked(none, LAYER)]).toEqual([[], [expect.stringMatching(/^No tag group is chosen for the layers, so no line was checked/)]]);
    const gone = layered(["db>web"], { tagGroups: [] });
    expect([targets(gone, LAYER), unchecked(gone, LAYER)]).toEqual([[], [expect.stringMatching(/^The tag group of the layers, "Layer", is not one of this model, so no line was checked/)]]);
  });

  it("names the boxes without a layer that a line goes to or from, and still checks the other lines", () => {
    const systems = [...boxes(), system("tools", el("job"), layer("old", "Attic"), el("idle"))];
    const r = run(model(systems, ["db>web", "job>web", "db>old"]), { tagGroups: LAYERS, overrides: LAYERS_ON });
    expect(targets(r, LAYER)).toEqual(["db--web"]);
    // "Attic" is no value of the group. "IDLE" has no line, so there is nothing to check there.
    expect(unchecked(r, LAYER)).toEqual(['2 boxes have no layer in the tag group "Layer", so lines there were not checked: OLD, JOB.']);
  });

  it("asks no layer of people and of systems from outside", () => {
    const r = run(model([...boxes(), outside("mail")], ["ana>db", "web>ana", "mail>web", "db>mail"], [el("ana")]), { tagGroups: LAYERS, overrides: LAYERS_ON });
    expect([targets(r, LAYER), unchecked(r, LAYER)]).toEqual([[], []]);
  });

  /** The shop as a project, with the group "Layer", its rule on, and a line from the data up to the screen that somebody acknowledged. */
  async function project(): Promise<{ dir: string; c: ReturnType<typeof client>; id: string; found: () => Promise<FindingsResponse> }> {
    const dir = tmpDir();
    initProject(dir, { name: "Shop" });
    const c = client(dir);
    await ok(c.post("/api/tag-groups", { name: "Layer", values: LAYERS[0]!.values }));
    new Project(dir).edit((ws, sc) => {
      createElement(ws, { kind: "softwareSystem", name: "Shop" });
      for (const [name, value] of [
        ["Web", "Screen"],
        ["Db", "Data"],
      ] as const)
        updateElement(ws, sc, createElement(ws, { kind: "container", parentId: "shop", name }), { tags: { Layer: value } });
      createRelationship(ws, { sourceId: "db", destinationId: "web", description: "Tells" });
    });
    await ok(c.patch("/api/rules-settings", { presets: { structure: true }, overrides: LAYERS_ON }));
    const id = findingId(LAYER, { type: "relationship", id: "db--web" }, []);
    acknowledge(
      dir,
      check(dir).findings.filter((f) => f.id === id),
    );
    return { dir, c, id, found: () => ok(c.get("/api/findings")) };
  }
  const layersIn = (r: FindingsResponse): [string, boolean][] => r.findings.filter((f) => f.rule === LAYER).map((f) => [f.id, f.acknowledged !== undefined]);
  const saidIn = (r: FindingsResponse): string[] => r.notChecked.filter((n) => n.rules.includes(LAYER)).map((n) => n.reason);

  it("a renamed group, and a renamed value of it, keep the rule, the finding and its acknowledgement", async () => {
    const { c, id, found } = await project();
    expect(layersIn(await found())).toEqual([[id, true]]);
    const values = [{ name: "Shown", previousName: "Screen", color: "#888888" }, ...LAYERS[0]!.values.slice(1)];
    await ok(c.put("/api/tag-groups/Layer", { name: "Tier", values }));
    const after = await found();
    expect([layersIn(after), saidIn(after), after.stale]).toEqual([[[id, true]], [], []]);
    expect(after.findings.find((f) => f.id === id)!.title).toBe('The line "Db → Web" goes from "Data" up to "Shown"');
  });

  it("a deleted group: nothing is found and dp says so; the acknowledgement is not called stale", async () => {
    const { c, found } = await project();
    await ok(c.delete("/api/tag-groups/Layer"));
    const after = await found();
    expect([layersIn(after), after.stale]).toEqual([[], []]);
    expect(saidIn(after)).toEqual([expect.stringMatching(/^No tag group is chosen for the layers/)]);
  });

  it("a group taken out of the file by hand: dp names the one that is missing, and calls nothing stale", async () => {
    const { dir } = await project();
    const file = path.join(dir, "architecture", "designperspectives.json");
    fs.writeFileSync(file, stableJson({ ...(JSON.parse(fs.readFileSync(file, "utf-8")) as Obj), tagGroups: [] }));
    const after: FindingsResponse = await ok(client(dir).get("/api/findings"));
    expect([layersIn(after), after.stale]).toEqual([[], []]);
    expect(saidIn(after)).toEqual([expect.stringMatching(/^The tag group of the layers, "Layer", is not one of this model/)]);
  });
});

// ------------------------------------------------------------------ how many depend on a box, and on how many it depends

const INTO = "structure/many-dependents";
const OUT = "structure/many-dependencies";
const GOD = "structure/god-component";

describe("many lines at one box", () => {
  /** A hub that `ca` boxes have a line to, and that has a line to `ce` others: containers of one system. */
  const hub = (ca: number, ce: number): Workspace => {
    const lines = [...many(ca, "in").map((e) => `${e.id as string}>hub`), ...many(ce, "out").map((e) => `hub>${e.id as string}`)];
    return model([system("shop", el("hub"), ...many(ca, "in"), ...many(ce, "out"))], lines);
  };

  it("many depend on it from 10 on, and it depends on many from 10 on; a limit of the team counts in their place", () => {
    const r = run(hub(10, 0));
    expect(of(r, INTO)).toMatchObject([{ id: findingId(INTO, { type: "element", id: "hub" }, []), severity: "warning", class: "computed", title: '10 boxes depend on "HUB"' }]);
    expect(shown(of(r, INTO)[0])).toEqual(many(10, "in").map((e) => e.id));
    expect(of(r, INTO)[0]!.detail).toContain("the limit is 10");
    expect(targets(run(hub(9, 0)), INTO)).toEqual([]);

    const out = run(hub(0, 10));
    expect(of(out, OUT)).toMatchObject([{ id: findingId(OUT, { type: "element", id: "hub" }, []), severity: "warning", class: "computed", title: '"HUB" depends on 10 boxes' }]);
    expect(shown(of(out, OUT)[0])).toEqual(many(10, "out").map((e) => e.id));
    expect(targets(run(hub(0, 9)), OUT)).toEqual([]);

    for (const [rule, ws] of [
      [INTO, hub(3, 0)],
      [OUT, hub(0, 3)],
    ] as const) {
      expect(targets(run(ws, { overrides: limit(rule, { from: 3 }) }), rule), rule).toEqual(["hub"]);
      expect(targets(run(ws, { overrides: limit(rule, { from: 4 }) }), rule), rule).toEqual([]);
    }
  });

  it("a box in the middle needs both, from 5 on, each with a limit of its own", () => {
    const f = of(run(hub(5, 5)), GOD);
    expect(f).toMatchObject([{ id: findingId(GOD, { type: "element", id: "hub" }, []), severity: "warning", title: '5 boxes depend on "HUB", and it depends on 5' }]);
    expect(shown(f[0]).sort()).toEqual([...many(5, "in"), ...many(5, "out")].map((e) => e.id as string).sort());
    for (const [ca, ce] of [
      [4, 5],
      [5, 4],
      [12, 0],
      [0, 12],
    ] as const)
      expect(targets(run(hub(ca, ce)), GOD), `${ca} and ${ce}`).toEqual([]);
    const own = (dependents: number, dependencies: number): string[] => targets(run(hub(3, 2), { overrides: limit(GOD, { dependents, dependencies }) }), GOD);
    expect([own(3, 2), own(4, 2), own(3, 3)]).toEqual([["hub"], [], []]);
  });

  it("counts a box once however many lines it has, people too, and a component for its container and another system as one", () => {
    const systems = [system("shop", el("hub", { components: [el("core"), el("edge")] }), el("api", { components: [el("cart"), el("price")] })), system("bank", el("gate"), el("ledger"))];
    // Of the container HUB: ana, api (three lines) and bank (two of its containers). EDGE and CORE are both inside it.
    const ws = model(systems, ["ana>hub", "api>hub", "cart>hub", "price>core", "gate>hub", "ledger>core", "edge>core"], [el("ana")]);
    const at = (from: number): Finding | undefined => of(run(ws, { overrides: limit(INTO, { from }) }), INTO).find((f) => targetId(f) === "hub");
    expect(at(3)!.title).toBe('3 boxes depend on "HUB"');
    expect(shown(at(3)).sort()).toEqual(["ana", "api", "bank"]);
    expect(at(4)).toBeUndefined();
  });

  it("finds on every level, never a person, just what the Metrics page has at the limit or above", () => {
    const systems = [
      system("shop", el("web", { components: [el("page"), el("form")] }), el("api", { components: [el("cart"), el("price"), el("pay")] }), el("db")),
      system("bank", el("gate"), el("ledger")),
      outside("mail"),
    ];
    const lines = [
      "ana>web",
      "ben>web",
      "ana>bank",
      "page>cart",
      "form>cart",
      "form>pay",
      "cart>price",
      "cart>pay",
      "pay>gate",
      "pay>mail",
      "api>db",
      "cart>db",
      "ledger>db",
      "gate>mail",
      "ledger>gate",
      "mail>ana",
      "web>ana",
    ];
    const ws = model(systems, lines, [el("ana"), el("ben")]);
    const { levels } = modelMetrics(buildIndex(ws));
    const rows = [...levels.system.rows, ...levels.container.rows, ...levels.component.rows];
    for (const from of [2, 3, 4]) {
      const r = run(ws, {
        overrides: { ...limit(INTO, { from }), ...limit(OUT, { from }), ...limit(GOD, { dependents: from, dependencies: 2 }) },
      });
      const ids = (pick: (row: MetricRow) => boolean): string[] => {
        const picked = rows.filter(pick).map((row) => row.id);
        return picked.sort();
      };
      expect(targets(r, INTO).sort(), `Ca from ${from}`).toEqual(ids((row) => row.ca >= from));
      expect(targets(r, OUT).sort(), `Ce from ${from}`).toEqual(ids((row) => row.ce >= from));
      expect(targets(r, GOD).sort(), `both from ${from}`).toEqual(ids((row) => row.ca >= from && row.ce >= 2));
    }
    const kinds = new Set(of(run(ws, { overrides: limit(INTO, { from: 2 }) }), INTO).map((f) => buildIndex(ws).kindOf(targetId(f))));
    expect([...kinds].sort()).toEqual(["component", "container", "softwareSystem"]);
  });
});

// ------------------------------------------------------------------ front ends and databases

const FRONT = "structure/frontend-database";

describe("a front end and a database", () => {
  const shop = (): Obj[] => [
    system(
      "shop",
      symbol("web", "web", { components: [el("page"), symbol("store", "database")] }),
      symbol("app", "mobile"),
      symbol("api", "service", { components: [el("cart")] }),
      symbol("db", "database", { components: [el("rows")] }),
      symbol("fast", "cache"),
      symbol("files", "storage"),
    ),
  ];

  it("a line of a web or mobile container, or of a part of one, to a database is found, each line once", () => {
    const r = run(model(shop(), ["web>db", "app>db", "page>db", "page>rows"]));
    expect(targets(r, FRONT).sort()).toEqual(["app--db", "page--db", "page--rows", "web--db"]);
    const f = of(r, FRONT).find((x) => targetId(x) === "web--db")!;
    expect(f).toMatchObject({
      id: findingId(FRONT, { type: "relationship", id: "web--db" }, []),
      severity: "warning",
      class: "computed",
      title: 'The line "WEB → DB" goes from a front end straight to a database',
    });
    expect(f.evidence).toEqual([
      { element: "web", fact: "symbol: Web UI" },
      { element: "db", fact: "symbol: Database" },
    ]);
    expect(unchecked(r, FRONT)).toEqual([]);
  });

  it("the way through an API is none, nor a line back, one to a cache or files, or what a front end stores within itself", () => {
    const r = run(model(shop(), ["web>api", "page>cart", "app>api", "api>db", "cart>rows", "db>web", "web>fast", "app>files", "page>store"]));
    expect([targets(r, FRONT), unchecked(r, FRONT)]).toEqual([[], []]);
  });

  it("a system drawn without containers is a front end by its symbol; one with containers is not, they have symbols of their own", () => {
    const site = (type: string, more: Obj = {}): string[] => targets(run(model([...shop(), symbol("site", type, more)], ["site>db", "site>api"])), FRONT);
    expect([site("web"), site("mobile"), site("service")]).toEqual([["site--db"], ["site--db"], []]);
    expect(site("web", { containers: [symbol("proxy", "service")] })).toEqual([]);
    // A whole system can be the database too.
    expect(targets(run(model([...shop(), outside("lake", { properties: { [ARCH_KEY]: "database" } })], ["web>lake", "api>lake"])), FRONT)).toEqual(["web--lake"]);
  });

  it("a line of a front end to a whole system with a database inside: dp says that it cannot tell, and names the system", () => {
    const depot = system("depot", symbol("stock", "database"), symbol("desk", "service"));
    const systems = [...shop(), depot, symbol("site", "web"), system("post", symbol("van", "service"))];
    for (const line of ["web>depot", "page>depot", "app>depot", "site>depot"]) {
      const r = run(model(systems, [line]));
      expect(targets(r, FRONT), line).toEqual([]);
      expect(unchecked(r, FRONT), line).toEqual([expect.stringMatching(/^A front end has a line to 1 whole software system with a database inside, .*: DEPOT\. Draw the line at the container\.$/)]);
    }
    // Not where no database is inside, where no front end has the line, or where the line says which container.
    const clear = run(model(systems, ["web>post", "api>depot", "depot>web", "web>desk"]));
    expect([targets(clear, FRONT), unchecked(clear, FRONT)]).toEqual([[], []]);
    const exact = run(model(systems, ["web>stock"]));
    expect([targets(exact, FRONT), unchecked(exact, FRONT)]).toEqual([["web--stock"], []]);
  });

  /** A web container and a box without a symbol, or with the plain one, which says as little. */
  const beside = (box: Obj, lines: string[], front = symbol("web", "web")): ComputedFindings => run(model([system("shop", front, box, symbol("db", "database"))], lines, [el("ana")]));

  it("a box without a symbol that can be a database, or a front end, is named as not checked; nothing is found there", () => {
    for (const box of [el("rows", { technology: "PostgreSQL" }), symbol("rows", "box", { technology: "PostgreSQL" })]) {
      const r = beside(box, ["web>rows"]);
      expect(targets(r, FRONT)).toEqual([]);
      expect(unchecked(r, FRONT)).toEqual(["1 container has no symbol, so dp cannot tell whether a line there goes from a front end to a database: ROWS."]);
    }
    const front = beside(el("site", { technology: "React, TypeScript" }), ["site>db", "ana>site"]);
    expect([targets(front, FRONT), unchecked(front, FRONT)]).toEqual([[], [expect.stringMatching(/^1 container has no symbol, .*: SITE\.$/)]]);
    // Neither a symbol nor a technology: nobody can tell.
    const bare = beside(el("thing"), ["web>thing"]);
    expect([targets(bare, FRONT), unchecked(bare, FRONT)]).toEqual([[], [expect.stringMatching(/: THING\.$/)]]);
  });

  it("nothing is said about one whose technology is clearly neither, or that no such line touches", () => {
    expect(unchecked(beside(el("api", { technology: "Node.js" }), ["web>api", "api>db"]), FRONT)).toEqual([]);
    expect(unchecked(beside(el("rows", { technology: "PostgreSQL" }), []), FRONT)).toEqual([]);
  });

  it("with its symbol set the line is found, and nothing is left unchecked", () => {
    const r = beside(symbol("rows", "database", { technology: "PostgreSQL" }), ["web>rows"]);
    expect([targets(r, FRONT), unchecked(r, FRONT)]).toEqual([["web--rows"], []]);
  });
});

// ------------------------------------------------------------------ names

const NAME = "structure/entity-trap";

describe("names that say little", () => {
  const named = (names: string[], overrides: RulesSettings["overrides"] = {}): string[] =>
    titles(run(model([system("shop", ...names.map((name, i) => el(`box${i}`, { name })))]), { overrides }), NAME);

  it("each of the six endings, as a word of its own or at the end of one, in capitals or not", () => {
    for (const word of ["Manager", "Supervisor", "Controller", "Handler", "Engine", "Processor"]) {
      const names = [`Order ${word}`, `Order${word}`, `order ${word.toLowerCase()}`, `PDF${word}`, word];
      expect(named(names), word).toHaveLength(names.length);
    }
    expect(named(["OrderManager"])).toEqual(['The name "OrderManager" ends in "Manager"']);
  });

  it("not a name with the word elsewhere, or another form of it", () => {
    expect(named(["Manager of orders", "Order Managers", "Engine Room", "Order Management", "Handler List", "Orders", "Coprocessor"])).toEqual([]);
  });

  it("of a container and a component, never of a person or a system; a suggestion", () => {
    const name = { name: "Order Manager" };
    const r = run(model([el("shop", { ...name, containers: [el("api", { ...name, components: [el("cart", name)] })] })], [], [el("ana", name)]));
    expect(targets(r, NAME)).toEqual(["api", "cart"]);
    expect(of(r, NAME)[0]).toMatchObject({ id: findingId(NAME, { type: "element", id: "api" }, []), severity: "info", class: "heuristic" });
  });

  it("the words of the team take the place of dp's", () => {
    const words = (...list: string[]): RulesSettings["overrides"] => limit(NAME, { words: list });
    expect(named(["Order Service", "Order Manager"], words("service"))).toEqual(['The name "Order Service" ends in "Service"']);
  });

  it("an empty list looks for nothing, and says so", () => {
    for (const list of [[], [" "]]) {
      const r = run(model([system("shop", el("box", { name: "Order Manager" }))]), { overrides: limit(NAME, { words: list }) });
      expect(targets(r, NAME)).toEqual([]);
      expect(r.notChecked).toContainEqual({ rules: [NAME], reason: "This project's list of endings is empty, so there was nothing to look for." });
    }
  });
});

// ------------------------------------------------------------------ decisions

const WHY = "structure/no-decision";

describe("containers and decisions", () => {
  const LINES = ["ana>web", "web>cart", "cart>rows", "db>mail"];
  const shop = (): Workspace =>
    model([system("shop", el("web"), el("api", { components: [el("cart")] }), el("db", { components: [el("rows")] })), outside("mail", { containers: [el("inbox")] })], LINES, [el("ana")]);
  const decided = (...decisions: Decision[]): string[] => targets(run(shop(), { decisions }), WHY);

  it("a container that no decision is about is a suggestion; one of a system from outside is left out", () => {
    const r = run(shop(), { decisions: [decision(1, "accepted", ["db"])] });
    expect(of(r, WHY)).toMatchObject([
      { id: findingId(WHY, { type: "element", id: "web" }, []), severity: "info", class: "heuristic", title: 'No decision is about "WEB"' },
      { target: { type: "element", id: "api" }, title: 'No decision is about "API"' },
    ]);
    expect(unchecked(r, WHY)).toEqual([]);
  });

  const statuses: [DecisionStatus, boolean][] = [
    ["proposed", true],
    ["accepted", true],
    ["rejected", false],
    ["deprecated", false],
    ["superseded", false],
  ];
  it.each(statuses)("a decision that is %s counts: %s", (status, counts) => {
    expect(decided(decision(1, status, ["web", "api", "db"]))).toEqual(counts ? [] : ["web", "api", "db"]);
  });

  it("one that was replaced counts by what the new one is about, not by what it was about itself", () => {
    const old = decision(1, "superseded", ["web", "api"], ["superseded-by: [0002]"]);
    expect(decided(old, decision(2, "accepted", ["api", "db"], ["supersedes: [0001]"]))).toEqual(["web"]);
  });

  it("about a part of the container, or about a line at it or at a part, is about the container; about its system is not", () => {
    expect(decided(decision(1, "accepted", ["cart"]))).toEqual(["web", "db"]);
    expect(decided(decision(1, "accepted", ["ana--web"]))).toEqual(["api", "db"]);
    expect(decided(decision(1, "accepted", ["cart--rows"]))).toEqual(["web"]); // both its ends
    expect(decided(decision(1, "accepted", ["db--mail"]))).toEqual(["web", "api"]);
    expect(decided(decision(1, "accepted", ["shop", "ana", "nowhere"]))).toEqual(["web", "api", "db"]);
  });

  it("a decision file that cannot be read: dp names it, and with no other to read it finds nothing", () => {
    const broken = parseDecision("0009-broken.md", "no front matter");
    expect(broken.error).toBeDefined();
    const none = run(shop(), { decisions: [broken] });
    expect([targets(none, WHY), unchecked(none, WHY)]).toEqual([[], ['A decision file cannot be read, so what it says was not checked: "0009-broken.md".']]);
    const rest = run(shop(), { decisions: [broken, decision(1, "accepted", ["web", "db"])] });
    expect([targets(rest, WHY), unchecked(rest, WHY)]).toEqual([["api"], [expect.stringContaining("0009-broken.md")]]);
  });

  it("a model with no decision at all: nothing is found, and dp says why", () => {
    const r = run(shop(), { decisions: [] });
    expect([targets(r, WHY), unchecked(r, WHY)]).toEqual([[], [expect.stringMatching(/^The model has no decision record yet/)]]);
  });

  it("decisions that are not there to read, in an export or in a folder dp cannot list, are not taken for none", () => {
    const left = run(shop(), { noDecisions: "The decisions were left out of this export." });
    expect([targets(left, WHY), unchecked(left, WHY)]).toEqual([[], ["The decisions were left out of this export."]]);
    const file = path.join(tmpDir(), "decisions");
    fs.writeFileSync(file, "a file, not a folder");
    const closed = run(shop(), { decisionsDir: file });
    expect([targets(closed, WHY), unchecked(closed, WHY)]).toEqual([[], [expect.stringContaining("cannot list the folder of the decisions")]]);
  });
});

// ------------------------------------------------------------------ services

const SERVICES = "structure/too-many-services";

describe("the number of services in a system", () => {
  const service = (id: string): Obj => symbol(id, "service");
  const shop = (services: number, ...more: Obj[]): Obj => system("shop", ...many(services, "s", service), ...more);

  it("from 20 on, counted by their symbol, in one system", () => {
    const r = run(model([shop(20, symbol("db", "database"), symbol("mq", "queue"))]));
    expect(of(r, SERVICES)).toMatchObject([{ id: findingId(SERVICES, { type: "element", id: "shop" }, []), severity: "warning", class: "computed", title: '"SHOP" has 20 services' }]);
    expect(shown(of(r, SERVICES)[0])).toEqual(many(20, "s").map((e) => e.id));
    const others = [symbol("db", "database"), symbol("web", "web"), symbol("job", "pipeline")];
    const below = run(model([shop(19, ...others), system("bank", ...many(19, "b", service))]));
    expect([targets(below, SERVICES), unchecked(below, SERVICES)]).toEqual([[], []]);
  });

  it("the limit of the team counts, and a component with the symbol does not", () => {
    const ws = model([shop(3, symbol("api", "web", { components: many(4, "k", service) }))]);
    expect(targets(run(ws, { overrides: limit(SERVICES, { from: 3 }) }), SERVICES)).toEqual(["shop"]);
    expect(targets(run(ws, { overrides: limit(SERVICES, { from: 4 }) }), SERVICES)).toEqual([]);
  });

  it("containers without a symbol: dp names the system where they decide it, and only there", () => {
    const ws = model([shop(2, el("x"), symbol("y", "box")), system("bank", service("b1"), el("b2"))]);
    const at = (from: number): [string[], string[]] => {
      const r = run(ws, { overrides: limit(SERVICES, { from }) });
      return [targets(r, SERVICES), unchecked(r, SERVICES)];
    };
    expect(at(2)).toEqual([["shop"], ["1 software system may have 2 services or more, but too many of its containers have no symbol to tell: BANK."]]);
    expect(at(4)).toEqual([[], ["1 software system may have 4 services or more, but too many of its containers have no symbol to tell: SHOP."]]);
    expect(at(5)).toEqual([[], []]);
  });
});

// ------------------------------------------------------------------ acknowledgements

/** A rule with a model where it finds something about `target`, the same without the problem, and with the problem hidden from dp. */
interface Life {
  rule: RuleId;
  problem: () => Workspace;
  mended: () => Workspace;
  /** What stops the rule from looking at all of it; left out where only a shared ID does. */
  blind?: { ws?: () => Workspace; options?: Options };
  options?: Options;
}

const threeInto = (n: number) => (): Workspace =>
  model(
    [system("shop", el("hub"), ...many(3, "in"))],
    many(n, "in").map((e) => `${e.id as string}>hub`),
  );
const threeOutOf = (n: number) => (): Workspace =>
  model(
    [system("shop", el("hub"), ...many(3, "out"))],
    many(n, "out").map((e) => `hub>${e.id as string}`),
  );
const between = (n: number) => (): Workspace => model([system("shop", el("hub"), el("a"), el("b"), el("c"), el("d"))], ["a>hub", "b>hub", "hub>c", "hub>d"].slice(0, n));
const pair = (web: Obj, db: Obj) => (): Workspace => model([system("shop", web, db)], ["web>db"]);
const LIVES: Life[] = [
  {
    rule: CYCLE,
    problem: () => model([system("shop", el("api"), el("db"))], ["api>db", "db>api"]),
    mended: () => model([system("shop", el("api"), el("db"))], ["api>db"]),
  },
  {
    rule: LAYER,
    problem: () => model([system("shop", layer("web", "Screen"), layer("db", "Data"))], ["db>web"]),
    mended: () => model([system("shop", layer("web", "Data"), layer("db", "Data"))], ["db>web"]),
    options: { tagGroups: LAYERS, overrides: LAYERS_ON },
    blind: { options: { tagGroups: [], overrides: LAYERS_ON } },
  },
  { rule: INTO, problem: threeInto(3), mended: threeInto(2), options: { overrides: limit(INTO, { from: 3 }) } },
  { rule: OUT, problem: threeOutOf(3), mended: threeOutOf(2), options: { overrides: limit(OUT, { from: 3 }) } },
  { rule: GOD, problem: between(4), mended: between(3), options: { overrides: limit(GOD, { dependents: 2, dependencies: 2 }) } },
  {
    rule: FRONT,
    problem: pair(symbol("web", "web"), symbol("db", "database")),
    mended: pair(symbol("web", "service"), symbol("db", "database")),
    blind: { ws: pair(symbol("web", "web"), el("db", { technology: "PostgreSQL" })) },
  },
  {
    rule: NAME,
    problem: () => model([system("shop", el("api", { name: "Order Manager" }))]),
    mended: () => model([system("shop", el("api", { name: "Accepts orders" }))]),
  },
  {
    rule: WHY,
    problem: () => model([system("shop", el("api"), el("db"))]),
    mended: () => model([system("shop", el("api"), el("db"))], ["api>db"]),
    options: { decisions: [decision(1, "accepted", ["db", "api--db"])] },
    blind: { options: { decisions: [parseDecision("0009-broken.md", "no front matter")] } },
  },
  {
    rule: SERVICES,
    problem: () => model([system("shop", symbol("a", "service"), symbol("b", "service"))]),
    mended: () => model([system("shop", symbol("a", "service"), symbol("b", "queue"))]),
    options: { overrides: limit(SERVICES, { from: 2 }) },
    blind: { ws: () => model([system("shop", symbol("a", "service"), el("b"))]) },
  },
];

describe("an acknowledged finding", () => {
  it("covers every rule of this file", () => {
    expect(LIVES.map((l) => l.rule).sort()).toEqual([...NEW].sort());
  });

  it.each(LIVES)("of $rule is silent, and stale once the problem is gone, but not while nobody looks", ({ rule, problem, mended, blind, options = {} }) => {
    const first = problem();
    const [found, ...rest] = of(run(first, options), rule);
    expect([found !== undefined, rest]).toEqual([true, []]);
    /** The findings and stale acknowledgements of the rule, once the first finding is acknowledged in `ws`. */
    const after = (ws: Workspace, more: Options = {}): { open: string[]; acknowledged: string[]; stale: string[]; lines: string[]; said: number } => {
      acknowledgeFinding(ws, buildIndex(ws), found!.target, { finding: found!.id, reason: "Known.", by: "Ann", date: DAY });
      const r = run(ws, { ...options, ...more });
      const [open, acknowledged] = [of(r, rule).filter((f) => !f.acknowledged), of(r, rule).filter((f) => f.acknowledged)];
      const lines = checkLines(
        r.items.filter((i) => i.finding.rule === rule),
        found!.severity,
      );
      return { open: open.map((f) => f.id), acknowledged: acknowledged.map((f) => f.id), stale: r.stale.map((s) => s.finding), lines, said: unchecked(r, rule).length };
    };
    const quiet = { open: [], acknowledged: [], stale: [], lines: [] };
    expect(after(first)).toEqual({ ...quiet, acknowledged: [found!.id], said: 0 });
    expect(after(mended())).toEqual({ ...quiet, stale: [found!.id], said: 0 });
    // Mended, and nobody looks: nobody can say that it is stale.
    expect(after(mended(), { overrides: { [rule]: { off: true } } })).toEqual({ ...quiet, said: 0 });
    expect(after(mended(), { presets: ["c4-basics"] })).toEqual({ ...quiet, said: 0 });
    if (blind) expect(after((blind.ws ?? mended)(), blind.options)).toEqual({ ...quiet, said: 1 });
  });
});
