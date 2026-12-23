/** What BMO said from files that were closed since stays off dp's own cards too (COD-17, Wave 15b): texts, labels, directions and ticks, on C1, C2 and C3; what is on main keeps what the store keeps. */

import { describe, expect, it } from "vitest";
import type { BmoRunKept } from "../../src/assistant/interviewBmo.js";
import { suggest } from "../../src/assistant/interviewSuggest.js";
import { toWorkspace } from "../../src/core/workspace.js";
import { planInterview } from "../../src/import/interview.js";
import type { Intake } from "../../src/import/intake.js";
import type { ImportEvidence, ImportFile, ImportObject, ImportRelationship, InterviewSuggestion } from "../../src/shared/types.js";
import { at, container, files, folders, imports, Interview, line, link, modelOf, outside, person, service, startedPackage, system, ticks, uses, type Options } from "./interviewPlanFixture.js";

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
    const stripe = thing("system", "Stripe", { external: true, description: "Keeps the card numbers.", evidence: HIDDEN });
    const r = both(c1, {
      c1: run({
        level: "c1",
        objects: [thing("system", "Shop"), stripe],
        relationships: [rel("stripe", "shop", "Sends the card number to", { evidence: HIDDEN }), rel("shop", "stripe", "Charges cards with", { evidence: SEEN })],
      }),
    });
    expect(r.before.filter((x) => x.startsWith("c1:system:Stripe"))).toEqual([
      "c1:system:Stripe / description = Keeps the card numbers.",
      "c1:system:Stripe~line / label = Charges cards with",
      "c1:system:Stripe~line / way = [both]",
    ]);
    expect(r.after.filter((x) => x.startsWith("c1:system:Stripe"))).toEqual(["c1:system:Stripe~line / label = Charges cards with"]);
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

  it("takes a line with it that says nothing of where it comes from", () => {
    const o = (evidence: ImportRelationship["evidence"]) => ({
      c2: run({ objects: [api!, { ...payments!, evidence: HIDDEN }], relationships: [rel("api", "payments", "Sends the card number to", evidence ? { evidence } : {})] }),
    });
    const label = ["c2:line:api>payments / label = Sends the card number to"];
    expect(both(c2, o(undefined))).toEqual({ before: label, after: [] });
    expect(both(c2, o(SEEN))).toEqual({ before: label, after: label });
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
