/** The page's own rules of digests (COD-13): how many stand where, what a build is asked for, what it did, which rows show first, the words of a row, and of summaries who may decide, what is asked next and when none can be asked for. */

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { Project } from "../../src/core/project.js";
import { decide, heldPermissions, permissions, type Who } from "../../src/server/auth.js";
import * as words from "../../src/shared/digestWords.js";
import { PRESETS } from "../../src/shared/permissions.js";
import { DIGEST_IDS_MAX, type DigestRow, type DigestState, type DigestSummary } from "../../src/shared/types.js";
import * as page from "../../ui/src/common/digestsText.js";
import { canDecideSummary } from "../../ui/src/pages/importPermissions.js";
import { build, built, look, recordFile, write } from "./digestFixture.js";

const STATES = Object.keys(words.STATE_LABEL) as DigestState[];

const row = (id: string, state: DigestState, more: Partial<DigestRow> = {}): DigestRow => {
  const there = state !== "none" && state !== "closed" && state !== "unreadable";
  return { id, name: `The ${id}`, level: "c2", parent: "shop", paths: ["src"], files: there ? 3 : null, built: there ? "2026-12-01" : null, here: there, state, why: "", summary: null, ...more };
};
const inside = (parent: string, id: string, state: DigestState, more: Partial<DigestRow> = {}): DigestRow => row(id, state, { level: "c3", parent, ...more });
/** `n` containers, each with `k` components, all with a digest that is up to date. */
const many = (n: number, k: number, state: DigestState = "current"): DigestRow[] =>
  Array.from({ length: n }, (_, c) => [row(`c${c}`, state), ...Array.from({ length: k }, (_, i) => inside(`c${c}`, `c${c}-${i}`, state))]).flat();
const set = (rows: DigestRow[], ids: string[], state: DigestState): DigestRow[] => rows.map((r) => (ids.includes(r.id) ? { ...r, state } : r));
const withSummary = (rows: DigestRow[], ids: string[], state: DigestSummary["state"], more: Partial<DigestSummary> = {}): DigestRow[] =>
  rows.map((r) => (ids.includes(r.id) ? { ...r, summary: { state, ...more } } : r));
const said = (rows: DigestRow[], all = false): string => page.shownText(page.listOf(rows, all).shown, rows);
const shownIds = (rows: DigestRow[], all = false): string[] => page.listOf(rows, all).groups.flatMap((g) => [g.container.id, ...g.parts.map((p) => p.id)]);

describe("the head line", () => {
  it("counts each state for itself, and says up to date only of what is", () => {
    const rows = [row("a", "current"), row("b", "changed"), inside("b", "c", "none"), inside("b", "d", "not-checked"), row("e", "closed"), row("f", "closed"), row("g", "unreadable")];
    expect(page.headText({ rows })).toBe("5 containers and 2 components: 1 up to date, 1 out of date, 1 not built, 2 name a closed path, 1 cannot be read, 1 not checked.");
    expect(page.headText({ rows: [row("e", "closed"), inside("e", "x", "not-checked")] })).toBe("1 container and 1 component: 1 names a closed path, 1 not checked.");
    expect(page.headText({ rows: [row("a", "not-checked")] })).not.toContain("up to date");
  });

  it("says where the map stands and why, once a build made one", () => {
    const rows = [row("a", "current")];
    expect(page.mapText({ rows, map: { state: "current", why: "" } })).toBe("Map of the code: up to date.");
    expect(page.mapText({ rows, map: { state: "changed", why: words.MAP_CHANGED } })).toBe(`Map of the code: out of date. ${words.MAP_CHANGED}`);
    expect(page.mapText({ rows, map: { state: "none", why: words.MAP_NOT_BUILT } })).toContain("not built");
    expect(page.mapText({ rows: [row("a", "none")], map: { state: "none", why: words.MAP_NOT_BUILT } })).toBeNull();
  });

  it("tells the readiness report how many are out of date, and nothing when none is", () => {
    expect(page.outOfDateText({ changed: 2 })).toBe("2 digests of the code are out of date, and BMO is told so.");
    expect(page.outOfDateText({ changed: 1 })).toBe("1 digest of the code is out of date, and BMO is told so.");
    expect(page.outOfDateText({ changed: 0 })).toBeNull();
    expect(page.outOfDateText(null)).toBeNull();
  });
});

describe("when dP cannot look at the code", () => {
  const problem = words.NO_CODE_HERE;
  const rows = [row("a", "not-checked", { why: problem }), row("b", "none", { why: words.NOT_BUILT })];

  it("the list shows as long as there is a digest to read, and says the reason once, above it", () => {
    expect([page.listShows({ rows, problem }), page.listShows({ rows: [rows[1]!], problem }), page.listShows({ rows: [rows[1]!] }), page.listShows({ rows: [] })]).toEqual([true, false, true, false]);
    expect(page.whyText(rows[0]!, problem)).toBe("");
    expect(page.whyText(rows[0]!)).toBe(problem);
    expect(page.mapText({ rows, map: { state: "not-checked", why: problem }, problem })).toBe("Map of the code: not checked.");
  });
});

describe("what the last build did", () => {
  it("stands as long as every digest and the map stand as they did right after it", () => {
    const after = { rows: [row("a", "current"), row("b", "current")], map: { state: "current" as const, why: "" } };
    expect(page.sameStand(after, structuredClone(after))).toBe(true);
    // A summary that waits, or was accepted, says nothing about a build.
    expect(page.sameStand(after, { ...after, rows: withSummary(after.rows, ["a"], "proposed") })).toBe(true);
    expect(page.sameStand(after, { ...after, rows: set(after.rows, ["b"], "changed") })).toBe(false);
    expect(page.sameStand(after, { ...after, rows: after.rows.slice(1) })).toBe(false);
    expect(page.sameStand(after, { ...after, map: { state: "changed", why: "x" } })).toBe(false);
    expect(page.sameStand(after, { ...after, problem: "x" })).toBe(false);
    // What a build said of a file goes when the file is another one: the row itself can stand as it did.
    for (const more of [{ textProblem: "x" }, { hiddenSummary: { why: "x" } }]) {
      const [a, b] = after.rows;
      const had = { ...after, rows: [{ ...a!, ...more }, b!] };
      expect([page.sameStand(had, structuredClone(had)), page.sameStand(had, after)], JSON.stringify(more)).toEqual([true, false]);
    }
  });
});

describe("a row", () => {
  it("shows each state with an icon and a word of its own", () => {
    for (const of of [page.STATE_ICON, words.STATE_LABEL]) expect(new Set(STATES.map((s) => of[s])).size).toBe(STATES.length);
  });

  it("says how many code files, the day, and that it was not built here", () => {
    expect(page.aboutText(row("a", "current"))).toBe("3 code files · built 2026-12-01");
    expect(page.aboutText(row("a", "changed", { files: 1, here: false }))).toBe("1 code file · built 2026-12-01 · not built on this computer");
    expect(page.aboutText(row("a", "current", { files: 1, unknown: { files: 2, endings: [[".vue", 2]] } }))).toBe("1 code file · 2 files of types dP does not read (.vue) · built 2026-12-01");
    // One that is not there was not built anywhere.
    for (const state of ["none", "closed", "unreadable"] as const) {
      expect(page.aboutText(row("a", state)), state).toBe("");
      expect(page.cameWithProject(row("a", state)), state).toBe(false);
    }
    expect([page.cameWithProject(row("a", "current")), page.cameWithProject(row("a", "current", { here: false }))]).toEqual([false, true]);
  });

  it("gives the reason, unless the state says it already", () => {
    expect(page.whyText(row("a", "changed", { why: "1 file changed: a.ts." }))).toBe("1 file changed: a.ts.");
    expect(page.whyText(row("a", "none", { why: words.NOT_BUILT }))).toBe("");
  });

  it("that is up to date needs a look all the same when its file is not as dP wrote it, or a code path leads to nothing", () => {
    for (const more of [{ textProblem: "x" }, { why: "x" }]) {
      const rows = many(1, 60).map((r) => (r.id === "c0-59" ? { ...r, ...more } : r));
      expect([shownIds(rows), said(rows)]).toEqual([["c0", "c0-59"], "2 of 61 parts are shown: what needs a look, and the containers."]);
    }
    const old = many(1, 60, "changed").map((r) => (r.id === "c0-59" ? { ...r, textProblem: "x" } : r));
    expect(said(old)).toBe("2 of 61 parts are shown: those with something else to look at, and the containers.");
  });

  it("names five endings of files dP does not know, says when there are more, and one file is of one type", () => {
    const of = (files: number, ...endings: string[]): string => words.unknownText({ files, endings: endings.map((e) => [e, 1]) });
    expect(of(1, ".vue")).toBe("1 file of a type dP does not read (.vue)");
    expect(of(6, ".a", ".b", ".c", ".d", ".e", ".f")).toBe("6 files of types dP does not read (.a, .b, .c, .d, .e and others)");
    expect(of(3)).toBe("3 files of types dP does not read");
  });

  it("with an accepted summary that is not shown needs a look, and the files of several are counted from the eleventh on", () => {
    const rows = many(1, 60).map((r) => (r.id === "c0-59" ? { ...r, hiddenSummary: { why: "x" } } : r));
    expect([shownIds(rows), said(rows)]).toEqual([["c0", "c0-59"], "2 of 61 parts are shown: what needs a look, and the containers."]);
    expect(said(rows.map((r) => ({ ...r, state: "changed" as const })))).toBe("2 of 61 parts are shown: those with a summary to look at, and the containers.");
    const files = Array.from({ length: 12 }, (_, i) => `p${i}.summary.md`);
    expect(words.hiddenSummaries(true, files.slice(0, 2))).toMatch(/^The accepted summaries name a path .* sends them: \S+p0\.summary\.md and \S+p1\.summary\.md\. /);
    expect(words.hiddenSummaries(false, files)).toMatch(/p9\.summary\.md and 2 more\. dP leaves them there/);
  });

  it("names its part in the button's name", () => {
    expect([page.buildLabel(row("a", "none")), page.buildName(row("a", "none"))]).toEqual(["Build", "Build the digest of The a"]);
    expect([page.buildLabel(row("a", "closed")), page.buildName(row("a", "closed"))]).toEqual(["Build again", "Build again the digest of The a"]);
  });

  it("names the files of a part that is gone, with nothing that turns the line around", () => {
    expect(words.goneText({ id: "kit", files: ["kit.json", "kit\u202e.md"], summary: true })).toBe("kit: kit.json, kit .md (with an accepted summary)");
  });

  it("says that parts without a code path have no digest", () => {
    expect(page.withoutPathsText(1)).toMatch(/^1 more container or component has no code path, so there is no digest of it\. /);
    expect(page.withoutPathsText(1200)).toMatch(/^1,200 more containers and components have no code path, so there is no digest of them\. /);
  });
});

describe("what a build is asked for", () => {
  it("is what is out of date, missing or closed, and not what dP cannot check or read", () => {
    const rows = STATES.map((s) => row(s, s));
    expect(page.dueOf(rows)).toEqual({ label: "Build the 3 out of date or not built", body: { ids: ["none", "changed", "closed"] } });
    expect(page.dueOf([row("a", "current"), row("b", "not-checked"), row("c", "unreadable")])).toBeNull();
    expect(page.dueOf([])).toBeNull();
  });

  it("is called by what is wrong with them", () => {
    expect(page.dueOf([row("a", "changed")])?.label).toBe("Build the one out of date again");
    expect(page.dueOf([row("a", "changed"), row("b", "closed")])?.label).toBe("Build the 2 out of date again");
    expect(page.dueOf([row("a", "current"), row("b", "none")])?.label).toBe("Build the one not built yet");
  });

  it("is all of them when there are more than one request can name", () => {
    const rows = many(1, DIGEST_IDS_MAX - 1, "changed");
    expect(page.dueOf(rows)?.body).toEqual({ ids: rows.map((r) => r.id) });
    expect(page.dueOf([...rows, row("one-more", "changed")])).toEqual({ label: `Build the ${words.count(DIGEST_IDS_MAX + 1)} out of date again`, body: {} });
  });

  /** What the page asks the server for, and what is out of date after that. */
  const buildDue = async (project: Project) => {
    const due = page.dueOf((await look(project)).res.rows)!;
    const result = await build(project, due.body);
    const after = (await look(project)).res;
    expect([page.dueOf(after.rows), page.headText(after), after.map.state]).toEqual([null, "2 containers and 3 components: 5 up to date.", "current"]);
    return { due, said: page.builtText(result) };
  };

  it("names the parts that changed, not the container around them, whose other parts would be read again", async () => {
    const project = await built();
    write(project.root, { "src/api/billing/charge.ts": "export function chargeTwice() {}\n" });
    expect(await buildDue(project)).toEqual({ due: { label: "Build the 2 out of date again", body: { ids: ["billing"] } }, said: "1 digest is new or changed." });
    fs.rmSync(recordFile(project.root, "orders"));
    expect((await buildDue(project)).due).toEqual({ label: "Build the 2 out of date or not built", body: { ids: ["orders"] } });
  });

  it("names the container when code of its own changed, its own digest is missing, or a part inside cannot be read", async () => {
    const project = await built();
    write(project.root, { "src/api/server.ts": "export function other() {}\n" });
    expect((await buildDue(project)).due.body).toEqual({ ids: ["api"] });
    fs.rmSync(recordFile(project.root, "api"));
    expect((await buildDue(project)).due.body).toEqual({ ids: ["api"] });
    fs.writeFileSync(recordFile(project.root, "orders"), "<<<<<<< a merge conflict");
    expect((await buildDue(project)).due.body).toEqual({ ids: ["api"] });
  });
});

describe("what a build did", () => {
  const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i}`);
  it.each([
    [3, 5, 1, "3 digests are new or changed, 5 are unchanged and 1 was removed, because the part is gone from the model."],
    [1, 0, 0, "1 digest is new or changed."],
    [0, 1, 0, "1 digest is unchanged."],
    [0, 0, 2, "2 digests were removed, because the part is gone from the model."],
    [0, 0, 0, words.NOTHING_BUILT],
  ])("%i new, %i the same, %i removed", (a, b, c, said) => {
    expect(page.builtText({ built: ids(a), unchanged: ids(b), removed: ids(c) })).toBe(said);
  });

  it("no digest is there yet only while each one is missing", () => {
    expect(page.noneBuilt(many(2, 1, "none"))).toBe(true);
    expect(page.noneBuilt(set(many(2, 1, "none"), ["c0-0"], "unreadable"))).toBe(false);
  });
});

describe("which rows show first", () => {
  it("all of a short list", () => {
    const rows = many(3, 3); // 12
    expect(shownIds(rows)).toEqual(rows.map((r) => r.id));
    expect(page.listOf(rows, false).more).toBe(0);
  });

  it("of a longer one the containers and what needs a look, in the order of the model, each component below its container", () => {
    const rows = set(many(5, 4), ["c1", "c1-2", "c3", "c3-0"], "changed");
    expect(shownIds(rows)).toEqual(["c0", "c1", "c1-2", "c2", "c3", "c3-0", "c4"]);
    const { groups, shown, more } = page.listOf(rows, false);
    expect([shown.length, more]).toEqual([7, 18]);
    expect(said(rows)).toBe("7 of 25 parts are shown: what needs a look, and the containers.");
    expect(said(rows, true)).toBe("All 25 parts are shown.");
    expect(groups.find((g) => g.container.id === "c1")?.parts.map((p) => p.id)).toEqual(["c1-2"]);
    expect(shownIds(rows, true)).toEqual(rows.map((r) => r.id));
    // The way back is still there.
    expect(page.listOf(rows, true).more).toBe(18);
    for (const state of ["none", "closed", "unreadable", "not-checked"] as const) expect(shownIds(set(many(5, 4), ["c2-1"], state)), state).toContain("c2-1");
  });

  it("only the containers when all stand the same: nothing built, or all out of date", () => {
    for (const state of ["none", "changed"] as const) expect(shownIds(many(5, 60, state))).toEqual(["c0", "c1", "c2", "c3", "c4"]);
    // The components need a look too and are not shown, so the sentence does not say that what needs one is.
    for (const state of ["none", "changed", "current"] as const) expect(said(many(5, 60, state))).toBe("5 of 305 parts are shown: the containers.");
    expect(said(many(60, 2, "none"))).toBe("40 of 180 parts are shown: the first containers.");
  });

  it("never hundreds: what needs a look comes before the other containers", () => {
    const rows = set(
      many(100, 2),
      many(100, 2)
        .slice(150)
        .map((r) => r.id),
      "changed",
    );
    const { shown, more } = page.listOf(rows, false);
    expect(shown.length).toBeLessThanOrEqual(41);
    expect(shown.length + more).toBe(300);
    expect(shownIds(rows)[0]).toBe("c50");
    // A part never shows below another container, also where its own would not be among the first.
    expect(shownIds(set(many(100, 2), ["c99-1"], "closed")).slice(-2)).toEqual(["c99", "c99-1"]);
    expect(said(rows)).toBe(`${shown.length} of 300 parts are shown: the first of what needs a look.`);
    expect(said(set(many(100, 2), ["c99-1"], "closed"))).toBe("40 of 300 parts are shown: what needs a look, and the first containers.");
  });

  it("keeps the parts whose buttons were pressed, each below its container, and says so", () => {
    const rows = many(5, 4);
    const kept = (of: DigestRow[], ...used: string[]) => page.listOf(of, false, new Set(used));
    const { groups, shown, more } = kept(rows, "c3-1", "c1");
    expect(shown.map((r) => r.id)).toEqual(["c0", "c1", "c2", "c3", "c3-1", "c4"]);
    expect(groups.find((g) => g.container.id === "c3")?.parts.map((p) => p.id)).toEqual(["c3-1"]);
    expect(more).toBe(19);
    expect(page.shownText(shown, rows)).toBe("6 of 25 parts are shown: the containers. Those you opened or built stay in the list.");
    const changed = set(rows, ["c0-0"], "changed");
    expect(page.shownText(kept(changed, "c3-1").shown, changed)).toBe("7 of 25 parts are shown: what needs a look, and the containers. Those you opened or built stay in the list.");
    // They come before the first of what needs a look, where there is not room for all.
    const large = set(
      many(100, 2),
      many(100, 2)
        .map((r) => r.id)
        .filter((id) => id !== "c99-1"),
      "changed",
    );
    expect(
      kept(large, "c99-1")
        .shown.slice(-2)
        .map((r) => r.id),
    ).toEqual(["c99", "c99-1"]);
    // One that is gone from the model is none.
    expect(kept(rows, "gone").shown).toHaveLength(5);
  });

  it("a summary that waits needs a look too, whatever its digest", () => {
    const rows = withSummary(many(5, 4), ["c1-2"], "proposed");
    expect(shownIds(rows)).toEqual(["c0", "c1", "c1-2", "c2", "c3", "c4"]);
    expect(said(rows)).toBe("6 of 25 parts are shown: what needs a look, and the containers.");
    expect(shownIds(set(rows, ["c3-0"], "changed"))).toEqual(["c0", "c1", "c1-2", "c2", "c3", "c3-0", "c4"]);
    // An accepted one waits for nobody.
    expect(shownIds(withSummary(many(5, 4), ["c1-2"], "accepted", { outOfDate: true }))).not.toContain("c1-2");
    // Where all are out of date the rest is not shown, and the sentence says which are.
    const old = withSummary(many(5, 4, "changed"), ["c1-2"], "proposed");
    expect(shownIds(old)).toEqual(["c0", "c1", "c1-2", "c2", "c3", "c4"]);
    expect(said(old)).toBe("6 of 25 parts are shown: those with a summary that waits, and the containers.");
    const all = many(2, 100, "changed");
    expect(
      said(
        withSummary(
          all,
          all.map((r) => r.id),
          "proposed",
        ),
      ),
    ).toBe("40 of 202 parts are shown: the first of those with a summary that waits, and the first containers.");
  });
});

describe("summaries", () => {
  const proposed: DigestSummary = { state: "proposed" };
  const accepted: DigestSummary = { state: "accepted" };

  it("a row says that one waits, or that one is accepted, and that it is out of date: also with its digest, as BMO is told", () => {
    const say = (state: DigestState, summary: DigestSummary | null, mine = true) => page.summaryText({ state, summary }, mine);
    expect(say("current", null)).toBeNull();
    expect([say("current", proposed), say("current", proposed, false)]).toEqual(["summary waits for you", "summary not accepted yet"]);
    expect([say("current", accepted), say("current", accepted, false)]).toEqual(["summary accepted", "summary accepted"]);
    expect(say("current", { ...accepted, outOfDate: true })).toBe("summary accepted, out of date");
    expect([say("changed", accepted), say("changed", proposed)]).toEqual(["summary accepted, out of date", "summary waits for you, out of date"]);
    expect(say("not-checked", accepted)).toBe("summary accepted");
  });

  it("the head says how many wait, for you only when you may accept them", () => {
    const rows = many(3, 1);
    expect(page.waitingText(withSummary(rows, ["c0"], "accepted"), true)).toBeNull();
    expect(page.waitingText(withSummary(rows, ["c0"], "proposed"), true)).toBe("1 summary waits for you.");
    expect(page.waitingText(withSummary(rows, ["c0", "c1-0"], "proposed"), true)).toBe("2 summaries wait for you.");
    expect(page.waitingText(withSummary(rows, ["c0"], "proposed"), false)).toBe("1 summary is not accepted yet.");
    expect(page.waitingText(withSummary(rows, ["c0", "c1-0"], "proposed"), false)).toBe("2 summaries are not accepted yet.");
  });

  it("who may accept is who the server lets: edit on main, whatever version is on screen", () => {
    const who = (id: string, readOnlyServer: boolean): Who => {
      const { permissions: held, ...role } = PRESETS.find((r) => r.id === id)!;
      return { user: { name: "Ada", role: id }, role: id, roleName: role.name, permissions: held, cannotSee: [], hub: [], loginRequired: true, readOnlyServer };
    };
    const may: string[] = [];
    for (const { id } of PRESETS)
      for (const readOnlyServer of [false, true]) {
        const w = who(id, readOnlyServer);
        const yes = canDecideSummary({ permissions: heldPermissions(w) });
        expect(yes, `${id} ${readOnlyServer}`).toBe(decide("edit", w, "main") === null);
        if (yes) may.push(id);
      }
    expect(may).toEqual(["architect"]);
    // What this rule is there for: an engineer may edit their own draft on screen.
    expect(permissions(who("engineer", false), "draft:x", "Ada").editThis).toBe(true);
  });

  it("the next part is the next in the list with a digest that is up to date and no summary, or an old one; after the last from the top", () => {
    const rows = [
      ...withSummary([row("a", "current"), inside("a", "a1", "current"), inside("a", "a2", "current")], ["a1"], "accepted", { outOfDate: true }),
      row("b", "changed"),
      ...withSummary([row("c", "current"), row("d", "current")], ["c"], "proposed"),
      ...withSummary([row("e", "current")], ["e"], "accepted"),
      row("f", "none"),
      row("g", "not-checked"),
    ];
    const order: string[] = [];
    const asked = new Set<string>(["a1"]);
    for (let from = "a1"; ;) {
      const next = page.nextToAsk(rows, from, asked);
      if (!next) break;
      expect(next.left).toBe(3 - order.length);
      order.push((from = next.row.id));
      asked.add(from);
    }
    expect(order).toEqual(["a2", "d", "a"]);
    // An old summary is one to ask about; the part itself is not its own next one.
    expect(page.nextToAsk(rows, "a", new Set())?.row.id).toBe("a1");
    expect(page.nextToAsk([row("a", "current")], "a", new Set())).toBeNull();
    // One that came with the project has to be built here first.
    expect(page.nextToAsk([row("a", "current"), row("b", "current", { here: false }), row("c", "current")], "a", new Set())).toMatchObject({ row: { id: "c" }, left: 1 });
    expect(page.leftText(1)).toMatch(/^1 more part to ask about\. /);
    expect(page.leftText(3)).toMatch(/^3 more parts to ask about\. /);
  });

  it("where no part is left, says that some are not checked, as far as they would be ones to ask about", () => {
    const rows = [row("a", "current"), row("b", "not-checked"), row("c", "not-checked"), ...withSummary([row("d", "not-checked")], ["d"], "accepted")];
    const none = (from: string, ...asked: string[]) => page.noneLeftText(rows, from, new Set(asked));
    expect(none("a")).toMatch(/^dP has not checked 2 parts yet, so there may be more/);
    expect(none("a", "b")).toMatch(/^dP has not checked 1 part yet, /);
    expect(none("c")).toMatch(/^dP has not checked 1 part yet, /);
    expect([none("b", "c"), page.noneLeftText([row("a", "current"), row("b", "none")], "a", new Set())]).toEqual([page.NONE_LEFT, page.NONE_LEFT]);
  });

  it("a refusal names no command for a terminal, wherever a page shows it", () => {
    for (const state of [...STATES.filter((s) => s !== "current"), "not-here"] as const) {
      const shown = words.notToSummarise("x (y)", state as Exclude<DigestState, "current">);
      expect(shown, state).not.toContain("dp digest");
      expect(page.onPage(shown), state).toBe(shown);
      expect(shown, state).toMatch(/^[^ ].*x \(y\).* first(, then ask again)?: a summary is made from .*\.$/);
      expect(shown).not.toMatch(/ {2}| [:,.]/);
    }
  });

  it("a decision that nobody sees any more names the part, and what was not done", () => {
    expect(["accept", "discard", "remove"].map((what) => page.notDecidedText("Orders", what as "accept", "Why."))).toEqual([
      "The summary of Orders was not accepted. Why.",
      "The summary of Orders was not discarded. Why.",
      "The summary of Orders was not removed. Why.",
    ]);
  });

  it("says why none can be asked for: another version on screen, or a digest that is not up to date", () => {
    expect(page.cannotAsk({ state: "current", here: true }, false)).toBeNull();
    expect(page.cannotAsk({ state: "current", here: true }, true)).toBe(words.SUMMARY_OF_MAIN);
    expect(page.cannotAsk({ state: "current", here: false }, false)).toBe(page.ASK_NOT_HERE);
    for (const state of STATES.filter((s) => s !== "current")) {
      const why = page.cannotAsk({ state, here: false }, false)!;
      expect(why, state).toBe("A summary is made from a digest that is up to date and was built on this computer.");
      // The server refuses with the same words.
      expect(words.notToSummarise("x", state as Exclude<DigestState, "current">).endsWith(why.slice(1))).toBe(true);
    }
  });

  it("says who asked for one that waits, and which model wrote it, as far as dP knows", () => {
    expect(page.askedText({ by: "Ada", model: "m1" }, "Dec 1")).toBe("Asked for by Ada on Dec 1. Written by m1.");
    expect(page.askedText({ by: null, model: null }, "Dec 1")).toBe("Asked for on Dec 1.");
    expect([null, "proposed", "accepted"].map((state) => page.askLabel({ summary: state === null ? null : { state: state as DigestSummary["state"] } }))).toEqual([
      "Summarise with BMO…",
      "Summarise with BMO again…",
      "Summarise with BMO again…",
    ]);
  });

  it("the way to one is told only to who may run BMO, and what becomes of the answer to who asks", () => {
    expect(page.introText(true)).toBe(`${page.introText(false)} Open one to read it, or to have BMO write a summary of it.`);
    expect(page.introText(false)).not.toMatch(/summar/);
    expect(page.askHint(null)).toMatch(/Only a summary that a person accepts goes into the project's files/);
    expect(page.askHint(page.NOT_KEPT)).toMatch(/dP does not keep it\.$/);
  });
});
