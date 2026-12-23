/** Names in the import interview (COD-17, Wave 15a): one name is one thing whatever its kind, a name in any alphabet is a safe part of a card's ID, a part keeps the name its question has after its draft, a ticked file that is gone is no part, and what cannot be made is held with a reason. Also the evidence lists as a person's hand can leave them. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createElement, deleteElement, moveElement, updateElement } from "../../src/core/modelEdits.js";
import { cardIds, rowKey, typedThings } from "../../src/import/interviewFamilies.js";
import type { InterviewValue } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { ticks } from "./interviewPlanFixture.js";
import { planProblems, Walk, type Repo } from "./interviewWalkFixture.js";

const rows = (...list: Record<string, string>[]): Record<string, InterviewValue> => ({ rows: list });
const row = (from: string, to: string, what: string): Record<string, string> => ({ from, to, what });

const atC2 = (repo: Repo): Walk =>
  new Walk(tmpDir(), repo)
    .edit((ws) => void createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells tea." }))
    .scan()
    .begin();
/** The container "app" of "Shop" is on main with this code. */
const inside = (repo: Repo, codePaths: string[] = ["."]): Walk =>
  new Walk(tmpDir(), repo)
    .edit((ws, sc) => {
      const shop = createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells tea." });
      updateElement(ws, sc, createElement(ws, { kind: "container", parentId: shop, name: "app", description: "All of it.", technology: "Python" }), { codePaths });
    })
    .scan()
    .begin();
/** The options of a column of a question that takes rows, by label. */
const offered = (w: Walk, id: string, column: string): Record<string, string> => {
  const f = w
    .card(id)
    .choices.flatMap((c) => c.fields ?? [])
    .find((x) => x.kind === "rows");
  const options = f?.kind === "rows" ? f.columns.find((c) => c.key === column)?.options : undefined;
  return Object.fromEntries((options ?? []).map((o) => [o.label, o.id]));
};
const asked = (w: Walk, section: string): string[] =>
  w
    .section(section)
    .cards.filter((c) => c.state === "open")
    .map((c) => c.id);

const ONE: Repo = { "meter.py": "import csv\n\ncsv.reader(open('meter.csv'))\n" };
const READS = "c3:ask:app:reads";
const MISSING = "c3:ask:app:missing";
const WIRING = "c3:ask:app:wiring";
const FILES = "c3:ask:app:files";
const taken = (name: string): string => `The name “${name}” is taken here by another kind of thing. Give one of them another name.`;

describe("one name for two kinds of thing", () => {
  it("in one answer: the first row is made, the second waits with a reason, and the draft is made", () => {
    const w = inside(ONE).say(READS, "some", rows({ name: "Prices", kind: "storage", way: "in" }, { name: "prices", kind: "system", way: "out" }, { name: "Bills", kind: "storage", way: "out" }));
    const things = typedThings(READS, w.answer(READS)!);
    expect(things.map((t) => [t.name, t.type, t.clash === true])).toEqual([
      ["Prices", "container", false],
      ["prices", "system", true],
      ["Bills", "container", false],
    ]);
    const r = w.build("c3:app");
    expect(r.held).toEqual([{ card: READS, why: taken("prices") }]);
    w.apply(r.draftId).scan();
    expect(w.names()).toEqual(["Bills", "Prices", "Shop", "app"]);
    expect(w.lines()).toEqual(["app -> Bills: Writes to", "app -> Prices: Reads from"]);
    expect(planProblems(w.plan())).toEqual([]);
  });

  it("two rows of one kind are one thing", () => {
    const w = inside(ONE).say(READS, "some", rows({ name: "Prices", kind: "storage", way: "in" }, { name: "prices ", kind: "database", way: "in" }));
    expect(typedThings(READS, w.answer(READS)!).some((t) => t.clash)).toBe(false);
    expect(w.build("c3:app").held).toEqual([]);
  });

  it("our own system typed as another system is none to pick, and is held with a reason", () => {
    const w = inside(ONE).say(MISSING, "some", rows({ name: "Reader" }));
    w.say(READS, "some", rows({ name: "shop", kind: "system", way: "in" }, { name: "Post", kind: "system", way: "out" }));
    expect(Object.keys(offered(w, "c3:ask:app:outside", "to"))).toEqual(["Post"]);
    expect(w.ids("c3:app").filter((id) => id.startsWith(`${READS}#`))).toEqual([`${READS}#post~about`]);
    const r = w.build("c3:app");
    expect(r.held).toEqual([{ card: READS, why: "There can be no line between app and Shop: they are the same, or one is inside the other." }]);
    w.apply(r.draftId).scan();
    expect(w.names()).toEqual(["Post", "Reader", "Shop", "app"]);
  });

  it("a row that gets another kind after its draft is a new thing, asked about for itself, and never the one on main", () => {
    const w = inside(ONE).say(READS, "some", rows({ name: "Prices", kind: "storage", way: "in" }));
    w.bring("c3:app");
    w.say(READS, "some", rows({ name: "Prices", kind: "system", way: "in" }));
    expect(planProblems(w.plan())).toEqual([]);
    expect(w.card(`${READS}#prices~about`).state).toBe("open");
    w.say(`${READS}#prices~about`, "set", { description: "Knows the prices." });
    w.bring("c3:app");
    const prices = w.elements().filter((e) => e.name === "Prices");
    expect(prices.map((e) => [e.kind, e.description]).sort()).toEqual([
      ["container", "File or folder"],
      ["system", "Knows the prices."],
    ]);
  });
});

describe("one name typed in two questions", () => {
  it("is one thing, and what was said of it stays when the second row comes later", () => {
    const w = atC2({ "a.js": "1\n" });
    const [first, second] = ["c1:ask:company#billing", "c1:ask:inbound#billing"];
    w.say("c1:ask:inbound", "some", rows({ name: "Billing", what: "Sends bills to" }));
    w.say(`${second}~about`, "set", { description: "Writes the bills." });
    w.say("c1:ask:company", "some", rows({ name: "billing", what: "Asks for orders", way: "in" }));
    expect(asked(w, "c1").filter((id) => id.endsWith("~about"))).toEqual([]);
    expect(w.card(`${second}~about`).state).toBe("answered");
    expect(w.find(`${first}~about`)).toBeUndefined();
    w.bring("c1");
    expect(w.elements().filter((e) => /^billing$/i.test(e.name))).toHaveLength(1);
    expect(w.elements().find((e) => /^billing$/i.test(e.name))!.description).toBe("Writes the bills.");
    expect(asked(w, "c1").filter((id) => id.endsWith("~about"))).toEqual([]);
    expect(planProblems(w.plan())).toEqual([]);
  });
});

describe("our own system when it is gone from main", () => {
  const withBilling = (): Walk => {
    const w = new Walk(tmpDir(), { "a.js": "1\n" }).begin();
    w.say("c1:ask:company", "some", rows({ name: "Billing", what: "Sends bills to", way: "in" }));
    w.bring("c1");
    return w;
  };
  it("is made again, and the only other system there is does not take its place", () => {
    const w = withBilling();
    w.edit((ws) => deleteElement(ws, w.element("Shop").id));
    expect(w.plan().own).toEqual({ id: null, name: "Shop", sure: true });
    w.say("about:name", "set", { name: "Shop" });
    w.bring("c1");
    expect(w.names()).toEqual(["Billing", "Shop"]);
    expect(w.lines()).toEqual(["Billing -> Shop: Sends bills to"]);
    expect(w.plan().own).toMatchObject({ name: "Shop", sure: true });
  });
  it("is asked about when somebody drew another one, and is the one under a new name", () => {
    const w = withBilling();
    w.edit((ws, sc) => updateElement(ws, sc, w.element("Shop").id, { name: "Tea shop" }));
    expect(w.plan().own).toMatchObject({ name: "Tea shop", sure: true });
    w.edit((ws) => {
      deleteElement(ws, w.element("Tea shop").id);
      createElement(ws, { kind: "softwareSystem", name: "Kiosk" });
    });
    expect(w.plan().own.sure).toBe(false);
    expect(w.card("about:own-system").state).toBe("open");
  });
});

describe("a name with a mark of dp's own IDs", () => {
  it("gives a key without that mark", () => {
    for (const name of ["Склад > x", "支払い/返金", "支払い#2", "Склад~about", "a/b", "C#"]) expect(rowKey(MISSING, name).slice(MISSING.length + 1), name).not.toMatch(/[#/>~]/);
    // The marks that dp wrote before stay as they were for names in this alphabet.
    expect(rowKey(MISSING, "Order desk")).toBe(`${MISSING}#order-desk`);
  });

  it("gets its line, its description and its place on main like any other", () => {
    const names = ["Склад > x", "支払い/返金", "支払い#2", "Склад~about"];
    const w = inside(ONE).say(MISSING, "some", rows(...names.map((name) => ({ name }))));
    const from = offered(w, WIRING, "from");
    expect(Object.keys(from).sort()).toEqual([...names].sort());
    expect(new Set(Object.values(from)).size).toBe(names.length);
    for (const name of names) expect(asked(w, "c3:app")).toContain(`${from[name]!.slice("card:".length)}~about`);
    w.say(WIRING, "some", rows(row(from[names[0]!]!, from[names[1]!]!, "Sends to"), row(from[names[2]!]!, from[names[3]!]!, "Pays")));
    expect(w.build("c3:app").held).toEqual([]);
    w.apply(w.drafts.list()[0]!.id).scan();
    expect(w.lines()).toEqual([`${names[0]} -> ${names[1]}: Sends to`, `${names[2]} -> ${names[3]}: Pays`].sort());
    expect(w.names()).toEqual([...names, "Shop", "app"].sort());
    expect(planProblems(w.plan())).toEqual([]);
    // Its answers still name it: nothing is made twice.
    expect(w.card(WIRING).state).not.toBe("open");
  });

  it("of a layer has the lines of its folders", () => {
    const repo = Object.fromEntries(["controllers", "services", "orders"].flatMap((d) => [1, 2].map((n) => [`src/${d}/${n}.py`, d === "controllers" ? `from src.services import s${n}\n` : ""])));
    const w = inside({ ...repo, "src/services/s1.py": "", "src/services/s2.py": "" }, ["src"]);
    const layers = "c3:layers:src";
    if (!w.find(layers)) throw new Error("the layers card is gone");
    w.say(layers, "feature", rows({ name: "Склад > x", paths: "src/services" }, { name: "Двери", paths: "src/controllers" }));
    const line = w.section("c3:app").cards.filter((c) => c.id.startsWith("c3:line:"));
    expect(line.map((c) => c.question)).toEqual(["Does Двери call Склад > x?"]);
    w.approve("c3:app");
    w.bring("c3:app");
    expect(w.lines()).toEqual(["Двери -> Склад > x: Calls"]);
  });
});

describe("a part that has the code of an answered folder", () => {
  /** What is still asked about the part, by its ID without the end. */
  const about = (w: Walk, section: string): string[] => asked(w, section).filter((id) => id.includes("~") && !id.startsWith("c3:ask"));

  it("keeps the ID of its question after the draft, at C2", () => {
    const REPO: Repo = { "api/package.json": '{"name":"api","scripts":{"start":"node a"}}', "api/a.js": "1\n", "jobs/a.js": "1\n", "jobs/b.js": "2\n" };
    const runner = "c2:ask:elsewhere#runner";
    for (const [card, choice, folder] of [
      ["c2:folder:jobs", "part", "jobs"],
      ["c2:api", "same", "api"],
    ] as const) {
      const w = atC2(REPO).say("c2:ask:elsewhere", "some", rows({ name: "Runner" }));
      w.say(card, choice, { which: `card:${runner}` });
      expect(about(w, "c2")).toContain(`${runner}~about`);
      w.say(`${runner}~about`, "dont-know");
      const before = about(w, "c2");
      w.bring("c2");
      // "The same as another" moves no code: a person does that on main.
      if (choice === "same") w.edit((ws, sc) => updateElement(ws, sc, w.element("Runner").id, { codePaths: [folder] })).scan();
      expect(w.element("Runner").properties?.["dp.code.paths"], card).toBe(JSON.stringify([folder]));
      expect(
        about(w, "c2").filter((id) => !before.includes(id)),
        card,
      ).toEqual([]);
      expect(w.card(`${runner}~about`).state, card).toBe("unknown");
      expect(planProblems(w.plan())).toEqual([]);
    }
  });

  it("keeps the ID of its question after the draft, at C3", () => {
    for (const [choice, values] of [
      ["no", {}],
      ["part", { which: `card:${MISSING}#order-desk` }],
    ] as const) {
      const w = inside({ "app/orders/1.py": "", "app/orders/2.py": "", "app/stock/1.py": "", "app/stock/2.py": "" }, ["app"]);
      w.say(MISSING, "some", rows({ name: "Order desk", path: "app/orders" }))
        .say("c3:app/orders", choice, values)
        .say("c3:app/stock", "yes");
      const desk = `${MISSING}#order-desk`;
      w.say(`${desk}~about`, "dont-know").say(`${desk}~files`, "dont-know");
      const before = about(w, "c3:app");
      w.bring("c3:app");
      expect(
        about(w, "c3:app").filter((id) => !before.includes(id)),
        choice,
      ).toEqual([]);
      expect(w.card(`${desk}~files`).state, choice).toBe("unknown");
    }
  });
});

describe("a ticked file", () => {
  const FLAT: Repo = {
    "app/main.ts": 'import { place } from "./orders.js";\nplace(1);\n',
    "app/orders.ts": 'import { pay } from "./pay.js";\nexport const place = (x: unknown) => pay(x);\n',
    "app/pay.ts": "export const pay = (x: unknown) => x;\n",
  };
  const ticked = (): Walk => inside(FLAT, ["app"]).say(FILES, "some", { files: ticks(["app/main.ts", "app/orders.ts", "app/pay.ts"]) });
  /** All that the section says, but not the person's own answer. */
  const names = (w: Walk): string => JSON.stringify(w.section("c3:app").cards.filter((c) => c.id !== FILES)) + JSON.stringify(w.card(FILES).choices);

  it("that was closed since is no part, and no list or card names it", () => {
    const w = ticked();
    expect(names(w)).toMatch(/\bpay\b/);
    w.say("about:closed", "yes", { globs: "app/pay.ts" });
    expect(names(w)).not.toMatch(/\bpay\b/i);
    expect(
      w
        .section("c3:app")
        .cards.filter((c) => c.id.startsWith("c3:line:"))
        .map((c) => c.id),
    ).toEqual(["c3:line:app/main.ts>app/orders.ts"]);
    w.scan();
    expect(names(w)).not.toMatch(/\bpay\b/i);
    expect(w.card(FILES).state).toBe("changed");
    w.say(FILES, "some", { files: ticks(["app/main.ts", "app/orders.ts"]) });
    w.approve("c3:app");
    w.bring("c3:app");
    expect(w.names()).toEqual(["Shop", "app", "main", "orders"]);
  });

  it("that is gone from the code is no part", () => {
    const w = ticked();
    w.change({ "app/pay.ts": null }).scan();
    expect(names(w)).not.toMatch(/\bpay\b/i);
    w.say(FILES, "some", { files: ticks(["app/main.ts", "app/orders.ts"]) });
    w.approve("c3:app");
    w.bring("c3:app");
    expect(w.names()).toEqual(["Shop", "app", "main", "orders"]);
  });

  it("that became a part stays one when its file goes", () => {
    const w = ticked();
    w.approve("c3:app");
    w.bring("c3:app");
    w.change({ "app/pay.ts": null }).scan();
    expect(w.lines()).toEqual(["main -> orders: Calls", "orders -> pay: Calls"]);
    expect(asked(w, "c3:app").filter((id) => id.startsWith("c3:line:"))).toEqual([]);
    expect(planProblems(w.plan())).toEqual([]);
  });

  it("whose part is deleted on main is asked about again, and one that is renamed there is not", () => {
    const w = ticked();
    w.approve("c3:app");
    w.bring("c3:app");
    w.edit((ws, sc) => updateElement(ws, sc, w.element("orders").id, { name: "Ordering" }));
    w.edit((ws) => deleteElement(ws, w.element("pay").id));
    w.scan();
    expect(w.card(FILES)).toMatchObject({ state: "changed", note: "“pay” came into the model from this answer and is not there any more. Answer it again to bring it back." });
    expect(w.section("c3:app").ready).toBe(0);
    w.say(FILES, "some", { files: ticks(["app/main.ts", "app/orders.ts", "app/pay.ts"]) });
    w.approve("c3:app");
    w.bring("c3:app");
    expect(w.names()).toEqual(["Ordering", "Shop", "app", "main", "pay"]);
    expect(w.lines()).toEqual(["Ordering -> pay: Calls", "main -> Ordering: Calls"]);
  });
});

describe("who uses a store", () => {
  const workload = (kind: string, name: string, image: string): string =>
    `apiVersion: apps/v1\nkind: ${kind}\nmetadata:\n  name: ${name}\nspec:\n  template:\n    spec:\n      containers:\n        - name: ${name}\n          image: ${image}\n`;
  const REPO: Repo = {
    "k8s/api.yaml": workload("Deployment", "api", "acme/api:1"),
    "k8s/db.yaml": workload("StatefulSet", "db", "postgres:16"),
    "api/package.json": '{"name":"api","scripts":{"start":"node a"}}',
    "api/a.js": "1\n",
  };
  const CALLS = "c2:ask:calls";

  it("is asked when no line reaches it, also with one part: a Kubernetes file does not say", () => {
    const w = atC2(REPO);
    expect(w.card(CALLS).question).toBe("dp found no line between the parts. Which of them talk to each other, or to an outside system that dp did not ask about?");
    w.approve("c2");
    w.say(CALLS, "some", rows(row("card:c2:api", "card:c2:db", "Reads from and writes to")));
    w.bring("c2");
    expect(w.lines()).toEqual(["api -> db: Reads from and writes to"]);
  });

  it("is not asked again of a store a person typed: its row has a cell for that", () => {
    const { "k8s/db.yaml": _db, ...api } = REPO;
    const w = atC2(api);
    expect(w.find(CALLS)).toBeUndefined();
    for (const by of [{}, { by: "card:c2:api", what: "Writes to" }] as Record<string, string>[]) {
      w.say("c2:ask:stores", "some", rows({ name: "Files", kind: "storage", ...by }));
      expect(w.find(CALLS), JSON.stringify(by)).toBeUndefined();
    }
    w.approve("c2");
    w.bring("c2");
    expect(w.find(CALLS)).toBeUndefined();
    expect(w.lines()).toEqual(["api -> Files: Writes to"]);
  });
});

describe("a package that is remembered", () => {
  const REPO: Repo = { "package.json": '{"name":"shop","dependencies":{"libfoo":"1"}}', "a.js": "1\n" };
  const dep = cardIds.package("npm", "libfoo");
  const foo = cardIds.system("Foo");
  const remembered = (): Walk =>
    atC2(REPO)
      .say(cardIds.packages("."), "some", { items: ticks(["npm:libfoo"]) })
      .say(dep, "system", { name: "Foo", remember: ticks(["yes"]) })
      .say(`${dep}~line`, "yes", { label: "Books with" });

  it("takes its description along when it is on main already", () => {
    const w = remembered();
    const r = w.build("c1");
    w.apply(r.draftId);
    w.say(`${dep}~about`, "set", { description: "Prints the labels." }).scan();
    expect(w.find(`${dep}~about`)).toBeUndefined();
    expect(w.answer(`${foo}~about`)).toMatchObject({ choice: "set", values: { description: "Prints the labels." } });
    expect(w.card(`${foo}~about`).state).toBe("answered");
    w.bring("c1");
    expect(w.element("Foo").description).toBe("Prints the labels.");
  });

  it("takes the answers “I don't know” along: nothing is asked again", () => {
    const w = remembered().say(`${dep}~line`, "dont-know").say(`${dep}~about`, "dont-know").scan();
    expect([w.answer(`${foo}~line`)?.choice, w.answer(`${foo}~about`)?.choice]).toEqual(["dont-know", "dont-know"]);
    expect(asked(w, "c1").filter((id) => id.includes("Foo") || id.includes("libfoo"))).toEqual([]);
  });
});

describe("the scan's new lists, changed by hand or from before", () => {
  const FLAT: Repo = { "app/main.ts": 'import { place } from "./orders.js";\nplace(1);\n', "app/orders.ts": "export const place = (x: unknown) => x;\n" };
  const LINE = "c3:line:app/main.ts>app/orders.ts";
  const evidence = (w: Walk): string => path.join(w.dir, "architecture", "import", "evidence.json");
  const change = (w: Walk, fn: (ev: Record<string, unknown>) => void): void => {
    const ev = JSON.parse(fs.readFileSync(evidence(w), "utf-8")) as Record<string, unknown>;
    fn(ev);
    fs.writeFileSync(evidence(w), JSON.stringify(ev));
  };
  const ticked = (): Walk => inside(FLAT, ["app"]).say(FILES, "some", { files: ticks(["app/main.ts", "app/orders.ts"]) });

  it("that are missing or no list give no line and break nothing", () => {
    expect(ticked().find(LINE)).toBeDefined();
    for (const value of [undefined, null, "x", {}]) {
      const w = ticked();
      change(w, (ev) => Object.assign(ev, { fileImports: value, workloads: value }));
      expect(w.find(LINE), JSON.stringify(value)).toBeUndefined();
      expect(w.card(WIRING).question).toMatch(/^dp found no line between the parts/);
      expect(planProblems(w.plan())).toEqual([]);
      w.scan();
      expect(w.find(LINE)).toBeDefined();
    }
  });

  it("with paths that are no part of the code, or one twice, add nothing", () => {
    const w = ticked();
    change(w, (ev) => {
      const [good] = ev.fileImports as unknown[];
      ev.fileImports = [["../../etc/passwd", "app/orders.ts", "/etc/passwd", 1, "x"], ["__proto__", "constructor", "__proto__", 1], ["app/main.ts", "app/main.ts", "app/main.ts", 1], good, good];
      ev.workloads = [{ path: "__proto__", line: 1, name: "__proto__", kind: "x", image: "constructor" }];
    });
    expect(
      w
        .section("c3:app")
        .cards.filter((c) => c.id.startsWith("c3:line:"))
        .map((c) => c.id),
    ).toEqual([LINE]);
    expect(planProblems(w.plan())).toEqual([]);
  });
});

describe("which parts talk to an outside system, when main changes", () => {
  const REPO: Repo = { "a.py": "1\n" };
  const TOUCH = "c2:touch:bank";
  const atBank = (systems: string[]): Walk => {
    const w = new Walk(tmpDir(), REPO, {
      model: (ws) => {
        const shop = createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells tea." });
        createElement(ws, { kind: "container", parentId: shop, name: "app", description: "All.", technology: "Python" });
      },
    }).begin();
    w.say("c1:ask:outside", "some", rows(...systems.map((name) => ({ name, what: "Pays through", way: "out" }))));
    w.bring("c1");
    return w;
  };

  it("one part and many systems are one page of rows, and one draft", () => {
    const systems = Array.from({ length: 20 }, (_, n) => `Bank ${n + 1}`);
    const w = atBank(systems);
    const cards = w.section("c2").cards.filter((c) => c.id.startsWith("c2:touch:"));
    expect(cards).toHaveLength(20);
    expect(w.section("c2").pages.filter((p) => p.cards.some((id) => id.startsWith("c2:touch:")))).toHaveLength(1);
    for (const c of cards) w.say(c.id, "parts", { parts: ticks(["el:app"]), label: "Pays through" });
    w.bring("c2");
    expect(w.lines().filter((l) => l.startsWith("app -> "))).toHaveLength(20);
    expect(asked(w, "c2").filter((id) => id.startsWith("c2:touch:"))).toEqual([]);
  });

  it("a system that goes from main takes its question along, answered or not", () => {
    for (const answer of [false, true]) {
      const w = atBank(["Bank", "Post"]);
      if (answer) w.say(TOUCH, "parts", { parts: ticks(["el:app"]), label: "Pays through" });
      w.edit((ws) => deleteElement(ws, w.element("Bank").id));
      expect(w.find(TOUCH)).toBeUndefined();
      expect(w.find("c2:touch:post")).toBeDefined();
      expect(w.plan().dropped).toEqual([]);
      expect(planProblems(w.plan())).toEqual([]);
    }
  });
});

describe("a component that was moved to another container on main", () => {
  it("is made no second time by either section", () => {
    const REPO: Repo = { "a/orders/1.py": "", "a/orders/2.py": "", "a/stock/1.py": "", "a/stock/2.py": "", "b/pay/1.py": "", "b/pay/2.py": "" };
    const w = new Walk(tmpDir(), REPO)
      .edit((ws, sc) => {
        const shop = createElement(ws, { kind: "softwareSystem", name: "Shop", description: "x" });
        for (const name of ["a", "b"]) updateElement(ws, sc, createElement(ws, { kind: "container", parentId: shop, name, description: "d", technology: "Python" }), { codePaths: [name] });
      })
      .scan()
      .begin()
      .say("c3:ask:choose", "set", { containers: ticks(["el:a", "el:b"]) });
    w.approve("c3:a");
    w.bring("c3:a");
    w.edit((ws) => moveElement(ws, w.element("Stock").id, w.element("b").id)).scan();
    expect(planProblems(w.plan())).toEqual([]);
    w.approve("c3:b");
    w.bring("c3:b");
    expect(w.names()).toEqual(["Orders", "Pay", "Shop", "Stock", "a", "b"]);
    expect(w.section("c3:a").ready).toBe(0);
  });
});
