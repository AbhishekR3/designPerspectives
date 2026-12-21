/** What a browser has seen of the notices (REC-01, CAN-11, Wave 34, ui/src/preferences.ts): the storage key per project and person, reading stored text safely, what is new and what is listed, opening, dismissing, clearing, the cap of 500 and merging two tabs. */

import { afterEach, beforeAll, describe, expect, it } from "vitest";

/*
 * The page's own module is loaded by a path held in a variable (see recent-versions.test.ts): it is written for the page's
 * build, which the one-pass typecheck of the server and the tests does not accept when it reads it. The shapes below are
 * what these tests use.
 */
type Change = "count" | "time" | "text";
interface Key {
  subject: string;
  kind: string;
  at: string | null;
  sig: string;
  change: Change;
}
interface Seen {
  v: 1;
  opened: string | null;
  cleared: string | null;
  seen: Record<string, string>;
  dismissed: Record<string, string>;
}
type List = { now: string; notices: Key[] };
let NOTICE_MAP_MAX: number;
let noticeSeenKey: (scope: string, user: string | null) => string;
let readNoticeSeen: (raw: string | null) => Seen | null;
let loadNoticeSeen: (key: string) => Seen | null;
let saveNoticeSeen: (key: string, rec: Seen) => void;
let isNewerSig: (change: Change, sig: string, prev: string) => boolean;
let isNoticeNew: (n: Key, rec: Seen | null) => boolean;
let isNoticeListed: (n: Key, rec: Seen | null) => boolean;
let countNewNotices: (list: Key[], rec: Seen | null) => number;
let markNoticesOpened: (rec: Seen | null, list: List) => Seen;
let dismissNotice: (rec: Seen | null, n: Key) => Seen;
let clearNotices: (rec: Seen | null, list: List) => Seen;
beforeAll(async () => {
  const preferences = "../../ui/src/preferences.js";
  ({ NOTICE_MAP_MAX, noticeSeenKey, readNoticeSeen, loadNoticeSeen, saveNoticeSeen, isNewerSig, isNoticeNew, isNoticeListed, countNewNotices, markNoticesOpened, dismissNotice, clearNotices } =
    await import(preferences));
});

const T = (m: number) => new Date(Date.parse("2026-12-20T10:00:00.000Z") + m * 60_000).toISOString();
const rec = (o: Partial<Seen> = {}): Seen => ({ v: 1, opened: null, cleared: null, seen: {}, dismissed: {}, ...o });
const event = (subject: string, at: string, sig = "1", change: Change = "count"): Key => ({ subject, kind: "comment", at, sig, change });
const state = (subject: string, sig = "1", change: Change = "count"): Key => ({ subject, kind: "draft-behind", at: null, sig, change });
const list = (now: string, ...notices: Key[]): List => ({ now, notices });

describe("noticeSeenKey", () => {
  it("is per project, by the server's scope", () => {
    expect(noticeSeenKey("0123456789abcdef", null)).toBe("dp.notices:0123456789abcdef");
    expect(noticeSeenKey("aaaaaaaaaaaaaaaa", null)).not.toBe(noticeSeenKey("bbbbbbbbbbbbbbbb", null));
  });
  it("is per person, by lower-cased name; none or empty is the key with no person", () => {
    expect(noticeSeenKey("s", "Sam")).toBe("dp.notices:s:user:sam");
    expect(noticeSeenKey("s", "SAM")).toBe(noticeSeenKey("s", "sam"));
    expect(noticeSeenKey("s", "sam")).not.toBe(noticeSeenKey("s", "kim"));
    expect(noticeSeenKey("s", "sam")).not.toBe(noticeSeenKey("s", null));
    expect(noticeSeenKey("s", "")).toBe(noticeSeenKey("s", null));
  });
  it("is not the key of the recent versions or the lens", () => {
    expect(noticeSeenKey("s", null)).not.toMatch(/^dp\.(lens|recentVersions)/);
  });
});

describe("readNoticeSeen", () => {
  it("nothing and empty text are no record", () => {
    expect(readNoticeSeen(null)).toBeNull();
    expect(readNoticeSeen("")).toBeNull();
  });
  it("never throws on text that is not JSON, or JSON that is not a record of version 1", () => {
    for (const raw of ["{", "not json", "42", "null", '"x"', "[]", "[1]", "{}", '{"v":2}', '{"v":"1"}', '{"opened":"2026-12-20T10:00:00.000Z"}']) expect(readNoticeSeen(raw), raw).toBeNull();
  });
  it("keeps a good record as it is", () => {
    const good = rec({ opened: T(0), cleared: T(-5), seen: { "comment:c-1": "2" }, dismissed: { bmo: T(3) } });
    expect(readNoticeSeen(JSON.stringify(good))).toEqual(good);
  });
  it("a missing part is empty; a time that is not a time, not text or too long is none; only text values stay in a map", () => {
    expect(readNoticeSeen('{"v":1}')).toEqual(rec());
    expect(readNoticeSeen(JSON.stringify({ v: 1, opened: "yesterday", cleared: 5, seen: { a: "1", b: 2, c: null, d: ["x"] }, dismissed: "no" }))).toEqual(rec({ seen: { a: "1" } }));
    expect(readNoticeSeen(JSON.stringify({ v: 1, opened: `2026-12-20T10:00:00.000Z${" ".repeat(70)}` }))).toEqual(rec());
    expect(readNoticeSeen(JSON.stringify({ v: 1, seen: [["a", "1"]], dismissed: ["x"] }))).toEqual(rec());
  });
  it("drops the unknown keys", () => {
    expect(readNoticeSeen(JSON.stringify({ v: 1, extra: 1, seen: { a: "1" } }))).toEqual(rec({ seen: { a: "1" } }));
  });
  it("keeps at most 500 entries of each map, the last ones", () => {
    const many = Object.fromEntries(Array.from({ length: 700 }, (_, i) => [`comment:c-${i}`, String(i)]));
    const r = readNoticeSeen(JSON.stringify({ v: 1, seen: many, dismissed: many }))!;
    expect(NOTICE_MAP_MAX).toBe(500);
    for (const m of [r.seen, r.dismissed]) {
      expect(Object.keys(m)).toHaveLength(500);
      expect(Object.keys(m)[0]).toBe("comment:c-200");
      expect(m["comment:c-699"]).toBe("699");
      expect(m["comment:c-0"]).toBeUndefined();
    }
  });
});

describe("loadNoticeSeen and saveNoticeSeen", () => {
  const g = globalThis as { window?: unknown };
  afterEach(() => {
    delete g.window;
  });
  const fakeStorage = () => {
    const data = new Map<string, string>();
    g.window = { localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) } };
    return data;
  };

  it("writes the record under the key and reads it back", () => {
    const data = fakeStorage();
    const r = rec({ opened: T(0), seen: { a: "1" } });
    saveNoticeSeen("dp.notices:x", r);
    expect(JSON.parse(data.get("dp.notices:x")!)).toEqual(r);
    expect(loadNoticeSeen("dp.notices:x")).toEqual(r);
    expect(loadNoticeSeen("dp.notices:other")).toBeNull();
  });
  it("a bad stored value is no record", () => {
    fakeStorage().set("dp.notices:x", "{oops");
    expect(loadNoticeSeen("dp.notices:x")).toBeNull();
  });
  it("storage that is not there reads nothing and saves nothing, with no error", () => {
    delete g.window;
    expect(loadNoticeSeen("dp.notices:x")).toBeNull();
    expect(() => saveNoticeSeen("dp.notices:x", rec())).not.toThrow();
    g.window = {
      localStorage: {
        getItem: () => {
          throw new Error("denied");
        },
        setItem: () => {
          throw new Error("full");
        },
      },
    };
    expect(loadNoticeSeen("dp.notices:x")).toBeNull();
    expect(() => saveNoticeSeen("dp.notices:x", rec())).not.toThrow();
  });
});

describe("isNewerSig", () => {
  it("count: a higher number is newer; the same or a lower one is not", () => {
    expect(isNewerSig("count", "2", "1")).toBe(true);
    expect(isNewerSig("count", "10", "9")).toBe(true); // not a text comparison
    expect(isNewerSig("count", "1", "1")).toBe(false);
    expect(isNewerSig("count", "1", "2")).toBe(false);
    expect(isNewerSig("count", "0", "3")).toBe(false);
  });
  it("time: a later time is newer", () => {
    expect(isNewerSig("time", T(5), T(1))).toBe(true);
    expect(isNewerSig("time", T(1), T(1))).toBe(false);
    expect(isNewerSig("time", T(1), T(5))).toBe(false);
    // The same moment written two ways is not newer.
    expect(isNewerSig("time", "2026-12-20T10:00:00Z", "2026-12-20T10:00:00.000Z")).toBe(false);
  });
  it("text: any other value is newer", () => {
    expect(isNewerSig("text", "b", "a")).toBe(true);
    expect(isNewerSig("text", "a", "b")).toBe(true);
    expect(isNewerSig("text", "a", "a")).toBe(false);
  });
  it("a value that does not parse for its kind is newer when it differs", () => {
    expect(isNewerSig("count", "many", "1")).toBe(true);
    expect(isNewerSig("count", "many", "many")).toBe(false);
    expect(isNewerSig("count", "2", "few")).toBe(true);
    expect(isNewerSig("time", "later", T(0))).toBe(true);
    expect(isNewerSig("time", "later", "later")).toBe(false);
  });
});

describe("isNoticeNew", () => {
  it("with no record at all everything is new, an event and a state", () => {
    expect(isNoticeNew(event("comment:a", T(0)), null)).toBe(true);
    expect(isNoticeNew(state("draft-behind:a"), null)).toBe(true);
  });
  it("a subject seen is new only when its sig is newer, by its own kind of change", () => {
    const r = rec({ opened: T(10), seen: { "comment:a": "1", "draft-behind:d": "3", "draft-changed:d": T(2), "decision:1": "x" } });
    expect(isNoticeNew(event("comment:a", T(20), "1"), r)).toBe(false); // seen, even though its time is after `opened`
    expect(isNoticeNew(event("comment:a", T(20), "2"), r)).toBe(true);
    expect(isNoticeNew(state("draft-behind:d", "3"), r)).toBe(false);
    expect(isNoticeNew(state("draft-behind:d", "4"), r)).toBe(true); // falls further behind
    expect(isNoticeNew(state("draft-behind:d", "2"), r)).toBe(false); // closer to main
    expect(isNoticeNew(event("draft-changed:d", T(30), T(30), "time"), r)).toBe(true);
    expect(isNoticeNew(event("draft-changed:d", T(1), T(1), "time"), r)).toBe(false);
    expect(isNoticeNew(state("decision:1", "x", "text"), r)).toBe(false);
    expect(isNoticeNew(state("decision:1", "y", "text"), r)).toBe(true);
  });
  it("a subject not seen: a state is new; an event is new only when it came after the panel was last opened", () => {
    const r = rec({ opened: T(10) });
    expect(isNoticeNew(state("draft-behind:x"), r)).toBe(true);
    expect(isNoticeNew(event("comment:x", T(11)), r)).toBe(true);
    expect(isNoticeNew(event("comment:x", T(10)), r)).toBe(false);
    expect(isNoticeNew(event("comment:x", T(9)), r)).toBe(false);
  });
  it("a record that was never opened has every event new", () => {
    expect(isNoticeNew(event("comment:x", T(-1000)), rec())).toBe(true);
  });
  it("the back-and-forth: seen '1', the server now says '2'", () => {
    const afterOpen = markNoticesOpened(null, list(T(10), event("comment:c-1", T(1), "1")));
    expect(afterOpen.seen["comment:c-1"]).toBe("1");
    expect(isNoticeNew(event("comment:c-1", T(1), "1"), afterOpen)).toBe(false); // Ana wrote: seen
    // I reply (the server gives no notice), then Ana replies: sig 2, at a time after `opened`.
    expect(isNoticeNew(event("comment:c-1", T(15), "2"), afterOpen)).toBe(true);
    // And a notice seen at "2" that falls back to "1" (a reply deleted) is not new.
    const seenTwo = markNoticesOpened(afterOpen, list(T(20), event("comment:c-1", T(15), "2")));
    expect(isNoticeNew(event("comment:c-1", T(15), "1"), seenTwo)).toBe(false);
  });
});

describe("isNoticeListed", () => {
  it("everything is listed with no record, or with nothing cleared or dismissed", () => {
    expect(isNoticeListed(event("comment:a", T(0)), null)).toBe(true);
    expect(isNoticeListed(state("bmo"), rec({ opened: T(5), seen: { bmo: "1" } }))).toBe(true);
  });
  it("an event at or before `cleared` is not listed; a later one is", () => {
    const r = rec({ cleared: T(10) });
    expect(isNoticeListed(event("comment:a", T(9)), r)).toBe(false);
    expect(isNoticeListed(event("comment:a", T(10)), r)).toBe(false);
    expect(isNoticeListed(event("comment:a", T(11)), r)).toBe(true);
  });
  it("a state notice is not left out by `cleared` (only a dismiss hides it)", () => {
    expect(isNoticeListed(state("draft-behind:d"), rec({ cleared: T(10) }))).toBe(true);
  });
  it("a dismissed notice stays out until its sig is newer than the one dismissed", () => {
    const r = rec({ dismissed: { "comment:a": "2", "draft-behind:d": "3" } });
    expect(isNoticeListed(event("comment:a", T(0), "2"), r)).toBe(false);
    expect(isNoticeListed(event("comment:a", T(0), "1"), r)).toBe(false);
    expect(isNoticeListed(event("comment:a", T(0), "3"), r)).toBe(true);
    expect(isNoticeListed(state("draft-behind:d", "3"), r)).toBe(false);
    expect(isNoticeListed(state("draft-behind:d", "4"), r)).toBe(true);
    expect(isNoticeListed(event("comment:other", T(0), "1"), r)).toBe(true);
  });
});

describe("countNewNotices", () => {
  it("counts the notices that are new and listed", () => {
    const r = rec({ opened: T(10), cleared: T(5), seen: { "comment:seen": "1" }, dismissed: { "comment:dismissed": "1" } });
    const notices = [
      event("comment:new", T(20)), // new, listed
      event("comment:seen", T(20), "1"), // seen
      event("comment:dismissed", T(20), "1"), // dismissed
      event("comment:old", T(4)), // cleared (and not after opened)
      state("draft-behind:d"), // a state not seen: new
      event("comment:again", T(30), "2"), // not in seen, after opened: new
    ];
    expect(countNewNotices(notices, r)).toBe(3);
    expect(countNewNotices([], r)).toBe(0);
    expect(countNewNotices(notices, null)).toBe(6);
  });
});

describe("markNoticesOpened", () => {
  it("sets `opened` to the server's time of the list and `seen` to the signatures in it", () => {
    const l = list(T(30), event("comment:a", T(1), "2"), state("draft-behind:d", "5"));
    const r = markNoticesOpened(null, l);
    expect(r).toEqual(rec({ opened: T(30), seen: { "comment:a": "2", "draft-behind:d": "5" } }));
    expect(countNewNotices(l.notices, r)).toBe(0);
  });
  it("`opened` is the list's time, never moved by a notice dated in the future", () => {
    const l = list(T(30), event("comment:a", T(60 * 24 * 365)));
    const r = markNoticesOpened(null, l);
    expect(r.opened).toBe(T(30));
    // A thread that arrives after the opening is new even though an earlier one was dated far ahead.
    expect(isNoticeNew(event("comment:b", T(31)), r)).toBe(true);
  });
  it("a time written another way is stored the way the server writes it", () => {
    expect(markNoticesOpened(null, list("2026-12-20T10:00:00Z")).opened).toBe("2026-12-20T10:00:00.000Z");
  });
  it("a list time that is not a time leaves `opened` as it was, and still marks the notices seen", () => {
    expect(markNoticesOpened(rec({ opened: T(1) }), list("garbage", state("bmo", "x", "time"))).opened).toBe(T(1));
    expect(markNoticesOpened(null, list("garbage")).opened).toBeNull();
    expect(markNoticesOpened(null, list("garbage", state("bmo"))).seen).toEqual({ bmo: "1" });
  });
  it("keeps what was there: cleared, dismissed and the other seen subjects", () => {
    const before = rec({ opened: T(1), cleared: T(0), seen: { old: "9" }, dismissed: { x: "1" } });
    const r = markNoticesOpened(before, list(T(5), state("bmo")));
    expect(r).toEqual({ v: 1, opened: T(5), cleared: T(0), seen: { old: "9", bmo: "1" }, dismissed: { x: "1" } });
    expect(before.opened).toBe(T(1)); // the record passed in is not changed
  });
  it("keeps at most 500 subjects, the latest set", () => {
    const first = list(T(1), ...Array.from({ length: 400 }, (_, i) => state(`a:${i}`)));
    const second = list(T(2), ...Array.from({ length: 300 }, (_, i) => state(`b:${i}`)));
    const r = markNoticesOpened(markNoticesOpened(null, first), second);
    const keys = Object.keys(r.seen);
    expect(keys).toHaveLength(500);
    expect(keys.filter((k) => k.startsWith("b:"))).toHaveLength(300); // all the latest
    expect(keys.filter((k) => k.startsWith("a:"))).toHaveLength(200);
    expect(r.seen["a:0"]).toBeUndefined();
    expect(r.seen["a:399"]).toBe("1");
    // A subject seen again becomes the latest.
    const again = markNoticesOpened(r, list(T(3), state("a:200")));
    expect(Object.keys(again.seen).at(-1)).toBe("a:200");
    expect(Object.keys(again.seen)).toHaveLength(500);
  });
});

describe("dismissNotice", () => {
  it("stores the sig, hides the notice, and the notice comes back when its sig is newer", () => {
    const n = event("comment:a", T(1), "2");
    const r = dismissNotice(null, n);
    expect(r.dismissed).toEqual({ "comment:a": "2" });
    expect(isNoticeListed(n, r)).toBe(false);
    expect(isNoticeListed(event("comment:a", T(9), "3"), r)).toBe(true);
  });
  it("changes nothing else, and not the record passed in", () => {
    const before = rec({ opened: T(1), seen: { "comment:a": "2" } });
    const r = dismissNotice(before, event("comment:a", T(1), "2"));
    expect(r).toMatchObject({ opened: T(1), seen: { "comment:a": "2" } });
    expect(before.dismissed).toEqual({});
  });
  it("a second dismiss of the same subject replaces the sig and keeps at most 500", () => {
    let r = dismissNotice(null, event("comment:a", T(1), "1"));
    r = dismissNotice(r, event("comment:a", T(1), "3"));
    expect(r.dismissed).toEqual({ "comment:a": "3" });
    for (let i = 0; i < 520; i++) r = dismissNotice(r, event(`comment:n${i}`, T(1)));
    expect(Object.keys(r.dismissed)).toHaveLength(500);
    expect(r.dismissed["comment:n519"]).toBe("1");
    expect(r.dismissed["comment:a"]).toBeUndefined();
  });
});

describe("clearNotices", () => {
  it("is opened, with `cleared` the same time and every current notice dismissed", () => {
    const l = list(T(30), event("comment:a", T(1), "2"), state("draft-behind:d", "5"));
    const r = clearNotices(null, l);
    expect(r).toEqual(rec({ opened: T(30), cleared: T(30), seen: { "comment:a": "2", "draft-behind:d": "5" }, dismissed: { "comment:a": "2", "draft-behind:d": "5" } }));
    expect(l.notices.some((n) => isNoticeListed(n, r))).toBe(false);
    expect(countNewNotices(l.notices, r)).toBe(0);
  });
  it("a later event, a newer sig and a new subject are listed and new again", () => {
    const l = list(T(30), event("comment:a", T(1), "2"), state("draft-behind:d", "5"));
    const r = clearNotices(null, l);
    expect(isNoticeListed(event("comment:a", T(40), "3"), r)).toBe(true);
    expect(isNoticeListed(state("draft-behind:d", "6"), r)).toBe(true);
    expect(isNoticeListed(event("comment:b", T(31)), r)).toBe(true);
    expect(isNoticeNew(event("comment:b", T(31)), r)).toBe(true);
    // The same thread with a later time but the same sig stays gone: a thread file touched by a checkout is not news.
    expect(isNoticeListed(event("comment:a", T(45), "2"), r)).toBe(false); // its time is after `cleared`, but the dismiss holds
    expect(isNoticeNew(event("comment:a", T(45), "2"), r)).toBe(false);
  });
  it("a list time that is not a time leaves `cleared` empty", () => {
    expect(clearNotices(null, list("garbage", state("bmo"))).cleared).toBeNull();
  });
});

describe("a list older than the record (two tabs)", () => {
  it("opening on it keeps the record's time and sigs and only adds the subjects the record lacks", () => {
    const stored = rec({ opened: T(20), seen: { "comment:t": "2" } });
    const r = markNoticesOpened(stored, list(T(0), event("comment:t", T(-5), "1"), event("comment:u", T(-4), "1")));
    expect(r.opened).toBe(T(20));
    expect(r.seen).toEqual({ "comment:t": "2", "comment:u": "1" });
  });
  it("a newer list sets every subject it has, a lower count too (the server's state is the truth)", () => {
    const r = markNoticesOpened(rec({ opened: T(0), seen: { "comment:t": "3" } }), list(T(5), event("comment:t", T(4), "2")));
    expect(r).toMatchObject({ opened: T(5), seen: { "comment:t": "2" } });
  });
  it("clearing on it never moves `cleared` back nor takes back a dismissal", () => {
    const stored = rec({ opened: T(20), cleared: T(20), dismissed: { "comment:t": "2" } });
    const r = clearNotices(stored, list(T(0), event("comment:t", T(-5), "1"), event("comment:u", T(-4), "1")));
    expect(r.cleared).toBe(T(20));
    expect(r.dismissed).toEqual({ "comment:t": "2", "comment:u": "1" });
  });
  it("a dismiss never takes back a later count or time another tab dismissed; a text is always set", () => {
    const stored = rec({ dismissed: { "comment:t": "3", bmo: T(9), "decision:1": "b" } });
    expect(dismissNotice(stored, event("comment:t", T(1), "2")).dismissed["comment:t"]).toBe("3");
    expect(dismissNotice(stored, event("comment:t", T(1), "4")).dismissed["comment:t"]).toBe("4");
    expect(dismissNotice(stored, event("bmo", T(5), T(5), "time")).dismissed.bmo).toBe(T(9));
    expect(dismissNotice(stored, state("decision:1", "a", "text")).dismissed["decision:1"]).toBe("a");
  });
  it("the case from the review: a tab left open on an old list does not bring back what another tab saw", () => {
    // Tab A loaded at 10:00 with thread T at sig 1; tab B opened the bell at 10:20 with T at sig 2; then A opens its old list.
    const tabB = markNoticesOpened(null, list(T(20), event("comment:t", T(15), "2")));
    const afterA = markNoticesOpened(tabB, list(T(0), event("comment:t", T(-5), "1")));
    expect(isNoticeNew(event("comment:t", T(15), "2"), afterA)).toBe(false);
    const clearedByA = clearNotices(dismissNotice(tabB, event("comment:t", T(15), "2")), list(T(0), event("comment:t", T(-5), "1")));
    expect(isNoticeListed(event("comment:t", T(15), "2"), clearedByA)).toBe(false);
  });
});
