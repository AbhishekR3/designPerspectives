/** What dp finds in the demo model (Waves 6 and 8): the mainframe as a bottleneck candidate and a loop of four systems, both acknowledged, and three hints; nothing in the demo is stale. */

import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/core/cliReports.js";
import { Project } from "../../src/core/project.js";
import { demoDir } from "./helpers.js";

describe("the demo's findings", () => {
  const r = checkProject(new Project(demoDir({ withSampleDraft: true, withSampleNotes: true, withSampleRecords: true, withSampleAttachments: true })));

  it("has the mainframe as a bottleneck candidate and the loop of four systems, both acknowledged with a reason", () => {
    const answered = r.findings.filter((f) => f.acknowledged);
    expect(answered.map((f) => [f.rule, f.severity, f.target])).toEqual([
      ["structure/bottleneck", "info", { type: "element", id: "mainframe-banking-system" }],
      ["structure/cycle", "warning", { type: "element", id: "internet-banking-system" }],
    ]);
    expect(answered[0]!.acknowledged).toMatchObject({ by: "Sam (architect)", date: "2026-11-12", reason: expect.stringMatching(/^Known\. /) });
    expect(answered[1]!.acknowledged).toMatchObject({ by: "Sam (architect)", date: "2026-12-10", reason: expect.stringMatching(/^Meant to be so\. /) });
  });

  it("has no other than three containers without a decision, which are hints", () => {
    const open = r.findings.filter((f) => !f.acknowledged);
    expect(open.map((f) => [f.rule, f.severity, f.target])).toEqual(["single-page-application", "mobile-app", "event-stream"].map((id) => ["structure/no-decision", "info", { type: "element", id }]));
  });

  it("checks clean, strictly too", () => {
    expect(r).toMatchObject({ errors: [], warnings: [], acknowledged: 2, stale: [] });
  });
});
