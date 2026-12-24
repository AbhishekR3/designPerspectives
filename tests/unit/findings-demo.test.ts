/** The demo model has one finding, a bottleneck candidate that comes acknowledged (Wave 6): dp still makes it, and nothing in the demo is stale. */

import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/core/cliReports.js";
import { Project } from "../../src/core/project.js";
import { demoDir } from "./helpers.js";

describe("the demo's finding", () => {
  it("is the mainframe as a bottleneck candidate, acknowledged with a reason, and no other", () => {
    const r = checkProject(new Project(demoDir({ withSampleDraft: true, withSampleNotes: true, withSampleRecords: true, withSampleAttachments: true })));
    expect(r.findings.map((f) => [f.rule, f.target])).toEqual([["structure/bottleneck", { type: "element", id: "mainframe-banking-system" }]]);
    expect(r.findings[0]!.acknowledged).toMatchObject({ by: "Sam (architect)", date: "2026-11-12", reason: expect.stringMatching(/^Known\. /) });
    expect(r).toMatchObject({ errors: [], warnings: [], infos: [], acknowledged: 1, stale: [] });
  });
});
