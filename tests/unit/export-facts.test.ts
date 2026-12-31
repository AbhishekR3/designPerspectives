/** The report of an export as data (Wave 38b): what the page gets of it has no path of this computer and no option of a command, and the command says with it what it always said: each kind of thing, each choice and what stays in although something was left out, against the words written out here. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { attachmentsPath } from "../../src/core/attachments.js";
import type { ExportOptions } from "../../src/export/exportHtml.js";
import { factsOf, formatReport, leftOutLines, noteOf } from "../../src/export/exportReport.js";
import { EXPORT_WITHOUT, type ExportFacts } from "../../src/shared/types.js";
import { filesProject, richProject, runOneFile, smallProject } from "./exportFixture.js";
import { made, served } from "./exportPageFixture.js";
import { ok } from "./helpers.js";

const report = async (dir: string, o: Partial<ExportOptions> = {}) => (await runOneFile(dir, o)).report;
/** What the terminal says under each heading of "Commonly should not leave the team". */
const notes = async (dir: string, o: Partial<ExportOptions> = {}): Promise<Record<string, string>> => Object.fromEntries((await report(dir, o)).mayNotLeave.map((m) => [m.heading, noteOf(m)]));

describe("the report as the page gets it", () => {
  it("has these parts and no other, and holds neither where the export is written, a folder of this computer nor an option", async () => {
    const { dir, c, ids } = await filesProject();
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: "key sk_live_" + "51Habcdefghijklmnopqrstuv", owner: "ann@example.org", cost: [{ item: "Hosting", monthly: 5 }] }));
    const o: Partial<ExportOptions> = { with: ["attachments", "checklist", "metrics"], without: ["links", "local-paths"] };
    const facts = factsOf(await report(dir, o));
    const parts: (keyof ExportFacts)[] = ["project", "version", "commit", "date", "counts", "mayNotLeave", "audience", "leftOut", "refused", "hiddenIds", "bytes", "largeForMail", "hash"];
    expect(Object.keys(facts).sort()).toEqual([...parts].sort());
    expect(facts.refused.map((r) => r.field)).toEqual([`element:${ids.web}.dp.notes`]);
    const text = JSON.stringify(facts);
    for (const place of [dir, fs.realpathSync(dir), os.homedir(), os.tmpdir(), fs.realpathSync(os.tmpdir()), "snapshot.html"]) expect(text, place).not.toContain(place);
    for (const option of ["--", "allow-secret", "dp export"]) expect(text, option).not.toContain(option);
    // The app sends exactly this.
    const { report: sent } = await made(served(dir), { with: ["attachments", "checklist", "metrics"], without: ["links", "local-paths"], date: "2026-12-01" });
    // The marks are made with another key each time that dp runs.
    const unmarked = (f: ExportFacts) => ({ ...f, refused: f.refused.map((r) => ({ ...r, mark: r.mark.length })) });
    expect(unmarked(sent)).toEqual(unmarked(facts));
  });

  it("says from 20 MB on that the file is large for mail, as the command does", async () => {
    const r = await report((await smallProject()).dir);
    const at = (bytes: number): [boolean, boolean] => [factsOf({ ...r, bytes }).largeForMail, formatReport({ ...r, bytes }).includes("Many mail servers refuse a message this large")];
    expect(at(20 * 1024 * 1024 - 1)).toEqual([false, false]);
    expect(at(20 * 1024 * 1024)).toEqual([true, true]);
  });
});

describe("the words of the command", () => {
  const NO_SWITCH = "There is no switch: change the model to leave them out.";
  const LISTED = "Listed by name and size: the files themselves are not in the export. Keep only the file names of paths on someone's computer with --without local-paths.";
  const EACH = {
    Acknowledgements: "Leave them out with --without findings.",
    "Findings about security and sensitive data": "Leave them out with --without findings.",
    "Comment authors": "Leave the comments out with --without comments.",
    "Names of people who set stars": NO_SWITCH,
    "Cost lines": "Leave them out with --without costs.",
    "Sensitive-data markers": NO_SWITCH,
    "Data and its owners": NO_SWITCH,
    "Run addresses": "Leave them out with --without addresses.",
    Links: "Leave them out with --without links.",
    Owners: "Leave them out with --without owners.",
    "Local paths": "A path can hold a user name. Keep only the file names with --without local-paths.",
    "Attached files": LISTED,
  };

  it("say of each kind of thing how it is left out", async () => {
    const { dir, c, ids } = await smallProject();
    expect(await notes(dir)).toEqual(EACH);
    await ok(c.patch(`/api/elements/${ids.web}`, { owner: "ann@example.org" }));
    expect(await notes(dir)).toEqual({ ...EACH, Owners: "1 looks like an e-mail address. Leave them out with --without owners." });
    await ok(c.patch(`/api/elements/${ids.api}`, { owner: "Ben <ben@example.org>" }));
    expect(await notes(dir)).toEqual({ ...EACH, Owners: "2 look like an e-mail address. Leave them out with --without owners." });
  });

  it("say of the attached files whether they are in the export, and what leaving the paths out does not change", async () => {
    const { dir, c, ids } = await filesProject();
    const IN =
      "The files are in the export as they are. dP cannot look inside images, PDF files and Office files: open those yourself before you pass the export on. A photo can carry where and when it was taken. Keep only the file names of paths on someone's computer with --without local-paths; it does not change what is inside a file.";
    expect((await notes(dir))["Attached files"]).toBe(LISTED);
    const added = { with: ["attachments"] };
    expect(await notes(dir, added)).toEqual({ ...EACH, "Attached files": IN });
    // A text file that names a folder of this computer.
    const { hash } = await ok(c.upload(`Kept in ${dir}\n`, "where.txt"));
    await ok(c.post(`/api/elements/${ids.db}/attachments`, { add: [{ hash, name: "where.txt" }] }));
    expect((await notes(dir, added))["Local paths"]).toBe("A path can hold a user name. Keep only the file names with --without local-paths; it does not change the text of an attached file.");
    fs.rmSync(attachmentsPath(dir), { recursive: true });
    expect((await notes(dir, added))["Attached files"]).toBe("None of the files is in the export. Keep only the file names of paths on someone's computer with --without local-paths.");
  });

  it("say of each choice what it left out, and of the rest what adds it", async () => {
    const { dir } = await richProject();
    const plain = await report(dir);
    expect(leftOutLines(plain.leftOut)).toEqual({
      byChoice: [],
      byDefault: [
        "the attached files themselves: the page lists them by name only (add with --with attachments)",
        "code files from the code folder (add with --with code: not available yet)",
        "the checklist (add with --with checklist)",
        "the import review data (add with --with import-review: not available yet)",
        "the assistant's runs (add with --with bmo-runs: not available yet)",
        "the Metrics page: the figures of the model (add with --with metrics)",
        "the import review and the assistant's handoff files (architecture/import/)",
      ],
    });
    const { leftOut } = await report(dir, { without: [...EXPORT_WITHOUT], with: ["metrics", "checklist", "attachments"] });
    expect(leftOutLines(leftOut)).toEqual({
      byChoice: [
        "--without addresses: run addresses left out",
        "--without comments: comments, their authors and the files attached to them left out",
        "--without contracts: contracts, and what was checked of them left out",
        "--without costs: cost lines left out",
        "--without decisions: decision records left out",
        "--without findings: findings and acknowledgements left out",
        "--without keycode: key code left out",
        "--without library: the library (the reference notes) left out",
        "--without links: links left out",
        "--without local-paths: the folders in the path text of local file links (only the file names stay) left out",
        "--without notes: notes on elements and relationships (the files attached to them stay listed: they are not notes) left out",
        "--without owners: owners left out",
      ],
      byDefault: [
        "code files from the code folder (add with --with code: not available yet)",
        "the import review data (add with --with import-review: not available yet)",
        "the assistant's runs (add with --with bmo-runs: not available yet)",
        "the import review and the assistant's handoff files (architecture/import/)",
      ],
    });
  });

  it("say what is still in the export, after what is left out", () => {
    const leftOut: ExportFacts["leftOut"] = {
      byChoice: [],
      byDefault: [{ what: "2 rows of design reviews", add: null, notYet: false }],
      stillIn: [
        { what: "1 comment made from rows of design reviews: they can repeat it", leaveOut: "comments" },
        { what: "2 tasks and comments made from BMO's answers: they can repeat what you leave out", leaveOut: null },
      ],
      never: [],
    };
    expect(leftOutLines(leftOut).byDefault).toEqual([
      "2 rows of design reviews",
      "NOT left out: 1 comment made from rows of design reviews: they can repeat it. Leave all comments out with --without comments",
      "NOT left out: 2 tasks and comments made from BMO's answers: they can repeat what you leave out",
    ]);
  });

  it("stand in the report of the terminal, each below its rows", async () => {
    const { dir, c } = await richProject();
    await ok(c.post("/api/decisions", { title: "Keep it small" }));
    const text = formatReport(await report(dir, { without: ["links"], out: path.join(dir, "snapshot.html") }));
    expect(text).toContain(`Into: ${path.join(fs.realpathSync(dir), "snapshot.html")}\n`);
    expect(text).toMatch(/\n {2}Cost lines: 1\n {4}- Api: Plantedcost-hosting 120 USD\/month\n {4}Leave them out with --without costs\.\n/);
    expect(text).toMatch(/\n {2}Links: 0\n {2}Owners: 1\n/); // nothing to say of what is not there
    expect(text).toContain("\nLeft out\n  By your choice:\n    - --without links: links left out\n  By default:\n    - the attached files themselves");
  });
});
