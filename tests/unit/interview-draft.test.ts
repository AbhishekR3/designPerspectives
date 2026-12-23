/** The draft made from the answers of the import interview (COD-17, Wave 15a): what each card and standing question becomes, one name one thing, what is held, who accepted, and that a failed build leaves nothing. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DiskCode } from "../../src/core/codeFiles.js";
import { buildIndex, createElement, createRelationship, elementSummary, relationshipSummary, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import type { Workspace } from "../../src/core/workspace.js";
import { importFileFrom, type InterviewBuild } from "../../src/import/fromInterview.js";
import { buildFromLoaded, InterviewBuildRefused } from "../../src/import/interviewBuild.js";
import { STANDING } from "../../src/import/interviewBank.js";
import { cardIds } from "../../src/import/interviewFamilies.js";
import { TEXTS } from "../../src/import/interviewTexts.js";
import { parseImportFile } from "../../src/import/schema.js";
import { readReview } from "../../src/import/review.js";
import type { InterviewValue, ReviewItem } from "../../src/shared/types.js";
import { applyAll, build, component, facts, loaded, NOW, part, sectionOf, shop, SHOP_CODE, stripe, type Asked, type Shop } from "./interviewDraftFixture.js";

/** The file alone, without a draft. */
function fileOf(s: Shop, section: string, asked: Asked[], o: { builder?: string; own?: { id: string | null; name: string }; others?: Record<string, Asked[]> } = {}): InterviewBuild {
  const container = section.startsWith("c3:") ? { id: section.slice(3), name: section.slice(3) } : undefined;
  const sections = [...Object.entries(o.others ?? {}).map(([id, list]) => sectionOf(id, list)), sectionOf(section, asked, container)];
  const l = loaded(s, sections, [...Object.values(o.others ?? {}).flat(), ...asked], o.own);
  const b = importFileFrom(l.plan!, l.inputs!, section, o.builder ?? "Ann");
  expect(parseImportFile(JSON.stringify(b.file)).errors).toEqual([]);
  return b;
}

const itemsOf = (s: Shop, draftId: string): Record<string, ReviewItem> => readReview(s.main.dir, draftId)!.items;
const importDir = (s: Shop) => path.join(s.dir, "architecture", "import");
/** Every file of the project below `architecture/`, with its bytes. */
const tree = (s: Shop): string[] =>
  fs
    .readdirSync(path.join(s.dir, "architecture"), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => `${path.join(e.parentPath, e.name)}\n${fs.readFileSync(path.join(e.parentPath, e.name), "utf-8")}`)
    .sort();
const refusal = (fn: () => unknown): InterviewBuildRefused => {
  try {
    fn();
  } catch (e) {
    if (e instanceof InterviewBuildRefused) return e;
    throw e;
  }
  throw new Error("The build was not refused.");
};
const element = (ws: Workspace, id: string) => elementSummary(buildIndex(ws), id);
const lines = (ws: Workspace) => [...buildIndex(ws).relationships.values()].map((r) => `${r.sourceId} > ${r.destinationId}: ${r.description}`).sort();

const person = (a: Partial<Asked> = {}): Asked => ({
  id: "c1:person:customers",
  choice: "yes",
  values: { name: "Customer", label: "Order and pay for tea in", description: "" },
  proposal: { base: "Customer", object: { type: "person", name: "Customer", technologies: [], codePaths: [] } },
  ...a,
});
const stripeLine = (a: Partial<Asked> = {}): Asked => ({
  id: "c1:system:Stripe~line",
  choice: "yes",
  values: { label: "Sends payment requests to", way: "out", protocol: "HTTPS" },
  taken: { label: "scan" },
  proposal: { line: { from: "own", to: "card:c1:system:Stripe", technologies: [] } },
  ...a,
});

/** C1 applied: our system with one person and Stripe. */
function withC1(s: Shop = shop()): Shop {
  applyAll(s, build(s, "c1", [stripe(s), person(), stripeLine()]));
  return s;
}
/** C1 and C2 applied: api, worker and a database. */
function withC2(s: Shop = withC1()): Shop {
  const db = part(s, "db", {
    values: { technology: "PostgreSQL", description: "Database" },
    proposal: { base: "db", object: { type: "container", name: "db", archType: "database", technologies: [], codePaths: [] }, evidence: facts(s, (f) => f.name === "db") },
  });
  applyAll(s, build(s, "c2", [part(s, "api"), part(s, "worker"), db]));
  return s;
}

describe("a draft from the C1 answers", () => {
  it("makes our system, what is approved and the lines, all accepted by who answered, with no BMO", () => {
    const s = shop({ intake: (i) => ((i.system.purpose = "Sells tea to people who like tea."), (i.ownership = "Orders team")) });
    s.file.answers["about:purpose"] = { choice: "set", taken: { purpose: "scan" }, by: "Ben", at: NOW };
    const about: Asked[] = [
      { id: "about:purpose", choice: "set", by: "Ben", taken: { purpose: "scan" }, offers: { purpose: [{ text: "Sells tea to people who like tea.", path: "README.md", line: 3 }] } },
    ];
    const r = build(s, "c1", [stripe(s), person(), stripeLine({ values: { label: "Sends payment requests to", way: "both", protocol: "HTTPS", owner: "vendor", contract: "no" } })], { about });
    expect(r).toMatchObject({ section: "c1", title: "Import C1 (interview)", accepted: 6, pending: 0, unchanged: [], held: [] });
    const ws = s.drafts.get(r.draftId).workspace;
    expect(element(ws, "shop")).toMatchObject({ kind: "softwareSystem", name: "Shop", description: "Sells tea to people who like tea.", owner: "Orders team", external: false });
    expect(element(ws, "stripe")).toMatchObject({ kind: "softwareSystem", external: true, description: "Payments service", archType: "cloud" });
    expect(element(ws, "customer")).toMatchObject({ kind: "person", external: false });
    expect(lines(ws)).toEqual(["customer > shop: Order and pay for tea in", "shop > stripe: Sends payment requests to", "stripe > shop: Sends payment requests to"]);
    expect(relationshipSummary(buildIndex(ws).rel("shop--stripe")).technologies).toEqual(["HTTPS"]);

    const items = itemsOf(s, r.draftId);
    expect(Object.values(items).every((x) => x.decision === "accepted" && x.by === "Ann")).toBe(true);
    expect(items["object:shop"]).toMatchObject({ level: "partly", cards: ["about:name", "about:owner", "about:purpose"], answeredBy: ["Ben"] });
    expect(items["object:stripe"]).toMatchObject({ level: "verified", cards: ["c1:system:Stripe"] });
    expect(items["object:stripe"]!.answeredBy).toBeUndefined();
    expect(items["relationship:customer--shop"]).toMatchObject({ level: "verified", typed: ["Order and pay for tea in"] });
    // A label dp proposed says nothing for itself.
    expect(items["relationship:shop--stripe"]).toMatchObject({ level: "unverified" });
    expect(items["relationship:shop--stripe"]!.typed).toBeUndefined();
    // Two lines can have one label, so the list names their ends.
    expect(r.unchecked).toEqual(["Shop → Stripe: Sends payment requests to", "Stripe → Shop: Sends payment requests to"]);
    // What was made is remembered with the draft.
    expect(s.file.drafts).toEqual({ c1: { draftId: r.draftId, at: NOW } });
    expect(s.file.made).toEqual({ "about:name": "shop", "c1:person:customers": "customer", "c1:system:Stripe": "stripe" });
  });

  it("makes the same file from the same answers, byte for byte, whatever the order of the model", () => {
    const s = withC1();
    const cards = [
      part(s, "worker"),
      part(s, "api"),
      { id: "c2:line:api>worker", choice: "yes", values: { label: "Hands orders to" }, proposal: { line: { from: "card:c2:api" as const, to: "card:c2:worker" as const, technologies: [] } } },
    ];
    const l = loaded(s, [sectionOf("c2", cards)], cards);
    const a = importFileFrom(l.plan!, l.inputs!, "c2", "Ann");
    const turned = { ...l.inputs!, model: { elements: [...l.inputs!.model.elements].reverse(), relationships: [...l.inputs!.model.relationships].reverse() } };
    const b = importFileFrom(l.plan!, turned, "c2", "Ann");
    expect(JSON.stringify([b.file, [...b.seeds], b.made])).toBe(JSON.stringify([a.file, [...a.seeds], a.made]));
    expect(a.file.objects.map((o) => o.id)).toEqual(["api", "worker"]);
  });

  it("keeps dp's ID for a service under another name, which stays verified, and names a host by what was typed", () => {
    const s = shop();
    const host: Asked = {
      id: "c1:host:fraud.example.org",
      choice: "system",
      values: { name: "Fraud scoring" },
      proposal: { evidence: [{ kind: "file", path: "api/hooks.ts", lines: [2, 2], text: "fraud.example.org" }] },
    };
    const r = build(s, "c1", [stripe(s, { choice: "rename", values: { name: "Card payments", description: "Payments service" } }), host]);
    const items = itemsOf(s, r.draftId);
    expect(items["object:stripe"]).toMatchObject({ name: "Card payments", level: "verified" });
    // A new name says what to call a thing dp found: it is no statement about it.
    expect(items["object:stripe"]!.typed).toBeUndefined();
    expect(items["object:fraud-scoring"]).toMatchObject({ name: "Fraud scoring", typed: ["Fraud scoring"] });
    // The same answer again after the draft is gone: the same IDs.
    s.drafts.remove(r.draftId);
    const again = build(s, "c1", [stripe(s, { choice: "rename", values: { name: "Payments by card", description: "" } }), host]);
    expect(element(s.drafts.get(again.draftId).workspace, "stripe").name).toBe("Payments by card");
  });

  it("writes who owns the other side only on what it makes", () => {
    const s = shop({ intake: (i) => (i.ownership = "Orders team") });
    const owner = (o: string) => fileOf(s, "c1", [stripe(s), stripeLine({ values: { label: "Sends payment requests to", way: "out", owner: o } })]).file.objects.find((x) => x.id === "stripe")!;
    expect(owner("vendor")).toMatchObject({ external: true });
    expect(owner("vendor").owner).toBeUndefined();
    expect(owner("ours")).toMatchObject({ owner: "Orders team" });
    expect(owner("ours").external).toBeUndefined();
    expect(owner("team").external).toBeUndefined();
    const done = withC1(s);
    const b = fileOf(done, "c1", [stripeLine({ values: { label: "Asks for refunds from", way: "out", owner: "ours" } })], { others: { c2: [stripe(done, { state: "inModel", modelId: "stripe" })] } });
    expect(b.file.objects).toEqual([]);
    expect(b.file.relationships).toMatchObject([{ source: "shop", target: "stripe", description: "Asks for refunds from" }]);
  });

  it("gives a webhook its caller, one that is there or a new one", () => {
    const s = shop();
    const hook = (who: string): Asked => ({
      id: "c1:webhook:/webhooks/stripe",
      choice: "system",
      values: { who, label: "Sends events to" },
      taken: { label: "scan" },
      proposal: { evidence: [{ kind: "file", path: "api/hooks.ts", lines: [1, 1], text: "/webhooks/stripe" }] },
    });
    const known = fileOf(s, "c1", [hook("card:c1:system:Stripe"), stripe(s)]);
    expect(known.file.relationships).toMatchObject([{ source: "stripe", target: "shop", description: "Sends events to" }]);
    const typed = fileOf(s, "c1", [hook("new:Tea growers portal")]);
    expect(typed.file.objects.map((o) => [o.id, o.external])).toEqual([
      ["shop", undefined],
      ["tea-growers-portal", true],
    ]);
    expect(typed.made["c1:webhook:/webhooks/stripe"]).toBe("tea-growers-portal");
    const missing = fileOf(s, "c1", [hook("card:c1:system:Stripe")]);
    expect(missing.held).toEqual([{ card: "c1:webhook:/webhooks/stripe", why: "Stripe is not approved and not in the model." }]);
    expect(missing.file.relationships).toEqual([]);
  });

  it("does not make our system a second time, nor from something outside that has its name", () => {
    const s = withC1();
    expect(fileOf(s, "c1", [person()]).file.objects.filter((o) => o.type === "system")).toEqual([]);
    s.file.made = {};
    const other = fileOf(s, "c1", [person({ values: { name: "Visitor", label: "Look at the tea in" } })], { own: { id: null, name: "Stripe" } });
    expect(other.held).toEqual([
      { card: "about:name", why: "The name “Stripe” is taken here by another kind of thing. Give one of them another name." },
      { card: "c1:person:customers", why: "Stripe is not approved and not in the model." },
    ]);
  });

  it("fills an owner our system has not, from the stored answer, and never writes over one", () => {
    const s = withC1();
    s.intake.ownership = "Orders team";
    s.file.answers["about:owner"] = { choice: "set", by: "Ann", at: NOW };
    const b = fileOf(s, "c1", [person({ id: "c1:person:visitors", values: { name: "Visitor", label: "Look at the tea in" } })]);
    expect(b.file.objects).toContainEqual({ id: "shop", type: "system", name: "Shop", owner: "Orders team" });
    expect(b.replace.size).toBe(0);
    s.main.edit((ws, sc) => updateElement(ws, sc, "shop", { owner: "Someone else" }));
    expect(fileOf(s, "c1", [person({ id: "c1:person:visitors", values: { name: "Visitor", label: "Look at the tea in" } })]).file.objects.map((o) => o.name)).toEqual(["Visitor"]);
  });
});

describe("one name, one thing", () => {
  const outside = (key: string, rows: Record<string, string>[], a: Partial<Asked> = {}): Asked => ({ id: `c1:ask:${key}`, choice: "some", values: { rows }, ...a });

  it("two cards with one name give one object, both cards and both lines", () => {
    const s = shop();
    const b = fileOf(s, "c1", [
      stripe(s, { values: { description: "" } }),
      outside("outside", [{ name: "stripe", what: "The monthly fee report", way: "in", about: "Takes the card payments" }], { by: "Ben" }),
      stripeLine(),
    ]);
    const objects = b.file.objects.filter((o) => o.id !== "shop");
    expect(objects).toMatchObject([{ id: "stripe", name: "Stripe", external: true, description: "Takes the card payments", archType: "cloud" }]);
    expect(b.file.relationships.map((r) => `${r.source} > ${r.target}: ${r.description}`)).toEqual(["shop > stripe: Sends payment requests to", "stripe > shop: The monthly fee report"]);
    expect(b.seeds.get("/objects/1")).toEqual({ cards: ["c1:ask:outside", "c1:system:Stripe"], by: "Ann", answeredBy: ["Ben"], typed: ["stripe, The monthly fee report. Takes the card payments"] });
    expect(b.made).toMatchObject({ "c1:system:Stripe": "stripe", "c1:ask:outside#stripe": "stripe" });
    expect(b.held).toEqual([]);
  });

  it("a row with the name of something on main is that thing: it fills what is empty and writes over nothing", () => {
    const s = withC1();
    const b = fileOf(s, "c1", [outside("company", [{ name: "STRIPE", what: "Refunds", way: "out", about: "Another description" }])]);
    expect(b.file.objects).toEqual([{ id: "stripe", type: "system", name: "Stripe", evidence: [{ kind: "user", note: "STRIPE, Refunds. Another description" }] }]);
    expect(b.replace.size).toBe(0);
    s.main.edit((ws, sc) => updateElement(ws, sc, "stripe", { description: "" }));
    s.file.drafts.c1!.at = "2026-12-22T09:00:00.000Z"; // the row was answered after that draft
    expect(fileOf(s, "c1", [outside("company", [{ name: "STRIPE", what: "Refunds", way: "out", about: "Another description" }])]).file.objects[0]).toMatchObject({
      description: "Another description",
    });
  });

  it("a name that another kind of thing has is held with its line, and people and systems share one list", () => {
    const s = shop();
    const b = fileOf(s, "c1", [stripe(s), outside("support", [{ name: "Stripe", what: "Answers calls in" }])]);
    expect(b.held).toEqual([{ card: "c1:ask:support", why: "The name “Stripe” is taken here by another kind of thing. Give one of them another name." }]);
    expect(b.file.relationships).toEqual([]);
  });

  it("tells names in another alphabet apart, which all have one slug", () => {
    const s = shop();
    const rows = [
      { name: "Банк", what: "Payments", way: "out" },
      { name: "Почта", what: "Letters", way: "out" },
    ];
    const b = fileOf(s, "c1", [outside("outside", rows)]);
    expect(b.file.objects.map((o) => [o.id, o.name])).toEqual([
      ["element", "Банк"],
      ["element-2", "Почта"],
      ["shop", "Shop"],
    ]);
    applyAll(s, build(s, "c1", [outside("outside", rows)]));
    const again = fileOf(s, "c1", [outside("outside", rows)]);
    expect(again.file.objects.map((o) => [o.id, o.name])).toEqual([
      ["element", "Банк"],
      ["element-2", "Почта"],
    ]);
  });

  it("one line per source, target and label; none between a thing and itself or what it is in", () => {
    const s = withC2();
    const calls = (rows: Record<string, string>[], a: Partial<Asked> = {}): Asked => ({ id: "c2:ask:calls", choice: "some", values: { rows }, ...a });
    const b = fileOf(s, "c2", [
      { id: "c2:line:api>worker", choice: "yes", values: { label: "Hands orders to" }, by: "Ben", proposal: { line: { from: "el:api", to: "el:worker", technologies: ["HTTP"] } } },
      calls([
        { from: "el:api", to: "el:worker", what: "Hands orders to" },
        { from: "el:api", to: "el:api", what: "Its own queue" },
      ]),
    ]);
    expect(b.file.relationships).toMatchObject([{ source: "api", target: "worker", description: "Hands orders to", technologies: ["HTTP"] }]);
    expect(b.seeds.get("/relationships/0")!.cards).toEqual(["c2:ask:calls", "c2:line:api>worker"]);
    expect(b.held).toEqual([{ card: "c2:ask:calls", why: "There can be no line between api and api: they are the same, or one is inside the other." }]);
    // The page refuses this one before it is saved.
    s.main.edit((ws) => void createElement(ws, { kind: "softwareSystem", name: "Bank", external: true }));
    const two = fileOf(s, "c2", [calls([{ from: "el:stripe", to: "el:bank", what: "Pays for" }])]);
    expect(two.held).toEqual([{ card: "c2:ask:calls", why: "Stripe and Bank are both outside the system: say which part one of them talks to." }]);
    expect(two.file.relationships).toEqual([]);
    // A technology main has on that line stays.
    applyAll(
      s,
      build(s, "c2", [
        calls([{ from: "el:api", to: "el:worker", what: "Hands orders to" }]),
        { id: "c2:line:api>db", choice: "yes", values: { label: "" }, proposal: { line: { from: "el:api", to: "el:db", technologies: [] } } },
      ]),
    );
    expect(lines(s.main.workspace)).toContain("api > worker: Hands orders to");
  });
});

describe("a draft from the C2 and C3 answers", () => {
  it("makes containers in our system, with folders, technology and provider, and turns a line round", () => {
    const s = withC1();
    const db = part(s, "db", {
      values: { technology: "PostgreSQL", description: "Database", provider: "Acme cloud" },
      proposal: { base: "db", object: { type: "container", name: "db", archType: "database", technologies: [], codePaths: [] } },
    });
    const line: Asked = {
      id: "c2:line:api>worker",
      choice: "turn",
      values: { label: "Reports finished orders to" },
      proposal: { line: { from: "card:c2:api", to: "card:c2:worker", technologies: [] }, evidence: [{ kind: "file", path: "docker-compose.yml", lines: [5, 5], text: "db" }] },
    };
    const r = build(s, "c2", [part(s, "api"), part(s, "worker"), db, line]);
    const ws = s.drafts.get(r.draftId).workspace;
    expect(element(ws, "api")).toMatchObject({ kind: "container", parentId: "shop", technologies: ["TypeScript"], codePaths: ["api"] });
    expect(element(ws, "db")).toMatchObject({ archType: "database", technologies: ["PostgreSQL", "Acme cloud"], codePaths: [] });
    expect(lines(ws)).toContain("worker > api: Reports finished orders to");
    expect(itemsOf(s, r.draftId)["object:api"]!.level).toBe("verified");
  });

  it("adds a folder to another part, and an owner from CODEOWNERS replaces main's once", () => {
    const s = withC2();
    s.main.edit((ws, sc) => updateElement(ws, sc, "api", { owner: "Nobody" }));
    const owner: Asked = {
      id: "c2:api~owner",
      choice: "yes",
      proposal: { on: "el:api", owner: "@shop/orders-team", now: { owner: "Nobody" }, evidence: [{ kind: "file", path: "CODEOWNERS", text: "@shop/orders-team" }] },
    };
    const others = { c1: [] as Asked[] };
    const inModel = part(s, "api", { state: "inModel", modelId: "api" });
    const folder: Asked = {
      id: "c2:folder:worker",
      choice: "part",
      values: { which: "el:api" },
      proposal: { base: "worker", object: { type: "container", name: "worker", technologies: [], codePaths: ["worker"] } },
    };
    const b = fileOf(s, "c2", [inModel, folder, owner], { others });
    expect(b.file.objects).toEqual([
      {
        id: "api",
        type: "container",
        name: "api",
        parent: "shop",
        owner: "@shop/orders-team",
        codePaths: ["api", "worker"],
        evidence: [{ kind: "file", path: "CODEOWNERS", text: "@shop/orders-team" }],
      },
    ]);
    expect([...b.replace].map(([id, f]) => [id, [...f].sort()])).toEqual([["api", ["codePaths", "owner"]]]);
    applyAll(s, build(s, "c2", [inModel, folder, owner]));
    expect(element(s.main.workspace, "api")).toMatchObject({ owner: "@shop/orders-team", codePaths: ["api", "worker"] });
    // A person changes the owner afterwards: the answer has had its turn, and is not written over it.
    s.main.edit((ws, sc) => updateElement(ws, sc, "api", { owner: "Platform team" }));
    const late = refusal(() => build(s, "c2", [inModel, folder, owner]));
    expect([late.status, late.message]).toEqual([422, TEXTS.nothingNew]);
    expect(element(s.main.workspace, "api").owner).toBe("Platform team");
  });

  it("cites no file for an owner a person gave instead", () => {
    const s = withC2();
    const b = fileOf(s, "c2", [
      {
        id: "el:worker~owner",
        choice: "other",
        values: { owner: "The night shift team" },
        proposal: { on: "el:worker", owner: "@shop/orders-team", evidence: [{ kind: "file", path: "CODEOWNERS", text: "@shop/orders-team" }] },
      },
    ]);
    expect(b.file.objects[0]).toMatchObject({ id: "worker", owner: "The night shift team", evidence: [{ kind: "user", note: "The night shift team" }] });
  });

  it("writes a description, a technology, a label and key code on what is there, each cited by where it stands", () => {
    const s = withC2();
    const about: Asked = {
      id: "el:api~about",
      choice: "set",
      values: { description: "Takes the orders of the shop." },
      taken: { description: "scan" },
      offers: { description: [{ text: "Takes the orders of the shop.", path: "api/package.json", line: 1 }] },
      proposal: { on: "el:api" },
    };
    s.main.edit((ws) => void (buildIndex(ws).rel("shop--stripe").description = ""));
    const label: Asked = { id: "rel:shop--stripe~label", choice: "set", values: { label: "Charges cards through" } };
    const b = fileOf(s, "c2", [about, label]);
    expect(b.file.objects).toEqual([
      {
        id: "api",
        type: "container",
        name: "api",
        parent: "shop",
        description: "Takes the orders of the shop.",
        evidence: [{ kind: "file", path: "api/package.json", text: "Takes the orders of the shop." }],
      },
    ]);
    expect(b.file.relationships).toMatchObject([{ id: "shop--stripe", source: "shop", target: "stripe", description: "Charges cards through" }]);
    expect([...b.replace.keys()].sort()).toEqual(["api", "shop--stripe"]);
    const r = build(s, "c2", [about, label]);
    expect(itemsOf(s, r.draftId)["object:api"]!.checks).toContainEqual({ rule: "text-found", ok: true, path: "api/package.json", line: 1, note: expect.any(String) });
    expect(relationshipSummary(buildIndex(s.drafts.get(r.draftId).workspace).rel("shop--stripe")).description).toBe("Charges cards through");
  });

  it("makes components with their folders, gives one folder to another, and starts and ends their lines", () => {
    const s = withC2();
    const line: Asked = {
      id: "c3:line:api/orders>api/billing",
      choice: "yes",
      values: { label: "Calls" },
      proposal: { line: { from: "card:c3:api/orders", to: "card:c3:api/billing", technologies: [] }, evidence: [{ kind: "file", path: "api/orders/index.ts", lines: [1, 1], text: "billing" }] },
    };
    const files: Asked = { id: "c3:api/billing~files", choice: "set", values: { code: [{ path: "api/billing/pay.ts", name: "pay" }] }, proposal: { on: "card:c3:api/billing" } };
    const r = build(s, "c3:api", [component(s, "api/orders", "api"), component(s, "api/billing", "api"), line, files]);
    expect(r.title).toBe("Import C3 api (interview)");
    const ws = s.drafts.get(r.draftId).workspace;
    expect(element(ws, "billing")).toMatchObject({ name: "Billing", parentId: "api", codePaths: ["api/billing"], keyCode: [{ path: "api/billing/pay.ts", name: "pay" }] });
    expect(itemsOf(s, r.draftId)["relationship:orders--billing"]).toMatchObject({ level: "verified", decision: "accepted" });
    // Key code is its own evidence: the file, and the name in it.
    expect(fileOf(s, "c3:api", [component(s, "api/billing", "api"), files]).file.objects[0]!.evidence).toContainEqual({ kind: "file", path: "api/billing/pay.ts", text: "pay" });

    const merged = fileOf(s, "c3:api", [component(s, "api/orders", "api"), component(s, "api/billing", "api", { choice: "part", values: { which: "card:c3:api/orders" } })]);
    expect(merged.file.objects).toMatchObject([{ id: "orders", codePaths: ["api/orders", "api/billing"] }]);
    expect(merged.seeds.get("/objects/0")!.cards).toEqual(["c3:api/billing", "c3:api/orders"]);
  });

  it("names a component by its ticked file, with its folder behind it where two files are called the same", () => {
    const s = withC2();
    const tick = (...yes: string[]): Asked => ({ id: "c3:ask:api:files", choice: "some", values: { files: { yes, no: [] } } });
    const b = fileOf(s, "c3:api", [tick("api/billing/util.ts", "api/orders/util.ts", "api/hooks.ts")]);
    expect(b.file.objects.map((o) => [o.id, o.name, o.codePaths])).toEqual([
      ["hooks", "hooks", ["api/hooks.ts"]],
      ["util-billing", "util (billing)", ["api/billing/util.ts"]],
      ["util-orders", "util (orders)", ["api/orders/util.ts"]],
    ]);
    expect(b.file.objects[0]!.evidence).toEqual([{ kind: "file", path: "api/hooks.ts" }]);
    // Its ending says what it is written in, as the scan would; that of a folder is asked about.
    expect(b.file.objects[0]!.technologies).toEqual(["TypeScript"]);
    const row = (path: string): Asked => ({ id: "c3:ask:api:missing", choice: "some", values: { rows: [{ name: "Hooks", path }] } });
    expect(fileOf(s, "c3:api", [row("api/hooks.ts")]).file.objects[0]!.technologies).toEqual(["TypeScript"]);
    expect(fileOf(s, "c3:api", [row("api/orders")]).file.objects[0]!.technologies).toBeUndefined();
    // One that is on main stays that one, although a second file now has its name.
    applyAll(s, build(s, "c3:api", [tick("api/billing/util.ts")]));
    expect(element(s.main.workspace, "util").codePaths).toEqual(["api/billing/util.ts"]);
    const next = fileOf(s, "c3:api", [tick("api/billing/util.ts", "api/orders/util.ts")]);
    expect(next.file.objects.map((o) => o.id)).toEqual(["util", "util-orders"]);
  });

  it("makes one component of several folders, or one per feature", () => {
    const s = withC2();
    const layers = (a: Partial<Asked>): Asked => ({
      id: "c3:layers:api",
      choice: "one",
      proposal: {
        object: { type: "component", name: "", technologies: [], codePaths: ["api/billing", "api/orders"] },
        evidence: facts(s, (f) => f.kind === "component-dir" && f.path.startsWith("api/")),
      },
      ...a,
    });
    expect(fileOf(s, "c3:api", [layers({ values: { name: "Shop core", description: "" } })]).file.objects).toMatchObject([{ id: "shop-core", codePaths: ["api/billing", "api/orders"] }]);
    const feature = fileOf(s, "c3:api", [
      layers({
        choice: "feature",
        values: {
          rows: [
            { name: "Paying", paths: "api/billing/, api/orders/util.ts", about: "Takes the money" },
            { name: "Ordering", paths: "api/orders/index.ts" },
          ],
        },
      }),
    ]);
    expect(feature.file.objects.map((o) => [o.id, o.codePaths, o.description])).toEqual([
      ["ordering", ["api/orders/index.ts"], undefined],
      ["paying", ["api/billing", "api/orders/util.ts"], "Takes the money"],
    ]);
    const ask: Asked = { id: "c3:ask:api:layers", choice: "some", values: { name: "Core", folders: { yes: ["card:c3:api/orders", "card:c3:api/billing"], no: [] } } };
    expect(fileOf(s, "c3:api", [ask]).file.objects).toMatchObject([{ id: "core", codePaths: ["api/billing", "api/orders"] }]);
  });

  it("knows a program with no build file by the name of its folder", () => {
    const s = withC1();
    const root = (choice: string, values: Record<string, InterviewValue>): Asked => ({
      id: "c2:ask:root",
      choice,
      values,
      proposal: { base: "tea-shop", object: { type: "container", name: "Shop", technologies: ["TypeScript"], codePaths: ["."] } },
    });
    expect(fileOf(s, "c2", [root("one", { name: "Shop program", technology: "TypeScript, Node.js", description: "" })]).file.objects).toMatchObject([
      { id: "tea-shop", name: "Shop program", technologies: ["TypeScript", "Node.js"], codePaths: ["."] },
    ]);
    expect(fileOf(s, "c2", [root("library", { name: "Shop", technology: "", description: "" })]).file.objects).toMatchObject([{ id: "tea-shop", archType: "box" }]);
    const several = fileOf(s, "c2", [
      root("several", {
        rows: [
          { name: "Orders", path: "api", technology: "Node.js" },
          { name: "Night run", path: "worker/run.ts" },
        ],
      }),
    ]);
    expect(several.file.objects.map((o) => [o.id, o.codePaths])).toEqual([
      ["night-run", ["worker/run.ts"]],
      ["orders", ["api"]],
    ]);
    expect(several.made).toEqual({ "c2:ask:root#night-run": "night-run", "c2:ask:root#orders": "orders" });
  });

  it("holds a line with an end nobody approved, or without a label, and says so", () => {
    const s = withC1();
    const line = (id: string, to: `card:${string}`, label: string): Asked => ({ id, choice: "yes", values: { label }, proposal: { line: { from: "card:c2:api", to, technologies: [] } } });
    const r = build(s, "c2", [
      part(s, "api"),
      part(s, "worker"),
      part(s, "db", { state: "open" }),
      line("c2:line:api>db", "card:c2:db", "Reads from"),
      line("c2:line:api>worker", "card:c2:worker", ""),
    ]);
    expect(r.held).toEqual([
      { card: "c2:line:api>db", why: "db is not approved and not in the model." },
      { card: "c2:line:api>worker", why: TEXTS.noLabel },
    ]);
    expect(lines(s.drafts.get(r.draftId).workspace).filter((x) => x.startsWith("api"))).toEqual([]);
  });
});

describe("the standing questions", () => {
  const NAMED = ["name", "what", "about", "technology"];
  /** An answer to a standing question: every column that must be filled, and with `full` all of them. */
  function answerTo(level: "c1" | "c2" | "c3", key: string, full: boolean): Asked {
    const q = STANDING[level].find((x) => x.key === key)!;
    const choice = q.choices.find((c) => c.writes.length)!;
    const pick = (fill: string | undefined): string => (fill === "containers" || fill === "ends" ? "el:api" : fill === "components" ? "el:orders" : fill === "stores" ? "el:db" : "el:stripe");
    const values: Record<string, InterviewValue> = {};
    for (const f of choice.fields ?? []) {
      if (f.kind === "rows")
        values[f.key] = [1, 2].map((n) =>
          Object.fromEntries(
            f.columns.flatMap((c): [string, string][] => {
              if (!c.required && !full) return [];
              if (c.key === "to") return [["to", c.fill === "ends" ? "el:worker" : c.fill === "components" ? "el:billing" : pick(c.fill)]];
              if (c.fill) return [[c.key, pick(c.fill)]];
              if (c.options) return [[c.key, c.options[n % c.options.length]!.id]];
              if (c.key === "path") return [["path", n === 1 ? "api/hooks.ts" : "api/billing/pay.ts"]];
              return NAMED.includes(c.key) ? [[c.key, `${key} ${c.key} ${n}`]] : [];
            }),
          ),
        );
      else if (f.kind === "ticks") values[f.key] = { yes: f.fill === "files" ? ["api/hooks.ts", "api/orders/util.ts"] : ["card:c3:api/extra"], no: [] };
      else if (f.kind === "keyCode") values[f.key] = [{ path: "api/hooks.ts" }];
      else values[f.key] = `${key} thing`;
    }
    return { id: cardIds.standing(level, key, "api"), choice: choice.key, values };
  }

  for (const full of [false, true])
    it(`every question becomes a draft without an error, with the optional columns ${full ? "full" : "empty"}`, () => {
      const s = withC2(withC1(shop({ code: { ...SHOP_CODE, "api/extra/index.ts": "export const x = 1;\n" } })));
      applyAll(s, build(s, "c3:api", [component(s, "api/orders", "api"), component(s, "api/billing", "api")]));
      for (const level of ["c1", "c2", "c3"] as const)
        for (const q of STANDING[level]) {
          const r = build(s, level === "c3" ? "c3:api" : level, [answerTo(level, q.key, full)]);
          expect([q.key, r.held]).toEqual([q.key, []]);
          expect([q.key, r.report.created.length + r.report.updated.length > 0]).toEqual([q.key, true]);
          expect([q.key, r.pending]).toEqual([q.key, 0]);
          s.drafts.remove(r.draftId);
        }
    });

  it("gives each kind of thing its direction and its label", () => {
    const s = withC2();
    const rows = (id: string, list: Record<string, string>[]): Asked => ({ id, choice: "some", values: { rows: list } });
    const said = (section: string, a: Asked) => fileOf(s, section, [a]).file.relationships.map((r) => `${r.source} > ${r.target}: ${r.description}`);
    expect(said("c1", rows("c1:ask:files", [{ name: "Tax office", what: "The yearly report", way: "both" }]))).toEqual([
      "shop > tax-office: The yearly report",
      "tax-office > shop: The yearly report",
    ]);
    expect(said("c1", { id: "c1:ask:login", choice: "some", values: { name: "Login service" } })).toEqual(["shop > login-service: Signs users in with"]);
    expect(
      said(
        "c2",
        rows("c2:ask:stores", [
          { name: "Order queue", kind: "queue", by: "el:api" },
          { name: "Cold store", kind: "storage" },
        ]),
      ),
    ).toEqual(["api > order-queue: Sends messages through"]);
    expect(said("c2", rows("c2:ask:readers", [{ name: "Sales report", by: "el:db" }]))).toEqual(["sales-report > db: Reads the results of"]);
    expect(
      said(
        "c3:api",
        rows("c3:ask:api:reads", [
          { name: "orders.csv", kind: "storage", way: "in" },
          { name: "Tax office", kind: "system", way: "both" },
        ]),
      ),
    ).toEqual(["api > orders-csv: Reads from", "api > tax-office: Reads from and writes to"]);
    const reads = fileOf(s, "c3:api", [
      rows("c3:ask:api:reads", [
        { name: "orders.csv", kind: "storage", way: "in" },
        { name: "Tax office", kind: "system", way: "both" },
      ]),
    ]);
    // What a place is says what it does, until somebody says more; another system is left to a person.
    expect(reads.file.objects).toMatchObject([
      { id: "tax-office", type: "system", external: true },
      { id: "orders-csv", type: "container", parent: "shop", archType: "storage", description: "File or folder" },
    ]);
    expect(reads.file.objects[0]!.description).toBeUndefined();
    expect(fileOf(s, "c2", [rows("c2:ask:copies", [{ name: "Backup", by: "el:db" }])]).file.objects[0]).toMatchObject({ description: "Holds a copy of the data" });
    expect(fileOf(s, "c2", [rows("c2:ask:tools", [{ name: "Night script", by: "el:db" }])]).held).toEqual([{ card: "c2:ask:tools", why: TEXTS.noLabel }]);
  });

  it("adds a framework and a place to start to what the container has", () => {
    const s = withC2();
    s.main.edit((ws, sc) => updateElement(ws, sc, "api", { keyCode: [{ path: "api/hooks.ts" }] }));
    const b = fileOf(s, "c3:api", [
      { id: "c3:ask:api:framework", choice: "some", values: { technology: "typescript, Express" } },
      { id: "c3:ask:api:start", choice: "some", values: { code: [{ path: "api/hooks.ts" }, { path: "api/orders/index.ts", name: "placeOrder", line: 2 }] } },
    ]);
    expect(b.file.objects).toMatchObject([{ id: "api", technologies: ["TypeScript", "Express"], keyCode: [{ path: "api/hooks.ts" }, { path: "api/orders/index.ts", name: "placeOrder", line: 2 }] }]);
    expect([...b.replace.get("api")!].sort()).toEqual(["keyCode", "technologies"]);
  });
});

describe("building", () => {
  it("keeps an item of Approve all that dp cannot check for a person, and accepts one it can", () => {
    const s = shop();
    const r = build(s, "c1", [stripe(s, { all: true }), stripeLine({ all: true })]);
    const items = itemsOf(s, r.draftId);
    expect(items["object:stripe"]).toMatchObject({ level: "verified", decision: "accepted" });
    expect(items["relationship:shop--stripe"]).toMatchObject({ level: "unverified", decision: "pending" });
    expect(items["relationship:shop--stripe"]!.by).toBeUndefined();
    expect(r).toMatchObject({ pending: 1, unchecked: ["Shop"] });
  });

  it("accepts a typed line between components that the imports do not show, and says that dp could not check it", () => {
    const s = withC2();
    applyAll(s, build(s, "c3:api", [component(s, "api/orders", "api"), component(s, "api/billing", "api")]));
    const r = build(s, "c3:api", [{ id: "c3:ask:api:wiring", choice: "some", values: { rows: [{ from: "el:billing", to: "el:orders", what: "Tells it that the money came" }] } }]);
    expect(itemsOf(s, r.draftId)["relationship:billing--orders"]).toMatchObject({ level: "unverified", decision: "accepted", by: "Ann" });
    expect(r.unchecked).toHaveLength(1);
  });

  it("says of a part and a store what main says of the container and that store, when nobody typed it", () => {
    const s = withC2();
    applyAll(s, build(s, "c3:api", [component(s, "api/orders", "api")]));
    const row = (what?: string): Asked => ({ id: "c3:ask:api:data", choice: "some", values: { rows: [{ from: "el:orders", to: "el:db", ...(what ? { what } : {}) }] } });
    const label = (a: Asked) => fileOf(s, "c3:api", [a]).file.relationships.map((r) => r.description);
    expect(label(row())).toEqual(["Reads from and writes to"]);
    s.main.edit((ws) => createRelationship(ws, { sourceId: "api", destinationId: "db", description: "Looks up teas in" }));
    expect(label(row())).toEqual(["Looks up teas in"]);
    expect(label(row("Books orders in"))).toEqual(["Books orders in"]);
    // Once it is drawn, other words for the container's own line are no second line to its part.
    applyAll(s, build(s, "c3:api", [row()]));
    s.main.edit((ws) => updateRelationship(ws, "api--db", { description: "Keeps teas in" }));
    expect(label(row())).toEqual(["Looks up teas in"]);
  });

  it("says of a caller and a part what main says of that caller and the container", () => {
    const s = withC2();
    applyAll(s, build(s, "c3:api", [component(s, "api/orders", "api")]));
    const row = (what?: string): Asked => ({ id: "c3:ask:api:entry", choice: "some", values: { rows: [{ from: "el:worker", to: "el:orders", ...(what ? { what } : {}) }] } });
    const label = (a: Asked) => fileOf(s, "c3:api", [a]).file.relationships.map((r) => `${r.source} > ${r.target}: ${r.description}`);
    expect(label(row())).toEqual(["worker > orders: Calls"]);
    s.main.edit((ws) => void createRelationship(ws, { sourceId: "worker", destinationId: "api", description: "Uses" }));
    expect(label(row())).toEqual(["worker > orders: Calls"]);
    s.main.edit((ws) => void createRelationship(ws, { sourceId: "worker", destinationId: "api", description: "Hands finished orders to" }));
    expect(label(row())).toEqual(["worker > orders: Hands finished orders to"]);
    expect(label(row("Reports to"))).toEqual(["worker > orders: Reports to"]);
  });

  it("records who builds and who answered", () => {
    const s = shop();
    const r = build(s, "c1", [stripe(s, { by: "Cara" }), person({ by: "Ben" })], { opts: { by: "Dora", author: "Dora" } });
    const items = itemsOf(s, r.draftId);
    expect(items["object:stripe"]).toMatchObject({ by: "Dora", answeredBy: ["Cara"] });
    expect(items["object:customer"]).toMatchObject({ by: "Dora", answeredBy: ["Ben"] });
    expect(s.drafts.info(r.draftId)).toMatchObject({ author: "Dora", created: "2026-12-23" });
  });

  it("is refused while the section's draft is open, and not for one that was discarded", () => {
    const s = shop();
    const first = build(s, "c1", [stripe(s)]);
    const e = refusal(() => build(s, "c1", [stripe(s)]));
    expect([e.status, e.body]).toEqual([409, { draftId: first.draftId, title: "Import C1 (interview)" }]);
    expect(e.message).toContain("“Import C1 (interview)”");
    s.drafts.remove(first.draftId);
    expect(build(s, "c1", [stripe(s)]).title).toBe("Import C1 (interview)");
    // A draft with the same title that is not ours does not stand in the way.
    const other = shop();
    other.drafts.create("Import C1 (interview)");
    expect(build(other, "c1", [stripe(other)]).title).toBe("Import C1 (interview) (2)");
  });

  it("says why nothing is built", () => {
    const s = shop();
    const why = (section: string, change: (l: ReturnType<typeof loaded>) => void = () => {}, asked: Asked[] = [stripe(s)]) => {
      const l = loaded(s, [sectionOf("c1", asked), sectionOf("c2", [])], asked);
      change(l);
      return refusal(() => buildFromLoaded(s.drafts, new DiskCode(s.dir), l, { section, by: "Ann", now: NOW })).message;
    };
    expect(why("about")).toBe(TEXTS.aboutHasNoDraft);
    expect(why("c9")).toBe(TEXTS.noSuchCard);
    expect(why("c2")).toBe(TEXTS.nothingReady);
    expect(why("c1", (l) => (l.plan = null))).toBe(TEXTS.noScan);
    expect(why("c1", (l) => (l.problem = "interview.json cannot be read."))).toBe("interview.json cannot be read.");
    expect(why("c1", (l) => (l.plan!.sections[0]!.blocked = TEXTS.nameFirst))).toBe(TEXTS.nameFirst);
    expect(why("c2", (l) => Object.assign(l.plan!.sections[1]!, { state: "waiting", waiting: "Apply the C1 draft first." }))).toBe("Apply the C1 draft first.");
    // Everything that was answered is held: the reasons come with the refusal.
    const held = withC1();
    const l = loaded(
      held,
      [sectionOf("c2", [{ id: "c2:line:api>db", choice: "yes", values: { label: "Reads" }, proposal: { line: { from: "card:c2:api", to: "card:c2:db", technologies: [] } } }])],
      [{ id: "c2:line:api>db", choice: "yes", proposal: { line: { from: "card:c2:api", to: "card:c2:db", technologies: [] } } }],
    );
    expect(refusal(() => buildFromLoaded(held.drafts, new DiskCode(held.dir), l, { section: "c2", by: "Ann", now: NOW })).body).toEqual({
      held: [{ card: "c2:line:api>db", why: "api is not approved and not in the model." }],
    });
    expect(s.drafts.list()).toEqual([]);
  });

  it("refuses answers the model has already, and names the cards that changed nothing", () => {
    const s = withC1();
    const company: Asked = { id: "c1:ask:company", choice: "some", values: { rows: [{ name: "Stripe", what: "Sends payment requests to", way: "out" }] } };
    const e = refusal(() => build(s, "c1", [company]));
    expect([e.status, e.message]).toEqual([422, TEXTS.nothingNew]);
    expect(s.drafts.list()).toEqual([]);
    const r = build(s, "c1", [company, person({ id: "c1:person:staff", values: { name: "Staff", label: "Look up orders in" } })]);
    expect(r.unchanged).toEqual(["c1:ask:company"]);
  });

  it("gives an import error the card it comes from", () => {
    const s = withC1();
    const before = tree(s);
    const e = refusal(() => build(s, "c2", [part(s, "api", { proposal: { base: "api", object: { type: "container", name: "api", technologies: [], codePaths: ["not/there"] } } })]));
    expect(e.status).toBe(422);
    expect(e.body.errors).toEqual([{ pointer: "/objects/0/codePaths/0", message: expect.stringContaining("does not exist"), card: "c2:api" }]);
    expect(tree(s)).toEqual(before);
  });

  it("leaves no draft, ledger, review or import file when writing the answers fails at the end", () => {
    const s = shop();
    fs.mkdirSync(importDir(s), { recursive: true });
    const before = tree(s);
    // It became unreadable after the answers were read: nobody writes over it, and the draft goes too.
    fs.writeFileSync(path.join(importDir(s), "interview.json"), "{ not json");
    expect(refusal(() => build(s, "c1", [stripe(s), person()])).message).toContain("cannot be read");
    fs.rmSync(path.join(importDir(s), "interview.json"));
    expect(tree(s).filter((x) => !/import\/(interview\.json|\.gitignore)\n/.test(x))).toEqual(before);
    expect(s.drafts.list()).toEqual([]);
  });
});
