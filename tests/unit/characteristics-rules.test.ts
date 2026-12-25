/** The two rules of the characteristics table (Wave 9): many driving characteristics on one part (`structure/many-driving`) and an expected impact that dp cannot put beside a characteristic (`decision/impact-unknown`). */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { checkProject } from "../../src/core/cliReports.js";
import { parseDecision } from "../../src/core/decisions.js";
import { initProject, Project } from "../../src/core/project.js";
import { RULES } from "../../src/shared/rules.js";
import type { Decision, Finding, FindingsResponse } from "../../src/shared/types.js";
import { box, model, run, rulesAfter, saidBy, type Obj, type Said } from "./detectorFixture.js";
import { dp } from "./exportFixture.js";
import { client, demoDir, ok, tmpDir, type Client } from "./helpers.js";

const MANY = "structure/many-driving";
const UNKNOWN = "decision/impact-unknown";

/** A box with `n` driving characteristics, named C1 to Cn. */
const driving = (id: string, n: number, more: Obj[] = []): Obj => box(id, { characteristics: [...Array.from({ length: n }, (_, i) => ({ name: `C${i + 1}`, driving: true })), ...more] });

const many = (containers: Obj[], over: Parameters<typeof rulesAfter>[0] = null, people: Obj[] = []): Said => saidBy(run(model({ containers, people }), rulesAfter(over)), MANY);

describe(MANY, () => {
  it("is on by default as a warning, with a limit of 8", () => {
    expect(RULES[MANY]).toMatchObject({ severity: "warning" });
    expect(RULES[MANY].params![0]).toMatchObject({ id: "from", default: 8 });
  });

  it("finds nothing at 7 driving, and one warning for a part at 8", () => {
    expect(many([driving("api", 7)]).found).toEqual([]);
    const said = many([driving("api", 8)]);
    expect(said.targets).toEqual(["api"]);
    expect(said.found[0]).toMatchObject({ severity: "warning" });
    expect(said.lines).toEqual([expect.stringContaining('"API" has 8 driving characteristics')]);
    expect(said.lines[0]).toContain("C1");
  });

  it("finds each part once, and counts only the driving rows", () => {
    const said = many([driving("api", 9), driving("web", 8), driving("db", 7, [{ name: "C8" }, { name: "C9", driving: false }])]);
    expect(said.targets.sort()).toEqual(["api", "web"]);
  });

  it("counts a part's own rows only: a container is not found for its system's", () => {
    const system = driving("sys", 8);
    const ws = model({ systems: [{ ...system, containers: [box("inside", { characteristics: [{ name: "C1", target: 4 }] })] }] });
    expect(saidBy(run(ws, rulesAfter(null)), MANY).targets).toEqual(["sys"]);
  });

  it("never finds a person", () => {
    expect(many([], null, [driving("ana", 12)]).found).toEqual([]);
  });

  it("counts a name that is stored twice once", () => {
    expect(many([driving("api", 7, [{ name: "C1", driving: true }])]).found).toEqual([]);
  });

  it("reads a row as the table does: the first of a name counts, and a mark written by hand as text is one", () => {
    expect(many([driving("api", 7, [{ name: "C8" }, { name: "C8", driving: true }])]).found).toEqual([]);
    expect(many([driving("api", 7, [{ name: "C8", driving: "yes" }])]).targets).toEqual(["api"]);
  });

  it("takes the limit a project sets, and can be switched off", () => {
    const limit = { overrides: { [MANY]: { params: { from: 3 } } } };
    expect(many([driving("api", 2)], limit).found).toEqual([]);
    expect(many([driving("api", 3)], limit).targets).toEqual(["api"]);
    expect(many([driving("api", 12)], { overrides: { [MANY]: { off: true } } }).found).toEqual([]);
  });

  it("says that it could not look at ratings it cannot read", () => {
    const said = many([box("api", { characteristics: "not json" }), driving("web", 8)]);
    expect(said.targets).toEqual(["web"]);
    expect(said.notChecked.join(" ")).toMatch(/characteristics/);
  });

  it("has one ID for a part, whatever the number of driving characteristics", () => {
    expect(many([driving("api", 8)]).found[0]!.id).toBe(many([driving("api", 11)]).found[0]!.id);
    expect(many([driving("api", 8)]).found[0]!.id).toBe(findingId(MANY, { type: "element", id: "api" }, []));
  });
});

// ------------------------------------------------------------------ expected impacts

const decision = (impacts: string, file = "0001-queue.md"): Decision => parseDecision(file, `---\nstatus: proposed\nkind: choice\ndate: 2026-01-02\n${impacts}---\n\n# Use a queue\n`);
const LIST = [
  { name: "Scalability", description: "" },
  { name: "Security", description: "" },
];
const impacts = (decisions: Decision[], characteristics = LIST): Said => saidBy(run(model({}), rulesAfter(null), { decisions, characteristics }), UNKNOWN);

describe(UNKNOWN, () => {
  it("finds nothing for names of the list, also in another case", () => {
    expect(impacts([decision("impacts: [scalability:+1, SECURITY:-0.5]\n"), decision("", "0002-b.md")]).found).toEqual([]);
  });

  it.each([
    ["an unknown name", "impacts: [Speed:+1]\n", "Speed", /expects a change of "Speed"/],
    ["an item it cannot read", "impacts: [Security:+9]\n", "Security:+9", /that dp cannot read/],
    ["a value that is no list", "impacts: lots\n", "lots", /that dp cannot read/],
  ])("finds %s, as a warning whose key facts are the decision and the text as written", (_what, front, text, title) => {
    const said = impacts([decision(front)]);
    expect(said.found).toHaveLength(1);
    expect(said.found[0]).toMatchObject({ severity: "warning", target: { type: "project" }, title: expect.stringMatching(title) });
    expect(said.lines[0]).toContain(text);
    expect(said.found[0]!.id).toBe(findingId(UNKNOWN, { type: "project" }, ["queue.md", text]));
  });

  it("finds each name once however often it is written", () => {
    expect(impacts([decision("impacts: [Speed:+1, Speed:-1, Weight:+1]\n")]).found).toHaveLength(2);
  });

  it("finds a name that two list entries differ from only by case", () => {
    const said = impacts(
      [decision("impacts: [SPEED:+1]\n")],
      [
        { name: "Speed", description: "" },
        { name: "speed", description: "" },
      ],
    );
    expect(said.found).toHaveLength(1);
  });

  it("keeps a finding's ID when the decision is retitled, gains other items or is renumbered", () => {
    const first = impacts([decision("impacts: [Speed:+1]\n")]).found[0]!;
    const later = decision("impacts: [Security:+1, Speed:+2]\n", "0009-queue.md");
    later.title = "Another title";
    expect(impacts([later, decision("", "0001-other.md")]).found[0]!.id).toBe(first.id);
  });

  it("says that it could not look at a decision that dp cannot read", () => {
    const said = impacts([parseDecision("0001-bad.md", "no front matter\n"), decision("impacts: [Speed:+1]\n", "0002-b.md")]);
    expect(said.found).toHaveLength(1);
    expect(said.notChecked.join(" ")).toMatch(/0001-bad\.md|cannot be read/);
  });
});

const findings = async (c: Client, rule: string): Promise<Finding[]> => ((await ok(c.get("/api/findings"))) as FindingsResponse).findings.filter((f) => f.rule === rule);

describe("in a project", () => {
  it("finds a characteristic that is removed from the list after the decision was saved", async () => {
    const c = client();
    await ok(c.post("/api/decisions", { title: "Queue", impacts: ["Security:+1"] }));
    expect(await findings(c, UNKNOWN)).toEqual([]);
    const list = (await ok(c.get("/api/state"))).characteristics.filter((x: any) => x.name !== "Security");
    await ok(c.put("/api/characteristics", list));
    expect(await findings(c, UNKNOWN)).toMatchObject([{ title: expect.stringContaining('"Security"') }]);
  });

  it("keeps an acknowledgement when the decision is renumbered as its draft is applied", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id: draft } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const d = c.at(`draft:${draft}`);
    const { id: inDraft } = await ok(d.post("/api/decisions", { title: "Queue" }));
    const decDir = path.join(dir, "architecture", "drafts", draft, "decisions");
    const file = path.join(
      decDir,
      fs.readdirSync(decDir).find((f) => f.startsWith(inDraft))!,
    );
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace("\n---\n", "\nimpacts: [Speed:+1]\n---\n"));
    const f = (await findings(d, UNKNOWN))[0]!;
    await ok(d.post("/api/findings/acknowledge", { finding: f.id, reason: "Comes with the list." }));
    // The draft's number reaches main another way (a git pull), so the apply gives the draft's decision another one.
    fs.writeFileSync(path.join(dir, "architecture", "decisions", `${inDraft}-pulled-from-git.md`), "---\nstatus: proposed\nkind: choice\ndate: 2026-01-01\n---\n\n# Pulled from git\n");
    const applied = await ok(c.post(`/api/drafts/${draft}/apply`, {}));
    expect(applied.renumbered).toMatchObject([{ from: inDraft }]);
    const after = (await ok(c.get("/api/findings"))) as FindingsResponse;
    expect(after.findings.filter((x) => x.rule === UNKNOWN)).toMatchObject([{ id: f.id, acknowledged: { reason: "Comes with the list." } }]);
    expect(after.stale).toEqual([]);
  });

  it("prints a line for each in `dp check`, and `--strict` fails on them", async () => {
    const dir = demoDir();
    const c = client(dir);
    const strict = (): { status: number | null; out: string } => {
      const r = dp("check", dir, "--strict");
      return { status: r.status, out: r.stdout + r.stderr };
    };
    const before = strict();
    expect(before.out).not.toMatch(/driving characteristics|expects a change/);
    const list: { name: string }[] = (await ok(c.get("/api/state"))).characteristics;
    for (const x of list.slice(0, 8)) await ok(c.patch("/api/elements/api-application", { characteristic: { name: x.name, driving: true } }));
    const { id } = await ok(c.post("/api/decisions", { title: "Queue", impacts: ["Security:+1"] }));
    await ok(
      c.put(
        "/api/characteristics",
        list.filter((x) => x.name !== "Security"),
      ),
    );

    const warnings = checkProject(new Project(dir)).warnings;
    expect(warnings.filter((w) => w.includes("has 8 driving characteristics"))).toHaveLength(1);
    expect(warnings.filter((w) => w.includes(`Decision ${id} expects a change of "Security"`))).toHaveLength(1);
    const after = strict();
    expect(after.status, after.out).toBe(1);
    expect(after.out).toContain("has 8 driving characteristics");
    expect(after.out).toContain('expects a change of "Security"');
  });

  it.each([MANY, UNKNOWN] as const)("`--strict` fails on %s alone, which `dp check` without it does not", async (kind) => {
    const dir = tmpDir();
    initProject(dir);
    const c = client(dir);
    const { id: shop } = await ok(c.post("/api/elements", { kind: "softwareSystem", name: "Shop", description: "Sells things." }));
    const strict = () => dp("check", dir, "--strict", "--json");
    const before = strict();
    expect(before.status, before.stdout).toBe(0);
    const list: { name: string }[] = (await ok(c.get("/api/state"))).characteristics;
    if (kind === MANY) for (const x of list.slice(0, 8)) await ok(c.patch(`/api/elements/${shop}`, { characteristic: { name: x.name, driving: true } }));
    else {
      await ok(c.post("/api/decisions", { title: "Queue", impacts: ["Security:+1"] }));
      await ok(
        c.put(
          "/api/characteristics",
          list.filter((x) => x.name !== "Security"),
        ),
      );
    }
    const after = strict();
    expect(after.status, after.stdout).toBe(1);
    expect(JSON.parse(after.stdout).warnings).toHaveLength(1);
    expect(dp("check", dir).status).toBe(0);
  });
});
