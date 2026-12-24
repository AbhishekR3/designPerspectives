/** The rules of the preset "Data" (Wave 8b): which containers write the same data in a store, which ones share a database, and who can read sensitive data; what each finds, leaves alone and cannot tell. With it, for these and the rules about run time and security: what switches each one on, and stored lists that cannot be read. */

import { describe, expect, it } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { buildIndex, setProp } from "../../src/core/modelEdits.js";
import { PRESET_IDS, PRESETS, presetsOf, type RuleId } from "../../src/shared/rules.js";
import {
  ask,
  box,
  boxes,
  cardsDb,
  DETECTORS,
  expectAcknowledgeable,
  lettersElsewhere,
  line,
  model,
  NOTHING,
  only,
  ordersDb,
  outside,
  PROBLEM,
  queue,
  ruleOn,
  rulesAfter,
  run,
  saidBy,
  skippedBy,
  store,
  system,
  times,
  type Obj,
  type Parts,
} from "./detectorFixture.js";

const element = (id: string) => ({ type: "element", id }) as const;
const accessOf = (...rows: Obj[]): string => JSON.stringify(rows);

describe("what switches a rule on", () => {
  it.each(DETECTORS)("%s runs in no project that did not ask for it: not with the rules dp starts with, nor with the other presets", (rule) => {
    const ws = model(PROBLEM[rule]);
    const others = (Object.keys(PRESETS) as (keyof typeof PRESETS)[]).filter((p) => !presetsOf(rule).includes(p));
    expect(saidBy(run(ws, rulesAfter(null)), rule)).toEqual(NOTHING);
    expect(saidBy(run(ws, only(...others)), rule)).toEqual(NOTHING);
  });

  it.each(DETECTORS)("%s runs with each preset that has it, and when it is switched on by itself", (rule) => {
    const ws = model(PROBLEM[rule]);
    expect(presetsOf(rule).length).toBeGreaterThan(0);
    for (const preset of presetsOf(rule)) expect(saidBy(run(ws, only(preset)), rule).found, preset).toHaveLength(1);
    expect(saidBy(run(ws, rulesAfter({ overrides: { [rule]: { off: false } } })), rule).found).toHaveLength(1);
  });

  it("has a problem here for every rule of the presets about data, events and security", () => {
    for (const preset of ["data", "event-driven", "security-basics"] as const) expect(DETECTORS).toEqual(expect.arrayContaining([...PRESETS[preset].rules]));
  });
});

describe("a stored list that cannot be read", () => {
  const ABOUT_DATA: RuleId[] = ["data/several-writers", "data/shared-database", "data/sensitive-readers", "runtime/event-loop", "runtime/unread-topic", "security/unencrypted-sensitive"];
  const LISTS: [key: string, of: string, rules: RuleId[]][] = [
    ["dp.data", "db", ABOUT_DATA],
    ["dp.data.access", "api--db", ABOUT_DATA],
    ["dp.sensitive", "api", ["security/unencrypted-sensitive"]],
    ["dp.sensitive", "api--db", ["security/unencrypted-sensitive"]],
  ];
  const everything = only("data", "microservices", "event-driven", "security-basics");

  it.each(LISTS)("%s of %s is said for each rule that reads it, and for no other of these", (key, of, rules) => {
    for (const raw of ["{}", '"orders"', "7", "not JSON"]) {
      const ws = model({ containers: [...boxes("api"), ordersDb], lines: [line("api", "db", { orders: "C" })] });
      const idx = buildIndex(ws);
      setProp(idx.elements.get(of) ?? idx.rel(of), key, raw);
      const r = run(ws, everything);
      const said = r.notChecked.filter((n) => n.reason.includes(`(${key} is not a list)`));
      expect(said, raw).toHaveLength(1);
      expect(said[0]!.rules.filter((rule) => (DETECTORS as readonly string[]).includes(rule)).sort(), raw).toEqual([...rules].sort());
    }
  });

  it("is not said of an empty list, nor of a list with an odd entry in it", () => {
    for (const raw of ["[]", '[7, null, {"name": "orders"}]']) {
      const ws = model({ containers: [box("api"), box("db")] });
      setProp(buildIndex(ws).el("db"), "dp.data", raw);
      expect(
        run(ws, everything).notChecked.filter((n) => n.reason.includes("dp.data")),
        raw,
      ).toEqual([]);
    }
  });
});

describe("a technology that is no text, in a file edited by hand", () => {
  const withTechnology = (parts: Parts, technology: unknown): Parts => {
    const set = (o: Obj): Obj => ({
      ...o,
      technology,
      ...(o.containers ? { containers: (o.containers as Obj[]).map(set) } : {}),
      ...(o.components ? { components: (o.components as Obj[]).map(set) } : {}),
    });
    return { ...parts, containers: parts.containers?.map(set), lines: parts.lines?.map(set) };
  };

  it.each(DETECTORS)("%s takes it for none, and every other check goes on too", (rule) => {
    // Without symbols, so that the technology of a container is asked for as well.
    const plain = { ...PROBLEM[rule], containers: PROBLEM[rule].containers.map((c) => ({ ...c, properties: { ...(c.properties as Obj), "dp.archType": undefined } })) };
    for (const parts of [PROBLEM[rule], plain]) {
      const [odd, none] = [model(withTechnology(parts, { toString: null })), model(withTechnology(parts, ""))];
      const rest = only(...PRESET_IDS.filter((p) => p !== "c4-basics"));
      expect(run(odd, rest)).toEqual(run(none, rest));
      expect(() => run(odd, only(...PRESET_IDS))).not.toThrow();
    }
  });
});

describe("several containers that write the same data", () => {
  const rule = "data/several-writers";
  /** API creates the orders, and JOB does this with them. */
  const second = (letters: string, more: Parts = {}): Parts => ({
    containers: [...boxes("api", "job"), ordersDb, ...(more.containers ?? [])],
    lines: [line("api", "db", { orders: "C" }), line("job", "db", { orders: letters }), ...(more.lines ?? [])],
    ...(more.people ? { people: more.people } : {}),
    ...(more.systems ? { systems: more.systems } : {}),
  });

  it("are found once, at what holds the data, with who writes it and how", () => {
    const { found, lines, notChecked } = ask(rule, PROBLEM[rule]);
    expect(found).toMatchObject([{ id: findingId(rule, element("db"), ["orders"]), target: element("db"), severity: "warning", class: "computed" }]);
    expect(found[0]!.title).toMatch(/2 containers.*"orders".*"DB"/);
    expect(found[0]!.detail).toContain("API, JOB");
    expect(found[0]!.evidence).toEqual([
      { element: "api", fact: "creates it" },
      { element: "job", fact: "updates and deletes it" },
    ]);
    expect(lines).toEqual([expect.stringContaining('"orders" of DB')]);
    expect(notChecked).toEqual([]);
  });

  it("are found for each piece of data by itself", () => {
    const db = store("db", "database", ["orders", "users", "log"]);
    const r = ask(rule, { containers: [...boxes("api", "job"), db], lines: [line("api", "db", { orders: "C", users: "C", log: "C" }), line("job", "db", { orders: "U", users: "D", log: "R" })] });
    expect(r.found.map((f) => f.id)).toEqual([findingId(rule, element("db"), ["orders"]), findingId(rule, element("db"), ["users"])]);
    expect(r.lines).toHaveLength(1);
  });

  const LETTERS: [letters: string, writes: boolean][] = [
    ["C", true],
    ["U", true],
    ["D", true],
    ["RU", true],
    ["R", false],
    ["old", true],
  ];
  it.each(LETTERS)("the second one's letters %s count as writing: %s", (letters, writes) => {
    const r = ask(rule, second(letters));
    expect(r.targets).toEqual(writes ? ["db"] : []);
    expect(r.notChecked).toEqual([]);
    // Nobody chose the letters of an old write, so the finding does not make them up.
    if (letters === "old") expect(r.found[0]!.evidence[1]).toEqual({ element: "job", fact: expect.stringMatching(/^writes it \(an old write/) as string });
  });

  it("a component's letters count for its container, over all its lines", () => {
    const parts = [box("api", {}, { components: boxes("cart", "price") }), box("job", {}, { components: boxes("clean") }), ordersDb];
    const oneBox = ask(rule, { containers: parts, lines: [line("cart", "db", { orders: "C" }), line("price", "db", { orders: "U" }), line("api", "db", { orders: "D" })] });
    expect(oneBox).toEqual(NOTHING);
    const twoBoxes = ask(rule, { containers: parts, lines: [line("cart", "db", { orders: "C" }), line("price", "db", { orders: "U" }), line("clean", "db", { orders: "D" })] });
    expect(twoBoxes.found[0]!.title).toContain("2 containers");
    expect(twoBoxes.found[0]!.evidence).toEqual([
      { element: "api", fact: "creates and updates it" },
      { element: "job", fact: "deletes it" },
    ]);
  });

  it("a part of the store itself, such as a stored procedure, is no writer beside the others", () => {
    const db = box("db", { archType: "database" }, { components: [box("tables", { data: [{ name: "orders", kind: "table" }] }), box("proc")] });
    const own = line("proc", "tables", { orders: "UD" });
    expect(ask(rule, { containers: [...boxes("api", "job"), db], lines: [line("api", "tables", { orders: "C" }), own] })).toEqual(NOTHING);
    const r = ask(rule, { containers: [...boxes("api", "job"), db], lines: [line("api", "tables", { orders: "C" }), line("job", "tables", { orders: "U" }), own] });
    expect(r.found[0]!.title).toContain("2 containers");
    expect(r.found[0]!.evidence.map((e) => e.element)).toEqual(["api", "job"]);
  });

  it("one writer of data that a part of a linked store holds: the others may be outside this model, so an acknowledgement stays", () => {
    const at = (linked: Obj): Parts => ({
      containers: [...boxes("api"), box("db", { archType: "database", ...linked }, { components: [box("tables", { data: [{ name: "orders", kind: "table" }] })] })],
      lines: [line("api", "tables", { orders: "C" })],
    });
    for (const linked of [{ catalog: "db" }, {}]) expect(ask(rule, at(linked))).toEqual(NOTHING);
    expect(skippedBy(rule, at({ catalog: "db" }))).toEqual(["tables: orders"]);
    expect(skippedBy(rule, at({}))).toEqual([]);
  });

  it("a person is not a container", () => {
    expect(ask(rule, second("R", { people: boxes("ana", "bob"), lines: [line("ana", "db", { orders: "CUD" }), line("bob", "db", { orders: "U" })] }))).toEqual(NOTHING);
  });

  it.each(["database", "cache", "storage", "document"])("the symbol %s only stores its data", (symbol) => {
    expect(ask(rule, { ...PROBLEM[rule], containers: [...boxes("api", "job"), store("db", symbol, ["orders"])] }).targets).toEqual(["db"]);
  });

  it.each(["service", "web", "mobile", "pipeline", "queue"])("the symbol %s owns the data it holds, or holds events, so several may write", (symbol) => {
    expect(ask(rule, { ...PROBLEM[rule], containers: [...boxes("api", "job"), store("db", symbol, ["orders"], { technology: "PostgreSQL" })] })).toEqual(NOTHING);
  });

  it("a topic may have several writers, also one that a store holds", () => {
    const topic = { name: "orders", kind: "topic" };
    for (const holder of [queue("db", "orders"), store("db", "database", [topic])]) expect(ask(rule, { ...PROBLEM[rule], containers: [...boxes("api", "job"), holder] })).toEqual(NOTHING);
  });

  it.each(["", "box", "cloud"])("the symbol %j does not say whether it only stores the data, also when the technology is a database: that is said, and nothing is found", (archType) => {
    const db = box("db", { data: [{ name: "orders", kind: "table" }], ...(archType ? { archType } : {}) }, { technology: "PostgreSQL" });
    const r = ask(rule, { ...PROBLEM[rule], containers: [...boxes("api", "job"), db] });
    expect(r.found).toEqual([]);
    expect(r.notChecked).toEqual([expect.stringMatching(/ DB.*symbol/)]);
    // With one writer there is nothing to tell.
    expect(ask(rule, { containers: [...boxes("api", "job"), db], lines: [line("api", "db", { orders: "C" }), line("job", "db", { orders: "R" })] })).toEqual(NOTHING);
  });

  it("a line of a whole software system does not say which of its containers writes: said when it could be the second one", () => {
    const bank = system("bank", "gate");
    const unsure = ask(rule, { containers: [...boxes("api"), ordersDb], systems: [bank], lines: [line("api", "db", { orders: "C" }), line("bank", "db", { orders: "U" })] });
    expect(unsure.found).toEqual([]);
    expect(unsure.notChecked).toEqual([expect.stringMatching(/whole software system.*"orders" of "DB"/)]);
    // The system's line may be of the container that writes anyway.
    expect(ask(rule, { containers: [ordersDb], systems: [bank], lines: [line("gate", "db", { orders: "C" }), line("bank", "db", { orders: "U" })] })).toEqual(NOTHING);
    const enough = ask(rule, second("U", { systems: [bank], lines: [line("bank", "db", { orders: "U" })] }));
    expect(enough.found[0]!.title).toContain("2 containers");
    expect(enough.notChecked).toEqual([]);
    expect(ask(rule, { containers: [...boxes("api"), ordersDb], systems: [bank], lines: [line("api", "db", { orders: "C" }), line("bank", "db", { orders: "R" })] })).toEqual(NOTHING);
  });

  describe("lines without data letters", () => {
    const at = (...lines: Obj[]): Parts => ({ containers: [...boxes("api", "job", "web"), ordersDb], systems: [system("bank", "gate")], people: boxes("ana"), lines });
    const writes = line("api", "db", { orders: "C" });

    it("could make up the limit: said with the data, and nothing is found", () => {
      const UNSURE: Parts[] = [at(writes, line("job", "db")), at(writes, line("bank", "db")), lettersElsewhere(at(line("api", "db"), line("job", "db")))];
      for (const parts of UNSURE) {
        const r = ask(rule, parts);
        expect(r.found).toEqual([]);
        expect(r.notChecked).toEqual([expect.stringMatching(/^Lines without data letters .*1 piece of data.*: "orders" of "DB"\./)]);
      }
      // At a component of the store as well, and each piece of data in it.
      const db = store("db", "database", ["orders", "users"], { components: boxes("tables") });
      const r = ask(rule, { containers: [...boxes("api", "job"), db], lines: [line("api", "db", { orders: "C", users: "U" }), line("job", "tables")] });
      expect(r.notChecked).toEqual([expect.stringMatching(/2 pieces of data.*"orders" of "DB", "users" of "DB"/)]);
    });

    const ENOUGH_SAID: [string, Parts][] = [
      ["they are of the one that writes it already", at(writes, line("api", "db"))],
      ["one more would not be enough", lettersElsewhere(at(line("api", "db")))],
      ["they lead out of the store", at(writes, line("db", "job"))],
      ["they are of a person", at(writes, line("ana", "db"))],
      ["they lead somewhere else", at(writes, line("job", "web"))],
      ["what holds the data owns it", lettersElsewhere({ containers: [...boxes("api", "job"), store("db", "service", ["orders"])], lines: [line("api", "db"), line("job", "db")] })],
      ["it is a topic", lettersElsewhere({ containers: [...boxes("api", "job"), store("db", "database", [{ name: "orders", kind: "topic" }])], lines: [line("api", "db"), line("job", "db")] })],
    ];
    it.each(ENOUGH_SAID)("say nothing when %s", (_, parts) => {
      expect(ask(rule, parts)).toEqual(NOTHING);
    });

    it("change nothing where enough containers write it, and count by the limit", () => {
      const parts = at(writes, line("job", "db", { orders: "U" }), line("web", "db"));
      expect([ask(rule, parts).targets, ask(rule, parts).notChecked]).toEqual([["db"], []]);
      expect(ask(rule, parts, { from: 3 }).notChecked).toEqual([expect.stringMatching(/^Lines without data letters/)]);
      expect(ask(rule, parts, { from: 4 })).toEqual(NOTHING);
    });

    it("of a part of the store itself are its own; for data that a component holds, one at its container could be a writer's", () => {
      const db = box("db", { archType: "database" }, { components: [box("tables", { data: [{ name: "orders", kind: "table" }] }), ...boxes("proc")] });
      const beside = (...lines: Obj[]): Parts => ({ containers: [...boxes("api", "job"), db], lines: [line("api", "tables", { orders: "C" }), ...lines] });
      expect(ask(rule, beside(line("proc", "tables"), line("db", "tables"), line("proc", "db")))).toEqual(NOTHING);
      for (const quiet of [line("job", "tables"), line("job", "db")]) {
        expect(ask(rule, beside(quiet)).notChecked).toEqual([expect.stringMatching(/^Lines without data letters .*: "orders" of "TABLES"\./)]);
        expect(skippedBy(rule, beside(quiet))).toEqual(["tables: orders"]);
      }
      // One at another part is not about this data.
      expect(ask(rule, beside(line("job", "proc")))).toEqual(NOTHING);
    });

    it("at what has no symbol could be a second writer's too: said with the data", () => {
      const beside = (archType: string, ...lines: Obj[]): Parts => ({ containers: [...boxes("api", "job"), store("db", archType, ["orders"])], lines: [writes, ...lines] });
      for (const unclear of ["", "cloud"]) {
        const r = ask(rule, beside(unclear, line("job", "db")));
        expect(r.found).toEqual([]);
        expect(r.notChecked).toEqual([expect.stringMatching(/^Lines without data letters .*: "orders" of "DB"\./)]);
        expect(skippedBy(rule, beside(unclear, line("job", "db")))).toEqual(["db: orders"]);
      }
      expect(ask(rule, beside("", line("api", "db"), line("job", "db", { orders: "R" })))).toEqual(NOTHING);
      expect(ask(rule, beside("service", line("job", "db")))).toEqual(NOTHING);
    });

    it("at what has no symbol could be of all the writers: said too, when there are enough of them", () => {
      const at = (archType: string, ...from: string[]): Parts => lettersElsewhere({ containers: [...boxes("api", "job"), store("db", archType, ["orders"])], lines: from.map((id) => line(id, "db")) });
      const r = ask(rule, at("", "api", "job"));
      expect(r.found).toEqual([]);
      expect(r.notChecked).toEqual([expect.stringMatching(/^Lines without data letters .*: "orders" of "DB"\./)]);
      expect(skippedBy(rule, at("", "api", "job"))).toEqual(["db: orders"]);
      expect(ask(rule, at("", "api"))).toEqual(NOTHING);
      expect(ask(rule, at("", "api", "api"))).toEqual(NOTHING);
      expect(ask(rule, at("", "api", "job"), { from: 3 })).toEqual(NOTHING);
      expect(ask(rule, at("service", "api", "job"))).toEqual(NOTHING);
    });

    // DB holds nothing itself: its component TABLES has the orders. A line is "from>to"; none has letters.
    const AT_BOTH: [lines: string, writers: number, who: string][] = [
      ["api>db job>db job>tables", 2, "API, and JOB once for both of its lines"],
      ["api>db bank>db bank>tables", 2, "API, and the system BANK once for both of its lines"],
      ["api>db bank>db gate>tables", 2, "API and GATE, whose system BANK may say the same again"],
      ["api>db gate>db bank>tables", 2, "API and GATE, also when it is the system's line that is at the component"],
      ["api>db bank>tables gate>tables", 2, "API and GATE, with its system at the same component"],
      ["api>tables bank>db gate>db", 2, "API and GATE, with its system at the same container"],
      ["gate>db safe>tables shop>db shop>tables", 2, "GATE and SAFE; the system of the store itself is nobody else"],
      ["api>db job>tables bank>db vault>tables", 4, "API, JOB and the two systems"],
      ["api>db bank>db vault>db bank>tables safe>tables", 3, "API, SAFE, and BANK once; VAULT is the system of SAFE"],
      ["api>db job>tables shop>db shop>tables proc>tables", 2, "API and JOB; the system they are all in, and a part of the store, are nobody else"],
    ];
    it.each(AT_BOTH)("at a component that holds the data and at its container (%s) are of %i: %s", (lines, writers) => {
      const db = box("db", { archType: "database" }, { components: [box("tables", { data: [{ name: "orders", kind: "table" }] }), ...boxes("proc")] });
      const parts = lettersElsewhere({
        containers: [...boxes("api", "job"), db],
        systems: [system("bank", "gate"), system("vault", "safe")],
        lines: lines.split(" ").map((l) => {
          const [from = "", to = ""] = l.split(">");
          return line(from, to);
        }),
      });
      expect(ask(rule, parts, { from: writers }).notChecked).toEqual([expect.stringMatching(/^Lines without data letters .*: "orders" of "TABLES"\./)]);
      expect(ask(rule, parts, { from: writers + 1 })).toEqual(NOTHING);
    });

    describe("are all there is", () => {
      const both = [line("api", "db"), line("job", "db")];
      const holding = (db: Obj, ...lines: Obj[]): Parts => ({ people: boxes("ana"), containers: [...boxes("api", "job"), db], lines });
      const SAID = expect.stringMatching(/^dp finds no data letters on the lines of the model.*who writes the data/) as string;

      it("said once for the model, when several containers could write the data of one store", () => {
        for (const db of [ordersDb, store("db", "", ["orders"]), store("db", "database", ["orders", "users"])]) {
          const r = ask(rule, holding(db, ...both));
          expect(r.found).toEqual([]);
          expect(r.notChecked).toEqual([SAID]);
        }
        expect(ask(rule, holding(ordersDb, ...both, line("ana", "api")), { from: 3 })).toEqual(NOTHING);
      });

      const NOTHING_TO_TELL: [string, Parts][] = [
        ["nothing holds data", holding(box("db", { archType: "database" }), ...both)],
        ["only a service holds data, and it owns it", holding(store("db", "service", ["orders"]), ...both)],
        ["there are only topics", holding(store("db", "database", [{ name: "orders", kind: "topic" }]), ...both)],
        ["one container could write it", holding(ordersDb, line("api", "db"), line("api", "db"))],
        ["the second one is a person", holding(ordersDb, line("api", "db"), line("ana", "db"))],
        ["the two write to different stores", { containers: [...boxes("api", "job"), ordersDb, store("far", "database", ["users"])], lines: [line("api", "db"), line("job", "far")] }],
        ["there are no lines", holding(ordersDb)],
      ];
      it.each(NOTHING_TO_TELL)("say nothing when %s", (_, parts) => {
        expect(ask(rule, parts)).toEqual(NOTHING);
      });
    });
  });

  it("the limit is how many containers it takes", () => {
    const three = second("U", { containers: boxes("web"), lines: [line("web", "db", { orders: "D" })] });
    expect(ask(rule, three, { from: 3 }).found[0]!.title).toContain("3 containers");
    expect(ask(rule, three, { from: 4 })).toEqual(NOTHING);
    expect(ask(rule, second("U"), { from: 3 })).toEqual(NOTHING);
  });

  it("an acknowledgement silences it until one container writes, and stays while the symbol or a line does not say", () => {
    expectAcknowledgeable(rule, {
      mend: (idx) => setProp(idx.rel("job--db"), "dp.data.access", accessOf({ asset: "orders", mode: "read", ops: "R" })),
      blind: [(idx) => setProp(idx.el("db"), "dp.archType", null), (idx) => setProp(idx.rel("job--db"), "dp.data.access", null)],
    });
  });
});

describe("several containers at one database", () => {
  const rule = "data/shared-database";
  const at = (db: Obj, ...lines: Obj[]): Parts => ({ containers: [...boxes("api", "job", "web"), db], lines });

  it("are found once, at the database, when they write to it, whatever they write", () => {
    const { found, lines, notChecked } = ask(rule, at(store("db", "database", ["orders", "users"]), line("api", "db", { orders: "C", users: "U" }), line("job", "db", { users: "old" })));
    expect(found).toMatchObject([{ id: findingId(rule, element("db"), []), target: element("db"), severity: "warning", class: "computed" }]);
    expect(found[0]!.title).toMatch(/2 containers write to .*"DB"/);
    expect(found[0]!.evidence.map((e) => e.element)).toEqual(["api", "job"]);
    expect(lines).toEqual([expect.stringMatching(/1 database .*: DB\.$/)]);
    expect(notChecked).toEqual([]);
  });

  it("are found too when their lines have no data letters, and the finding says that it does not know", () => {
    const silent = ask(rule, at(ordersDb, line("api", "db"), line("job", "db")));
    expect(silent.found[0]!.title).toMatch(/2 containers have a line to .*"DB" that does not say/);
    expect(silent.found[0]!.detail).toContain("choose the letter R");
    const mixed = ask(rule, at(ordersDb, line("api", "db", { orders: "C" }), line("job", "db"), line("web", "db", { orders: "R" })));
    expect(mixed.found[0]!.title).toMatch(/2 containers write to .*"DB" or do not say/);
    expect(mixed.found[0]!.detail).toMatch(/1 of them writes, and 1 has a line to it without data letters.*1 more only reads/);
    expect(mixed.found[0]!.evidence).toEqual([
      { element: "api", fact: "creates data in it" },
      { element: "job", fact: "has a line to it without data letters" },
    ]);
  });

  it("only R on its lines: not counted", () => {
    expect(ask(rule, at(ordersDb, line("api", "db", { orders: "C" }), line("job", "db", { orders: "R" }), line("web", "db", { orders: "R" })))).toEqual(NOTHING);
  });

  it("R on one line says nothing of another line that has no letters", () => {
    const r = ask(rule, at(ordersDb, line("api", "db", { orders: "C" }), line("job", "db", { orders: "R" }), line("job", "db")));
    expect(r.found[0]!.title).toMatch(/2 containers write to .*"DB" or do not say/);
    expect(r.found[0]!.evidence[1]).toEqual({ element: "job", fact: "has a line to it without data letters" });
    // Who writes over one line is a writer, whatever the other one says.
    const both = ask(rule, at(ordersDb, line("api", "db", { orders: "C" }), line("api", "db"), line("job", "db", { orders: "D" }), line("job", "db")));
    expect(both.found[0]!.title).toMatch(/2 containers write to .*"DB"$/);
  });

  it("a line out of the database counts by its letters, and not at all without them", () => {
    const writes = line("api", "db", { orders: "C" });
    expect(ask(rule, at(ordersDb, writes, line("db", "job"), line("db", "web")))).toEqual(NOTHING);
    expect(ask(rule, at(ordersDb, writes, line("db", "job", { orders: "R" })))).toEqual(NOTHING);
    expect(ask(rule, at(ordersDb, writes, line("db", "job", { orders: "U" }))).found[0]!.evidence.map((e) => e.element)).toEqual(["api", "job"]);
  });

  it("one container with several lines is one, and people have no part in it", () => {
    const r = ask(rule, { ...at(ordersDb, ...times(3, "api", "db"), line("api", "db", { orders: "C" }), line("ana", "db", { orders: "U" }), line("bob", "db")), people: boxes("ana", "bob") });
    expect(r).toEqual(NOTHING);
  });

  it("a component counts for its container at both ends, and what is inside the database is not outside it", () => {
    const db = { ...ordersDb, components: boxes("tables", "views") };
    const containers = [box("api", {}, { components: boxes("cart", "price") }), box("job", {}, { components: boxes("clean") }), db];
    expect(ask(rule, { containers, lines: [line("cart", "tables"), line("price", "views"), line("views", "tables")] })).toEqual(NOTHING);
    const r = ask(rule, { containers, lines: [line("cart", "tables"), line("clean", "views")] });
    expect(r.targets).toEqual(["db"]);
    expect(r.found[0]!.evidence.map((e) => e.element)).toEqual(["api", "job"]);
  });

  it("a schema of its own for each, drawn as a database inside the database, is no shared one", () => {
    const schema = (id: string): Obj => box(id, { archType: "database" });
    const containers = [...boxes("api", "job"), { ...ordersDb, components: [schema("sales"), schema("stock")] }];
    expect(ask(rule, { containers, lines: [line("api", "sales"), line("job", "stock")] })).toEqual(NOTHING);
    expect(ask(rule, { containers, lines: [line("api", "sales"), line("job", "sales")] }).targets).toEqual(["sales"]);
  });

  it.each(["cache", "storage", "document", "queue", "service"])("the symbol %s is no database, whatever its technology", (symbol) => {
    expect(ask(rule, at(store("db", symbol, ["orders"], { technology: "PostgreSQL" }), line("api", "db"), line("job", "db", { orders: "C" })))).toEqual(NOTHING);
  });

  it("the technology of a database without a symbol: said, and nothing is found; another technology says nothing", () => {
    const lines = [line("api", "db"), line("job", "db")];
    for (const technology of ["PostgreSQL", "MySQL", "MongoDB"]) {
      const r = ask(rule, at(box("db", {}, { technology }), ...lines));
      expect(r.found, technology).toEqual([]);
      expect(r.notChecked, technology).toEqual([expect.stringMatching(/ DB,.*no symbol/)]);
    }
    expect(ask(rule, at(box("db", {}, { technology: "PostgreSQL" }), line("api", "db")))).toEqual(NOTHING);
    expect(ask(rule, at(box("db", {}, { technology: "Node.js" }), ...lines))).toEqual(NOTHING);
  });

  it("a line of a whole software system does not say which of its containers it is: said when it could be the second one", () => {
    const systems = [system("bank", "gate")];
    const r = ask(rule, { ...at(ordersDb, line("api", "db", { orders: "C" }), line("bank", "db")), systems });
    expect(r.found).toEqual([]);
    expect(r.notChecked).toEqual([expect.stringMatching(/1 database .*whole software system.*: DB\./)]);
    expect(ask(rule, { ...at(ordersDb, line("api", "db", { orders: "C" }), line("bank", "db", { orders: "R" })), systems })).toEqual(NOTHING);
  });

  it("a whole system that writes may be one more, also when a container in it only reads", () => {
    const systems = [system("bank", "gate")];
    const parts = (gate: string, bank: string): Parts => ({
      ...at(ordersDb, line("api", "db", { orders: "C" }), line("gate", "db", { orders: gate }), line("bank", "db", { orders: bank })),
      systems,
    });
    const r = ask(rule, parts("R", "C"));
    expect(r.found).toEqual([]);
    expect(r.notChecked).toEqual([expect.stringMatching(/1 database .*whole software system.*: DB\./)]);
    expect(skippedBy(rule, parts("R", "C"))).toEqual(["db"]);
    // A container in it that writes is the one its line is about; one that only reads, with a system that does too, is none.
    expect(ask(rule, parts("U", "C")).found[0]!.title).toContain("2 containers");
    expect(ask(rule, { ...at(ordersDb, line("gate", "db", { orders: "C" }), line("bank", "db", { orders: "U" })), systems })).toEqual(NOTHING);
    expect(ask(rule, parts("R", "R"))).toEqual(NOTHING);
    expect(skippedBy(rule, parts("R", "R"))).toEqual([]);
  });

  it("the limit is how many containers it takes", () => {
    const three = at(ordersDb, line("api", "db"), line("job", "db", { orders: "C" }), line("web", "db", { orders: "U" }));
    expect(ask(rule, three, { from: 3 }).found[0]!.title).toContain("3 containers");
    expect(ask(rule, three, { from: 4 })).toEqual(NOTHING);
    expect(ask(rule, PROBLEM[rule], { from: 3 })).toEqual(NOTHING);
  });

  it("an acknowledgement silences it until the others only read, and stays while the database has no symbol", () => {
    expectAcknowledgeable(rule, {
      mend: (idx) => setProp(idx.rel("job--db"), "dp.data.access", accessOf({ asset: "orders", mode: "read", ops: "R" })),
      blind: [
        (idx) => {
          setProp(idx.el("db"), "dp.archType", null);
          idx.el("db").technology = "PostgreSQL";
        },
      ],
    });
  });
});

describe("who can read sensitive data", () => {
  const rule = "data/sensitive-readers";

  it("lists the people for each piece of sensitive data, on their own line and through what they can reach", () => {
    const db = store("db", "database", ["orders", { name: "cards", kind: "table", sensitive: true }, { name: "pins", kind: "table", sensitive: true }]);
    const { found, lines, notChecked } = ask(rule, {
      people: [box("ana"), outside("bob"), box("cleo")],
      containers: [box("web"), box("api", {}, { components: boxes("cart") }), db],
      lines: [line("ana", "web"), line("web", "api"), line("cart", "db", { cards: "CR", orders: "R" }), line("bob", "db", { cards: "R", pins: "R" }), line("cleo", "db", { orders: "R" })],
    });
    expect(found).toMatchObject([
      { id: findingId(rule, element("db"), ["cards"]), target: element("db"), severity: "info", class: "computed", title: expect.stringMatching(/2 people.*"cards".*"DB"/) as string },
      { id: findingId(rule, element("db"), ["pins"]), title: expect.stringMatching(/1 person.*"pins".*"DB"/) as string },
    ]);
    expect(found[0]!.detail).toMatch(/ANA \(can reach, through WEB → .*\); BOB \(on their own line\)/);
    expect(found[0]!.evidence.map((e) => e.element)).toEqual(expect.arrayContaining(["ana", "web", "bob"]));
    expect(found[0]!.evidence.map((e) => e.element)).not.toContain("cleo");
    expect(lines).toEqual([expect.stringContaining('"cards" of DB, "pins" of DB')]);
    expect(notChecked).toEqual([]);
  });

  const reads = (db: Obj, letters: string, from = "ana"): Parts => ({ people: boxes("ana"), containers: [...boxes("api"), db], lines: [line(from, "db", { cards: letters })] });
  const NEAR: [string, Parts][] = [
    ["data that is not marked sensitive", reads(store("db", "database", ["cards"]), "R")],
    ["a person who only creates, changes and deletes it", reads(cardsDb, "CUD")],
    ["an old write, which says nothing of reading", reads(cardsDb, "old")],
    ["a container that no person has a line to", reads(cardsDb, "R", "api")],
    ["a line to a person: nobody reads through somebody else", { people: boxes("ana", "bob"), containers: [cardsDb, ...boxes("api")], lines: [line("api", "ana"), line("api", "db", { cards: "R" })] }],
  ];
  it.each(NEAR)("leaves alone %s", (_, parts) => {
    expect(ask(rule, parts)).toEqual(NOTHING);
  });

  it("a mark that is not exactly true, in a file edited by hand, counts as on the Data access page: any value that says something", () => {
    const marked = (sensitive: unknown): Obj => store("db", "database", [{ name: "cards", kind: "table", sensitive }]);
    for (const yes of ["yes", 1]) expect(ask(rule, reads(marked(yes), "R")).targets, String(yes)).toEqual(["db"]);
    for (const no of [false, "", 0, null]) expect(ask(rule, reads(marked(no), "R")), String(no)).toEqual(NOTHING);
  });

  describe("what it could not see", () => {
    const db = { ...cardsDb, components: boxes("tables") };
    /** ANA reads what API creates, and these lines are there too. */
    const at = (...lines: Obj[]): Parts => ({
      people: boxes("ana", "bob"),
      containers: [...boxes("api", "job"), db],
      systems: [system("bank", "gate")],
      lines: [line("ana", "api"), line("api", "db", { cards: "C" }), ...lines],
    });

    it("sensitive data at the end of a line without letters, whichever way it goes, and at a component of what holds it: said with the box", () => {
      for (const quiet of [line("job", "db"), line("db", "job"), line("job", "tables"), line("tables", "job"), line("bob", "db"), line("bank", "db")]) {
        const r = ask(rule, at(quiet));
        expect(r.found).toEqual([]);
        expect(r.notChecked).toEqual([expect.stringMatching(/^1 box holds sensitive data at the end of lines without data letters.*: DB\./)]);
      }
      // What is known is found all the same.
      const both = ask(rule, at(line("bob", "db", { cards: "R" }), line("job", "db")));
      expect([both.targets, both.notChecked.length]).toEqual([["db"], 1]);
    });

    it("a line without letters says nothing between other boxes, inside what holds the data, or where the data is not sensitive", () => {
      expect(ask(rule, at(line("job", "api"), line("job", "bank"), line("tables", "db")))).toEqual(NOTHING);
      expect(ask(rule, { people: boxes("ana"), containers: [...boxes("api", "job"), ordersDb], lines: [line("ana", "api"), line("api", "db", { orders: "R" }), line("job", "db")] })).toEqual(NOTHING);
    });

    it("sensitive data of a component: a line without letters at its container is said too, one at another component is not", () => {
      const parted = box("db", { archType: "database" }, { components: [box("tables", { data: [{ name: "cards", kind: "table", sensitive: true }] }), ...boxes("proc")] });
      const beside = (quiet: Obj): Parts => ({ people: boxes("ana"), containers: [...boxes("api", "job"), parted], lines: [line("ana", "api"), line("api", "tables", { cards: "C" }), quiet] });
      for (const quiet of [line("job", "db"), line("db", "job"), line("job", "tables")])
        expect(ask(rule, beside(quiet)).notChecked).toEqual([expect.stringMatching(/^1 box holds sensitive data at the end of lines without data letters.*: TABLES\./)]);
      expect(ask(rule, beside(line("job", "proc")))).toEqual(NOTHING);
    });

    it("no line of the model has letters: said once, when some of the data is sensitive and there are people", () => {
      const lines = [line("web", "api"), line("api", "db")];
      const parts = (db: Obj, ...people: string[]): Parts => ({ people: boxes(...people), containers: [...boxes("web", "api"), db], lines });
      const r = ask(rule, parts(cardsDb, "ana"));
      expect(r.found).toEqual([]);
      expect(r.notChecked).toEqual([expect.stringMatching(/^dp finds no data letters on the lines of the model.*who can read the sensitive data/)]);
      expect(ask(rule, parts(ordersDb, "ana"))).toEqual(NOTHING);
      expect(ask(rule, parts(cardsDb))).toEqual(NOTHING);
    });

    it("a model without people has no reader to miss: a line without letters says nothing there", () => {
      const parts = lettersElsewhere({ containers: [...boxes("api"), cardsDb], lines: [line("api", "db")] });
      expect(ask(rule, parts)).toEqual(NOTHING);
      expect(ask(rule, { ...parts, people: boxes("ana") }).notChecked).toEqual([expect.stringMatching(/^1 box holds sensitive data/)]);
    });

    it("a person whose line stops at a whole system, with none to anything inside it: said with the person", () => {
      const r = ask(rule, at(line("bob", "bank")));
      expect(r.found).toEqual([]);
      expect(r.notChecked).toEqual([expect.stringMatching(/^1 person has a line to a whole software system.*: BOB\./)]);
      // A line into another system says nothing of this one.
      expect(ask(rule, at(line("ana", "bank"), line("bob", "bank"))).notChecked).toEqual([expect.stringMatching(/^2 people have.*: ANA, BOB\./)]);
    });

    it("says nothing of a person with a line inside that system too, of a system without containers, nor where nothing is sensitive", () => {
      expect(ask(rule, at(line("bob", "bank"), line("bob", "gate")))).toEqual(NOTHING);
      expect(ask(rule, at(line("ana", "shop")))).toEqual(NOTHING);
      const parts = at(line("bob", "mail"));
      expect(ask(rule, { ...parts, systems: [outside("mail")] })).toEqual(NOTHING);
      expect(ask(rule, { people: boxes("ana"), containers: [...boxes("api"), ordersDb], lines: [line("ana", "shop"), line("api", "db", { orders: "R" })] })).toEqual(NOTHING);
    });
  });

  it("says so when the model is too large to follow the lines of every person, and lists nobody", () => {
    const people = Array.from({ length: 2000 }, (_, i) => `p${i}`);
    const lines = [...people.map((p) => line(p, "api")), ...Array.from({ length: 5001 }, () => line("api", "db", { cards: "R" }))];
    const r = ask(rule, { people: boxes(...people), containers: [...boxes("api"), cardsDb], lines });
    expect(r.found).toEqual([]);
    expect(r.notChecked).toEqual([expect.stringMatching(/too large.*2,000 people.*7,001 lines/)]);
  });

  it("an acknowledgement silences it until nobody can read the data, and stays while a line has no letters or the person's stops at the system", () => {
    expectAcknowledgeable(rule, {
      mend: (idx) => setProp(idx.rel("api--db"), "dp.data.access", accessOf({ asset: "cards", mode: "write", ops: "C" })),
      blind: [(idx) => setProp(idx.rel("api--db"), "dp.data.access", null), (idx) => (idx.rel("ana--api").destinationId = "shop")],
    });
  });
});

it("a rule's own limits do not move those of another rule", () => {
  const rules = ruleOn("data/several-writers", { from: 3 });
  const r = run(model(PROBLEM["data/several-writers"]), rules);
  expect(saidBy(r, "data/several-writers").found).toEqual([]);
  expect(saidBy(r, "data/shared-database").found).toHaveLength(1);
});
