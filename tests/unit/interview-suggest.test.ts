/** What BMO's kept answers say to the cards of the guided import (COD-17, Wave 15b, `suggest`): each thing and each line of an answer finds the card that asks about it, waits for one, or is something only BMO found; and nothing of dp's changes with it. */

import { describe, expect, it } from "vitest";
import { FOUND_MAX, suggest, type Suggested } from "../../src/assistant/interviewSuggest.js";
import type { BmoRunKept } from "../../src/assistant/interviewBmo.js";
import { toWorkspace } from "../../src/core/workspace.js";
import { planInterview, type InterviewInputs, type InterviewObject } from "../../src/import/interview.js";
import type { Intake } from "../../src/import/intake.js";
import type { ImportFile, ImportObject, ImportRelationship, InterviewAnswer, InterviewSuggestion } from "../../src/shared/types.js";
import {
  at,
  component,
  container,
  dockerfile,
  files,
  folders,
  host,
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
  unknown,
  uses,
  webhook,
  workload,
  type Options,
} from "./interviewPlanFixture.js";

const SCAN = "a".repeat(40);
const NOTHING = toWorkspace({ name: "Shop", model: {}, views: {} });

type Said = Partial<Omit<ImportFile, "schemaVersion">>;
const file = (o: Said): ImportFile => ({ schemaVersion: 1, level: "c2", objects: [], relationships: [], ...o });
const run = (o: Said, more: Partial<BmoRunKept> = {}): BmoRunKept => ({
  at: at(1),
  by: "Ann",
  task: "import-level",
  template: "import-level@2.0.0",
  backend: "api",
  model: "a model",
  scan: SCAN,
  file: file(o),
  ...more,
});
const from = (inputs: InterviewInputs, runs: Record<string, BmoRunKept>): Suggested => suggest({ base: planInterview(inputs), inputs, kept: { runs, problem: null }, workspace: NOTHING, scan: SCAN });
/** One answer about one section. */
const asked = (i: Interview, section: string, o: Said): Suggested => from(i.inputs(), { [section]: run(o) });

const thing = (type: ImportObject["type"], name: string, o: Partial<ImportObject> = {}): ImportObject => ({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), type, name, ...o });
const sys = (name: string, o: Partial<ImportObject> = {}): ImportObject => thing("system", name, { external: true, ...o });
const part = (name: string, o: Partial<ImportObject> = {}): ImportObject => thing("container", name, o);
const rel = (source: string, target: string, description = "Asks for prices", o: Partial<ImportRelationship> = {}): ImportRelationship => ({ source, target, description, ...o });
const scanFact = (fact: string) => ({ kind: "scan", fact }) as const;
const inFile = (path: string, first?: number, last = first) => ({ kind: "file", path, ...(first === undefined ? {} : { lines: [first, last!] as [number, number] }) }) as const;

/** "card / choice / field = value", with "?" for what BMO is not sure of. */
const told = (s: InterviewSuggestion): string => {
  const value = s.value === undefined ? "" : ` = ${typeof s.value === "string" ? s.value : "tick" in s.value ? `[${s.value.tick}]` : s.value.map((k) => `${k.path}#${k.name ?? ""}`).join(" ")}`;
  return `${[s.card, s.choice, s.field].filter((x) => x !== undefined).join(" / ")}${value}${s.unsure ? " ?" : ""}`;
};
const all = (r: Suggested): string[] => r.bmo.suggestions.map(told);
const found = (r: Suggested): string[] => Object.values(r.found).flatMap((list) => list.map((f) => f.id));
const notes = (r: Suggested): string[] => r.bmo.notes.map((n) => `${n.section}: ${n.text}`);
const nothing = { suggestions: [], found: [], notes: [] };
const outcome = (r: Suggested) => ({ suggestions: all(r), found: found(r), notes: notes(r) });

// ---------------------------------------------------------------- C1

const c1 = (o: Options = {}): Interview =>
  new Interview(
    [
      uses("Stripe", "package.json", 5),
      uses("Redis", "package.json", 7),
      host("api.acme.example", "src/a.ts", 2),
      setting("LEDGER_URL", "src/b.ts", 3),
      webhook("/hooks/deploy", "src/hooks.ts", 3),
      unknown("package.json", "acme-crm"),
    ],
    o,
  ).users("customers");

describe("C1: people and systems", () => {
  it("gives our own system its name and what it is for", () => {
    const i = c1({ intake: (x: Intake) => void (x.system.name = "") });
    const r = asked(i, "c1", { objects: [thing("system", "Tea shop", { description: "Sells tea online." }), sys("Stripe")] });
    expect(all(r)).toEqual(["about:name / name = Tea shop", "about:purpose / purpose = Sells tea online."]);
    expect(found(r)).toEqual([]);
  });

  it("knows our own system by its name when the answer has several that are not outside", () => {
    const r = asked(c1(), "c1", { objects: [thing("system", "shop", { description: "Sells tea." }), thing("system", "Warehouse")] });
    expect(all(r)).toEqual(["about:purpose / purpose = Sells tea."]);
    expect(found(r)).toEqual(["bmo:c1:object:warehouse"]);
  });

  it("asks nothing about our own system that the model has, and gives a description it has not", () => {
    const has = c1({ model: modelOf(system("shop", { name: "Shop" })) });
    const own = { objects: [thing("system", "Tea shop", { id: "shop", description: "Sells tea." })] };
    expect(outcome(asked(has, "c1", own))).toEqual(nothing);
    const empty = c1({ model: modelOf(system("shop", { name: "Shop", description: "" })) });
    expect(all(asked(empty, "c1", own))).toEqual(["el:shop~about / description = Sells tea."]);
  });

  it("finds a card by the name of the thing, by the ID, or by the facts of the scan it names", () => {
    const r = asked(c1(), "c1", {
      objects: [
        sys("STRIPE", { id: "payments", description: "Takes the card payments." }),
        sys("Acme parts", { evidence: [scanFact("f3")] }),
        sys("The ledger", { evidence: [scanFact("f4"), scanFact("f999")] }),
        thing("person", "customer", { description: "Buys tea." }),
      ],
    });
    expect(all(r)).toEqual([
      "c1:system:Stripe / description = Takes the card payments.",
      "c1:host:api.acme.example / system / name = Acme parts",
      "c1:var:LEDGER_URL / system / name = The ledger",
      "c1:person:customers / description = Buys tea.",
    ]);
    expect(found(r)).toEqual([]);
  });

  it("finds a setting or a host by the lines BMO points to, and not by a long piece of the file or by lines of two", () => {
    const at = (name: string, first: number, last = first, path = "src/b.ts") => outcome(asked(c1(), "c1", { objects: [sys(name, { evidence: [inFile(path, first, last)] })] }));
    expect(at("The ledger", 3)).toEqual({ ...nothing, suggestions: ["c1:var:LEDGER_URL / system / name = The ledger"] });
    expect(at("Acme parts", 1, 4, "src/a.ts")).toEqual({ ...nothing, suggestions: ["c1:host:api.acme.example / system / name = Acme parts"] });
    expect(at("The bank", 1, 90)).toEqual({ ...nothing, found: ["bmo:c1:object:the-bank"] });
    expect(at("The bank", 4)).toEqual({ ...nothing, found: ["bmo:c1:object:the-bank"] });
    // Stripe stands in line 5 of that file and Redis in line 7.
    expect(at("The bank", 4, 8, "package.json")).toEqual({ ...nothing, found: ["bmo:c1:object:the-bank"] });
  });

  it("takes facts of two systems for neither, and a card that has its thing for no other", () => {
    const r = asked(c1(), "c1", {
      objects: [sys("Stripe"), sys("Card reader", { evidence: [scanFact("f1")] }), sys("Cloud", { evidence: [scanFact("f1"), scanFact("f3")] })],
    });
    expect(all(r)).toEqual([]);
    expect(found(r)).toEqual(["bmo:c1:object:card-reader", "bmo:c1:object:cloud"]);
  });

  it("suggests another name under the choice that takes one", () => {
    const r = asked(c1(), "c1", { objects: [sys("Stripe Payments", { evidence: [scanFact("f1")], confidence: "low" })] });
    expect(all(r)).toEqual(["c1:system:Stripe / rename / name = Stripe Payments ?"]);
  });

  it("puts both directions, the label and how into the one card of a line", () => {
    const objects = [thing("system", "Shop"), sys("Stripe")];
    const out = rel("shop", "stripe", "Asks for payments", { technologies: ["HTTPS", "JSON"] });
    expect(all(asked(c1(), "c1", { objects, relationships: [out] }))).toEqual(["c1:system:Stripe~line / label = Asks for payments", "c1:system:Stripe~line / protocol = HTTPS, JSON"]);
    const back = rel("stripe", "shop", "Reports payments");
    expect(all(asked(c1(), "c1", { objects, relationships: [back] }))).toEqual(["c1:system:Stripe~line / label = Reports payments", "c1:system:Stripe~line / way = [in]"]);
    expect(all(asked(c1(), "c1", { objects, relationships: [back, out] }))).toEqual([
      "c1:system:Stripe~line / label = Asks for payments",
      "c1:system:Stripe~line / way = [both]",
      "c1:system:Stripe~line / protocol = HTTPS, JSON",
    ]);
  });

  it("puts what a person does with it on their card, and what they get into a line of its own", () => {
    const objects = [thing("system", "Shop"), thing("person", "Customer")];
    const r = asked(c1(), "c1", { objects, relationships: [rel("customer", "shop", "Orders tea"), rel("shop", "customer", "Sends the receipt to")] });
    expect(all(r)).toEqual(["c1:person:customers / label = Orders tea"]);
    expect(r.found.c1).toEqual([
      { id: "bmo:c1:line:own>customer", bmo: { kind: "line", from: "own", to: "card:c1:person:customers" }, values: { label: "Sends the receipt to" }, ends: { from: "Shop", to: "customers" } },
    ]);
  });

  it("holds back in silence what waits for another answer: a host, a setting and a package that are no thing yet", () => {
    const objects = [thing("system", "Shop"), sys("Acme", { evidence: [scanFact("f3")] }), sys("Ledger", { evidence: [scanFact("f4")] }), sys("Acme CRM", { description: "Knows the customers." })];
    const relationships = [rel("shop", "acme"), rel("ledger", "shop"), rel("shop", "acme-crm")];
    const i = c1();
    const before = asked(i, "c1", { objects, relationships });
    expect(outcome(before)).toEqual({ ...nothing, suggestions: ["c1:host:api.acme.example / system / name = Acme", "c1:var:LEDGER_URL / system / name = Ledger"] });
    // Answered, each has its line and its description.
    i.say("c1:host:api.acme.example", "system", { name: "Acme" }).say("c1:deps:.", "some", { items: ticks(["npm:acme-crm"]) });
    const after = asked(i, "c1", { objects, relationships });
    expect(all(after)).toContain("c1:host:api.acme.example~line / label = Asks for prices");
    expect(all(after)).toContain("c1:dep:npm:acme-crm / system / name = Acme CRM");
    expect(found(after)).toEqual([]);
  });

  it("does not bring back what is on the ignore list or was answered no, nor its lines", () => {
    const objects = [thing("system", "Shop"), sys("Stripe", { description: "Takes payments." })];
    const relationships = [rel("shop", "stripe")];
    const ignored = c1({ inputs: { ignore: ["c1:system:Stripe"] } });
    expect(outcome(asked(ignored, "c1", { objects, relationships }))).toEqual(nothing);
    expect(outcome(asked(ignored, "c1", { objects: [sys("Payments", { evidence: [scanFact("f1")] })] }))).toEqual(nothing);
    const no = asked(c1().say("c1:system:Stripe", "no"), "c1", { objects, relationships });
    expect(outcome(no)).toEqual({ ...nothing, suggestions: ["c1:system:Stripe / description = Takes payments."] });
  });

  it("gives the caller of an address: the one it names, the one BMO points to, else the only one", () => {
    const i = new Interview([uses("Stripe", "package.json"), uses("Slack", "package.json", 2), webhook("/hooks/stripe", "src/hooks.ts", 3), webhook("/hooks/events", "src/hooks.ts", 30)]);
    const objects = [thing("system", "Shop"), sys("Stripe"), sys("Slack")];
    const r = asked(i, "c1", { objects, relationships: [rel("stripe", "shop", "Reports payments"), rel("slack", "shop", "Sends commands", { evidence: [inFile("src/hooks.ts", 28, 34)] })] });
    // Stripe is picked there already: only the words are new.
    expect(all(r)).toEqual([
      "c1:webhook:/hooks/stripe / system / label = Reports payments",
      "c1:webhook:/hooks/events / system / who = [card:c1:system:Slack]",
      "c1:webhook:/hooks/events / system / label = Sends commands",
    ]);
    const only = new Interview([webhook("/hooks/deploy", "src/hooks.ts", 3)], { model: modelOf(system("shop", { name: "Shop" }), outside("github", { name: "GitHub" })) });
    expect(all(asked(only, "c1", { relationships: [rel("github", "shop", "Sends pushes")] }))).toEqual([
      "c1:webhook:/hooks/deploy / system / who = [el:github]",
      "c1:webhook:/hooks/deploy / system / label = Sends pushes",
    ]);
  });

  it("makes no new line of one that a row of a person has: `c1:callers`", () => {
    const i = c1().users("customers", "systems");
    const said: Said = { objects: [thing("system", "Shop"), sys("ERP")], relationships: [rel("erp", "shop", "Asks for orders"), rel("shop", "erp", "Sends invoices")] };
    expect(found(asked(i, "c1", said))).toEqual(["bmo:c1:object:erp", "bmo:c1:line:erp>own", "bmo:c1:line:own>erp"]);
    i.say("c1:callers", "some", { rows: [{ name: "erp", what: "Asks for orders" }] });
    const r = asked(i, "c1", said);
    expect(r.found.c1).toMatchObject([{ id: "bmo:c1:line:own>erp", bmo: { to: "card:c1:callers#erp" } }]);
  });

  it("counts a line between two outside systems, which dp does not draw", () => {
    const r = asked(c1(), "c1", { objects: [sys("Stripe"), sys("Bank")], relationships: [rel("stripe", "bank")] });
    expect(found(r)).toEqual(["bmo:c1:object:bank"]);
    expect(notes(r)).toEqual(["c1: 1 of BMO's suggestions is about something dp does not ask about now."]);
  });
});

// ---------------------------------------------------------------- C2

const shop = system("shop", { name: "Shop" });
/** Two services with a line between them, a database, a folder that belongs to nothing, a person and an outside system on main. */
const c2 = (o: Options = {}): Interview =>
  new Interview(
    [
      service("web", 2, { folder: "web" }),
      service("api", 6, { folder: "api" }),
      service("db", 10, { image: "postgres" }),
      link("web", "api", 3),
      dockerfile("web", "web/Dockerfile"),
      dockerfile("api", "api/Dockerfile"),
      files("web/src/a.ts", "api/src/a.ts", "tools/run.ts", "tools/b.ts"),
    ],
    {
      model: modelOf(
        shop,
        person("customer", { name: "Customer" }),
        outside("mailer", { name: "Mailer" }),
        line("customer", "shop", "Orders tea"),
        line("shop", "mailer", "Sends letters with"),
        line("mailer", "shop", "Reports what bounced"),
      ),
      ...o,
    },
  );
const web = part("Web", { codePaths: ["web"] });
const api = part("API", { codePaths: ["api"] });

describe("C2: the parts", () => {
  it("finds the candidate of the scan and gives its card what BMO says", () => {
    const r = asked(c2(), "c2", {
      objects: [
        part("Web shop", { codePaths: ["web"], description: "Shows the tea.", technologies: ["React", "TypeScript"] }),
        part("PostgreSQL", { evidence: [inFile("compose.yml", 10)], confidence: "low" }),
      ],
    });
    expect(all(r)).toEqual(
      expect.arrayContaining(["c2:web / description = Shows the tea.", "c2:web / technology = React, TypeScript", "c2:web / rename / name = Web shop", "c2:db / rename / name = PostgreSQL ?"]),
    );
    expect(found(r)).toEqual([]);
    expect(notes(r)).toEqual([]);
  });

  it("does not say again what the card proposes, what it is called, or what was answered, whatever the spaces and letter case", () => {
    const i = c2();
    const before = asked(i, "c2", { objects: [part("WEB", { codePaths: ["web"], description: "  shows   the tea " })] });
    expect(all(before)).toEqual(["c2:web / description = shows   the tea"]);
    i.say("c2:web", "rename", { name: "Web shop", description: "Shows the tea" });
    expect(all(asked(i, "c2", { objects: [part("web  shop", { codePaths: ["web"], description: "shows the tea" })] }))).toEqual([]);
  });

  it("does not suggest what the field cannot take: too long, something that looks like a secret, or a label that says nothing", () => {
    const r = asked(c2(), "c2", {
      objects: [api, part("Web", { description: "x".repeat(501), technologies: ["postgres://admin:hunter2hunter2@db.internal/shop"] })],
      relationships: [rel("web", "api", "uses")],
    });
    expect(c2().ids("c2")).toContain("c2:line:web>api");
    expect(outcome(r)).toEqual(nothing);
  });

  it("says nothing on a card whose thing is in the model", () => {
    const i = c2({ model: modelOf(shop, container("web", ["web"], { name: "Web" })) });
    const r = asked(i, "c2", { objects: [part("Web", { codePaths: ["web", "tools"], description: "Another text.", technologies: ["Vue"] })] });
    expect(outcome(r)).toEqual(nothing);
  });

  it("does not guess which of several candidates a thing is", () => {
    const i = new Interview([service("redis-a", 2, { image: "redis" }), service("redis-b", 6, { image: "redis" })], { model: modelOf(shop) });
    const r = asked(i, "c2", { objects: [part("Cache", { evidence: [inFile("compose.yml", 2), inFile("compose.yml", 6)] })] });
    expect(all(r)).toEqual([]);
    expect(notes(r)).toEqual([]);
    expect(found(r)).toEqual(["bmo:c2:object:cache"]);
  });

  it("gives a card what it was given before the part next to it came to the model under another name", () => {
    const at = (...parts: InterviewObject[]) =>
      new Interview([service("web", 2, { folder: "web" }), service("cache", 6, { image: "redis" }), service("db", 10, { image: "postgres" })], { model: modelOf(shop, ...parts) });
    const said = {
      objects: [
        web,
        part("Order store", { evidence: [inFile("compose.yml", 2), inFile("compose.yml", 10)] }),
        part("Quick memory", { evidence: [inFile("compose.yml", 6), inFile("compose.yml", 10)] }),
      ],
    };
    const name = ["c2:db / rename / name = Order store"];
    expect(all(asked(at(), "c2", said))).toEqual(name);
    expect(all(asked(at(container("cache", [], { name: "Fast store" })), "c2", said))).toEqual(name);
  });

  it("keeps apart a part of the model that BMO names by its ID and another one in the same folder", () => {
    const i = c2({ model: modelOf(shop, container("backend", ["api"], { name: "Backend" })) });
    const r = asked(i, "c2", { objects: [part("Price worker", { codePaths: ["api"] }), part("Backend", { codePaths: ["api"] })] });
    expect(outcome(r)).toEqual({ ...nothing, found: ["bmo:c2:object:price-worker"] });
  });

  it("takes a Dockerfile in the folder of a service for that service, as dp does, until a person says that they are two", () => {
    const i = new Interview(
      [service("api", 2, { folder: "code/api" }), service("db", 6, { image: "postgres" }), link("api", "db", 3), dockerfile("code-api", "code/api/Dockerfile"), files("code/api/a.ts")],
      {
        model: modelOf(shop),
      },
    );
    const said = {
      objects: [part("Tea API", { codePaths: ["code/api"], description: "Has the prices.", evidence: [inFile("compose.yml", 2)] }), part("Db", { evidence: [inFile("compose.yml", 6)] })],
      relationships: [rel("tea-api", "db", "Keeps the prices in")],
    };
    const ofTheService = ["c2:api / description = Has the prices.", "c2:api / rename / name = Tea API", "c2:line:api>db / label = Keeps the prices in"];
    expect(outcome(asked(i, "c2", said))).toEqual({ ...nothing, suggestions: ofTheService });
    expect(i.card("c2:code-api").choices[0]!.key).toBe("same");
    i.say("c2:code-api", "same", { which: "card:c2:api" });
    expect(outcome(asked(i, "c2", said))).toEqual({ ...nothing, suggestions: ofTheService });
    i.say("c2:code-api", "yes");
    expect(all(asked(i, "c2", said))).toContain("c2:code-api~about / description = Has the prices.");
  });

  it("knows a folder that belongs to nothing, and the code dp knows no program of", () => {
    const tools = asked(c2(), "c2", { objects: [part("Nightly tools", { codePaths: ["tools"], description: "Cleans up." })] });
    expect(all(tools)).toEqual(["c2:folder:tools / own / name = Nightly tools", "c2:folder:tools / own / description = Cleans up."]);
    const root = new Interview([files("src/a.ts", "src/b.ts")], { model: modelOf(shop) });
    const r = asked(root, "c2", { objects: [part("Tea machine", { codePaths: ["."], technologies: ["C"] })] });
    expect(all(r)).toEqual(["c2:ask:root / one / name = Tea machine", "c2:ask:root / one / technology = C"]);
  });

  it("puts a description where dp asks for it once the part is approved without one, and the files stay with the part", () => {
    const i = c2();
    const said = { objects: [{ ...api, description: "Answers the shop.", technologies: ["Go"], codePaths: ["api", "tools"] }] };
    const files = [{ card: "c2:api", paths: ["tools"] }];
    expect(all(asked(i, "c2", said))).toEqual(["c2:api / technology = Go", "c2:api / description = Answers the shop."]);
    i.say("c2:api", "yes");
    expect(i.ids("c2")).toContain("c2:api~about");
    const r = asked(i, "c2", said);
    expect(all(r).sort()).toEqual(["c2:api / technology = Go", "c2:api~about / description = Answers the shop."]);
    expect(r.bmo.also).toEqual(files);
  });

  it("holds back in silence the services of one build that nobody has told apart yet", () => {
    const i = new Interview([service("web", 2, { folder: "." }), service("worker", 6, { folder: "." })], { model: modelOf(shop) });
    expect(i.ids("c2")).toContain("c2:shared:.");
    const said = { objects: [part("Web"), part("Worker", { description: "Sends the letters." })], relationships: [rel("web", "worker")] };
    expect(outcome(asked(i, "c2", said))).toEqual(nothing);
    i.say("c2:shared:.", "each");
    expect(all(asked(i, "c2", said))).toEqual(["c2:worker / description = Sends the letters."]);
  });

  it("knows a job that shares image and folder with a service by the workload it points to, whatever BMO calls it", () => {
    const runs = [dockerfile("booking", "booking/Dockerfile"), workload("booking", "k8s/booking.yaml", "kind=Deployment", "ferry/booking")];
    const i = new Interview([...runs, workload("nightly-refunds", "k8s/refunds.yaml", "kind=CronJob", "ferry/booking")], { model: modelOf(shop) });
    const shared = i.ids("c2").find((id) => id.startsWith("c2:shared:"))!;
    const job = part("Refund job", { codePaths: ["booking"], description: "Pays refunds at night.", evidence: [inFile("k8s/refunds.yaml", 4)] });
    const said = { objects: [part("Booking", { codePaths: ["booking"] }), job] };
    // Nobody has said yet whether the two are one part.
    expect(outcome(asked(i, "c2", said))).toEqual(nothing);
    const r = asked(i.say(shared, "each"), "c2", said);
    expect(all(r)).toEqual(["c2:nightly-refunds / description = Pays refunds at night.", "c2:nightly-refunds / rename / name = Refund job"]);
    expect(found(r)).toEqual([]);
  });

  it("tells a service and its job in one folder apart by what each points to, when BMO calls both otherwise, whichever stands first", () => {
    const composed = [service("web", 2, { folder: "app" }), service("celery", 6, { folder: "app" }), dockerfile("app", "app/Dockerfile")];
    const image = [service("booking", 2, { folder: "booking", image: "acme/booking" }), service("nightly-refunds", 7, { image: "acme/booking" }), dockerfile("booking", "booking/Dockerfile")];
    // The last one: what a job with nothing beside it is. A folder with a card of its own is that service's.
    for (const [pieces, folder, first, second, alone] of [
      [composed, "app", "web", "celery", "celery"],
      [image, "booking", "booking", "nightly-refunds", "booking"],
    ] as const) {
      const i = new Interview(pieces, { model: modelOf(shop) });
      i.say(
        i.ids("c2").find((id) => id.startsWith("c2:shared:"))!,
        "each",
      );
      const at = first === "web" ? [2, 6] : [2, 7];
      const front = part("Front end", { codePaths: [folder], evidence: [inFile("compose.yml", at[0])] });
      const jobs = part("Background jobs", { codePaths: [folder], evidence: [inFile("compose.yml", at[1])] });
      for (const objects of [
        [front, jobs],
        [jobs, front],
      ]) {
        const r = asked(i, "c2", { objects });
        expect(all(r).filter((x) => x.includes("name"))).toEqual(expect.arrayContaining([`c2:${first} / rename / name = Front end`, `c2:${second} / rename / name = Background jobs`]));
        expect(found(r)).toEqual([]);
      }
      expect(all(asked(i, "c2", { objects: [jobs] }))).toEqual([`c2:${alone} / rename / name = Background jobs`]);
    }
  });

  it("takes the one that points to the service for the service, also behind one that points to nothing", () => {
    const i = new Interview([service("booking", 2, { folder: "booking" }), service("nightly", 6, { folder: "booking" }), dockerfile("booking", "booking/Dockerfile")], { model: modelOf(shop) }).say(
      "c2:shared:booking",
      "each",
    );
    const front = part("Front end", { codePaths: ["booking"], evidence: [inFile("compose.yml", 2)] });
    const silent = part("Background jobs", { codePaths: ["booking"] });
    for (const objects of [
      [front, silent],
      [silent, front],
    ])
      expect(all(asked(i, "c2", { objects }))).toContain("c2:booking / rename / name = Front end");
  });

  it("knows a service and its job by their names, though what each points to is the other", () => {
    const i = new Interview([service("web", 2, { folder: "app" }), service("celery", 6, { folder: "app" })], { model: modelOf(shop) });
    i.say("c2:shared:app", "each");
    const web = part("Web", { codePaths: ["app"], description: "Serves the pages.", evidence: [inFile("compose.yml", 6)] });
    const celery = part("Celery", { codePaths: ["app"], description: "Runs what takes long.", evidence: [inFile("compose.yml", 2)] });
    for (const objects of [
      [web, celery],
      [celery, web],
    ])
      expect(all(asked(i, "c2", { objects })).sort()).toEqual(["c2:celery / description = Runs what takes long.", "c2:web / description = Serves the pages."]);
    // Also with another thing beside it, and no job in the answer.
    expect(all(asked(i, "c2", { objects: [web, part("Tea tools", { codePaths: ["app"] })] }))).toEqual(["c2:web / description = Serves the pages."]);
  });

  it("does not bring back a part a person rejected or left out, nor its lines", () => {
    const said = { objects: [web, api], relationships: [rel("web", "api")] };
    expect(found(asked(c2().say("c2:api", "library"), "c2", said))).toEqual([]);
    const ignored = asked(c2({ inputs: { ignore: ["c2:api"] } }), "c2", said);
    expect(outcome(ignored)).toEqual(nothing);
  });

  it("gives a line its label, and turns it when BMO has it the other way only", () => {
    const objects = [web, api];
    expect(all(asked(c2(), "c2", { objects, relationships: [rel("web", "api", "Asks for the tea list")] }))).toEqual(["c2:line:web>api / label = Asks for the tea list"]);
    const turned = asked(c2(), "c2", { objects, relationships: [rel("api", "web", "Pushes prices to")] });
    expect(all(turned)).toEqual(["c2:line:web>api / turn", "c2:line:web>api / turn / label = Pushes prices to"]);
    expect(found(turned)).toEqual([]);
    const both = asked(c2(), "c2", { objects, relationships: [rel("api", "web", "Pushes prices to"), rel("web", "api", "Asks for the tea list")] });
    expect(all(both)).toEqual(["c2:line:web>api / label = Asks for the tea list"]);
    expect(found(both)).toEqual(["bmo:c2:line:api>web"]);
  });

  it("asks once for each direction where a person turned the line round and BMO has both", () => {
    const i = c2().say("c2:line:web>api", "turn", { label: "Sends prices to" });
    const r = asked(i, "c2", { objects: [web, api], relationships: [rel("api", "web", "Pushes prices to"), rel("web", "api", "Asks for the tea list")] });
    // Theirs is the line from api to web now, so the other one is the one more.
    expect(all(r).filter((x) => x.includes("label"))).toEqual(["c2:line:web>api / turn / label = Pushes prices to"]);
    expect(found(r)).toEqual(["bmo:c2:line:web>api"]);
  });

  it("reads a line through a queue as two", () => {
    const i = new Interview([service("web", 2, { folder: "web" }), service("api", 6, { folder: "api" }), service("mq", 10, { image: "rabbitmq" }), link("web", "mq", 3), link("api", "mq", 7)], {
      model: modelOf(shop),
    });
    const r = asked(i, "c2", {
      objects: [part("Web"), part("API"), part("Mq")],
      relationships: [rel("web", "api", "Puts orders into", { via: "mq", viaDescription: "Hands orders to" })],
    });
    expect(all(r)).toEqual(["c2:line:web>mq / label = Puts orders into", "c2:line:api>mq / turn", "c2:line:api>mq / turn / label = Hands orders to"]);
  });

  it("ticks the parts a person uses (`c2:uses`)", () => {
    const i = c2().say("c2:web", "yes").say("c2:api", "yes");
    const ticked = ["c2:uses:customer / parts / parts = [card:c2:api]", "c2:uses:customer / parts / parts = [card:c2:web]"];
    const r = asked(i, "c2", { objects: [web, api], relationships: [rel("customer", "web", "Orders tea in"), rel("customer", "api", "Orders tea in")] });
    expect(all(r)).toEqual([...ticked, "c2:uses:customer / parts / label = Orders tea in"]);
    expect(found(r)).toEqual([]);
    // The card has one label for all of its parts, so what is said of one of them alone is not put there.
    expect(all(asked(i, "c2", { objects: [web, api], relationships: [rel("customer", "web", "Orders tea in"), rel("customer", "api", "Asks for prices")] }))).toEqual(ticked);
    i.say("c2:uses:customer", "parts", { parts: ticks(["card:c2:web"], ["card:c2:api"]), label: "Orders tea in" });
    expect(all(asked(i, "c2", { objects: [web], relationships: [rel("customer", "web", "Orders tea in")] }))).toEqual([]);
  });

  it("ticks the parts that talk to an outside system, and says what comes back (`c2:touch`)", () => {
    const i = c2().say("c2:web", "yes").say("c2:api", "yes");
    const r = asked(i, "c2", { objects: [web, api], relationships: [rel("api", "mailer", "Sends receipts with"), rel("mailer", "api", "Reports what came back")] });
    expect(all(r)).toEqual(["c2:touch:mailer / parts / parts = [card:c2:api]", "c2:touch:mailer / parts / label = Sends receipts with", "c2:touch:mailer / parts / back = Reports what came back"]);
    expect(found(r)).toEqual([]);
  });

  it("puts what a system sends back on the card that asks for it, though another card has the line to it (`c2:touch`, one way)", () => {
    const i = new Interview([service("web", 2, { folder: "web" }), service("api", 6, { folder: "api" }), uses("Stripe", "api/package.json", 9), files("web/src/a.ts", "api/src/a.ts")], {
      model: modelOf(shop, outside("stripe", { name: "Stripe" }), line("shop", "stripe", "Sends payments to"), line("stripe", "shop", "Reports each payment to")),
    })
      .say("c2:web", "yes")
      .say("c2:api", "yes");
    expect(i.ids("c2")).toEqual(expect.arrayContaining(["c2:line:api>system:Stripe", "c2:touch:stripe"]));
    const back = rel("stripe", "api", "Tells the result to");
    const ticked = ["c2:touch:stripe / parts / parts = [card:c2:api]", "c2:touch:stripe / parts / label = Tells the result to"];
    // Neither a line of its own nor the other line turned round, with and without that one in the answer.
    expect(outcome(asked(i, "c2", { objects: [api], relationships: [back] }))).toEqual({ ...nothing, suggestions: ticked });
    expect(outcome(asked(i, "c2", { objects: [api], relationships: [rel("api", "stripe", "Charges cards with"), back] }))).toEqual({
      ...nothing,
      suggestions: ["c2:line:api>system:Stripe / label = Charges cards with", ...ticked],
    });
  });

  it("makes a line of its own of one that only a row could hold, unless a person has it in one (`calls`, `by`)", () => {
    const i = c2().say("c2:web", "yes").say("c2:api", "yes").say("c2:db", "yes");
    const said = { objects: [web, api, part("Db"), part("Files")], relationships: [rel("api", "db", "Keeps orders in"), rel("api", "files", "Puts receipts into")] };
    expect(found(asked(i, "c2", said))).toEqual(["bmo:c2:object:files", "bmo:c2:line:api>db", "bmo:c2:line:api>files"]);
    const row: InterviewAnswer = { choice: "some", values: { rows: [{ from: "card:c2:api", to: "card:c2:db", what: "Keeps orders in" }] }, by: "Ann", at: at(9) };
    i.answers = { ...i.answers, "c2:ask:calls": row };
    expect(found(asked(i, "c2", said))).toEqual(["bmo:c2:object:files", "bmo:c2:line:api>files"]);
    // What a person typed in a row is the thing itself, with the line of its `by` column.
    i.answers = { ...i.answers, "c2:ask:stores": { choice: "some", values: { rows: [{ name: "files", kind: "storage", by: "card:c2:api" }] }, by: "Ann", at: at(10) } };
    expect(found(asked(i, "c2", said))).toEqual([]);
  });

  it("makes nothing new of what the model has, whatever its name looks like and whether or not dp asks about it (F2)", () => {
    const i = c2({
      model: modelOf(
        shop,
        container("web", ["web"], { name: "Web shop" }),
        container("api", ["api"], { name: "API" }),
        container("jobs", [], { name: "Night jobs" }),
        line("api", "web", "Pushes prices to"),
      ),
    });
    const said = { objects: [part("night-jobs", { id: "nightly", description: "Runs at night." }), web, api], relationships: [rel("api", "web", "Tells prices to"), rel("api", "nightly", "Starts")] };
    const r = asked(i, "c2", said);
    expect(found(r)).toEqual(["bmo:c2:line:api>jobs"]);
    expect(notes(r)).toEqual([]);
  });

  it("gives a line of the model that has no label the one BMO gives it", () => {
    const i = c2({ model: modelOf(shop, container("web", ["web"]), container("api", ["api"]), line("web", "api", "")) });
    const r = asked(i, "c2", { relationships: [rel("web", "api", "Asks for the tea list")] });
    expect(all(r)).toEqual(["rel:web-api~label / label = Asks for the tea list"]);
  });

  it("puts a line between two things of the model on the card that asks about it, and never makes a second one of it", () => {
    const i = c2({ model: modelOf(shop, container("web", ["web"], { name: "Web" }), container("api", ["api"], { name: "API", description: "" })) });
    expect(i.ids("c2")).toEqual(expect.arrayContaining(["c2:line:web>api", "c2:api~about"]));
    const lines = [rel("web", "api", "Asks for the tea list")];
    const text = ["c2:line:web>api / label = Asks for the tea list"];
    // By their IDs alone, and with the two in the answer.
    expect(outcome(asked(i, "c2", { relationships: lines }))).toEqual({ ...nothing, suggestions: text });
    const r = asked(i, "c2", { objects: [web, { ...api, description: "Has the prices." }], relationships: lines });
    expect(outcome(r)).toEqual({ ...nothing, suggestions: [...text, "c2:api~about / description = Has the prices."] });
  });

  it("names a thing of the model by its ID in a new line, though its candidate has a card", () => {
    const i = c2({ model: modelOf(shop, container("web", ["web"], { name: "Web" }), container("api", ["api"], { name: "API" })) });
    const r = asked(i, "c2", { objects: [web, api, part("Search")], relationships: [rel("web", "search", "Looks up tea in")] });
    expect(r.found.c2).toMatchObject([{ bmo: { kind: "object" } }, { id: "bmo:c2:line:web>search", bmo: { from: "el:web", to: "card:bmo:c2:object:search" }, ends: { from: "Web", to: "Search" } }]);
  });

  it("knows what a person typed in a row and the model has by now, and the lines at it", () => {
    const stores: InterviewAnswer = { choice: "some", values: { rows: [{ name: "Files", kind: "storage" }] }, by: "Ann", at: at(9) };
    const i = c2({
      model: modelOf(shop, container("api", ["api"], { name: "API" }), container("files", [], { name: "Files" }), line("api", "files", "Puts receipts into")),
      answers: { "c2:ask:stores": stores },
      made: { "c2:ask:stores#files": "files" },
    });
    expect(outcome(asked(i, "c2", { objects: [api, part("Files", { id: "blob" })], relationships: [rel("api", "blob", "Keeps receipts in")] }))).toEqual(nothing);
  });

  it("does not ask again about a line somebody answered while an end of it was only BMO's, once the model has that end under another ID", () => {
    const answers: Record<string, InterviewAnswer> = {
      "bmo:c2:object:search": { choice: "yes", values: { name: "Search" }, by: "Ann", at: at(8), bmo: { kind: "object", type: "container", name: "Search" } },
      "bmo:c2:line:web>search": { choice: "no", by: "Ann", at: at(9), bmo: { kind: "line", from: "card:c2:web", to: "card:bmo:c2:object:search" } },
    };
    const i = c2({ model: modelOf(shop, container("web", ["web"], { name: "Web" }), container("search-2", [], { name: "Search" })), answers, made: { "bmo:c2:object:search": "search-2" } });
    const said = { objects: [web, part("Search")], relationships: [rel("web", "search", "Looks up tea in"), rel("search", "web", "Sends results to")] };
    expect(found(asked(i, "c2", said))).toEqual(["bmo:c2:line:search-2>web"]);
  });

  it("does not bring back what a person passed over on a card, once the model has their answer", () => {
    const yes = (n: number, values?: InterviewAnswer["values"]): InterviewAnswer => ({ choice: "yes", ...(values ? { values } : {}), by: "Ann", at: at(n) });
    const said = {
      objects: [web, api],
      relationships: [rel("api", "web", "Pushes prices to"), rel("customer", "web", "Orders tea in"), rel("customer", "api", "Asks for prices")],
    };
    // BMO turned the line, and ticked both parts. The person took the line as dp has it, and one part.
    const main = modelOf(
      shop,
      person("customer", { name: "Customer" }),
      container("web", ["web"], { name: "Web" }),
      container("api", ["api"], { name: "API" }),
      line("customer", "shop", "Orders tea"),
      line("web", "api", "Asks for the tea list"),
      line("customer", "web", "Orders tea in"),
    );
    const answered = (n: number): Interview =>
      c2({
        model: main,
        answers: {
          "c2:web": yes(n),
          "c2:api": yes(n),
          "c2:line:web>api": yes(n, { label: "Asks for the tea list" }),
          "c2:uses:customer": { ...yes(n, { parts: ticks(["card:c2:web"], ["card:c2:api"]), label: "Orders tea in" }), choice: "parts" },
        },
        made: { "c2:web": "web", "c2:api": "api" },
      });
    const i = answered(9);
    expect(["c2:line:web>api", "c2:uses:customer"].map((id) => i.card(id).state)).toEqual(["inModel", "inModel"]);
    expect(outcome(asked(i, "c2", said))).toEqual(nothing);
    // Where BMO has both directions, the other one is a line of its own, as it was before.
    expect(found(asked(i, "c2", { ...said, relationships: [...said.relationships, rel("web", "api")] }))).toEqual(["bmo:c2:line:api>web"]);
    // Who answered before BMO did has not seen any of it.
    expect(found(asked(answered(0), "c2", said))).toEqual(["bmo:c2:line:api>web", "bmo:c2:line:customer>api"]);
  });

  it("makes one line of two whose ends are the same thing under two names, and counts the other", () => {
    const i = c2().say("c2:api", "rename", { name: "Price service" });
    const r = asked(i, "c2", { objects: [api, part("Price service"), part("Search")], relationships: [rel("api", "search", "Asks for prices"), rel("price-service", "search", "Wakes")] });
    expect(found(r)).toEqual(["bmo:c2:object:search", "bmo:c2:line:api>search"]);
    expect(notes(r)).toEqual(["c2: 1 more is not shown."]);
  });

  it("names files beyond the folder of a part as text, never as a value of a field", () => {
    const r = asked(c2(), "c2", { objects: [part("Web", { codePaths: ["web", "web/src", "tools"] })] });
    expect(r.bmo.also).toEqual([{ card: "c2:web", paths: ["tools"] }]);
    expect(all(r)).toEqual([]);
  });
});

// ---------------------------------------------------------------- C3

const SECTION = "c3:api";
const c3 = (o: Options = {}): Interview =>
  new Interview([startedPackage("api", "api/package.json"), folders("api/src/orders", "api/src/prices", "api/src/routes", "api/src/services"), imports("api/src/orders", "api/src/prices", 2)], {
    model: modelOf(shop, container("api", ["api"], { name: "API" }), outside("mailer", { name: "Mailer" }), line("api", "mailer", "Sends letters with")),
    ...o,
  }).say("c3:ask:choose", "set", { containers: ticks(["el:api"]) });
const inApi = (name: string, folder?: string, o: Partial<ImportObject> = {}): ImportObject => thing("component", name, { parent: "api", ...(folder ? { codePaths: [folder] } : {}), ...o });
const orders = inApi("Orders", "api/src/orders");
const prices = inApi("Prices", "api/src/prices");

describe("C3: the parts of one container", () => {
  it("finds a component by its folder, and a line by its two", () => {
    const r = asked(c3(), SECTION, {
      level: "c3",
      objects: [inApi("Order desk", "api/src/orders", { description: "Takes orders." }), prices],
      relationships: [rel("order-desk", "prices", "Asks for prices")],
    });
    expect(all(r)).toEqual(["c3:api/src/orders / description = Takes orders.", "c3:api/src/orders / rename / name = Order desk", "c3:line:api/src/orders>api/src/prices / label = Asks for prices"]);
  });

  it("holds back in silence folders that look like layers and nobody has told apart", () => {
    const i = c3();
    const layers = i.ids(SECTION).find((id) => id.startsWith("c3:layers:"));
    expect(layers).toBeDefined();
    const said: Said = { level: "c3", objects: [inApi("Routes", "api/src/routes", { description: "Takes requests." }), orders], relationships: [rel("routes", "orders")] };
    expect(outcome(asked(i, SECTION, said))).toEqual(nothing);
    expect(all(asked(i.say(layers!, "apart"), SECTION, said))).toEqual(["c3:api/src/routes / description = Takes requests."]);
  });

  it("gives the files to open first: at most 5, below the folder of the part, each open", () => {
    const i = c3({ model: modelOf(shop, container("api", ["api"], { name: "API" }), component("orders", "api", ["api/src/orders"], { name: "Orders" })) });
    const keyCode = [
      { path: "api/src/orders/a.ts", name: "take", line: 3 },
      { path: "api/src/prices/a.ts", name: "price" },
      { path: "../outside.ts" },
      ...Array.from({ length: 7 }, (_, n) => ({ path: `api/src/orders/f${n}.ts` })),
    ];
    const r = asked(i, SECTION, { level: "c3", objects: [{ ...orders, keyCode }] });
    expect(all(r)).toEqual(["c3:api/src/orders~files / set / code = api/src/orders/a.ts#take api/src/orders/f0.ts# api/src/orders/f1.ts# api/src/orders/f2.ts# api/src/orders/f3.ts#"]);
  });

  it("tells a file a person ticked as a part what BMO says of it, and calls it as dp does", () => {
    const i = new Interview([startedPackage("api", "api/package.json"), files("api/run.ts", "api/check.ts")], { model: modelOf(shop, container("api", ["api"], { name: "API" })) }).say(
      "c3:ask:choose",
      "set",
      { containers: ticks(["el:api"]) },
    );
    const said: Said = {
      level: "c3",
      objects: [inApi("Payment runner", "api/run.ts", { description: "Runs a payment." }), inApi("Checker", "api/check.ts")],
      relationships: [rel("payment-runner", "checker", "Asks to check")],
    };
    expect(found(asked(i, SECTION, said))).toEqual(["bmo:c3:api:object:payment-runner", "bmo:c3:api:object:checker", "bmo:c3:api:line:payment-runner>checker"]);
    const r = asked(i.say("c3:ask:api:files", "some", { files: ticks(["api/run.ts"], ["api/check.ts"]) }), SECTION, said);
    expect(all(r)).toEqual(["c3:ask:api:files#api/run.ts~about / description = Runs a payment."]);
    expect(found(r)).toEqual(["bmo:c3:api:object:checker", "bmo:c3:api:line:payment-runner>checker"]);
    expect(r.found[SECTION]?.at(-1)?.ends).toEqual({ from: "run", to: "Checker" });
  });

  it("makes a line of its own of one to what is around the container, unless a person has it in a row (`outside`)", () => {
    const i = c3().say("c3:api/src/orders", "yes");
    const said: Said = { level: "c3", objects: [orders], relationships: [rel("orders", "mailer", "Sends receipts with"), rel("api", "orders", "Holds")] };
    const r = asked(i, SECTION, said);
    expect(r.found[SECTION]).toEqual([
      {
        id: "bmo:c3:api:line:orders>mailer",
        bmo: { kind: "line", from: "card:c3:api/src/orders", to: "el:mailer" },
        values: { label: "Sends receipts with" },
        ends: { from: "Orders", to: "Mailer" },
      },
    ]);
    // A line between a container and what is in it is none.
    expect(notes(r)).toEqual([`${SECTION}: 1 of BMO's suggestions is about something dp does not ask about now.`]);
    i.answers = { ...i.answers, "c3:ask:api:outside": { choice: "some", values: { rows: [{ from: "card:c3:api/src/orders", to: "el:mailer", what: "" }] }, by: "Ann", at: at(9) } };
    expect(found(asked(i, SECTION, said))).toEqual([]);
  });

  it("does not take a part of another folder for one with the same last name", () => {
    const i = new Interview([startedPackage("api", "api/package.json"), folders("api/src/a/jobs", "api/src/b/mail")], {
      model: modelOf(shop, container("api", ["api"], { name: "API" })),
    }).say("c3:ask:choose", "set", { containers: ticks(["el:api"]) });
    const r = asked(i, SECTION, { level: "c3", objects: [inApi("Jobs", "api/src/b/mail/jobs", { description: "Sends at night." })] });
    expect(all(r)).toEqual([]);
    expect(found(r)).toEqual([]);
    expect(notes(r)).toEqual([`${SECTION}: 1 of BMO's suggestions is about something dp does not ask about now.`]);
  });
});

// ---------------------------------------------------------------- what only BMO found

describe("what only BMO found", () => {
  it("has everything its card shows: name, description, technology, code and what BMO points to", () => {
    const o = part("Search index", {
      description: "Finds tea\nby its taste.",
      technologies: ["Elasticsearch"],
      codePaths: ["search"],
      confidence: "low",
      evidence: [inFile("search/run.ts", 3, 9), { kind: "user", note: "Ann said so" }, scanFact("f1"), scanFact("f999")],
    });
    const r = asked(c2(), "c2", { objects: [o] });
    expect(r.found.c2).toEqual([
      {
        id: "bmo:c2:object:search-index",
        bmo: { kind: "object", type: "container", name: "Search index", codePaths: ["search"], cites: [inFile("search/run.ts", 3, 9), scanFact("f1")] },
        values: { name: "Search index", description: "Finds tea by its taste.", technology: "Elasticsearch" },
        unsure: true,
      },
    ]);
  });

  it("is not found again once it is answered, and its lines go to the card", () => {
    const i = c2().say("c2:web", "yes");
    const said = { objects: [web, part("Search")], relationships: [rel("web", "search", "Looks up tea in")] };
    const card = "bmo:c2:object:search";
    const answer = (choice: string): InterviewAnswer => ({ choice, by: "Ann", at: at(9) });
    i.answers[card] = { ...answer("yes"), values: { name: "Search" }, bmo: { kind: "object", type: "container", name: "Search" } };
    const yes = asked(i, "c2", said);
    expect(yes.found.c2).toMatchObject([{ id: "bmo:c2:line:web>search", bmo: { from: "card:c2:web", to: `card:${card}` } }]);
    i.answers[card] = answer("no");
    expect(outcome(asked(i, "c2", said))).toEqual(nothing);
  });

  it("goes to nothing of a level that is final, waits or is deeper than step 1 says", () => {
    const said = { objects: [part("Web", { codePaths: ["web"], description: "Shows the tea." }), part("Search")] };
    const final = asked(c2({ inputs: { levels: { c1: true, c2: true, c3: false, c4: false } } }), "c2", said);
    expect(found(final)).toEqual([]);
    expect(notes(final)).toEqual(["c2: 1 of BMO's suggestions is about something dp does not ask about now."]);
    expect(outcome(asked(c2({ intake: (x: Intake) => void (x.depth = "c1") }), "c2", said))).toEqual(nothing);
    expect(outcome(asked(new Interview([service("web", 2)]), "c2", said))).toEqual(nothing);
  });

  it("is at most 50 for a section, things before lines, and the others are counted", () => {
    const many = Array.from({ length: FOUND_MAX - 1 }, (_, n) => part(`Extra ${n}`));
    const r = asked(c2(), "c2", { objects: [...many, api], relationships: [rel("extra-0", "api"), rel("extra-1", "api"), rel("extra-2", "api")] });
    expect(found(r)).toHaveLength(FOUND_MAX);
    expect(found(r).at(-1)).toBe("bmo:c2:line:extra-0>api");
    expect(notes(r)).toEqual(["c2: 2 more are not shown."]);
    expect(notes(asked(c2(), "c2", { objects: [...many, part("One"), part("Two")] }))).toEqual(["c2: 1 more is not shown."]);
  });

  it("is one card for two things with one ID, and the second is counted (L9)", () => {
    const i = c2().say("c2:api", "yes");
    const two = asked(i, "c2", { objects: [part("Search", { id: "s-1" }), part("search", { id: "s-2" })] });
    expect(found(two)).toEqual(["bmo:c2:object:search"]);
    expect(notes(two)).toEqual(["c2: 1 more is not shown."]);
    const lines = asked(i, "c2", { objects: [api, part("Search")], relationships: [rel("api", "search", "Looks up tea in"), rel("api", "search", "Clears")] });
    expect(lines.found.c2!.map((f) => f.values.label ?? f.id)).toEqual(["bmo:c2:object:search", "Looks up tea in"]);
    expect(notes(lines)).toEqual(["c2: 1 more is not shown."]);
  });

  it("goes by what it is on main once it is there, so a line at it is asked about once, by dp, with BMO's label", () => {
    const refunds: InterviewAnswer = { choice: "yes", values: { name: "Refunds" }, by: "Ann", at: at(0), bmo: { kind: "object", type: "container", name: "Refund job", codePaths: ["booking"] } };
    const i = new Interview([service("booking", 2, { folder: "booking" }), uses("Stripe", "booking/package.json", 9), files("booking/refund.js")], {
      model: modelOf(
        shop,
        outside("stripe", { name: "Stripe" }),
        line("shop", "stripe", "Sends payments to"),
        container("booking", ["booking"], { name: "Booking" }),
        container("refunds", ["booking"], { name: "Refunds" }),
      ),
      answers: { "bmo:c2:object:refund-job": refunds },
      made: { "bmo:c2:object:refund-job": "refunds" },
    });
    expect(i.ids("c2")).toContain("c2:line:el:refunds>system:Stripe");
    const r = asked(i, "c2", { objects: [part("Refund job", { codePaths: ["booking"] })], relationships: [rel("refund-job", "stripe", "Sends refunds to")] });
    expect(outcome(r)).toEqual({ ...nothing, suggestions: ["c2:line:el:refunds>system:Stripe / label = Sends refunds to"] });
  });

  it("is left out when a name leaves nothing of an ID, or looks like a secret", () => {
    const r = asked(c2(), "c2", { objects: [part("AKIAIOSFODNN7EXAMPLE", { id: "x-1" }), part("支払い", { id: "x-2" })] });
    expect(found(r)).toEqual(["bmo:c2:object:支払い"]);
    expect(notes(r)).toEqual(["c2: 1 more is not shown."]);
  });
});

// ---------------------------------------------------------------- what BMO points to

describe("what BMO points to", () => {
  const cites = (evidence: ImportObject["evidence"], o: Options = {}): unknown => asked(c2(o), "c2", { objects: [part("Web", { description: "Shows the tea.", evidence })] }).bmo.suggestions[0]?.cites;

  it("is the file and the line of a fact of the scan, as of a file", () => {
    expect(cites([scanFact("f1"), scanFact("f4"), inFile("web/src/a.ts", 3, 9)])).toEqual([{ path: "compose.yml", line: 2 }, { path: "web/Dockerfile" }, { path: "web/src/a.ts", line: 3 }]);
  });

  it("is there once, at most three times, and never a fact that no scan has or a file that is closed", () => {
    expect(cites([inFile("compose.yml", 2), scanFact("f1"), scanFact("f99"), scanFact("f2"), scanFact("f3"), scanFact("f4")])).toEqual([2, 6, 10].map((line) => ({ path: "compose.yml", line })));
    expect(cites([scanFact("f4"), scanFact("f1")], { intake: (x) => void x.mustNotOpen.push("**/Dockerfile") })).toEqual([{ path: "compose.yml", line: 2 }]);
  });

  it("is no folder: the card has that", () => {
    const i = c3();
    const folder = i.inputs().evidence.facts.find((f) => f.kind === "component-dir" && f.path === "api/src/orders")!;
    const r = asked(i, SECTION, { level: "c3", objects: [{ ...orders, description: "Takes the orders.", evidence: [scanFact(folder.id)] }] });
    expect(r.bmo.suggestions).toMatchObject([{ value: "Takes the orders.", cites: [] }]);
  });
});

// ---------------------------------------------------------------- closed paths (S8)

describe("a path that was closed after BMO answered", () => {
  const closed = (glob: string): Options => ({ intake: (x: Intake) => void x.mustNotOpen.push(glob) });
  const said: Said = {
    objects: [
      part("Web", { codePaths: ["web", "secret/area", "tools"], description: "Shows the tea.", evidence: [inFile("secret/a.ts", 3), inFile("web/src/a.ts", 4)] }),
      part("Vault", { codePaths: ["secret/vault"], evidence: [inFile("secret/vault/a.ts", 1)] }),
      part("Search", { codePaths: ["search", "secret/index"], evidence: [inFile("secret/a.ts", 3), scanFact("f1")] }),
    ],
    relationships: [rel("search", "web", "Shows results in", { evidence: [inFile("secret/a.ts", 5)] })],
  };

  it("is in nothing that is read: no cite, no text, no code of a new thing, and what stands only there is not named", () => {
    const open = asked(c2(), "c2", said);
    expect(JSON.stringify(open)).toContain("secret");
    expect(found(open)).toEqual(["bmo:c2:object:vault", "bmo:c2:object:search", "bmo:c2:line:search>web"]);
    const r = asked(c2(closed("secret/")), "c2", said);
    expect(JSON.stringify(r)).not.toMatch(/secret|vault/i);
    expect(r.bmo.suggestions[0]).toMatchObject({ card: "c2:web", cites: [{ path: "web/src/a.ts", line: 4 }] });
    expect(r.bmo.also).toEqual([{ card: "c2:web", paths: ["tools"] }]);
    expect(found(r)).toEqual(["bmo:c2:object:search"]);
    expect(notes(r)).toEqual([]);
    // The ignore list closes a path for BMO too, however the entry is written. The ID of a candidate on it is no path.
    for (const entry of ["secret", "secret/", "./secret/**"]) expect(asked(c2({ inputs: { ignore: [entry] } }), "c2", said), entry).toEqual(r);
    expect(asked(c2({ inputs: { ignore: ["c2:secret"] } }), "c2", said)).toEqual(open);
  });

  it("closes a fact of the scan with it, by the intake and by the ignore list: a find that rests on that alone is gone", () => {
    const i = c2();
    const f = i.inputs().evidence.facts.find((x) => x.path.includes("/"))!;
    const facts: Said = { objects: [part("Vault", { evidence: [scanFact(f.id)] })] };
    const dir = f.path.slice(0, f.path.lastIndexOf("/"));
    expect(found(asked(c2(), "c2", facts))).toEqual(["bmo:c2:object:vault"]);
    for (const o of [closed(`${dir}/**`), { inputs: { ignore: [dir] } }]) expect(found(asked(c2(o), "c2", facts)), dir).toEqual([]);
  });

  it("is key code no more", () => {
    const o: Options = { model: modelOf(shop, container("api", ["api"], { name: "API" }), component("orders", "api", ["api/src/orders"], { name: "Orders" })) };
    const keyCode = [{ path: "api/src/orders/a.ts" }, { path: "api/src/orders/keys.ts" }];
    const r = asked(c3({ ...o, ...closed("**/keys.ts") }), SECTION, { level: "c3", objects: [{ ...orders, keyCode }] });
    expect(all(r)).toEqual(["c3:api/src/orders~files / set / code = api/src/orders/a.ts#"]);
  });

  it("is out of a scope that names other folders", () => {
    const r = asked(c2({ intake: (x: Intake) => void x.scope.include.push("web/**", "search/**") }), "c2", said);
    expect(r.bmo.also).toEqual([]);
    expect(r.found.c2).toMatchObject([{ id: "bmo:c2:object:search", bmo: { codePaths: ["search"] } }]);
  });
});

// ---------------------------------------------------------------- the whole

describe("all answers together", () => {
  it("lets the newest answer speak where two mean one field", () => {
    const i = c2({ model: modelOf(shop, container("web", ["web"]), container("api", ["api"]), line("web", "api", "")) });
    const labels = (description: string, more: Partial<BmoRunKept>) => run({ relationships: [rel("web", "api", description, { id: "web-api" })] }, more);
    const c2Run = run({ relationships: [rel("web", "api", "Asks for prices")] }, { at: at(5) });
    const says = (n: number): string[] => all(from(i.inputs(), { c2: c2Run, labels: labels("Asks for the list", { task: "suggest-labels", at: at(n) }) }));
    expect(says(4)).toEqual(["rel:web-api~label / label = Asks for prices"]);
    expect(says(6)).toEqual(["rel:web-api~label / label = Asks for the list"]);
  });

  it("says once for each section that BMO answered before the last scan, and keeps who asked", () => {
    const old = { scan: "b".repeat(40) };
    const r = from(c2().inputs(), { c2: run({}, old), labels: run({}, { task: "suggest-labels", scan: "", by: null }), c1: run({}) });
    // No line waits for a label, so there is no part to ask for them again in.
    expect(notes(r)).toEqual(["c2: BMO's answer is older than the last scan. Ask again if the code has changed."]);
    expect(r.bmo.runs).toEqual({
      c1: { at: at(1), by: "Ann", model: "a model", old: false },
      c2: { at: at(1), by: "Ann", model: "a model", old: true },
      labels: { at: at(1), by: null, model: "a model", old: true },
    });
  });

  it("says of old labels where a line still waits for one, and which answer it means", () => {
    const text = "c2: BMO's answer about the labels is older than the last scan. Ask again if the code has changed.";
    const i = c2({ model: modelOf(shop, container("web", ["web"]), container("api", ["api"]), line("web", "api", "")) });
    const labels = run({}, { task: "suggest-labels", scan: "b".repeat(40) });
    expect(notes(from(i.inputs(), { labels }))).toEqual([text]);
    i.say("rel:web-api~label", "set", { label: "Asks for prices" });
    expect(notes(from(i.inputs(), { labels }))).toEqual([]);
  });

  it("says nothing of an old answer where BMO cannot be asked again: a container nobody looks inside any more", () => {
    const old = { [SECTION]: run({ level: "c3" }, { scan: "b".repeat(40) }) };
    const inside = (yes: string[], no: string[], depth: Intake["depth"] = "c3") => {
      const model = modelOf(shop, container("api", ["api"]), container("web", ["web"]));
      const i = new Interview([folders("api/src/orders", "api/src/prices", "web/src/list", "web/src/cart")], { model, intake: (x) => void (x.depth = depth) });
      return notes(from((depth === "c3" ? i.say("c3:ask:choose", "set", { containers: ticks(yes, no) }) : i).inputs(), old));
    };
    expect(inside(["el:api"], ["el:web"])).toEqual([`${SECTION}: BMO's answer is older than the last scan. Ask again if the code has changed.`]);
    expect(inside(["el:web"], ["el:api"])).toEqual([]);
    expect(inside(["el:api"], ["el:web"], "c2")).toEqual([]);
    // Nor in a level somebody made final.
    const final = c2({ inputs: { levels: { c1: false, c2: true, c3: false, c4: false } } });
    expect(notes(from(final.inputs(), { c2: run({}, { scan: "b".repeat(40) }) }))).toEqual([]);
  });

  it("names what no card takes, in the right number, and nothing there is none of (F20)", () => {
    const flow = { title: "Order", steps: [] };
    const decision = { title: "Queue", status: "proposed" as const, context: "", decision: "" };
    const on = (o: Said) => notes(asked(c2(), "c2", o));
    const WHERE = "open the Import page, then Advanced, then Bring in a level.";
    expect(on({ flows: [flow], objects: [part("Web", { owner: "Team A", tags: { Zone: "Inner" } }), part("API", { owner: "Team B" })] })).toEqual([
      `c2: BMO also proposed 1 flow, 2 owners and 1 tag. There is no question here for those. To get them, ${WHERE}`,
    ]);
    expect(on({ decisions: [decision] })).toEqual([`c2: BMO also proposed 1 decision. There is no question here for it. To get it, ${WHERE}`]);
    expect(on({ flows: [flow, flow], decisions: [decision] })).toEqual([`c2: BMO also proposed 2 flows and 1 decision. There is no question here for those. To get them, ${WHERE}`]);
  });

  it("counts an answer about a container nobody looks inside any more", () => {
    const r = from(c2().inputs(), { "c3:gone": run({ level: "c3", objects: [inApi("Orders")], relationships: [rel("orders", "api")] }) });
    expect(notes(r)).toEqual([": 2 of BMO's suggestions are about things dp does not ask about now."]);
  });

  it("counts for each answer what it gave", () => {
    const r = asked(c2(), "c2", { objects: [part("Web", { description: "Shows the tea." }), part("Search")] });
    expect(r.made.get("c2")).toEqual({ suggestions: 1, extras: 1, cards: new Set(["c2:web", "bmo:c2:object:search"]) });
  });

  it("orders as the page does, by card and then by field, whatever the order of the answer", () => {
    const objects = [api, web].map((o) => ({ ...o, description: "Text.", technologies: ["Go"], name: `The ${o.name}` }));
    const one = all(asked(c2(), "c2", { objects }));
    expect(all(asked(c2(), "c2", { objects: [...objects].reverse() }))).toEqual(one);
    expect(one).toEqual(["web", "api"].flatMap((k) => [`c2:${k} / technology = Go`, `c2:${k} / description = Text.`, `c2:${k} / rename / name = The ${k === "api" ? "API" : "Web"}`]));
  });

  it("changes nothing of dp's: the plan with it has the same bytes before what BMO found", () => {
    const i = c2().say("c2:web", "yes");
    const inputs = i.inputs();
    const base = planInterview(inputs);
    const before = JSON.stringify(base.sections);
    const { found: extras } = suggest({
      base,
      inputs,
      kept: { runs: { c2: run({ objects: [web, part("Search")], relationships: [rel("web", "search")] }) }, problem: null },
      workspace: NOTHING,
      scan: SCAN,
    });
    expect(JSON.stringify(base.sections)).toBe(before);
    const plan = planInterview({ ...inputs, bmo: { found: extras, questions: [] } });
    const section = plan.sections.find((s) => s.id === "c2")!;
    const dps = base.sections.find((s) => s.id === "c2")!;
    expect(section.cards.slice(dps.cards.length).map((c) => c.id)).toEqual(["bmo:c2:object:search", "bmo:c2:line:web>search"]);
    expect(JSON.stringify([section.cards.slice(0, dps.cards.length), section.lists, section.pages.slice(0, dps.pages.length)])).toBe(JSON.stringify([dps.cards, dps.lists, dps.pages]));
  });
});
