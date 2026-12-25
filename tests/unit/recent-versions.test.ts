/** The recent versions of the version picker (DRF-04, ui/src/preferences.ts): the storage key per project and per person, reading stored text safely, adding an entry (newest first, no repeats, at most 5, plain main never), and the words for each entry. */

import { beforeAll, describe, expect, it } from "vitest";

/*
 * The page's own module is loaded by a path held in a variable: it is written for the page's build (an import with no file
 * extension), which the one-pass typecheck of the server, the tests and the scripts does not accept when it reads it.
 * The shapes below are what these tests use.
 */
interface RecentVersion {
  m: string;
  c?: string;
}
let RECENT_MAX: number;
let addRecent: (list: readonly RecentVersion[], entry: RecentVersion) => RecentVersion[];
let readRecent: (raw: string | null) => RecentVersion[];
let recentLabel: (r: RecentVersion, draftName: (id: string) => string | null) => string | null;
let recentVersionsKey: (root: string, user?: string | null) => string;
beforeAll(async () => {
  const preferences = "../../ui/src/preferences.js";
  ({ RECENT_MAX, addRecent, readRecent, recentLabel, recentVersionsKey } = await import(preferences));
});

const name = (id: string) => ({ cards: "Cards", sepa: "SEPA" })[id] ?? null;

describe("recentVersionsKey", () => {
  it("is per project", () => {
    expect(recentVersionsKey("/a")).toBe("dp.recentVersions:/a");
    expect(recentVersionsKey("/a")).not.toBe(recentVersionsKey("/b"));
  });
  it("is per person, by lower-cased name", () => {
    expect(recentVersionsKey("/a", "Sam")).toBe("dp.recentVersions:/a:user:sam");
    expect(recentVersionsKey("/a", "SAM")).toBe(recentVersionsKey("/a", "sam"));
    expect(recentVersionsKey("/a", "sam")).not.toBe(recentVersionsKey("/a", "kim"));
    expect(recentVersionsKey("/a", "sam")).not.toBe(recentVersionsKey("/a"));
  });
  it("a missing or empty name is the key with no person", () => {
    expect(recentVersionsKey("/a", null)).toBe(recentVersionsKey("/a"));
    expect(recentVersionsKey("/a", "")).toBe(recentVersionsKey("/a"));
  });
  it("is not the key of the lens choice", () => {
    expect(recentVersionsKey("/a")).not.toMatch(/^dp\.lens/);
  });
});

describe("readRecent", () => {
  it("reads nothing, empty text and a stored empty list as an empty list", () => {
    expect(readRecent(null)).toEqual([]);
    expect(readRecent("")).toEqual([]);
    expect(readRecent("[]")).toEqual([]);
  });
  it("never throws on text that is not JSON, or JSON that is not a list", () => {
    for (const raw of ["{", "not json", "42", "null", '"main"', '{"m":"ref:v1"}']) expect(readRecent(raw), raw).toEqual([]);
  });
  it("keeps a good entry as it is", () => {
    expect(readRecent(JSON.stringify([{ m: "ref:v1" }, { m: "draft:cards", c: "base" }, { m: "main", c: "ref:v2" }]))).toEqual([
      { m: "ref:v1" },
      { m: "draft:cards", c: "base" },
      { m: "main", c: "ref:v2" },
    ]);
  });
  it("drops entries that are not objects, have no usable model, or an unknown comparison", () => {
    const raw = JSON.stringify([
      null,
      "ref:v1",
      7,
      [],
      {},
      { m: 4 },
      { m: "other:thing" },
      { m: "ref:" },
      { m: "ref:v1", c: "nope" },
      { m: "ref:v1", c: "ref:" },
      { m: "ref:v1", c: 3 },
      { m: "draft:cards", c: "base" },
    ]);
    expect(readRecent(raw)).toEqual([{ m: "draft:cards", c: "base" }]);
  });
  it("drops an over-long ref", () => {
    expect(readRecent(JSON.stringify([{ m: `ref:${"x".repeat(400)}` }, { m: "ref:ok" }]))).toEqual([{ m: "ref:ok" }]);
  });
  it("keeps only the fields it knows", () => {
    expect(readRecent(JSON.stringify([{ m: "ref:v1", extra: "x", c: undefined }]))).toEqual([{ m: "ref:v1" }]);
  });
  it("keeps at most 5, the first ones", () => {
    const raw = JSON.stringify(Array.from({ length: 9 }, (_, i) => ({ m: `ref:v${i}` })));
    expect(readRecent(raw).map((r) => r.m)).toEqual(["ref:v0", "ref:v1", "ref:v2", "ref:v3", "ref:v4"]);
  });
  it("plain main is a valid stored model only with a comparison", () => {
    expect(readRecent(JSON.stringify([{ m: "main", c: "ref:v1" }]))).toEqual([{ m: "main", c: "ref:v1" }]);
  });
});

describe("addRecent", () => {
  it("puts the new entry first", () => {
    expect(addRecent([{ m: "ref:v1" }], { m: "ref:v2" })).toEqual([{ m: "ref:v2" }, { m: "ref:v1" }]);
  });
  it("never adds plain main, and leaves the list as it was", () => {
    expect(addRecent([{ m: "ref:v1" }], { m: "main" })).toEqual([{ m: "ref:v1" }]);
    expect(addRecent([], { m: "main" })).toEqual([]);
  });
  it("adds main when it is compared with something", () => {
    expect(addRecent([], { m: "main", c: "ref:v1" })).toEqual([{ m: "main", c: "ref:v1" }]);
  });
  it("moves an entry that is already there to the front: no repeats", () => {
    expect(addRecent([{ m: "ref:v1" }, { m: "ref:v2" }, { m: "ref:v3" }], { m: "ref:v3" })).toEqual([{ m: "ref:v3" }, { m: "ref:v1" }, { m: "ref:v2" }]);
  });
  it("a version and the same version compared are two entries; the same comparison is one", () => {
    const list = addRecent(addRecent([], { m: "ref:v1" }), { m: "ref:v1", c: "main" });
    expect(list).toEqual([{ m: "ref:v1", c: "main" }, { m: "ref:v1" }]);
    expect(addRecent(list, { m: "ref:v1", c: "main" })).toEqual(list);
    expect(addRecent(list, { m: "ref:v1", c: "base" })).toHaveLength(3);
  });
  it("keeps at most 5, dropping the oldest", () => {
    let list: RecentVersion[] = [];
    for (let i = 1; i <= 7; i++) list = addRecent(list, { m: `ref:v${i}` });
    expect(RECENT_MAX).toBe(5);
    expect(list.map((r) => r.m)).toEqual(["ref:v7", "ref:v6", "ref:v5", "ref:v4", "ref:v3"]);
  });
  it("does not change the list it was given", () => {
    const list: RecentVersion[] = [{ m: "ref:v1" }];
    addRecent(list, { m: "ref:v2" });
    expect(list).toEqual([{ m: "ref:v1" }]);
  });
  it("an entry without a comparison has no `c` key", () => {
    expect("c" in addRecent([], { m: "ref:v1", c: undefined })[0]!).toBe(false);
  });
});

describe("recentLabel", () => {
  it("a git version is read-only", () => {
    expect(recentLabel({ m: "ref:v1.2" }, name)).toBe("Git: v1.2 (read-only)");
  });
  it("a git version compared with main or with another ref", () => {
    expect(recentLabel({ m: "ref:v1", c: "main" }, name)).toBe("Git: v1 compared with main");
    expect(recentLabel({ m: "ref:v1", c: "ref:v0" }, name)).toBe("Git: v1 compared with Git: v0");
  });
  it("main compared with a ref", () => {
    expect(recentLabel({ m: "main", c: "ref:HEAD~3" }, name)).toBe("Main compared with Git: HEAD~3");
  });
  it("a draft by its name, and its comparisons", () => {
    expect(recentLabel({ m: "draft:cards" }, name)).toBe("Draft: Cards");
    expect(recentLabel({ m: "draft:cards", c: "main" }, name)).toBe("Draft Cards compared with main");
    expect(recentLabel({ m: "draft:cards", c: "ref:v1" }, name)).toBe("Draft Cards compared with Git: v1");
    expect(recentLabel({ m: "draft:cards", c: "base" }, name)).toBe("Draft: Cards");
  });
  it("a draft that is gone has no label, so it drops out of the list", () => {
    expect(recentLabel({ m: "draft:gone" }, name)).toBeNull();
    expect(recentLabel({ m: "draft:gone", c: "main" }, name)).toBeNull();
  });
  it("plain main has no label", () => {
    expect(recentLabel({ m: "main" }, name)).toBeNull();
    expect(recentLabel({ m: "main", c: "main" }, name)).toBeNull();
  });
});

describe("a compared draft", () => {
  it("is kept as a comparison of main, a git version or another draft", () => {
    const list = [
      { m: "draft:cards", c: "draft:sepa" },
      { m: "main", c: "draft:sepa" },
      { m: "ref:v1", c: "draft:sepa" },
    ];
    expect(readRecent(JSON.stringify(list))).toEqual(list);
  });
  it("needs an ID of a usable length", () => {
    expect(
      readRecent(
        JSON.stringify([
          { m: "main", c: "draft:" },
          { m: "main", c: `draft:${"x".repeat(400)}` },
        ]),
      ),
    ).toEqual([]);
  });
  it("a draft compared with itself is read as the draft alone", () => {
    expect(readRecent(JSON.stringify([{ m: "draft:cards", c: "draft:cards" }]))).toEqual([{ m: "draft:cards" }]);
  });
  it("is named in the label", () => {
    expect(recentLabel({ m: "draft:cards", c: "draft:sepa" }, name)).toBe("Draft Cards compared with draft SEPA");
    expect(recentLabel({ m: "main", c: "draft:sepa" }, name)).toBe("Main compared with draft SEPA");
    expect(recentLabel({ m: "ref:v1", c: "draft:sepa" }, name)).toBe("Git: v1 compared with draft SEPA");
  });
  it("that is gone leaves no label, so that the entry drops out of the list", () => {
    for (const m of ["draft:cards", "main", "ref:v1"]) expect(recentLabel({ m, c: "draft:gone" }, name), m).toBeNull();
  });
});
