/** The rule "Every box has a line" (Wave 37, MOD-16): what connects a box and what does not, a model with no line yet, the shared catalog of a hub, what a person with a "Cannot see" list is told, pipeline steps dp cannot read, its acknowledgements, and what BMO hears of it. */

import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { parseSelectors, planTask, previewOf, type BmoEnv } from "../../src/assistant/runTask.js";
import { defaultSettings, writeSettings } from "../../src/assistant/settings.js";
import { findingId } from "../../src/core/ackData.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { computeFindings } from "../../src/core/findingChecks.js";
import { createElement, createRelationship } from "../../src/core/modelEdits.js";
import { modelRun } from "../../src/core/modelRun.js";
import { Project } from "../../src/core/project.js";
import { CATALOG_NO_LINES } from "../../src/core/rules/c4.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { emptyWorkspace } from "../../src/core/workspace.js";
import { readAnswers } from "../../src/export/exportReport.js";
import { checkHubFolder, copyDemoHub, createHubApp, noLinesIn } from "../../src/server/hub.js";
import { HIDDEN_NOT_CHECKED } from "../../src/shared/hidingWords.js";
import { DEFAULT_RULES, inTheNumber, isGap } from "../../src/shared/rules.js";
import type { Finding, FindingsResponse, HomeSummary } from "../../src/shared/types.js";
import { box, boxes, line, model, outside, run, saidBy, system, type Obj, type Parts, type Said } from "./detectorFixture.js";
import { dp, runExport } from "./exportFixture.js";
import { acknowledge, byHand, check, inputOf, put } from "./findingsFixture.js";
import { Client, client, ok, tmpDir } from "./helpers.js";
import { projectOf, says } from "./reviewFixture.js";
import { SECRET } from "./visibleFixture.js";

const RULE = "c4/unconnected";
const NO_LINE_YET = "The model has no line yet, so no box was checked for one.";
const UNREAD = "Some of the model's stages cannot be read (dp.stages is not a list), so the checks saw only the rest.";
const NONE: Said = { found: [], targets: [], lines: [], notChecked: [], stale: [] };

/** What the rule says of a model. */
const said = (parts: Parts, over: Parameters<typeof run>[2] = {}): Said => saidBy(run(model(parts), DEFAULT_RULES, over), RULE);
/** The boxes with no line, by their ID. */
const alone = (parts: Parts): string[] => said(parts).targets.sort();
const ruleOf = (list: readonly Finding[]): Finding[] => list.filter((f) => f.rule === RULE);
/** Steps inside a line, each done by one of these boxes. */
const steps = (...by: string[]): Obj => ({ stages: by.map((elementId, i) => ({ id: `st-${i}`, name: `Step ${i}`, elementId })) });

/** Two systems with a line between them, so that the model has one and both are connected. */
const PAIR: Parts = { systems: [box("east"), box("west")], lines: [line("east", "west")] };
/** \`parts\` beside the pair, with nothing said of the system "shop" that every model here has. */
const beside = ({ people = [], containers = [], systems = [], lines = [] }: Parts): Parts => ({
  people,
  containers,
  systems: [...PAIR.systems!, ...systems],
  lines: [...PAIR.lines!, line("west", "shop"), ...lines],
});

// ------------------------------------------------------------------ the words

describe("what dp says of a box with no line", () => {
  it("one finding for the box, with what to do about it, as a warning that counts", () => {
    const { found, notChecked } = said(beside({ systems: [box("bank")] }));
    expect(found).toEqual([
      {
        id: findingId(RULE, { type: "element", id: "bank" }, []),
        rule: RULE,
        severity: "warning",
        class: "computed",
        outcome: "found",
        target: { type: "element", id: "bank" },
        title: '"BANK" has no line to anything else',
        detail:
          "Neither it nor anything inside it has a line to or from something outside it, or does a step of a pipeline. Draw the line that is missing, or take the box out. If it is on its own on purpose, acknowledge this and say why.",
        evidence: [{ element: "bank", fact: "no line" }],
      },
    ]);
    expect(notChecked).toEqual([]);
    expect([isGap(RULE), inTheNumber(found[0]!)]).toEqual([false, true]);
  });

  it("a person, a system, a container and a component, each by its own", () => {
    const parts = beside({
      people: [box("ana"), outside("bob")],
      containers: [box("api", {}, { components: boxes("cart", "pay") })],
      systems: [outside("bank"), system("mail", "smtp")],
      lines: [says("pay", "west")],
    });
    // "api" has the line of "pay"; "cart" beside it has none.
    expect(alone(parts)).toEqual(["ana", "bank", "bob", "cart", "mail", "smtp"]);
  });

  it("dp check has one line for the rule, however many boxes there are", () => {
    const lines = (n: number): string[] => said(beside({ systems: boxes(...Array.from({ length: n }, (_, i) => `b${i}`)) })).lines;
    expect(lines(1)).toEqual(["1 box has no line: B0."]);
    expect(lines(3)).toEqual(["3 boxes have no line: B0, B1, B2."]);
    expect(lines(200)).toHaveLength(1);
    expect(lines(200)[0]).toMatch(/^200 boxes have no line: B0, B1, B2 and 197 more\. /);
  });

  it("is on in a new project, with no preset chosen, and off without C4 basics", () => {
    const parts = beside({ systems: [box("bank")] });
    expect(check(projectOf(parts)).warnings).toContain("1 box has no line: BANK.");
    expect(ruleOf(check(projectOf(parts, { presets: { "c4-basics": false } })).findings)).toEqual([]);
    expect(ruleOf(check(projectOf(parts, { overrides: { [RULE]: { off: true } } })).findings)).toEqual([]);
    expect(check(projectOf(parts, { overrides: { [RULE]: { severity: "error" } } })).errors).toEqual(["1 box has no line: BANK."]);
  });
});

// ------------------------------------------------------------------ what connects a box

describe("what connects a box", () => {
  const cases: [string, Parts, string[]][] = [
    ["its own line, at either end", { people: boxes("ana"), systems: boxes("bank"), lines: [says("ana", "bank")] }, []],
    ["a line of a container, for its system", { containers: boxes("api"), systems: boxes("bank"), lines: [says("api", "bank")] }, []],
    ["a line of a component, for its container and its system", { containers: [box("api", {}, { components: boxes("cart") })], systems: boxes("bank"), lines: [says("bank", "cart")] }, []],
    ["a line between two containers of a system, for them alone", { containers: boxes("api", "db"), lines: [says("api", "db")] }, []],
    ["a line to itself: not", { systems: boxes("bank"), lines: [says("bank", "bank")] }, ["bank"]],
    ["a line to the box it is in: not", { systems: [system("mail", "smtp")], lines: [says("smtp", "mail")] }, ["mail", "smtp"]],
    ["a line from the box it is in: not", { systems: [system("mail", "smtp")], lines: [says("mail", "smtp")] }, ["mail", "smtp"]],
    [
      "a line between a system and a component in it: none of the three",
      { systems: [box("mail", {}, { containers: [box("smtp", {}, { components: boxes("queue") })] })], lines: [says("mail", "queue")] },
      ["mail", "queue", "smtp"],
    ],
    ["lines between its own children alone: not the box itself", { systems: [system("mail", "smtp", "imap")], lines: [says("smtp", "imap")] }, ["mail"]],
    [
      "a line between components of two containers: the containers, not the system",
      {
        systems: [box("mail", {}, { containers: [box("smtp", {}, { components: boxes("out") }), box("imap", {}, { components: boxes("in") })] })],
        lines: [says("out", "in")],
      },
      ["mail"],
    ],
    ["a line to a box that is gone: `connection/missing-end` tells of that", { systems: [system("mail", "smtp")], lines: [line("smtp", "gone")] }, []],
    [
      "a step of a pipeline, for the box and all that hold it",
      { systems: [box("mail", {}, { containers: [box("smtp", {}, { components: boxes("mask") })] })], lines: [line("west", "east", {}, {}, steps("mask"))] },
      [],
    ],
    [
      "a step that a container does: not the component in it",
      { systems: [box("mail", {}, { containers: [box("smtp", {}, { components: boxes("mask") })] })], lines: [line("west", "east", {}, {}, steps("smtp"))] },
      ["mask"],
    ],
    ["a step on a line of a box to itself", { systems: boxes("bank", "mask"), lines: [line("bank", "bank", {}, {}, steps("mask"))] }, ["bank"]],
    ["a step by a box that is gone: nothing", { systems: boxes("bank"), lines: [line("west", "east", {}, {}, steps("gone"))] }, ["bank"]],
  ];
  it.each(cases)("%s", (_, parts, want) => {
    expect(alone(beside(parts))).toEqual(want);
  });

  it("a line from a box that is gone connects the box it ends at", () => {
    const ws = model(beside({ systems: boxes("bank") }));
    ws.model.softwareSystems[0]!.relationships.push({ ...ws.model.softwareSystems[1]!.relationships[0]!, id: "from-nowhere", sourceId: "gone", destinationId: "bank" });
    expect(saidBy(run(ws, DEFAULT_RULES), RULE)).toEqual(NONE);
  });

  it("a line to a box that is gone is all there is: the box at its other end alone is connected", () => {
    expect(alone({ systems: boxes("bank"), lines: [line("bank", "gone")] })).toEqual(["shop"]);
  });
});

// ------------------------------------------------------------------ no line at all

describe("a model with no line at all", () => {
  it("is not checked, with the reason, and has no finding", () => {
    expect(said({ people: boxes("ana"), containers: boxes("api") })).toEqual({ ...NONE, notChecked: [NO_LINE_YET] });
  });

  it("dp check stays quiet about it: a new model is no problem", () => {
    const r = check(projectOf({ people: boxes("ana") }));
    expect([...r.warnings, ...r.errors, ...r.infos].join("\n")).not.toMatch(/line/);
    expect(r.notChecked).toContainEqual({ rules: [RULE], reason: NO_LINE_YET });
  });

  it("a model without a box has nothing to look at, and says nothing", () => {
    expect(saidBy(run(emptyWorkspace("Empty"), DEFAULT_RULES), RULE)).toEqual(NONE);
  });

  it("one line anywhere, and every other box is looked at", () => {
    expect(alone({ people: boxes("ana", "bob"), containers: boxes("api"), lines: [says("ana", "api")] })).toEqual(["bob"]);
  });
});

// ------------------------------------------------------------------ acknowledgements

describe("an acknowledgement", () => {
  const LONE = beside({ systems: [box("bank")] });
  /** The project with the box "bank" on its own on purpose. */
  function acked(): string {
    const dir = projectOf(LONE);
    acknowledge(dir, ruleOf(check(dir).findings), "The bank comes next year.");
    return dir;
  }
  const staleOf = (dir: string) => check(dir).stale.map((s) => s.finding);

  it("takes the box out of the warnings", () => {
    const r = check(acked());
    expect(r.warnings.filter((w) => w.includes("no line"))).toEqual([]);
    expect(ruleOf(r.findings)[0]!.acknowledged).toMatchObject({ reason: "The bank comes next year." });
  });

  it("is stale once the box has a line, and not before", () => {
    const dir = acked();
    expect(staleOf(dir)).toEqual([]);
    new Project(dir).edit((ws) => void createRelationship(ws, { sourceId: "bank", destinationId: "west", description: "Pays" }));
    expect(staleOf(dir)).toEqual([findingId(RULE, { type: "element", id: "bank" }, [])]);
  });

  it("is not stale where the rule did not look: no line left, in a shared catalog, or steps that cannot be read", () => {
    const dir = acked();
    expect(saidBy(computeFindings(inputOf(dir, { noLinesExpected: CATALOG_NO_LINES })), RULE)).toEqual({ ...NONE, notChecked: [CATALOG_NO_LINES] });
    put(dir, "east--west", "dp.stages", "{broken");
    expect([ruleOf(check(dir).findings), staleOf(dir)]).toEqual([[], []]);
    const bare = acked();
    byHand(bare, (ws) => ws.model.softwareSystems.forEach((s) => (s.relationships = [])));
    expect([check(bare).notChecked.map((n) => n.reason), staleOf(bare)]).toEqual([expect.arrayContaining([NO_LINE_YET]), []]);
  });
});

// ------------------------------------------------------------------ steps that cannot be read

describe("steps of a line that cannot be read", () => {
  const broken = (stages: string, systems: Obj[]): Parts => beside({ systems, lines: [line("east", "west", {}, {}, { stages })] });

  it.each(["{broken", '{"elementId":"mask"}', '"mask"'])("%s: a box that may do one of them is not called alone, and the reason is said", (stages) => {
    expect(said(broken(stages, boxes("mask")))).toEqual({ ...NONE, notChecked: [UNREAD] });
  });

  it("a step in a readable list that is no step at all says nothing of any box, and the others count", () => {
    const list = JSON.stringify([5, null, { elementId: 7 }, { name: "By hand" }, { elementId: "mask" }]);
    expect(said(broken(list, boxes("mask", "bank"))).targets).toEqual(["bank"]);
  });
});

// ------------------------------------------------------------------ a hub's shared catalog

/** The demo hub with a box on its own, and a line somewhere else, in the catalog and in the project "payments". */
function hub(): { dir: string; catalog: string } {
  const dir = tmpDir();
  copyDemoHub(dir);
  for (const id of ["catalog", "payments"])
    new Project(path.join(dir, id)).edit((ws) => {
      for (const name of ["Lone One", "Left", "Right"]) createElement(ws, { kind: "softwareSystem", name });
      createRelationship(ws, { sourceId: "left", destinationId: "right", description: "Sends orders" });
    });
  return { dir, catalog: path.join(dir, "catalog") };
}

describe("the shared catalog of a hub", () => {
  const SAID = { rules: [RULE], reason: CATALOG_NO_LINES };

  it("no box of it is looked at, a line drawn there or not, and the projects are", async () => {
    const { dir } = hub();
    const r = checkHubFolder(dir);
    expect(r.warnings.filter((w) => w.includes("no line"))).toEqual([expect.stringMatching(/^\[payments\] .*Lone One/)]);
    expect(r.notCheckedByProject.catalog).toContainEqual(SAID);
    expect(r.notCheckedByProject.payments).not.toContainEqual(SAID);

    const { app } = createHubApp(dir);
    const findings = async (id: string) => (await ok(new Client("", {}, app, { "X-DP-Project": id }).get("/api/findings"))) as FindingsResponse;
    const [catalog, payments] = [await findings("catalog"), await findings("payments")];
    expect([ruleOf(catalog.findings), catalog.notChecked.filter((n) => n.rules.includes(RULE))]).toEqual([[], [SAID]]);
    expect([ruleOf(payments.findings).map((f) => f.target), payments.notChecked.filter((n) => n.rules.includes(RULE))]).toEqual([[{ type: "element", id: "lone-one" }], []]);
  });

  it("the home page counts it for the project and not for the catalog", async () => {
    const { dir, catalog } = hub();
    const c = new Client("", {}, createHubApp(dir).app);
    const { projects } = (await ok(c.get("/api/home"))) as HomeSummary;
    const warnings = (id: string) => projects.find((p) => p.id === id)!.problems!.warnings;
    expect([warnings("catalog"), warnings("payments")]).toEqual([0, 1]);
    // Its boxes would be found in any other project.
    expect(ruleOf(check(catalog).findings).map((f) => f.target)).toContainEqual({ type: "element", id: "lone-one" });
  });

  it("the home page of dp serve on its folder says what its Findings page says", async () => {
    const { catalog } = hub();
    const c = client(catalog, { noLinesExpected: noLinesIn(catalog) });
    const { projects } = (await ok(c.get("/api/home"))) as HomeSummary;
    const { findings } = (await ok(c.get("/api/findings"))) as FindingsResponse;
    expect([projects.map((p) => p.problems!.warnings), findings.filter((f) => inTheNumber(f))]).toEqual([[0], []]);
  });

  it("dp check, a static export and BMO's look at the model say the same of its folder on its own", async () => {
    const { dir, catalog } = hub();
    expect([noLinesIn(catalog), noLinesIn(path.join(dir, "payments")), noLinesIn(tmpDir())]).toEqual([CATALOG_NO_LINES, undefined, undefined]);
    const out = dp("check", catalog, "--json");
    expect(out.status).toBe(0);
    const { findings, notChecked } = JSON.parse(out.stdout) as Pick<FindingsResponse, "findings" | "notChecked">;
    expect([ruleOf(findings), notChecked.filter((n) => n.rules.includes(RULE))]).toEqual([[], [SAID]]);

    const exported = readAnswers((await runExport(catalog)).files).answers.get("/findings") as FindingsResponse;
    expect([ruleOf(exported.findings), exported.notChecked.filter((n) => n.rules.includes(RULE))]).toEqual([[], [SAID]]);

    expect(saidBy(modelRun(new Project(catalog), { noLinesExpected: noLinesIn(catalog) }).run, RULE).notChecked).toEqual([CATALOG_NO_LINES]);
  }, 60_000);
});

// ------------------------------------------------------------------ a role with a "Cannot see" list

describe("a person who cannot see some of the model", () => {
  const secret = (id: string, more: Obj = {}): Obj => box(id, { "tag.Access": "Secret" }, more);
  /** What the rule says to a person who cannot see the secret boxes. */
  function seen(parts: Parts): Said {
    const project = new Project(projectOf(parts));
    project.edit((_ws, sc) => void sc.tagGroups.push({ name: "Access", values: [{ name: "Secret", color: "#aabbcc" }] }));
    return saidBy(modelRun(sightOf(project, SECRET).see(project)).run, RULE);
  }

  // A box that looks alone to this person and has no finding would tell of a line to something hidden, or of something hidden in it.
  it.each<[string, Parts]>([
    ["a box with no line at all", beside({ systems: [box("bank")] })],
    ["a box whose only line goes to a hidden part", beside({ systems: [box("bank"), secret("vault")], lines: [says("bank", "vault")] })],
    ["a box with a hidden part in it that has the line", beside({ systems: [box("bank", {}, { containers: [secret("keys")] })], lines: [says("keys", "west")] })],
    ["a box that does a step of a hidden line", beside({ systems: [box("bank"), secret("vault")], lines: [line("vault", "west", {}, {}, steps("bank"))] })],
    ["a hidden box with no line", beside({ systems: [box("bank"), secret("vault")], lines: [says("bank", "east")] })],
    ["a model with nothing hidden in which each box has a line", PAIR],
    ["a model in which every line is hidden", { systems: [box("bank"), box("mail"), secret("vault"), secret("keys")], lines: [says("keys", "vault")] }],
    ["a model with no line", { systems: [box("bank"), box("mail")] }],
  ])("gets the same answer for %s: not checked, and no finding", (_, parts) => {
    expect(seen(parts)).toEqual({ ...NONE, notChecked: [HIDDEN_NOT_CHECKED] });
  });

  it("is not told that an acknowledgement no longer holds, because that would tell of a line they cannot see", () => {
    const project = new Project(projectOf(beside({ systems: [box("bank"), secret("vault")] })));
    project.edit((_ws, sc) => void sc.tagGroups.push({ name: "Access", values: [{ name: "Secret", color: "#aabbcc" }] }));
    const finding = ruleOf(check(project.root).findings).find((f) => f.target.type === "element" && f.target.id === "bank")!;
    acknowledge(project.root, [finding], "On its own on purpose.");
    new Project(project.root).edit((ws) => void createRelationship(ws, { sourceId: "bank", destinationId: "vault", description: "Pays" }));
    const now = new Project(project.root);
    expect(saidBy(modelRun(now).run, RULE).stale).toHaveLength(1);
    expect(saidBy(modelRun(sightOf(now, SECRET).see(now)).run, RULE)).toEqual({ ...NONE, notChecked: [HIDDEN_NOT_CHECKED] });
  });
});

// ------------------------------------------------------------------ what BMO hears

describe("BMO's questions about a diagram", () => {
  const bmoBackend = fakeBackend({});
  /** The folder with an LLM connected, which no test here calls. */
  const connected = (dir: string): string => {
    writeSettings(dir, { enabled: true, backend: "direct", provider: "ollama", model: "m" });
    return dir;
  };
  /** What `challenge` is told of the diagram: the lines of dp's own findings. */
  async function told(c: Client, diagram: string): Promise<string> {
    const { user } = await ok(c.post("/api/bmo/preview", { task: "challenge", diagram, lens: "architect" }));
    return /name="lint"[^\n]*\n([\s\S]*?)<<<END DATA/.exec(user as string)?.[1] ?? "";
  }

  it("are told of a box on it that has no line, once, and of none that is elsewhere", async () => {
    const c = client(connected(projectOf(beside({ containers: boxes("api"), systems: boxes("bank") }))), { bmoBackend });
    const landscape = await told(c, "landscape");
    expect(landscape.match(/no line/g)).toHaveLength(1);
    expect(landscape).toContain('Warning: "BANK" has no line to anything else');
    const containers = await told(c, "containers-shop");
    expect(containers.match(/no line/g)).toHaveLength(1);
    expect(containers).toContain('Warning: "API" has no line to anything else');
  });

  it("are not told of one in the shared catalog, nor of one that somebody acknowledged", async () => {
    const { dir } = hub();
    for (const id of ["catalog", "payments"]) connected(path.join(dir, id));
    const { app } = createHubApp(dir, { bmoBackend });
    const on = (id: string) => new Client("", {}, app, { "X-DP-Project": id });
    expect(await told(on("payments"), "landscape")).toContain('"Lone One" has no line to anything else');
    expect(await told(on("catalog"), "landscape")).not.toContain("no line");
    acknowledge(path.join(dir, "payments"), ruleOf(check(path.join(dir, "payments")).findings));
    expect(await told(on("payments"), "landscape")).not.toContain("no line");
  });

  it.each([
    ["a talk", { task: "talk", element: "bank" }],
    ["a review", { task: "antipattern-review", element: "bank", entries: ["list:loop"] }],
  ])("%s about the box hears of it as well, and not in a shared catalog", (_, body) => {
    const project = new Project(projectOf(beside({ systems: boxes("bank") })));
    const code = new DiskCode(project.codeRoot);
    const user = (noLinesExpected?: string): string => {
      const e: BmoEnv = { project, drafts: new Drafts(project, null), disk: code, noLinesExpected, view: { src: project, ref: "main", code } };
      return previewOf(planTask(e, parseSelectors(body)), defaultSettings(), { provider: "fake", model: null, host: null }).user;
    };
    expect(user()).toContain('\\"BANK\\" has no line to anything else');
    expect(user(CATALOG_NO_LINES)).not.toContain("has no line to anything else");
  });
});
