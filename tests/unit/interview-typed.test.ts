/** What a person types or ticks in the import interview is a part like any other at once (COD-17, Wave 15a): it is offered in every later list, gets its lines and its description before the build, and keeps its name when it is applied, renamed or deleted. Also which part talks to each outside system. */

import { describe, expect, it } from "vitest";
import { createElement, createRelationship, deleteElement, updateElement } from "../../src/core/modelEdits.js";
import { setLevelFinal } from "../../src/import/importStatus.js";
import type { InterviewValue } from "../../src/shared/types.js";
import { container, files, folders, Interview, line, modelOf, optionsIn, outside, setting, service, system, ticks, uses, valueIn, webhook, type Piece } from "./interviewPlanFixture.js";
import { tmpDir } from "./helpers.js";
import { planProblems, Walk, type Repo } from "./interviewWalkFixture.js";

const rows = (...list: Record<string, string>[]): Record<string, InterviewValue> => ({ rows: list });
const row = (from: string, to: string, what: string): Record<string, string> => ({ from, to, what });

/** A project whose system "Shop" and container "app" (its code: `codePaths`) are on main, with step 1 answered. */
const inside = (repo: Repo, codePaths: string[] = ["."]): Walk =>
  new Walk(tmpDir(), repo)
    .edit((ws, sc) => {
      const shop = createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells tea." });
      updateElement(ws, sc, createElement(ws, { kind: "container", parentId: shop, name: "app", description: "All of it.", technology: "Python" }), { codePaths });
    })
    .scan()
    .begin();

const ONE: Repo = { "meter.py": "import csv\n\ndef main():\n    print(len(list(csv.reader(open('meter.csv')))))\n\nmain()\n" };
const MISSING = "c3:ask:app:missing";
const WIRING = "c3:ask:app:wiring";
const READER = `card:${MISSING}#reader`;
const SUMS = `card:${MISSING}#sums`;
const PRINTER = `card:${MISSING}#printer`;

describe("parts typed inside a program of one file", () => {
  const typed = (): Walk => inside(ONE).say(MISSING, "some", rows({ name: "Reader", about: "Reads the file." }, { name: "Sums" }, { name: "Printer", about: "Prints the bill." }));

  it("are asked about their lines and their descriptions, and all of it is one draft", () => {
    const w = inside(ONE);
    expect(w.find(WIRING)).toBeUndefined();
    typedInto(w);
    expect(w.card(WIRING)).toMatchObject({ state: "open", question: "dp found no line between the parts of app. Which of them call each other?" });
    expect(optionsIn(w.card(WIRING), "some.rows")).toEqual([]);
    expect(offered(w, WIRING, "from")).toEqual([
      [PRINTER, "Printer"],
      [READER, "Reader"],
      [SUMS, "Sums"],
    ]);
    // It comes after the questions that ask for parts.
    const ids = w.ids("c3:app");
    expect(ids.indexOf(WIRING)).toBeGreaterThan(Math.max(ids.indexOf(MISSING), ids.indexOf("c3:ask:app:background")));
    // What nobody typed yet, on one page: the description of one, the technology of all three.
    const about = w.section("c3:app").pages.find((p) => p.id === "rows:descriptions")!.cards;
    expect(
      about.map((id) => [
        id.replace(MISSING, ""),
        w
          .card(id)
          .fields.map((f) => f.key)
          .join(),
      ]),
    ).toEqual([
      ["#printer~about", "technology"],
      ["#reader~about", "technology"],
      ["#sums~about", "description,technology"],
    ]);
    for (const id of about) w.say(id, "set", { technology: "Python", ...(id.includes("sums") ? { description: "Adds it up." } : {}) });
    w.say(WIRING, "some", rows(row(READER, SUMS, "Gives the readings to"), row(SUMS, PRINTER, "Gives the total to")));
    const { held, report } = w.build("c3:app");
    expect(held).toEqual([]);
    expect(report.created).toHaveLength(5);
    w.apply(w.drafts.list()[0]!.id).scan();
    expect(w.lines()).toEqual(["Reader -> Sums: Gives the readings to", "Sums -> Printer: Gives the total to"]);
    expect(w.element("Sums").description).toBe("Adds it up.");
    expect(w.section("c3:app").cards.filter((c) => c.state === "open" && /~|wiring/.test(c.id))).toEqual([]);
  });

  it("keep their name once they are on main, whoever renames them there, and a save of the same answer changes nothing", () => {
    const w = typed().say(WIRING, "some", rows(row(READER, SUMS, "Gives the readings to")));
    const id = w.bring("c3:app") && w.element("Reader").id;
    w.edit((ws, sc) => updateElement(ws, sc, id, { name: "Meter reader" }));
    const card = w.card(WIRING);
    expect(card.state).toBe("answered");
    const [shown] = card.answer!.values!.rows as Record<string, string>[];
    expect(offered(w, WIRING, "from").find(([x]) => x === shown!.from)?.[1]).toBe("Meter reader");
    const was = w.answer(WIRING);
    // What the page shows, and what a page sends that was open since before the draft.
    w.say(WIRING, "some", card.answer!.values, {}, "Bob").say(WIRING, "some", rows(row(READER, SUMS, "Gives the readings to")), {}, "Bob");
    expect(w.answer(WIRING)).toMatchObject({ by: was!.by, at: was!.at });
    // One more row goes with the old ones.
    w.say(WIRING, "some", rows(row(READER, SUMS, "Gives the readings to"), row(SUMS, PRINTER, "Gives the total to")), {}, "Bob");
    w.bring("c3:app");
    expect(w.lines()).toEqual(["Meter reader -> Sums: Gives the readings to", "Sums -> Printer: Gives the total to"]);
  });

  it("that are deleted or get another name open the answers again that name them", () => {
    const w = typed().say(WIRING, "some", rows(row(READER, SUMS, "Gives the readings to")));
    w.say(MISSING, "some", rows({ name: "Reader" }, { name: "Totals" }, { name: "Printer" }));
    expect(w.card(WIRING)).toMatchObject({ state: "changed", note: "“sums” is not in the list any more." });
    w.say(WIRING, "some", rows(row(READER, `card:${MISSING}#totals`, "Gives the readings to")));
    expect(w.card(WIRING).state).toBe("answered");
    // One is left, and it was answered: the question stays, to be answered anew.
    w.say(MISSING, "some", rows({ name: "Reader" }));
    expect(w.card(WIRING).state).toBe("changed");
    w.save({ answers: { [WIRING]: null } });
    expect(w.find(WIRING)).toBeUndefined();
    expect(planProblems(w.plan())).toEqual([]);
  });

  it("are not connected with themselves", () => {
    const w = typed();
    expect(() => w.say(WIRING, "some", rows(row(READER, READER, "Calls")))).toThrow("There can be no line between “Reader” and “Reader”");
  });

  it("are not asked about again when a line between two of them is on main", () => {
    const w = typed();
    w.bring("c3:app");
    const asked = w.card(WIRING).question;
    w.edit((ws) => void createRelationship(ws, { sourceId: w.element("Reader").id, destinationId: w.element("Sums").id, description: "Calls" }));
    // The floor can still take the question, but dp does not say that it found none.
    expect([asked.startsWith("dp found no line"), w.find(WIRING)?.question.startsWith("dp found no line") ?? false]).toEqual([true, false]);
  });

  function typedInto(w: Walk): void {
    w.say(MISSING, "some", rows({ name: "Reader", about: "Reads the file." }, { name: "Sums" }, { name: "Printer", about: "Prints the bill." }));
  }
});

const FLAT: Repo = {
  "app/main.ts": 'import { place } from "./orders.js";\nimport { log } from "./log.js";\nplace(log);\n',
  "app/orders.ts": 'import { pay } from "./pay.js";\nexport const place = (x: unknown) => pay(x);\n',
  "app/pay.ts": "export const pay = (x: unknown) => x;\n",
  "app/log.ts": "export const log = 1;\n",
};
const FILES = "c3:ask:app:files";
const inFlat = (file: string) => `${FILES}#app/${file}`;

describe("files ticked as parts", () => {
  it("have the lines the imports show, backed, and all of it is one draft", () => {
    const w = inside(FLAT, ["app"]);
    expect(w.ids("c3:app").filter((id) => id.startsWith("c3:line:"))).toEqual([]);
    w.say(FILES, "some", { files: ticks(["app/main.ts", "app/orders.ts", "app/pay.ts"]) });
    const lines = w.section("c3:app").cards.filter((c) => c.id.startsWith("c3:line:"));
    expect(lines.map((c) => [c.id, c.backed, c.question])).toEqual([
      ["c3:line:app/main.ts>app/orders.ts", true, "Does main call orders?"],
      ["c3:line:app/orders.ts>app/pay.ts", true, "Does orders call pay?"],
    ]);
    expect(lines[0]!.saw).toEqual([{ text: expect.stringContaining("orders in main"), path: "app/main.ts", line: 1 }]);
    // dp has a line to offer, so it does not say that it found none.
    expect(w.find("c3:ask:app:wiring")?.question.startsWith("dp found no line") ?? false).toBe(false);
    w.approve("c3:app");
    const { held, draftId } = w.build("c3:app");
    expect(held).toEqual([]);
    // Read from the code, so nobody has to accept them by hand.
    expect(Object.values(w.review(draftId)).filter((x) => x.decision === "pending")).toEqual([]);
    w.apply(draftId).scan();
    expect(w.lines()).toEqual(["main -> orders: Calls", "orders -> pay: Calls"]);
    expect(
      w
        .section("c3:app")
        .cards.filter((c) => c.id.startsWith("c3:line:"))
        .map((c) => c.state),
    ).toEqual(["inModel", "inModel"]);
  });

  it("that lead nowhere are connected by hand, and offered in every later list", () => {
    const w = inside(FLAT, ["app"]).say(FILES, "some", { files: ticks(["app/log.ts", "app/pay.ts"]) });
    expect(w.card(WIRING).question).toMatch(/^dp found no line between the parts of app/);
    const pair = [`card:${inFlat("log.ts")}`, `card:${inFlat("pay.ts")}`];
    expect(offered(w, WIRING, "from").map(([id]) => id)).toEqual(pair);
    expect(offered(w, WIRING, "to").map(([id]) => id)).toEqual(pair);
  });

  it("are one page of lines from the start, however many are ticked", () => {
    // 14 files, each importing the one before: with all of them ticked the lines are one page of rows, so with two they are as well.
    const chain: Repo = Object.fromEntries(Array.from({ length: 14 }, (_, n) => [`app/s${n}.ts`, n ? `import { v } from "./s${n - 1}.js";\nexport const w = v;\n` : "export const v = 1;\n"]));
    const w = inside(chain, ["app"]).say(FILES, "some", { files: ticks(["app/s0.ts", "app/s1.ts", "app/s2.ts"]) });
    const pages = w.section("c3:app").pages.filter((p) => p.cards.some((id) => id.startsWith("c3:line:")));
    expect(pages.map((p) => [p.id, p.rows, p.cards.length])).toEqual([["rows:lines", true, 2]]);
  });

  it("and typed ones with a path have their lines with the component folders", () => {
    const w = inside(
      {
        "app/orders/a.ts": 'import { b } from "./b.js";\nexport const a = b;\n',
        "app/orders/b.ts": "export const b = 1;\n",
        "app/bills/a.ts": "export const a = 1;\n",
        "app/bills/b.ts": "export const b = 1;\n",
        "app/nightly.ts": 'import { a } from "./orders/a.js";\nexport const run = () => a;\n',
      },
      ["app"],
    );
    expect(w.ids("c3:app").filter((id) => id.startsWith("c3:line:"))).toEqual([]);
    w.say(MISSING, "some", rows({ name: "Nightly job", path: "app/nightly.ts", about: "Runs at night." }));
    const id = `c3:line:${MISSING.slice(3)}#nightly-job>app/orders`;
    expect(w.card(id)).toMatchObject({ backed: true, question: "Does Nightly job call Orders?", saw: [{ path: "app/nightly.ts", line: 1 }] });
    w.approve("c3:app");
    w.bring("c3:app");
    expect(w.lines()).toEqual(["Nightly job -> Orders: Calls"]);
  });
});

// ---------------------------------------------------------------- C2

const TWO: Repo = {
  "package.json": '{ "name": "server", "main": "src/a.ts", "scripts": { "start": "node src/a.ts" } }\n',
  "src/a.ts": "export const a = 1;\n",
  "ui/package.json": '{ "name": "web", "scripts": { "build": "vite build" } }\n',
  "ui/src/m.ts": "export const m = 1;\n",
};
/** A project whose system "Shop" is on main. */
const atC2 = (repo: Repo): Walk =>
  new Walk(tmpDir(), repo)
    .edit((ws) => void createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells tea." }))
    .scan()
    .begin();

describe("which parts talk to each other", () => {
  const CALLS = "c2:ask:calls";

  it("is asked before the build as soon as an answer makes a second part, and takes no other question away", () => {
    const w = atC2(TWO).say("c2:server", "yes", { technology: "TypeScript", description: "Answers the page." });
    const before = w.ids("c2");
    expect(before).not.toContain(CALLS);
    w.say("c2:folder:ui", "own", { name: "Web page", technology: "TypeScript", description: "What people see." });
    expect(w.ids("c2").filter((id) => !before.includes(id))).toEqual([CALLS]);
    expect(before.filter((id) => !w.ids("c2").includes(id))).toEqual([]);
    expect(w.card(CALLS)).toMatchObject({
      question: "dp found no line between the parts. Which of them talk to each other, or to an outside system that dp did not ask about?",
      why: expect.stringContaining("dp reads packages"),
    });
    expect(offered(w, CALLS, "from")).toEqual([
      ["card:c2:server", "server"],
      ["card:c2:folder:ui", "Web page"],
    ]);
    w.say(CALLS, "some", rows(row("card:c2:folder:ui", "card:c2:server", "Asks for the orders")));
    // The question is the same after its own answer.
    expect(w.card(CALLS)).toMatchObject({ state: "answered", question: expect.stringContaining("dp found no line") });
    w.bring("c2");
    expect(w.lines()).toEqual(["Web page -> server: Asks for the orders"]);
  });

  it("does not say that dp found no line where it asks about one", () => {
    const parts = [service("api", 1, { folder: "api" }), service("web", 2, { folder: "web" }), files("api/a.ts", "web/a.ts")];
    const linked = { composeLinks: [{ path: "compose.yml", line: 3, from: "web", to: "api", by: "env" as const, variable: "API_URL", scheme: "http" }] };
    const shop = { model: modelOf(system("shop", { name: "Shop" })) };
    expect(new Interview(parts, shop).card(CALLS).question).toMatch(/^dp found no line/);
    expect(new Interview([...parts, linked], shop).card(CALLS).question).toBe("Which parts talk to each other, or to an outside system, that dp did not ask about?");
  });

  it("offers a part and a store that were typed, and a store says who uses it by the same name", () => {
    const w = atC2(TWO).say("c2:server", "yes", { technology: "TypeScript", description: "Answers the page." });
    w.say("c2:ask:elsewhere", "some", rows({ name: "Night job", technology: "Go", about: "Runs at night." }));
    w.say("c2:ask:stores", "some", rows({ name: "Orders", kind: "database", technology: "PostgreSQL", by: "card:c2:ask:elsewhere#night-job", what: "Writes the orders to" }));
    expect(offered(w, CALLS, "to").map(([, name]) => name)).toEqual(expect.arrayContaining(["server", "Night job"]));
    w.say(CALLS, "some", rows(row("card:c2:ask:elsewhere#night-job", "card:c2:server", "Asks for the prices")));
    w.bring("c2");
    expect(w.lines()).toEqual(["Night job -> Orders: Writes the orders to", "Night job -> server: Asks for the prices"]);
  });

  it("follows a part that goes into another one after it was picked", () => {
    const w = atC2({
      "docker-compose.yml": "services:\n  api:\n    build: ./app\n  worker:\n    build: ./app\n  db:\n    image: postgres:16\n",
      "app/a.ts": "export const a = 1;\n",
      "app/b.ts": "export const b = 1;\n",
    });
    w.say("c2:shared:app", "each");
    w.approve("c2");
    for (const id of ["c2:api", "c2:worker", "c2:db"]) if (w.card(id).state === "open") w.say(id, "yes", { technology: "TypeScript", description: "A part." });
    w.say(CALLS, "some", rows(row("card:c2:worker", "card:c2:db", "Writes the orders to")));
    w.say("c2:shared:app", "one", { keep: "card:c2:api" });
    const card = w.card(CALLS);
    expect(card.state).toBe("answered");
    expect(card.answer!.values!.rows).toEqual([row("card:c2:api", "card:c2:db", "Writes the orders to")]);
    // The page that was open since before, and the one that shows it now.
    w.say(CALLS, "some", rows(row("card:c2:worker", "card:c2:db", "Writes the orders to"))).say(CALLS, "some", card.answer!.values);
    expect(w.build("c2").held).toEqual([]);
    w.apply(w.drafts.list()[0]!.id).scan();
    expect(w.lines()).toEqual(["api -> db: Writes the orders to"]);
    expect(w.section("c2").ready).toBe(0);
  });

  it("follows a folder that became a layer of one component", () => {
    const i = new Interview([folders("src/controllers", "src/services", "src/orders")], { model: modelOf(system("shop", { name: "Shop" }), container("app", ["src"])) });
    i.say("c3:layers:src", "apart").say("c3:src/controllers", "yes").say("c3:src/services", "yes").say("c3:src/orders", "yes");
    i.say(WIRING, "some", rows(row("card:c3:src/orders", "card:c3:src/services", "Calls")));
    expect(i.card(WIRING).state).toBe("answered");
    i.say("c3:layers:src", "one", { name: "Core" });
    expect(i.card(WIRING)).toMatchObject({ state: "answered", answer: { values: { rows: [row("card:c3:src/orders", "card:c3:layers:src", "Calls")] } } });
    // Both ends in one component: there is nothing to draw any more.
    i.say(WIRING, "some", rows(row("card:c3:src/orders", "card:c3:layers:src", "Calls"), row("card:c3:layers:src", "card:c3:src/orders", "Answers")));
    i.say("c3:src/orders", "part", { which: "card:c3:layers:src" });
    expect(i.card(WIRING).state).toBe("changed");
  });

  it("is opened again when the two ends became one", () => {
    const parts = [service("api", 1, { folder: "app" }), service("worker", 2, { folder: "app" }), files("app/a.ts")];
    const i = new Interview(parts, { model: modelOf(system("shop", { name: "Shop" })) }).say("c2:shared:app", "each").say("c2:api", "yes").say("c2:worker", "yes");
    i.say(CALLS, "some", rows(row("card:c2:worker", "card:c2:api", "Hands work to")));
    expect(i.card(CALLS).state).toBe("answered");
    i.say("c2:shared:app", "one", { keep: "card:c2:api" });
    expect(i.card(CALLS).state).toBe("changed");
  });
});

describe("the programs of a repository that names none", () => {
  it("keep one name before and after their draft, so an answer with one more row is taken", () => {
    const w = atC2({ "load.py": "print(1)\n", "report.py": "print(2)\n" });
    const [loader, report] = ["card:c2:ask:root#loader", "card:c2:ask:root#report"];
    w.say("c2:ask:root", "several", rows({ name: "Loader", technology: "Python", path: "load.py", about: "Loads." }, { name: "Report", technology: "Python", path: "report.py", about: "Prints." }));
    expect(offered(w, "c2:ask:stores", "by").map(([id]) => id)).toEqual([loader, report]);
    const store = { name: "Results", kind: "database", technology: "SQLite", by: loader, what: "Writes to" };
    w.say("c2:ask:stores", "some", rows(store));
    w.bring("c2");
    expect(offered(w, "c2:ask:stores", "by").map(([, name]) => name)).toEqual(expect.arrayContaining(["Loader", "Report"]));
    w.say("c2:ask:stores", "some", rows(store, { ...store, name: "Archive", by: report }));
    w.bring("c2");
    expect(w.lines()).toEqual(["Loader -> Results: Writes to", "Report -> Archive: Writes to"]);
    // The question is behind them, so no draft makes one again that was deleted: it is no part to pick.
    w.edit((ws) => deleteElement(ws, w.element("Report").id));
    expect(w.card("c2:ask:root").state).toBe("inModel");
    expect(offered(w, "c2:ask:stores", "by").map(([, name]) => name)).not.toContain("Report");
    expect(planProblems(w.plan())).toEqual([]);
  });
});

describe("which parts talk to an outside system", () => {
  const SHOP = system("shop", { name: "Shop" });
  const PARTS: Piece[] = [service("api", 1, { folder: "api" }), service("web", 2, { folder: "web" }), files("api/a.ts", "api/hooks.ts", "web/a.ts")];
  const touch = (i: Interview): string[] => i.ids("c2").filter((id) => id.startsWith("c2:touch:"));

  it("is asked for each that has a line with ours and no question of its own, on one page", () => {
    const i = new Interview([...PARTS, uses("Stripe", "api/package.json"), setting("BANK_URL", "api/.env.example", 2)], {
      model: modelOf(
        SHOP,
        outside("stripe", { name: "Stripe" }),
        outside("bank", { name: "Bank" }),
        outside("mill", { name: "Mill" }),
        outside("far", { name: "Far" }),
        line("shop", "stripe", "Pays with"),
        line("shop", "bank", "Reads rates from"),
        line("mill", "shop", "Sends stock to"),
      ),
      made: { "c1:var:BANK_URL": "bank" },
    });
    expect(touch(i)).toEqual(["c2:touch:bank", "c2:touch:mill"]);
    const page = i.section("c2").pages.filter((p) => p.cards.some((id) => id.startsWith("c2:touch:")));
    expect(page).toMatchObject([{ rows: true, cards: ["c2:touch:bank", "c2:touch:mill"] }]);
    const bank = i.card("c2:touch:bank");
    expect(bank).toMatchObject({ question: "Which parts talk to Bank?", backed: false, state: "open" });
    expect(valueIn(bank, "parts.label")).toBe("Reads rates from");
    // The setting is in the folder of api, so api is ticked.
    expect(valueIn(bank, "parts.parts")).toEqual(["card:c2:api"]);
    expect(valueIn(i.card("c2:touch:mill"), "parts.parts")).toBeUndefined();
    expect(bank.choices.map((c) => c.key)).toEqual(["parts", "none"]);
  });

  it("takes the direction and the words from C1, also where there are two", () => {
    const w = atC2({ ...TWO, "docker-compose.yml": "services:\n  api:\n    build: ./src\n  site:\n    build: ./ui\n" });
    w.edit((ws) => {
      const shop = w.element("Shop").id;
      const mill = createElement(ws, { kind: "softwareSystem", name: "Mill", description: "Mills.", external: true });
      const bank = createElement(ws, { kind: "softwareSystem", name: "Bank", description: "Keeps money.", external: true });
      createRelationship(ws, { sourceId: mill, destinationId: shop, description: "Sends stock to" });
      createRelationship(ws, { sourceId: shop, destinationId: bank, description: "Pays with" });
      createRelationship(ws, { sourceId: bank, destinationId: shop, description: "Tells of refunds" });
    });
    for (const id of ["c2:api", "c2:site"]) w.say(id, "yes", { technology: "TypeScript", description: "A part." });
    w.say("c2:touch:mill", "parts", { parts: ticks(["card:c2:api"]), label: "Sends stock to" });
    w.say("c2:touch:bank", "parts", { parts: ticks(["card:c2:api", "card:c2:site"]), label: "Pays with", back: "Tells of refunds" });
    w.bring("c2");
    const of = (name: string): string[] => w.lines().filter((l) => l.includes(name) && !l.includes("Shop"));
    expect(of("Mill")).toEqual(["Mill -> api: Sends stock to"]);
    expect(of("Bank")).toEqual(["Bank -> api: Tells of refunds", "Bank -> site: Tells of refunds", "api -> Bank: Pays with", "site -> Bank: Pays with"]);
    expect(
      w
        .section("c2")
        .cards.filter((c) => c.id.startsWith("c2:touch:"))
        .map((c) => c.state),
    ).toEqual(["inModel", "inModel"]);
  });

  it("none of them directly is an answer", () => {
    const i = new Interview(PARTS, { model: modelOf(SHOP, outside("mill"), line("mill", "shop", "Sends stock to")) }).say("c2:touch:mill", "none");
    expect(i.card("c2:touch:mill").state).toBe("answered");
  });

  it("ticks the part whose folder holds the route of a system that calls us", () => {
    const i = new Interview([...PARTS, webhook("/hooks/pay", "api/hooks.ts", 3)], {
      model: modelOf(SHOP, outside("payer", { name: "Payer" }), line("payer", "shop", "Sends events to")),
      made: { "c1:webhook:/hooks/pay": "payer" },
    });
    expect(valueIn(i.card("c2:touch:payer"), "parts.parts")).toEqual(["card:c2:api"]);
  });
});

describe("parts in another repository", () => {
  const PARTS: Piece[] = Array.from({ length: 8 }, (_, n) => [service(`s${n}`, n + 1, { folder: `s${n}` }), files(`s${n}/a.ts`)]).flat();

  it("are asked about above the floor too, when step 1 names other repositories, with their names", () => {
    const i = new Interview(PARTS, { model: modelOf(system("shop", { name: "Shop" })) });
    expect(i.ids("c2")).not.toContain("c2:ask:elsewhere");
    const count = i.ids("c2").length;
    i.say("about:repos", "several");
    i.intake.scope.otherRepos = ["shop-mobile", "shop-jobs"];
    expect(i.card("c2:ask:elsewhere").why).toContain("shop-mobile and shop-jobs");
    expect(i.ids("c2")).toHaveLength(count + 1);
  });
});

// ---------------------------------------------------------------- C1, and where to go on

describe("what a package talks to, as a person says it", () => {
  const pieces: Piece[] = [{ unknownDependencies: [{ ecosystem: "npm", name: "libmail", path: "package.json" }] }, webhook("/hooks/in", "a.ts"), files("a.ts")];

  it("has the words and the shape of the kind that was chosen", () => {
    const dep = "c1:dep:npm:libmail";
    const w = new Walk(tmpDir(), { "package.json": '{ "name": "shop", "main": "a.js", "dependencies": { "libmail": "1" } }\n', "a.js": "export const a = 1;\n" }).begin();
    w.say("c1:deps:.", "some", { items: ticks(["npm:libmail"]) }).say(dep, "system", { name: "Post office", category: "email" });
    expect(valueIn(w.card(`${dep}~line`), "label")).toBe("Sends email through");
    expect(valueIn(w.card(`${dep}~about`), "description")).toBe("Email service");
    w.say(`${dep}~line`, "yes", { label: "Sends email through", way: "out" }).say(`${dep}~about`, "set", { description: "Email service" });
    const { draftId } = w.build("c1");
    expect(w.importFile(draftId).objects.find((e) => e.name === "Post office")).toMatchObject({ description: "Email service", archType: "cloud" });
  });

  it("is offered as the caller of a webhook, as is a system typed later on", () => {
    const i = new Interview(pieces).say("c1:deps:.", "some", { items: ticks(["npm:libmail"]) }).say("c1:dep:npm:libmail", "system", { name: "Post office" });
    i.say("c1:ask:outside", "some", rows({ name: "Bank", what: "Pays with", way: "out" }));
    const card = i.card("c1:webhook:/hooks/in");
    const names = card.choices.flatMap((c) => c.fields ?? []).flatMap((f) => ("options" in f ? f.options.map((o) => o.label) : []));
    expect(names).toEqual(expect.arrayContaining(["Bank", "Post office"]));
  });
});

describe("a system typed as the caller of a webhook", () => {
  it("has its description asked and written, before its draft or after it", () => {
    const code: Repo = { "package.json": '{ "name": "shop", "main": "a.js" }\n', "a.js": 'app.post("/webhooks/in", () => {});\n' };
    const id = "c1:webhook:/webhooks/in";
    const w = new Walk(tmpDir(), code).begin().say(id, "system", { who: "new:Payer", label: "Sends events to" });
    const about = { state: "open", question: "In one sentence, what does Payer do?" };
    expect(w.card(`${id}~about`)).toMatchObject(about);
    w.bring("c1");
    expect(w.card(id).state).toBe("inModel");
    expect(w.card(`${id}~about`)).toMatchObject(about);
    w.say(`${id}~about`, "set", { description: "Takes the money." });
    expect(w.bring("c1").held).toEqual([]);
    expect(w.element("Payer").description).toBe("Takes the money.");
  });
});

describe("where to go on", () => {
  const typedSystem = (depth: string): Interview => {
    const parts = [service("api", 1, { folder: "api" }), files("api/a.ts")];
    const i = new Interview(parts, {
      model: modelOf(system("shop", { name: "Shop" }), outside("mill", { name: "Mill", description: "" }), line("mill", "shop", "Sends stock to")),
      intake: (x) => void (x.depth = depth as "c1"),
    });
    for (const c of i.section("about").cards) i.say(c.id, "dont-know");
    for (const c of i.section("c1").cards) if (c.state === "open" && !c.id.endsWith("~about")) i.say(c.id, "dont-know");
    return i;
  };

  it("is the next level when only a description of something on main is left here", () => {
    const i = typedSystem("c3");
    expect(
      i
        .section("c1")
        .cards.filter((c) => c.state === "open")
        .map((c) => c.id),
    ).toEqual(["el:mill~about"]);
    expect(i.plan().resume!.section).toBe("c2");
  });

  it("is that description when nothing else is asked", () => {
    expect(typedSystem("c1").plan().resume).toMatchObject({ section: "c1", page: "rows:descriptions" });
  });
});

/** The options of a column of the rows of a question, in order. */
function offered(w: { card(id: string): ReturnType<Interview["card"]> }, id: string, column: string): [string, string][] {
  const f = w
    .card(id)
    .choices.flatMap((c) => c.fields ?? [])
    .find((x) => x.kind === "rows");
  if (f?.kind !== "rows") throw new Error(`${id} has no rows`);
  return (f.columns.find((k) => k.key === column)?.options ?? []).map((o) => [o.id, o.label]);
}

describe("a person whose \"who they are\" was left empty", () => {
  it("is not asked about again before the draft, and once on main, because the level cannot be finalized without it", () => {
    const w = new Walk(tmpDir(), { "main.py": "print(1)\n" }).begin({ who: ["customers"] });
    const person = w.ids("c1").find((id) => id.startsWith("c1:person:"))!;
    w.say(person, "yes", { name: "Customer", label: "Buys tea in" });
    expect(w.ids("c1").filter((id) => id.endsWith("~about"))).toEqual([]);
    w.bring("c1");
    const finalize = () => setLevelFinal(w.main, w.drafts, "c1", true);
    expect(finalize).toThrow(/no description: .*Customer/);
    const about = `el:${w.element("Customer").id}~about`;
    expect(w.card(about)).toMatchObject({ state: "open", question: "In one sentence, what does Customer do?" });
    expect(w.card(about).fields?.map((f) => f.key)).toEqual(["description"]);
    w.say(about, "set", { description: "Someone who drinks tea." });
    w.bring("c1");
    expect(w.element("Customer").description).toBe("Someone who drinks tea.");
    expect(w.card(about).state).toBe("inModel");
    expect(finalize).not.toThrow(/Customer/);
  });
});
