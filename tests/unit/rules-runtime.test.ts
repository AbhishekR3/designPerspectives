/** The rules about containers at work (Wave 8b, the presets "Microservices" and "Event-driven"): many lines between two, long chains of calls that wait, events that go round in a loop, and topics nobody reads; what each finds, leaves alone and cannot tell. */

import { describe, expect, it } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { setProp, type Index } from "../../src/core/modelEdits.js";
import {
  ask,
  box,
  boxes,
  calls,
  dp,
  expectAcknowledgeable,
  flow,
  lettersElsewhere,
  line,
  NOTHING,
  ordersDb,
  outside,
  PROBLEM,
  queue,
  skippedBy,
  store,
  system,
  times,
  way,
  type Obj,
  type Parts,
} from "./detectorFixture.js";

const element = (id: string) => ({ type: "element", id }) as const;
const relationship = (id: string) => ({ type: "relationship", id }) as const;
const accessOf = (...rows: Obj[]): string => JSON.stringify(rows);

/** The queue "bus" is one by its technology only, and what it holds is called queues, not topics. */
const noSymbol = (idx: Index): void => {
  const bus = idx.el("bus");
  bus.technology = "RabbitMQ";
  setProp(bus, "dp.archType", null);
  setProp(bus, "dp.data", JSON.stringify(["t1", "t2"].map((name) => ({ name, kind: "queue" }))));
};
/** A container "bus" with this technology and no symbol, that holds this. */
const byTechnology = (technology: string, kind: string, ...names: string[]): Obj => ({ ...box("bus", {}, { technology }), ...dp({ data: names.map((name) => ({ name, kind })) }) });

describe("many lines between two containers", () => {
  const rule = "runtime/chatty-pair";

  it("are found once, at the first of them, counted in both directions together", () => {
    const { found, lines, notChecked } = ask(rule, PROBLEM[rule]);
    expect(found).toMatchObject([{ id: findingId(rule, relationship("a--b"), []), target: relationship("a--b"), severity: "warning", class: "computed" }]);
    expect(found[0]!.title).toMatch(/5 lines.*"A".*"B"/);
    expect(found[0]!.detail).toMatch(/3 from "A" to "B" and 2 the other way/);
    expect(found[0]!.detail).toContain("whether the two are better one container");
    expect(lines).toEqual([expect.stringMatching(/1 pair of boxes .*: A and B\.$/)]);
    expect(notChecked).toEqual([]);
  });

  it("the first is the first in the model, not the first that was drawn", () => {
    expect(ask(rule, { ...PROBLEM[rule], containers: boxes("b", "a") }).targets).toEqual(["b--a"]);
  });

  it("the limit is how many lines it takes", () => {
    const four: Parts = { containers: boxes("a", "b"), lines: [...times(2, "a", "b"), ...times(2, "b", "a")] };
    expect(ask(rule, four)).toEqual(NOTHING);
    expect(ask(rule, four, { from: 4 }).found[0]!.title).toContain("4 lines");
    expect(ask(rule, PROBLEM[rule], { from: 6 })).toEqual(NOTHING);
  });

  it("a component's line counts for its container, and one inside a container for none", () => {
    const containers = [box("a", {}, { components: boxes("a1", "a2") }), box("b", {}, { components: boxes("b1") })];
    const lines = [line("a1", "b1"), line("a2", "b"), line("a", "b1"), line("b1", "a1"), ...times(9, "a1", "a2")];
    expect(ask(rule, { containers, lines })).toEqual(NOTHING);
    const r = ask(rule, { containers, lines: [...lines, line("b", "a")] });
    expect(r.found[0]!.title).toMatch(/5 lines.*"A".*"B"/);
  });

  it("each pair is counted by itself, and a person is no container", () => {
    expect(ask(rule, { people: boxes("ana"), containers: boxes("a", "b", "c"), lines: [...times(3, "a", "b"), ...times(3, "a", "c"), ...times(3, "b", "c"), ...times(9, "ana", "a")] })).toEqual(
      NOTHING,
    );
    expect(ask(rule, { containers: boxes("a", "b", "c"), lines: [...times(5, "a", "b"), ...times(5, "c", "a")] }).targets).toEqual(["a--b", "c--a"]);
  });

  describe("lines at a whole software system", () => {
    const at = (...lines: Obj[]): Parts => ({ people: boxes("ana"), containers: boxes("a", "b"), systems: [system("bank", "gate", "till"), outside("mail")], lines });

    it("could make up the limit with those of a pair, or by themselves: said with the pair, and nothing is found", () => {
      const UNSURE: [Parts, RegExp][] = [
        [at(...times(4, "a", "gate"), line("a", "bank")), /5 or more.*: A and GATE\./],
        [at(...times(2, "a", "gate"), ...times(2, "gate", "a"), line("bank", "a")), /5 or more.*: A and GATE\./],
        [at(...times(3, "a", "gate"), line("a", "bank"), line("shop", "gate")), /5 or more.*: A and GATE\./],
        [at(...times(5, "a", "bank")), /5 or more.*: A and BANK\./],
      ];
      for (const [parts, words] of UNSURE) {
        const r = ask(rule, parts);
        expect(r.found, String(words)).toEqual([]);
        expect(r.notChecked, String(words)).toEqual([expect.stringMatching(words)]);
      }
      expect(ask(rule, at(...times(2, "a", "gate"), line("a", "bank")), { from: 3 }).notChecked).toEqual([expect.stringMatching(/3 or more.*: A and GATE\./)]);
    });

    const ENOUGH_SAID: [string, Parts][] = [
      ["even with them there are too few", at(...times(3, "a", "gate"), line("a", "bank"))],
      ["each container alone has too few with them", at(...times(2, "a", "gate"), ...times(2, "a", "till"), ...times(2, "a", "bank"))],
      ["they are of another container", at(...times(4, "a", "gate"), line("b", "bank"))],
      ["they are of a person", at(...times(4, "a", "gate"), ...times(9, "ana", "bank"))],
      ["it is the system both are in", at(...times(4, "a", "b"), ...times(9, "a", "shop"))],
    ];
    it.each(ENOUGH_SAID)("say nothing when %s", (_, parts) => {
      expect(ask(rule, parts)).toEqual(NOTHING);
    });

    it("those of a container and those of its own system add up: said when they make the limit, and not with one fewer", () => {
      const at = (own: number, whole: number): Parts => ({ containers: boxes("a", "b"), systems: [system("bank", "gate")], lines: [...times(own, "a", "bank"), ...times(whole, "shop", "bank")] });
      const r = ask(rule, at(3, 2));
      expect(r.found).toEqual([]);
      expect(r.notChecked).toEqual([expect.stringMatching(/^Lines stop at a whole software system.* 5 or more .*: A and BANK\./)]);
      for (const [own, whole] of [
        [3, 1],
        [2, 2],
        [0, 3],
      ] as const)
        expect(ask(rule, at(own, whole))).toEqual(NOTHING);
      // Those of another container are not its own.
      const { lines = [], ...rest } = at(3, 0);
      expect(ask(rule, { ...rest, lines: [...lines, ...times(2, "b", "bank")] })).toEqual(NOTHING);
    });

    it("say nothing of a pair that is found without them, and a system drawn without containers is counted as one", () => {
      const r = ask(rule, at(...times(5, "a", "gate"), line("a", "bank")));
      expect([r.targets, r.notChecked]).toEqual([["a--gate"], []]);
      const whole = ask(rule, at(...times(5, "a", "mail")));
      expect(whole.found[0]!.title).toMatch(/5 lines.*"A".*"MAIL"/);
      // Somebody else's system cannot become a part of a container.
      expect(whole.found[0]!.detail).not.toContain("one container");
      expect(whole.lines).toEqual([expect.stringMatching(/1 pair of boxes .*: A and MAIL\.$/)]);
      expect(whole.notChecked).toEqual([]);
    });
  });

  it("an acknowledgement silences it until there are fewer lines, and stays while one stops at the whole system", () => {
    expectAcknowledgeable(rule, {
      mend: (idx) => void idx.el("a").relationships.pop(),
      blind: [
        (idx, ws) => {
          // B moves into a system of its own, and one line of A stops there.
          const shop = ws.model.softwareSystems[0]!;
          const b = shop.containers!.pop()!;
          ws.model.softwareSystems.push({ ...shop, id: "bank", name: "BANK", relationships: [], containers: [b] });
          idx.rel("a--b-3").destinationId = "bank";
        },
      ],
    });
  });
});

describe("a long chain of calls that wait", () => {
  const rule = "runtime/long-chain";
  const ALL = ["a", "b", "c", "d", "e", "f", "g"];
  /** A flow over these lines, in the order of `steps` (the lines' own order when left out). */
  const flowOver = (lines: Obj[], steps?: Parameters<typeof flow>[1], more: Parts = {}): Parts => ({
    containers: boxes(...ALL),
    ...more,
    lines,
    flows: [flow("buy", steps ?? lines.map((l) => `${String(l.sourceId)}--${String(l.destinationId)}`))],
  });

  it("is found once, at the flow, with the way it goes", () => {
    const { found, lines, notChecked } = ask(rule, PROBLEM[rule]);
    const target = { type: "diagram", id: "buy" } as const;
    expect(found).toMatchObject([{ id: findingId(rule, target, []), target, severity: "warning", class: "approximate" }]);
    expect(found[0]!.title).toMatch(/"BUY".* 4 calls in a row/);
    expect(found[0]!.detail).toContain("A → B → C → D → E");
    expect(found[0]!.evidence.map((e) => e.element)).toEqual(["a", "b", "c", "d", "e"]);
    expect(found[0]!.evidence[0]!.fact).toBe("starts the chain");
    expect(found[0]!.evidence[1]!.fact).toMatch(/^asked in step 1, and the one before it waits for the answer: the (technology of its line is|kind of its line is) /);
    expect(lines).toEqual([expect.stringContaining("A → B → C → D → E")]);
    expect(notChecked).toEqual([]);
  });

  it("the limit is how many calls in a row it takes", () => {
    const three = flowOver(calls("a", "b", "c", "d"));
    expect(ask(rule, three)).toEqual(NOTHING);
    expect(ask(rule, three, { from: 3 }).found[0]!.title).toContain("3 calls");
    expect(ask(rule, PROBLEM[rule], { from: 5 })).toEqual(NOTHING);
  });

  it("each flow is found by itself, once, however many chains it has", () => {
    const lines = calls("a", "b", "c", "d", "e", "f");
    const flows = [flow("one", way("a", "b", "c", "d", "e")), flow("two", way("a", "b", "c", "d")), flow("three", [...way("a", "b", "c", "d", "e", "f"), ...way("a", "b", "c", "d", "e", "f")])];
    const r = ask(rule, { containers: boxes(...ALL), lines, flows });
    expect(r.targets).toEqual(["one", "three"]);
    expect(r.found[1]!.title).toContain("5 calls");
  });

  it("a call waits by the kind of its line, and by its technology when no kind is set", () => {
    const step = (from: string, to: string, technology: string, kind?: string): Obj => line(from, to, {}, { technology }, kind ? { kind } : {});
    const waits = [step("a", "b", "gRPC"), step("b", "c", "JSON/HTTPS"), step("c", "d", "Homemade", "sync-api"), step("d", "e", "SQL")];
    expect(ask(rule, flowOver(waits)).found[0]!.title).toContain("4 calls");
    // The last one names HTTPS, but its kind says that nobody waits.
    expect(ask(rule, flowOver([...waits.slice(0, 3), step("d", "e", "HTTPS", "async-message")]))).toEqual(NOTHING);
  });

  const message = (from: string, to: string): Obj => line(from, to, {}, { technology: "Kafka" });
  const NEAR: [string, Parts][] = [
    ["one container that asks four others, one after the other", flowOver(["b", "c", "d", "e"].flatMap((to) => calls("a", to)))],
    ["a call that was answered before the next one", flowOver([...calls("a", "b", "c", "d", "e"), ...calls("b", "d")], ["a--b", "b--c", { reply: "b--c" }, "b--d", "d--e"])],
    ["what a container does after it answered", flowOver(calls("a", "b", "c", "d", "e"), ["a--b", "b--c", { reply: "b--c" }, "c--d", "d--e"])],
    ["a call whose asker went on to something else, with no answer drawn", flowOver([...calls("a", "b", "c", "d", "e"), ...calls("a", "f")], ["a--b", "b--c", "a--f", "c--d", "d--e"])],
    ["a message in between, that nobody waits for", flowOver([...calls("a", "b", "c"), message("c", "d"), ...calls("d", "e", "f")])],
    ["the call of a person, who is no container", flowOver(calls("ana", "a", "b", "c", "d"), undefined, { people: boxes("ana") })],
    ["steps inside one container", flowOver(calls("a1", "a2", "a3", "b", "c", "d"), undefined, { containers: [box("a", {}, { components: boxes("a1", "a2", "a3") }), ...boxes("b", "c", "d")] })],
    ["a step at a whole system whose containers are in the model", flowOver(calls("a", "b", "c", "d", "bank"), undefined, { systems: [system("bank", "gate")] })],
  ];
  it.each(NEAR)("does not count %s", (_, parts) => {
    expect(ask(rule, parts)).toEqual(NOTHING);
  });

  it("goes on through answers that come at the end, over components of other containers, and starts anew after a message", () => {
    const there = way("a", "b", "c", "d", "e");
    expect(ask(rule, flowOver(calls("a", "b", "c", "d", "e"), [...there, ...[...there].reverse().map((reply) => ({ reply }))])).found[0]!.title).toContain("4 calls");
    const parts = { containers: [box("a", {}, { components: boxes("a1") }), box("b", {}, { components: boxes("b1", "b2") }), ...boxes("c", "d", "e")] };
    expect(ask(rule, flowOver(calls("a1", "b1", "b2", "c", "d", "e"), undefined, parts)).found[0]!.evidence.map((e) => e.element)).toEqual(["a", "b", "c", "d", "e"]);
    const r = ask(rule, flowOver([...calls("a", "b"), message("b", "c"), ...calls("c", "d", "e", "f", "g")]));
    expect(r.found[0]!.evidence.map((e) => e.element)).toEqual(["c", "d", "e", "f", "g"]);
  });

  it("a step back to the one that waits is its answer, also as a line of its own; to one that does not wait it is a call", () => {
    const round = flowOver(calls("web", "api", "db", "api", "web"), undefined, { containers: boxes("web", "api", "db") });
    expect(ask(rule, round, { from: 3 })).toEqual(NOTHING);
    expect(ask(rule, round, { from: 2 }).found[0]!.title).toContain("2 calls");
    // After the answer the one that asked goes on, one deep.
    const on = flowOver([...calls("a", "b", "c", "b"), ...calls("b", "d", "e")]);
    expect(ask(rule, on)).toEqual(NOTHING);
    expect(ask(rule, on, { from: 3 }).found[0]!.evidence.map((e) => e.element)).toEqual(["a", "b", "d", "e"]);
    // What the one that answered does then, nobody waits for.
    const later = flowOver([...calls("a", "b", "a"), ...calls("b", "c", "d", "e")]);
    expect(ask(rule, later)).toEqual(NOTHING);
    expect(ask(rule, later, { from: 3 }).found[0]!.evidence.map((e) => e.element)).toEqual(["b", "c", "d", "e"]);
    // Nobody waits for a message, so what comes back is no answer.
    const back = ask(rule, flowOver([message("a", "b"), ...calls("b", "a", "c", "d", "e")]));
    expect(back.found[0]!.evidence.map((e) => e.element)).toEqual(["b", "a", "c", "d", "e"]);
  });

  it("a line with no kind and no technology that says one: said when the chain would be long enough with it", () => {
    const lines = [...calls("a", "b", "c", "d"), line("d", "e", {}, { technology: "Homemade" })];
    const r = ask(rule, flowOver(lines));
    expect(r.found).toEqual([]);
    expect(r.notChecked).toEqual([expect.stringMatching(/1 flow .*4 or more calls.*"BUY"/)]);
    expect(ask(rule, flowOver(lines.slice(1)))).toEqual(NOTHING);
    // Long enough without it: found, and nothing is left to say.
    const long = ask(rule, flowOver([...calls("a", "b", "c", "d", "e"), line("e", "f")]));
    expect([long.targets, long.notChecked]).toEqual([["buy"], []]);
  });

  it("an acknowledgement silences it until a call is a message, and stays while a line does not say what it is", () => {
    expectAcknowledgeable(rule, {
      mend: (idx) => setProp(idx.rel("c--d"), "dp.kind", "async-message"),
      blind: [(idx) => (idx.rel("c--d").technology = "")],
    });
  });
});

describe("events that go round in a loop", () => {
  const rule = "runtime/event-loop";

  it("are found once, at what holds the first topic, with the way round", () => {
    const { found, lines, notChecked } = ask(rule, PROBLEM[rule]);
    expect(found).toMatchObject([{ id: findingId(rule, element("bus"), ["t1"]), target: element("bus"), severity: "warning", class: "computed" }]);
    expect(found[0]!.title).toMatch(/loop.*"t1"/);
    expect(found[0]!.detail).toContain('"t1" → B → "t2" → A → "t1"');
    expect(found[0]!.evidence).toEqual([
      { element: "b", fact: 'reads "t1"; creates "t2"' },
      { element: "a", fact: 'reads "t2"; creates "t1"' },
      { element: "bus", fact: 'holds "t1", "t2"' },
    ]);
    expect(lines).toEqual([expect.stringContaining('"t1" → B → "t2" → A → "t1"')]);
    expect(notChecked).toEqual([]);
  });

  it("the first topic is the first in the model, over all queues", () => {
    const lines = [line("a", "out", { back: "C", other: "C" }), line("b", "out", { back: "R" }), line("b", "in", { forth: "C" }), line("a", "in", { forth: "R" })];
    const of = (...queues: Obj[]) => ask(rule, { containers: [...boxes("a", "b"), ...queues], lines }).found.map((f) => f.id);
    expect(of(queue("out", "other", "back"), queue("in", "forth"))).toEqual([findingId(rule, element("out"), ["back"])]);
    expect(of(queue("in", "forth"), queue("out", "other", "back"))).toEqual([findingId(rule, element("in"), ["forth"])]);
  });

  it("a container that reads and writes the same topic is one at once, over whichever of its components and lines", () => {
    const one = ask(rule, { containers: [...boxes("a"), queue("bus", "t1")], lines: [line("a", "bus", { t1: "CR" })] });
    expect(one.found[0]!.title).toMatch(/"A" reads .*"t1" and writes to it/);
    expect(one.found[0]!.evidence[0]).toEqual({ element: "a", fact: 'reads "t1"; creates "t1"' });
    // The queue calls the reader: the letters are the reader's all the same.
    const parts = ask(rule, { containers: [box("a", {}, { components: boxes("a1", "a2") }), queue("bus", "t1")], lines: [line("a1", "bus", { t1: "U" }), line("bus", "a2", { t1: "R" })] });
    expect(parts.found.map((f) => f.id)).toEqual(one.found.map((f) => f.id));
  });

  it("a long way round names three containers and counts the rest", () => {
    const round = (...ids: string[]): string => {
      const topics = ids.map((_, i) => `t${i + 1}`);
      const lines = ids.map((id, i) => line(id, "bus", { [topics[i] ?? ""]: "R", [topics[(i + 1) % ids.length] ?? ""]: "C" }));
      const { found } = ask(rule, { containers: [...boxes(...ids), queue("bus", ...topics)], lines });
      expect(found.map((f) => f.id)).toEqual([findingId(rule, element("bus"), ["t1"])]);
      return found[0]!.detail;
    };
    expect(round("a", "b", "c")).toContain('The way round: "t1" → A → "t2" → B → "t3" → C → "t1".');
    expect(round("a", "b", "c", "d", "e")).toContain('The way round: "t1" → A → "t2" → B → "t3" → C → 2 more → "t1".');
  });

  it("two loops that have nothing to do with each other are two", () => {
    const r = ask(rule, { containers: [...boxes("a", "b"), queue("bus", "t1", "t2")], lines: [line("a", "bus", { t1: "CR" }), line("b", "bus", { t2: "RU" })] });
    expect(r.found.map((f) => f.id)).toEqual([findingId(rule, element("bus"), ["t1"]), findingId(rule, element("bus"), ["t2"])]);
  });

  const twoTopics = (a: Record<string, string>, b: Record<string, string>, ...more: Obj[]): Parts => ({
    containers: [...boxes("a", "b"), queue("bus", "t1", "t2")],
    lines: [line("a", "bus", a), line("b", "bus", b), ...more],
  });

  it("U writes as C does, and so does an old write, whose letters nobody chose", () => {
    expect(ask(rule, twoTopics({ t1: "U", t2: "R" }, { t1: "R", t2: "U" })).targets).toEqual(["bus"]);
    const old = ask(rule, twoTopics({ t1: "old", t2: "R" }, { t1: "R", t2: "C" }));
    expect(old.found[0]!.evidence.find((e) => e.element === "a")!.fact).toMatch(/reads "t2"; writes "t1" \(an old write/);
  });

  const NEAR: [string, Parts][] = [
    ["events that end somewhere", twoTopics({ t1: "C" }, { t1: "R", t2: "C" })],
    ["a container that only takes events out of what it reads", twoTopics({ t1: "RD" }, { t1: "C" })],
    ["a way back that is a call and no event", twoTopics({ t1: "C" }, { t1: "R" }, ...calls("b", "a"))],
    ["a table that a container reads and writes", { containers: [...boxes("a"), ordersDb], lines: [line("a", "db", { orders: "CRUD" })] }],
    [
      "a way back over a person, who is no container",
      { people: boxes("ana"), containers: [...boxes("a"), queue("bus", "t1", "t2")], lines: [line("a", "bus", { t1: "C", t2: "R" }), line("ana", "bus", { t1: "R", t2: "C" })] },
    ],
  ];
  it.each(NEAR)("leaves alone %s", (_, parts) => {
    expect(ask(rule, parts)).toEqual(NOTHING);
  });

  it("a line between a container and a queue that has no letters: said, with the line", () => {
    const r = ask(rule, twoTopics({ t1: "C", t2: "R" }, {}));
    expect(r.found).toEqual([]);
    expect(r.notChecked).toEqual([expect.stringMatching(/1 line between a container and a queue has no data letters.*B → BUS/)]);
    // A line between two containers that are no queue needs no letters for this, nor does a person's.
    expect(ask(rule, twoTopics({ t1: "C" }, { t1: "R" }, ...calls("a", "b")))).toEqual(NOTHING);
    expect(ask(rule, { people: boxes("ana"), containers: [...boxes("a"), queue("bus", "t1")], lines: [line("a", "bus", { t1: "C" }), line("ana", "bus")] })).toEqual(NOTHING);
    // Of a whole system somebody has to say it too.
    const whole = ask(rule, { containers: [...boxes("a"), queue("bus", "t1")], systems: [system("bank", "gate")], lines: [line("a", "bus", { t1: "C" }), line("bank", "bus")] });
    expect(whole.notChecked).toEqual([expect.stringMatching(/no data letters.*: BANK → BUS\./)]);
  });

  describe("a whole software system that reads or writes topics", () => {
    const at = (a: Record<string, string>, bank: Record<string, string>, ...more: Obj[]): Parts => ({
      containers: [...boxes("a"), queue("bus", "t1", "t2", "t3")],
      systems: [system("bank", "gate", "till")],
      lines: [line("a", "bus", a), line("bank", "bus", bank), ...more],
    });

    it("could close a loop, by itself or with what its containers do: said with the system, and nothing is found", () => {
      const UNSURE: Parts[] = [
        at({ t1: "C", t2: "R" }, { t1: "R", t2: "C" }),
        { containers: [queue("bus", "t1")], systems: [system("bank", "gate")], lines: [line("bank", "bus", { t1: "CR" })] },
        at({ t1: "C", t2: "R" }, { t1: "R" }, line("gate", "bus", { t2: "C" })),
      ];
      for (const parts of UNSURE) {
        const r = ask(rule, parts);
        expect(r.found).toEqual([]);
        expect(r.notChecked).toEqual([expect.stringMatching(/^1 whole software system reads or writes topics.*loop.*: BANK\./)]);
      }
    });

    const ENOUGH_SAID: [string, Parts][] = [
      ["it only reads", at({ t1: "C", t2: "C" }, { t1: "R", t2: "R" })],
      ["it only writes", at({ t1: "R" }, { t1: "C", t2: "C" })],
      ["what it writes leads nowhere", at({ t1: "C" }, { t1: "R", t2: "C" })],
      ["the way back would be over a topic it has nothing to do with", at({ t1: "C", t2: "R" }, { t1: "R", t3: "C" })],
    ];
    it.each(ENOUGH_SAID)("is no loop when %s", (_, parts) => {
      expect(ask(rule, parts)).toEqual(NOTHING);
    });

    it("says nothing more of a loop that is found without it, and something of another one", () => {
      const known = [line("till", "bus", { t1: "R", t2: "C" })];
      const same = ask(rule, at({ t1: "C", t2: "R" }, { t1: "R", t2: "C" }, ...known));
      expect([same.targets, same.notChecked]).toEqual([["bus"], []]);
      const another = ask(rule, at({ t1: "C", t2: "R" }, { t3: "CR" }, ...known));
      expect(another.found.map((f) => f.id)).toEqual([findingId(rule, element("bus"), ["t1"])]);
      expect(another.notChecked).toEqual([expect.stringMatching(/^1 whole software system/)]);
    });
  });

  it("an acknowledgement silences it until the way back is gone, and stays while a line has no letters", () => {
    expectAcknowledgeable(rule, {
      mend: (idx) => setProp(idx.rel("b--bus"), "dp.data.access", accessOf({ asset: "t1", mode: "read", ops: "R" })),
      blind: [(idx) => setProp(idx.rel("b--bus"), "dp.data.access", null), noSymbol],
    });
  });
});

describe("a queue that only its technology calls one", () => {
  const RULES = ["runtime/event-loop", "runtime/unread-topic"] as const;
  const sends = line("a", "bus", { t1: "C" });
  const SAID = expect.stringMatching(/^1 container has the technology of a queue but no symbol.*: BUS\./) as string;

  it.each(RULES)("%s says so where that hides what it holds, and finds nothing", (rule) => {
    for (const technology of ["RabbitMQ", "Apache Kafka 3.7", "Amazon SQS"]) {
      const r = ask(rule, { containers: [...boxes("a"), byTechnology(technology, "queue", "t1")], lines: [line("a", "bus", { t1: rule === "runtime/event-loop" ? "CR" : "C" })] });
      expect(r.found, technology).toEqual([]);
      expect(r.notChecked, technology).toEqual([SAID]);
    }
    // It holds nothing, but nobody says what the line to it is about.
    expect(ask(rule, { containers: [...boxes("a"), box("bus", {}, { technology: "Kafka" })], lines: [line("a", "bus")] }).notChecked).toEqual([SAID]);
  });

  it.each(RULES)("%s says nothing where all it holds is called a topic and every line has letters: those are looked at", (rule) => {
    const kafka = byTechnology("Kafka", "topic", "t1");
    expect(ask(rule, { containers: [...boxes("a", "b"), kafka], lines: [sends, line("b", "bus", { t1: "R" })] })).toEqual(NOTHING);
    const seen = ask(rule, { containers: [...boxes("a"), kafka], lines: rule === "runtime/event-loop" ? [line("a", "bus", { t1: "CR" })] : [sends] });
    expect([seen.targets, seen.notChecked]).toEqual([["bus"], []]);
  });

  it.each(RULES)("%s: a line without letters at one that holds only topics is said as at any queue, and nothing of its symbol", (rule) => {
    const at = (kind: string): Parts => ({ containers: [...boxes("a", "b"), byTechnology("Kafka", kind, "t1")], lines: [sends, line("b", "bus")] });
    const r = ask(rule, at("topic"));
    expect(r.found).toEqual([]);
    expect(r.notChecked).toEqual([
      rule === "runtime/event-loop"
        ? expect.stringMatching(/^1 line between a container and a queue has no data letters.*: B → BUS\./)
        : expect.stringMatching(/^Nothing seems to read 1 topic.*: "t1" of "BUS"\./),
    ]);
    // Where dp does not know that it holds topics, that is what it says.
    expect(ask(rule, at("queue")).notChecked).toEqual([SAID]);
  });

  it.each(RULES)("%s: the same where no line of the model has letters", (rule) => {
    const at = (kind: string): Parts => ({ containers: [...boxes("a", "b"), byTechnology("Kafka", kind, "t1")], lines: [line("a", "bus"), line("b", "bus")] });
    expect(ask(rule, at("topic")).notChecked).toEqual([
      rule === "runtime/event-loop"
        ? expect.stringMatching(/^2 lines between a container and a queue have no data letters.*: A → BUS, B → BUS\./)
        : expect.stringMatching(/^Nothing seems to read 1 topic.*: "t1" of "BUS"\./),
    ]);
    expect(ask(rule, at("queue")).notChecked).toEqual([SAID]);
  });

  it.each(RULES)("%s says nothing of another symbol or technology, nor of a queue that nothing is said about", (rule) => {
    const OTHERS = [
      { ...byTechnology("Kafka", "queue", "t1"), ...dp({ archType: "service", data: [{ name: "t1", kind: "queue" }] }) },
      byTechnology("Node.js", "queue", "t1"),
      byTechnology("Node.js, Kafka", "queue", "t1"),
    ];
    for (const other of OTHERS) expect(ask(rule, { containers: [...boxes("a"), other], lines: [sends] })).toEqual(NOTHING);
    expect(ask(rule, { containers: [...boxes("a"), box("bus", {}, { technology: "Kafka" })], lines: [] })).toEqual(NOTHING);
  });
});

describe("a topic named at a part of a queue", () => {
  const t1 = { name: "t1", kind: "topic" };
  /** The queue lists the topic, or its one part does, and the lines name it at the other of the two. */
  const LISTED: [by: string, bus: Obj, holder: string][] = [
    ["the queue, and a line is at a part of it", { ...queue("bus", "t1"), components: boxes("part", "other") }, "bus"],
    ["one part of the queue, and a line is at the queue", { ...queue("bus"), components: [box("part", { data: [t1] }), box("other")] }, "part"],
  ];

  it.each(LISTED)("is the topic of that name listed by %s", (_, bus, holder) => {
    const containers = [...boxes("a", "b"), bus];
    expect(ask("runtime/unread-topic", { containers, lines: [line("a", "part", { t1: "C" }), line("b", "bus", { t1: "R" })] })).toEqual(NOTHING);
    expect(ask("runtime/unread-topic", { containers, lines: [line("a", "bus", { t1: "C" }), line("b", "part", { t1: "R" })] })).toEqual(NOTHING);
    // Also where the queue calls the reader, from the one of the two that does not list it.
    const calling = holder === "bus" ? "part" : "bus";
    expect(ask("runtime/unread-topic", { containers, lines: [line("a", holder, { t1: "C" }), line(calling, "b", { t1: "R" })] })).toEqual(NOTHING);
    const unread = ask("runtime/unread-topic", { containers, lines: [line("a", "part", { t1: "C" }), line("b", "bus", { t1: "U" })] });
    expect(unread.found.map((f) => f.id)).toEqual([findingId("runtime/unread-topic", element(holder), ["t1"])]);
    expect(unread.found[0]!.evidence.map((e) => e.element)).toEqual(["a", "b"]);
    const loop = ask("runtime/event-loop", { containers, lines: [line("a", "part", { t1: "C" }), line("a", "bus", { t1: "R" })] });
    expect(loop.found.map((f) => f.id)).toEqual([findingId("runtime/event-loop", element(holder), ["t1"])]);
  });

  it("that no part of the queue lists is one topic, at whichever part the lines name it", () => {
    const containers = [...boxes("a", "b"), { ...queue("bus"), components: boxes("part", "other") }];
    const PLACES = ["bus", "part", "other"];
    for (const from of PLACES)
      for (const to of PLACES)
        expect(ask("runtime/unread-topic", { containers, lines: [line("a", from, { t1: "C" }), line("b", to, { t1: "R" })] }), `written at ${from}, read at ${to}`).toEqual(NOTHING);
    const loop = ask("runtime/event-loop", { containers, lines: [line("a", "part", { t1: "C" }), line("a", "bus", { t1: "R" })] });
    expect(loop.found).toHaveLength(1);
    const unread = ask("runtime/unread-topic", { containers, lines: [line("a", "part", { t1: "C" }), line("b", "bus", { t2: "R" })] });
    expect(unread.found.map((f) => f.id)).toEqual([findingId("runtime/unread-topic", element("part"), ["t1"])]);
    // The same where the queue calls both.
    const called = (topic: string): Parts => ({ containers, lines: [line("part", "a", { t1: "C" }), line("bus", "b", { [topic]: "R" })] });
    expect(ask("runtime/unread-topic", called("t1"))).toEqual(NOTHING);
    expect(ask("runtime/unread-topic", called("t2")).found.map((f) => f.id)).toEqual([findingId("runtime/unread-topic", element("part"), ["t1"])]);
  });

  describe("that two parts of the queue list", () => {
    const rule = "runtime/unread-topic";
    const at = (writes: string, reads: string, topic = "t1"): Parts => ({
      containers: [...boxes("a", "b"), { ...queue("bus"), components: [box("p1", { data: [t1] }), box("p2", { data: [t1] }), box("p3")] }],
      lines: [line("a", writes, { t1: "C" }), line("b", reads, { [topic]: "R" })],
    });

    it("may be the one that something reads at the queue, or at a part that does not list it: said, and nothing is found", () => {
      const UNSURE: [writes: string, reads: string, holder: string][] = [
        ["p1", "bus", "p1"],
        ["p1", "p3", "p1"],
        ["p2", "bus", "p2"],
        ["bus", "p1", "bus"],
      ];
      for (const [writes, reads, holder] of UNSURE) {
        const r = ask(rule, at(writes, reads));
        expect(r.found).toEqual([]);
        expect(r.notChecked).toEqual([expect.stringMatching(/^Nothing seems to read 1 topic, but something reads one of that name at another part of the same queue/)]);
        expect(r.notChecked[0]).toContain(`: "t1" of "${holder.toUpperCase()}".`);
        expect(skippedBy(rule, at(writes, reads))).toEqual([`${holder}: t1`]);
      }
    });

    it("are two topics: written at one and read at the other is found, and so is one of another name", () => {
      for (const parts of [at("p1", "p2"), at("p1", "bus", "t2")]) {
        const r = ask(rule, parts);
        expect(r.found.map((f) => f.id)).toEqual([findingId(rule, element("p1"), ["t1"])]);
        expect(r.notChecked).toEqual([]);
      }
      expect(ask(rule, at("p1", "p1"))).toEqual(NOTHING);
    });

    it("is the queue's own where the queue lists it as well, at a part that does not list it", () => {
      const bus = { ...queue("bus", "t1"), components: [box("p1", { data: [t1] }), box("p3")] };
      expect(ask(rule, { ...at("bus", "p3"), containers: [...boxes("a", "b"), bus] })).toEqual(NOTHING);
      expect(ask(rule, { ...at("p1", "p3"), containers: [...boxes("a", "b"), bus] }).targets).toEqual(["p1"]);
    });
  });

  it("is not one of another name, nor of another queue", () => {
    const containers = [...boxes("a", "b"), { ...queue("bus", "t1"), components: boxes("part") }, queue("far", "t1")];
    const other = ask("runtime/unread-topic", { containers, lines: [line("a", "bus", { t1: "C" }), line("b", "part", { t2: "R" })] });
    expect(other.found.map((f) => f.id)).toEqual([findingId("runtime/unread-topic", element("bus"), ["t1"])]);
    expect(ask("runtime/unread-topic", { containers, lines: [line("a", "part", { t1: "C" }), line("b", "far", { t1: "R" })] }).targets).toEqual(["bus"]);
  });
});

describe("a queue beside a copy from the catalog, which may list the data itself", () => {
  const linked = box("b", { catalog: "shared" });
  const RULES = ["runtime/event-loop", "runtime/unread-topic"] as const;

  it("what the copy reads from the queue is the topic of that name", () => {
    const at = (bus: Obj, ...more: Obj[]): Parts => ({
      containers: [...boxes("a"), linked, bus],
      lines: [line("a", "bus", { t1: "C", ...(more.length ? { t2: "R" } : {}) }), line("bus", "b", { t1: "R" }), ...more],
    });
    for (const rule of RULES) expect(ask(rule, at(queue("bus"))), rule).toEqual(NOTHING);
    // Events go round over the copy when it writes back.
    const loop = ask("runtime/event-loop", at(queue("bus", "t2"), line("b", "bus", { t2: "C" })));
    expect(loop.targets).toEqual(["bus"]);
    expect(loop.found[0]!.evidence.map((e) => e.element)).toEqual(expect.arrayContaining(["a", "b"]));
    expect(ask("runtime/unread-topic", at(queue("bus", "t2"), line("b", "bus", { t2: "C" })))).toEqual(NOTHING);
    // The same where the queue lists nothing: a line from the copy says what the copy does.
    for (const t of ["t1", "t2"]) {
      const parts = at(queue("bus"), line("b", "bus", { [t]: "C" }));
      expect(ask("runtime/event-loop", parts).targets, t).toEqual(["bus"]);
      expect(ask("runtime/unread-topic", parts), t).toEqual(NOTHING);
    }
    // Another name is another topic.
    const other = ask("runtime/unread-topic", { containers: [...boxes("a"), linked, queue("bus")], lines: [line("a", "bus", { t1: "C" }), line("bus", "b", { t3: "R" })] });
    expect(other.found.map((f) => f.id)).toEqual([findingId("runtime/unread-topic", element("bus"), ["t1"])]);
  });

  it("what the queue writes to the copy is data of the copy, and no topic", () => {
    const lines = [line("bus", "b", { customers: "C" })];
    for (const rule of RULES) expect(ask(rule, { containers: [linked, queue("bus")], lines }), rule).toEqual(NOTHING);
    // Of a container that is no copy dp sees that it lists no such data.
    expect(ask("runtime/unread-topic", { containers: [...boxes("b"), queue("bus")], lines }).targets).toEqual(["bus"]);
  });
});

describe("a topic that nobody reads", () => {
  const rule = "runtime/unread-topic";
  /** A sends to the topic, and this happens beside it. */
  const sent = (more: Parts = {}, letters = "C"): Parts => ({
    ...more,
    containers: [...boxes("a", "b"), queue("bus", "t1", "t2"), ...(more.containers ?? [])],
    lines: [line("a", "bus", { t1: letters }), ...(more.lines ?? [])],
  });

  it("is found once, at what holds it, with who writes to it", () => {
    const { found, lines, notChecked } = ask(rule, PROBLEM[rule]);
    expect(found).toMatchObject([
      { id: findingId(rule, element("bus"), ["t1"]), target: element("bus"), severity: "warning", class: "computed", title: expect.stringMatching(/"t1" of "BUS"/) as string },
    ]);
    expect(found[0]!.evidence).toEqual([{ element: "a", fact: "creates it" }]);
    expect(lines).toEqual([expect.stringMatching(/1 topic .*"t1" of BUS/)]);
    expect(notChecked).toEqual([]);
  });

  it("each topic is found by itself, sent with C, with U, or by an old write", () => {
    const r = ask(rule, { containers: [...boxes("a", "b"), queue("bus", "t1", "t2", "t3", "t4")], lines: [line("a", "bus", { t1: "C", t2: "U", t3: "old", t4: "C" }), line("b", "bus", { t4: "R" })] });
    expect(r.found.map((f) => f.id)).toEqual(["t1", "t2", "t3"].map((t) => findingId(rule, element("bus"), [t])));
  });

  const READERS: [string, Parts][] = [
    ["another container", { lines: [line("b", "bus", { t1: "R" })] }],
    ["a container that the queue calls", { lines: [line("bus", "b", { t1: "R" })] }],
    ["a component", { containers: [box("c", {}, { components: boxes("c1") })], lines: [line("c1", "bus", { t1: "R" })] }],
    ["the container that writes it", { lines: [line("a", "bus", { t1: "R" })] }],
    ["a person", { people: boxes("ana"), lines: [line("ana", "bus", { t1: "R" })] }],
    ["a software system from outside", { systems: [outside("bank")], lines: [line("bank", "bus", { t1: "R" })] }],
    ["a whole software system", { systems: [system("bank", "gate")], lines: [line("bank", "bus", { t1: "R" })] }],
  ];
  it.each(READERS)("is read by %s", (_, more) => {
    expect(ask(rule, sent(more))).toEqual(NOTHING);
  });

  it("is not told of a queue from outside or shared through the catalog: its readers may be outside this model", () => {
    const lines = [line("a", "bus", { t1: "C" })];
    expect(ask(rule, { containers: boxes("a"), systems: [{ ...queue("bus", "t1"), location: "External" }], lines })).toEqual(NOTHING);
    expect(ask(rule, { containers: boxes("a"), systems: [outside("bank", { containers: [queue("bus", "t1")] })], lines })).toEqual(NOTHING);
    const shared = { ...queue("bus"), ...dp({ archType: "queue", data: [{ name: "t1", kind: "topic" }], catalog: "bus" }) };
    expect(ask(rule, { containers: [...boxes("a"), shared], lines })).toEqual(NOTHING);
  });

  it("is not looked for where nothing writes, nor in a table", () => {
    expect(ask(rule, lettersElsewhere({ containers: [...boxes("a", "b"), queue("bus", "t1")], lines: calls("a", "b") }))).toEqual(NOTHING);
    expect(ask(rule, { containers: [...boxes("a"), queue("bus", "t1")], lines: [line("a", "bus", { t1: "D" })] })).toEqual(NOTHING);
    expect(ask(rule, { containers: [...boxes("a"), store("db", "database", ["log"])], lines: [line("a", "db", { log: "C" })] })).toEqual(NOTHING);
    // Data that neither of two containers lists is no topic either: none of them is a queue.
    expect(ask(rule, { containers: boxes("a", "b"), lines: [line("a", "b", { log: "C" })] })).toEqual(NOTHING);
  });

  it("a line at the queue that has no letters may be the reader: said, with the topic; one elsewhere says nothing", () => {
    const r = ask(rule, sent({ lines: [line("b", "bus", { t2: "R" }), line("b", "bus")] }));
    expect(r.found).toEqual([]);
    expect(r.notChecked).toEqual([expect.stringMatching(/1 topic.*no data letters.*: "t1" of "BUS"\./)]);
    const elsewhere = ask(rule, sent({ lines: calls("a", "b") }));
    expect([elsewhere.targets, elsewhere.notChecked]).toEqual([["bus"], []]);
  });

  it("a listed topic that nothing is known to write: said when a line without letters at what holds it may do both", () => {
    const parts = sent({ lines: [line("b", "bus")] });
    const r = ask(rule, parts);
    expect(r.found).toEqual([]);
    expect(r.notChecked).toEqual([expect.stringMatching(/2 topics.*no data letters.*: "t1" of "BUS", "t2" of "BUS"\./)]);
    expect(skippedBy(rule, parts)).toEqual(["bus: t1", "bus: t2"]);
    // At the queue of the part that lists it too, and not at another part; one that is read is in no doubt.
    const parted = { ...queue("bus"), components: [box("part", { data: [{ name: "t1", kind: "topic" }] }), box("other")] };
    const at = (...lines: Obj[]): Parts => lettersElsewhere({ containers: [...boxes("a", "b"), parted], lines });
    expect(ask(rule, at(line("b", "bus"))).notChecked).toEqual([expect.stringMatching(/1 topic.*: "t1" of "PART"\./)]);
    expect(ask(rule, at(line("b", "other")))).toEqual(NOTHING);
    expect(ask(rule, at(line("b", "bus"), line("a", "part", { t1: "R" })))).toEqual(NOTHING);
  });

  it("a listed topic where no line of the model has letters: said when a line is at the queue, and not without one", () => {
    const at = (...lines: Obj[]): Parts => ({ containers: [...boxes("a", "b"), queue("bus", "t1")], lines });
    const r = ask(rule, at(line("a", "bus")));
    expect(r.found).toEqual([]);
    expect(r.notChecked).toEqual([expect.stringMatching(/^Nothing seems to read 1 topic.*no data letters.*: "t1" of "BUS"\./)]);
    expect(ask(rule, at(...calls("a", "b")))).toEqual(NOTHING);
  });

  it("is not told of a topic that a part of a linked queue holds, and is of one that no copy holds", () => {
    const at = (linked: Obj): Parts => ({
      containers: [...boxes("a"), box("bus", { archType: "queue", ...linked }, { components: [box("part", { data: [{ name: "t1", kind: "topic" }] })] })],
      lines: [line("a", "part", { t1: "C" })],
    });
    expect(ask(rule, at({ catalog: "bus" }))).toEqual(NOTHING);
    expect(skippedBy(rule, at({ catalog: "bus" }))).toEqual(["part: t1"]);
    expect(ask(rule, at({})).targets).toEqual(["part"]);
  });

  it("an acknowledgement silences it until something reads the topic, and stays while a line has no letters", () => {
    expectAcknowledgeable(rule, {
      mend: (idx) => setProp(idx.rel("b--bus"), "dp.data.access", accessOf({ asset: "t1", mode: "read", ops: "R" })),
      blind: [(idx) => setProp(idx.rel("b--bus"), "dp.data.access", null), noSymbol],
    });
  });
});
