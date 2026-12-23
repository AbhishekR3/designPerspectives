/** An answer of the import interview that is taken away, or given up for "I don't know" (COD-17, COD-03, Wave 15a): what dp wrote for it elsewhere goes with it, what a person wrote stays, and a text of the repository never passes for one a person typed. */

import { describe, expect, it } from "vitest";
import { importToDraft } from "../../src/import/importer.js";
import { loadInterview, saveInterview } from "../../src/import/importStatus.js";
import { readIntake, writeIntake, type Intake } from "../../src/import/intake.js";
import { cardIds, OTHER_CATEGORY } from "../../src/import/interviewFamilies.js";
import { readReview, typedTextsAt } from "../../src/import/review.js";
import { REJECTED_IN_REVIEW, type ImportFile } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { Walk, type Repo } from "./interviewWalkFixture.js";

const intakeOf = (w: Walk): Intake => readIntake(w.dir).intake;
/** The intake changed on its own form. */
const form = (w: Walk, change: (i: Intake) => void): void => {
  const i = structuredClone(intakeOf(w));
  change(i);
  writeIntake(w.dir, i);
};
const away = (w: Walk, id: string): Walk => (w.save({ answers: { [id]: null } }), w);

describe("a package known in every scan, when its answer goes", () => {
  const REPO: Repo = { "package.json": '{"name":"shop","dependencies":{"libfoo":"1","libfoo-extra":"1"}}', "a.js": "1\n" };
  const dep = cardIds.package("npm", "libfoo");
  const extra = cardIds.package("npm", "libfoo-extra");
  const foo = cardIds.system("Foo");
  const known = { yes: ["yes"], no: [] };
  const start = (): Walk => new Walk(tmpDir(), REPO).begin().say(cardIds.packages("."), "some", { items: { yes: ["npm:libfoo", "npm:libfoo-extra"], no: [] } });
  const services = (w: Walk): string[] => intakeOf(w).services.map((s) => `${Object.values(s.match).flat().join()} ${s.system} ${s.category}`);

  it("the intake forgets it, and so does the card of the system", () => {
    const w = start().say(dep, "system", { name: "Foo", remember: known });
    expect(services(w)).toEqual([`libfoo Foo ${OTHER_CATEGORY}`]);
    expect(w.answer(foo)?.choice).toBe("yes");
    away(w, dep);
    expect(services(w)).toEqual([]);
    expect(w.answer(foo)).toBeUndefined();
    w.scan();
    expect(w.find(foo)).toBeUndefined();
    expect(w.card(dep).state).toBe("open");
  });

  it("needs no more right than the answer did: a service says nothing of what may be opened", () => {
    const w = start().say(dep, "system", { name: "Foo", remember: known });
    saveInterview(w.main, w.drafts, { answers: { [dep]: null } }, { who: "Ann", now: w.now(), mayLoosen: false });
    expect(services(w)).toEqual([]);
  });

  it("also when it was answered again in between, or becomes a library", () => {
    for (const last of ["away", "library", "dont-know"]) {
      const w = start().say(dep, "system", { name: "Foo", remember: known }).say(dep, "system", { name: "Foo", category: "payments", remember: known });
      expect(services(w)).toEqual(["libfoo Foo payments"]);
      if (last === "away") away(w, dep);
      else w.say(dep, last);
      expect(services(w), last).toEqual([]);
      expect(w.answer(foo), last).toBeUndefined();
    }
  });

  it("another kind of service is what the next scan finds answered", () => {
    const w = start().say(dep, "system", { name: "Foo", remember: known }).say(dep, "system", { name: "Foo", category: "payments", remember: known }).scan();
    expect(w.card(foo).state).toBe("answered");
  });

  it("what a person wrote there stays: an answer to the system's own card, and an entry they changed", () => {
    const w = start().say(dep, "system", { name: "Foo", remember: known });
    form(w, (i) => (i.services[0]!.category = "email"));
    w.scan().say(foo, "no");
    away(w, dep);
    expect(services(w)).toEqual(["libfoo Foo email"]);
    expect(w.answer(foo)?.choice).toBe("no");
  });

  it("a system that two packages stand for stays while one of them says so", () => {
    const both = (): Walk => start().say(dep, "system", { name: "Foo", remember: known }).say(extra, "system", { name: "Foo", remember: known });
    for (const [first, second] of [
      [dep, extra],
      [extra, dep],
    ] as const) {
      const w = away(both(), first);
      expect(services(w)).toHaveLength(1);
      expect(w.answer(foo)?.choice).toBe("yes");
      expect(away(w, second).answer(foo)).toBeUndefined();
      expect(services(w)).toEqual([]);
    }
  });

  it("rejected in the review of the draft, it does not come back by the card of the system", () => {
    const w = start().say(dep, "system", { name: "Foo", remember: known });
    const { draftId } = w.build("c1");
    expect(w.reject(draftId, "object:foo")).toContain(dep);
    w.apply(draftId).scan();
    expect(w.names()).toEqual(["Shop"]);
    expect(w.answer(foo)?.choice).toBe(REJECTED_IN_REVIEW);
    expect(w.card(foo).state).toBe("changed");
    expect(w.section("c1").ready).toBe(0);
  });

  it("rejected and then answered as a library, it is known no more", () => {
    const w = start().say(dep, "system", { name: "Foo", remember: known });
    const { draftId } = w.build("c1");
    w.reject(draftId, "object:foo");
    w.drafts.remove(draftId);
    w.say(dep, "library");
    expect(services(w)).toEqual([]);
    expect(w.answer(foo)).toBeUndefined();
  });
});

describe("a text of the repository in the intake, when its answer goes", () => {
  const LINE = "Takes orders for tea and sends them on to the shops.";
  const OWNER = "@tea-company/orders-and-deliveries";
  const REPO: Repo = { "package.json": '{"name":"tea-orders-of-the-company"}', "README.md": `# Tea\n\n${LINE}\n`, CODEOWNERS: `* ${OWNER}\n`, "a.js": "1\n" };
  const typed = (w: Walk): string[] => typedTextsAt(w.main.dir, null);
  /** The level of an import item that rests on nothing but "a person said so", with these words. */
  function levelOf(w: Walk, note: string): string {
    w.main.reloadIfChanged();
    const file: ImportFile = {
      schemaVersion: 1,
      level: "c1",
      source: { kind: "bmo" },
      objects: [{ id: "tea-desk", type: "system", name: "Tea desk", evidence: [{ kind: "user", note }] }],
      relationships: [],
    };
    const { draftId } = importToDraft(w.drafts, file, { title: `From BMO ${w.now()}` });
    const { level } = readReview(w.main.dir, draftId)!.items["object:tea-desk"]!;
    w.drafts.remove(draftId);
    return level;
  }
  /** Every text of step 1 that dp or the repository offers. */
  const OFFERED = [
    { id: "about:purpose", key: "purpose", text: LINE, get: (i: Intake) => i.system.purpose, set: (i: Intake, t: string) => void (i.system.purpose = t) },
    { id: "about:owner", key: "owner", text: OWNER, get: (i: Intake) => i.ownership, set: (i: Intake, t: string) => void (i.ownership = t) },
    { id: "about:name", key: "name", text: "tea-orders-of-the-company", get: (i: Intake) => i.system.name, set: (i: Intake, t: string) => void (i.system.name = t) },
  ];
  const taken = ({ id, key, text }: (typeof OFFERED)[number]): Walk => {
    const w = new Walk(tmpDir(), REPO).say(id, "set", { [key]: text });
    expect(w.answer(id)!.taken).toEqual({ [key]: "scan" });
    return w;
  };

  it.each(OFFERED)("$id: goes with an answer that is taken away or given up, and verifies nothing", (f) => {
    for (const how of ["away", "dont-know"]) {
      const w = taken(f);
      expect(levelOf(w, f.text), how).toBe("unverified");
      if (how === "away") away(w, f.id);
      else w.say(f.id, "dont-know");
      expect(f.get(intakeOf(w)), how).toBe("");
      expect(typed(w), how).toEqual([]);
      expect(levelOf(w, f.text), how).toBe("unverified");
      expect(w.card(f.id).state, how).toBe(how === "away" ? "open" : "unknown");
    }
  });

  it.each(OFFERED)("$id: goes too when the README, the owners file or the package says something else by then", (f) => {
    const w = taken(f).change({ "README.md": "# Tea\n\nAnother line about tea.\n", CODEOWNERS: "* @someone/else\n", "package.json": '{"name":"tea"}' });
    away(w, f.id);
    expect(typed(w)).toEqual([]);
  });

  it.each(OFFERED)("$id: a text a person wrote on the form since stays, and is theirs", (f) => {
    const mine = "What a person wrote on the form of the intake";
    for (const again of [false, true]) {
      const w = taken(f);
      form(w, (i) => f.set(i, mine));
      // Confirmed on the page as it stands there now: no text of the repository any more.
      if (again) w.say(f.id, "set", { [f.key]: mine });
      away(w, f.id);
      expect(f.get(intakeOf(w))).toBe(mine);
      expect(typed(w)).toEqual([mine]);
      expect(levelOf(w, mine)).toBe("verified");
    }
  });

  it("stays the repository's when it is confirmed again, or asked again after a review", () => {
    const f = OFFERED[0]!;
    const w = taken(f).say(f.id, "set", { purpose: LINE }, { note: "As the README says" });
    expect(w.answer(f.id)).toMatchObject({ taken: { purpose: "scan" }, note: "As the README says" });
    away(w, f.id);
    expect(typed(w)).toEqual([]);
  });

  it("other spaces or capitals on the form do not make it the person's", () => {
    const f = OFFERED[0]!;
    const w = taken(f);
    form(w, (i) => f.set(i, `${LINE.replace("for tea", "for  TEA")} `));
    away(w, f.id);
    expect(typed(w)).toEqual([]);
  });

  it("a typed text stays in the intake: only its answer goes", () => {
    const w = new Walk(tmpDir(), REPO).say("about:purpose", "set", { purpose: "We sell tea to people we know." }).say("about:repos", "several", { repos: "tea-app: the app of the shops" });
    // Saved once more with a note, as it stands: still what the person typed.
    w.say("about:repos", "several", { repos: "tea-app: the app of the shops" }, { note: "Ask Marta" });
    expect(w.answer("about:repos")!.taken).toBeUndefined();
    away(away(w, "about:purpose"), "about:repos");
    expect(typed(w)).toEqual(["We sell tea to people we know.", "tea-app: the app of the shops"]);
  });

  it("dp's own words for a kind of service are still dp's on the card of a system that every scan knows", () => {
    const dep = cardIds.package("npm", "libpay");
    const w = new Walk(tmpDir(), { "package.json": '{"name":"shop","dependencies":{"libpay":"1"}}', "a.js": "1\n" }).begin();
    w.say(cardIds.packages("."), "some", { items: { yes: ["npm:libpay"], no: [] } });
    w.say(dep, "system", { name: "Payco", category: "payments", remember: { yes: ["yes"], no: [] } });
    const about = w.find(cardIds.about(dep));
    expect(about).toBeDefined();
    const field = about!.fields.find((f) => f.key === "description")!;
    w.say(about!.id, "set", { description: (field as { value: string }).value });
    expect(w.answer(about!.id)!.taken).toEqual({ description: "scan" });
    w.scan();
    expect(w.answer(cardIds.system("Payco"))).toMatchObject({ choice: "yes", taken: { description: "scan" } });
    expect(loadInterview(w.main, w.drafts).problem).toBeNull();
  });
});
