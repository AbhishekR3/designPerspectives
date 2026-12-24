/** An item of an import draft that a person rejects and accepts after all (COD-17, Wave 15b): its questions get back the answers the rejection replaced, as they were, and an answer given since then stays. */

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { interviewForPrompt } from "../../src/import/interviewPrompt.js";
import { loadInterview } from "../../src/import/importStatus.js";
import { readIntake, writeIntake } from "../../src/import/intake.js";
import { cardIds } from "../../src/import/interviewFamilies.js";
import { interviewPath, interviewText, parseInterview, readInterview, withoutRejection, withRejected, writeInterview, type InterviewFile } from "../../src/import/interviewState.js";
import { REJECTED_IN_REVIEW, type InterviewAnswer, type InterviewBuildResult, type InterviewSection, type ReviewActionResult, type ReviewItem } from "../../src/shared/types.js";
import { client, ok, tmpDir, type Client } from "./helpers.js";
import { Walk, type Repo } from "./interviewWalkFixture.js";

const STRIPE = cardIds.system("Stripe");
const LINE = cardIds.line(STRIPE);
const REPO: Repo = {
  "package.json": '{"name":"shop","dependencies":{"stripe":"1","libfoo":"1"}}',
  "compose.yml": "services:\n  web:\n    build: ./web\n    depends_on: [api]\n  api:\n    build: ./api\n",
  "web/Dockerfile": "FROM node:20\n",
  "web/a.js": "import Stripe from 'stripe';\n",
  "api/Dockerfile": "FROM node:20\n",
  "api/a.js": "1\n",
};

/** A draft made from the answers, and what a person does with it over the API. */
class Reviewed {
  readonly w: Walk;
  readonly c: Client;
  draft = "";
  constructor(w: Walk) {
    this.w = w;
    this.c = client(w.dir);
  }
  static shop(): Reviewed {
    const w = new Walk(tmpDir(), REPO).begin();
    w.say(STRIPE, "yes", { description: "Takes the money, in my own words." }, { note: "Ask Marta first" }).say(LINE, "yes", { label: "Asks to pay", way: "out" });
    return new Reviewed(w);
  }
  async build(section: string): Promise<InterviewBuildResult> {
    const made = (await ok(this.c.post("/api/import/interview/build", { section }))) as InterviewBuildResult;
    this.draft = made.draftId;
    return made;
  }
  get #at(): Client {
    return this.c.at(`draft:${this.draft}`);
  }
  async items(): Promise<Record<string, ReviewItem>> {
    return (await ok(this.#at.get("/api/import/review"))).review.items;
  }
  decide(key: string, action: string): Promise<ReviewActionResult> {
    return ok(this.#at.post(`/api/import/review/items/${key}`, { action }));
  }
  undo(): Promise<unknown> {
    return ok(this.#at.post("/api/undo", {}));
  }
  get file(): InterviewFile {
    const { file, problem } = readInterview(this.w.dir);
    expect(problem).toBeNull();
    return file;
  }
  answers(...ids: string[]): (InterviewAnswer | undefined)[] {
    return ids.map((id) => this.file.answers[id]);
  }
  choices(...ids: string[]): (string | undefined)[] {
    return this.answers(...ids).map((a) => a?.choice);
  }
  async section(id: string): Promise<InterviewSection> {
    return (await ok(this.c.get("/api/import/interview"))).sections.find((s: InterviewSection) => s.id === id);
  }
}

describe("accepted after it was rejected", () => {
  it("the item and what went with it have their answers again, each with its own, and are built again", async () => {
    const r = Reviewed.shop();
    const before = r.answers(STRIPE, LINE);
    const section = await r.section("c1");
    const first = await r.build("c1");
    const { alsoRejected } = await r.decide("object:stripe", "reject");
    expect(alsoRejected).toEqual(["relationship:shop--stripe"]);
    expect(r.choices(STRIPE, LINE)).toEqual([REJECTED_IN_REVIEW, REJECTED_IN_REVIEW]);

    await r.undo();
    // The draft has both again. The review and the questions still say no to both.
    expect(r.choices(STRIPE, LINE)).toEqual([REJECTED_IN_REVIEW, REJECTED_IN_REVIEW]);
    await r.decide("object:stripe", "accept");
    expect(r.answers(STRIPE, LINE)).toEqual([before[0], expect.objectContaining({ choice: REJECTED_IN_REVIEW })]);
    await r.decide(alsoRejected[0]!, "accept");
    expect(r.answers(STRIPE, LINE)).toEqual(before);

    await ok(r.c.delete(`/api/drafts/${r.draft}`));
    const now = await r.section("c1");
    expect(now.counts).toEqual(section.counts);
    expect(now.ready).toBe(section.ready);
    const again = await r.build("c1");
    expect(again.held).toEqual([]);
    expect(again.report.created).toEqual(first.report.created);
  });

  it("also when it only waits again", async () => {
    const r = Reviewed.shop();
    const before = r.answers(LINE);
    await r.build("c1");
    await r.decide("relationship:shop--stripe", "reject");
    await r.undo();
    await r.decide("relationship:shop--stripe", "pending");
    expect(r.answers(LINE)).toEqual(before);
  });

  it("an answer given in between stays", async () => {
    const r = Reviewed.shop();
    await r.build("c1");
    await r.decide("object:stripe", "reject");
    r.w.say(STRIPE, "no");
    const mine = r.answers(STRIPE);
    await r.undo();
    await r.decide("object:stripe", "accept");
    expect(r.answers(STRIPE)).toEqual(mine);
    expect(mine[0]).not.toHaveProperty("was");
  });

  it("rejected, brought back and rejected once more: the first answer is not lost", async () => {
    const r = Reviewed.shop();
    const before = r.answers(STRIPE, LINE);
    await r.build("c1");
    for (const again of ["reject", "undo", "reject", "undo", "accept", "reject", "undo", "accept"]) await (again === "undo" ? r.undo() : r.decide("object:stripe", again));
    await r.decide("relationship:shop--stripe", "accept");
    expect(r.answers(STRIPE, LINE)).toEqual(before);
  });

  it("our own system: after the draft is applied nothing about it is asked again", async () => {
    const r = Reviewed.shop();
    const before = r.answers("about:name");
    await r.build("c1");
    const { alsoRejected } = await r.decide("object:shop", "reject");
    await r.undo();
    for (const key of ["object:shop", ...alsoRejected]) await r.decide(key, "accept");
    await ok(r.c.post(`/api/drafts/${r.draft}/apply`, {}));
    await ok(r.c.post("/api/import/scan", {}));
    expect(r.answers("about:name")).toEqual(before);
    expect((await r.section("about")).cards.filter((c) => c.state === "changed")).toEqual([]);
  });

  it("parts and their line", async () => {
    const r = Reviewed.shop();
    r.w.bring("c1");
    r.w.say("c2:api", "rename", { name: "Orders API" }).say("c2:web", "yes").say("c2:line:web>api", "yes", { label: "Reads orders from" });
    const ids = ["c2:api", "c2:web", "c2:line:web>api"];
    const before = r.answers(...ids);
    await r.build("c2");
    const key = Object.entries(await r.items()).find(([, i]) => i.cards?.includes("c2:api") && i.kind === "object")![0];
    const { alsoRejected } = await r.decide(key, "reject");
    expect(r.choices(...ids)).toEqual([REJECTED_IN_REVIEW, "yes", REJECTED_IN_REVIEW]);
    await r.undo();
    for (const k of [key, ...alsoRejected]) await r.decide(k, "accept");
    expect(r.answers(...ids)).toEqual(before);
  });

  it("a card behind two items has its answer again once both are accepted", async () => {
    const r = Reviewed.shop();
    r.w.bring("c1");
    const asked = cardIds.standing("c2", "stores");
    r.w.say("c2:api", "yes").say(asked, "some", { rows: [{ name: "Order store", kind: "database", by: "card:c2:api", what: "Keeps every order" }] });
    const before = r.answers(asked);
    await r.build("c2");
    const items = Object.entries(await r.items()).filter(([, i]) => i.cards?.includes(asked));
    expect(items.map(([, i]) => i.kind).sort()).toEqual(["object", "relationship"]);
    const [object, line] = ["object", "relationship"].map((kind) => items.find(([, i]) => i.kind === kind)![0]) as [string, string];
    await r.decide(object, "reject");
    await r.undo();
    await r.decide(line, "accept");
    expect(r.choices(asked)).toEqual([REJECTED_IN_REVIEW]);
    await r.decide(object, "accept");
    expect(r.answers(asked)).toEqual(before);
  });

  it("a package known in every scan: the answer dp gave for its system comes back with it", async () => {
    const r = new Reviewed(new Walk(tmpDir(), REPO).begin());
    const [dep, foo] = [cardIds.package("npm", "libfoo"), cardIds.system("Foo")];
    r.w.say(cardIds.packages("."), "some", { items: { yes: ["npm:libfoo"], no: [] } }).say(dep, "system", { name: "Foo", remember: { yes: ["yes"], no: [] } });
    const before = r.answers(dep, foo);
    await r.build("c1");
    await r.decide("object:foo", "reject");
    expect(r.choices(dep, foo)).toEqual([REJECTED_IN_REVIEW, REJECTED_IN_REVIEW]);
    await r.undo();
    await r.decide("object:foo", "accept");
    expect(r.answers(dep, foo)).toEqual(before);
    await ok(r.c.delete(`/api/drafts/${r.draft}`));
    r.w.scan();
    expect((await r.section("c1")).cards.find((c) => c.id === foo)).toMatchObject({ state: "answered" });
  });

  describe("the line of a package that a scan knows by its system, after the draft was made", () => {
    const dep = cardIds.package("npm", "libfoo");
    const [there, here] = [cardIds.line(dep), cardIds.line(cardIds.system("Foo"))];
    const known = (w: Walk): Walk => w.say(dep, "system", { name: "Foo", remember: { yes: ["yes"], no: [] } });
    const booked = async (): Promise<Reviewed> => {
      const w = known(new Walk(tmpDir(), REPO).begin().say(cardIds.packages("."), "some", { items: { yes: ["npm:libfoo"], no: [] } }));
      const r = new Reviewed(w.say(there, "yes", { label: "Books parcels with", way: "out" }));
      await r.build("c1");
      w.scan();
      expect(r.choices(there, here)).toEqual([undefined, "yes"]);
      return r;
    };

    it("rejected alone, it is not built again", async () => {
      const r = await booked();
      await r.decide("relationship:shop--foo", "reject");
      expect(r.choices(there, here)).toEqual([undefined, REJECTED_IN_REVIEW]);
      await ok(r.c.delete(`/api/drafts/${r.draft}`));
      const again = await r.build("c1");
      expect(again.report.created.filter((x) => x.id === "shop--foo")).toEqual([]);
      expect(Object.keys(await r.items())).not.toContain("relationship:shop--foo");
    });

    it("accepted after all, it has the answer again that moved", async () => {
      const r = await booked();
      const before = r.answers(here);
      await r.decide("relationship:shop--foo", "reject");
      await r.undo();
      await r.decide("relationship:shop--foo", "accept");
      expect(r.answers(there, here)).toEqual([undefined, ...before]);
    });

    it("rejected while the answer about the package was taken back, it stays rejected once that is given again", async () => {
      const r = await booked();
      r.w.save({ answers: { [dep]: null } });
      r.w.scan();
      await r.decide("relationship:shop--foo", "reject");
      known(r.w).scan();
      expect(r.choices(here)).toEqual([REJECTED_IN_REVIEW]);
    });
  });

  it("a question that had no answer of its own has none again", async () => {
    // The name of the system stands in the intake, from before there were questions.
    const w = new Walk(tmpDir(), REPO).scan();
    writeIntake(w.dir, { ...readIntake(w.dir).intake, system: { ...readIntake(w.dir).intake.system, name: "Shop", purpose: "Sells tea online." } });
    const r = new Reviewed(w);
    expect(r.answers("about:name")).toEqual([undefined]);
    await r.build("c1");
    await r.decide("object:shop", "reject");
    expect(r.choices("about:name")).toEqual([REJECTED_IN_REVIEW]);
    await r.undo();
    await r.decide("object:shop", "accept");
    expect(r.answers("about:name")).toEqual([undefined]);
    expect((await r.section("about")).cards.find((c) => c.id === "about:name")).toMatchObject({ state: "answered" });
  });

  it("an interview.json that cannot be read stops no accept, and is not written over", async () => {
    const r = Reviewed.shop();
    await r.build("c1");
    await r.decide("object:stripe", "reject");
    await r.undo();
    fs.writeFileSync(interviewPath(r.w.dir), "{ not json");
    await r.decide("object:stripe", "accept");
    await r.decide("object:shop", "accept");
    const items = await r.items();
    expect(["object:stripe", "object:shop", "relationship:shop--stripe"].map((k) => items[k]!.decision)).toEqual(["accepted", "accepted", "rejected"]);
    expect(fs.readFileSync(interviewPath(r.w.dir), "utf-8")).toBe("{ not json");
  });
});

describe("what a rejection keeps of the answer", () => {
  const NOW = "2026-12-23T10:00:00.000Z";
  const LATER = "2026-12-23T11:00:00.000Z";
  const FILE: InterviewFile = {
    schemaVersion: 1,
    answers: { [STRIPE]: { choice: "yes", values: { description: "Takes the money." }, of: "0123456789ab", all: true, by: "Ann", at: NOW } },
    context: {},
    drafts: {},
    made: {},
  };
  const rejected = withRejected(FILE, [STRIPE], "Bob", LATER);

  it("is written behind the rest, in a fixed order, read back the same, and gives the answer back", () => {
    expect(rejected.answers[STRIPE]).toEqual({
      choice: REJECTED_IN_REVIEW,
      values: { description: "Takes the money." },
      of: "0123456789ab",
      was: { choice: "yes", by: "Ann", at: NOW, all: true },
      by: "Bob",
      at: LATER,
    });
    const text = interviewText(rejected);
    const { file, errors } = parseInterview(JSON.parse(text));
    expect(errors).toEqual([]);
    expect(file).toEqual(rejected);
    const stored = JSON.parse(text).answers[STRIPE];
    expect(Object.keys(stored)).toEqual(["choice", "values", "of", "was", "by", "at"]);
    expect(Object.keys(stored.was)).toEqual(["choice", "by", "at", "all"]);
    expect(interviewText(withoutRejection(file, [STRIPE]))).toBe(interviewText(FILE));
  });

  it("stays through a second rejection, and says of a card that had no answer that it had none", () => {
    expect(withRejected(rejected, [STRIPE], "Eve", "2026-12-23T12:00:00.000Z")).toEqual(rejected);
    const none = withRejected(FILE, [LINE], "Bob", LATER);
    expect(none.answers[LINE]).toEqual({ choice: REJECTED_IN_REVIEW, was: null, by: "Bob", at: LATER });
    expect(parseInterview(JSON.parse(interviewText(none)))).toEqual({ file: none, errors: [] });
    expect(withoutRejection(none, [LINE])).toEqual(FILE);
    expect(withoutRejection(FILE, [STRIPE, "c1:system:Nobody"])).toEqual(FILE);
    // One of an earlier dp says nothing of what was there.
    const { was: _was, ...old } = none.answers[LINE]!;
    const before = { ...FILE, answers: { [LINE]: old } };
    expect(withoutRejection(before, [LINE])).toEqual(before);
  });

  it("is read strictly, and belongs to a rejection alone", () => {
    const problems = (was: unknown): string[] => {
      const { answers } = JSON.parse(interviewText(rejected));
      return parseInterview({ schemaVersion: 1, answers: { [STRIPE]: { ...answers[STRIPE], was } } }).errors.map((e) => `${e.path.replace(`answers.${STRIPE}.`, "")} ${e.message}`);
    };
    expect(problems({ choice: "yes", by: null, at: NOW })).toEqual([]);
    expect(problems(null)).toEqual([]);
    expect(problems("yes")).toEqual(["was must be an object"]);
    expect(problems({ choice: "yes", by: "Ann", at: NOW, values: {} })).toEqual(["was.values unknown field"]);
    expect(problems({ choice: 1, by: 2, at: "" })).toEqual(["was.choice must be text", "was.by must be text", "was.at must not be empty"]);
    expect(problems({ choice: "yes", by: "Ann", at: NOW, all: false })).toEqual(["was.all must be true, or left out"]);
    // By hand or by a merge it can come to stand beside another answer. It says nothing there, and the next save drops it.
    const beside = { ...rejected, answers: { [STRIPE]: { ...rejected.answers[STRIPE]!, choice: "no" } } };
    expect(interviewText(beside)).not.toContain('"was"');
  });

  it("survives a save of something else, and no prompt has it", () => {
    const { w } = Reviewed.shop();
    writeInterview(w.dir, withRejected(w.file, [STRIPE], "Bob", LATER));
    const { was } = w.answer(STRIPE)!;
    expect(was).toMatchObject({ choice: "yes", by: "Ann" });
    w.say(LINE, "yes", { label: "Asks to pay out", way: "out" });
    expect(w.answer(STRIPE)).toMatchObject({ choice: REJECTED_IN_REVIEW, was });
    const said = JSON.stringify(interviewForPrompt(loadInterview(w.main, w.drafts), "c1"));
    expect(said).toContain("Asks to pay out");
    expect(said).not.toContain(was!.at);
    expect(said).not.toContain("Marta");
  });
});
