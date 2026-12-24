/** Whose text it is when a person takes a value of BMO's on a card of the import interview (COD-17, COD-03, Wave 15b): marked "bmo", kept so after BMO's file is gone, never taken for a person's words, and never something a page can claim. */

import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cardIds, OTHER_CATEGORY } from "../../src/import/interviewFamilies.js";
import { readIntake, writeIntake } from "../../src/import/intake.js";
import { takenIntake } from "../../src/import/interviewState.js";
import { typedTextsAt } from "../../src/import/review.js";
import type { ImportEvidence, ImportFile, InterviewAnswerInput, InterviewSuggestion } from "../../src/shared/types.js";
import { bmoSuggestionsPath, writeRun } from "../../src/assistant/interviewBmo.js";
import { loadInterview, scanMark } from "../../src/import/importStatus.js";
import { tmpDir } from "./helpers.js";
import { BmoWalk, Refused, says } from "./interviewBmoFixture.js";
import { REPOS, Walk } from "./interviewWalkFixture.js";

const stripe = cardIds.system("Stripe");
const api = "c2:shop-api";
const packages = "c2:folder:packages";
const SAID = "Takes the card payments of the shop.";
const DP = "Payments service"; // what dp says of the known system

const start = (...suggestions: InterviewSuggestion[]): BmoWalk => {
  const w = new BmoWalk(tmpDir(), REPOS["a monorepo"]!).begin({ who: ["customers"] });
  w.suggestions = suggestions;
  return w;
};
const inC2 = (...suggestions: InterviewSuggestion[]): BmoWalk => {
  const w = start(...suggestions);
  w.approve("c1");
  w.bring("c1");
  return w;
};
const inC3 = (...suggestions: InterviewSuggestion[]): BmoWalk => {
  const w = inC2(...suggestions);
  w.say(api, "yes").bring("c2");
  return w;
};
const gave = (w: BmoWalk, id: string, choice: string, values: InterviewAnswerInput["values"], more: Partial<InterviewAnswerInput> = {}) => w.say(id, choice, values, more).answer(id)!;
const said = (evidence: readonly ImportEvidence[] | undefined): string[] => (evidence ?? []).flatMap((e) => (e.kind === "user" ? [e.note] : []));
const refusal = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (e instanceof Refused) return e.message;
    throw e;
  }
  return "";
};

describe("a text of a card", () => {
  it("is BMO's when BMO suggests it for that field now, whatever its spaces and letter case", () => {
    const w = start(says(stripe, "description", SAID));
    for (const text of [SAID, `  ${SAID.toUpperCase()} `, SAID.replace(/ /g, "  ")]) expect(gave(w, stripe, "yes", { description: text }).taken).toEqual({ description: "bmo" });
  });

  it("is a person's when nobody suggested it, when they wrote one word more, and when BMO said it of something else", () => {
    const w = start(says(stripe, "description", SAID), says(cardIds.system("Sentry"), "description", "Keeps the errors."), says(cardIds.line(stripe), "label", "Books money at"));
    for (const text of ["Our bank.", `${SAID} Always.`, "Keeps the errors.", "Books money at"]) expect(gave(w, stripe, "yes", { description: text }).taken, text).toBeUndefined();
  });

  it("is dp's when dp says the same, also when BMO suggests it and the page says it filled it in", () => {
    const w = start(says(stripe, "description", DP));
    expect(gave(w, stripe, "yes", { description: DP }, { filled: ["description"] }).taken).toEqual({ description: "scan" });
  });

  it("is BMO's under every choice that has the field, not only the one BMO meant", () => {
    const w = inC2(says(packages, "name", "Shared parts", "own"), says(api, "description", SAID, "rename"));
    expect(gave(w, api, "yes", { description: SAID }).taken).toEqual({ technology: "scan", description: "bmo" });
    expect(gave(w, packages, "own", { name: "Shared parts" }).taken).toMatchObject({ name: "bmo" });
  });

  it("stays BMO's when it is saved again after BMO's file is gone or says something else", () => {
    const w = start(says(stripe, "description", SAID));
    w.say(stripe, "yes", { description: SAID });
    for (const now of [[], [says(stripe, "description", "Another text of a newer run.")]]) {
      w.suggestions = now;
      expect(gave(w, stripe, "yes", { description: SAID }, { note: `Asked ${now.length} times.` }).taken).toEqual({ description: "bmo" });
    }
    // The first word of their own makes it theirs, for good.
    expect(gave(w, stripe, "yes", { description: `${SAID} Since 2019.` }).taken).toBeUndefined();
    expect(gave(w, stripe, "yes", { description: SAID }).taken).toBeUndefined();
  });

  it("is BMO's when the page says that it filled it in, though a newer run replaced what it read (S5)", () => {
    const w = start(says(stripe, "description", "What the newer run says."));
    expect(gave(w, stripe, "yes", { description: SAID }, { filled: ["description"] }).taken).toEqual({ description: "bmo" });
    // Only what a person can type. A field that is not there is nothing.
    expect(gave(w, stripe, "yes", { description: SAID }, { filled: ["description", "owner", "constructor"] }).taken).toEqual({ description: "bmo" });
  });

  it("is dropped with the answer, and BMO's again when it is taken again", () => {
    const w = start(says(stripe, "description", SAID));
    w.say(stripe, "yes", { description: SAID });
    w.save({ answers: { [stripe]: null } });
    expect(w.answer(stripe)).toBeUndefined();
    expect(gave(w, stripe, "yes", { description: SAID }).taken).toEqual({ description: "bmo" });
  });
});

describe("what is not marked", () => {
  it("rows, picks and ticks: no button of BMO's fills them", () => {
    const w = inC2(says("c2:ask:stores", "rows", "Orders"), says("c2:ask:stores", "name", "Orders"), says(packages, "which", api), says("about:users", "who", "customers"));
    const stores = w.card("c2:ask:stores").choices[0]!.fields![0]!;
    if (stores.kind !== "rows") throw new Error("no rows");
    const row = Object.fromEntries(stores.columns.filter((c) => c.required).map((c) => [c.key, c.options?.[0]?.id ?? "Orders"]));
    expect(gave(w, "c2:ask:stores", "some", { rows: [row] }, { filled: ["rows"] }).taken).toBeUndefined();
    const part = w.card(packages).choices.find((c) => c.key === "part")!.fields![0]!;
    if (part.kind !== "pick") throw new Error("no pick");
    expect(gave(w, packages, "part", { which: part.options[0]!.id }, { filled: ["which"] }).taken).toBeUndefined();
    expect(gave(w, "about:users", "set", { who: { yes: ["customers"], no: [] } }, { filled: ["who"] }).taken).toBeUndefined();
  });

  it("“I don't know” takes nothing from BMO", () => {
    const w = start(says(stripe, "description", SAID));
    const a = w.say(stripe, "dont-know", undefined, { filled: ["description"] }).answer(stripe)!;
    expect([a.taken, a.values, a.bmo]).toEqual([undefined, undefined, undefined]);
  });
});

describe("key code", () => {
  const files = "c3:apps/api/src/orders~files";
  const two = [{ path: "apps/api/src/orders/place.ts", name: "place" }, { path: "apps/api/src/orders/list.ts" }];
  it("is BMO's as the same list of files and names, in any order", () => {
    const w = inC3(says(files, "code", two));
    w.approve("c3:shop-api");
    expect(gave(w, files, "set", { code: [...two].reverse() }).taken).toEqual({ code: "bmo" });
    // Also when the file is gone, and no longer when one of them is another.
    w.suggestions = [];
    expect(gave(w, files, "set", { code: two }, { note: "Start here." }).taken).toEqual({ code: "bmo" });
    for (const other of [[two[0]!], [two[1]!, { path: "apps/api/src/orders/place.ts" }]]) expect(gave(w, files, "set", { code: other }).taken).toBeUndefined();
  });
});

describe("a note", () => {
  it("that repeats what BMO says of the card is BMO's, whichever field it was meant for", () => {
    const w = start(says(stripe, "description", SAID));
    expect(gave(w, stripe, "yes", { description: DP }, { note: SAID }).taken).toEqual({ description: "scan", note: "bmo" });
    w.suggestions = [];
    expect(gave(w, stripe, "yes", { description: DP }, { note: ` ${SAID}` }).taken).toMatchObject({ note: "bmo" });
    expect(gave(w, stripe, "yes", { description: DP }, { note: "Ask Marta." }).taken).toEqual({ description: "scan" });
    expect(gave(w, stripe, "yes", { description: DP }, { note: "From BMO.", filled: ["note"] }).taken).toMatchObject({ note: "bmo" });
  });
});

describe("the draft", () => {
  const evidence = (w: BmoWalk, name: string) => {
    const r = w.build("c1");
    const o = w.importFile(r.draftId).objects.find((x) => x.name === name)!;
    const item = Object.values(w.review(r.draftId)).find((i) => i.kind === "object" && i.name === name)!;
    return { o, item, r };
  };

  it("counts nothing of BMO's as said by a person: no evidence, and no typed text in the review", () => {
    const w = start(says(stripe, "description", SAID));
    w.say(stripe, "yes", { description: SAID }, { note: SAID });
    const { o, item } = evidence(w, "Stripe");
    expect(o.description).toBe(SAID);
    expect(said(o.evidence)).toEqual([]);
    expect(item.typed ?? []).toEqual([]);
  });

  it("the same words from a person do count", () => {
    const w = start();
    w.say(stripe, "yes", { description: SAID }, { note: "They pay us on Mondays." });
    const { o, item } = evidence(w, "Stripe");
    expect(said(o.evidence)).toEqual([SAID, "They pay us on Mondays."]);
    expect(item.typed).toEqual([SAID, "They pay us on Mondays."]);
  });
});

describe("what only BMO found", () => {
  const depot = "bmo:c1:object:parcel-depot";
  const line = "bmo:c1:line:own>parcel-depot";
  const TAKES = "Takes the parcels to the customers.";
  const file: ImportFile = {
    schemaVersion: 1,
    level: "c1",
    objects: [
      { id: "shop", type: "system", name: "Shop" },
      { id: "depot", type: "system", name: "Parcel depot", external: true, description: TAKES },
    ],
    relationships: [{ source: "shop", target: "depot", description: "Sends the orders to", technologies: ["HTTPS"] }],
  };
  /** With the real file of BMO's answers, and the real save. */
  const withFile = (): Walk => {
    vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
    const w = new Walk(tmpDir(), REPOS["a monorepo"]!).begin({ who: ["customers"] });
    writeRun(w.dir, "c1", { at: w.now(), by: "Ann", task: "import-level", template: "import-level@2.0.0", backend: "api", model: "a model", scan: scanMark(w.dir), file });
    return w;
  };
  const suggested = (w: Walk) => loadInterview(w.main, w.drafts).bmo!.suggestions.filter((s) => s.card === depot || s.card === line);
  afterEach(() => void vi.unstubAllEnvs());

  it("is BMO's again when a person puts back what BMO says, and is never said by a person then", () => {
    const w = withFile();
    const [thing, along] = [
      { name: "Parcel depot", description: TAKES },
      { label: "Sends the orders to", technology: "HTTPS" },
    ];
    w.say(depot, "yes", thing).say(line, "yes", along);
    expect([w.answer(depot)!.taken, w.answer(line)!.taken]).toEqual([
      { name: "bmo", description: "bmo" },
      { label: "bmo", technology: "bmo" },
    ]);
    expect(suggested(w)).toEqual([]);
    w.say(depot, "yes", { name: "Depot", description: "Ours." }).say(line, "yes", { label: "Tells of orders", technology: "Fax" });
    expect([w.answer(depot)!.taken, w.answer(line)!.taken]).toEqual([undefined, undefined]);
    // Where they wrote something else the card says what BMO said, as a card of dp's does. The name it has is on the card.
    expect(suggested(w).map((s) => [s.card, s.choice, s.field, s.value])).toEqual([
      [depot, "yes", "description", TAKES],
      [line, "yes", "label", "Sends the orders to"],
      [line, "yes", "technology", "HTTPS"],
    ]);
    w.say(depot, "yes", thing).say(line, "yes", along);
    expect([w.answer(depot)!.taken, w.answer(line)!.taken]).toEqual([
      { name: "bmo", description: "bmo" },
      { label: "bmo", technology: "bmo" },
    ]);
    const r = w.build("c1");
    const made = w.importFile(r.draftId);
    expect(said([...made.objects, ...made.relationships].flatMap((x) => x.evidence ?? []))).toEqual([]);
    const items = Object.values(w.review(r.draftId)).filter((i) => i.cards?.some((c) => c === depot || c === line));
    expect(items.map((i) => [i.kind, i.level, i.typed ?? []])).toEqual([
      ["object", "unverified", []],
      ["relationship", "unverified", []],
    ]);
    // A “No” takes nothing.
    w.say(depot, "no").say(line, "no");
    expect(suggested(w)).toEqual([]);
  });

  it("keeps its name as BMO's after a change and back, also when BMO's file is gone", () => {
    const w = withFile();
    w.say(depot, "yes", { name: "Parcel depot", description: TAKES });
    fs.rmSync(bmoSuggestionsPath(w.dir));
    expect(w.say(depot, "yes", { name: "Depot", description: TAKES }).answer(depot)!.taken).toEqual({ description: "bmo" });
    expect(w.say(depot, "yes", { name: "Parcel depot", description: TAKES }).answer(depot)!.taken).toEqual({ name: "bmo", description: "bmo" });
  });
});

describe("step 1", () => {
  const purpose = "about:purpose";
  const PURPOSE = "Sells tea to people at home.";
  const typed = (w: BmoWalk): readonly string[] => typedTextsAt(w.main.dir, null);
  const intake = (w: BmoWalk) => readIntake(w.dir).intake;

  it("a text of BMO's goes to the intake and is no typed text of the project", () => {
    const w = start(says(purpose, "purpose", PURPOSE));
    w.say(purpose, "set", { purpose: PURPOSE });
    expect(intake(w).system.purpose).toBe(PURPOSE);
    expect(w.answer(purpose)!.taken).toEqual({ purpose: "bmo" });
    expect(takenIntake(w.file)).toContain("system.purpose");
    expect(typed(w)).not.toContain(PURPOSE);
    // The contrast: a person's own.
    w.say(purpose, "set", { purpose: "We sell tea." });
    expect(w.answer(purpose)!.taken).toBeUndefined();
    expect(typed(w)).toContain("We sell tea.");
  });

  it("goes from the intake with the answer, and stays when a person changed it there", () => {
    const w = start(says(purpose, "purpose", PURPOSE));
    w.say(purpose, "set", { purpose: PURPOSE });
    w.save({ answers: { [purpose]: null } });
    expect(intake(w).system.purpose).toBe("");
    w.say(purpose, "set", { purpose: PURPOSE });
    const i = structuredClone(intake(w));
    i.system.purpose = "Theirs now.";
    writeIntake(w.dir, i);
    w.save({ answers: { [purpose]: null } });
    expect(intake(w).system.purpose).toBe("Theirs now.");
  });

  it("stays BMO's when it is saved again without its file, and a text a person had there stays theirs", () => {
    const w = start(says(purpose, "purpose", PURPOSE));
    w.say(purpose, "set", { purpose: PURPOSE });
    w.suggestions = [];
    w.say(purpose, "set", { purpose: PURPOSE }, { note: "Checked." });
    expect(w.answer(purpose)!.taken).toEqual({ purpose: "bmo" });

    const theirs = start();
    theirs.say(purpose, "set", { purpose: PURPOSE });
    theirs.suggestions = [says(purpose, "purpose", PURPOSE)]; // BMO read it in the intake and says it back
    theirs.say(purpose, "set", { purpose: PURPOSE }, { note: "Checked." });
    expect(theirs.answer(purpose)!.taken).toBeUndefined();
    expect(typed(theirs)).toContain(PURPOSE);
  });

  it("is BMO's when the page says that it filled it in, also when the intake has that very text already", () => {
    const w = start();
    const i = structuredClone(intake(w));
    i.system.purpose = PURPOSE;
    writeIntake(w.dir, i);
    w.say(purpose, "set", { purpose: PURPOSE });
    expect(w.answer(purpose)!.taken).toBeUndefined();
    w.say(purpose, "set", { purpose: PURPOSE }, { filled: ["purpose"] });
    expect(w.answer(purpose)!.taken).toEqual({ purpose: "bmo" });
    expect(typed(w)).not.toContain(PURPOSE);
  });
});

describe("a package that every scan knows from now on (S6)", () => {
  it("its words move to the card of the system with whose they are, the note too", () => {
    const dep = cardIds.package("npm", "libpay");
    const system = cardIds.system("Payco");
    for (const [note, mark] of [
      [SAID, "bmo"],
      ["Ask Marta.", undefined],
    ] as const) {
      const w = new BmoWalk(tmpDir(), { "package.json": '{"name":"shop","dependencies":{"libpay":"1"}}', "a.js": "1\n" }).begin();
      w.say(cardIds.packages("."), "some", { items: { yes: ["npm:libpay"], no: [] } });
      w.say(dep, "system", { name: "Payco", category: OTHER_CATEGORY, remember: { yes: ["yes"], no: [] } });
      w.suggestions = [says(cardIds.about(dep), "description", SAID)];
      w.say(cardIds.about(dep), "set", { description: SAID }, { note });
      expect(w.answer(cardIds.about(dep))!.taken).toEqual({ description: "bmo", ...(mark ? { note: mark } : {}) });
      w.scan();
      expect(w.answer(cardIds.about(dep))).toBeUndefined();
      expect(w.answer(system)).toMatchObject({ choice: "yes", values: { description: SAID }, note });
      expect(w.answer(system)!.taken).toEqual({ description: "bmo", ...(mark ? { note: mark } : {}) });
    }
  });
});

describe("a page cannot claim it", () => {
  it("bmo and taken are refused, for a value of BMO's too", () => {
    const w = start(says(stripe, "description", SAID));
    const of = w.card(stripe).of;
    const send = (more: object) => () => w.merge({ answers: { [stripe]: { choice: "yes", of, values: { description: SAID }, ...more } } });
    for (const key of ["bmo", "taken", "by", "at", "all"])
      expect(refusal(send({ [key]: key === "bmo" ? { kind: "object", type: "system", name: "X" } : {} })), key).toContain(`"${key}" is not known here.`);
    expect(refusal(send({}))).toBe("");
  });

  it("filled is a short list of field names", () => {
    const w = start();
    const of = w.card(stripe).of;
    for (const filled of ["description", [1], { description: true }, Array(21).fill("description"), ["x".repeat(200)]])
      expect(refusal(() => w.merge({ answers: { [stripe]: { choice: "yes", of, filled } } }))).toMatch(/filled: This must be a list of at most 20 field names\./);
  });
});
