/** The plain day dp writes from the clock (a draft's date, a decision's, an import's, an acknowledgement's, a scan's, a design review's in `dp checklist`) is the day of the computer dp runs on, not the UTC day: the evening west of UTC and the morning east of it. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checklistLines } from "../../src/core/checklistView.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { importToDraft } from "../../src/import/importer.js";
import { currentScanMetrics } from "../../src/import/importStatus.js";
import { client, demoDir, ok } from "./helpers.js";
import { sampleImport } from "./importFixture.js";
import { build, shop } from "./interviewDraftFixture.js";
import { start } from "./reviewFixture.js";

const ZONE = process.env.TZ;

/** The computer's clock and time zone. `offset`: what the zone must be off UTC by, in minutes, so a test cannot pass because the zone did not change. */
function at(zone: string, offset: number, iso: string): void {
  process.env.TZ = zone;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(iso) });
  expect(new Date().getTimezoneOffset()).toBe(offset);
}

afterEach(() => {
  vi.useRealTimers();
  if (ZONE === undefined) delete process.env.TZ;
  else process.env.TZ = ZONE;
});

/** [zone, minutes behind UTC, the time in UTC, the day there] */
const CASES: [string, number, string, string][] = [
  ["America/Los_Angeles", 480, "2026-12-24T02:11:00.000Z", "2026-12-23"],
  ["Pacific/Auckland", -780, "2026-12-23T18:11:00.000Z", "2026-12-24"],
];

describe.each(CASES)("in %s", (zone, offset, iso, day) => {
  const createdOf = (dir: string, id: string): unknown => JSON.parse(fs.readFileSync(path.join(dir, "architecture", "drafts", id, "draft.json"), "utf-8")).created;

  it("a new draft and a new decision carry that day, which is also the day the page counts from", async () => {
    at(zone, offset, iso);
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Evening work" }));
    expect(createdOf(dir, id)).toBe(day);
    const decision = await ok(c.post("/api/decisions", { title: "Decided in the evening" }));
    const state = await ok(c.get("/api/state"));
    expect(state.today).toBe(day);
    expect(state.drafts.find((d: { id: string }) => d.id === id).created).toBe(day);
    expect(state.decisions.find((d: { id: string }) => d.id === decision.id).date).toBe(day);
  });

  it("so do the draft of an import file and the decisions in it", () => {
    at(zone, offset, iso);
    const dir = demoDir();
    const drafts = new Drafts(new Project(dir));
    const { draftId } = importToDraft(drafts, sampleImport(), { title: "Import C2" });
    expect(createdOf(dir, draftId)).toBe(day);
    expect(drafts.get(draftId).decisions.find((d) => d.title === "Keep a separate ledger service")?.date).toBe(day);
  });

  it("so does a draft the guided import makes from the time of the request", () => {
    at(zone, offset, iso);
    const s = shop();
    const made = build(s, "c1", [{ id: "c1:host:bank.example", choice: "system", values: { name: "Bank" } }], { opts: { now: iso } });
    expect(createdOf(s.dir, made.draftId)).toBe(day);
  });

  it("so does the acknowledgement of a finding", async () => {
    at(zone, offset, iso);
    const c = client(demoDir({ unlabelled: true }));
    const open = (await ok(c.get("/api/findings"))).findings.find((f: { acknowledged?: unknown; severity: string }) => !f.acknowledged && f.severity !== "error");
    const after = await ok(c.post("/api/findings/acknowledge", { finding: open.id, reason: "Fine in the evening too." }));
    expect(after.findings.find((f: { id: string }) => f.id === open.id).acknowledged.date).toBe(day);
  });

  it("so does the date of the code scan, which is that of its file", async () => {
    at(zone, offset, iso);
    const s = shop();
    await ok(client(s.dir).post("/api/import/scan", {}));
    const file = path.join(s.dir, "architecture", "import", "evidence.json");
    fs.utimesSync(file, new Date(iso), new Date(iso));
    expect(currentScanMetrics(s.dir).scan?.date).toBe(day);
  });

  it("so does a design review in the text of `dp checklist`", async () => {
    at(zone, offset, iso);
    const c = client(demoDir());
    await start(c, { rules: ["descriptions"] });
    const lines = checklistLines(await ok(c.get("/api/checklist")));
    expect(lines.filter((l) => l.startsWith("Design review: "))).toEqual([expect.stringContaining(`, ${day}, `)]);
  });
});
