/** The words and rules of the dialog "Export the project as a page…" (Wave 38b, PRO-18; ui/src/common/exportText.ts): what is asked of dp, when a role is asked for, told from the sentences that dp really has, and what a person reads of a real report, with each way to leave something out. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChildCall, ChildOutcome } from "../../src/core/childRun.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import type { ExportOptions } from "../../src/export/exportHtml.js";
import { factsOf } from "../../src/export/exportReport.js";
import type { NotMadeWhy } from "../../src/export/exportRun.js";
import { EXPORT_NOT_YET, EXPORT_WITH, EXPORT_WITHOUT, type ExportConcern, type ExportCounts, type ExportFacts, type ExportLeftOut } from "../../src/shared/types.js";
import {
  askOf,
  asksForRole,
  CAN_ADD,
  changed,
  changeText,
  chosen,
  countLines,
  draftNote,
  firstChoices,
  firstDay,
  folderCommand,
  isTicked,
  missingIn,
  moreText,
  needsRole,
  noneOf,
  notInIt,
  openTicks,
  sameReason,
  versionOf,
  versionText,
  wayOut,
  withTick,
  WITH_WORDS,
  WITHOUT_WORDS,
  type ExportChoices,
} from "../../ui/src/common/exportText.js";
import { filesProject, gitCommit, richProject, runOneFile, smallProject } from "./exportFixture.js";
import { detailOf, here, served } from "./exportPageFixture.js";
import { client, ok } from "./helpers.js";
import { GUEST } from "./mcpFixture.js";

/** `instead`: the answer of the process that makes the page, in its place. */
const run = vi.hoisted(() => ({ instead: null as null | ChildOutcome }));
vi.mock("../../src/core/childRun.js", async (original) => {
  const real = await original<typeof import("../../src/core/childRun.js")>();
  return { ...real, runChild: (call: ChildCall) => (run.instead ? Promise.resolve(run.instead) : real.runChild(call)) };
});
beforeEach(() => void (run.instead = null));

const plain = firstChoices("main");
const facts = async (dir: string, o: Partial<ExportOptions> = {}): Promise<ExportFacts> => factsOf((await runOneFile(dir, o)).report);
const hiding = [...presetRoles(), GUEST];

describe("what is asked of dp", () => {
  it("starts as the command does: the main model with nothing added or left out, also while a draft is on screen; a git version on screen is the one to start with", () => {
    expect(plain).toEqual({ version: "main", typed: null, role: "", with: [], without: [], date: "" });
    expect(firstChoices("draft:later")).toEqual(plain);
    expect(firstChoices("ref:v1.0")).toEqual({ ...plain, version: "ref:v1.0" });
  });

  it("the day is today for the main model, also while a draft is on screen, and none for a git version, which has the day of its commit", () => {
    const today = "2026-12-30";
    for (const shown of ["main", "draft:later"]) expect(firstChoices(shown, today)).toEqual({ ...plain, date: today });
    expect(firstChoices("ref:v1.0", today)).toEqual({ ...plain, version: "ref:v1.0" });
    expect(["main", "ref:main", "ref:v1.0", "ref:"].map((version) => firstDay(version, today))).toEqual([today, "", "", ""]);
    // It is asked for, and stands in the command.
    expect(askOf(firstChoices("main", today), false)).toEqual({ version: "main", date: today });
    expect(folderCommand("/p", firstChoices("main", today), false)).toMatch(/ --date 2026-12-30( |$)/);
    expect(folderCommand("/p", firstChoices("ref:v1.0", today), false)).not.toContain("--date");
  });

  it("only what is not as it is anyway", () => {
    expect(askOf(plain, false)).toEqual({ version: "main" });
    expect(askOf(plain, true)).toEqual({ version: "main" });
    const all: ExportChoices = { version: "ref:v1.0", typed: null, role: "partner", with: ["metrics"], without: ["notes", "costs"], date: "2026-12-01" };
    expect(askOf(all, true)).toEqual({ version: "ref:v1.0", role: "partner", with: ["metrics"], without: ["notes", "costs"], date: "2026-12-01" });
    // A role that was chosen for a version that needed one is not sent for one that does not.
    expect(askOf(all, false)).not.toHaveProperty("role");
  });

  it("the git version that is typed counts, without the spaces around it, also when it is called main", () => {
    expect(versionOf({ ...plain, version: "ref:old", typed: " v1.0 " })).toBe("ref:v1.0");
    expect(versionOf({ ...plain, typed: "main" })).toBe("ref:main");
    expect(versionOf({ ...plain, version: "ref:old" })).toBe("ref:old");
  });

  it("says what is still missing, and in which field: the version first, then the role", () => {
    expect(missingIn(plain, false)).toBeNull();
    for (const typed of ["", "  "]) expect(missingIn({ ...plain, typed }, true)).toEqual({ field: "typed", text: "Write a branch, a tag or a commit." });
    expect(missingIn({ ...plain, typed: "v1.0" }, true)).toEqual({ field: "role", text: "Choose the role that this export is for." });
    expect(missingIn({ ...plain, typed: "v1.0", role: "partner" }, true)).toBeNull();
    expect(missingIn({ ...plain, typed: "v1.0" }, false)).toBeNull();
  });

  it("a list keeps the order of the command, whatever was ticked first, and holds nothing twice", () => {
    let list = chosen(EXPORT_WITHOUT, [], "contracts", true);
    list = chosen(EXPORT_WITHOUT, list, "notes", true);
    expect(chosen(EXPORT_WITHOUT, list, "notes", true)).toEqual(["notes", "contracts"]);
    expect(chosen(EXPORT_WITHOUT, list, "notes", false)).toEqual(["contracts"]);
    expect(chosen(EXPORT_WITHOUT, list, "costs", false)).toEqual(list);
  });

  it("says that a draft is not exported, by its name where it is known, and nothing for any other version", () => {
    const drafts = [{ id: "later", title: "Later" }] as Parameters<typeof draftNote>[0]["drafts"];
    const at = (ref: string) => draftNote({ model: { ref } as Parameters<typeof draftNote>[0]["model"], drafts });
    expect([at("main"), at("ref:later")]).toEqual([null, null]);
    expect(at("draft:later")).toBe("The draft “Later” is on screen. A draft is a proposal and is never exported, so its changes are not in the page.");
    expect(at("draft:gone")).toBe("A draft is on screen. A draft is a proposal and is never exported, so its changes are not in the page.");
  });
});

describe("when a role is asked for", () => {
  it("as soon as one of the roles has a list with something on it", () => {
    expect(needsRole([])).toBe(false);
    expect(needsRole(presetRoles())).toBe(false);
    expect(needsRole([{ cannotSee: [] }])).toBe(false);
    expect(needsRole(hiding)).toBe(true);
  });

  /** For each reason why no page is made: whether the answer to it is to choose a role. A new reason does not compile until it is here. */
  const ROLE: Record<NotMadeWhy, boolean> = {
    "role-needed": true,
    "role-unknown": true,
    "commit-roles-broken": true,
    "roles-pending": false,
    "roles-broken": false,
    "main-unreadable": false,
    "same-id": false,
    "attached-too-large": false,
    "page-too-large": false,
    "no-model": false,
    "model-broken": false,
    version: false,
    "no-room": false,
    changed: false,
    timeout: false,
    cancelled: false,
    other: false,
  };

  it("is told from the sentence that dp has for each reason, and from no other", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { dir } = await smallProject();
    const c = served(dir);
    const said = new Map<string, boolean>();
    for (const [why, wants] of Object.entries(ROLE)) {
      run.instead = { ok: true, stdout: Buffer.from(JSON.stringify({ ok: false, why, detail: "x" })), stderr: Buffer.alloc(0) };
      const r = await c.post("/api/export", {});
      expect(r.status, why).toBeGreaterThanOrEqual(409);
      expect(asksForRole(detailOf(r)), detailOf(r)).toBe(wants);
      said.set(detailOf(r), wants);
    }
    expect(said.size).toBe(Object.keys(ROLE).length);
    vi.restoreAllMocks();
  });

  it("and in a real project: no role named, one that is not there, and a commit whose roles had a list though the roles of now have none", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const refused = async (ask: object): Promise<string> => {
      const r = await c.post("/api/export", ask);
      expect(r.status, r.text).toBe(422);
      return detailOf(r);
    };
    expect(asksForRole(await refused({ role: "nobody" }))).toBe(true);
    saveRoles(dir, hiding, null);
    expect(asksForRole(await refused({}))).toBe(true);
    const commit = gitCommit(dir, "With a list", "2026-11-05T10:00:00Z");
    saveRoles(dir, presetRoles(), null);
    expect(needsRole((await ok(c.get("/api/roles"))).roles)).toBe(false);
    expect(asksForRole(await refused({ version: `ref:${commit}` }))).toBe(true);
    expect(asksForRole(await refused({ version: "ref:nowhere" }))).toBe(false);
  });

  it("not for what dp says of who asks, of the page that waits, or of a field", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const others = [
      await client(dir, { localAdmin: true }).post("/api/export", {}),
      await here(client(dir)).post("/api/export", {}),
      await c.header("X-DP-Local", null).post("/api/export", {}),
      await c.post("/api/export", { version: "draft:x" }),
      await c.post("/api/export", { role: 1 }),
      await c.post("/api/export/file", { hash: "0", allow: [] }),
    ];
    for (const r of others) {
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(asksForRole(detailOf(r)), detailOf(r)).toBe(false);
    }
  });
});

describe("the choices in words", () => {
  it("offer what an export can hold now, which dp takes, and not what is not available yet, which dp refuses", async () => {
    expect([...CAN_ADD, ...EXPORT_NOT_YET].sort()).toEqual([...EXPORT_WITH].sort());
    expect(CAN_ADD).toEqual(["attachments", "checklist", "metrics"]);
    const { dir } = await smallProject();
    run.instead = { ok: true, stdout: Buffer.from('{"ok":false,"why":"other","detail":""}'), stderr: Buffer.alloc(0) };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const says = async (name: string) => detailOf(await served(dir).post("/api/export", { with: [name] }));
    for (const name of CAN_ADD) expect(await says(name)).not.toMatch(/yet/);
    for (const name of EXPORT_NOT_YET) expect(await says(name)).toMatch(/cannot hold this yet/);
    vi.restoreAllMocks();
  });

  it("are words of a page: each its own, and none an option of the command", () => {
    const labels = [...EXPORT_WITH.map((n) => WITH_WORDS[n].label), ...EXPORT_WITHOUT.map((n) => WITHOUT_WORDS[n].label)];
    const offers = EXPORT_WITHOUT.map((n) => WITHOUT_WORDS[n].offer);
    for (const list of [labels, offers]) expect(new Set(list).size).toBe(list.length);
    for (const text of [...labels, ...offers]) expect(text, text).toMatch(/^[A-Z](?!.*--)/);
  });

  it("a choice made from the report is set beside the others, once, and said in the words of its field", () => {
    const c: ExportChoices = { ...plain, version: "ref:old", role: "partner", with: ["attachments"], without: ["owners"], date: "2026-12-01" };
    expect(changed(c, { leaveOut: "notes" })).toEqual({ ...c, without: ["notes", "owners"] });
    expect(changed(c, { leaveOut: "owners" })).toEqual(c);
    expect(changed(c, { putIn: "metrics" })).toEqual({ ...c, with: ["attachments", "metrics"] });
    expect(changed(c, { takeOut: "attachments" })).toEqual({ ...c, with: [] });
    expect(c.without).toEqual(["owners"]);
    expect(changeText({ leaveOut: "owners" })).toBe("“Owners” is ticked under Leave out. Make the page again to see what is in it then.");
    expect(changeText({ putIn: "metrics" })).toBe("“The Metrics page” is ticked under Put in as well. Make the page again to see what is in it then.");
    expect(changeText({ takeOut: "attachments" })).toBe("“The attached files themselves” is not ticked any more. Make the page again to see what is in it then.");
  });
});

describe("a real report in words", () => {
  const named = (f: ExportFacts, heading: string): ExportConcern => f.mayNotLeave.find((c) => c.heading === heading)!;

  it("offers for each kind of thing the choice that leaves it out, and once it was made says that what is there stays", async () => {
    const { mayNotLeave } = await facts((await richProject()).dir);
    expect(mayNotLeave.length).toBeGreaterThan(8);
    for (const c of mayNotLeave.filter((m) => m.heading !== "Attached files")) {
      const { offer, text } = wayOut(c, plain);
      if (c.leaveOut === null) {
        expect(offer, c.heading).toBeNull();
        expect(text).toContain("No choice leaves them out. Change the model if they should not leave.");
        continue;
      }
      expect(offer, c.heading).toEqual({ label: WITHOUT_WORDS[c.leaveOut].offer, change: { leaveOut: c.leaveOut } });
      const after = wayOut(c, { ...plain, without: [c.leaveOut] });
      expect(after.offer, c.heading).toBeNull();
      expect(after.text).toContain("You left them out, and these stay.");
    }
  });

  it("the attached files: nothing to leave out while only their names are in it, and the files themselves once they are", async () => {
    const { dir } = await filesProject();
    const names = named(await facts(dir), "Attached files");
    expect(names.count).toBe(4);
    expect(wayOut(names, plain)).toEqual({ offer: null, text: "Listed by name and size: the files themselves are not in the export." });
    const held = named(await facts(dir, { with: ["attachments"] }), "Attached files");
    const { offer, text } = wayOut(held, { ...plain, with: ["attachments"] });
    expect(offer).toEqual({ label: "Leave the files themselves out", change: { takeOut: "attachments" } });
    expect(text).toMatch(/^The files are in the export as they are\. .*taken\.$/);
    expect(changed({ ...plain, with: ["attachments"] }, offer!.change)).toEqual(plain);
  });

  it("says what a choice does not change by the words on its button", async () => {
    const { dir, c, ids } = await filesProject();
    const { hash } = await ok(c.upload(`Kept in ${dir}\n`, "where.txt"));
    await ok(c.post(`/api/elements/${ids.db}/attachments`, { add: [{ hash, name: "where.txt" }] }));
    const paths = named(await facts(dir, { with: ["attachments"] }), "Local paths");
    expect(paths.stays).toMatch(/^It /);
    expect(wayOut(paths, { ...plain, with: ["attachments"] }).text).toBe("A path can hold a user name. “Keep only the file names” does not change the text of an attached file.");
  });

  it("puts what there is none of into one sentence", async () => {
    const { mayNotLeave } = await facts((await richProject()).dir);
    const none = mayNotLeave.filter((c) => c.count === 0).map((c) => c.heading.replace(/^./, (x) => x.toLowerCase()));
    expect(none).toContain("names of people who set stars");
    expect(noneOf(mayNotLeave)).toBe(`None in it: ${none.join(", ")}.`);
    const c = (heading: string, count: number): ExportConcern => ({ heading, count, examples: [], about: null, leaveOut: null, stays: null });
    expect(noneOf([c("Owners", 0), c("Links", 1), c("Cost lines", 0)])).toBe("None in it: owners, cost lines.");
    expect(noneOf([c("Owners", 0)])).toBe("None in it: owners.");
    expect(noneOf([c("Owners", 2)])).toBeNull();
    expect([moreText(c("Owners", 0)), moreText({ ...c("Owners", 3), examples: ["a", "b"] }), moreText({ ...c("Owners", 2), examples: ["a", "b"] })]).toEqual([null, "and 1 more", null]);
  });

  it("counts what is in the page as a hand count gives it", async () => {
    const { dir } = await richProject();
    const { counts } = await facts(dir, { with: ["checklist", "metrics"] });
    expect(countLines(counts)).toEqual([
      "1 person, 1 software system, 3 containers, 2 components",
      `3 relationships, ${counts.diagrams} diagrams`,
      "2 notes",
      "1 comment with 1 reply",
      "1 item of the checklist",
      `the Metrics page, with figures for ${counts.measuredElements} parts`,
    ]);
    expect(countLines((await facts((await filesProject()).dir)).counts)).toContain("4 attached files, by name only");
  });

  it("counts one, two and none of each in whole words, and leaves out what there is none of", () => {
    const none: ExportCounts = {
      elements: [],
      relationships: 0,
      diagrams: 0,
      flows: 0,
      decisions: [],
      notes: 0,
      commentThreads: 0,
      commentReplies: 0,
      referenceNotes: 0,
      attachments: 0,
      attachedFiles: null,
      checklistItems: null,
      designReviews: null,
      measuredElements: null,
    };
    expect(countLines(none)).toEqual(["0 relationships, 0 diagrams"]);
    const some = (n: number): ExportCounts => ({
      ...none,
      elements: [{ label: "containers", count: 3 }],
      relationships: n,
      diagrams: n,
      flows: n,
      decisions: [
        { status: "accepted", count: n },
        { status: "proposed", count: 1 },
      ],
      notes: n,
      commentThreads: n,
      commentReplies: n,
      referenceNotes: n,
      attachments: n,
      checklistItems: n,
      designReviews: { reviews: n, rows: n },
      measuredElements: n,
    });
    expect(countLines(some(1))).toEqual([
      "3 containers",
      "1 relationship, 1 diagram, 1 flow",
      "2 decisions: 1 accepted, 1 proposed",
      "1 note",
      "1 comment with 1 reply",
      "1 reference note",
      "1 attached file, by name only",
      "1 item of the checklist",
      "1 design review with 1 row",
      "the Metrics page, with figures for 1 part",
    ]);
    expect(countLines(some(2)).slice(1)).toEqual([
      "2 relationships, 2 diagrams, 2 flows",
      "3 decisions: 2 accepted, 1 proposed",
      "2 notes",
      "2 comments with 2 replies",
      "2 reference notes",
      "2 attached files, by name only",
      "2 items of the checklist",
      "2 design reviews with 2 rows",
      "the Metrics page, with figures for 2 parts",
    ]);
    // Asked for, and there is none: it is said, because the person ticked it.
    expect(countLines({ ...none, checklistItems: 0, designReviews: { reviews: 0, rows: 0 }, measuredElements: 0 }).slice(1)).toEqual([
      "0 items of the checklist",
      "the Metrics page, with figures for 0 parts",
    ]);
    const files = (held: number, missing: number, changedSince: number, local: number) =>
      countLines({ ...none, attachments: held + missing + changedSince + local, attachedFiles: { held, bytes: 1, missing, changed: changedSince, local } })[1];
    expect(files(2, 0, 0, 0)).toBe("2 attached files, all of them in the page");
    expect(files(1, 1, 2, 3)).toBe("7 attached files, 1 of them in the page (not in it: 1 missing, 2 changed since, 3 on somebody’s computer)");
    expect(files(0, 1, 0, 0)).toBe("1 attached file, none of them in the page (not in it: 1 missing)");
  });

  it("says which version it is, and the day it shows", async () => {
    const { dir } = await smallProject();
    const commit = gitCommit(dir, "One", "2026-11-05T10:00:00Z");
    expect(versionText(await facts(dir, { date: undefined }))).toBe("The main model.");
    expect(versionText(await facts(dir, { date: "2026-12-01" }))).toBe("The main model. The page shows the day 2026-12-01.");
    expect(versionText(await facts(dir, { version: "ref:HEAD", date: undefined }))).toBe(`The git version “HEAD” (commit ${commit.slice(0, 7)}). The page shows the day 2026-11-05.`);
  });

  it("offers to put in what can be put in, and nothing that is not available yet", async () => {
    const { dir } = await smallProject();
    const { leftOut } = await facts(dir);
    const rows = notInIt(leftOut);
    expect(rows.map((r) => r.add).filter(Boolean)).toEqual(CAN_ADD);
    expect(rows).toHaveLength(leftOut.byDefault.length + leftOut.never.length);
    expect(rows.slice(-leftOut.never.length)).toEqual(leftOut.never.map((what) => ({ what, add: null })));
    expect(notInIt({ byChoice: [], stillIn: [], never: [], byDefault: [{ what: "code", add: "code", notYet: true }] } satisfies ExportLeftOut)).toEqual([{ what: "code", add: null }]);
    expect(notInIt((await facts(dir, { with: [...CAN_ADD] })).leftOut).filter((r) => r.add)).toEqual([]);
  });
});

describe("the texts that may be secrets", () => {
  it("one reason for all of them is said once", () => {
    expect(sameReason([])).toBeNull();
    expect(sameReason([{ reason: "a" }, { reason: "a" }])).toBe("a");
    expect(sameReason([{ reason: "a" }, { reason: "b" }])).toBeNull();
  });

  it("a tick is about one text: it counts while the text is the same, and is there again when the text is", () => {
    const [notes, now] = [
      { field: "element:web.dp.notes", mark: "a" },
      { field: "element:web.dp.notes", mark: "b" },
    ];
    const other = { field: "constructor", mark: "a" };
    const ticks = withTick(withTick({}, notes, true), other, true);
    expect([notes, now, other].map((t) => isTicked(ticks, t))).toEqual([true, false, true]);
    expect(isTicked({}, other)).toBe(false);
    // The tick for the text as it is now takes the place of the old one.
    const again = withTick(ticks, now, true);
    expect([notes, now, other].map((t) => isTicked(again, t))).toEqual([false, true, true]);
    expect(withTick(again, now, false)).toEqual({ constructor: "a" });
    expect(ticks).toEqual({ "element:web.dp.notes": "a", constructor: "a" });
  });

  it("says how many are not ticked yet, for one, two and more, and nothing once all are", () => {
    for (const [all, ticked] of [
      [0, 0],
      [1, 1],
      [3, 3],
    ] as const)
      expect(openTicks(all, ticked)).toBeNull();
    expect(openTicks(1, 0)).toBe("Tick the text above that may be a secret, or change it in the model and make the page again.");
    expect(openTicks(2, 0)).toBe("None of the 2 texts above that may be secrets is ticked. Tick each of them, or change them in the model and make the page again.");
    expect(openTicks(2, 1)).toBe("1 of the 2 texts above that may be secrets is not ticked. Tick it, or change it in the model and make the page again.");
    expect(openTicks(5, 2)).toBe("3 of the 5 texts above that may be secrets are not ticked. Tick them, or change them in the model and make the page again.");
  });
});
