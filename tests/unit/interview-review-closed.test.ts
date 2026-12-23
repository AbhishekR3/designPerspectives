/** What BMO said from files that were closed since stays off dp's own cards too (COD-17, Wave 15b): texts, labels, directions and ticks, on C1, C2 and C3; what is on main keeps what the store keeps. */

import { describe, expect, it, vi } from "vitest";
import type { BmoRunKept } from "../../src/assistant/interviewBmo.js";
import { keepForCards } from "../../src/assistant/interviewKeep.js";
import { suggest } from "../../src/assistant/interviewSuggest.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { deleteElement, deleteRelationship } from "../../src/core/modelEdits.js";
import { toWorkspace } from "../../src/core/workspace.js";
import { planInterview } from "../../src/import/interview.js";
import { readIntake, writeIntake, type Intake } from "../../src/import/intake.js";
import type { ImportEvidence, ImportFile, ImportObject, ImportRelationship, InterviewSuggestion } from "../../src/shared/types.js";
import { client, tmpDir } from "./helpers.js";
import {
  at,
  container,
  files,
  folders,
  imports,
  Interview,
  line,
  link,
  modelOf,
  outside,
  person,
  service,
  setting,
  startedPackage,
  system,
  ticks,
  uses,
  type Options,
} from "./interviewPlanFixture.js";
import { Walk } from "./interviewWalkFixture.js";

const SCAN = "a".repeat(40);
const NOTHING = toWorkspace({ name: "Shop", model: {}, views: {} });
type Said = Partial<Omit<ImportFile, "schemaVersion">>;

const run = (o: Said, n = 1): BmoRunKept => ({
  at: at(n),
  by: "Ann",
  task: "import-level",
  template: "import-level@4.0.0",
  backend: "api",
  model: "a model",
  scan: SCAN,
  file: { schemaVersion: 1, level: "c2", objects: [], relationships: [], ...o },
});
const told = (s: InterviewSuggestion): string => {
  const value = typeof s.value === "string" ? s.value : s.value && "tick" in s.value ? `[${s.value.tick}]` : undefined;
  return `${[s.card, s.choice, s.field].filter((x) => x !== undefined).join(" / ")}${value === undefined ? "" : ` = ${value}`}`;
};
function says(i: Interview, runs: Record<string, BmoRunKept>): string[] {
  const inputs = i.inputs();
  return suggest({ base: planInterview(inputs), inputs, kept: { runs, problem: null }, workspace: NOTHING, scan: SCAN }).bmo.suggestions.map(told);
}

const thing = (type: ImportObject["type"], name: string, o: Partial<ImportObject> = {}): ImportObject => ({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), type, name, ...o });
const rel = (source: string, target: string, description: string, o: Partial<ImportRelationship> = {}): ImportRelationship => ({ source, target, description, ...o });
const inFile = (path: string, line = 3): ImportEvidence => ({ kind: "file", path, lines: [line, line] });
const HIDDEN = [inFile("api/vault/charge.ts", 12)];
const SEEN = [inFile("api/src/pay.ts")];

/** What BMO suggests before `api/vault/` is closed, and after. */
function both(make: (o: Options) => Interview, runs: Record<string, BmoRunKept>, o: Options = {}): { before: string[]; after: string[] } {
  return { before: says(make(o), runs), after: says(make({ ...o, intake: (x: Intake) => void x.mustNotOpen.push("api/vault/") }), runs) };
}

const shop = system("shop", { name: "Shop" });
const c1 = (o: Options): Interview => new Interview([uses("Stripe", "package.json", 5), uses("Redis", "package.json", 7)], o).users("customers");
const c2 = (o: Options): Interview =>
  new Interview(
    [
      service("web", 2, { folder: "web" }),
      service("api", 6, { folder: "api" }),
      service("payments", 10, { image: "acme/payments" }),
      link("web", "api", 3),
      link("api", "payments", 7),
      files("web/src/a.ts", "api/src/a.ts"),
    ],
    { model: modelOf(shop, person("customer", { name: "Customer" }), outside("mailer", { name: "Mailer" }), line("customer", "shop", "Orders tea")), ...o },
  );
const SECTION = "c3:api";
const c3 = (o: Options): Interview =>
  new Interview([startedPackage("api", "api/package.json"), folders("api/src/orders", "api/src/prices"), imports("api/src/orders", "api/src/prices", 2)], {
    model: modelOf(shop, container("api", ["api"], { name: "API" })),
    ...o,
  }).say("c3:ask:choose", "set", { containers: ticks(["el:api"]) });

const [web, api, payments] = ["Web", "API", "Payments"].map((name) => thing("container", name));

describe("a text that rests on closed files alone", () => {
  it("is no label for a line between two parts, and one that has an open file left still is", () => {
    const r = both(c2, {
      c2: run({
        objects: [web!, api!, payments!],
        relationships: [rel("web", "api", "Sends orders to", { evidence: [...HIDDEN, ...SEEN] }), rel("api", "payments", "Sends the card number for tokenisation", { evidence: HIDDEN })],
      }),
    });
    const label = "c2:line:api>payments / label = Sends the card number for tokenisation";
    expect(r.before).toContain(label);
    expect(r.after).toEqual(r.before.filter((x) => x !== label));
    expect(r.after).toContain("c2:line:web>api / label = Sends orders to");
  });

  it("does not turn a line round, and gives no tick to a person's card", () => {
    const turned = both(c2, { c2: run({ objects: [api!, payments!], relationships: [rel("payments", "api", "Reports to", { evidence: HIDDEN })] }) });
    expect(turned.before).toEqual(["c2:line:api>payments / turn", "c2:line:api>payments / turn / label = Reports to"]);
    expect(turned.after).toEqual([]);
    const uses = both(c2, { c2: run({ objects: [web!, api!], relationships: [rel("customer", "web", "Orders tea in", { evidence: HIDDEN })] }) });
    expect(uses.before).toEqual(["c2:uses:customer / parts / parts = [card:c2:web]", "c2:uses:customer / parts / label = Orders tea in"]);
    expect(uses.after).toEqual([]);
  });

  it("is no name, description or technology of a thing", () => {
    const o = thing("container", "Payments", { description: "Keeps the card numbers.", technologies: ["HSM"] });
    const r = both(c2, { c2: run({ objects: [{ ...o, evidence: HIDDEN }] }) });
    expect(r.before).toEqual(["c2:payments / description = Keeps the card numbers.", "c2:payments / technology = HSM"].sort((a, b) => b.localeCompare(a)));
    expect(r.after).toEqual([]);
    for (const open of [{ evidence: [...HIDDEN, ...SEEN] }, { evidence: HIDDEN, codePaths: ["payments"] }, { evidence: HIDDEN, keyCode: [{ path: "payments/a.ts" }] }, {}])
      expect(both(c2, { c2: run({ objects: [{ ...o, ...open }] }) }).after).toEqual(r.before);
  });

  it("is said of nothing around our system on C1, and does not make a line go both ways", () => {
    const said = (evidence: ImportEvidence[]) =>
      both(c1, {
        c1: run({
          level: "c1",
          objects: [thing("system", "Shop"), thing("system", "Stripe", { external: true, description: "Takes the money.", evidence })],
          relationships: [rel("stripe", "shop", "Sends the card number to", { evidence: HIDDEN }), rel("shop", "stripe", "Charges cards with", { evidence: SEEN })],
        }),
      });
    const [description, label] = ["c1:system:Stripe / description = Takes the money.", "c1:system:Stripe~line / label = Charges cards with"];
    expect(said(SEEN)).toEqual({ before: [description, label, "c1:system:Stripe~line / way = [both]"], after: [description, label] });
    expect(said(HIDDEN)).toEqual({ before: said(SEEN).before, after: [] });
  });

  it("is said of no component and no line on C3", () => {
    const part = (name: string, o: Partial<ImportObject> = {}): ImportObject => thing("component", name, { parent: "api", ...o });
    const r = both(c3, {
      [SECTION]: run({
        level: "c3",
        objects: [part("orders", { description: "Keeps the card numbers.", evidence: HIDDEN }), part("prices", { description: "Knows the prices.", codePaths: ["api/src/prices"] })],
        relationships: [rel("orders", "prices", "Asks what a card may pay", { evidence: HIDDEN })],
      }),
    });
    expect(r.before).toHaveLength(3);
    expect(r.after).toEqual(["c3:api/src/prices / description = Knows the prices."]);
  });

  it("takes its lines with it, as when an answer is stored", () => {
    const o = (evidence: ImportRelationship["evidence"]) => ({
      c2: run({ objects: [api!, { ...payments!, evidence: HIDDEN }], relationships: [rel("api", "payments", "Sends the card number to", evidence ? { evidence } : {})] }),
    });
    const label = ["c2:line:api>payments / label = Sends the card number to"];
    for (const evidence of [undefined, HIDDEN, SEEN]) expect(both(c2, o(evidence))).toEqual({ before: label, after: [] });
  });

  it("is no other name for a thing, and no line is said to end at one of that name", () => {
    const named = { ...thing("container", "Card vault"), id: "payments", evidence: HIDDEN };
    const runs = { c2: run({ objects: [web!, named], relationships: [rel("web", "payments", "Shows the state of", { evidence: SEEN })] }) };
    expect(both(c2, runs)).toEqual({ before: ["c2:payments / rename / name = Card vault"], after: [] });
    const found = (o: Options): unknown => {
      const inputs = c2(o).inputs();
      return suggest({ base: planInterview(inputs), inputs, kept: { runs, problem: null }, workspace: NOTHING, scan: SCAN }).found;
    };
    expect(found({})).toMatchObject({ c2: [{ id: "bmo:c2:line:web>card-vault" }] });
    expect(found({ intake: (x) => void x.mustNotOpen.push("api/vault/") })).toEqual({});
  });

  it("is a text also when BMO points to a fact of the scan, not to the file it stands in", () => {
    const at = (path: string) => (o: Options) =>
      new Interview([service("payments", 2, { image: "acme/payments" }), setting("HSM_URL", path, 3), files("api/src/a.ts")], { model: modelOf(shop), ...o });
    const said = (...facts: string[]) => ({
      c2: run({ objects: [thing("container", "Payments", { description: "Keeps the card numbers.", evidence: facts.map((fact) => ({ kind: "scan", fact })) })] }),
    });
    const text = ["c2:payments / description = Keeps the card numbers."];
    expect(both(at("api/vault/a.ts"), said("f2"))).toEqual({ before: text, after: [] });
    expect(both(at("api/src/a.ts"), said("f2"))).toEqual({ before: text, after: text });
    expect(both(at("api/vault/a.ts"), said("f2", "f1"))).toEqual({ before: text, after: text });
    // One of an earlier scan says nothing of a path.
    expect(both(at("api/vault/a.ts"), said("f99"))).toEqual({ before: text, after: text });
    expect(both(at("api/vault/a.ts"), said("f2", "f99"))).toEqual({ before: text, after: [] });
  });

  it("is nothing dp finds new either when main has its ID by now for something of another kind", () => {
    const o = { model: modelOf(shop, outside("safe", { name: "Safe" })) };
    const found = (closed: boolean): string[] => {
      const inputs = c2({ ...o, ...(closed ? { intake: (x: Intake) => void x.mustNotOpen.push("api/vault/") } : {}) }).inputs();
      const runs = { c2: run({ objects: [{ ...thing("container", "Card vault"), id: "safe", evidence: HIDDEN }] }) };
      return Object.values(suggest({ base: planInterview(inputs), inputs, kept: { runs, problem: null }, workspace: NOTHING, scan: SCAN }).found).flatMap((l) => l.map((f) => f.id));
    };
    expect(found(false)).toEqual(["bmo:c2:object:card-vault"]);
    expect(found(true)).toEqual([]);
  });

  it("leaves a part whose code is the top of the code folder", () => {
    const top = (o: Options) => new Interview([files("src/a.ts", "src/b.ts")], { model: modelOf(shop), ...o });
    const r = both(top, { c2: run({ objects: [thing("container", "Tea machine", { codePaths: ["."] })] }) });
    expect(r.before).toEqual(["c2:ask:root / one / name = Tea machine"]);
    expect(r.after).toEqual(r.before);
  });
});

describe("an answer whose thing or line left main", () => {
  const [BANK, LINE] = ["bmo:c1:object:bank", "bmo:c1:line:own>bank"];
  const gone: [string, string, (w: Walk) => void][] = [
    ["thing", BANK, (w) => w.edit((ws) => deleteElement(ws, w.element("Bank").id))],
    [
      "line",
      LINE,
      (w) =>
        w.edit((ws) =>
          deleteRelationship(
            ws,
            w
              .elements()
              .flatMap((e) => e.relationships ?? [])
              .find((r) => r.destinationId === w.element("Bank").id)!.id,
          ),
        ),
    ],
  ];

  it.each(gone)("shows and sends nothing of a file that was closed since: a %s", async (_, id, remove) => {
    // The key of the suggestions is made in the settings folder of the account.
    vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
    try {
      const w = new Walk(tmpDir(), { "src/a.ts": "export const a = 1;\n", "vault/pay.ts": "// 1\nexport const bank = 'https://bank.example';\n" }).begin();
      const evidence: ImportEvidence[] = [inFile("src/a.ts", 1), { kind: "file", path: "vault/pay.ts", lines: [2, 2], text: "export const bank" }];
      const file: ImportFile = {
        schemaVersion: 1,
        level: "c1",
        objects: [thing("system", "Shop"), thing("system", "Bank", { external: true, evidence })],
        relationships: [rel("shop", "bank", "Pays with", { evidence })],
      };
      const asked = { task: "import-level", level: "c1", by: "Ann", template: "import-level@4.0.0", backend: "api", model: "a model" } as const;
      keepForCards({ project: w.main, drafts: w.drafts, disk: new DiskCode(w.dir) }, asked, file, [], { values: [], complete: true });
      w.say(BANK, "yes").say(LINE, "yes").bring("c1");
      remove(w);
      const { intake } = readIntake(w.dir);
      const page = async (): Promise<string> => (await client(w.dir).get("/api/import/interview")).text;
      expect(w.card(id).state).toBe("changed");
      expect(await page()).toContain("vault/pay.ts");
      writeIntake(w.dir, { ...intake, mustNotOpen: ["vault/"] });
      expect(w.card(id)).toMatchObject({ state: "changed", saw: [{ path: "src/a.ts" }], answer: { choice: "yes", bmo: { cites: [{ path: "src/a.ts" }] } } });
      expect(await page()).not.toMatch(/vault\/pay|export const bank/);
      // The answer itself is as it was: the path can be opened again.
      expect(w.answer(id)!.bmo!.cites).toHaveLength(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("a thing or a line that is on main", () => {
  const model = modelOf(shop, container("api", ["api"], { name: "API" }), container("payments", [], { name: "Payments" }), { ...line("api", "payments", ""), id: "api-payments" });

  it("keeps what the store keeps: what BMO says of it by its ID", () => {
    const o = (id?: string): Record<string, BmoRunKept> => ({
      c2: run({
        objects: [],
        relationships: [rel("api", "payments", "Sends the card number to", { ...(id ? { id } : {}), evidence: HIDDEN })],
      }),
    });
    const label = ["rel:api-payments~label / label = Sends the card number to"];
    expect(both(c2, o("api-payments"), { model })).toEqual({ before: label, after: label });
    expect(both(c2, o(), { model })).toEqual({ before: label, after: [] });
    // The labels of the lines on main are an answer of their own.
    expect(both(c2, { labels: { ...o("api-payments").c2!, task: "suggest-labels" } }, { model })).toEqual({ before: label, after: label });
    expect(both(c2, { labels: { ...o().c2!, task: "suggest-labels" } }, { model })).toEqual({ before: label, after: [] });
  });

  it("does so for a thing too", () => {
    const o = (id: string) => ({ c1: run({ level: "c1", objects: [{ ...thing("system", "Shop"), id, description: "Keeps the card numbers.", evidence: HIDDEN }] }) });
    const said = ["el:shop~about / description = Keeps the card numbers."];
    const undescribed = { model: modelOf(system("shop", { name: "Shop", description: "" })) };
    expect(both(c1, o("shop"), undescribed)).toEqual({ before: said, after: said });
    expect(both(c1, o("our-shop"), undescribed)).toEqual({ before: said, after: [] });
  });

  it("has the label of an older answer where the newest rests on closed files", () => {
    const newest = run({ relationships: [rel("api", "payments", "Sends the card number to", { evidence: HIDDEN })] }, 5);
    const labels: BmoRunKept = { ...run({ relationships: [rel("api", "payments", "Asks for a payment at", { evidence: SEEN })] }), task: "suggest-labels" };
    const label = (text: string): string[] => [`rel:api-payments~label / label = ${text}`];
    expect(both(c2, { c2: newest, labels }, { model })).toEqual({ before: label("Sends the card number to"), after: label("Asks for a payment at") });
  });
});
