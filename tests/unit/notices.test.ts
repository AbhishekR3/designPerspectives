/** Notices (REC-01, CAN-11, Wave 34): who gets a comment notice, which comments count, the signature, the text, hidden targets, drafts, decisions, BMO, the order and the cap, and the scope key. */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ChecklistStore, checklistPath } from "../../src/core/checklist.js";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { Drafts } from "../../src/core/drafts.js";
import { buildIndex, createElement, OWNER_KEY, setProp, updateElement } from "../../src/core/modelEdits.js";
import { computeNotices, noticeScope, NOTICE_EVENT_CAP, projectNotices, type NoticeInput, type NoticeThread } from "../../src/core/notices.js";
import { Project } from "../../src/core/project.js";
import type { Workspace } from "../../src/core/workspace.js";
import type { ChecklistItem, CommentTarget, CommentThread, DecisionSummary, DraftInfo } from "../../src/shared/types.js";
import { demoDir, demoWs, tmpDir } from "./helpers.js";

const iso = (ms: number) => new Date(ms).toISOString();
const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const at = (minutes: number) => iso(T0 + minutes * 60_000);
const NOW = Date.parse("2026-12-20T12:00:00.000Z");
const WS = demoWs();
const el = (id: string): CommentTarget => ({ type: "element", id });

let n = 0;
interface ThreadOpts {
  id?: string;
  kind?: CommentThread["kind"];
  target?: CommentTarget;
  text?: string;
  replies?: [author: string, minutes: number][];
}
/** A thread started by `author` at `minutes` after T0, with replies `[author, minutes]`. */
function thread(author: string, minutes: number, o: ThreadOpts = {}): CommentThread {
  const id = o.id ?? `c-${String(++n).padStart(10, "0")}`;
  return {
    id,
    kind: o.kind ?? "comment",
    target: o.target ?? el("api-application"),
    diagram: null,
    author,
    at: at(minutes),
    text: o.text ?? "Why not a queue here?",
    status: "open",
    replies: (o.replies ?? []).map(([a, m], i) => ({ id: `r-${id}-${i}`, author: a, at: at(m), text: `reply ${i}` })),
  };
}
const nt = (t: CommentThread, modifiedAt: number | null = null): NoticeThread => ({ thread: t, modifiedAt });

const decision = (id: string, o: Partial<DecisionSummary> = {}): DecisionSummary => ({
  id,
  file: `${id}-x.md`,
  title: `Decision ${id}`,
  status: "accepted",
  kind: "choice",
  date: "2026-01-01",
  affects: [],
  tags: [],
  supersedes: [],
  supersededBy: [],
  reviewBy: "",
  decideBy: "",
  expires: "",
  triggers: { open: 0, met: 0 },
  assumptionsWrong: [],
  ...o,
});

const draft = (id: string, o: Partial<DraftInfo> = {}): DraftInfo => ({
  id,
  title: `Draft ${id}`,
  description: "",
  created: "2026-12-01",
  author: "Ana",
  behind: 0,
  branch: "",
  link: "",
  plannedFiles: 0,
  ...o,
});

const bmoItem = (id: string, o: Partial<ChecklistItem> = {}): ChecklistItem => ({
  id,
  kind: "question",
  section: "From BMO",
  text: `A secret question ${id}?`,
  status: "open",
  source: "bmo",
  author: "BMO",
  at: at(5),
  ...o,
});

function input(o: Partial<NoticeInput> = {}): NoticeInput {
  return {
    threads: [],
    workspace: WS,
    drafts: [],
    baseKey: () => "",
    draftName: () => null,
    decisions: [],
    today: "2026-12-20",
    checklist: [],
    me: ["Me"],
    signedIn: false,
    hidden: new Set(),
    since: null,
    now: NOW,
    ...o,
  };
}
const run = (o: Partial<NoticeInput> = {}) => computeNotices(input(o));
const comments = (o: Partial<NoticeInput> = {}) => run(o).notices.filter((x) => x.kind === "comment");

/** The demo model with no owner on any element (the demo sets some). */
function bare(): Workspace {
  const ws = structuredClone(WS);
  for (const e of buildIndex(ws).elements.values()) setProp(e, OWNER_KEY, null);
  return ws;
}
/** The demo model with no owners but `owner` on element `id`. */
function withOwner(id: string, owner: string): Workspace {
  const ws = bare();
  setProp(buildIndex(ws).el(id), OWNER_KEY, owner);
  return ws;
}

describe("who gets a comment notice", () => {
  it("signed out: every thread with a comment by someone else, and none that holds only my own", () => {
    const list = [nt(thread("Ana", 1)), nt(thread("Me", 2, { replies: [["me", 3]] })), nt(thread("Me", 4, { replies: [["Ben", 5]] }))];
    expect(comments({ threads: list }).map((x) => x.subject)).toEqual([`comment:${list[2]!.thread.id}`, `comment:${list[0]!.thread.id}`]);
  });

  it("signed in: a thread I started, a thread I replied to, and a thread about something I own; no other", () => {
    const mine = thread("Me", 1, { replies: [["Ana", 2]] });
    const replied = thread("Ben", 3, {
      replies: [
        ["Me", 4],
        ["Ana", 5],
      ],
    });
    const ownedEl = thread("Ana", 6, { target: el("database") });
    const other = thread("Ana", 7, { target: el("atm") });
    const ws = withOwner("database", "Me");
    const got = comments({ signedIn: true, threads: [mine, replied, ownedEl, other].map((t) => nt(t)), workspace: ws }).map((x) => x.subject);
    expect(got.sort()).toEqual([mine, replied, ownedEl].map((t) => `comment:${t.id}`).sort());
  });

  it("signed in: the owner is the shown owner, so an ancestor's owner counts; a name is compared trimmed and in any case", () => {
    // payments-service is a container of internet-banking-system.
    const ws = withOwner("internet-banking-system", "  ME  ");
    const t = thread("Ana", 1, { target: el("payments-service") });
    expect(comments({ signedIn: true, threads: [nt(t)], workspace: ws })).toHaveLength(1);
    expect(comments({ signedIn: true, threads: [nt(t)], workspace: withOwner("internet-banking-system", "Someone Else") })).toHaveLength(0);
    expect(comments({ signedIn: true, threads: [nt(t)], workspace: bare() })).toHaveLength(0);
  });

  it("signed in: a diagram whose key names an element has that element's owner; a relationship and the other diagrams have none", () => {
    const ws = withOwner("internet-banking-system", "Me");
    const rel = [...buildIndex(ws).relationships.keys()][0]!;
    const diag = (id: string) => nt(thread("Ana", 1, { target: { type: "diagram", id } }));
    for (const key of ["context-internet-banking-system", "containers-internet-banking-system"]) expect(comments({ signedIn: true, threads: [diag(key)], workspace: ws }), key).toHaveLength(1);
    // A component diagram is keyed by a container, a code diagram by an element: the owner is inherited.
    for (const key of ["components-api-application", "code-api-application"]) expect(comments({ signedIn: true, threads: [diag(key)], workspace: ws }), key).toHaveLength(1);
    for (const key of ["landscape", `connector-${rel}`, "flow-some-flow", "nonsense"]) expect(comments({ signedIn: true, threads: [diag(key)], workspace: ws }), key).toHaveLength(0);
    // A relationship has no owner, even when both its ends are owned.
    const onRel = nt(thread("Ana", 2, { target: { type: "relationship", id: rel } }));
    expect(comments({ signedIn: true, threads: [onRel], workspace: ws })).toHaveLength(0);
  });

  it("signed out ignores ownership: every thread counts", () => {
    const t = nt(thread("Ana", 1, { target: el("atm") }));
    expect(comments({ signedIn: false, threads: [t], workspace: withOwner("atm", "Someone Else") })).toHaveLength(1);
  });
});

describe("which comments count", () => {
  it("only those by others after my last comment; each reply of mine starts the count again", () => {
    const t = thread("Ana", 1, {
      replies: [
        ["Me", 2],
        ["Ben", 3],
        ["Cy", 4],
      ],
    });
    const [x] = comments({ threads: [nt(t)] });
    expect(x!.text).toBe('Cy and Ben replied to "Why not a queue here?" on API Application (2 replies)');
    // Mine is last: nothing counts.
    expect(
      comments({
        threads: [
          nt(
            thread("Ana", 1, {
              replies: [
                ["Ben", 2],
                ["Me", 3],
              ],
            }),
          ),
        ],
      }),
    ).toEqual([]);
  });

  it("my names are compared trimmed and in any case, all of them", () => {
    const t = thread("Ana", 1, {
      replies: [
        ["  ME ", 2],
        ["ben@git", 3],
      ],
    });
    expect(comments({ threads: [nt(t)], me: ["me", "Ben@Git"] })).toEqual([]);
    expect(comments({ threads: [nt(t)], me: ["me"] })).toHaveLength(1);
    expect(comments({ threads: [nt(t)], me: ["  "] })).toHaveLength(1); // an empty name is nobody
  });

  it("the sig is the number of comments by others in the whole thread: it grows only when someone else writes", () => {
    const sig = (t: CommentThread) => comments({ threads: [nt(t)] })[0]?.sig;
    const base = thread("Ana", 1, { id: "c-back" });
    expect(sig(base)).toBe("1"); // Ana writes
    expect(comments({ threads: [nt(base)] })[0]).toMatchObject({ change: "count" });
    const mine = thread("Ana", 1, { id: "c-back", replies: [["Me", 2]] });
    expect(sig(mine)).toBeUndefined(); // I reply: no notice at all
    const again = thread("Ana", 1, {
      id: "c-back",
      replies: [
        ["Me", 2],
        ["Ana", 3],
      ],
    });
    expect(sig(again)).toBe("2"); // Ana replies: new for a browser that saw "1"
    // The "(N replies)" count starts again after my reply, the sig does not.
    expect(comments({ threads: [nt(again)] })[0]!.text).toBe('Ana replied to "Why not a queue here?" on API Application');
    const more = thread("Ana", 1, {
      id: "c-back",
      replies: [
        ["Me", 2],
        ["Ana", 3],
        ["Ben", 4],
      ],
    });
    expect(sig(more)).toBe("3");
    expect(comments({ threads: [nt(more)] })[0]!.text).toContain("(2 replies)");
  });

  it("a thread with 200 replies counts them all and stays cheap", () => {
    const t = thread("Ana", 1, { replies: Array.from({ length: 200 }, (_, i) => ["Ben", 2 + i] as [string, number]) });
    const [x] = comments({ threads: [nt(t)] });
    expect(x).toMatchObject({ sig: "201", at: at(201) });
    expect(x!.text).toBe('Ben replied to a comment by Ana about API Application: "Why not a queue here?" (201 comments)');
  });
});

describe("when a comment notice happened", () => {
  it("`at` is the later of the newest counted comment's time and the thread file's time", () => {
    const t = thread("Ana", 1, { replies: [["Ben", 10]] });
    expect(comments({ threads: [nt(t, null)] })[0]!.at).toBe(at(10));
    expect(comments({ threads: [nt(t, T0 + 5 * 60_000)] })[0]!.at).toBe(at(10)); // the file is older than the comment
    expect(comments({ threads: [nt(t, T0 + 30 * 60_000)] })[0]!.at).toBe(at(30)); // a git pull brought it later
  });

  it("only counted comments give the time: a later comment of mine does not move it", () => {
    const t = thread("Ana", 1, {
      replies: [
        ["Ben", 10],
        ["Me", 20],
      ],
    });
    expect(comments({ threads: [nt(t, null)] })).toEqual([]);
    const u = thread("Ana", 1, {
      replies: [
        ["Me", 5],
        ["Ben", 10],
      ],
    });
    expect(comments({ threads: [nt(u, null)] })[0]!.at).toBe(at(10));
  });

  it("a time in the future is kept as it is", () => {
    const t = thread("Ana", 1, { replies: [["Ben", 60 * 24 * 365]] });
    expect(comments({ threads: [nt(t)] })[0]!.at).toBe(at(60 * 24 * 365));
  });

  it("a time that is not a date is ignored: the file's time stands in, and with none the notice is left out", () => {
    const t = thread("Ana", 1);
    t.at = "not a date";
    expect(comments({ threads: [nt(t, null)] })).toEqual([]);
    expect(comments({ threads: [nt(t, T0 + 7 * 60_000)] })[0]!.at).toBe(at(7));
    const u = thread("Ana", 1, { replies: [["Ben", 3]] });
    u.replies[0]!.at = "garbage";
    expect(comments({ threads: [nt(u, null)] })[0]!.at).toBe(at(1)); // Ben's time is not a number: Ana's counts
  });

  it("`since` leaves out events at or before it, and keeps later ones", () => {
    const t = thread("Ana", 1, { replies: [["Ben", 10]] });
    expect(comments({ threads: [nt(t)], since: T0 + 10 * 60_000 })).toEqual([]);
    expect(comments({ threads: [nt(t)], since: T0 + 10 * 60_000 - 1 })).toHaveLength(1);
    expect(comments({ threads: [nt(t)], since: T0 + 11 * 60_000 })).toEqual([]);
    // The file's time counts: a thread that arrived after `since` is an event though its comments are older.
    expect(comments({ threads: [nt(t, T0 + 20 * 60_000)], since: T0 + 15 * 60_000 })).toHaveLength(1);
  });

  it("`since` never drops a state notice", () => {
    const r = run({ drafts: [draft("d", { behind: 2 })], decisions: [decision("0001", { status: "proposed" })], since: NOW + 1_000_000 });
    expect(r.notices.map((x) => x.kind)).toEqual(["draft-behind", "decision"]);
  });
});

describe("the text of a comment notice", () => {
  it("a thread new to me is named by who started it, with a or an by its kind", () => {
    const text = (kind: CommentThread["kind"]) => comments({ threads: [nt(thread("  Ana Lima ", 1, { kind, text: "Is this right?" }))] })[0]!.text;
    expect(text("comment")).toBe('Ana Lima started a comment about API Application: "Is this right?"');
    expect(text("idea")).toBe('Ana Lima started an idea about API Application: "Is this right?"');
    expect(text("question")).toBe('Ana Lima started a question about API Application: "Is this right?"');
  });

  it("a thread new to me with replies names who replied to whose thread and counts its comments", () => {
    const text = (t: CommentThread) => comments({ threads: [nt(t)] })[0]!.text;
    expect(text(thread("Ana", 1, { replies: [["Ben", 2]] }))).toBe('Ben replied to a comment by Ana about API Application: "Why not a queue here?" (2 comments)');
    expect(
      text(
        thread("Ana", 1, {
          kind: "idea",
          replies: [
            ["Ben", 2],
            ["Cy", 3],
          ],
        }),
      ),
    ).toBe('Cy and Ben replied to an idea by Ana about API Application: "Why not a queue here?" (3 comments)');
    // The starter's own replies do not make them one who replied: with no one else, the thread is still "started".
    expect(
      text(
        thread("Ana", 1, {
          replies: [
            ["Ben", 2],
            [" ana ", 3],
          ],
        }),
      ),
    ).toBe('Ben replied to a comment by Ana about API Application: "Why not a queue here?" (3 comments)');
    expect(text(thread("Ana", 1, { replies: [["Ana", 2]] }))).toBe('Ana started a comment about API Application: "Why not a queue here?" (2 comments)');
  });

  it("a reply names at most two authors, newest first, then by name; one author once", () => {
    const text = (replies: [string, number][]) => comments({ threads: [nt(thread("Me", 1, { replies: [["Me", 2], ...replies] }))] })[0]!.text;
    const head = 'replied to "Why not a queue here?" on API Application';
    expect(text([["Ana", 3]])).toBe(`Ana ${head}`);
    expect(
      text([
        ["Ana", 3],
        ["Ana", 4],
      ]),
    ).toBe(`Ana ${head} (2 replies)`);
    expect(
      text([
        ["Ana", 3],
        ["Ben", 4],
      ]),
    ).toBe(`Ben and Ana ${head} (2 replies)`);
    expect(
      text([
        ["Ana", 3],
        ["Ben", 4],
        ["Cy", 5],
      ]),
    ).toBe(`Cy, Ben and 1 other ${head} (3 replies)`);
    expect(
      text([
        ["Ana", 3],
        ["Ben", 4],
        ["Cy", 5],
        ["Dee", 6],
      ]),
    ).toBe(`Dee, Cy and 2 others ${head} (4 replies)`);
    // The same time: by name.
    expect(
      text([
        ["Zed", 3],
        ["Amy", 3],
      ]),
    ).toBe(`Amy and Zed ${head} (2 replies)`);
    // One author is named once whatever the case, at their newest comment.
    expect(
      text([
        ["Ana", 3],
        ["Ben", 4],
        [" ana ", 5],
      ]),
    ).toBe(`ana and Ben ${head} (3 replies)`);
  });

  it("the excerpt turns line breaks into spaces, is trimmed and is cut at 60 characters with an ellipsis", () => {
    const text = (s: string) => comments({ threads: [nt(thread("Ana", 1, { text: s }))] })[0]!.text;
    expect(text("  one\r\ntwo\nthree  ")).toContain('"one two three"');
    expect(text("x".repeat(60))).toContain(`"${"x".repeat(60)}"`);
    expect(text("x".repeat(61))).toContain(`"${"x".repeat(60)}…"`);
    expect(text("x".repeat(500))).toContain(`"${"x".repeat(60)}…"`);
  });

  it("the excerpt never cuts an emoji in two", () => {
    const text = (s: string) => comments({ threads: [nt(thread("Ana", 1, { text: s }))] })[0]!.text;
    const cut = text("a".repeat(59) + "😀" + "bbb");
    expect(cut).toContain(`"${"a".repeat(59)}…"`);
    expect(cut).not.toMatch(/[\ud800-\udbff]…/);
    // An emoji that ends exactly at the limit stays whole.
    expect(text("a".repeat(58) + "😀" + "bbb")).toContain(`"${"a".repeat(58)}😀…"`);
    for (let i = 55; i < 62; i++) expect(text("a".repeat(i) + "😀😀😀"), String(i)).not.toMatch(/[\ud800-\udbff]…/);
  });
});

describe("the name of the target", () => {
  it("is the name in the main model: element, relationship and diagram", () => {
    const rel = [...buildIndex(WS).relationships.values()][0]!;
    const names = (target: CommentTarget) => comments({ threads: [nt(thread("Ana", 1, { target }))] })[0]!.text;
    expect(names(el("api-application"))).toContain("about API Application:");
    expect(names({ type: "relationship", id: rel.id })).toMatch(/about .+:/);
    expect(names({ type: "diagram", id: "landscape" })).not.toContain("not in the main model");
  });

  it("with no main model object, the name from a draft; without one, a fixed phrase", () => {
    const t = thread("Ana", 1, { target: el("ledger") });
    const seen: CommentTarget[] = [];
    const named = comments({ threads: [nt(t)], draftName: (x) => (seen.push(x), "Ledger Service") })[0]!.text;
    expect(named).toBe('Ana started a comment about Ledger Service: "Why not a queue here?"');
    expect(seen).toEqual([el("ledger")]);
    expect(comments({ threads: [nt(t)] })[0]!.text).toContain("about an object not in the main model:");
    // A draft is asked only for what main does not have, and only for a thread that is listed.
    comments({ threads: [nt(thread("Ana", 1)), nt(thread("Me", 1, { target: el("ledger") }))], draftName: (x) => (seen.push(x), "X") });
    expect(seen).toHaveLength(1);
  });
});

describe("hidden objects (Wave 19)", () => {
  const hidden = new Set(["database"]);
  const text = (target: CommentTarget, set: ReadonlySet<string> = hidden, ws: Workspace = WS) => comments({ threads: [nt(thread("Ana", 1, { target }))], hidden: set, workspace: ws })[0]!.text;

  it("an element, a relationship with a hidden end and a diagram of a hidden element read 'a hidden element'", () => {
    expect(text(el("database"))).toContain("about a hidden element:");
    const idx = buildIndex(WS);
    const toDb = [...idx.relationships.values()].find((r) => r.destinationId === "database")!;
    const away = [...idx.relationships.values()].find((r) => r.sourceId !== "database" && r.destinationId !== "database")!;
    expect(text({ type: "relationship", id: toDb.id })).toContain("about a hidden element:");
    expect(text({ type: "relationship", id: away.id })).not.toContain("hidden");
    for (const key of ["components-database", "code-database", "containers-database", "context-database"]) expect(text({ type: "diagram", id: key }), key).toContain("about a hidden element:");
    expect(text({ type: "diagram", id: "components-api-application" })).not.toContain("hidden");
    expect(text({ type: "diagram", id: "landscape" })).not.toContain("hidden");
    expect(text(el("api-application"))).not.toContain("hidden");
  });

  it("a hidden element's name appears nowhere in the notice, also for a thread only a draft knows", () => {
    const [x] = comments({ threads: [nt(thread("Ana", 1, { target: el("database") }))], hidden });
    expect(JSON.stringify(x)).not.toMatch(/database/i);
    // A draft would name an element only it has; a hidden one is never looked up.
    const asked: CommentTarget[] = [];
    comments({ threads: [nt(thread("Ana", 1, { target: el("database") }))], hidden, draftName: (t) => (asked.push(t), "Name") });
    expect(asked).toEqual([]);
  });

  it("an empty hidden set hides nothing", () => {
    expect(text(el("database"), new Set())).toContain("about Database:");
  });

  it("a decision that affects a hidden element is skipped; one that does not is kept", () => {
    const decisions = [decision("0001", { status: "proposed", affects: ["database"] }), decision("0002", { status: "proposed", affects: ["atm"] }), decision("0003", { status: "proposed" })];
    expect(run({ decisions, hidden }).notices.map((x) => x.subject)).toEqual(["decision:0002", "decision:0003"]);
    expect(run({ decisions }).notices.map((x) => x.subject)).toEqual(["decision:0001", "decision:0002", "decision:0003"]);
  });

  it("a model that cannot be indexed (duplicate IDs) fails closed: every target is hidden, but only when something is hidden", () => {
    const ws = structuredClone(WS);
    const sys = ws.model.softwareSystems.find((s) => s.id === "internet-banking-system")!;
    sys.containers!.push({ ...structuredClone(sys.containers![0]!) });
    expect(() => buildIndex(ws)).toThrow();
    expect(text(el("atm"), hidden, ws)).toContain("about a hidden element:");
    expect(text({ type: "diagram", id: "landscape" }, hidden, ws)).toContain("about a hidden element:");
    expect(text(el("atm"), new Set(), ws)).not.toContain("hidden");
  });
});

describe("draft notices", () => {
  it("draft-changed: only signed in, only my drafts, only a change by someone else", () => {
    const changed = { by: "Ben", at: at(40) };
    const drafts = [
      draft("mine", { author: "Me", changed }),
      draft("theirs", { author: "Ana", changed }),
      draft("mine-own", { author: "Me", changed: { by: " me ", at: at(41) } }),
      draft("mine-none", { author: "Me" }),
      draft("no-author", { author: undefined, changed }),
    ];
    const r = run({ drafts, signedIn: true });
    expect(r.notices).toEqual([
      { subject: "draft-changed:mine", kind: "draft-changed", at: at(40), sig: at(40), change: "time", text: 'Ben changed your draft "Draft mine".', target: { type: "draft", id: "mine" } },
    ]);
    expect(run({ drafts, signedIn: false }).notices).toEqual([]);
  });

  it("draft-changed follows `since` like any event", () => {
    const drafts = [draft("mine", { author: "Me", changed: { by: "Ben", at: at(40) } })];
    expect(run({ drafts, signedIn: true, since: T0 + 40 * 60_000 }).notices).toEqual([]);
    expect(run({ drafts, signedIn: true, since: T0 + 39 * 60_000 }).notices).toHaveLength(1);
  });

  it("draft-behind: signed in, my drafts only; signed out, every draft; only when behind", () => {
    const drafts = [draft("mine", { author: "Me", behind: 1 }), draft("theirs", { author: "Ana", behind: 3 }), draft("level", { author: "Me", behind: 0 })];
    const signedIn = run({ drafts, signedIn: true }).notices;
    expect(signedIn).toEqual([
      {
        subject: "draft-behind:mine",
        kind: "draft-behind",
        at: null,
        sig: "1",
        change: "count",
        text: 'Your draft "Draft mine" is 1 change behind the main model.',
        target: { type: "draft", id: "mine" },
      },
    ]);
    const out = run({ drafts, signedIn: false }).notices;
    expect(out.map((x) => [x.subject, x.sig, x.text])).toEqual([
      ["draft-behind:mine", "1", 'The draft "Draft mine" is 1 change behind the main model.'],
      ["draft-behind:theirs", "3", 'The draft "Draft theirs" is 3 changes behind the main model.'],
    ]);
  });

  it("draft-behind: the subject names the base, so a rebase is a new subject; no base, no @", () => {
    const drafts = [draft("d", { behind: 2 })];
    expect(run({ drafts, baseKey: () => "0a1b2c3d4e5f" }).notices[0]!.subject).toBe("draft-behind:d@0a1b2c3d4e5f");
    expect(run({ drafts, baseKey: () => "" }).notices[0]!.subject).toBe("draft-behind:d");
  });
});

describe("decision notices", () => {
  it("one for each decision decisionFlags reports on, with the flags in the text and the signature", () => {
    const d = decision("0004", { status: "accepted", reviewBy: "2020-01-01", triggers: { open: 1, met: 2 }, assumptionsWrong: ["k-b", "k-a"] });
    const [x] = run({ decisions: [d] }).notices;
    expect(x).toEqual({
      subject: "decision:0004",
      kind: "decision",
      at: null,
      sig: JSON.stringify([
        ["review=Review was due 2020-01-01", "trigger=2 triggers met", "assumption=2 assumptions it rests on were marked wrong"],
        ["k-a", "k-b"],
      ]),
      change: "text",
      text: 'Decision "Decision 0004" needs a look: Review was due 2020-01-01; 2 triggers met; 2 assumptions it rests on were marked wrong.',
      target: { type: "decision", id: "0004" },
    });
  });

  it("a decision with no flag has none, and a proposed one has one", () => {
    expect(run({ decisions: [decision("0001")] }).notices).toEqual([]);
    expect(run({ decisions: [decision("0002", { status: "proposed" })] }).notices[0]!.text).toBe('Decision "Decision 0002" needs a look: Proposed.');
  });

  it("the signature changes when a flag or the wrong assumptions change, and not when their order does", () => {
    const sig = (o: Partial<DecisionSummary>) => run({ decisions: [decision("0001", { status: "proposed", ...o })] }).notices[0]!.sig;
    expect(sig({ assumptionsWrong: ["k-a", "k-b"] })).toBe(sig({ assumptionsWrong: ["k-b", "k-a"] }));
    expect(sig({ assumptionsWrong: ["k-a"] })).not.toBe(sig({ assumptionsWrong: ["k-a", "k-b"] }));
    expect(sig({ reviewBy: "2020-01-01" })).not.toBe(sig({ reviewBy: "2020-01-02" }));
    expect(sig({})).not.toBe(sig({ reviewBy: "2020-01-01" }));
  });

  it("a decision that cannot be read is a notice", () => {
    expect(run({ decisions: [decision("0009", { error: "bad" })] }).notices[0]!.text).toContain("Cannot be read");
  });

  it("the day is the one passed in: a review due today counts", () => {
    const d = decision("0001", { reviewBy: "2026-12-20" });
    expect(run({ decisions: [d], today: "2026-12-20" }).notices).toHaveLength(1);
    expect(run({ decisions: [d], today: "2026-12-19" }).notices).toEqual([]);
  });
});

describe("the BMO notice", () => {
  it("counts the open items BMO asked, with the newest time, and never an item's text", () => {
    const items = [bmoItem("k-1", { at: at(3) }), bmoItem("k-2", { at: at(9) }), bmoItem("k-3", { status: "done", at: at(50) }), bmoItem("k-4", { source: "person", at: at(60) })];
    const [x] = run({ checklist: items }).notices;
    expect(x).toEqual({ subject: "bmo", kind: "bmo", at: at(9), sig: at(9), change: "time", text: "2 questions from BMO wait for an answer.", target: { type: "checklist" } });
    expect(JSON.stringify(x)).not.toContain("secret question");
  });

  it("one open question reads in the singular; none gives no notice", () => {
    expect(run({ checklist: [bmoItem("k-1")] }).notices[0]!.text).toBe("1 question from BMO waits for an answer.");
    expect(run({ checklist: [bmoItem("k-1", { status: "done" })] }).notices).toEqual([]);
    expect(run({ checklist: [] }).notices).toEqual([]);
  });

  it("is an event: `since` drops it when nothing new was asked", () => {
    const items = [bmoItem("k-1", { at: at(9) })];
    expect(run({ checklist: items, since: T0 + 9 * 60_000 }).notices).toEqual([]);
    expect(run({ checklist: items, since: T0 + 8 * 60_000 }).notices).toHaveLength(1);
  });
});

describe("the list: order, cap and total", () => {
  it("events newest first, ties by subject, then the state notices in source order and by subject", () => {
    const a = thread("Ana", 1, { id: "c-aaa" });
    const b = thread("Ana", 1, { id: "c-bbb" });
    const c = thread("Ana", 30, { id: "c-ccc" });
    const r = run({
      threads: [nt(b), nt(c), nt(a)],
      drafts: [draft("z", { behind: 1 }), draft("m", { behind: 1, author: "Me", changed: { by: "Ben", at: at(20) } })],
      decisions: [decision("0002", { status: "proposed" }), decision("0001", { status: "proposed" })],
      checklist: [bmoItem("k-1", { at: at(10) })],
      signedIn: false,
    });
    expect(r.notices.map((x) => x.subject)).toEqual(["comment:c-ccc", "bmo", "comment:c-aaa", "comment:c-bbb", "draft-behind:m", "draft-behind:z", "decision:0001", "decision:0002"]);
    expect(r.total).toBe(4);
  });

  it("at most 100 events are listed, the newest, and `total` counts them all; state notices are never cut", () => {
    const threads = Array.from({ length: 130 }, (_, i) => nt(thread("Ana", i, { id: `c-${String(i).padStart(4, "0")}` })));
    const decisions = Array.from({ length: 105 }, (_, i) => decision(String(i).padStart(4, "0"), { status: "proposed" }));
    const r = run({ threads, decisions });
    expect(NOTICE_EVENT_CAP).toBe(100);
    expect(r.total).toBe(130);
    expect(r.notices.filter((x) => x.at !== null)).toHaveLength(100);
    expect(r.notices[0]!.subject).toBe("comment:c-0129");
    expect(r.notices[99]!.subject).toBe("comment:c-0030");
    expect(r.notices.filter((x) => x.at === null)).toHaveLength(105);
  });

  it("`total` counts the events left after `since`, not those dropped by it", () => {
    const threads = Array.from({ length: 10 }, (_, i) => nt(thread("Ana", i, { id: `c-${i}` })));
    expect(run({ threads, since: T0 + 6 * 60_000 }).total).toBe(3);
  });

  it("the same input gives the same JSON, and reads no clock", () => {
    const o = {
      threads: [nt(thread("Ana", 1, { id: "c-1", replies: [["Ben", 4]] }), T0 + 9_000), nt(thread("Cy", 2, { id: "c-2" }))],
      drafts: [draft("d", { behind: 2 })],
      decisions: [decision("0001", { status: "proposed" })],
      checklist: [bmoItem("k-1")],
    };
    const first = JSON.stringify(run(o));
    expect(JSON.stringify(run(o))).toBe(first);
    expect(JSON.stringify(run({ ...o, now: NOW + 10 * 86_400_000 }))).toBe(first);
  });
});

describe("projectNotices on a project folder", () => {
  function setup(opts: { now?: () => number } = {}) {
    const dir = demoDir();
    const project = new Project(dir);
    const drafts = new Drafts(project);
    const store = new CommentStore(commentsPath(dir), { now: opts.now ?? (() => T0) });
    const checklist = new ChecklistStore(checklistPath(dir), { now: opts.now ?? (() => T0) });
    const notices = (o: { me?: string[]; signedIn?: boolean; since?: number | null; hidden?: ReadonlySet<string> } = {}) =>
      projectNotices({ project, drafts, comments: store, checklist: checklist.list(), me: o.me ?? ["Me"], signedIn: o.signedIn ?? false, since: o.since ?? null, now: NOW, hidden: o.hidden });
    return { dir, project, drafts, store, checklist, notices };
  }

  it("gathers comments, drafts, decisions and BMO's questions from the stores", () => {
    const s = setup();
    const t = s.store.add({ kind: "question", target: el("api-application"), text: "Why?", author: "Ana" });
    s.drafts.create("Plan", "", "Me");
    s.project.edit((_ws, _sc, decs) => void decs);
    s.checklist.addFromImport("some-draft", ["Is the ledger separate?"], []);
    const r = s.notices();
    const kinds = r.notices.map((x) => x.kind);
    expect(kinds).toContain("comment");
    expect(kinds).toContain("bmo");
    expect(r.notices.find((x) => x.kind === "comment")).toMatchObject({ subject: `comment:${t.id}`, sig: "1", text: 'Ana started a question about API Application: "Why?"' });
    // The demo's decisions that wait for a look come with it (the same helper as the home page).
    expect(r.notices.filter((x) => x.kind === "decision").length).toBeGreaterThan(0);
  });

  it("the file's modification time counts as arrival: a thread file written long ago and touched now is an event of now", () => {
    const s = setup();
    const t = s.store.add({ kind: "comment", target: el("atm"), text: "Old", author: "Ana" });
    const file = path.join(commentsPath(s.dir), `${t.id}.json`);
    const later = new Date(T0 + 3 * 3600_000);
    fs.utimesSync(file, later, later);
    expect(s.notices().notices.find((x) => x.subject === `comment:${t.id}`)!.at).toBe(later.toISOString());
    expect(s.notices({ since: T0 + 2 * 3600_000 }).notices.some((x) => x.subject === `comment:${t.id}`)).toBe(true);
    expect(s.notices({ since: T0 + 4 * 3600_000 }).notices.some((x) => x.subject === `comment:${t.id}`)).toBe(false);
  });

  it("a target that only a draft has is named from the first draft, in ID order, that has it", () => {
    const s = setup();
    const b = s.drafts.create("B draft");
    const a = s.drafts.create("A draft");
    for (const [id, name] of [
      [b, "From B"],
      [a, "From A"],
    ] as const) {
      // The same ID in both drafts, with different names.
      s.drafts.get(id).edit((ws) => void createElement(ws, { kind: "container", id: "ledger", name, parentId: "internet-banking-system" }));
    }
    s.store.add({ kind: "comment", target: el("ledger"), text: "Where?", author: "Ana" });
    const [x] = s.notices().notices.filter((n) => n.kind === "comment");
    expect(s.drafts.ids()).toEqual(["a-draft", "b-draft"]);
    expect(x!.text).toContain("about From A:");
    s.store.add({ kind: "comment", target: el("nothing-anywhere"), text: "Gone", author: "Ana" });
    expect(
      s
        .notices()
        .notices.filter((n) => n.kind === "comment")
        .some((n) => n.text.includes("about an object not in the main model")),
    ).toBe(true);
  });

  it("a draft that is behind gives a draft-behind notice whose subject carries a hash of the base: the same bytes keep it, other bytes (a rebase) change it", () => {
    const s = setup();
    const id = s.drafts.create("Plan", "", "Me");
    s.project.edit((ws, sc) => updateElement(ws, sc, "atm", { description: "Changed in main" }));
    const base = path.join(s.drafts.dir, id, "base", "workspace.json");
    const subject = () => s.notices().notices.find((x) => x.kind === "draft-behind")?.subject;
    const hashOf = () => createHash("sha256").update(fs.readFileSync(base)).digest("hex").slice(0, 12);
    const found = s.notices().notices.find((x) => x.kind === "draft-behind")!;
    expect(found.subject).toBe(`draft-behind:${id}@${hashOf()}`);
    expect(Number(found.sig)).toBeGreaterThan(0);
    expect(found.text).toBe(`The draft "Plan" is ${found.sig} ${found.sig === "1" ? "change" : "changes"} behind the main model.`);
    const first = found.subject;
    // A new time, and the same bytes written again (a restore, a checkout): the same subject.
    const later = new Date("2026-12-11T08:00:00.000Z");
    fs.utimesSync(base, later, later);
    expect(subject()).toBe(first);
    const bytes = fs.readFileSync(base);
    fs.rmSync(base);
    fs.writeFileSync(base, bytes);
    expect(subject()).toBe(first);
    // Other bytes: a new subject.
    fs.writeFileSync(base, Buffer.concat([bytes, Buffer.from("\n")]));
    expect(subject()).toBe(`draft-behind:${id}@${hashOf()}`);
    expect(subject()).not.toBe(first);
    // A base that is a link is never read: no key, so no @ part.
    const real = path.join(tmpDir(), "elsewhere.json");
    fs.writeFileSync(real, bytes);
    fs.rmSync(base);
    fs.symlinkSync(real, base);
    expect(s.drafts.baseKey(id)).toBe("");
    // Without a base the draft is not behind (it is counted from the base): no notice.
    fs.rmSync(base);
    expect(s.notices().notices.find((x) => x.kind === "draft-behind" && x.subject.startsWith(`draft-behind:${id}`))).toBeUndefined();
    // A name that is not a draft ID gives no key and reads nothing.
    expect(s.drafts.baseKey("../..")).toBe("");
  });

  it("a layout-only change to main (moving a box) is reported by `behind`: this records what it does", () => {
    const s = setup();
    const id = s.drafts.create("Plan", "", "Me");
    expect(s.drafts.info(id).behind).toBe(0);
    s.project.edit((ws) => {
      const view = ws.views?.containerViews?.find((v) => v.key === "containers-internet-banking-system");
      expect(view, "the demo has this view").toBeTruthy();
      const first = view!.elements![0]!;
      first.x = (first.x ?? 0) + 40;
    });
    const behind = s.drafts.info(id).behind;
    const notice = s.notices().notices.find((x) => x.kind === "draft-behind");
    // A moved box counts as a layout change in the summary, which `behind` does not add: no notice.
    expect(behind).toBe(0);
    expect(notice).toBeUndefined();
  });

  it("reads main whatever draft is open: a draft's decisions never count", () => {
    const s = setup();
    const id = s.drafts.create("Plan");
    s.drafts.get(id).edit((_ws, _sc, decs) => {
      decs.push({ ...s.project.decisions[0]!, id: "9999", file: "9999-x.md", title: "Draft only", status: "proposed" });
    });
    expect(s.notices().notices.some((x) => x.subject === "decision:9999")).toBe(false);
  });

  it("the same folder gives the same JSON twice", () => {
    const s = setup();
    s.store.add({ kind: "comment", target: el("atm"), text: "Hi", author: "Ana" });
    expect(JSON.stringify(s.notices())).toBe(JSON.stringify(s.notices()));
  });
});

describe("noticeScope", () => {
  it("is 16 hex characters, the same for the same folder through a link, and different for other folders", () => {
    const a = tmpDir();
    const b = tmpDir();
    const link = path.join(tmpDir(), "link");
    fs.symlinkSync(a, link);
    expect(noticeScope(a)).toMatch(/^[0-9a-f]{16}$/);
    expect(noticeScope(link)).toBe(noticeScope(a));
    expect(noticeScope(b)).not.toBe(noticeScope(a));
    expect(noticeScope(a)).toBe(noticeScope(a));
  });

  it("a folder that is not there still has a scope, by its resolved path", () => {
    const gone = path.join(tmpDir(), "nope");
    expect(noticeScope(gone)).toMatch(/^[0-9a-f]{16}$/);
    expect(noticeScope(gone)).toBe(noticeScope(gone));
  });
});

describe("an old single comments.json, not split yet", () => {
  it("gives every thread the old file's time, read once (not a look per thread)", () => {
    const dir = path.join(tmpDir(), "architecture");
    fs.mkdirSync(dir, { recursive: true });
    const thread = (n: number) => ({
      id: `c-00000000${String(n).padStart(2, "0")}`,
      kind: "comment",
      target: { type: "element", id: "atm" },
      author: "Ana",
      at: new Date(T0 + n * 1000).toISOString(),
      text: `Thread ${n}`,
      status: "open",
      replies: [],
    });
    const legacy = path.join(dir, "comments.json");
    fs.writeFileSync(legacy, JSON.stringify({ threads: Array.from({ length: 40 }, (_, i) => thread(i + 1)) }));
    const when = new Date(T0 + 3_600_000);
    fs.utimesSync(legacy, when, when);
    const store = new CommentStore(path.join(dir, "comments"), { readOnly: true });
    const list = store.listWithTimes();
    expect(list).toHaveLength(40);
    expect(new Set(list.map((x) => x.modifiedAt))).toEqual(new Set([when.getTime()]));
  });
});
