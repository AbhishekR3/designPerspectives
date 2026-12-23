/** Lines that lead in (COD-17, Wave 15a): which part of a container takes the calls that come in, which part an outside system calls although another part also calls that system, and a line between a part and an outside system that nobody asked about. Each as a card, as a draft, and after the draft; and what was picked from a list that has it no more. */

import { describe, expect, it } from "vitest";
import { createElement, createRelationship, deleteElement, deleteRelationship, updateElement } from "../../src/core/modelEdits.js";
import type { InterviewValue } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import {
  component,
  container,
  files,
  folders,
  Interview,
  line,
  modelOf,
  optionsIn,
  outside,
  person,
  service,
  system,
  ticks,
  unknown,
  uses,
  valueIn,
  webhook,
  type Piece,
} from "./interviewPlanFixture.js";
import { planProblems, Walk, type Repo } from "./interviewWalkFixture.js";

const rows = (...list: Record<string, string>[]): Record<string, InterviewValue> => ({ rows: list });
const row = (from: string, to: string, what = ""): Record<string, string> => ({ from, to, ...(what ? { what } : {}) });
type Asking = Pick<Interview, "card">;
/** What a column of a question that takes rows offers: ID, label and heading. */
const offered = (w: Asking | Walk, id: string, column: string): [id: string, label: string, group?: string][] => {
  const f = w
    .card(id)
    .choices.flatMap((c) => c.fields ?? [])
    .find((x) => x.kind === "rows");
  const options = f?.kind === "rows" ? f.columns.find((c) => c.key === column)?.options : undefined;
  return (options ?? []).map((o) => (o.group ? [o.id, o.label, o.group] : [o.id, o.label]));
};
const asked = (w: Walk, section: string): string[] =>
  w
    .section(section)
    .cards.filter((c) => c.state === "open" || c.state === "changed")
    .map((c) => c.id);
const refusal = (fn: () => unknown): { pointer: string; message: string }[] => {
  try {
    fn();
  } catch (e) {
    return (e as { errors: { pointer: string; message: string }[] }).errors;
  }
  throw new Error("The save was not refused.");
};

// ---------------------------------------------------------------- C3: the part that takes the calls

const ENTRY = "c3:ask:app:entry";
const SHOP = system("shop", { name: "Shop" });
const APP = container("app", ["src"], { name: "App" });

describe("which part takes the calls that come in", () => {
  const inApp = (...more: Parameters<typeof modelOf>): Interview => new Interview([folders("src/web", "src/sales")], { model: modelOf(SHOP, APP, ...more) });

  it("is asked with the people, the systems and the other containers that call the container", () => {
    const i = inApp(
      person("clerk"),
      person("guest"),
      outside("payer"),
      system("ledger"),
      container("site", ["site"]),
      container("jobs"),
      line("clerk", "app", "Books in"),
      line("payer", "app", "Confirms to"),
      line("site", "app", "Asks for prices"),
      // The other way, and what only our system as a whole is used by: neither says anything of a part.
      line("app", "ledger", "Writes to"),
      line("guest", "shop", "Looks at"),
      line("shop", "app", "Holds"),
    );
    const card = i.card(ENTRY);
    expect(card).toMatchObject({
      question: "Which part of App takes the calls that come in?",
      why: "The diagram of its parts shows where a call from outside arrives.",
      basis: "standing",
      state: "open",
    });
    expect(card.choices.map((c) => [c.key, c.label])).toEqual([
      ["some", "These"],
      ["none", "No single part"],
    ]);
    expect(offered(i, ENTRY, "from")).toEqual([
      ["el:clerk", "clerk"],
      ["el:payer", "payer"],
      ["el:site", "site"],
    ]);
    expect(offered(i, ENTRY, "to").map(([id]) => id)).toEqual(["card:c3:src/sales", "card:c3:src/web"]);
    // With the other lines, before the ones that lead out.
    const order = i.ids("c3:app").filter((id) => id.startsWith("c3:ask:"));
    expect(order.indexOf(ENTRY)).toBeLessThan(order.indexOf("c3:ask:app:outside"));
    expect(planProblems(i.plan())).toEqual([]);
  });

  it("is not asked of a caller whose line ends at a component already, its own line or that of a part of it", () => {
    const parts = [component("web", "app", ["src/web"]), container("site", ["site"]), component("pages", "site"), person("clerk")];
    const lines = [line("site", "app", "Asks for prices"), line("clerk", "app", "Books in")];
    const callers = (...more: ReturnType<typeof line>[]): string[] | null => ((i) => (i.find(ENTRY) ? offered(i, ENTRY, "from").map(([id]) => id) : null))(inApp(...parts, ...lines, ...more));
    expect(callers()).toEqual(["el:clerk", "el:site"]);
    expect(callers(line("clerk", "web", "Books in"))).toEqual(["el:site"]);
    expect(callers(line("clerk", "web", "Books in"), line("pages", "web", "Asks for prices"))).toBeNull();
    // A line that ends at a component alone needs no second one.
    expect(inApp(...parts, line("clerk", "web", "Books in")).find(ENTRY)).toBeUndefined();
  });

  it("says what each caller is where two have one name", () => {
    const i = inApp(
      person("jo", { name: "Bank" }),
      outside("bank", { name: "bank" }),
      container("adapter", [], { name: "Bank" }),
      person("clerk", { name: "Clerk" }),
      line("jo", "app", "Asks"),
      line("bank", "app", "Confirms to"),
      line("adapter", "app", "Reads"),
      line("clerk", "app", "Books in"),
    );
    expect(offered(i, ENTRY, "from")).toEqual([
      ["el:adapter", "Bank (container of Shop)"],
      ["el:jo", "Bank (person)"],
      ["el:bank", "bank (system)"],
      ["el:clerk", "Clerk"],
    ]);
  });

  it("is not asked where nothing calls, and waits for a first part", () => {
    expect(inApp().find(ENTRY)).toBeUndefined();
    const one = new Interview([files("src/a.ts")], { model: modelOf(SHOP, APP, person("clerk"), line("clerk", "app", "Books in")) });
    const before = one.ids("c3:app");
    expect(before).not.toContain(ENTRY);
    one.say("c3:ask:app:missing", "some", rows({ name: "Reader" }));
    expect(one.ids("c3:app").filter((id) => !before.includes(id) && !id.includes("#"))).toEqual([ENTRY]);
    // The answer above takes no other question away.
    expect(before.filter((id) => !one.ids("c3:app").includes(id))).toEqual([]);
  });

  const REPO: Repo = {
    "src/web/a.ts": "export const a = 1;\n",
    "src/web/b.ts": "export const b = 1;\n",
    "src/sales/a.ts": "export const a = 1;\n",
    "src/sales/b.ts": "export const b = 1;\n",
  };
  /** "Shop" with the container "App", which a website, a person and an outside system call. */
  const called = (): Walk =>
    new Walk(tmpDir(), REPO)
      .edit((ws, sc) => {
        const shop = createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells tea." });
        const app = createElement(ws, { kind: "container", parentId: shop, name: "App", description: "All of it.", technology: "TypeScript" });
        updateElement(ws, sc, app, { codePaths: ["src"] });
        const site = createElement(ws, { kind: "container", parentId: shop, name: "Website", description: "What people see.", technology: "TypeScript" });
        const clerk = createElement(ws, { kind: "person", name: "Clerk", description: "Sells." });
        const payer = createElement(ws, { kind: "softwareSystem", name: "Payer", description: "Takes money.", external: true });
        createRelationship(ws, { sourceId: site, destinationId: app, description: "Asks for prices from" });
        createRelationship(ws, { sourceId: payer, destinationId: app, description: "Confirms payments to" });
        createRelationship(ws, { sourceId: clerk, destinationId: app, description: "Uses" });
      })
      .scan()
      .begin();
  const [WEB, SALES] = ["card:c3:src/web", "card:c3:src/sales"];
  const into = (w: Walk): string[] => w.lines().filter((l) => /-> (Web|Sales):/.test(l));

  it("makes a line from each caller, with the words of its line on main where the person gives none, and asks nothing twice", () => {
    const w = called();
    w.approve("c3:app", (id) => /^c3:src\/\w+$/.test(id));
    w.say(ENTRY, "some", rows(row("el:website", WEB), row("el:payer", WEB, "Tells the outcome of a payment to"), row("el:clerk", SALES)));
    const r = w.build("c3:app");
    expect(r.held).toEqual([]);
    // Straight into the parts, so the diagram of the parts has a way in.
    const file = w.importFile(r.draftId);
    expect(file.relationships.filter((x) => ["website", "payer", "clerk"].includes(x.source)).map((x) => `${x.source} > ${x.target}: ${x.description}`)).toEqual([
      "clerk > sales: Calls",
      "payer > web: Tells the outcome of a payment to",
      "website > web: Asks for prices from",
    ]);
    w.apply(r.draftId).scan();
    expect(into(w)).toEqual(["Clerk -> Sales: Calls", "Payer -> Web: Tells the outcome of a payment to", "Website -> Web: Asks for prices from"]);
    const card = w.card(ENTRY);
    expect(card).toMatchObject({ state: "answered" });
    // Whom the answer names is still in the list, so it can be changed later.
    expect(offered(w, ENTRY, "from").map(([, name]) => name)).toEqual(["Clerk", "Payer", "Website"]);
    expect(asked(w, "c3:app")).not.toContain(ENTRY);
    expect(w.section("c3:app").ready).toBe(0);
    expect(planProblems(w.plan())).toEqual([]);
    // Another word for the line of main later on is no new line to a part.
    w.edit((ws) => updateElementLine(ws, "Asks for prices from", "Reads the price list of"));
    expect(w.section("c3:app").ready).toBe(0);
    expect(w.card(ENTRY).state).toBe("answered");
  });

  it("draws no line twice when the answer is saved again after somebody changed the words on main", () => {
    const WIRING = "c3:ask:app:wiring";
    const w = called();
    w.approve("c3:app", (id) => /^c3:src\/\w+$/.test(id));
    w.say(ENTRY, "some", rows(row("el:website", WEB), row("el:payer", WEB))).say(WIRING, "some", rows(row(WEB, SALES, "Asks for the total of")));
    w.bring("c3:app");
    // Of one the words of the line to the container, of the others the words of the line to the part.
    w.edit((ws) => {
      updateElementLine(ws, "Asks for prices from", "Reads the price list of");
      linesIn(ws).find((r) => r.destinationId === "web" && r.sourceId === "payer")!.description = "Tells about refunds";
      linesIn(ws).find((r) => r.destinationId === "sales")!.description = "Adds up with";
    });
    w.say(ENTRY, "some", rows(row("el:website", WEB), row("el:payer", WEB), row("el:clerk", SALES)));
    w.say(WIRING, "some", rows(row(WEB, SALES, "Asks for the total of"), row(SALES, WEB, "Shows prices in")));
    expect(w.build("c3:app").report.created.map((x) => x.name)).toEqual(["Clerk → Sales: Calls", "Sales → Web: Shows prices in"]);
    w.apply(w.drafts.list()[0]!.id).scan();
    expect(into(w)).toEqual(["Clerk -> Sales: Calls", "Payer -> Web: Tells about refunds", "Sales -> Web: Shows prices in", "Web -> Sales: Adds up with", "Website -> Web: Asks for prices from"]);
    expect(w.section("c3:app").ready).toBe(0);
    // One that was deleted still comes back when it is answered again.
    w.edit((ws) => deleteRelationship(ws, lineOn(ws, "Adds up with", "sales")));
    expect(w.card(WIRING)).toMatchObject({ state: "changed", note: expect.stringContaining("Answer it again to bring it back.") });
    w.say(WIRING, "some", rows(row(WEB, SALES, "Asks for the total of")));
    w.bring("c3:app");
    expect(into(w)).toContain("Web -> Sales: Asks for the total of");
  });

  it("can be answered with no single part, and with I don't know", () => {
    for (const [choice, state] of [
      ["none", "answered"],
      ["dont-know", "unknown"],
    ] as const) {
      const w = called();
      w.approve("c3:app", (id) => /^c3:src\/\w+$/.test(id));
      w.say(ENTRY, choice);
      expect(w.card(ENTRY).state).toBe(state);
      const r = w.bring("c3:app");
      expect(r.held).toEqual([]);
      expect(into(w)).toEqual([]);
      expect(w.card(ENTRY).state).toBe(state);
    }
  });

  it("takes one more caller later, and asks again when one it names is gone", () => {
    const w = called();
    w.approve("c3:app", (id) => /^c3:src\/\w+$/.test(id));
    w.say(ENTRY, "some", rows(row("el:website", WEB)));
    w.bring("c3:app");
    expect(offered(w, ENTRY, "from").map(([, name]) => name)).toEqual(["Clerk", "Payer", "Website"]);
    w.say(ENTRY, "some", rows(row("el:website", WEB), row("el:payer", WEB)));
    w.bring("c3:app");
    expect(into(w)).toEqual(["Payer -> Web: Confirms payments to", "Website -> Web: Asks for prices from"]);
    // Without its line to the container, the answer still holds: its line to the part is there.
    w.edit((ws) => deleteRelationship(ws, lineOn(ws, "Confirms payments to", "app")));
    expect(w.card(ENTRY).state).toBe("answered");
    w.edit((ws) => deleteElement(ws, w.element("Payer").id));
    expect(w.card(ENTRY)).toMatchObject({ state: "changed", note: "“payer” is not in the list any more." });
    expect(offered(w, ENTRY, "from").map(([, name]) => name)).toEqual(["Clerk", "Website"]);
  });
});

type Ws = Parameters<Parameters<Walk["edit"]>[0]>[0];
const linesIn = (ws: Ws) =>
  [...ws.model.people, ...ws.model.softwareSystems.flatMap((s) => [s, ...(s.containers ?? []).flatMap((c) => [c, ...(c.components ?? [])])])].flatMap((e) => e.relationships ?? []);
const lineOn = (ws: Ws, label: string, to: string): string => linesIn(ws).find((r) => r.description === label && r.destinationId === to)!.id;
function updateElementLine(ws: Ws, was: string, is: string): void {
  linesIn(ws).find((r) => r.description === was && r.destinationId === "app")!.description = is;
}

// ---------------------------------------------------------------- C2: both ways with an outside system

const PARTS: Piece[] = [service("api", 1, { folder: "api" }), service("web", 2, { folder: "web" }), files("api/a.ts", "api/hooks.ts", "web/a.ts")];
const TOUCH = "c2:touch:stripe";
const LINE = "c2:line:web>system:Stripe";

describe("an outside system that calls us, and that we call", () => {
  const both = (...more: Parameters<typeof modelOf>): Interview =>
    new Interview([...PARTS, uses("Stripe", "web/package.json"), webhook("/webhooks/stripe", "api/hooks.ts", 3)], {
      model: modelOf(SHOP, outside("stripe", { name: "Stripe" }), line("shop", "stripe", "Sends payments to"), ...more),
      made: { "c1:webhook:/webhooks/stripe": "stripe" },
    });
  const BACK = line("stripe", "shop", "Confirms payments to");

  it("asks for the way that no line card asks about: its words, and the part with the address ticked", () => {
    const i = both(BACK);
    expect(i.card(LINE).question).toBe("Does web talk to Stripe?");
    const card = i.card(TOUCH);
    expect(card).toMatchObject({ question: "Which parts does Stripe call, or send something to?", state: "open", group: "touch", name: "Stripe" });
    expect(card.choices.map((c) => c.label)).toEqual(["It calls these parts", "It calls none of them directly"]);
    expect(valueIn(card, "parts.label")).toBe("Confirms payments to");
    // web has the package, api the address Stripe calls.
    expect(valueIn(card, "parts.parts")).toEqual(["card:c2:api"]);
    expect(card.choices[0]!.fields!.map((f) => f.key)).toEqual(["parts", "label"]);
    expect(card.saw.map((x) => x.text)).toEqual(["The line from Stripe to Shop: Confirms payments to", "The address /webhooks/stripe in the code"]);
    expect(i.section("c2").pages.find((p) => p.cards.includes(TOUCH))).toMatchObject({ rows: true });
    expect(planProblems(i.plan())).toEqual([]);
  });

  it("ticks a part for a package too where C1 has only the way back, and its reason is true of that", () => {
    const i = new Interview([...PARTS, unknown("web/package.json", "acme-tax")], {
      model: modelOf(SHOP, outside("tax", { name: "Tax" }), line("tax", "shop", "Sends rates to")),
      made: { "c1:dep:npm:acme-tax": "tax" },
    });
    const card = i.card("c2:touch:tax");
    expect(card.question).toBe("Which parts does Tax call, or send something to?");
    expect(valueIn(card, "parts.parts")).toEqual(["card:c2:web"]);
    expect(card.saw.at(-1)).toMatchObject({ text: "The package acme-tax", path: "web/package.json" });
    expect(card.why).toContain("when dp found a sign of Tax in its files.");
  });

  it("does not where C1 has only the way the line card asks about", () => {
    expect(both().find(TOUCH)).toBeUndefined();
  });

  it("does not once a line card was turned round, and says so again when that changes", () => {
    const i = both(BACK).say(LINE, "turn");
    expect(i.find(TOUCH)).toBeUndefined();
    i.say(LINE, "no");
    expect(i.card(TOUCH).question).toMatch(/^Which parts does Stripe call/);
  });

  it("keeps the question that was answered when a line card comes later", () => {
    const pieces = [...PARTS, webhook("/webhooks/stripe", "api/hooks.ts", 3)];
    const o = { model: modelOf(SHOP, outside("stripe", { name: "Stripe" }), line("shop", "stripe", "Sends payments to"), BACK), made: { "c1:webhook:/webhooks/stripe": "stripe" } };
    const i = new Interview(pieces, o).say(TOUCH, "parts", { parts: ticks(["card:c2:api"]), back: "Confirms payments to" });
    expect(i.card(TOUCH)).toMatchObject({ state: "answered", question: "Which parts talk to Stripe?" });
    const later = new Interview([...pieces, uses("Stripe", "api/package.json")], { ...o, answers: i.answers });
    expect(later.find("c2:line:api>system:Stripe")).toBeDefined();
    expect(later.card(TOUCH)).toMatchObject({ state: "answered", question: "Which parts talk to Stripe?" });
  });

  it("asks for the other way once C1 has it, also after the first one is drawn", () => {
    const [stripe, out] = [outside("stripe", { name: "Stripe" }), line("shop", "stripe", "Sends payments to")];
    const i = new Interview(PARTS, { model: modelOf(SHOP, stripe, out) }).say(TOUCH, "parts", { parts: ticks(["card:c2:api"]) });
    expect(i.card(TOUCH).state).toBe("answered");
    const parts = [container("api", ["api"]), container("web", ["web"]), line("api", "stripe", "Sends payments to")];
    for (const model of [modelOf(SHOP, stripe, out, BACK), modelOf(SHOP, stripe, out, BACK, ...parts)]) {
      i.model = model;
      const card = i.card(TOUCH);
      expect(card).toMatchObject({ state: "changed", question: "Which parts talk to Stripe?" });
      expect([valueIn(card, "parts.label"), valueIn(card, "parts.back")]).toEqual(["Sends payments to", "Confirms payments to"]);
    }
    // With both ways of the part on main there is nothing left to ask.
    i.say(TOUCH, "parts", { parts: ticks(["card:c2:api"]) });
    i.model = modelOf(SHOP, stripe, out, BACK, ...parts, line("stripe", "api", "Confirms payments to"));
    expect(i.card(TOUCH).state).toBe("inModel");
  });

  it("takes a line drawn by hand for its own way only", () => {
    const [stripe, out, byHand] = [outside("stripe", { name: "Stripe" }), line("shop", "stripe", "Sends payments to"), line("api", "stripe", "Sends payments to")];
    const parts = [container("api", ["api"]), container("web", ["web"])];
    for (const model of [modelOf(SHOP, stripe, out, BACK, ...parts, byHand), modelOf(SHOP, stripe, BACK, ...parts, byHand)])
      expect(new Interview(PARTS, { model }).card(TOUCH)).toMatchObject({ state: "open", question: "Which parts does Stripe call, or send something to?" });
    const other = new Interview(PARTS, { model: modelOf(SHOP, stripe, out, BACK, ...parts, line("stripe", "web", "Confirms payments to")) }).card(TOUCH);
    expect(other).toMatchObject({ state: "open", question: "Which parts talk to Stripe?" });
    expect(other.choices[0]!.fields!.map((f) => f.key)).toEqual(["parts", "label"]);
    expect(new Interview(PARTS, { model: modelOf(SHOP, stripe, out, BACK, ...parts, byHand, line("stripe", "web")) }).card(TOUCH).state).toBe("inModel");
  });

  const REPO: Repo = {
    "docker-compose.yml": "services:\n  api:\n    build: ./api\n  web:\n    build: ./web\n  nightly:\n    image: acme/nightly:1\n",
    "api/hooks.ts": 'app.post("/webhooks/stripe", () => {});\n',
    "web/package.json": '{ "name": "web", "dependencies": { "stripe": "1" } }\n',
    "web/a.ts": "export const a = 1;\n",
  };
  const stripeOnMain = (): Walk => {
    const w = new Walk(tmpDir(), REPO).begin({ name: "Shop" });
    w.say("c1:system:Stripe", "yes", { description: "Payments service" }).say("c1:system:Stripe~line", "yes", { label: "Sends payments to", way: "out" });
    w.say("c1:webhook:/webhooks/stripe", "system", { who: "card:c1:system:Stripe", label: "Confirms payments to" });
    w.bring("c1");
    for (const id of ["c2:api", "c2:web", "c2:nightly"]) w.say(id, "yes", { technology: "TypeScript", description: "A part." });
    return w;
  };

  it("has both ways in one draft, and nothing of it is asked after that", () => {
    const w = stripeOnMain();
    w.say(LINE, "yes", { label: "Sends payments to" });
    w.say(TOUCH, "parts", { parts: ticks(["card:c2:api"]), label: "Confirms payments to" });
    w.say("c2:ask:calls", "some", rows(row("card:c2:nightly", "el:stripe", "Pays refunds through")));
    expect(w.build("c2").held).toEqual([]);
    w.apply(w.drafts.list()[0]!.id).scan();
    expect(w.lines().filter((l) => l.includes("Stripe") && !l.includes("Shop"))).toEqual([
      "Stripe -> api: Confirms payments to",
      "nightly -> Stripe: Pays refunds through",
      "web -> Stripe: Sends payments to",
    ]);
    expect(w.card(TOUCH)).toMatchObject({ state: "inModel" });
    expect(asked(w, "c2").filter((id) => /Stripe|stripe|calls/.test(id))).toEqual([]);
    expect(w.section("c2").ready).toBe(0);
    expect(planProblems(w.plan())).toEqual([]);
  });

  it("none of them directly, and I don't know, are answers", () => {
    for (const choice of ["none", "dont-know"]) {
      const w = stripeOnMain().say(LINE, "yes", { label: "Sends payments to" }).say(TOUCH, choice);
      expect(w.build("c2").held).toEqual([]);
      w.apply(w.drafts.list()[0]!.id).scan();
      expect(w.lines().filter((l) => l.startsWith("Stripe ->"))).toEqual(["Stripe -> Shop: Confirms payments to"]);
      expect(w.card(TOUCH).state).toBe(choice === "none" ? "answered" : "unknown");
    }
  });
});

describe("a line that dp did not ask about", () => {
  const CALLS = "c2:ask:calls";
  const LINKED: Piece = { composeLinks: [{ path: "compose.yml", line: 3, from: "web", to: "api", by: "env", variable: "API_URL", scheme: "http" }] };
  const withBank = (...pieces: Piece[]): Interview =>
    new Interview([...PARTS, ...pieces], {
      model: modelOf(SHOP, outside("bank", { name: "Bank" }), outside("mill", { name: "Mill" }), line("shop", "bank", "Pays with"), line("bank", "shop", "Tells of refunds")),
    });

  it("can go to or from an outside system, and the question says so", () => {
    expect(withBank(LINKED).card(CALLS).question).toBe("Which parts talk to each other, or to an outside system, that dp did not ask about?");
    const i = withBank();
    expect(i.card(CALLS).question).toBe("dp found no line between the parts. Which of them talk to each other, or to an outside system that dp did not ask about?");
    for (const column of ["from", "to"])
      expect(offered(i, CALLS, column)).toEqual([
        ["card:c2:api", "api"],
        ["card:c2:web", "web"],
        ["el:bank", "Bank", "Outside systems"],
        ["el:mill", "Mill", "Outside systems"],
      ]);
    // Only this question offers them: no part of ours is the same as one, and nobody uses one directly.
    expect(optionsIn(i.card("c2:api"), "same.which")).toEqual(["card:c2:web"]);
  });

  it("is not asked about once more: only the way that is left is", () => {
    const i = withBank();
    expect(i.card("c2:touch:bank").question).toBe("Which parts talk to Bank?");
    expect(i.card("c2:touch:bank").choices[0]!.fields!.map((f) => f.key)).toContain("back");
    i.say(CALLS, "some", rows(row("card:c2:api", "el:bank", "Pays with")));
    expect(i.card("c2:touch:bank").question).toBe("Which parts does Bank call, or send something to?");
    i.say(CALLS, "some", rows(row("el:bank", "card:c2:web", "Tells of refunds")));
    const out = i.card("c2:touch:bank");
    expect(out.question).toBe("Which parts talk to Bank?");
    expect(out.choices[0]!.fields!.map((f) => f.key)).toEqual(["parts", "label"]);
    i.say(CALLS, "some", rows(row("card:c2:api", "el:bank", "Pays with"), row("el:bank", "card:c2:web", "Tells of refunds")));
    expect(i.find("c2:touch:bank")).toBeUndefined();
    expect(i.card(CALLS).state).toBe("answered");
    // A way that a row had is asked about again once the row is gone, also where the other one was answered in between.
    i.say(CALLS, "some", rows(row("card:c2:api", "el:bank", "Pays with"))).say("c2:touch:bank", "parts", { parts: ticks(["card:c2:web"]) });
    expect(i.card("c2:touch:bank").state).toBe("answered");
    i.say(CALLS, "none");
    expect(i.card("c2:touch:bank")).toMatchObject({ state: "changed", question: "Which parts talk to Bank?" });
  });

  const REPO: Repo = { "docker-compose.yml": "services:\n  api:\n    build: ./api\n  web:\n    build: ./web\n", "api/a.ts": "export const a = 1;\n", "web/a.ts": "export const a = 1;\n" };
  const SAYS = "“Bank” and “Mill” are both outside the system: say which part one of them talks to.";
  const between = (): Walk =>
    new Walk(tmpDir(), REPO)
      .edit((ws) => {
        createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells tea." });
        for (const name of ["Bank", "Mill"]) createElement(ws, { kind: "softwareSystem", name, description: "Not ours.", external: true });
      })
      .scan()
      .begin();

  it("is refused in words on its row between two outside systems", () => {
    const w = between();
    expect(refusal(() => w.say(CALLS, "some", rows(row("card:c2:api", "el:bank", "Pays with"), row("el:bank", "el:mill", "Pays for"))))).toEqual([
      { pointer: `/answers/${CALLS}/values/rows/1/to`, message: SAYS },
    ]);
    expect(w.answer(CALLS)).toBeUndefined();
    // One that got into the file by hand is asked again.
    w.say(CALLS, "some", rows(row("card:c2:api", "el:bank", "Pays with")));
    const i = withBank();
    i.answers = { [CALLS]: { choice: "some", values: rows(row("el:bank", "el:mill", "Pays for")), by: null, at: "2026-12-23T09:00:00.000Z" } };
    expect(i.card(CALLS)).toMatchObject({ state: "changed", note: SAYS.replace(/[“”]/g, "") });
  });

  it("is not asked about with one part alone, however many systems there are", () => {
    const i = new Interview([PARTS[0]!, files("api/a.ts")], { model: modelOf(SHOP, outside("bank"), outside("mill"), line("shop", "bank", "Pays with")) });
    expect(i.find(CALLS)).toBeUndefined();
    expect(i.find("c2:touch:bank")).toBeDefined();
  });
});

// ---------------------------------------------------------------- a pick that its list has no more

describe("what an answer picked around a container, when it is another kind of thing by now", () => {
  const DATA = "c3:ask:app:data";
  const inApp = (...more: Parameters<typeof modelOf>): Interview => new Interview([folders("src/web", "src/sales")], { model: modelOf(SHOP, APP, ...more) });

  it("is asked again: a store of main that is none any more, and a system that went", () => {
    const i = inApp(container("db", [], { archType: "database" }), outside("bank"));
    i.say(DATA, "some", rows(row("card:c3:src/web", "el:db"))).say("c3:ask:app:outside", "some", rows(row("card:c3:src/web", "el:bank", "Pays with")));
    expect([i.card(DATA).state, i.card("c3:ask:app:outside").state]).toEqual(["answered", "answered"]);
    i.model = modelOf(SHOP, APP, container("db", [], { archType: "service" }), container("files", [], { archType: "storage" }), outside("bank"));
    expect(i.card(DATA)).toMatchObject({ state: "changed", note: "“db” is not in the list any more." });
    expect(planProblems(i.plan())).toEqual([]);
    i.model = modelOf(SHOP, APP, container("db", [], { archType: "database" }), outside("post"));
    expect(i.card("c3:ask:app:outside")).toMatchObject({ state: "changed", note: "“bank” is not in the list any more." });
  });

  it("is asked again: a folder that is in two parts by now, and so is none itself", () => {
    const LAYERS = "c3:layers:src";
    const i = new Interview([folders("src/controllers", "src/services")], { model: modelOf(SHOP, APP, container("db", [], { archType: "database" })) });
    i.say(LAYERS, "apart")
      .say("c3:src/controllers", "yes")
      .say(DATA, "some", rows(row("card:c3:src/controllers", "el:db")));
    expect(i.card(DATA).state).toBe("answered");
    // While the question about the layers waits, the folder can still become a part.
    const { [LAYERS]: _taken, ...rest } = i.answers;
    i.answers = rest;
    expect(i.card(DATA).state).toBe("answered");
    i.say(LAYERS, "feature", rows({ name: "Orders", paths: "src" }, { name: "Bills", paths: "src" }));
    expect(i.card(DATA)).toMatchObject({ state: "changed", note: expect.stringMatching(/is not in the list any more\.$/) });
    expect(planProblems(i.plan())).toEqual([]);
    // In one part alone it is that part.
    i.say(LAYERS, "feature", rows({ name: "Orders", paths: "src" }, { name: "Bills" }));
    expect(i.card(DATA).state).toBe("answered");
  });

  it("is asked again: a part that was moved to another container", () => {
    const FOLDER = "c3:src/sales";
    const at = (home: string) => modelOf(SHOP, APP, container("site", ["site"]), component("routes", home, [], { name: "Routes" }));
    const i = new Interview([folders("src/web", "src/sales")], { model: at("app") });
    i.say(FOLDER, "part", { which: "el:routes" });
    expect(i.card(FOLDER).state).toBe("answered");
    // Its folder would go to a part of the other container, which has none of this code. It is on main still, so its name there is said.
    i.model = at("site");
    expect(i.card(FOLDER)).toMatchObject({ state: "changed", note: "“Routes” is not in the list any more." });
    expect(planProblems(i.plan())).toEqual([]);
  });

  it("is asked again: the one program at the top of the code, once other parts have the code", () => {
    const [ROOT, STORES] = ["c2:ask:root", "c2:ask:stores"];
    const i = new Interview([files("main.py", "jobs/a.py")], { model: modelOf(SHOP) });
    i.say(ROOT, "one", { name: "Shop", technology: "Python", description: "All of it." }).say(STORES, "some", rows({ name: "Ledger", kind: "database", by: `card:${ROOT}`, what: "Writes to" }));
    expect(i.card(STORES).state).toBe("answered");
    i.model = modelOf(SHOP, container("jobs", ["jobs"]));
    // Its card is done, so no draft can make it: nothing waits for it.
    expect(i.card(ROOT).state).toBe("inModel");
    expect(i.card(STORES)).toMatchObject({ state: "changed", note: expect.stringMatching(/is not in the list any more\.$/) });
    expect(i.ids("c2").filter((id) => id.startsWith(`${ROOT}~`))).toEqual([]);
    expect(planProblems(i.plan())).toEqual([]);
  });

  it("is asked again: a folder whose own part was deleted, while the parts in it have all its code", () => {
    const [LIBS, TOOLS] = ["c2:folder:libs", "c2:folder:tools"];
    const web = container("web", ["web"]);
    const i = new Interview([service("web", 1, { folder: "web" }), files("web/a.ts", "libs/ui/a.ts", "tools/a.ts")], { model: modelOf(SHOP, web) });
    i.say(LIBS, "own", { name: "Libraries", technology: "TypeScript", description: "Shared code." }).say(TOOLS, "part", { which: `card:${LIBS}` });
    expect(i.card(TOOLS).state).toBe("answered");
    // What it had is in a part of its own by now, so the question about it is done and no draft makes it again.
    i.model = modelOf(SHOP, web, container("ui", ["libs/ui"]));
    expect(i.card(LIBS).state).toBe("inModel");
    expect(i.card(TOOLS)).toMatchObject({ state: "changed", note: expect.stringMatching(/is not in the list any more\.$/) });
    expect(planProblems(i.plan())).toEqual([]);
  });

  it("is asked again: a row that was a database, and is another system now", () => {
    const READS = "c3:ask:app:reads";
    const w = new Walk(tmpDir(), { "meter.py": "print(1)\n" })
      .edit((ws, sc) => {
        const shop = createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells tea." });
        updateElement(ws, sc, createElement(ws, { kind: "container", parentId: shop, name: "app", description: "All of it.", technology: "Python" }), { codePaths: ["."] });
      })
      .scan()
      .begin();
    w.say("c3:ask:app:missing", "some", rows({ name: "Reader", path: "meter.py" }));
    w.say(READS, "some", rows({ name: "Prices", kind: "database", way: "in" }));
    w.say(DATA, "some", rows(row("card:c3:ask:app:missing#reader", `card:${READS}#prices`)));
    expect(w.card(DATA).state).toBe("answered");
    w.say(READS, "some", rows({ name: "Prices", kind: "system", way: "in" }));
    expect(w.card(DATA)).toMatchObject({ state: "changed", note: "“prices” is not in the list any more." });
    expect(planProblems(w.plan())).toEqual([]);
    // Nothing of it goes into the draft until it is answered again.
    w.say("c3:ask:app:missing#reader~about", "set", { description: "Reads the file." });
    w.bring("c3:app");
    expect(w.lines()).toEqual(["app -> Prices: Reads from"]);
    expect(w.card(DATA).state).toBe("changed");
  });
});
