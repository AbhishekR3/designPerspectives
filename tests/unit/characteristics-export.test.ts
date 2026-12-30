/** Who set the stars of a rating stays out of everything that goes to an LLM (context packs, change texts, import prompts), and the characteristics table in the static export (Wave 9). */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { changesText } from "../../src/assistant/modelText.js";
import { diffModels } from "../../src/core/diff.js";
import { Drafts } from "../../src/core/drafts.js";
import { buildIndex, getProps } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { EXPORT_WITH, EXPORT_WITHOUT, NOT_AVAILABLE_YET } from "../../src/export/options.js";
import { formatReport, noteOf, readAnswers } from "../../src/export/exportReport.js";
import type { BmoPreview, CharacteristicsResponse, Rating } from "../../src/shared/types.js";
import { filesWith, runExport, snapshotOfFolder, writeOut } from "./exportFixture.js";
import { client, demoDir, ok, type Client } from "./helpers.js";
import { scanShop, shopDir } from "./importPartsFixture.js";

/** Names and days that stand nowhere else. */
const MAIN_RATER = "Zeta Plantedrater";
const DRAFT_RATER = "Yann Plantedsecond";
const PLANTED = ["Plantedrater", "Plantedsecond", "1987-06-05", "1988-07-06"];

const rows = (rater: string, date: string, rating = 2.25, target = 4.75): Rating[] => [
  { name: "Scalability", rating, target, driving: true, note: "Stateless", by: rater, date },
  { name: "Security", target: 3.5, by: rater, date },
];

/** Put these rating rows on these elements, as a model file would hold them. */
function rate(project: Project, ids: readonly string[], ratings: Rating[]): void {
  project.edit((ws) => {
    const idx = buildIndex(ws);
    for (const id of ids) {
      const el = idx.el(id) as unknown as { properties?: Record<string, string> };
      el.properties = { ...getProps(el), "dp.characteristics": JSON.stringify(ratings) };
    }
  });
}

const RATED = ["internet-banking-system", "api-application", "sign-in-controller"];
const RELATIONSHIP = "sign-in-controller--security-component";

/** The demo with ratings on main, and a draft in which another person changed the stars of the same parts. */
async function rated() {
  const dir = demoDir();
  rate(new Project(dir), RATED, rows(MAIN_RATER, "1987-06-05"));
  const c = client(dir, { bmoBackend: fakeBackend({}) });
  await ok(c.post("/api/decisions", { title: "Queue", context: "Bursts.", impacts: ["Scalability:+1.5", "Security:-0.25"] }));
  const { id: draft } = await ok(c.post("/api/drafts", { title: "Plan" }));
  rate(new Drafts(new Project(dir)).get(draft), RATED, rows(DRAFT_RATER, "1988-07-06", 3.75));
  return { dir, c, draft: draft as string };
}

const noRater = (text: string, what: string): void => {
  for (const s of PLANTED) expect(text.includes(s), `${what} holds ${s}`).toBe(false);
};
const promptOf = async (c: Client, body: object): Promise<string> => {
  const p: BmoPreview = await ok(c.post("/api/bmo/preview", body));
  return `${p.system}\n${p.user}`;
};

describe("what goes to an LLM", () => {
  it.each<[string, object]>([
    ["an element", { task: "explain", element: "api-application", lens: "architect" }],
    ["a component", { task: "explain", element: "sign-in-controller", lens: "architect" }],
    ["a relationship", { task: "explain", relationship: RELATIONSHIP, lens: "architect" }],
    ["a diagram", { task: "explain", diagram: "containers-internet-banking-system", lens: "architect" }],
    ["a diagram to challenge", { task: "challenge", diagram: "containers-internet-banking-system" }],
    ["a question", { task: "ask", text: "How well does [API Application] scale?", refs: ["api-application"], lens: "architect" }],
  ])("has the needed stars and no name or day for %s, on main, in a draft and compared", async (_what, selectors) => {
    const { c, draft } = await rated();
    for (const [what, at] of [
      ["main", c],
      ["the draft", c.at(`draft:${draft}`)],
      ["the draft compared", c.at(`draft:${draft}`, "base")],
    ] as const) {
      const text = await promptOf(at, selectors);
      expect(text, what).toContain("4.75");
      noRater(text, what);
    }
  });

  it.each(["draft-summary", "decision-from-draft"])("has the needed stars and no name or day in the review of a draft (%s)", async (task) => {
    const { c, draft } = await rated();
    const text = await promptOf(c.at(`draft:${draft}`, "base"), { task });
    expect(text).toContain("3.75");
    expect(text).toContain("4.75");
    noRater(text, task);
  });

  it("has no name or day in the text of the changes between two versions", async () => {
    const { dir, draft } = await rated();
    const main = new Project(dir);
    const work = new Drafts(main).get(draft);
    const text = changesText(diffModels(main, work, "main"));
    expect(text).toMatch(/Characteristics: .*2\.25.*->.*3\.75/);
    noRater(text, "changesText");
  });

  it("has no name or day in the change list", async () => {
    const { c, draft } = await rated();
    const changes = await ok(c.at(`draft:${draft}`, "base").get("/api/changes"));
    expect(changes.elements.length).toBeGreaterThan(0);
    noRater(JSON.stringify(changes), "/api/changes");
  });

  it("has no name or day in the context text of an object or a diagram", async () => {
    const { c } = await rated();
    for (const q of ["target=API%20Application", "target=API%20Application&for=review", "target=Internet%20Banking%20System&for=code"]) {
      const res = await c.get(`/api/context?${q}`);
      expect(res.status, res.text).toBe(200);
      expect(res.text).toContain("4.75");
      noRater(res.text, q);
    }
  });

  it("names the needed stars a container takes from its system, only where it has none of its own", async () => {
    const dir = demoDir();
    const project = new Project(dir);
    rate(
      project,
      ["internet-banking-system"],
      [
        { name: "Scalability", rating: 2, target: 4.5 },
        { name: "Security", target: 3.5 },
        { name: "Simplicity", rating: 3 },
      ],
    );
    rate(
      project,
      ["api-application"],
      [
        { name: "Security", rating: 1, target: 2 },
        { name: "Scalability", rating: 3 },
      ],
    );
    rate(
      project,
      ["web-application"],
      [
        { name: "Security", target: 2 },
        { name: "Scalability", target: 1 },
      ],
    );
    const c = client(dir, { bmoBackend: fakeBackend({}) });
    const from = "Needed stars it takes from internet-banking-system, having none of its own: ";
    const explain = (element: string, lens = "architect") => promptOf(c, { task: "explain", element, lens });
    expect(await explain("api-application")).toContain(`${from}Scalability 4.5\n`);
    // A container with nothing rated shows its system's too; one with needed stars of its own for each, the system itself and a component take none.
    expect(await explain("mobile-app")).toContain(`${from}Scalability 4.5, Security 3.5\n`);
    for (const id of ["web-application", "internet-banking-system", "sign-in-controller"]) expect(await explain(id), id).not.toContain("Needed stars it takes");
    const containers = await promptOf(c, { task: "explain", diagram: "containers-internet-banking-system", lens: "architect" });
    expect(containers).toContain('Needed stars of internet-banking-system (a container inside it takes those it has no "target" of its own for): Scalability 4.5, Security 3.5\n');
    for (const diagram of ["landscape", "components-api-application"]) expect(await promptOf(c, { task: "explain", diagram, lens: "architect" }), diagram).not.toContain("Needed stars of");
  });

  it("says in a decision what it expects", async () => {
    const { c } = await rated();
    await ok(c.put("/api/decisions/" + (await ok(c.get("/api/state"))).decisions.at(-1).id, { affects: ["api-application"] }));
    const text = await promptOf(c, { task: "explain", element: "api-application", lens: "architect" });
    expect(text).toContain("Expected impact: Scalability +1.5, Security -0.25");
  });

  it.each<[string, object]>([
    ["a level of an import", { task: "import-level", level: "c2" }],
    ["labels for lines", { task: "suggest-labels" }],
    ["a model from a description", { task: "describe-to-model", text: "A shop that sells things online." }],
  ])("has no name or day in the prompt for %s", async (_what, selectors) => {
    const dir = shopDir();
    scanShop(dir);
    const project = new Project(dir);
    const ids = [...buildIndex(project.workspace).elements.keys()];
    rate(project, ids, rows(MAIN_RATER, "1987-06-05"));
    const c = client(dir, { bmoBackend: fakeBackend({}) });
    if ((selectors as { task: string }).task === "suggest-labels") {
      const system = async (name: string): Promise<string> => (await ok(c.post("/api/elements", { kind: "softwareSystem", name }))).id;
      await ok(c.post("/api/relationships", { sourceId: await system("Left"), destinationId: await system("Right") }));
    }
    noRater(await promptOf(c, selectors), JSON.stringify(selectors));
  });
});

// ------------------------------------------------------------------ the static export

const tableOf = (files: ReadonlyMap<string, Buffer>): CharacteristicsResponse => readAnswers(files).answers.get("/characteristics") as CharacteristicsResponse;
const HEADING = "Names of people who set stars";
/** Who set the one dated rating of the shipped demo, on the Payments Service (scripts/make-demo.ts). */
const DEMO_RATER = "Ana Lima";

/** The demo with rated parts (two different people) and a decision about one of them that expects a change. */
async function exportable() {
  const dir = demoDir();
  rate(new Project(dir), RATED, rows(MAIN_RATER, "1987-06-05"));
  rate(new Project(dir), ["sign-in-controller"], rows(DRAFT_RATER, "1988-07-06"));
  const c = client(dir);
  await ok(c.post("/api/decisions", { title: "Plantedqueue decision", affects: ["api-application"], impacts: ["Scalability:+1"] }));
  return { dir, c };
}
const rowsIn = (t: CharacteristicsResponse, id: string) => t.parts.find((p) => p.id === id)!.rows;

describe("the static export", () => {
  it.each([["2026-12-01"], [undefined]])("has the table, with nothing compared (date %j)", async (date) => {
    const { dir } = await exportable();
    const { result } = await writeOut(dir, { date });
    const table = tableOf(result.files);
    expect(table.before).toBeNull();
    expect(table.problem).toBeUndefined();
    expect(rowsIn(table, "api-application")[0]).toMatchObject({ name: "Scalability", rating: 2.25, target: 4.75, gap: 2.5, by: MAIN_RATER, date: "1987-06-05" });
    expect(table.decisions.find((d) => d.title === "Plantedqueue decision")).toMatchObject({ status: "proposed", expected: true });
    expect(rowsIn(table, "api-application")[0]!.decisions).toMatchObject([{ change: 1 }]);
    expect(rowsIn(table, "api-application").some((r) => "was" in r)).toBe(false);
    expect(readAnswers(result.files).meta.date).toBe(date ?? null);
  });

  it.each([["2026-12-01"], [undefined]])("is the same bytes twice, and from a copy in another folder (date %j)", async (date) => {
    const { dir } = await exportable();
    const a = await writeOut(dir, { date });
    expect(snapshotOfFolder((await writeOut(dir, { date })).out)).toEqual(snapshotOfFolder(a.out));
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "dp-test-copy-"));
    fs.cpSync(dir, other, { recursive: true });
    expect(snapshotOfFolder((await writeOut(other, { date })).out)).toEqual(snapshotOfFolder(a.out));
    fs.rmSync(other, { recursive: true, force: true });
  });

  it("holds no path of this computer in the table", async () => {
    const { dir } = await exportable();
    const { result } = await writeOut(dir);
    const text = JSON.stringify(tableOf(result.files));
    for (const needle of [dir, fs.realpathSync(dir), os.homedir(), os.tmpdir()]) expect(text).not.toContain(needle);
  });

  it("counts in the report each name on ratings once, and says there is no switch", async () => {
    const { dir } = await exportable();
    const { report } = await runExport(dir);
    const names = report.mayNotLeave.find((m) => m.heading === HEADING)!;
    expect(names.count).toBe(3);
    for (const name of [DEMO_RATER, MAIN_RATER, DRAFT_RATER]) expect(names.examples.join("\n")).toContain(name);
    expect(noteOf(names)).toMatch(/no switch/i);
    expect(formatReport(report)).toContain(HEADING);
  });

  it("counts no name where nobody is recorded", async () => {
    const dir = demoDir();
    rate(new Project(dir), ["payments-service"], [{ name: "Availability", rating: 4, target: 4.75 }]);
    const { report } = await runExport(dir);
    expect(report.mayNotLeave.find((m) => m.heading === HEADING)!.count).toBe(0);
  });

  it("leaves the decisions out of the table with --without decisions", async () => {
    const { dir } = await exportable();
    const { files } = await runExport(dir, { without: ["decisions"] });
    const table = tableOf(files);
    expect(table.decisions).toEqual([]);
    expect(table.parts.flatMap((p) => p.rows.flatMap((r) => r.decisions))).toEqual([]);
    expect(rowsIn(table, "api-application").map((r) => r.name)).toEqual(["Scalability", "Security"]);
    expect(filesWith(files, "Plantedqueue")).toEqual([]);
  });

  it("keeps the ratings and their decisions with every other --without choice, and with --with choices", async () => {
    const { dir } = await exportable();
    const whole = tableOf((await runExport(dir)).files);
    for (const name of EXPORT_WITHOUT.filter((n) => n !== "decisions")) {
      const table = tableOf((await runExport(dir, { without: [name] })).files);
      expect(table, name).toEqual(whole);
    }
    const withAll = tableOf((await runExport(dir, { with: EXPORT_WITH.filter((n) => !NOT_AVAILABLE_YET.includes(n)) })).files);
    expect(withAll).toEqual(whole);
  });
});
