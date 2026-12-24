/** The plan of the import interview: the worked examples with their numbers, the state of every card, the pages and counts, our own system, what waits or is blocked, where to go on, lost answers, and the time it takes. */

import path from "node:path";
import { describe, expect, it } from "vitest";
import { DiskCode } from "../../src/core/codeFiles.js";
import { buildIndex } from "../../src/core/modelEdits.js";
import { DEMO_DIR, initProject, Project } from "../../src/core/project.js";
import { toWorkspace } from "../../src/core/workspace.js";
import { analyse, defaultState } from "../../src/import/analysis.js";
import { defaultIntake, type Intake } from "../../src/import/intake.js";
import { interviewModel, interviewSummary, outcomesOf, planInterview, type InterviewInputs } from "../../src/import/interview.js";
import { emptyInterview } from "../../src/import/interviewState.js";
import { TEXTS } from "../../src/import/interviewTexts.js";
import { scanInputs, scanRepo } from "../../src/import/scan.js";
import type { InterviewCounts, InterviewSection } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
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
  leftOut,
  line,
  link,
  modelOf,
  outside,
  owner,
  person,
  scanOf,
  service,
  setting,
  system,
  ticks,
  uses,
  valueIn,
  type Piece,
  unknown,
} from "./interviewPlanFixture.js";

/** Pages, cards and what the floor added. */
const size = (s: InterviewSection): [pages: number, cards: number, standing: number] => [s.counts.total, s.counts.cards.total, s.counts.standing];
const pageIds = (s: InterviewSection): string[] => s.pages.map((p) => p.id);

/** What holds for every section of every plan. */
function sound(sections: readonly InterviewSection[]): void {
  for (const s of sections) {
    const onPages = s.pages.flatMap((p) => p.cards);
    expect([...onPages].sort(), s.id).toEqual(s.cards.map((c) => c.id).sort());
    expect(new Set(onPages).size).toBe(onPages.length);
    expect(s.pages.every((p) => p.cards.length > 0 && (p.rows || p.cards.length === 1))).toBe(true);
    expect(new Set(s.pages.map((p) => p.id)).size).toBe(s.pages.length);
    expect(s.counts.answered + s.counts.unknown + s.counts.left).toBe(s.counts.total);
    expect(s.groups.map((g) => g.id)).toEqual([...new Set(s.pages.map((p) => p.group))]);
    expect(s.cards.every((c) => c.choices.length <= 4)).toBe(true);
    for (const c of s.cards) expect(`${c.question} ${c.why}`, c.id).not.toMatch(/\{\w+\}|undefined|\b0 |\*\*/);
  }
}

// ---------------------------------------------------------------- the worked examples

const SHOP = system("shop", { name: "Shop" });
const PEOPLE = [person("customer", { name: "Customer" }), person("staff-member", { name: "Staff member" }), line("customer", "shop", "Orders in"), line("staff-member", "shop", "Runs")];

describe("a script of one file that only its developers use", () => {
  const start = (...main: Parameters<typeof modelOf>) => new Interview([files("clean.py")], { model: modelOf(...main) }).say("about:repos", "whole").users("developers");
  const DEVELOPER = [person("developer", { name: "Developer" }), line("developer", "shop", "Runs it")];

  it("has six pages at C1, one of them by the floor", () => {
    const s = start().section("c1");
    expect(pageIds(s)).toEqual(["c1:person:developers", "c1:ask:outside", "c1:ask:company", "c1:ask:support", "c1:ask:inbound", "c1:ask:files"]);
    expect(size(s)).toEqual([6, 6, 1]);
    sound([s]);
  });

  it("has six at C2, then eight when it is one program", () => {
    const i = start(SHOP, ...DEVELOPER);
    expect(pageIds(i.section("c2"))).toEqual(["c2:ask:root", "c2:ask:stores", "c2:ask:schedule", "c2:ask:uploads", "c2:ask:tools", "c2:ask:readers"]);
    expect(size(i.section("c2"))).toEqual([6, 6, 4]);
    expect(i.card("c2:ask:root").why).toContain("1 source file,");
    const s = i.say("c2:ask:root", "one").section("c2");
    expect(size(s)).toEqual([8, 8, 4]);
    expect(pageIds(s)).toEqual(expect.arrayContaining(["c2:uses:developer", "rows:descriptions"]));
    sound(i.plan().sections);
  });

  it("has six at C3, and none asks which container, which file or which folder", () => {
    const i = start(SHOP, ...DEVELOPER, container("clean", ["."]));
    const s = i.section("c3:clean");
    expect(i.plan().sections.map((x) => x.id)).toEqual(["about", "c1", "c2", "c3:clean"]);
    expect(pageIds(s).map((p) => p.replace("c3:ask:clean:", ""))).toEqual(["missing", "background", "reads", "start", "rules", "framework"]);
    expect(size(s)).toEqual([6, 6, 5]);
    sound([s]);
  });
});

describe("the demo's sample code", () => {
  const dir = path.join(DEMO_DIR, "sample_code");
  const demo = (o: { model?: InterviewInputs["model"]; answers?: InterviewInputs["file"]["answers"] } = {}) => {
    const intake = defaultIntake();
    intake.system.name = "Shop";
    intake.depth = "c3";
    const model = o.model ?? modelOf();
    const roots = model.elements.flatMap((e) => e.codePaths);
    const evidence = scanRepo(new DiskCode(dir), intake, roots.length ? { containerRoots: roots } : {});
    const file = { ...emptyInterview(), answers: { "about:users": { choice: "set", values: { who: ticks(["customers", "staff"]) }, by: "Ann", at: at(0) }, ...o.answers } };
    const outcomes = outcomesOf(file, evidence, model);
    const inputs: InterviewInputs = {
      evidence,
      open: evidence,
      analysis: analyse(evidence, model, intake, { ...defaultState(), outcomes }),
      model,
      intake,
      file,
      levels: defaultState().levels,
      ignore: [],
      inputs: evidence.inputs ?? scanInputs(intake, [], []),
      stale: false,
      rootName: "sample_code",
      openDrafts: {},
    };
    return planInterview(inputs);
  };
  const OUTSIDE = ["SendGrid", "Sentry", "Stripe", "Twilio"].flatMap((name) => [outside(name.toLowerCase(), { name }), line("shop", name.toLowerCase(), `Talks to ${name}`)]);
  const of = (sections: readonly InterviewSection[], id: string) => sections.find((s) => s.id === id)!;

  it("has eleven pages with fourteen cards at C1, and twelve with sixteen once the setting is a system", () => {
    const { sections } = demo();
    expect(size(of(sections, "c1"))).toEqual([11, 14, 0]);
    sound(sections);
    const card = of(sections, "c1").cards.find((c) => c.id === "c1:var:FRAUD_SCORING_URL")!;
    const after = demo({ answers: { [card.id]: { choice: "system", values: { name: "Fraud scoring" }, of: card.of, by: "Ann", at: at(1) } } }).sections;
    expect(size(of(after, "c1"))).toEqual([12, 16, 0]);
    expect(
      of(after, "c1")
        .cards.filter((c) => c.after === card.id)
        .map((c) => c.id),
    ).toEqual([`${card.id}~line`, `${card.id}~about`]);
  });

  it("has nineteen pages at C2, and six inside its API", () => {
    const { sections } = demo({ model: modelOf(SHOP, ...PEOPLE, ...OUTSIDE) });
    const c2 = of(sections, "c2");
    expect(size(c2)).toEqual([19, 19, 0]);
    expect(Object.fromEntries(c2.groups.map((g) => [g.id, c2.cards.filter((c) => c.group === g.id).length]))).toEqual({ parts: 5, folders: 3, lines: 7, standing: 2, uses: 2 });
    sound(sections);
    const inside = demo({ model: modelOf(SHOP, ...PEOPLE, ...OUTSIDE, container("api", ["api"])) }).sections;
    expect(size(of(inside, "c3:api"))).toEqual([6, 6, 5]);
    sound(inside);
  });
});

describe("one container with twenty component folders", () => {
  const names = Array.from({ length: 20 }, (_, n) => `src/feature${String(n + 1).padStart(2, "0")}`);
  const pieces: Piece[] = [folders(...names), ...names.slice(1).map((n, k) => imports(n, names[k]!, k + 1))];
  const app = container("app", ["src"]);

  it("is three pages of rows and one question, and one page more for a store and for an outside system", () => {
    const i = new Interview(pieces, { model: modelOf(SHOP, app) });
    const s = i.section("c3:app");
    expect(pageIds(s)).toEqual(["rows:parts", "c3:ask:app:missing", "rows:lines", "rows:files"]);
    expect(size(s)).toEqual([4, 20 + 19 + 20 + 1, 0]);
    expect(s.cards.find((c) => c.group === "lines")!.id).toBe("c3:line:src/feature20>src/feature19");
    i.model = modelOf(SHOP, app, container("db", [], { archType: "database" }), outside("stripe"));
    expect(size(i.section("c3:app"))[0]).toBe(6);
    sound(i.plan().sections);
  });

  it("asks for the descriptions of the ones that were approved without one", () => {
    const s = new Interview(pieces, { model: modelOf(SHOP, app) }).say("c3:src/feature01", "yes").section("c3:app");
    expect(size(s)[0]).toBe(5);
    expect(s.pages.at(-1)).toMatchObject({ id: "rows:descriptions", cards: ["c3:src/feature01~about"] });
  });
});

describe("twelve services, three of them from one folder", () => {
  const SYSTEMS = ["Stripe", "Sentry", "Twilio"];
  const pieces: Piece[] = [
    service("api", 2, { folder: "api", ports: true }),
    service("worker", 9, { folder: "api" }),
    service("scheduler", 14, { folder: "api" }),
    service("web", 18, { folder: "web", ports: true }),
    service("orders-db", 22, { image: "postgres" }),
    service("cache", 24, { image: "redis" }),
    service("broker", 26, { image: "rabbitmq" }),
    service("search", 28, { image: "opensearchproject/opensearch" }),
    service("files", 30, { image: "minio/minio" }),
    service("login", 32, { image: "acme/login" }),
    service("mailcatcher", 34, { image: "schickling/mailcatcher", devOnly: "image" }),
    service("adminer", 36, { image: "adminer", devOnly: "image" }),
    ...["orders-db", "cache", "broker", "search", "files"].map((to, n) => link("api", to, 3 + n)),
    ...["orders-db", "cache", "broker"].map((to, n) => link("worker", to, 10 + n)),
    link("scheduler", "orders-db", 15),
    link("web", "api", 19, "API_URL", "http"),
    link("web", "cache", 20),
    link("web", "login", 21),
    link("login", "orders-db", 33),
    link("adminer", "orders-db", 37),
    files("api/src/index.ts", "api/src/orders/a.ts", "web/page.ts"),
    ...SYSTEMS.map((s, n) => uses(s, "api/package.json", n + 1)),
    owner("/web/", "@shop/front"),
    owner("/api/", "@shop/core", 2),
  ];
  const model = modelOf(SHOP, ...PEOPLE, ...SYSTEMS.flatMap((name) => [outside(name.toLowerCase(), { name }), line("shop", name.toLowerCase(), `Talks to ${name}`)]));

  it("has sixteen pages at C2, the lines on one, and twenty-three when each service is its own", () => {
    const i = new Interview(pieces, { model });
    const s = i.section("c2");
    expect(size(s)).toEqual([16, 18, 0]);
    expect(Object.fromEntries(s.groups.map((g) => [g.id, s.cards.filter((c) => c.group === g.id).length]))).toEqual({
      shared: 1,
      parts: 7,
      "test-tools": 2,
      lines: 3,
      owners: 1,
      uses: 2,
      standing: 2,
    });
    expect(s.pages.find((p) => p.group === "lines")).toMatchObject({ id: "rows:lines", rows: true });
    i.say("c2:shared:api", "each").say("c2:api", "yes");
    const each = i.section("c2");
    expect(each.pages.find((p) => p.group === "lines")!.cards).toHaveLength(22);
    expect(size(each)[0]).toBe(23);
    sound(i.plan().sections);
  });

  it("backs no line from the shared folder to an outside system", () => {
    const i = new Interview(pieces, { model }).say("c2:shared:api", "each");
    const backed = i.section("c2").cards.filter((c) => c.id.includes(">system:") && c.backed);
    expect(backed).toEqual([]);
    i.say("c2:shared:api", "one", { keep: "card:c2:api" });
    expect(i.ids("c2").filter((id) => id.startsWith("c2:line:"))).toHaveLength(12);
    expect(i.card("c2:line:api>system:Stripe").backed).toBe(true);
  });

  it("looks inside the one of the three that has the code, and says why another one waits", () => {
    const inside = modelOf(...model.elements, ...model.relationships, container("api", ["api"]), container("worker", ["api"]));
    const i = new Interview([...pieces, folders("api/src/orders", "api/src/billing")], { model: inside });
    expect(i.plan().sections.map((s) => s.id)).toEqual(["about", "c1", "c2", "c3:api"]);
    i.answers = { "c3:ask:worker:start": { choice: "none", by: "Ann", at: at(0) } };
    expect(i.section("c3:worker")).toMatchObject({ state: "waiting", waiting: "It has the same code as api: dp asks about it there.", cards: [] });
  });
});

// ---------------------------------------------------------------- states

describe("the state of a card", () => {
  const STRIPE = [uses("Stripe", "package.json", 3)];
  const stripe = "c1:system:Stripe";

  it("is open, answered, unknown, and open again without the answer", () => {
    const i = new Interview(STRIPE);
    expect(i.card(stripe)).toMatchObject({ state: "open", backed: true });
    expect(i.say(stripe, "yes").card(stripe)).toMatchObject({ state: "answered", answer: { choice: "yes" } });
    expect(i.say(stripe, "dont-know").card(stripe).state).toBe("unknown");
    expect(i.take(stripe).card(stripe).state).toBe("open");
  });

  it("stays answered when the package moves to another line, and changes with the proposal", () => {
    const i = new Interview(STRIPE).say(stripe, "yes");
    const moved = new Interview([uses("Stripe", "package.json", 90)], { answers: i.answers });
    expect(moved.card(stripe).state).toBe("answered");
    const other = new Interview([{ ...uses("Stripe", "package.json", 3) }], {
      answers: i.answers,
      intake: (x) => void (x.services = [{ match: { npm: ["stripe"] }, system: "Stripe", category: "llm" }]),
    });
    expect(other.card(stripe)).toMatchObject({ state: "changed", note: "dp's proposal changed since you answered. Check it again." });
    expect(other.section("c1").counts.left).toBe(other.section("c1").counts.total);
  });

  it("is changed by a rejection in the review and by a choice that is not offered", () => {
    const i = new Interview(STRIPE).say(stripe, "rejected");
    expect(i.card(stripe)).toMatchObject({ state: "changed", note: expect.stringContaining("rejected this in the review") });
    expect(i.say(stripe, "library").card(stripe)).toMatchObject({ state: "changed", note: "This answer is not offered any more. Answer it again." });
  });

  it("is in the model once main has it, with no choices left, whoever put it there", () => {
    const i = new Interview(STRIPE, { model: modelOf(SHOP, outside("stripe-payments", { name: "Stripe payments" })) });
    expect(i.card(stripe)).toMatchObject({ state: "inModel", note: "In the model as “Stripe payments”.", modelId: "stripe-payments", choices: [], fields: [], backed: false });
    expect(i.section("c1").counts.cards.left).toBeLessThan(i.section("c1").counts.cards.total);
  });

  it("knows what an answer became by its ID, whatever the thing is called now", () => {
    const i = new Interview(STRIPE, { model: modelOf(SHOP, outside("pay", { name: "Card payments" })), made: { [stripe]: "pay" } });
    expect(i.card(stripe)).toMatchObject({ state: "inModel", modelId: "pay" });
    expect(i.inputs().analysis.levels[0]!.items[0]).toMatchObject({ status: "accepted", matchedBy: "pay" });
  });

  it("does not take our own system for an outside one with that word in its name", () => {
    const i = new Interview(STRIPE, { model: modelOf(system("stripe-sync", { name: "Stripe sync" })) });
    expect(i.card(stripe).state).toBe("open");
  });

  it("says which picked thing is gone, and which value is empty", () => {
    const parts = [service("api", 1, { folder: "api" }), service("web", 2, { folder: "web" }), files("api/a.ts", "web/a.ts")];
    const i = new Interview(parts, { model: modelOf(SHOP) }).say("c2:web", "same", { which: "card:c2:api" });
    expect(i.card("c2:web").state).toBe("answered");
    i.say("c2:api", "library");
    expect(i.card("c2:web")).toMatchObject({ state: "changed", note: "“api” is not in the list any more." });
    i.say("c2:api", "rename", { name: "" });
    expect(i.card("c2:api")).toMatchObject({ state: "changed", note: "“Name” is still empty." });
  });

  it("calls a picked part that is gone as the page does, not by its ID", () => {
    const parts = [
      dockerfile("demo/sample_code/api", "demo/sample_code/api/Dockerfile"),
      dockerfile(".", "Dockerfile"),
      service("web", 1, { folder: "web" }),
      files("demo/sample_code/api/a.ts", "web/a.ts", "src/a.ts"),
    ];
    const id = "c2:demo-sample-code-api";
    const i = new Interview(parts, { model: modelOf(SHOP) }).say("c2:web", "same", { which: `card:${id}` }).say(id, "no");
    expect(i.card(id).name).toBe("demo/sample_code/api");
    expect(i.card("c2:web")).toMatchObject({ state: "changed", note: "“demo/sample_code/api” is not in the list any more." });
    // The part at the top of the code has the name of the code folder.
    i.say("c2:web", "same", { which: "card:c2:root" }).say("c2:root", "no");
    expect(i.card("c2:web").note).toBe(`“${i.card("c2:root").name}” is not in the list any more.`);
    // Once it left the scan, its ID is all there is.
    const later = new Interview(parts.slice(1), { model: modelOf(SHOP) }).say("c2:web", "same", { which: `card:${id}` });
    expect(later.card("c2:web").note).toBe("“demo-sample-code-api” is not in the list any more.");
  });

  it("asks again only for what is new in a list", () => {
    const piece = (...names: string[]): Piece => ({ unknownDependencies: names.map((name) => ({ ecosystem: "npm" as const, name, path: "package.json" })) });
    const i = new Interview([piece("libfoo", "left-pad")]).say("c1:deps:.", "some", { items: ticks(["npm:libfoo"], ["npm:left-pad"]) });
    expect(i.card("c1:deps:.").state).toBe("answered");
    const next = new Interview([piece("libfoo", "left-pad", "a", "b")], { answers: i.answers });
    expect(next.card("c1:deps:.")).toMatchObject({ state: "changed", note: "2 new since you answered." });
    // "None" is stored as the list it answered (mergeInterview): only what is new asks again.
    const none = new Interview([piece("libfoo")]).say("c1:deps:.", "none", { items: ticks([], ["npm:libfoo"]) });
    expect(none.card("c1:deps:.").state).toBe("answered");
    expect(new Interview([piece("libfoo", "a")], { answers: none.answers }).card("c1:deps:.").state).toBe("changed");
  });

  it("follows an owner from the proposal to main", () => {
    const parts = [service("api", 1, { folder: "api" }), files("api/a.ts"), owner("/api/", "@core")];
    const id = "c2:api~owner";
    const model = (o: Parameters<typeof container>[2]) => modelOf(SHOP, container("api", ["api"], o));
    const i = new Interview(parts, { model: model({}) }).say(id, "yes");
    expect(i.card(id).state).toBe("answered");
    i.model = model({ owner: "@someone" });
    expect(i.card(id).state).toBe("changed");
    i.model = model({ owner: "@core" });
    expect(i.card(id)).toMatchObject({ state: "inModel", note: "In the model already." });
    expect(i.take(id).find(id)).toBeUndefined();
  });

  it("counts what the intake holds as answered, and says when it was emptied there", () => {
    const i = new Interview([files("a.ts")]).say("about:purpose", "set");
    i.intake.system.purpose = "Sells tea.";
    expect(i.card("about:purpose").state).toBe("answered");
    expect(i.take("about:purpose").card("about:purpose")).toMatchObject({ state: "answered" });
    expect(valueIn(i.card("about:purpose"), "purpose")).toBe("Sells tea.");
    i.say("about:purpose", "set").intake.system.purpose = "";
    expect(i.card("about:purpose")).toMatchObject({ state: "changed", note: "“What it is for” is still empty." });
    expect(i.say("about:repos", "whole").card("about:repos").state).toBe("answered");
    expect(i.say("about:repos", "several").card("about:repos").state).toBe("changed");
  });
});

// ---------------------------------------------------------------- pages

describe("pages", () => {
  const many = Array.from({ length: 13 }, (_, n) => `svc${n + 10}`);
  const pieces = (n: number): Piece[] => many.slice(0, n).flatMap((s, k) => [service(s, k + 1, { folder: s }), files(`${s}/a.ts`)]);

  it("are one card each up to twelve, and rows from thirteen", () => {
    const of = (n: number) => new Interview(pieces(n), { model: modelOf(SHOP) }).section("c2").pages.filter((p) => p.group === "parts");
    expect(of(12)).toHaveLength(12);
    expect(of(13)).toEqual([{ id: "rows:parts", title: "Is each of these a part of the system?", group: "parts", rows: true, cards: many.map((m) => `c2:${m}`) }]);
  });

  it("never change shape while a person answers", () => {
    const i = new Interview(pieces(13), { model: modelOf(SHOP) });
    for (const m of many) i.say(`c2:${m}`, "library");
    expect(i.section("c2").pages.filter((p) => p.group === "parts")).toHaveLength(1);
  });

  it("put what an answer opened right behind its card", () => {
    const i = new Interview([host("api.acme.com", "a.ts"), { unknownDependencies: ["aa", "zz"].map((name) => ({ ecosystem: "npm" as const, name, path: "package.json" })) }]);
    i.say("c1:deps:.", "some", { items: ticks(["npm:zz"], ["npm:aa"]) });
    const ids = i.ids("c1");
    expect(ids[ids.indexOf("c1:deps:.") + 1]).toBe("c1:dep:npm:zz");
    expect(i.card("c1:dep:npm:zz").after).toBe("c1:deps:.");
  });

  it("hold every card of every section once, and give the same bytes twice", () => {
    const i = new Interview([...pieces(3), uses("Stripe", "svc10/package.json"), leftOut("svc10/tests", "tests")], { model: modelOf(SHOP, ...PEOPLE, container("svc10", ["svc10"])) });
    const plan = i.plan();
    sound(plan.sections);
    expect(JSON.stringify(i.plan().sections)).toBe(JSON.stringify(plan.sections));
    // Not even the order of the facts and the elements counts.
    i.model = modelOf(...[...i.model.elements].reverse(), ...[...i.model.relationships].reverse());
    expect(JSON.stringify(i.plan().sections)).toBe(JSON.stringify(plan.sections));
  });
});

// ---------------------------------------------------------------- our own system, what waits, what is blocked

describe("our own system", () => {
  const own = (i: Interview) => i.plan().own;

  it("is the one with the name, else the only one, else to be made", () => {
    expect(own(new Interview([]))).toEqual({ id: null, name: "Shop", sure: true });
    expect(own(new Interview([], { model: modelOf(system("a"), system("b", { name: "Shop" })) }))).toMatchObject({ id: "b", sure: true });
    expect(own(new Interview([], { model: modelOf(system("a", { name: "Other" }), outside("b", { name: "Shop" })) }))).toMatchObject({ id: "a", name: "Other", sure: true });
  });

  it("is asked about when several could be it, and nothing is built before", () => {
    const i = new Interview([uses("Stripe", "a.json")], { model: modelOf(system("a"), system("b")) });
    expect(own(i)).toMatchObject({ id: null, sure: false });
    expect(i.section("c1").blocked).toBe("Say first which system this code belongs to (step 1).");
    expect(i.section("c2")).toMatchObject({ state: "waiting", waiting: "Say first which system this code belongs to (step 1)." });
    i.say("about:own-system", "pick", { system: "el:b" });
    expect(own(i)).toMatchObject({ id: "b", sure: true });
    expect(i.card("about:own-system").state).toBe("answered");
    expect(i.section("c1").blocked).toBeUndefined();
    i.model = modelOf(system("a"), system("c"));
    expect(i.card("about:own-system")).toMatchObject({ state: "changed", note: "“b” is not in the list any more." });
    i.say("about:own-system", "new");
    expect(own(i)).toEqual({ id: null, name: "Shop", sure: true });
    // C1 made it, and somebody gave it another name since.
    i.made = { "about:name": "c" };
    expect(own(i)).toMatchObject({ id: "c", sure: true });
  });

  it("needs a name before C1 can be built, and then a build has something to make", () => {
    const i = new Interview([files("a.ts")], { intake: (x) => void (x.system.name = "") });
    expect(i.section("c1")).toMatchObject({ blocked: "Give the system a name first (step 1).", ready: 0 });
    i.intake.system.name = "Shop";
    expect(i.section("c1").blocked).toBeUndefined();
    expect(i.section("c1").ready).toBe(1);
    expect(i.say("c1:ask:outside", "none").section("c1").ready).toBe(1);
    i.model = modelOf(SHOP);
    expect(i.section("c1").ready).toBe(0);
  });

  it("counts only the answers a build would still do something with, and says why when there are none", () => {
    const id = "c1:ask:outside";
    const i = new Interview([files("a.ts")], { model: modelOf(SHOP) });
    expect(i.section("c1")).toMatchObject({ ready: 0, idle: TEXTS.nothingNew });
    i.say(id, "some", { rows: [{ name: "Bank", what: "Sends payments to", way: "out" }] });
    expect(i.section("c1").ready).toBe(1);
    expect(i.section("c1").idle).toBeUndefined();
    // It is on main now, with its line: the card is a standing one and cannot say so itself.
    i.model = modelOf(SHOP, outside("bank", { name: "Bank", description: "" }), line("shop", "bank", "Sends payments to"));
    i.made = { [`${id}#bank`]: "bank" };
    expect(i.section("c1")).toMatchObject({ ready: 0, idle: TEXTS.nothingNew });
    // One more row is news again.
    i.say(id, "some", { rows: [{ name: "Bank", what: "Sends payments to", way: "out" }, { name: "Post", what: "Orders parcels from", way: "out" }] }); // prettier-ignore
    expect(i.section("c1").ready).toBe(1);
  });
});

describe("what is asked now", () => {
  const pieces = [service("api", 1, { folder: "api" }), folders("api/orders", "api/billing")];

  it("follows the depth of step 1", () => {
    const i = new Interview(pieces, { intake: (x) => void (x.depth = "c1"), model: modelOf(SHOP) });
    expect(i.plan().sections.map((s) => [s.id, s.state])).toEqual([
      ["about", "open"],
      ["c1", "open"],
      ["c2", "off"],
      ["c3", "off"],
    ]);
    expect(i.section("c2")).toMatchObject({ cards: [], pages: [], waiting: expect.stringContaining("step 1") });
  });

  it("waits for the draft of the level before", () => {
    const i = new Interview(pieces);
    expect(i.section("c2")).toMatchObject({ state: "waiting", waiting: "Apply the C1 draft first: the containers need Shop in the model." });
    expect(i.section("c3")).toMatchObject({ state: "waiting", unplaced: ["api/billing", "api/orders"] });
    i.model = modelOf(SHOP, container("api", ["api"]));
    expect(i.section("c3:api").state).toBe("open");
    expect(i.section("c3:api").unplaced).toBeUndefined();
  });

  it("can only be read when the level is final", () => {
    const i = new Interview([uses("Stripe", "a.json")], { inputs: { levels: { c1: true, c2: false, c3: false, c4: false } } });
    expect(i.section("c1")).toMatchObject({ state: "final", waiting: "C1 is final. Reopen it on the Import page to change it." });
    expect(i.ids("c1")).toContain("c1:system:Stripe");
    expect(i.plan().resume?.section).toBe("about");
  });

  it("offers the containers with code when there are several, and opens the ticked ones", () => {
    const model = modelOf(SHOP, container("api", ["api"]), container("web", ["web"]), container("db"));
    const i = new Interview([...pieces, files("web/a.ts")], { model });
    expect(i.plan().sections.map((s) => s.id)).toEqual(["about", "c1", "c2", "c3"]);
    expect(i.section("c3").counts).toMatchObject({ total: 1, standing: 0 });
    i.say("c3:ask:choose", "set", { containers: ticks(["el:web"], ["el:api"]) });
    expect(
      i
        .plan()
        .sections.map((s) => s.id)
        .slice(3),
    ).toEqual(["c3", "c3:web"]);
    i.model = modelOf(...model.elements, container("jobs", ["jobs"]));
    const more = new Interview([...pieces, files("web/a.ts", "jobs/a.ts")], { model: i.model, answers: i.answers });
    expect(more.card("c3:ask:choose")).toMatchObject({ state: "changed", note: "1 new since you answered." });
  });

  it("does not build the inside of a container the scan did not look at, or with other folders added back", () => {
    const model = modelOf(SHOP, container("api", ["api"]));
    const text = "Scan again first: dp has not looked for the parts of api yet.";
    expect(new Interview(pieces, { model, roots: ["."] }).section("c3:api").blocked).toBe(text);
    expect(new Interview(pieces, { model, roots: ["api", "web"] }).section("c3:api").blocked).toBeUndefined();
    const i = new Interview(pieces, { model });
    const base = i.inputs().inputs;
    const back = (folder: string) => new Interview(pieces, { model, inputs: { inputs: { ...base, addBack: [folder] } } });
    expect(back("api/docs").section("c3:api").blocked).toBe(text);
    expect(back("web/docs").section("c3:api").blocked).toBeUndefined();
    // No scan ever walks a hidden folder, so none is waited for.
    const hidden = modelOf(SHOP, container("api", ["api", ".github/workflows"]));
    expect(new Interview(pieces, { model: hidden, roots: ["api"] }).section("c3:api").blocked).toBeUndefined();
  });

  it("says when a new scan would show more, and blocks nothing by it", () => {
    const now = new Interview(pieces, { model: modelOf(SHOP) }).inputs().inputs;
    const why = (inputs: Partial<InterviewInputs>) => new Interview(pieces, { model: modelOf(SHOP), inputs }).plan().rescan;
    expect(why({})).toBeNull();
    expect(why({ stale: true })).toContain("earlier version of dp");
    expect(why({ inputs: { ...now, base: "other" } })).toBe("What dp may read has changed since the scan.");
    expect(why({ inputs: { ...now, roots: ["api"] } })).toBe("The containers or the left-out folders have changed since the scan.");
    expect(new Interview(pieces, { model: modelOf(SHOP), inputs: { stale: true } }).section("c2").blocked).toBeUndefined();
  });

  it("names the open draft of a section", () => {
    const draft = { draftId: "import-c1", title: "Import C1 (interview)" };
    expect(new Interview([], { inputs: { openDrafts: { c1: draft } } }).section("c1").draft).toEqual(draft);
  });
});

// ---------------------------------------------------------------- going on, lost answers, the summary

describe("where to go on", () => {
  it("is the page after the newest answer, round the end of its section, then the first one open", () => {
    const i = new Interview([uses("Stripe", "a.json", 1), uses("Twilio", "a.json", 2)]);
    expect(i.plan().resume).toEqual({ section: "about", page: "about:purpose" });
    i.say("c1:system:Stripe", "yes");
    expect(i.plan().resume).toEqual({ section: "c1", page: "c1:system:Twilio" });
    i.say("c1:system:Twilio", "yes");
    expect(i.plan().resume).toEqual({ section: "c1", page: "c1:ask:outside" });
    // The last page has more rows to answer: it is not left for the first page of the section.
    for (const c of i.section("c1").cards) if (c.state === "open" && c.group !== "lines") i.say(c.id, "dont-know");
    i.say("c1:system:Stripe~line", "yes");
    expect(i.plan().resume).toEqual({ section: "c1", page: "rows:lines" });
    i.say("c1:system:Twilio~line", "yes");
    expect(i.plan().resume).toEqual({ section: "about", page: "about:purpose" });
    for (const c of i.section("about").cards) i.say(c.id, "dont-know");
    expect(i.plan().resume).toBeNull();
  });
});

describe("answers that lost their question", () => {
  const pieces: Piece[] = [
    uses("Stripe", "api/a.json"),
    service("api", 1, { folder: "api" }),
    service("db", 2, { image: "postgres" }),
    link("api", "db", 3),
    folders("api/orders", "api/billing"),
    imports("api/orders", "api/billing", 1),
  ];
  const model = modelOf(SHOP, container("api", ["api"]), container("db"));

  it("are listed when the scan does not find the thing any more", () => {
    const i = new Interview(pieces, { model: modelOf(SHOP) }).say("c1:system:Stripe", "yes").say("c2:api", "library").say("c2:line:api>db", "no");
    expect(i.plan().dropped).toEqual([]);
    const next = new Interview([files("a.ts")], { model: modelOf(SHOP), answers: i.answers });
    expect(next.plan().dropped).toEqual([
      { id: "c1:system:Stripe", choice: "yes", by: "Ann", at: at(0) },
      { id: "c2:api", choice: "library", by: "Ann", at: at(1) },
      { id: "c2:line:api>db", choice: "no", by: "Ann", at: at(2) },
    ]);
  });

  it("are not listed when only the intake closes the thing, or another answer took it", () => {
    const i = new Interview(pieces, { model: modelOf(SHOP) }).say("c2:line:api>db", "yes").say("c1:system:Stripe", "yes");
    i.intake.mustNotOpen = ["api/**"];
    expect(i.find("c1:system:Stripe")).toBeUndefined();
    expect(i.plan().dropped).toEqual([]);
    const j = new Interview(pieces, { model }).say("c3:api/orders", "yes").say("c3:line:api/orders>api/billing", "yes");
    j.say("c3:api/orders", "part", { which: "card:c3:api/billing" });
    expect(j.find("c3:line:api/orders>api/billing")).toBeUndefined();
    expect(j.plan().dropped).toEqual([]);
  });

  it("are not listed for a package that was named and waits for the next scan, but are once the package is gone", () => {
    const intake = (x: Intake) => void (x.services = [{ match: { npm: ["libfoo"] }, system: "Foo", category: "other" }]);
    const i = new Interview([files("a.ts"), unknown("package.json", "libfoo")], { intake });
    i.answers = {
      "c1:system:Foo": { choice: "yes", by: "Ann", at: at(0) },
      "c1:dep:npm:libfoo": { choice: "system", by: "Ann", at: at(0) },
      "c1:dep:npm:bar": { choice: "system", by: "Ann", at: at(0) },
    };
    expect(i.plan().dropped.map((d) => d.id)).toEqual(["c1:dep:npm:bar"]);
    const gone = new Interview([files("a.ts")], { intake, answers: i.answers });
    expect(gone.plan().dropped.map((d) => d.id)).toEqual(["c1:dep:npm:bar", "c1:dep:npm:libfoo", "c1:system:Foo"]);
  });
});

describe("what the answers say of the candidates", () => {
  const pieces: Piece[] = [
    service("api", 1, { folder: "api" }),
    service("worker", 2, { folder: "api" }),
    service("web", 3, { folder: "web" }),
    files("api/a.ts", "web/a.ts"),
    uses("Stripe", "api/a.json"),
    uses("Redis", "api/a.json", 2),
  ];
  const said = (i: Interview) => {
    const { file, open, model } = i.inputs();
    return outcomesOf(file, open, model);
  };

  it("rejects what a choice rejects, and only that", () => {
    const i = new Interview(pieces, { model: modelOf(SHOP) }).say("c1:system:Stripe", "no").say("c1:system:Redis", "part").say("c2:web", "library").say("c1:ask:outside", "none").say("bmo:one", "yes");
    expect(said(i)).toEqual({ "c1:system:Stripe": "rejected", "c1:system:Redis": "rejected", "c2:web": "rejected" });
    expect(said(i.say("c1:system:Stripe", "yes").say("c1:system:Redis", "dont-know"))).toEqual({ "c2:web": "rejected" });
  });

  it("rejects every service but the one that stays, until the list changes", () => {
    const i = new Interview(pieces, { model: modelOf(SHOP) }).say("c2:shared:api", "one", { keep: "card:c2:worker" });
    expect(said(i)).toEqual({ "c2:api": "rejected" });
    const more = new Interview([...pieces, service("cron", 9, { folder: "api" })], { model: modelOf(SHOP), answers: i.answers });
    expect(said(more)).toEqual({});
    expect(more.card("c2:shared:api").state).toBe("changed");
    expect(more.find("c2:worker")).toBeUndefined();
  });

  it("lets go of a rejection when what it names is gone, or names it back", () => {
    const i = new Interview(pieces, { model: modelOf(SHOP) }).say("c2:shared:api", "each").say("c2:web", "same", { which: "card:c2:api" });
    expect(said(i)).toEqual({ "c2:web": "rejected" });
    i.say("c2:api", "same", { which: "card:c2:web" });
    expect(said(i)).toEqual({});
    expect(i.card("c2:web").state).toBe("changed");
    expect(i.card("c2:api").state).toBe("changed");
    const gone = new Interview(pieces.slice(3), { model: modelOf(SHOP), answers: { "c2:web": i.answers["c2:web"]! } });
    expect(said(gone)).toEqual({});
  });

  it("names the element an answer became, and the caller of a webhook", () => {
    const i = new Interview(pieces, {
      model: modelOf(SHOP, container("back-end"), outside("pay", { name: "Stripe" })),
      made: { "c2:web": "back-end", "c2:api": "gone", "c1:ask:outside#bank": "pay" },
    });
    i.answers = { "c1:webhook:/hook": { choice: "system", values: { who: "card:c1:system:Stripe" }, by: "Ann", at: at(0) } };
    expect(said(i)).toEqual({ "c2:web": { element: "back-end" }, "c1:webhook:/hook": { element: "pay" } });
  });

  it("is what the summary lists, with who said so", () => {
    const i = new Interview(pieces, { model: modelOf(SHOP) }).say("c1:system:Stripe", "no").say("c2:shared:api", "one", { keep: "card:c2:api" });
    const { interview, rejected } = interviewSummary(i.plan(), i.inputs(), "A problem.");
    expect(rejected).toEqual([
      { id: "c1:system:Stripe", level: "c1", name: "Stripe", by: "Ann" },
      { id: "c2:worker", level: "c2", name: "worker", by: "Ann" },
    ]);
    expect(interview.problem).toBe("A problem.");
    const { sections } = i.plan();
    const left = (s: InterviewSection | undefined): number => s?.counts.left ?? 0;
    expect(interview.questions).toBe(sections.reduce((n, s) => n + left(s), 0));
    const c1: InterviewCounts = sections.find((s) => s.id === "c1")!.counts;
    expect(interview.levels.c1).toEqual(c1);
    expect(interview.levels.c3.total).toBe(0);
  });
});

// ---------------------------------------------------------------- the model, and the time

describe("the model as the interview reads it", () => {
  it("has the owner shown, the lists, and whether an element is a copy of the catalog", () => {
    const dir = tmpDir();
    initProject(dir, { name: "Shop" });
    const project = new Project(dir);
    const model = interviewModel(project.workspace);
    const idx = buildIndex(project.workspace);
    expect(model.elements.map((e) => e.id).sort()).toEqual([...idx.elements.keys()].sort());
    const ws = toWorkspace({
      name: "Shop",
      views: {},
      model: {
        people: [],
        softwareSystems: [
          {
            id: "shop",
            name: "Shop",
            properties: { "dp.owner": " Core " },
            containers: [
              { id: "api", name: "API", technology: "Node.js, Hono", properties: { "dp.catalog": "x", "dp.archType": "service", "dp.code.paths": '["api"]', "dp.code.key": '[{"path":"api/a.ts"}]' } },
            ],
          },
        ],
      },
    });
    const [shop, api] = interviewModel(ws).elements;
    expect(shop).toMatchObject({ owner: "Core", shownOwner: "Core", linked: false });
    expect(api).toMatchObject({ owner: "", shownOwner: "Core", technologies: ["Node.js", "Hono"], archType: "service", linked: true, keyCode: [{ path: "api/a.ts" }] });
  });
});

describe("a large repository", () => {
  const containers = Array.from({ length: 40 }, (_, n) => `svc${n + 10}`);
  const dirs = containers.flatMap((c) => Array.from({ length: 10 }, (_, n) => `${c}/part${n}`));
  // In each container, every folder imports the others: 90 pairs, and 75 of them make 3,000.
  const edges = containers.flatMap((c) => Array.from({ length: 75 }, (_, n) => imports(`${c}/part${n % 10}`, `${c}/part${(n + 1 + Math.floor(n / 10)) % 10}`, 1 + (n % 7))));
  const pieces: Piece[] = [
    ...containers.map((c, n) => service(c, n + 1, { folder: c })),
    ...containers.slice(1).map((c, n) => link(c, containers[n]!, n + 1)),
    ...containers.map((c, n) => uses(["Stripe", "Twilio", "Sentry"][n % 3]!, `${c}/package.json`)),
    ...containers.map((c, n) => owner(`/${c}/`, `@team${n}`, n + 1)),
    setting("PARTNER_URL", "config.env"),
    folders(...dirs),
    ...edges,
  ];

  it("is planned well below a second, with every container open", () => {
    const model = modelOf(SHOP, ...containers.map((c) => container(c, [c])), ...dirs.map((d) => component(d.replace("/", "-"), d.split("/")[0]!, [], { name: `${d} too` })));
    const i = new Interview(pieces, { model });
    i.say("c3:ask:choose", "set", { containers: ticks(containers.map((c) => `el:${c}`)) });
    const inputs = i.inputs();
    expect(inputs.evidence.imports).toHaveLength(3000);
    expect(inputs.evidence.facts.filter((f) => f.level === "c3")).toHaveLength(400);
    let best = Infinity;
    let plan = planInterview(inputs);
    for (let n = 0; n < 3; n++) {
      const start = performance.now();
      plan = planInterview(inputs);
      best = Math.min(best, performance.now() - start);
    }
    expect(plan.sections.filter((s) => s.id.startsWith("c3:"))).toHaveLength(40);
    expect(plan.sections.reduce((n, s) => n + s.cards.filter((c) => c.id.startsWith("c3:line:")).length, 0)).toBe(3000);
    if (process.env.DP_TIMES) console.log(`planInterview: ${best.toFixed(0)} ms, ${(JSON.stringify(plan.sections).length / 1e6).toFixed(1)} MB`);
    expect(best).toBeLessThan(2000);
  });

  it("does not grow out of hand with the folders of one container", () => {
    const one = (n: number) => {
      const names = Array.from({ length: n }, (_, k) => `src/part${String(k).padStart(4, "0")}`);
      const i = new Interview([folders(...names), ...names.slice(1).map((x, k) => imports(x, names[k]!, 1))], { model: modelOf(SHOP, container("app", ["src"])) });
      const inputs = i.inputs();
      let best = Infinity;
      for (let k = 0; k < 4; k++) {
        const start = performance.now();
        planInterview(inputs);
        best = Math.min(best, performance.now() - start);
      }
      return best;
    };
    const [small, large] = [one(400), one(1600)];
    if (process.env.DP_TIMES) console.log(`one container: 400 folders ${small.toFixed(0)} ms, 1600 folders ${large.toFixed(0)} ms`);
    expect(large).toBeLessThan(small * 10 + 200);
  });

  it("has a plan for a scan with nothing in it", () => {
    expect(planInterview(new Interview([]).inputs()).sections.map((s) => s.id)).toEqual(["about", "c1", "c2", "c3"]);
    expect(scanOf([]).facts).toEqual([]);
  });
});
