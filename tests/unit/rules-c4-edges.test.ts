/** The edges of the preset "C4 basics" (Wave 8, MOD-16): small models at random from a seed, held against a second, simple calculation of the six rules written here; hidden elements, shared IDs, missing ends, odd flows, copies from the shared catalog and fields that are not text. */

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import { checkLines, finish, hidesIn, SHARED_ID, statesOf, type FindingsRun } from "../../src/core/findings.js";
import { buildIndex, CATALOG_KEY, createElement, createRelationship, type Index } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { checkRules } from "../../src/core/rules/checklist.js";
import { ruleContext } from "../../src/core/rules/context.js";
import { runRules } from "../../src/core/rules/index.js";
import { stableJson } from "../../src/core/util.js";
import { toWorkspace, type Workspace } from "../../src/core/workspace.js";
import { DEFAULT_RULES, PRESETS } from "../../src/shared/rules.js";
import type { Finding } from "../../src/shared/types.js";
import { acknowledge, check, wsFile } from "./findingsFixture.js";
import { client, ok, tmpDir } from "./helpers.js";

type Json = Record<string, unknown>;
const RULES = PRESETS["c4-basics"].rules;
type C4Rule = (typeof RULES)[number];

function run(ws: Workspace, hidden?: ReadonlySet<string>): FindingsRun {
  let index: Index | null = null;
  try {
    index = buildIndex(ws);
  } catch {
    /* two objects share an ID */
  }
  const hides = hidden ? hidesIn(ws, index, hidden) : null;
  const results = runRules(ruleContext({ workspace: ws, index, decisions: [], tagGroups: [], review: { problem: "Not here." }, state: statesOf(DEFAULT_RULES), hides }));
  return finish(results, { workspace: ws, index, hidden });
}
const findingsOf = (r: FindingsRun): Finding[] => r.items.map((i) => i.finding);
/** What each of the six rules found, by the ID of its target. */
function found(list: readonly Finding[]): Record<C4Rule, string[]> {
  const of = (rule: C4Rule): string[] =>
    list
      .filter((f) => f.rule === rule)
      .map((f) => (f.target.type === "project" ? "project" : f.target.id))
      .sort();
  return Object.fromEntries(RULES.map((r) => [r, of(r)])) as Record<C4Rule, string[]>;
}

// ------------------------------------------------------------------ the second calculation

/** A box of the model file with the IDs of what it is in, itself last: ["shop", "api", "cart"]. */
interface Box {
  raw: Json;
  person: boolean;
  chain: string[];
}

function boxesIn(model: Json): Box[] {
  const { people, softwareSystems } = model as { people: Json[]; softwareSystems: Json[] };
  const out: Box[] = people.map((raw) => ({ raw, person: true, chain: [raw.id as string] }));
  const into = (list: Json[], above: string[]): void => {
    for (const raw of list) {
      const chain = [...above, raw.id as string];
      out.push({ raw, person: false, chain });
      into((raw.containers ?? raw.components ?? []) as Json[], chain);
    }
  };
  into(softwareSystems, []);
  return out;
}

const linesIn = (file: Json): Json[] => boxesIn(file.model as Json).flatMap((b) => b.raw.relationships as Json[]);

/** A text of the file without the white space around it, "" for one that is not there. */
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Whether a label says nothing: none, "Uses", or "Uses" and a number, in capitals or not. */
function blank(label: unknown): boolean {
  const words = text(label).toLowerCase().split(" ");
  if (words.length === 1) return words[0] === "" || words[0] === "uses";
  return words.length === 2 && words[0] === "uses" && [...words[1]!].every((c) => "0123456789".includes(c));
}

/**
 * The six rules as they were settled, from the file alone and with none of dp's own code. `hidden`: without what is about, or
 * names, a hidden box or anything in it.
 */
function expected(file: Json, hidden: readonly string[] = []): Record<C4Rule, string[]> {
  const boxes = boxesIn(file.model as Json);
  const chainOf = new Map(boxes.map((b) => [b.chain.at(-1)!, b.chain]));
  const people = new Set(boxes.filter((b) => b.person).map((b) => b.chain[0]!));
  const seen = (id: string): boolean => !(chainOf.get(id) ?? []).some((x) => hidden.includes(x));
  const lines = linesIn(file);
  const ends = (l: Json): [string, string] => [l.sourceId as string, l.destinationId as string];
  const shownLines = lines.filter((l) => ends(l).every(seen));

  const mixed = (flow: Json): boolean => {
    const steps = (flow.relationships as Json[]).map((s) => s.id);
    const shown = lines.filter((l) => steps.includes(l.id)).flatMap(ends);
    const pairs = shown.flatMap((inside) => shown.filter((box) => box !== inside && (chainOf.get(inside) ?? []).includes(box)).map((box) => [box, inside]));
    return pairs.length > 0 && pairs.flat().every(seen);
  };
  const container = (id: string): string | undefined => (people.has(id) ? undefined : chainOf.get(id)?.[1]);
  const id = (o: Json): string => o.id as string;

  // A box has a line when one end of a line is in the box and the other is not, and neither end holds the other; or when something in it does a step.
  const within = (x: string, box: string): boolean => (chainOf.get(x) ?? []).includes(box);
  const steps = lines.map((l) => (l.properties as Json | undefined)?.["dp.stages"] as string | undefined);
  const doers = steps.filter((s) => s !== undefined && s !== BROKEN_STAGES).flatMap((s) => (JSON.parse(s!) as Json[]).map((st) => String(st.elementId)));
  const joined = (box: string): boolean => lines.map(ends).some(([from, to]) => within(from, box) !== within(to, box) && !within(from, to) && !within(to, from)) || doers.some((by) => within(by, box));
  const looked = lines.length > 0 && !steps.includes(BROKEN_STAGES);
  return {
    descriptions: boxes.filter((b) => text(b.raw.description) === "" && seen(id(b.raw))).map((b) => id(b.raw)),
    technology: boxes.filter((b) => b.chain.length > 1 && text(b.raw.technology) === "" && seen(id(b.raw))).map((b) => id(b.raw)),
    labels: shownLines.filter((l) => blank(l.description)).map(id),
    "c4/line-technology": shownLines
      .filter((l) => {
        const [from, to] = ends(l).map(container);
        return text(l.technology) === "" && from !== undefined && to !== undefined && from !== to;
      })
      .map(id),
    // dp does not say it to a person from whom something can be hidden: that nothing is said would tell of what is hidden.
    "c4/unconnected": hidden.length ? [] : boxes.map((b) => id(b.raw)).filter((x) => looked && !joined(x)),
    "c4/mixed-levels": ((file.views as Json).dynamicViews as Json[]).filter(mixed).map((f) => f.key as string),
  };
}
const sorted = (e: Record<C4Rule, string[]>): Record<C4Rule, string[]> => Object.fromEntries(RULES.map((r) => [r, [...e[r]].sort()])) as Record<C4Rule, string[]>;

// ------------------------------------------------------------------ models at random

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

const TEXTS = [undefined, null, "", " ", "\n\t", "\u00a0", "TBD", "tbd ", "Something", "0"];
const LABELS = [
  undefined,
  null,
  "",
  "  ",
  "Uses",
  "uses",
  "USES",
  " Uses ",
  "\nUses\n",
  "Uses 2",
  "uSeS 345",
  "\tUses 7 ",
  "Uses 0",
  "TBD",
  "Uses it",
  "Uses 2 queues",
  "Uses2",
  "Uses two",
  "Uses 2.5",
  "Uses -1",
  "Re-uses",
  "Reads",
  "2",
];
/** Stages that are no list: what they say of the boxes is not known. */
const BROKEN_STAGES = '{"elementId":"e1"}';
/** IDs that a plain object has something under already, among the usual ones. */
const ODD_IDS = ["constructor", "__proto__", "toString", "hasOwnProperty", "1", "10"];

/** A model file: up to 3 people and 4 systems with containers and components, up to 24 lines (some to nowhere, some with steps that a box does) and 5 flows (some over lines that are gone). */
function randomModel(seed: number): Json {
  const roll = dice(seed);
  const one = <T>(list: readonly T[]): T => list[roll(list.length)]!;
  let n = 0;
  const odd = roll(3) === 0 ? [...ODD_IDS] : [];
  const box = (more: Json = {}): Json => {
    const id = (roll(3) === 0 && odd.splice(roll(odd.length), 1)[0]) || `e${++n}`;
    const linked = roll(6) === 0 ? { properties: { [CATALOG_KEY]: "shared" } } : {};
    return { id, name: `<${id}>`, description: one(TEXTS), technology: one(TEXTS), relationships: [], ...linked, ...more };
  };
  const some = (max: number, make: () => Json): Json[] => Array.from({ length: roll(max + 1) }, make);
  const people = some(3, () => box());
  const softwareSystems = some(4, () => box({ ...(roll(3) ? {} : { location: "External" }), containers: some(4, () => box({ components: some(4, () => box()) })) }));
  const model = { people, softwareSystems };
  const boxes = boxesIn(model);
  const lines: string[] = [];
  // A step is done by a box, by one that is gone, or by nothing dp knows of.
  const stage = (): Json => ({ id: "st", name: "Step", ...(roll(4) ? { elementId: roll(6) ? one(boxes).raw.id : "gone" } : {}) });
  const stages = (): Json => (roll(5) ? {} : { properties: { "dp.stages": roll(30) ? JSON.stringify(some(2, stage)) : BROKEN_STAGES } });
  if (boxes.length) {
    for (let i = roll(25); i > 0; i--) {
      const { raw } = one(boxes);
      const destinationId = roll(8) ? (one(boxes).raw.id as string) : "nowhere";
      const line = { id: `l${i}`, sourceId: raw.id, destinationId, description: one(LABELS), technology: one(TEXTS), ...stages() };
      (raw.relationships as Json[]).push(line);
      lines.push(line.id);
    }
  }
  const step = (): Json => ({ id: roll(8) && lines.length ? one(lines) : "gone", order: String(roll(6)), ...(roll(3) ? {} : { response: true }) });
  const dynamicViews = Array.from({ length: roll(6) }, (_, i) => ({ key: `flow-${i}`, title: roll(4) ? `Flow ${i}` : "", elements: [], relationships: some(6, step) }));
  return { name: "Random", model, views: { dynamicViews } };
}

/** The file read as dp reads it; `file` itself stays as it is. */
const read = (file: Json): Workspace => toWorkspace(JSON.parse(JSON.stringify(file)));
const SEEDS = Array.from({ length: 1500 }, (_, i) => i + 1);

describe("random models", () => {
  it("each rule finds what a second, simpler calculation finds, and dp check counts the same", () => {
    const total: Record<string, number> = {};
    let [withoutLines, unread] = [0, 0];
    for (const seed of SEEDS) {
      const file = randomModel(seed);
      const r = run(read(file));
      const want = expected(file);
      expect(found(findingsOf(r)), `seed ${seed}`).toEqual(sorted(want));
      // Without a line nothing is said of the boxes that have none, but why; stages that cannot be read have their reason from findingChecks.ts.
      const [boxes, all] = [boxesIn(file.model as Json), linesIn(file)];
      expect(r.notChecked, `seed ${seed}`).toEqual(boxes.length && !all.length ? [{ rules: ["c4/unconnected"], reason: "The model has no line yet, so no box was checked for one." }] : []);
      if (boxes.length && !all.length) withoutLines++;
      if (JSON.stringify(all).includes(JSON.stringify(BROKEN_STAGES))) unread++;
      for (const rule of RULES) total[rule] = (total[rule] ?? 0) + want[rule].length;

      // The rules about empty fields and boxes with no line have one line each, which starts with how many there are; a flow has its own line.
      const lines = checkLines(r.items, "warning");
      const counts = [want.descriptions, want.technology, want.labels, want["c4/line-technology"], want["c4/unconnected"]].map((x) => x.length).filter((x) => x > 0);
      expect(
        lines.slice(0, counts.length).map((l) => Number.parseInt(l, 10)),
        `seed ${seed}`,
      ).toEqual(counts);
      expect(
        lines.slice(counts.length).every((l) => l.startsWith('Flow "')),
        `seed ${seed}`,
      ).toBe(true);
      expect(lines, `seed ${seed}`).toHaveLength(counts.length + want["c4/mixed-levels"].length);
    }
    // The models are not empty ones: every rule had something to find, many times over.
    for (const rule of RULES) expect(total[rule], rule).toBeGreaterThan(300);
    expect(withoutLines).toBeGreaterThan(30);
    expect(unread).toBeGreaterThan(30);
  });

  it("the checklist's items with the same rule fail for as many", () => {
    const rules = ["descriptions", "technology", "labels"] as const;
    for (const seed of SEEDS.slice(0, 300)) {
      const file = randomModel(seed);
      const want = expected(file);
      const got = checkRules(rules, { workspace: read(file), sidecar: emptySidecar(), decisions: [], root: "/nonexistent", modelDir: "/nonexistent", draftIds: [] });
      for (const rule of rules) expect([got[rule]!.passing, got[rule]!.count], `seed ${seed}, ${rule}`).toEqual([want[rule].length === 0, want[rule].length]);
    }
  });

  it("with some boxes hidden, exactly the findings that name none of them are left, and no text shows a hidden name", () => {
    let gone = 0;
    for (const seed of SEEDS.slice(0, 700)) {
      const file = randomModel(seed);
      const boxes = boxesIn(file.model as Json);
      if (!boxes.length) continue;
      const roll = dice(seed + 100_000);
      const hidden = [...new Set([0, 1].map(() => boxes[roll(boxes.length)]!.chain.at(-1)!))];
      const r = run(read(file), new Set(hidden));
      expect(found(findingsOf(r)), `seed ${seed}`).toEqual(sorted(expected(file, hidden)));
      gone += run(read(file)).items.length - r.items.length;
      const names = boxes.filter((b) => b.chain.some((x) => hidden.includes(x))).map((b) => b.raw.name as string);
      const said = JSON.stringify(findingsOf(r)) + checkLines(r.items, "warning").join("\n");
      for (const name of names) expect(said.includes(name), `seed ${seed}: ${name}`).toBe(false);
    }
    expect(gone).toBeGreaterThan(1000);
  });

  it("only a copy from the shared catalog is told to be written there", () => {
    for (const seed of SEEDS.slice(0, 300)) {
      const file = randomModel(seed);
      const linked = new Set(boxesIn(file.model as Json).flatMap((b) => (b.raw.properties ? [b.raw.id] : [])));
      for (const f of findingsOf(run(read(file)))) {
        // A box with no line has no empty field to write in.
        if (f.target.type !== "element" || f.rule === "c4/unconnected") continue;
        expect(f.detail.includes("shared catalog"), `seed ${seed}, ${f.target.id}`).toBe(linked.has(f.target.id));
        expect(f.detail.includes('"TBD" counts as filled in'), `seed ${seed}, ${f.target.id}`).toBe(!linked.has(f.target.id));
      }
    }
  });
});

// ------------------------------------------------------------------ worked cases

const full = (id: string, more: Json = {}): Json => ({ id, name: id, description: "Does a thing.", technology: "Go", relationships: [], ...more });
/** One system with the container "api" and `n` components in it, and a person; `lines` start at the person. */
function shop(n: number, lines: Json[] = [], dynamicViews: Json[] = []): Json {
  const components = Array.from({ length: n }, (_, i) => full(`part-${i + 1}`));
  const ana = full("ana", { relationships: lines.map((l) => ({ sourceId: "ana", description: "Asks", technology: "HTTPS", ...l })) });
  return { name: "Shop", model: { people: [ana], softwareSystems: [full("shop", { containers: [full("api", { components }), full("db")] })] }, views: { dynamicViews } };
}
const mixedOf = (file: Json): Finding[] => findingsOf(run(read(file))).filter((f) => f.rule === "c4/mixed-levels");

describe("odd flows", () => {
  const toApi = { id: "l-api", destinationId: "api" };
  const toPart = { id: "l-part", destinationId: "part-1" };
  const flow = (...steps: Json[]): Json => ({ key: "flow-x", title: "X", elements: [], relationships: steps });

  it("one step over a line between a box and what is inside it is a mixed flow", () => {
    // dp refuses to draw such a line; a file from elsewhere can have one.
    const file = shop(1);
    const api = boxesIn(file.model as Json).find((b) => b.raw.id === "api")!.raw;
    api.relationships = [{ id: "l-in", sourceId: "api", destinationId: "part-1", description: "Asks", technology: "calls" }];
    (file.views as Json).dynamicViews = [flow({ id: "l-in", order: "1" })];
    expect(mixedOf(file)).toHaveLength(1);
  });

  it("a step that is an answer shows its boxes as any other does", () => {
    expect(mixedOf(shop(1, [toApi, toPart], [flow({ id: "l-api", order: "1" }, { id: "l-part", order: "2", response: true })]))).toHaveLength(1);
    expect(mixedOf(shop(1, [toApi, toPart], [flow({ id: "l-api", order: "1" }, { id: "l-api", order: "2", response: true })]))).toEqual([]);
  });

  it("a step over a line that is gone shows nothing, and a flow without steps is not mixed", () => {
    expect(mixedOf(shop(1, [toApi], [flow({ id: "l-api", order: "1" }, { id: "l-part", order: "2" })]))).toEqual([]);
    expect(mixedOf(shop(1, [toApi, toPart], [flow()]))).toEqual([]);
  });

  it("a flow with very many pairs is one finding that says how many it leaves out", () => {
    const n = 50;
    const lines = [toApi, ...Array.from({ length: n }, (_, i) => ({ id: `l${i + 1}`, destinationId: `part-${i + 1}` }))];
    const [f, ...others] = mixedOf(shop(n, lines, [flow(...lines.map((l, i) => ({ id: l.id, order: String(i + 1) })))]));
    expect(others).toEqual([]);
    expect(f!.detail).toContain(`${n - 1} more pairs like that`);
    expect(f!.evidence).toHaveLength(41);
    expect(f!.evidence.at(-1)).toEqual({ fact: "and 30 more" });
  });
});

/** A project with one system, two containers and a line between them that says "Uses" and names no technology: each empty field once, but for the descriptions of all three, and a system with no line. */
function bareProject(): string {
  const dir = tmpDir();
  initProject(dir, { name: "Bare" });
  new Project(dir).edit((ws) => {
    createElement(ws, { kind: "softwareSystem", name: "Shop" });
    createElement(ws, { kind: "container", parentId: "shop", name: "Api", technology: "Go" });
    createElement(ws, { kind: "container", parentId: "shop", name: "Db" });
    createRelationship(ws, { sourceId: "api", destinationId: "db", description: "Uses" });
  });
  return dir;
}
/** Change the model file as a hand or another tool does, without dp's own reading of it. */
function patchFile(dir: string, change: (shop: Json, containers: Json[]) => void): void {
  const file = JSON.parse(fs.readFileSync(wsFile(dir), "utf-8")) as { model: { softwareSystems: Json[] } };
  const [system] = file.model.softwareSystems;
  change(system!, system!.containers as Json[]);
  fs.writeFileSync(wsFile(dir), stableJson(file));
}

describe("a model whose objects share an ID", () => {
  const cases: [string, (shop: Json, containers: Json[]) => void][] = [
    ["two elements", (_, containers) => (containers[1]!.id = "api")],
    ["two relationships", (_, containers) => (containers[1]!.relationships = [...(containers[0]!.relationships as Json[])])],
  ];
  it.each(cases)("%s: the six rules say why they did not look, nothing is found, and no acknowledgement is called stale", (_, change) => {
    const dir = bareProject();
    acknowledge(
      dir,
      check(dir).findings.filter((f) => f.severity === "warning"),
    );
    patchFile(dir, change);
    const r = check(dir);
    expect(r.errors.join(" ")).toMatch(/share the ID/);
    expect(found(r.findings)).toEqual(Object.fromEntries(RULES.map((rule) => [rule, []])));
    expect(r.notChecked.find((n) => n.reason === SHARED_ID)!.rules).toEqual(expect.arrayContaining([...RULES]));
    expect(r.stale).toEqual([]);
  });
});

describe("a field of the file that is not text", () => {
  const line = (containers: Json[]): Json => (containers[0]!.relationships as Json[])[0]!;
  const cases: [string, (shop: Json, containers: Json[]) => void][] = [
    ["a number as the description of a system", (shop) => (shop.description = 5)],
    ["a list as the technology of a container", (_, containers) => (containers[0]!.technology = ["Java", "Go"])],
    ["a number as the label of a line", (_, containers) => (line(containers).description = 7)],
    ["an object as the technology of a line", (_, containers) => (line(containers).technology = { name: "SQL" })],
  ];
  // The project opens and dp checks the rest of it, as before these rules were on by default.
  it.each(cases)("%s stops neither dp check nor the findings and the home page", async (_, change) => {
    const dir = bareProject();
    patchFile(dir, change);
    const c = client(dir);
    await ok(c.get("/api/state"));
    expect(() => check(dir)).not.toThrow();
    await ok(c.get("/api/findings"));
    await ok(c.get("/api/home"));
  });
});
