/** The diagrams that a browser opened last (Wave 38b, CAN-14, ui/src/preferences.ts and ui/src/common/lastOpened.ts): one record for each project and person, stored text of any kind read safely, at most eight, newest first, each once; what the home page asks the server about, and what the browser forgets after the answer. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { HomeDiagrams } from "../../src/shared/types.js";

/* The page's own modules, by a path in a variable: `recent-versions.test.ts` says why. The shapes below are what these tests use. */
interface Recent {
  key: string;
  at: number;
}
interface Opened {
  project: string;
  key: string;
}
let RECENT_DIAGRAMS_MAX: number;
let recentDiagramsKey: (scope: string, user?: string | null) => string;
let readRecentDiagrams: (raw: string | null) => Recent[];
let addRecentDiagram: (list: readonly Recent[], key: string, at: number, there: (key: string) => boolean) => Recent[];
let loadRecentDiagrams: (key: string) => Recent[];
let changeRecentDiagrams: (key: string, change: (list: Recent[]) => Recent[]) => void;
let LAST_OPENED_MAX: number;
let newestOf: (projects: readonly { id: string; recent: readonly Recent[] }[]) => Opened[];
let goneFrom: (asked: readonly Opened[], answer: HomeDiagrams["diagrams"]) => Map<string, Set<string>>;
beforeAll(async () => {
  const preferences = "../../ui/src/preferences.js";
  const lastOpened = "../../ui/src/common/lastOpened.js";
  ({ RECENT_DIAGRAMS_MAX, recentDiagramsKey, readRecentDiagrams, addRecentDiagram, loadRecentDiagrams, changeRecentDiagrams } = await import(preferences));
  ({ LAST_OPENED_MAX, newestOf, goneFrom } = await import(lastOpened));
});

const all = () => true;
const keys = (list: readonly Recent[]): string[] => list.map((d) => d.key);
const many = (n: number, from = 0): Recent[] => Array.from({ length: n }, (_, i) => ({ key: `d${from + i}`, at: 1000 - i }));

describe("the record of a browser", () => {
  it("is one for each project and each person, whatever the case of the name", () => {
    expect(recentDiagramsKey("s1")).toBe("dp.recentDiagrams:s1");
    expect(recentDiagramsKey("s1", "Ana")).toBe("dp.recentDiagrams:s1:user:ana");
    expect(recentDiagramsKey("s1", "ANA")).toBe(recentDiagramsKey("s1", "ana"));
    expect(new Set([recentDiagramsKey("s1"), recentDiagramsKey("s2"), recentDiagramsKey("s1", "ana"), recentDiagramsKey("s1", "kim"), recentDiagramsKey("s2", "ana")]).size).toBe(5);
    for (const nobody of [null, undefined, ""]) expect(recentDiagramsKey("s1", nobody)).toBe(recentDiagramsKey("s1"));
  });

  it("is read from text of any kind without an error", () => {
    const odd = ["", "[]", "{", "null", "0", "true", '"x"', "{}", '{"key":"a","at":1}', "[[]]", '[null, 1, true, "x", [], {}]', "undefined", "[1,", "\u0000", '{"length": 3}', "[".repeat(5000)];
    for (const raw of [null, ...odd]) expect(readRecentDiagrams(raw), String(raw).slice(0, 40)).toEqual([]);
  });

  it("keeps the good entries of a list and nothing else of them", () => {
    const bad = [{ key: "", at: 1 }, { key: 7, at: 1 }, { key: "a" }, { key: "a", at: "1" }, { key: "a", at: null }, { at: 4 }, { key: "x".repeat(301), at: 1 }, { key: ["a"], at: 1 }];
    const good = [{ key: "landscape", at: 5, title: "System landscape", by: "ana" }, ...bad, { key: "flow-buy", at: 9 }];
    expect(readRecentDiagrams(JSON.stringify(good))).toEqual([
      { key: "flow-buy", at: 9 },
      { key: "landscape", at: 5 },
    ]);
    // Not a number that JSON can write, but one that it can read.
    expect(readRecentDiagrams('[{"key":"a","at":1e999},{"key":"b","at":-1e999},{"key":"c","at":3}]')).toEqual([{ key: "c", at: 3 }]);
    expect(readRecentDiagrams('[{"key":"__proto__","at":1}]')).toEqual([{ key: "__proto__", at: 1 }]);
  });

  it("is read newest first, each diagram once, and no more than eight", () => {
    expect(RECENT_DIAGRAMS_MAX).toBe(8);
    const stored = [{ key: "old", at: 1 }, ...many(9), { key: "d0", at: 5000 }, { key: "new", at: 4000 }];
    const read = readRecentDiagrams(JSON.stringify(stored));
    expect(keys(read)).toEqual(["new", "d0", "d1", "d2", "d3", "d4", "d5", "d6"]);
  });
});

describe("a diagram that is shown", () => {
  it("comes first, and is not there a second time", () => {
    const list = addRecentDiagram(addRecentDiagram(addRecentDiagram([], "a", 10, all), "b", 20, all), "a", 30, all);
    expect(list).toEqual([
      { key: "a", at: 30 },
      { key: "b", at: 20 },
    ]);
  });

  it("takes the place of the oldest when there are eight", () => {
    const list = addRecentDiagram(many(8), "new", 2000, all);
    expect(keys(list)).toEqual(["new", "d0", "d1", "d2", "d3", "d4", "d5", "d6"]);
  });

  it("comes first also when the clock was set back, and stays first when it is read again", () => {
    let list: Recent[] = [{ key: "future", at: 9_000_000 }];
    for (const [i, key] of ["a", "b", "c"].entries()) list = addRecentDiagram(list, key, 100 + i, all);
    expect(keys(list)).toEqual(["c", "b", "a", "future"]);
    expect(keys(readRecentDiagrams(JSON.stringify(list)))).toEqual(["c", "b", "a", "future"]);
    // Also from the largest number there is, which one more does not make larger.
    const last = addRecentDiagram([{ key: "far", at: Number.MAX_VALUE }], "a", 1, all);
    expect(keys(readRecentDiagrams(JSON.stringify(last)))).toEqual(["a", "far"]);
  });

  it("makes room of those that are not there any more", () => {
    const list = addRecentDiagram(many(8), "new", 2000, (key) => !["d1", "d3"].includes(key));
    expect(keys(list)).toEqual(["new", "d0", "d2", "d4", "d5", "d6", "d7"]);
  });
});

describe("the browser's own store", () => {
  const stored = new Map<string, string>();
  beforeEach(() => {
    stored.clear();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => stored.get(k) ?? null,
        setItem: (k: string, v: string) => void stored.set(k, v),
        removeItem: (k: string) => void stored.delete(k),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is read again before a change, so that what another tab wrote meanwhile is kept, and an empty list is no entry", () => {
    const key = "dp.recentDiagrams:s1";
    changeRecentDiagrams(key, (l) => addRecentDiagram(l, "a", 1, all));
    stored.set(key, JSON.stringify([{ key: "other-tab", at: 5 }, ...loadRecentDiagrams(key)]));
    changeRecentDiagrams(key, (l) => addRecentDiagram(l, "b", 9, all));
    expect(keys(loadRecentDiagrams(key))).toEqual(["b", "other-tab", "a"]);
    changeRecentDiagrams(key, () => []);
    expect([...stored.keys()]).toEqual([]);
  });

  it("holds keys and times only", () => {
    changeRecentDiagrams("k", (l) => addRecentDiagram(l, "containers-shop", 1, all));
    expect(JSON.parse(stored.get("k")!)).toEqual([{ key: "containers-shop", at: 1 }]);
  });

  it("that takes nothing, or is not there, breaks nothing", () => {
    const no = () => {
      throw new Error("The quota has been exceeded.");
    };
    vi.stubGlobal("window", { localStorage: { getItem: no, setItem: no, removeItem: no } });
    expect(loadRecentDiagrams("k")).toEqual([]);
    expect(() => changeRecentDiagrams("k", (l) => addRecentDiagram(l, "a", 1, all))).not.toThrow();
    expect(() => changeRecentDiagrams("k", () => [])).not.toThrow();
  });
});

describe("what the home page asks the server about", () => {
  it("the newest eight of all projects together, newest first", () => {
    expect(LAST_OPENED_MAX).toBe(8);
    const asked = newestOf([
      { id: "a", recent: many(8).map((d) => ({ ...d, at: d.at * 2 })) },
      {
        id: "b",
        recent: [
          { key: "d0", at: 1995 },
          { key: "late", at: 1 },
        ],
      },
      { id: "c", recent: [] },
    ]);
    expect(asked).toEqual([
      { project: "a", key: "d0" },
      { project: "a", key: "d1" },
      { project: "a", key: "d2" },
      { project: "b", key: "d0" },
      { project: "a", key: "d3" },
      { project: "a", key: "d4" },
      { project: "a", key: "d5" },
      { project: "a", key: "d6" },
    ]);
    expect(newestOf([])).toEqual([]);
    expect(newestOf([{ id: "a", recent: [] }])).toEqual([]);
  });
});

describe("what the browser forgets after the answer", () => {
  const given = (project: string, key: string) => ({ project, projectName: project, key, title: key, level: "container", thumb: null }) as HomeDiagrams["diagrams"][number];
  const asked: Opened[] = [
    { project: "a", key: "x" },
    { project: "b", key: "x" },
    { project: "a", key: "y" },
    { project: "a", key: "z" },
  ];
  const plain = (m: Map<string, Set<string>>) => Object.fromEntries([...m].map(([p, s]) => [p, [...s]]));

  it("only what was asked about and did not come back, in the project it was asked for", () => {
    expect(plain(goneFrom(asked, [given("a", "x"), given("a", "z")]))).toEqual({ b: ["x"], a: ["y"] });
    // The same key in another project is another diagram.
    expect(plain(goneFrom(asked, [given("b", "x"), given("a", "y"), given("a", "z")]))).toEqual({ a: ["x"] });
  });

  it("nothing when all came back, also in another order or with something nobody asked for", () => {
    const answer = [given("a", "z"), given("a", "y"), given("b", "x"), given("a", "x"), given("c", "q")];
    expect(goneFrom(asked, answer).size).toBe(0);
    expect(goneFrom([], answer).size).toBe(0);
  });

  it("nothing of a project that was not asked about: it can be one that could not be read", () => {
    expect([...goneFrom(asked.slice(0, 1), []).keys()]).toEqual(["a"]);
  });
});
