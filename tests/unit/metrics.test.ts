/** Model metrics (Wave 7, COD-12): Ca, Ce, instability and cycles against what the diagrams draw, hand-counted models, hidden elements, comparison with another version, and which diagram `drawnInMap` picks. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compute, drawnInMap, parseKey } from "../../src/core/diagrams.js";
import { metricsResponse, modelMetrics } from "../../src/core/metrics.js";
import { buildIndex, type Index } from "../../src/core/modelEdits.js";
import { toWorkspace, type Workspace } from "../../src/core/workspace.js";
import { METRIC_LEVELS, type MetricLevel, type MetricRow } from "../../src/shared/types.js";

const ROOT = path.resolve(__dirname, "..", "..");
const readWs = (rel: string): Workspace => toWorkspace(JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf-8")));

const HUB = ["catalog", "onboarding", "payments"].map((p) => `demo/hub/${p}/architecture/workspace.json`);
const DEMO = ["demo/workspace.json", "demo/drafts/tell-customers-when-a-payment-is-held/workspace.json"];
const COMPAT = fs
  .readdirSync(path.join(ROOT, "tests", "fixtures", "compat"))
  .flatMap((v) => ["demo", "small"].map((p) => `tests/fixtures/compat/${v}/${p}/architecture/workspace.json`))
  .filter((f) => fs.existsSync(path.join(ROOT, f)));

// ---------------------------------------------------------------- hand-made models

/** "S": a system; "S/c": a container of S; "S/c/k": a component. A name that starts with "@" is a person. IDs are the last part. */
function model(elements: string[], lines: [string, string][]): Workspace {
  type El = { id: string; name: string; relationships: object[]; containers?: El[]; components?: El[] };
  const byId = new Map<string, El>();
  const people: El[] = [];
  const softwareSystems: El[] = [];
  for (const spec of elements) {
    const parts = spec.replace(/^@/, "").split("/");
    const id = parts[parts.length - 1]!;
    const el: El = { id, name: id.toUpperCase(), relationships: [] };
    byId.set(id, el);
    if (spec.startsWith("@")) people.push(el);
    else if (parts.length === 1) softwareSystems.push(el);
    else if (parts.length === 2) (byId.get(parts[0]!)!.containers ??= []).push(el);
    else (byId.get(parts[1]!)!.components ??= []).push(el);
  }
  const seen = new Map<string, number>();
  for (const [a, b] of lines) {
    const n = (seen.get(`${a}--${b}`) ?? 0) + 1;
    seen.set(`${a}--${b}`, n);
    // A line whose source is not in the model cannot be written in a workspace; its destination can be missing.
    byId.get(a)!.relationships.push({ id: `${a}--${b}${n > 1 ? `-${n}` : ""}`, sourceId: a, destinationId: b, description: `uses ${n}` });
  }
  return toWorkspace({ name: "Hand", model: { people, softwareSystems }, views: {} });
}

const measure = (ws: Workspace, hidden?: ReadonlySet<string>) => modelMetrics(buildIndex(ws), { hidden });
const rowOf = (ws: Workspace, level: MetricLevel, id: string): MetricRow => {
  const row = measure(ws).levels[level].rows.find((r) => r.id === id);
  if (!row) throw new Error(`no ${level} row for ${id}`);
  return row;
};
const figures = (ws: Workspace, level: MetricLevel, id: string): [number, number, number | null] => {
  const r = rowOf(ws, level, id);
  return [r.ca, r.ce, r.instability];
};
const cyclesOf = (ws: Workspace, level: MetricLevel) => measure(ws).levels[level].cycles.map((c) => ({ id: c.id, members: c.members, outside: c.outside }));

// ---------------------------------------------------------------- against the drawing

const levelOf: Record<string, MetricLevel> = { softwareSystem: "system", container: "container", component: "component" };
/** The diagram an element is a part of, by the rule of COD-12 (written out here, not taken from the code under test). */
const homeOf = (idx: Index, id: string): string => {
  const kind = idx.kindOf(id);
  return kind === "softwareSystem" ? "landscape" : `${kind === "container" ? "containers" : "components"}-${idx.parentOf(id)}`;
};

/** Who gets to whom over the drawn lines, without people: the boxes that get back to `id`, itself included. */
function loopOf(idx: Index, edges: { source: string; target: string }[], id: string): string[] {
  const reach = (from: string, forward: boolean): Set<string> => {
    const out = new Set<string>();
    const todo = [from];
    while (todo.length) {
      const at = todo.pop()!;
      for (const e of edges) {
        const [a, b] = forward ? [e.source, e.target] : [e.target, e.source];
        if (a !== at || a === b || out.has(b) || idx.kindOf(b) === "person") continue;
        out.add(b);
        todo.push(b);
      }
    }
    return out;
  };
  const [down, up] = [reach(id, true), reach(id, false)];
  return [...down].filter((n) => up.has(n)).sort();
}

describe("the figures agree with what the diagrams draw", () => {
  it("covers the demo, the demo hub and the fixtures of older versions", () => {
    expect(COMPAT.length).toBeGreaterThanOrEqual(10);
  });

  it.each([...DEMO, ...HUB, ...COMPAT])("counts the boxes with a drawn line, and the cycles of the drawing: %s", (rel) => {
    const ws = readWs(rel);
    const idx = buildIndex(ws);
    const found = modelMetrics(idx);
    const cycles = new Map(METRIC_LEVELS.flatMap((l) => found.levels[l].cycles.map((c) => [c.id, c.members] as const)));
    const listed = METRIC_LEVELS.flatMap((l) => found.levels[l].rows);
    const wanted = [...idx.elements.keys()].filter((id) => idx.kindOf(id) !== "person");
    expect(listed.map((r) => r.id).sort()).toEqual(wanted.sort());
    const wrong: string[] = [];
    for (const id of wanted) {
      const level = levelOf[idx.kindOf(id)]!;
      const row = found.levels[level].rows.find((r) => r.id === id)!;
      const [, edges] = compute(idx, parseKey(homeOf(idx, id))!);
      const ca = new Set(edges.filter((e) => e.target === id && e.source !== id).map((e) => e.source)).size;
      const ce = new Set(edges.filter((e) => e.source === id && e.target !== id).map((e) => e.target)).size;
      // Every relationship whose ends stand on the two boxes of a drawn line: also those that a line of its own drawn there covers.
      const [nodes] = compute(idx, parseKey(homeOf(idx, id))!);
      const onBox = (end: string) => (idx.elements.has(end) ? idx.ancestors(end).find((a) => nodes.includes(a)) : undefined);
      const behind = [...idx.relationships.values()].filter((r) => {
        const [a, b] = [onBox(r.sourceId), onBox(r.destinationId)];
        return (a === id || b === id) && a !== b && edges.some((e) => e.source === a && e.target === b);
      }).length;
      const loop = loopOf(idx, edges, id);
      const got = [row.ca, row.ce, row.lines, row.cycle === null ? [] : cycles.get(row.cycle)];
      const want = [ca, ce, behind, loop.length > 1 ? loop : []];
      if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${id}: ${JSON.stringify(got)}, the drawing gives ${JSON.stringify(want)}`);
    }
    expect(wrong).toEqual([]);
  });
});

// ---------------------------------------------------------------- hand-counted

/** A person, a shop with two containers (the API has two components), and an external mail system with two containers. */
const shop = () =>
  model(
    ["@ana", "shop", "shop/web", "shop/api", "shop/api/auth", "shop/api/cart", "shop/db", "mail", "mail/smtp", "mail/queue", "idle"],
    [
      ["ana", "web"],
      ["web", "auth"],
      ["cart", "db"],
      ["auth", "smtp"],
      ["cart", "queue"],
      ["auth", "cart"],
    ],
  );

describe("hand-counted figures", () => {
  it("counts systems on the landscape, with the person and the external system", () => {
    const ws = shop();
    expect(figures(ws, "system", "shop")).toEqual([1, 1, 0.5]);
    expect(figures(ws, "system", "mail")).toEqual([1, 0, 0]);
    // No person has a row of its own.
    expect(measure(ws).levels.system.rows.map((r) => r.id)).toEqual(["shop", "mail", "idle"]);
  });

  it("counts containers, with another system as one box however many of its containers a line leads to", () => {
    const ws = shop();
    expect(figures(ws, "container", "web")).toEqual([1, 1, 0.5]);
    // The API is used by the web app, and uses the database and the mail system (two lines into two of its containers).
    expect(figures(ws, "container", "api")).toEqual([1, 2, 2 / 3]);
    expect(rowOf(ws, "container", "api").lines).toBe(4);
    expect(figures(ws, "container", "db")).toEqual([1, 0, 0]);
    // Seen from the mail system, the shop is one box too.
    expect(figures(ws, "container", "smtp")).toEqual([1, 0, 0]);
  });

  it("lifts a component's line to its container and its system, and counts other containers and systems on a component diagram", () => {
    const ws = shop();
    expect(figures(ws, "component", "auth")).toEqual([1, 2, 2 / 3]); // web in; mail and cart out
    expect(figures(ws, "component", "cart")).toEqual([1, 2, 2 / 3]); // auth in; db and mail out
    expect(measure(ws).levels.container.rows.find((r) => r.id === "web")!.ce).toBe(1);
  });

  it("puts a line to a broker and one from it on the broker, not from one end to the other", () => {
    const ws = model(
      ["s", "s/a", "s/broker", "s/b"],
      [
        ["a", "broker"],
        ["broker", "b"],
      ],
    );
    expect(figures(ws, "container", "a")).toEqual([0, 1, 1]);
    expect(figures(ws, "container", "broker")).toEqual([1, 1, 0.5]);
    expect(figures(ws, "container", "b")).toEqual([1, 0, 0]);
  });

  it("gives 0, 0 and no instability to an element with no lines", () => {
    expect(figures(shop(), "system", "idle")).toEqual([0, 0, null]);
    expect(rowOf(shop(), "system", "idle")).toMatchObject({ lines: 0, cycle: null });
  });

  it("counts many lines between the same two boxes once in Ca and Ce, and each of them in the lines", () => {
    const ws = model(
      ["a", "b"],
      [
        ["a", "b"],
        ["a", "b"],
        ["a", "b"],
      ],
    );
    expect(rowOf(ws, "system", "a")).toMatchObject({ ca: 0, ce: 1, lines: 3 });
    expect(rowOf(ws, "system", "b")).toMatchObject({ ca: 1, ce: 0, lines: 3 });
    expect(measure(ws).levels.system.lines).toBe(3);
  });

  it("counts a line with a missing end, and one between an element and what holds it, nowhere", () => {
    const ws = model(
      ["s", "s/c", "s/c/k", "t"],
      [
        ["s", "nobody"],
        ["k", "c"],
        ["c", "s"],
        ["s", "k"],
      ],
    );
    const found = measure(ws);
    for (const level of METRIC_LEVELS) {
      expect(found.levels[level].lines, level).toBe(0);
      expect(found.levels[level].cycles, level).toEqual([]);
      for (const r of found.levels[level].rows) expect([r.id, r.ca, r.ce, r.instability, r.lines, r.cycle]).toEqual([r.id, 0, 0, null, 0, null]);
    }
  });

  it("gives an example with the boxes that were counted, in the order of the model", () => {
    const found = measure(shop());
    expect(found.examples.container).toEqual({ id: "api", dependents: ["web"], dependsOn: ["db", "mail"] });
    expect(measure(model(["a", "b"], [["a", "b"]])).examples.system).toBeNull();
  });
});

// ---------------------------------------------------------------- cycles

describe("cycles", () => {
  it("finds a cycle of two", () => {
    const ws = model(
      ["a", "b"],
      [
        ["a", "b"],
        ["b", "a"],
      ],
    );
    expect(cyclesOf(ws, "system")).toEqual([{ id: "landscape:a", members: ["a", "b"], outside: [] }]);
    expect(rowOf(ws, "system", "b").cycle).toBe("landscape:a");
  });

  it("names a cycle of three by its diagram and first member, with the members sorted by ID", () => {
    // The model has them in the order z, m, a.
    const ws = model(
      ["s", "s/z", "s/m", "s/a"],
      [
        ["z", "m"],
        ["m", "a"],
        ["a", "z"],
      ],
    );
    expect(cyclesOf(ws, "container")).toEqual([{ id: "containers-s:a", members: ["a", "m", "z"], outside: [] }]);
  });

  it("finds a line of an element to itself as a cycle of one, without counting it in Ca or Ce", () => {
    const ws = model(["a"], [["a", "a"]]);
    expect(cyclesOf(ws, "system")).toEqual([{ id: "landscape:a", members: ["a"], outside: [] }]);
    expect(rowOf(ws, "system", "a")).toMatchObject({ ca: 0, ce: 0, instability: null, cycle: "landscape:a", lines: 1 });
  });

  it("finds none in a chain or a diamond", () => {
    const ws = model(
      ["a", "b", "c", "d"],
      [
        ["a", "b"],
        ["a", "c"],
        ["b", "d"],
        ["c", "d"],
      ],
    );
    expect(cyclesOf(ws, "system")).toEqual([]);
    expect(measure(ws).levels.system.rows.every((r) => r.cycle === null)).toBe(true);
  });

  it("finds two separate cycles", () => {
    const ws = model(
      ["a", "b", "c", "d"],
      [
        ["a", "b"],
        ["b", "a"],
        ["c", "d"],
        ["d", "c"],
        ["b", "c"],
      ],
    );
    expect(cyclesOf(ws, "system").map((c) => c.members)).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("counts a line between two people, or of a person to itself, in no number of modelled lines", () => {
    const ws = model(
      ["@ana", "@bob", "s"],
      [
        ["ana", "bob"],
        ["ana", "ana"],
        ["bob", "s"],
      ],
    );
    expect(measure(ws).levels.system.lines).toBe(1);
    expect(rowOf(ws, "system", "s").lines).toBe(1);
  });

  it("runs no cycle through a person, who still counts in Ca and Ce", () => {
    const ws = model(
      ["@ana", "a", "b"],
      [
        ["a", "ana"],
        ["ana", "b"],
        ["b", "a"],
      ],
    );
    expect(cyclesOf(ws, "system")).toEqual([]);
    expect(figures(ws, "system", "a")).toEqual([1, 1, 0.5]);
    expect(figures(ws, "system", "b")).toEqual([1, 1, 0.5]);
    expect(rowOf(ws, "system", "a").cycle).toBeNull();
  });

  it("lists another system's box in a cycle of a container diagram as outside", () => {
    const ws = model(
      ["s", "s/c1", "s/c2", "t"],
      [
        ["c1", "t"],
        ["t", "c2"],
        ["c2", "c1"],
      ],
    );
    expect(cyclesOf(ws, "container")).toEqual([{ id: "containers-s:c1", members: ["c1", "c2", "t"], outside: ["t"] }]);
    expect(rowOf(ws, "container", "c2").cycle).toBe("containers-s:c1");
  });

  it("shows a loop through two other systems on the landscape and not on the container diagram", () => {
    const ws = model(
      ["s", "s/c", "t", "u"],
      [
        ["c", "t"],
        ["t", "u"],
        ["u", "c"],
      ],
    );
    expect(cyclesOf(ws, "system").map((c) => c.members)).toEqual([["s", "t", "u"]]);
    expect(cyclesOf(ws, "container")).toEqual([]);
    expect(rowOf(ws, "container", "c").cycle).toBeNull();
  });

  it("walks a cycle of 20,000 components without overflowing the stack", () => {
    const n = 20_000;
    const id = (i: number) => `k${String(i).padStart(5, "0")}`;
    const ws = model(
      ["s", "s/c", ...Array.from({ length: n }, (_, i) => `s/c/${id(i)}`)],
      Array.from({ length: n }, (_, i): [string, string] => [id(i), id((i + 1) % n)]),
    );
    const found = measure(ws);
    expect(found.levels.component.cycles).toHaveLength(1);
    expect(found.levels.component.cycles[0]!.members).toHaveLength(n);
    expect(found.levels.component.rows.every((r) => r.ca === 1 && r.ce === 1 && r.cycle === "components-c:k00000")).toBe(true);
  }, 60_000);
});

// ---------------------------------------------------------------- hidden

describe("hidden elements", () => {
  /** The model without `ids`, everything inside them, and every line that ends there. */
  function without(ws: Workspace, ids: ReadonlySet<string>): Workspace {
    const copy = structuredClone(ws);
    const idx = buildIndex(ws);
    const gone = new Set([...idx.elements.keys()].filter((e) => idx.ancestors(e).some((a) => ids.has(a))));
    type El = { id: string; relationships: { destinationId: string }[]; containers?: El[]; components?: El[] };
    const keep = (list: El[] | undefined): El[] =>
      (list ?? [])
        .filter((e) => !gone.has(e.id))
        .map((e) => {
          e.relationships = e.relationships.filter((r) => !gone.has(r.destinationId));
          if (e.containers) e.containers = keep(e.containers);
          if (e.components) e.components = keep(e.components);
          return e;
        });
    const m = copy.model as unknown as { people: El[]; softwareSystems: El[] };
    m.people = keep(m.people);
    m.softwareSystems = keep(m.softwareSystems);
    return copy;
  }

  const demo = readWs("demo/workspace.json");
  const idx = buildIndex(demo);
  const kinds = ["person", "softwareSystem", "container", "component"];
  // Two of each kind that have a line, so that hiding them changes something.
  const chosen = kinds.flatMap((kind) => [...idx.elements.keys()].filter((id) => idx.kindOf(id) === kind).slice(0, 3));

  it.each([...chosen.map((id) => [id]), chosen])("leave no trace: hiding %s is the same as not having it", (...ids) => {
    const hidden = new Set(ids);
    expect(measure(demo, hidden)).toEqual(measure(without(demo, hidden)));
  });

  it("change the figures of the rest", () => {
    expect(chosen.some((id) => JSON.stringify(measure(demo, new Set([id])).levels.system) !== JSON.stringify(measure(demo).levels.system))).toBe(true);
  });

  it("are not named anywhere in the answer", () => {
    const ws = shop();
    const found = measure(ws, new Set(["mail"]));
    expect(JSON.stringify(found)).not.toMatch(/"(mail|smtp|queue)"/);
    expect(found.levels.container.rows.find((r) => r.id === "api")).toMatchObject({ ca: 1, ce: 1, lines: 2 });
  });
});

// ---------------------------------------------------------------- the response

describe("metricsResponse", () => {
  const base = () =>
    model(
      ["a", "b", "c"],
      [
        ["a", "b"],
        ["b", "a"],
      ],
    );

  it("gives the same bytes for the same model", () => {
    const once = JSON.stringify(metricsResponse({ workspace: readWs("demo/workspace.json") }));
    expect(JSON.stringify(metricsResponse({ workspace: readWs("demo/workspace.json") }))).toBe(once);
  });

  it("lists nothing as changed when nothing changed", () => {
    expect(metricsResponse({ workspace: base() }, { workspace: base(), title: "main" }).before).toEqual({ title: "main", changed: [] });
    expect(metricsResponse({ workspace: base() }).before).toBeNull();
  });

  it("says that an element is in another cycle of the same size", () => {
    const pairs = (...of: [string, string][]) =>
      model(
        ["a", "b", "c", "d"],
        of.flatMap(([x, y]): [string, string][] => [
          [x, y],
          [y, x],
        ]),
      );
    const before = metricsResponse({ workspace: pairs(["a", "c"], ["b", "d"]) }, { workspace: pairs(["a", "b"], ["c", "d"]), title: "Before" }).before!;
    expect(before.changed).toEqual(["a", "b", "c", "d"].map((id) => ({ id, was: { ca: 1, ce: 1, instability: 0.5, cycle: 2, otherCycle: true } })));
  });

  it("lists only the rows that changed, a new element with was: null, and a cycle that is gone by its size", () => {
    const then = model(
      ["a", "b", "c"],
      [
        ["a", "b"],
        ["b", "a"],
      ],
    );
    const now = model(["a", "b", "c", "d"], [["a", "b"]]);
    const before = metricsResponse({ workspace: now }, { workspace: then, title: "Before" }).before!;
    expect(before.changed).toEqual([
      { id: "a", was: { ca: 1, ce: 1, instability: 0.5, cycle: 2 } },
      { id: "b", was: { ca: 1, ce: 1, instability: 0.5, cycle: 2 } },
      { id: "d", was: null },
    ]);
  });

  it("says why, and does not throw, when two elements share an ID, in the version shown or compared", () => {
    const twice = base();
    twice.model.softwareSystems.push({ ...twice.model.softwareSystems[2]!, name: "Again", relationships: [] });
    const shown = metricsResponse({ workspace: twice });
    expect(shown.problem).toContain('share the ID "c"');
    expect(shown.levels.system.rows).toEqual([]);
    expect(shown.before).toBeNull();
    const compared = metricsResponse({ workspace: base() }, { workspace: twice, title: "Before" });
    expect(compared.problem).toContain("compared with");
    expect(compared.before).toBeNull();
    expect(compared.levels.system.rows).toHaveLength(3);
  });
});

// ---------------------------------------------------------------- drawnInMap

describe("drawnInMap picks the diagram a line is shown on", () => {
  /** A plain reference: every static diagram, most detailed level first and in the order of the model, each computed. */
  function reference(ws: Workspace): Map<string, string> {
    const systems = ws.model.softwareSystems;
    const keys = [...systems.flatMap((s) => (s.containers ?? []).map((c) => `components-${c.id}`)), ...systems.map((s) => `containers-${s.id}`), ...systems.map((s) => `context-${s.id}`), "landscape"];
    const idx = buildIndex(ws);
    const own = new Map<string, string>();
    const derived = new Map<string, string>();
    for (const key of keys)
      for (const e of compute(idx, parseKey(key)!)[1]) {
        const into = e.derived ? derived : own;
        for (const id of e.relationshipIds) if (!into.has(id)) into.set(id, key);
      }
    return new Map([...derived, ...own]);
  }
  const sorted = (m: Map<string, string>) => [...m].sort(([a], [b]) => (a < b ? -1 : 1));

  /** A random model from a seed: the same seed gives the same model. */
  function random(seed: number): Workspace {
    let x = seed;
    const next = (n: number) => {
      x = (x * 1103515245 + 12345) % 2147483648;
      return Math.floor((x / 2147483648) * n);
    };
    const specs = ["@p0", "@p1"];
    for (let s = 0; s < 3; s++) {
      specs.push(`s${s}`);
      for (let c = 0; c < next(4); c++) {
        specs.push(`s${s}/s${s}c${c}`);
        for (let k = 0; k < next(4); k++) specs.push(`s${s}/s${s}c${c}/s${s}c${c}k${k}`);
      }
    }
    const ids = specs.map((s) => s.split("/").pop()!.replace("@", ""));
    const lines: [string, string][] = [];
    while (lines.length < 30) {
      const [a, b] = [ids[next(ids.length)]!, ids[next(ids.length)]!];
      // IDs of what is inside start with the ID of what holds it.
      if (a !== b && !a.startsWith(b) && !b.startsWith(a)) lines.push([a, b]);
    }
    return model(specs, lines);
  }

  it.each(DEMO.concat(HUB))("on %s", (rel) => {
    const ws = readWs(rel);
    const got = drawnInMap(buildIndex(ws));
    if (rel === DEMO[0]) expect(got.size).toBeGreaterThan(20);
    expect(sorted(got)).toEqual(sorted(reference(ws)));
  });

  it("on 60 random models", () => {
    let lines = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const ws = random(seed);
      const got = drawnInMap(buildIndex(ws));
      lines += got.size;
      expect(sorted(got), `seed ${seed}`).toEqual(sorted(reference(ws)));
    }
    expect(lines).toBeGreaterThan(1000);
  });
});
