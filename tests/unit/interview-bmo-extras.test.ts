/** What BMO found and dp did not, as cards of the import interview (COD-17, COD-03, Wave 15b): a "yes" is kept with all its card showed and becomes one object or line with that and nothing more, a "no" is kept without a word of BMO's, and dp's own cards and lists stay byte for byte. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createElement, deleteElement } from "../../src/core/modelEdits.js";
import { ChecklistStore, checklistPath } from "../../src/core/checklist.js";
import { changeIgnore } from "../../src/import/importStatus.js";
import { readEvidence } from "../../src/import/scan.js";
import { laterCards, planInterview } from "../../src/import/interview.js";
import { InterviewBuildRefused } from "../../src/import/interviewBuild.js";
import { bmoIds, cardIds, familyOf } from "../../src/import/interviewFamilies.js";
import { interviewPath, parseInterview, readInterview } from "../../src/import/interviewState.js";
import { TEXTS } from "../../src/import/interviewTexts.js";
import type { FilledCard, InterviewSection } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { between, BmoWalk, Refused, thing } from "./interviewBmoFixture.js";
import { put, REPOS, Walk } from "./interviewWalkFixture.js";

const start = (repo = "a monorepo"): BmoWalk => new BmoWalk(tmpDir(), REPOS[repo]!).begin({ who: ["customers"] });
const inC2 = (): BmoWalk => {
  const w = start();
  w.approve("c1");
  w.bring("c1");
  return w;
};
const inC3 = (): BmoWalk => {
  const w = inC2();
  w.say("c2:shop-api", "yes").bring("c2");
  return w;
};
const yes = (w: BmoWalk, id: string): BmoWalk => w.say(id, "yes", w.shown(id));
/** The plan of a computer that has the answers and never had BMO's file. */
const elsewhere =
  (w: BmoWalk): Walk["plan"] =>
  () =>
    Walk.prototype.plan.call(w);
const cardsOf = (sections: readonly InterviewSection[], id: string) => sections.find((s) => s.id === id)!.cards;
const refusal = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (e instanceof Refused) return e.message;
    throw e;
  }
  return "";
};
const choices = (c: FilledCard): string[] => c.choices.map((x) => x.key);

const warehouse = thing("c1", "system", "Warehouse", {
  external: true,
  description: "Packs and sends the tea.",
  cites: [{ kind: "file", path: "CODEOWNERS", lines: [1, 2], text: "* @shop/platform" }],
});
const courier = thing("c1", "person", "Courier", { description: "Takes the parcels." });
const out = between("c1", "own", `card:${warehouse.id}`, "Sends orders to", { technology: "HTTPS" });

describe("the card", () => {
  it("shows everything an answer would write, prefilled, and is marked as BMO's", () => {
    const w = start();
    w.found = { c1: [warehouse, out] };
    const c = w.card(warehouse.id);
    expect(c).toMatchObject({ group: "bmo", basis: "bmo", backed: false, state: "open", question: 'BMO found the outside system "Warehouse". Is it part of the picture?' });
    expect(choices(c)).toEqual(["yes", "no"]);
    expect(w.shown(warehouse.id)).toEqual({ name: "Warehouse", description: "Packs and sends the tea." });
    expect(c.saw).toEqual([{ text: "* @shop/platform", path: "CODEOWNERS", line: 1 }]);
    const line = w.card(out.id);
    expect(line.question).toBe('BMO found a line from "Shop" to "Warehouse". Is it right?');
    expect(w.shown(out.id)).toEqual({ label: "Sends orders to", technology: "HTTPS" });
  });

  it("stands on one page, last in its section, things before lines", () => {
    const w = start();
    const before = w.section("c1");
    w.found = { c1: [out, warehouse, courier] };
    const s = w.section("c1");
    expect(s.groups.at(-1)).toEqual({ id: "bmo", step: 3, title: "BMO found these too" });
    expect(s.pages.at(-1)).toMatchObject({ id: "rows:bmo", title: "Which of these belong in the picture?", cards: [courier.id, warehouse.id, out.id] });
    expect(s.pages.length).toBe(before.pages.length + 1);
    expect(s.counts.cards.total).toBe(before.counts.cards.total + 3);
    expect(s.counts.total).toBe(before.counts.total + 1);
  });

  it("says when BMO is not sure", () => {
    const w = start();
    w.found = { c1: [courier] };
    const sure = w.card(courier.id).why;
    w.found = { c1: [{ ...courier, unsure: true }] };
    expect(w.card(courier.id).why).not.toBe(sure);
    expect(w.card(courier.id).why).toMatch(/not sure/);
  });

  it("dp's own cards, lists, groups and pages keep their bytes, in every section", () => {
    const w = inC3();
    const plain = w.plan();
    const container = "c3:shop-api";
    w.found = {
      c1: [warehouse, courier, out],
      c2: [thing("c2", "container", "Nightly job", { codePaths: ["packages/config"] }), between("c2", "el:shop-api", "card:bmo:c2:object:nightly-job", "Starts")],
      [container]: [thing(container, "component", "Refunds", { codePaths: ["apps/api/src/payments"] })],
    };
    const with_ = w.plan();
    expect(with_.sections.map((s) => s.id)).toEqual(plain.sections.map((s) => s.id));
    for (const [n, s] of with_.sections.entries()) {
      const was = plain.sections[n]!;
      const extra = (w.found[s.id]?.length ?? 0) > 0;
      expect(extra ? s.pages.pop()?.id : "rows:bmo").toBe("rows:bmo");
      expect(extra ? s.groups.pop()?.id : "bmo").toBe("bmo");
      const cards = s.cards.filter((c) => c.basis !== "bmo");
      for (const key of ["groups", "pages", "lists", "title", "waiting", "state"] as const) expect(JSON.stringify(s[key]), `${s.id} ${key}`).toBe(JSON.stringify(was[key]));
      expect(JSON.stringify(cards), s.id).toBe(JSON.stringify(was.cards));
      expect(s.cards.length).toBe(was.cards.length + (w.found[s.id]?.length ?? 0));
    }
    expect([...with_.proposals].filter(([id]) => !id.startsWith("bmo:"))).toEqual([...plain.proposals]);
  });

  it("nothing is asked in a section that is not open yet, and nothing of another section", () => {
    const w = start();
    w.found = { c2: [thing("c2", "container", "Nightly job")], c1: [thing("c2", "container", "Lost")] };
    expect(w.section("c2").state).toBe("waiting");
    expect(w.plan().sections.flatMap((s) => s.cards.filter((c) => c.id.startsWith("bmo:")))).toEqual([]);
  });

  it("nor in a level somebody made final: only what is answered stays there to read", () => {
    const w = start();
    w.found = { c1: [warehouse, courier] };
    yes(w, courier.id);
    const c1 = planInterview({ ...w.inputs(), levels: { c1: true, c2: false, c3: false, c4: false } }).sections.find((s) => s.id === "c1")!;
    expect(c1.state).toBe("final");
    expect(c1.cards.filter((c) => c.basis === "bmo").map((c) => c.id)).toEqual([courier.id]);
  });
});

describe("yes", () => {
  it("is saved, built and applied on a computer without BMO's file, and is in the model then", () => {
    const w = start();
    w.found = { c1: [warehouse, courier, out] };
    for (const f of [warehouse, courier, out]) yes(w, f.id);
    expect(w.answer(warehouse.id)).toMatchObject({
      choice: "yes",
      values: { name: "Warehouse", description: "Packs and sends the tea." },
      taken: { name: "bmo", description: "bmo" },
      bmo: { kind: "object", type: "system", name: "Warehouse", external: true, cites: [{ kind: "file", path: "CODEOWNERS", lines: [1, 2], text: "* @shop/platform" }] },
    });
    expect(w.answer(out.id)).toMatchObject({ bmo: { kind: "line", from: "own", to: `card:${warehouse.id}` }, taken: { label: "bmo", technology: "bmo" } });

    w.found = {};
    expect(w.inputs().bmo).toBeUndefined();
    const there = cardsOf(elsewhere(w)().sections, "c1").filter((c) => c.basis === "bmo");
    expect(there.map((c) => [c.id, c.state])).toEqual([courier, warehouse, out].map((f) => [f.id, "answered"]));
    expect(w.section("c1").ready).toBeGreaterThanOrEqual(3);

    const r = w.build("c1");
    expect(r.held).toEqual([]);
    const file = w.importFile(r.draftId);
    const o = file.objects.find((x) => x.name === "Warehouse")!;
    expect(o).toMatchObject({ type: "system", external: true, description: "Packs and sends the tea." });
    expect(o.evidence).toEqual([{ kind: "file", path: "CODEOWNERS", lines: [1, 2], text: "* @shop/platform" }]);
    expect(file.objects.find((x) => x.name === "Courier")).toMatchObject({ type: "person", description: "Takes the parcels." });
    // A person said yes to the card, so it is accepted; dp could not check it, so it is named.
    const items = Object.values(w.review(r.draftId));
    expect(items.find((i) => i.name === "Courier")).toMatchObject({ decision: "accepted", cards: [courier.id], level: "unverified" });
    expect(r.unchecked).toContain("Courier");

    w.apply(r.draftId).scan();
    expect(w.lines()).toContain("Shop -> Warehouse: Sends orders to");
    expect([courier, warehouse, out].map((f) => w.card(f.id).state)).toEqual(["inModel", "inModel", "inModel"]);
  });

  it("what a person changed on the card is what is built, and only that counts as theirs", () => {
    const w = start();
    w.found = { c1: [warehouse, out] };
    w.say(warehouse.id, "yes", { name: "Tea warehouse", description: "It packs what the shop sold." });
    w.say(out.id, "yes", { label: "Sends orders to", technology: "" }); // they emptied the field
    expect(w.answer(warehouse.id)).toMatchObject({ bmo: { name: "Warehouse" } });
    expect(w.answer(warehouse.id)!.taken).toBeUndefined();
    expect(w.answer(out.id)!.taken).toEqual({ label: "bmo" });
    const file = w.importFile(w.build("c1").draftId);
    const o = file.objects.find((x) => x.name === "Tea warehouse")!;
    expect(o.evidence!.filter((e) => e.kind === "user")).toEqual([{ kind: "user", note: "It packs what the shop sold." }]);
    const [line] = file.relationships;
    expect(line).toMatchObject({ description: "Sends orders to" });
    expect(line).not.toHaveProperty("technologies");
  });

  it("a person and a system have no technology in the model, so none is shown and none is built", () => {
    const w = start();
    const f = thing("c1", "system", "Mail room", { external: true, technology: "HTTPS" });
    w.found = { c1: [f] };
    expect(w.shown(f.id)).toEqual({ name: "Mail room" });
    yes(w, f.id);
    expect(fs.readFileSync(interviewPath(w.dir), "utf-8")).not.toContain("HTTPS");
    expect(w.importFile(w.build("c1").draftId).objects.find((x) => x.name === "Mail room")).not.toHaveProperty("technologies");
  });

  it("a container and a component get their code, their parent, and nothing the card did not show (S3)", () => {
    const w = inC2();
    const job = thing("c2", "container", "Nightly job", { technology: "Go", codePaths: ["packages/config", "packages/ui"] });
    // What BMO's file says beside it is not on the card, so it goes nowhere.
    w.found = { c2: [{ ...job, bmo: { ...job.bmo, owner: "Team X" } as never, values: { ...job.values, owner: "Team X", secret: "x" } as never }] };
    w.say("c2:shop-api", "yes");
    const card = w.card(job.id);
    expect(card.codePaths).toEqual(["packages/config", "packages/ui"]);
    yes(w, job.id);
    expect(w.answer(job.id)!.bmo).toEqual({ kind: "object", type: "container", name: "Nightly job", codePaths: ["packages/config", "packages/ui"] });
    expect(fs.readFileSync(interviewPath(w.dir), "utf-8")).not.toContain("Team X");
    const r = w.build("c2");
    const o = w.importFile(r.draftId).objects.find((x) => x.name === "Nightly job")!;
    expect(o).toMatchObject({ type: "container", codePaths: ["packages/config", "packages/ui"] });
    expect(JSON.stringify(o)).not.toContain("Team X");
    w.apply(r.draftId).scan();
    expect(w.element("Nightly job")).toMatchObject({ kind: "container", parent: "shop", technology: "Go" });

    const c3 = "c3:shop-api";
    w.say("c3:ask:choose", "set", { containers: { yes: ["el:shop-api"], no: [] } });
    const refunds = thing(c3, "component", "Refunds", { codePaths: ["apps/api/src/payments/refund.ts"] });
    w.found = { [c3]: [refunds] };
    yes(w, refunds.id).bring(c3);
    expect(w.element("Refunds")).toMatchObject({ kind: "component", parent: "shop-api" });
  });

  it("is not given by a list: “Approve all” leaves it out", () => {
    const w = start();
    w.found = { c1: [warehouse, out] };
    const r = w.save({ approve: { [warehouse.id]: w.card(warehouse.id).of, [out.id]: w.card(out.id).of } });
    expect(r.skipped).toEqual([warehouse.id, out.id].map((id) => ({ id, why: TEXTS.notBacked })));
    expect(w.answer(warehouse.id)).toBeUndefined();
  });

  it("a page cannot say what BMO found: only the card shown does", () => {
    const w = start();
    w.found = { c1: [warehouse] };
    const { of } = w.card(warehouse.id);
    for (const more of [{ bmo: { kind: "object", type: "system", name: "Warehouse", codePaths: [".env"] } }, { taken: { name: "scan" } }])
      expect(refusal(() => w.merge({ answers: { [warehouse.id]: { choice: "yes", of, values: { name: "Warehouse" }, ...more } } }))).toMatch(/is not known here/);
    expect(refusal(() => w.merge({ answers: { [bmoIds.object("c1", "Never found")]: { choice: "yes", of, values: { name: "X" } } } }))).toContain(TEXTS.noSuchCard);
  });

  it("an open card is made from the newest look, an answered one from its answer (F10)", () => {
    const w = start();
    w.found = { c1: [warehouse, courier] };
    yes(w, warehouse.id);
    w.found = { c1: [thing("c1", "system", "Warehouse", { description: "Other words." }), thing("c1", "person", "Courier", { description: "Rides a bike." })] };
    expect(w.shown(courier.id).description).toBe("Rides a bike.");
    expect(w.shown(warehouse.id).description).toBe("Packs and sends the tea.");
    expect(w.card(warehouse.id).state).toBe("answered");
    // Nothing of its answer is held against the newest look either.
    expect(w.build("c1").held).toEqual([]);
  });

  it("odd names go through as they are", () => {
    for (const name of ["支払い", 'The "old" one', "a > b / c", "__proto__", "Müller & Söhne", "#1", "x".repeat(200)]) {
      const w = start();
      const f = thing("c1", "system", name, { external: true });
      if (!w.with({ c1: [f] }).find(f.id)) throw new Error(`no card for ${name}`);
      yes(w, f.id);
      const r = w.build("c1");
      expect(w.importFile(r.draftId).objects.map((o) => o.name), name).toContain(name); // prettier-ignore
      w.apply(r.draftId);
      expect(w.names()).toContain(name);
    }
  });
});

describe("no, and I don't know", () => {
  it("“No” is kept with nothing of BMO's but the ID, and is not asked again (S9)", () => {
    const w = start();
    w.found = { c1: [warehouse] };
    const { of } = w.card(warehouse.id);
    for (const choice of ["no", "dont-know"]) expect(w.merge({ answers: { [warehouse.id]: { choice, of } } }).file.answers[warehouse.id]).not.toHaveProperty("bmo");
    w.say(warehouse.id, "no");
    expect(w.answer(warehouse.id)).toEqual({ choice: "no", by: "Ann", at: expect.any(String) });
    const text = fs.readFileSync(interviewPath(w.dir), "utf-8");
    for (const word of ["Packs", "CODEOWNERS", "platform", '"Warehouse"']) expect(text, word).not.toContain(word);
    // The card is named from the ID, with and without the file, and is not in a draft.
    const c = w.card(warehouse.id);
    expect(c).toMatchObject({ state: "answered", question: 'BMO found "warehouse". Is it part of the picture?', saw: [] });
    expect(choices(c)).toEqual(["no"]);
    expect(cardsOf(elsewhere(w)().sections, "c1").find((x) => x.id === warehouse.id)).toEqual(w.section("c1").cards.find((x) => x.id === warehouse.id));
    w.approve("c1");
    expect(w.importFile(w.build("c1").draftId).objects.map((o) => o.name)).not.toContain("Warehouse");
  });

  it("“I don't know” becomes a question on the checklist, in dp's words", () => {
    const w = start();
    w.found = { c1: [warehouse, out] };
    w.say(out.id, "dont-know").say(warehouse.id, "dont-know");
    const items = new ChecklistStore(checklistPath(w.dir)).list().filter((i) => i.id.includes("bmo") || i.text.startsWith("BMO"));
    expect(items.map((i) => [i.text, i.source]).sort()).toEqual([
      ['BMO found a line from "Shop" to "Warehouse". Is it right?', "starter"],
      ['BMO found the outside system "Warehouse". Is it part of the picture?', "starter"],
    ]);
    expect(w.answer(warehouse.id)).toEqual({ choice: "dont-know", by: "Ann", at: expect.any(String) });
    expect(w.card(warehouse.id).state).toBe("unknown");
    expect(w.card(out.id).question).toBe('BMO found a line from "Shop" to "warehouse". Is it right?');
    // Taken away, BMO's words are back.
    w.save({ answers: { [warehouse.id]: null } });
    expect(w.shown(warehouse.id).description).toBe("Packs and sends the tea.");
  });

  it("names the end of a line as the approved thing at that end is called now", () => {
    const w = start();
    w.found = { c1: [warehouse, out] };
    w.say(warehouse.id, "yes", { ...w.shown(warehouse.id), name: "Parcel depot" }).say(out.id, "no");
    expect(w.card(out.id).question).toBe('BMO found a line from "Shop" to "Parcel depot". Is it right?');
  });

  it("one rejected in the review of a draft is asked again, with what was there", () => {
    const w = start();
    w.found = { c1: [warehouse] };
    yes(w, warehouse.id);
    const r = w.build("c1");
    const [key] = Object.entries(w.review(r.draftId)).find(([, i]) => i.name === "Warehouse")!;
    w.reject(r.draftId, key);
    w.found = {};
    w.drafts.remove(r.draftId);
    const c = w.card(warehouse.id);
    expect(c.state).toBe("changed");
    expect(w.shown(warehouse.id).description).toBe("Packs and sends the tea.");
    yes(w, warehouse.id);
    expect(w.card(warehouse.id).state).toBe("answered");
    expect(w.importFile(w.build("c1").draftId).objects.map((o) => o.name)).toContain("Warehouse");
  });
});

describe("the ends of a line (S4)", () => {
  it("an end nobody has approved holds the line back, and is named", () => {
    const w = start();
    w.found = { c1: [warehouse, out] };
    yes(w, out.id);
    const r = w.build("c1");
    expect(r.held).toEqual([{ card: out.id, why: "warehouse is not approved and not in the model." }]);
    expect(w.importFile(r.draftId).relationships).toEqual([]);
  });

  it("stays held after a “No”, whatever comes to the model under that name", () => {
    const w = inC2();
    w.found = { c1: [warehouse, courier, out] };
    yes(w, courier.id);
    yes(w, out.id).say(warehouse.id, "no");
    w.edit((ws) => void createElement(ws, { kind: "softwareSystem", name: "Warehouse", id: "warehouse" }));
    const r = w.build("c1");
    expect(r.held.map((h) => h.card)).toEqual([out.id]);
    w.apply(r.draftId);
    expect(w.lines().filter((l) => l.includes("Warehouse"))).toEqual([]);
  });

  it("so does one whose thing was in the model, was deleted and is not wanted any more, when another gets that ID", () => {
    const w = inC2();
    w.found = { c1: [warehouse] };
    yes(w, warehouse.id).bring("c1");
    w.edit((ws) => void deleteElement(ws, "warehouse"));
    w.say(warehouse.id, "no");
    w.edit((ws) => void createElement(ws, { kind: "softwareSystem", name: "Another one", id: "warehouse" }));
    w.found = { c1: [courier, out] };
    yes(w, courier.id);
    yes(w, out.id);
    expect(w.card(out.id).question).not.toContain("Another one");
    const r = w.build("c1");
    expect(r.held.map((h) => h.card)).toEqual([out.id]);
    w.apply(r.draftId);
    expect(w.lines().filter((l) => l.includes("Another one"))).toEqual([]);
  });

  it("goes in when the thing it ends at is on main, by dp's own card, by hand or by an earlier draft", () => {
    const w = inC2();
    const c2 = (from: `card:${string}` | `el:${string}`, to: `card:${string}` | `el:${string}`, label: string) => between("c2", from, to, label);
    const lines = [c2("card:c2:shop-web", "card:c2:shop-api", "Reads the prices from"), c2("card:c2:shop-api", "el:sentry", "Reports slow calls to")];
    w.found = { c2: lines };
    w.say("c2:shop-api", "yes").say("c2:shop-web", "yes");
    for (const l of lines) yes(w, l.id);
    expect(w.card(lines[0]!.id).question).toBe('BMO found a line from "@shop/web" to "@shop/api". Is it right?');
    const r = w.build("c2");
    expect(r.held).toEqual([]);
    w.apply(r.draftId);
    expect(w.lines()).toEqual(expect.arrayContaining(["@shop/web -> @shop/api: Reads the prices from", "@shop/api -> Sentry: Reports slow calls to"]));
    // Both ends are on main now, and one more line between them is found.
    w.scan();
    const later = c2("card:c2:shop-api", "card:c2:shop-web", "Tells of a new price");
    w.found = { c2: [later] };
    yes(w, later.id).bring("c2");
    expect(w.lines()).toContain("@shop/api -> @shop/web: Tells of a new price");
  });

  it("a line whose end was deleted from main since is held, and the card names what is gone", () => {
    const w = inC2();
    const l = between("c2", "card:c2:shop-api", "el:sentry", "Reports slow calls to");
    w.found = { c2: [l] };
    w.say("c2:shop-api", "yes");
    yes(w, l.id);
    w.edit((ws) => void deleteElement(ws, "sentry"));
    expect(w.card(l.id).question).toContain('"sentry"');
    expect(w.build("c2").held.map((h) => h.card)).toContain(l.id);
  });

  it("a line to the code in the top folder never shows a card ID, and ends at what that code becomes", () => {
    const w = new BmoWalk(tmpDir(), { "main.py": "A = 1\n", "web/page.py": "B = 1\n" }).begin({ depth: "c2" });
    w.bring("c1");
    const web = thing("c2", "container", "Web app", { codePaths: ["web"] });
    const [ROOT, TOP] = [cardIds.root, cardIds.folder(".")];
    const line = between("c2", `card:${web.id}`, `card:${ROOT}`, "Sends orders to");
    w.found = { c2: [web, line] };
    expect(w.ids("c2")).toContain(ROOT);
    yes(w, web.id);
    yes(w, line.id);
    const r = w.build("c2");
    expect(r.held).toEqual([{ card: line.id, why: "The code in the top folder is not approved and not in the model." }]);
    w.apply(r.draftId).scan();
    // With other code on main, the rest is asked about as a folder.
    expect(w.ids("c2")).not.toContain(ROOT);
    expect(w.card(line.id).question).toBe('BMO found a line from "Web app" to "the code in the top folder". Is it right?');
    w.say(TOP, "own", { name: "Server" }).bring("c2");
    expect(w.lines()).toEqual(["Web app -> Server: Sends orders to"]);
    expect(w.section("c2").ready).toBe(0);
  });

  it("a line to the code in the top folder does not end at a store that has the system's name", () => {
    const w = new BmoWalk(tmpDir(), { "main.py": "A = 1\n", "web/page.py": "B = 1\n" }).begin({ depth: "c2" });
    w.bring("c1");
    const web = thing("c2", "container", "Web app", { codePaths: ["web"] });
    const line = between("c2", `card:${web.id}`, `card:${cardIds.root}`, "Sends orders to");
    w.found = { c2: [web, line] };
    yes(w, web.id);
    yes(w, line.id);
    w.say(cardIds.root, "dont-know").say("c2:ask:stores", "some", { rows: [{ name: w.plan().own.name, kind: "database" }] });
    const r = w.build("c2");
    expect(r.held).toEqual([{ card: line.id, why: "The code in the top folder is not approved and not in the model." }]);
    w.apply(r.draftId).scan();
    expect(w.lines()).toEqual([]);
  });

  /** What a build with nothing to write says. */
  const held = (w: BmoWalk, section: string): unknown => {
    try {
      return w.build(section).report;
    } catch (e) {
      if (e instanceof InterviewBuildRefused) return e.body.held ?? e.message;
      throw e;
    }
  };

  it("nor is a line that was in the model forgotten, once the thing at its end is gone and not wanted any more", () => {
    const w = start();
    w.found = { c1: [warehouse, out] };
    yes(w, warehouse.id);
    yes(w, out.id).bring("c1");
    expect(w.section("c1").ready).toBe(0);
    w.edit((ws) => void deleteElement(ws, "warehouse"));
    // The card of the thing says that it is gone, and its line goes with it.
    expect(w.card(warehouse.id).state).toBe("changed");
    expect(w.section("c1").ready).toBe(0);
    expect(held(w, "c1")).toBe(TEXTS.nothingNew);
    // With a "No" to the thing nothing but the build can say that the line is not in the model.
    w.say(warehouse.id, "no");
    expect(w.section("c1").ready).toBe(1);
    expect(held(w, "c1")).toEqual([{ card: out.id, why: "warehouse is not approved and not in the model." }]);
    // With the "No" taken back and a "Yes" both are there again.
    w.save({ answers: { [warehouse.id]: null } });
    yes(w, warehouse.id).bring("c1");
    expect(w.lines()).toEqual(["Shop -> Warehouse: Sends orders to"]);
    expect(w.section("c1").ready).toBe(0);
  });

  it("nor one to a thing that a person drew by hand and deleted, which has no card of its own", () => {
    const w = inC2().edit((ws) => void createElement(ws, { kind: "softwareSystem", name: "Bank", id: "bank" }));
    const lines = ["el:bank", "el:sentry"].map((to) => between("c2", "card:c2:shop-api", to as `el:${string}`, "Tells of an order"));
    w.found = { c2: lines };
    w.say("c2:shop-api", "yes");
    for (const l of lines) yes(w, l.id);
    w.bring("c2");
    expect(w.lines()).toEqual(expect.arrayContaining(["@shop/api -> Bank: Tells of an order", "@shop/api -> Sentry: Tells of an order"]));
    expect(w.section("c2").ready).toBe(0);
    for (const id of ["bank", "sentry"]) w.edit((ws) => void deleteElement(ws, id));
    // Sentry came from a card, which asks about it again.
    expect(
      w
        .section("c1")
        .cards.filter((c) => c.state === "changed")
        .map((c) => c.modelId ?? c.id),
    ).toEqual(["c1:system:Sentry"]);
    expect(w.section("c2").ready).toBe(1);
    expect(held(w, "c2")).toEqual([{ card: lines[0]!.id, why: "bank is not approved and not in the model." }]);
  });
});

describe("closed and gone paths (S8)", () => {
  const files = { "legacy/old.js": "1\n", "legacy/more.js": "2\n", "tools/run.js": "1\n" };
  const old = thing("c2", "container", "Old site", { codePaths: ["legacy", "tools"], cites: [{ kind: "file", path: "legacy/old.js" }, { kind: "file", path: "tools/run.js" }] }); // prettier-ignore
  const only = thing("c2", "container", "Only legacy", { codePaths: ["legacy"] });
  const close = (w: BmoWalk) => w.say("about:closed", "yes", { globs: "legacy/**" });
  const made = (): BmoWalk => {
    const w = inC2();
    put(w.dir, files);
    w.scan();
    w.found = { c2: [old, only] };
    return w;
  };

  it("a closed path is not shown and not stored, and with nothing else there is no card", () => {
    const w = made();
    close(w);
    expect(w.card(old.id).codePaths).toEqual(["tools"]);
    expect(w.card(old.id).saw.map((s) => s.path)).toEqual(["tools/run.js"]);
    expect(w.find(only.id)).toBeUndefined();
    yes(w, old.id);
    expect(fs.readFileSync(interviewPath(w.dir), "utf-8")).not.toContain("legacy");
  });

  it("one that is closed after the answer is not shown and not built", () => {
    const w = made();
    yes(w, old.id);
    yes(w, only.id);
    close(w);
    expect(JSON.stringify(w.card(old.id))).not.toContain("legacy/");
    expect(w.find(only.id)).toBeUndefined();
    const r = w.build("c2");
    const file = JSON.stringify(w.importFile(r.draftId));
    expect(w.importFile(r.draftId).objects.find((o) => o.name === "Old site")!.codePaths).toEqual(["tools"]);
    expect(file).not.toContain("legacy/");
    expect(file).not.toContain("Only legacy");
  });

  it("one on the ignore list is closed for BMO too, however the entry is written: not shown, not stored, not built", () => {
    for (const entry of ["legacy", "legacy/", "./legacy/**"]) {
      const w = made();
      yes(w, old.id);
      yes(w, only.id);
      changeIgnore(w.main, entry, false);
      expect(w.card(old.id).codePaths, entry).toEqual(["tools"]);
      expect(
        w.card(old.id).saw.map((s) => s.path),
        entry,
      ).toEqual(["tools/run.js"]);
      expect(w.find(only.id), entry).toBeUndefined();
      const r = w.build("c2");
      expect(w.importFile(r.draftId).objects.find((o) => o.name === "Old site")!.codePaths, entry).toEqual(["tools"]);
      expect(JSON.stringify(w.importFile(r.draftId)), entry).not.toMatch(/legacy\/|Only legacy/);
    }
  });

  it("nor what it points to in the scan: a fact is closed with its file or folder, by the intake and by the ignore list", () => {
    for (const close of [(w: BmoWalk) => void w.say("about:closed", "yes", { globs: "legacy/**" }), (w: BmoWalk) => changeIgnore(w.main, "legacy", false)]) {
      const w = made();
      const { facts } = readEvidence(w.dir)!;
      const cite = (path: string) => ({ kind: "scan" as const, fact: facts.find((f) => f.path === path)!.id });
      const [both, one] = [thing("c2", "container", "Both", { cites: [cite("legacy/old.js"), cite("tools/run.js")] }), thing("c2", "container", "One", { cites: [cite("legacy/old.js")] })];
      w.found = { c2: [both, one] };
      expect(w.card(both.id).saw.map((s) => s.path)).toEqual(["legacy/old.js", "tools/run.js"]);
      expect(w.find(one.id)).toBeDefined();
      close(w);
      expect(w.card(both.id).saw.map((s) => s.path)).toEqual(["tools/run.js"]);
      expect(w.find(one.id)).toBeUndefined();
    }
  });

  it("the ID of a candidate on the ignore list closes no path", () => {
    const w = made();
    changeIgnore(w.main, "c2:legacy", false);
    expect(w.card(old.id).codePaths).toEqual(["legacy", "tools"]);
  });

  it("secrets files, dot folders and paths outside the code folder are never on a card", () => {
    const w = made();
    put(w.dir, { ".env": "KEY=1\n", ".hidden/x.js": "1\n" });
    for (const bad of [".env", ".hidden", "../outside", "/etc/passwd", "tools/../../x"]) {
      const f = thing("c2", "container", "Odd", { codePaths: ["tools", bad], cites: [{ kind: "file", path: bad }] });
      w.found = { c2: [f] };
      expect(w.card(f.id).codePaths, bad).toEqual(["tools"]);
      expect(w.card(f.id).saw, bad).toEqual([]);
      w.found = { c2: [thing("c2", "container", "Odd", { codePaths: [bad] })] };
      expect(w.find(f.id), bad).toBeUndefined();
    }
  });

  it("a folder that is gone does not stop the draft: it is left out, and the page says so", () => {
    const w = made();
    yes(w, old.id);
    put(w.dir, { legacy: null });
    w.scan();
    const r = w.build("c2");
    expect(w.importFile(r.draftId).objects.find((o) => o.name === "Old site")!.codePaths).toEqual(["tools"]);
    expect(r.warnings.map((x) => x.message)).toContain("legacy is not in the code any more, so “Old site” goes into the draft without it.");
  });
});

describe("a file somebody changed by hand", () => {
  const base = { schemaVersion: 1, answers: {}, context: {}, drafts: {}, made: {} };
  const at = "2026-12-23T09:00:00.000Z";
  const parse = (bmo: unknown, choice = "yes") => parseInterview({ ...base, answers: { [warehouse.id]: { choice, values: { name: "Warehouse" }, bmo, by: "Ann", at } } });

  it("is read with its shape checked, and a problem is said with its place", () => {
    expect(parse(warehouse.bmo).errors).toEqual([]);
    for (const [bmo, where] of [
      ["x", ""],
      [{ kind: "thing" }, ".kind"],
      [{ kind: "object", type: "system" }, ".name"],
      [{ kind: "object", type: "castle", name: "A" }, ".type"],
      [{ kind: "object", type: "system", name: "A", external: "yes" }, ".external"],
      [{ kind: "object", type: "system", name: "A", extra: 1 }, ""],
      [{ kind: "line", from: "shop", to: "own" }, ".from"],
      [{ kind: "line", from: "own", to: "own", cites: [{ kind: "user", note: "I said so" }] }, ".cites"],
      [{ kind: "line", from: "own", to: "own", cites: Array(9).fill({ kind: "scan", fact: "f" }) }, ".cites"],
    ] as const) {
      const { errors } = parse(bmo);
      expect(errors.length, JSON.stringify(bmo)).toBeGreaterThan(0);
      expect(errors[0]!.path, JSON.stringify(bmo)).toContain(`bmo${where}`);
    }
  });

  it("a “no” that carries BMO's words loses them with the next save", () => {
    const w = start();
    fs.mkdirSync(path.dirname(interviewPath(w.dir)), { recursive: true });
    const raw = JSON.parse(fs.readFileSync(interviewPath(w.dir), "utf-8")) as { answers: Record<string, unknown> };
    raw.answers[warehouse.id] = { choice: "no", bmo: warehouse.bmo, by: "Ann", at };
    fs.writeFileSync(interviewPath(w.dir), JSON.stringify(raw));
    expect(readInterview(w.dir).problem).toBeNull();
    expect(w.card(warehouse.id).question).toBe('BMO found "warehouse". Is it part of the picture?');
    w.say("about:purpose", "set", { purpose: "Sells tea." });
    expect(fs.readFileSync(interviewPath(w.dir), "utf-8")).not.toContain("CODEOWNERS");
    expect(w.answer(warehouse.id)!.choice).toBe("no");
  });
});

describe("the cards that open later (F3)", () => {
  it("in every kind of repository: none is asked now, and none is BMO's", () => {
    const seen = new Set<string>();
    for (const [name, repo] of Object.entries(REPOS)) {
      const w = new BmoWalk(tmpDir(), repo).say("about:name", "set", { name: "Shop" }).say("about:depth", "c3");
      for (const step of ["nobody said who uses it", "c1", "c2", "c3"]) {
        const i = w.inputs();
        const asked = new Set(planInterview(i).sections.flatMap((s) => s.cards.map((c) => c.id)));
        for (const [section, cards] of laterCards(i))
          for (const { card } of cards) {
            expect(asked.has(card.id), `${name}, ${step}: ${card.id}`).toBe(false);
            expect(card.id.startsWith("bmo:"), `${name}, ${step}: ${card.id}`).toBe(false);
            expect(i.file.answers, `${name}, ${step}`).not.toHaveProperty([card.id]);
            seen.add(`${section.replace(/:.*/, "")} ${familyOf(card.id)!.family.key}`);
          }
        if (step[0] === "n") w.say("about:users", "set", { who: { yes: ["customers"], no: [] } });
        else if (step !== "c3") {
          w.approve(step);
          if (w.section(step).ready) w.bring(step);
          const choose = step === "c2" ? w.find("c3:ask:choose") : undefined;
          const parts = choose?.choices[0]!.fields?.[0];
          if (parts?.kind === "ticks" && choose!.state === "open") w.say(choose!.id, "set", { containers: { yes: parts.options.map((o) => o.id), no: [] } });
        }
      }
    }
    // The people, a package and the line to it, the parts of a repeated folder, and what follows from each.
    expect([...seen].sort()).toEqual([
      "c1 c1:callers",
      "c1 c1:dep",
      "c1 c1:person",
      "c1 c1:~line",
      "c1 ~about",
      "c2 c2:folder",
      "c2 c2:line",
      "c2 c2:part",
      "c2 ~about",
      "c2 ~owner",
      "c3 c3:line",
      "c3 c3:part",
      "c3 c3:~files",
      "c3 ~about",
    ]);
  });

  it("answering opens the card that was foretold", () => {
    const w = new BmoWalk(tmpDir(), { "package.json": '{"name":"shop","dependencies":{"libfoo":"1"}}', "a.js": "1\n" }).begin();
    const dep = cardIds.package("npm", "libfoo");
    const later = () => [...laterCards(w.inputs()).values()].flat().map((p) => p.card.id);
    expect(later()).toEqual(expect.arrayContaining([dep, cardIds.line(dep)]));
    w.say(cardIds.packages("."), "some", { items: { yes: ["npm:libfoo"], no: [] } });
    expect(w.find(dep)).toBeDefined();
    expect(later()).not.toContain(dep);
    expect(later()).toContain(cardIds.line(dep));
    w.say(dep, "system", { name: "Foo" });
    expect(w.find(cardIds.line(dep))).toBeDefined();
    expect(later()).not.toContain(cardIds.line(dep));
  });
});
