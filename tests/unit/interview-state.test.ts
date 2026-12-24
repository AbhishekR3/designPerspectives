/** The stored answers of the import interview (COD-17, Wave 15a): the file format and its bytes, an unreadable file, and the merge of one save with every check of a value. The cards are made by hand, so nothing here depends on what dp would ask. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ModelError } from "../../src/core/modelEdits.js";
import { defaultIntake, parseIntake, intakeData, type Intake } from "../../src/import/intake.js";
import type { InterviewPlan } from "../../src/import/interview.js";
import { cardIds, OTHER_CATEGORY } from "../../src/import/interviewFamilies.js";
import {
  emptyInterview,
  foldersAddedBack,
  interviewData,
  interviewPath,
  interviewText,
  INTERVIEW_LIMITS,
  mergeInterview,
  parseInterview,
  parseSave,
  readInterview,
  takenIntake,
  withRejected,
  writeInterview,
  type CodeLook,
  type InterviewFile,
  type MergeResult,
} from "../../src/import/interviewState.js";
import { TEXTS } from "../../src/import/interviewTexts.js";
import { DONT_KNOW, REJECTED_IN_REVIEW, type InterviewAnswer, type InterviewCard, type InterviewField, type InterviewSave, type InterviewSection } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";

const NOW = "2026-12-23T09:00:00.000Z";
const LATER = "2026-12-23T10:00:00.000Z";
const OF = "3f9a1c22b0de";

const text = (key: string, over: Partial<Extract<InterviewField, { kind: "text" }>> = {}): InterviewField => ({ key, label: key, kind: "text", max: 300, ...over });

function card(id: string, over: Partial<InterviewCard> = {}): InterviewCard {
  const about = id.startsWith("about:");
  return {
    id,
    step: about ? 1 : 2,
    group: "g",
    question: `What is ${id}?`,
    why: "Because.",
    saw: [],
    basis: "computed",
    choices: [{ key: "yes", label: "Yes" }],
    fields: [],
    backed: true,
    of: OF,
    state: "open",
    ...over,
  };
}

/** One section with these cards. */
function plan(cards: InterviewCard[], over: Partial<InterviewSection> = {}): InterviewPlan {
  const counts = { total: cards.length, answered: 0, unknown: 0, left: cards.length, standing: 0, cards: { total: cards.length, left: cards.length } };
  const section: InterviewSection = { id: "c1", level: "c1", title: "C1", state: "open", groups: [], pages: [], cards, lists: {}, counts, ready: 0, ...over };
  return { sections: [section], own: { id: null, name: "", sure: true }, proposals: new Map(), listedAs: new Map(), rescan: null, resume: null, dropped: [] };
}

/** A code folder with these files, and what is closed in it. */
const codeOf = (files: string[], closed: string[] = []): CodeLook & { asked: string[] } => {
  const asked: string[] = [];
  return {
    asked,
    closed: (rel) => (closed.includes(rel) ? "the import intake closes it" : null),
    kind: (rel) => {
      asked.push(rel);
      return files.includes(rel) ? "file" : files.some((f) => f.startsWith(`${rel}/`)) ? "dir" : null;
    },
  };
};

interface Given {
  file?: InterviewFile;
  intake?: Intake;
  who?: string | null;
  now?: string;
  code?: CodeLook | { problem: string };
  section?: Partial<InterviewSection>;
}
const merge = (cards: InterviewCard[], save: InterviewSave, o: Given = {}): MergeResult =>
  mergeInterview(o.file ?? emptyInterview(), save, {
    plan: plan(cards, o.section),
    intake: o.intake ?? defaultIntake(),
    who: o.who === undefined ? "Ann" : o.who,
    now: o.now ?? NOW,
    ...(o.code ? { code: () => o.code! } : {}),
  });
/** One answer to one card. */
const answer = (c: InterviewCard, input: Partial<InterviewAnswer>, o: Given = {}) => merge([c], { answers: { [c.id]: { choice: "yes", of: c.of, ...input } } }, o);
/** The errors of one answer, by the place in its values ("name", "rows/0/what"), or by the place in the answer. */
const errorsOf = (r: MergeResult, id: string): Record<string, string> => {
  const at = `/answers/${id.replace(/~/g, "~0").replace(/\//g, "~1")}`;
  return Object.fromEntries(r.errors.map((e) => [e.pointer.replace(`${at}/values/`, "").replace(`${at}/`, "").replace(at, ""), e.message]));
};

const FULL: InterviewFile = {
  schemaVersion: 1,
  answers: {
    "c1:system:Stripe": {
      choice: "yes",
      values: { description: "Payments service" },
      taken: { description: "scan" },
      note: "Card payments only",
      files: [{ local: "~/notes/pay.md", name: "pay.md" }, { code: "docs/pay.md" }],
      of: OF,
      all: true,
      by: "Ann",
      at: NOW,
    },
    "about:users": { choice: "set", values: { who: { yes: ["new:Auditors", "customers"], no: ["systems", "developers", "staff"] } }, by: null, at: NOW },
    "c1:ask:outside": {
      choice: "yes",
      values: {
        rows: [
          { name: "Bank", what: "payments" },
          { name: "Axe", what: "claims" },
        ],
      },
      by: "Ann",
      at: NOW,
    },
    "c3:~files:x": { choice: "yes", values: { files: [{ path: "a.ts", name: "run", line: 3 }] }, of: OF, by: "Ann", at: NOW },
    "about:folders": { choice: "set", values: { folders: { "b/tests": "back", "a/tests": "keep" } }, by: "Ann", at: NOW },
  },
  context: { c2: { text: "two", by: "Ann", at: NOW }, c1: { text: "one", files: [{ code: "README.md" }], by: "Ann", at: NOW } },
  drafts: { c2: { draftId: "import-c2-interview-2", at: NOW, before: "2026-01-01T00:00:00Z" }, c1: { draftId: "import-c1-interview", at: NOW } },
  made: { "c1:system:Stripe": "stripe", "c1:ask:outside#bank": "bank" },
};

describe("the file", () => {
  it("is written in a fixed order, whatever order the answers were given in", () => {
    const data = interviewData(FULL);
    expect(Object.keys(data)).toEqual(["schemaVersion", "answers", "context", "drafts", "made"]);
    const answers = data.answers as Record<string, InterviewAnswer>;
    expect(Object.keys(answers)).toEqual(["about:folders", "about:users", "c1:ask:outside", "c1:system:Stripe", "c3:~files:x"]);
    expect(Object.keys(answers["c1:system:Stripe"]!)).toEqual(["choice", "values", "taken", "note", "files", "of", "all", "by", "at"]);
    expect(answers["about:users"]!.values!.who).toEqual({ yes: ["customers", "new:Auditors"], no: ["developers", "staff", "systems"] });
    expect(Object.keys(answers["about:folders"]!.values!.folders!)).toEqual(["a/tests", "b/tests"]);
    // When a section was built before stands last, and only where it was.
    expect(JSON.stringify(data.drafts)).toBe(`{"c1":{"draftId":"import-c1-interview","at":"${NOW}"},"c2":{"draftId":"import-c2-interview-2","at":"${NOW}","before":"2026-01-01T00:00:00Z"}}`);
    // Rows and files are a person's own order.
    expect((answers["c1:ask:outside"]!.values!.rows as { name: string }[]).map((r) => r.name)).toEqual(["Bank", "Axe"]);
    expect(answers["c1:system:Stripe"]!.files![0]).toEqual({ local: "~/notes/pay.md", name: "pay.md" });

    const other: InterviewFile = { ...FULL, answers: Object.fromEntries(Object.entries(FULL.answers).reverse()), made: Object.fromEntries(Object.entries(FULL.made).reverse()) };
    expect(interviewText(other)).toBe(interviewText(FULL));
  });

  it("reads back to the same bytes", () => {
    const dir = tmpDir();
    writeInterview(dir, FULL);
    const bytes = fs.readFileSync(interviewPath(dir), "utf-8");
    const { file, problem } = readInterview(dir);
    expect(problem).toBeNull();
    expect(interviewText(file)).toBe(bytes);
    expect(bytes.endsWith("}\n")).toBe(true);
    expect(parseInterview(JSON.parse(bytes)).errors).toEqual([]);
  });

  it("knows no card, choice or field by name, so the answers of a later dp stay readable", () => {
    const { file, errors } = parseInterview({ schemaVersion: 1, answers: { "bmo:later#1": { choice: "whatever", values: { new: "x" }, taken: { new: "bmo" }, by: null, at: NOW } } });
    expect(errors).toEqual([]);
    expect(file.answers["bmo:later#1"]!.choice).toBe("whatever");
  });

  it("is strict on its shape and names the place", () => {
    const at = (data: unknown) => parseInterview(data).errors.map((e) => e.path);
    const one = (a: object) => at({ schemaVersion: 1, answers: { x: { choice: "yes", by: null, at: NOW, ...a } } });
    expect(at([])).toEqual([""]);
    expect(at({})).toEqual(["schemaVersion"]);
    expect(at({ schemaVersion: 2 })).toEqual(["schemaVersion"]);
    expect(at({ schemaVersion: 1, more: 1 })).toEqual(["more"]);
    expect(one({})).toEqual([]);
    expect(one({ who: "Ann" })).toEqual(["answers.x.who"]);
    expect(one({ choice: 1 })).toEqual(["answers.x.choice"]);
    expect(one({ by: 1 })).toEqual(["answers.x.by"]);
    expect(one({ all: false })).toEqual(["answers.x.all"]);
    expect(one({ taken: { name: "me" } })).toEqual(["answers.x.taken.name"]);
    expect(one({ note: "n".repeat(INTERVIEW_LIMITS.note + 1) })).toEqual(["answers.x.note"]);
    expect(one({ files: Array.from({ length: INTERVIEW_LIMITS.files + 1 }, () => ({ code: "a" })) })).toEqual(["answers.x.files"]);
    expect(one({ files: [{ local: "/a" }] })).toEqual(["answers.x.files[0].name"]);
    expect(one({ values: { rows: Array.from({ length: INTERVIEW_LIMITS.rows + 1 }, () => ({ a: "b" })) } })).toEqual(["answers.x.values.rows"]);
    expect(one({ values: { t: 5 } })).toEqual(["answers.x.values.t"]);
    expect(one({ values: { files: [{ path: "a", line: 0 }] } })).toEqual(["answers.x.values.files[0].line"]);
    expect(at({ schemaVersion: 1, context: { c1: { text: "a", by: null } } })).toEqual(["context.c1.at"]);
    expect(at({ schemaVersion: 1, drafts: { c1: "d" } })).toEqual(["drafts.c1"]);
    expect(at({ schemaVersion: 1, drafts: { c1: { draftId: "d", at: NOW, before: 1 } } })).toEqual(["drafts.c1.before"]);
    expect(at({ schemaVersion: 1, made: { x: 1 } })).toEqual(["made.x"]);
  });

  it("keeps a card ID such as __proto__ as plain text", () => {
    const data = JSON.parse(`{"schemaVersion": 1, "answers": {"__proto__": {"choice": "yes", "by": null, "at": "${NOW}"}}}`);
    const { file, errors } = parseInterview(data);
    expect(errors).toEqual([]);
    expect(Object.keys(file.answers)).toEqual(["__proto__"]);
    expect(({} as Record<string, unknown>).choice).toBeUndefined();
    expect(interviewText(file)).toContain('"__proto__"');
    // Nothing every object has is taken for an answer.
    expect(foldersAddedBack(emptyInterview())).toEqual([]);
  });
});

describe("a file dp cannot read", () => {
  const cases: [string, (file: string) => void, RegExp][] = [
    ["no JSON", (f) => fs.writeFileSync(f, "{oops"), /it is not valid JSON/],
    ["an unknown key", (f) => fs.writeFileSync(f, '{"schemaVersion": 1, "extra": 1}'), /extra unknown field/],
    ["a folder", (f) => fs.mkdirSync(f), /it is not a file/],
    ["a link that leads nowhere", (f) => fs.symlinkSync("nowhere.json", f), /a link to a file that is not there/],
    ["more than the limit", (f) => fs.writeFileSync(f, `{"schemaVersion": 1${" ".repeat(INTERVIEW_LIMITS.bytes)}}`), /larger than 4 MB/],
  ];
  for (const [what, make, reason] of cases)
    it(`is never written over: ${what}`, () => {
      const dir = tmpDir();
      const f = interviewPath(dir);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      make(f);
      const { file, problem } = readInterview(dir);
      expect(file).toEqual(emptyInterview());
      expect(problem).toMatch(/^architecture\/import\/interview\.json cannot be read, so dp does not write over it: /);
      expect(problem).toMatch(reason);
      const was = fs.lstatSync(f);
      expect(() => writeInterview(dir, FULL)).toThrow(ModelError);
      expect(fs.lstatSync(f).mtimeMs).toBe(was.mtimeMs);
      expect(fs.readdirSync(path.dirname(f))).toEqual(["interview.json"]);
    });

  it("is not one that is just not there", () => {
    expect(readInterview(tmpDir())).toEqual({ file: emptyInterview(), problem: null });
  });

  it("and nothing is written that could not be read back", () => {
    const dir = tmpDir();
    const bad: InterviewFile = { ...emptyInterview(), context: { c1: { text: "x".repeat(INTERVIEW_LIMITS.context + 1), by: null, at: NOW } } };
    expect(() => writeInterview(dir, bad)).toThrow(/cannot be stored: context\.c1\.text/);
    expect(fs.existsSync(interviewPath(dir))).toBe(false);
  });
});

describe("the body of a save", () => {
  it("takes no unknown key, and none that only dp sets", () => {
    const pointers = (b: unknown) => parseSave(b).errors.map((e) => e.pointer);
    expect(pointers({})).toEqual([]);
    expect(pointers("x")).toEqual([""]);
    expect(pointers({ other: 1 })).toEqual(["/other"]);
    for (const k of ["by", "at", "taken", "all"]) expect(pointers({ answers: { "c1:x": { choice: "yes", of: OF, [k]: "x" } } })).toEqual([`/answers/c1:x/${k}`]);
    expect(pointers({ answers: { "c2:a/b~c": { choice: "yes" } } })).toEqual(["/answers/c2:a~1b~0c/of"]);
    expect(pointers({ answers: { x: { of: OF } } })).toEqual(["/answers/x/choice"]);
    expect(pointers({ answers: { x: { choice: "yes", of: OF, values: [] } } })).toEqual(["/answers/x/values"]);
    expect(pointers({ answers: { x: null }, context: { c1: null } })).toEqual([]);
    expect(pointers({ approve: { x: true } })).toEqual(["/approve/x"]);
    expect(pointers({ context: { c1: { text: "a", by: "me" } } })).toEqual(["/context/c1/by"]);
    expect(pointers({ answers: { x: { choice: "yes", of: OF, files: [{ code: "a", local: "b" }] } } })).toEqual(["/answers/x/files/0/local"]);
  });

  it("keeps what was sent", () => {
    const body = { answers: { x: { choice: "yes", of: OF, values: { a: "b" }, note: "n", files: [{ code: "a" }] }, y: null }, approve: { z: OF }, context: { c1: { text: "t" } } };
    expect(parseSave(body)).toEqual({ save: body, errors: [] });
  });
});

describe("which card takes an answer", () => {
  it("none that is not in the plan, though its answer can be removed", () => {
    const file = { ...emptyInterview(), answers: { gone: { choice: "yes", by: null, at: NOW } } };
    expect(merge([], { answers: { gone: { choice: "yes", of: OF } } }, { file }).errors).toEqual([{ pointer: "/answers/gone", message: TEXTS.noSuchCard }]);
    const r = merge([], { answers: { gone: null } }, { file });
    expect(r.errors).toEqual([]);
    expect(r.file.answers).toEqual({});
  });

  it("none of a section that waits or is final, and none that is in the model", () => {
    const c = card("c1:x");
    const waits = { state: "waiting" as const, waiting: "Apply the C1 draft first." };
    expect(answer(c, {}, { section: waits }).errors[0]!.message).toBe("Apply the C1 draft first.");
    expect(answer(c, {}, { section: { state: "final" } }).errors[0]!.message).toBe("C1 is final. Reopen it on the Import page to change it.");
    const there = card("c1:x", { state: "inModel", choices: [] });
    expect(answer(there, {}).errors[0]!.message).toBe(TEXTS.changeInModel);
    expect(merge([there], { answers: { "c1:x": null } }).errors[0]!.message).toBe(TEXTS.changeInModel);
  });

  it("none for a question that changed since the page showed it, and nothing of the save is taken then", () => {
    const file = emptyInterview();
    const r = merge([card("c1:a"), card("c1:b", { of: "new" })], { answers: { "c1:a": { choice: "yes", of: OF }, "c1:b": { choice: "yes", of: "old" } } }, { file });
    expect(r.errors).toEqual([{ pointer: "/answers/c1:b/of", message: TEXTS.stale }]);
  });

  it("only a choice that is offered, or I don't know", () => {
    const c = card("c1:x");
    expect(errorsOf(answer(c, { choice: "no" }), c.id)).toEqual({ choice: TEXTS.notOffered });
    // Only dp says that something was rejected in a review.
    expect(errorsOf(answer(c, { choice: REJECTED_IN_REVIEW }), c.id)).toEqual({ choice: TEXTS.notOffered });
    expect(answer(c, { choice: DONT_KNOW }).file.answers["c1:x"]).toEqual({ choice: DONT_KNOW, of: OF, by: "Ann", at: NOW });
    expect(errorsOf(answer(c, { choice: DONT_KNOW, values: { a: "b" } }), c.id)).toHaveProperty("values");
  });
});

describe("what an answer stores", () => {
  const c = card("c1:system:Stripe", {
    fields: [text("description", { value: "Payments service", offers: [{ text: "Card payments" }] })],
    choices: [{ key: "yes", label: "Yes", fields: [text("name")] }],
  });

  it("every value of the card, also what the page left out, and says which are dp's own", () => {
    const a = answer(c, {}).file.answers[c.id]!;
    expect(a).toEqual({ choice: "yes", values: { description: "Payments service" }, taken: { description: "scan" }, of: OF, by: "Ann", at: NOW });
    // The same text in other letters or spaces, and one of the offers, are dp's too; anything typed is a person's.
    expect(answer(c, { values: { description: "  payments   SERVICE " } }).file.answers[c.id]!.taken).toEqual({ description: "scan" });
    expect(answer(c, { values: { description: "Card payments" } }).file.answers[c.id]!.taken).toEqual({ description: "scan" });
    expect(answer(c, { values: { description: "Takes our money" } }).file.answers[c.id]!.taken).toBeUndefined();
    // Emptied on purpose: stored empty, or the prefill would come back.
    expect(answer(c, { values: { description: "" } }).file.answers[c.id]!.values).toEqual({ description: "" });
  });

  it("no fingerprint for step 1 and for a standing question", () => {
    const about = card("about:users", { of: "abc" });
    expect(answer(about, {}).file.answers["about:users"]!.of).toBeUndefined();
    const standing = card("c1:ask:support", { of: "-" });
    expect(answer(standing, { of: "-" }).file.answers["c1:ask:support"]!.of).toBeUndefined();
  });

  it("asks for the card's own values only when the answer writes something: a no needs none", () => {
    const line = card("c2:line:api>db", { fields: [text("label", { required: true })], choices: [{ key: "yes", label: "Yes" }, { key: "no", label: "No line" }] }); // prettier-ignore
    expect(errorsOf(answer(line, {}), line.id)).toEqual({ label: "“label” is still empty." });
    const no = answer(line, { choice: "no" });
    expect(no.errors).toEqual([]);
    expect(no.file.answers[line.id]).toEqual({ choice: "no", of: OF, by: "Ann", at: NOW });
  });

  it("“None” to a list as the list it was the answer to, so that only what a later scan adds is asked about", () => {
    const items: InterviewField = { key: "items", label: "Items", kind: "ticks", options: ["npm:b", "npm:a"].map((id) => ({ id, label: id })) };
    const deps = card("c1:deps:.", { choices: [{ key: "some", label: "These", fields: [items] }, { key: "none", label: "None" }] }); // prettier-ignore
    expect(answer(deps, { choice: "none" }).file.answers[deps.id]!.values).toEqual({ items: { yes: [], no: ["npm:a", "npm:b"] } });
    expect(answer(deps, { choice: DONT_KNOW }).file.answers[deps.id]!.values).toBeUndefined();
  });

  it("an equal answer keeps who gave it and when; any other is new", () => {
    const first = merge([c], { approve: { [c.id]: OF } }).file;
    expect(first.answers[c.id]).toMatchObject({ all: true, by: "Ann", at: NOW });
    const again = answer(c, {}, { file: first, who: "Bob", now: LATER });
    expect(again.file.answers[c.id]).toBe(first.answers[c.id]);
    const noted = answer(c, { note: "Checked" }, { file: first, who: "Bob", now: LATER }).file.answers[c.id]!;
    expect(noted).toMatchObject({ note: "Checked", by: "Bob", at: LATER });
    expect(noted.all).toBeUndefined();
  });

  it("does not change what it was given", () => {
    const file = structuredClone(FULL);
    const intake = defaultIntake();
    merge([c, card("about:name", { fields: [text("name")] })], { answers: { [c.id]: null, "about:name": { choice: "yes", of: OF, values: { name: "Shop" } } } }, { file, intake });
    expect(file).toEqual(FULL);
    expect(intake).toEqual(defaultIntake());
  });

  it("notes and files, checked like every other text", () => {
    const code = codeOf(["docs/a.md"], ["secret/a.md"]);
    const ok = answer(c, { note: "  two\r\nlines ", files: [{ code: "./docs/a.md" }, { local: "~/a.md", name: "a.md" }] }, { code });
    expect(ok.errors).toEqual([]);
    expect(ok.file.answers[c.id]).toMatchObject({ note: "two\nlines", files: [{ code: "docs/a.md" }, { local: "~/a.md", name: "a.md" }] });
    const bad = answer(
      c,
      { note: "password: hunter2hunter2", files: [{ code: "secret/a.md" }, { code: "docs/none.md" }, { code: "../x" }, { local: "a.md", name: "a.md" }, { local: "~/a.md", name: "" }] },
      { code },
    );
    const e = errorsOf(bad, c.id);
    expect(Object.keys(e)).toEqual(["note", "files/0/code", "files/1/code", "files/2/code", "files/3/local", "files/4/name"]);
    expect(e["files/0/code"]).toContain("the import intake closes it");
    expect(e.note).toMatch(/committed with the project/);
    // A closed path is never looked for, so the answer cannot say whether it is there.
    expect(code.asked).not.toContain("secret/a.md");
  });

  it("no path at all while dp cannot tell which files are closed", () => {
    expect(errorsOf(answer(c, { files: [{ code: "a.md" }] }, { code: { problem: "the intake has problems." } }), c.id)["files/0/code"]).toMatch(/dp cannot look at .* now: the intake has problems\./);
  });
});

describe("the values of a field", () => {
  const of = (f: InterviewField, id = "c1:x") => card(id, { fields: [f] });
  const errors = (f: InterviewField, value: unknown, o: Given = {}, id = "c1:x") => errorsOf(answer(of(f, id), { values: { [f.key]: value } as never }, o), id);
  const stored = (f: InterviewField, value: unknown, o: Given = {}, id = "c1:x") => {
    const r = answer(of(f, id), value === undefined ? {} : { values: { [f.key]: value } as never }, o);
    expect(r.errors).toEqual([]);
    return r.file.answers[id]!.values?.[f.key];
  };

  it("a text: one line, required, no longer than its limit, no control character, no secret", () => {
    const f = text("name", { max: 10, required: true });
    expect(stored(f, " a\nb ")).toBe("a b");
    expect(errors(f, undefined)).toEqual({ name: "“name” is still empty." });
    expect(errors(f, " ")).toEqual({ name: "“name” is still empty." });
    expect(errors(f, "x".repeat(11)).name).toMatch(/at most 10 characters/);
    expect(errors(f, "a\u001bb").name).toMatch(/control character/);
    expect(errors(f, 5).name).toMatch(/must be text/);
    expect(errors(text("name"), "AKIAIOSFODNN7EXAMPLE").name).toMatch(/remove it/);
    expect(stored(text("list", { lines: 4 }), "a\r\nb")).toBe("a\nb");
    expect(errors(text("label"), "Uses")).toEqual({ label: TEXTS.notUses });
    expect(stored(text("name"), "Uses")).toBe("Uses");
  });

  it("an unknown field", () => {
    expect(errorsOf(answer(card("c1:x"), { values: { other: "x" } }), "c1:x")).toEqual({ other: '"other" is not known here.' });
  });

  it("a pick: one of the list, or a typed one where that is offered", () => {
    const f: InterviewField = { key: "who", label: "Who", kind: "pick", options: [{ id: "el:bank", label: "The Bank" }], max: 20 };
    expect(stored(f, "el:bank")).toBe("el:bank");
    expect(errors(f, "el:gone").who).toMatch(/not in the list any more/);
    expect(errors(f, "new:Tax office").who).toMatch(/not in the list any more/);
    // Never by an ID: the page of another tab can still offer it.
    const part = card("c2:demo-api", { name: "demo/api", fields: [f] });
    expect(errorsOf(answer(part, { values: { who: "card:c2:demo-api" } }), part.id).who).toBe("“demo/api” is not in the list any more.");
    expect(errors(f, "card:c2:folder:src/api").who).toBe("“folder src/api” is not in the list any more.");
    expect(errors(f, "el:tax-office").who).toBe("“tax-office” is not in the list any more.");
    const typed: InterviewField = { ...f, typed: "Another one" };
    expect(stored(typed, "new: Tax  office ")).toBe("new:Tax  office");
    // Typing the name of something in the list means that thing.
    expect(stored(typed, "new:the bank")).toBe("el:bank");
    expect(errors(typed, "new:").who).toMatch(/still empty/);
    expect(errors(typed, `new:${"x".repeat(21)}`).who).toMatch(/at most 20/);
    expect(errors({ ...f, required: true }, undefined).who).toMatch(/still empty/);
  });

  it("ticks: everything that was shown is decided", () => {
    const f: InterviewField = { key: "items", label: "Items", kind: "ticks", options: ["c", "a", "b"].map((id) => ({ id, label: id })), value: ["b"], typed: "Someone else" };
    expect(stored(f, undefined)).toEqual({ yes: ["b"], no: ["a", "c"] });
    expect(stored(f, { yes: ["c", "new:Zed"], no: [] })).toEqual({ yes: ["c", "new:Zed"], no: ["a", "b"] });
    expect(errors(f, { yes: ["x"], no: [] }).items).toMatch(/“x” is not in the list/);
    expect(errors(f, { yes: ["a"], no: ["a"] }).items).toMatch(/both lists/);
    expect(errors(f, ["a"]).items).toMatch(/two lists/);
    expect(errors({ ...f, required: true }, { yes: [], no: [] }).items).toMatch(/still empty/);
  });

  it("one choice for each: what is left out is dp's, what is not listed is refused", () => {
    const f: InterviewField = { key: "folders", label: "Folders", kind: "each", items: [{ id: "a", label: "a" }, { id: "b", label: "b" }], options: [{ id: "keep", label: "Keep" }, { id: "back", label: "Back" }], value: "keep" }; // prettier-ignore
    expect(stored(f, { b: "back" })).toEqual({ a: "keep", b: "back" });
    expect(errors(f, { c: "back" }).folders).toMatch(/“c” is not in the list/);
    expect(errors(f, { a: "burn" })["folders/a"]).toMatch(/“burn” is not in the list/);
  });

  const ROWS: InterviewField = {
    key: "rows",
    label: "Rows",
    kind: "rows",
    max: 3,
    columns: [
      { key: "name", label: "Name", max: 40, required: true },
      { key: "what", label: "What passes", max: 40 },
    ],
  };
  it("rows: empty ones go, the place of an error is the row a person sees", () => {
    expect(
      stored(ROWS, [
        { name: "", what: " " },
        { what: "payments", name: "Bank" },
      ]),
    ).toEqual([{ name: "Bank", what: "payments" }]);
    expect(
      errors(ROWS, [
        { name: "", what: "" },
        { name: "", what: "claims" },
      ]),
    ).toEqual({ "rows/1/name": "“Name” is still empty." });
    expect(errors(ROWS, [{ name: "A", what: "uses" }])).toEqual({ "rows/0/what": TEXTS.notUses });
    expect(errors(ROWS, [{ name: "A", other: "x" }])).toEqual({ "rows/0/other": '"other" is not known here.' });
    expect(errors(ROWS, [{ name: 5 }])).toHaveProperty("rows/0/name");
    expect(
      errors(
        ROWS,
        Array.from({ length: 4 }, () => ({ name: "A" })),
      ).rows,
    ).toMatch(/at most 3 rows/);
    expect(errors({ ...ROWS, required: true }, []).rows).toMatch(/still empty/);
    expect(stored(ROWS, [])).toBeUndefined();
  });

  it("rows: a name and a one-word value that are a secret together, though neither is alone", () => {
    expect(errors(ROWS, [{ name: "DB_PASSWORD", what: "hunter2" }])).toHaveProperty("rows/0/what");
    expect(stored(ROWS, [{ name: "Credentials", what: "login data of a partner" }])).toHaveLength(1);
  });

  it("rows: paths have to be there, and only C2 may name the whole code folder", () => {
    const f: InterviewField = { key: "rows", label: "Rows", kind: "rows", max: 3, columns: [{ key: "name", label: "Name", max: 40, required: true }, { key: "path", label: "Folder", max: 200 }, { key: "paths", label: "Files", max: 200 }] }; // prettier-ignore
    const code = codeOf(["src/a.ts", "src/b.ts"], ["closed"]);
    expect(stored(f, [{ name: "A", path: "./src/", paths: "src/a.ts, src/b.ts," }], { code })).toEqual([{ name: "A", path: "src", paths: "src/a.ts, src/b.ts" }]);
    expect(errors(f, [{ name: "A", path: "nope" }], { code })["rows/0/path"]).toMatch(/is not in the code folder/);
    expect(errors(f, [{ name: "A", path: "closed" }], { code })["rows/0/path"]).toMatch(/is not opened/);
    expect(errors(f, [{ name: "A", path: ".git" }], { code })["rows/0/path"]).toMatch(/hidden/);
    expect(errors(f, [{ name: "A", path: "../up" }], { code })["rows/0/path"]).toMatch(/inside the code folder/);
    expect(errors(f, [{ name: "A", path: "." }], { code })["rows/0/path"]).toMatch(/whole code folder/);
    expect(stored(f, [{ name: "A", path: "." }], { code }, "c2:ask:missing")).toEqual([{ name: "A", path: "." }]);
    expect(code.asked).not.toContain("closed");
  });

  it("rows: no line from a thing to itself, and a tool that is named says what passes", () => {
    const options = [{ id: "el:a", label: "A" }, { id: "el:b", label: "B" }]; // prettier-ignore
    const lines: InterviewField = { key: "rows", label: "Lines", kind: "rows", max: 3, columns: [{ key: "from", label: "From", max: 9, options, required: true }, { key: "to", label: "To", max: 9, options, required: true }] }; // prettier-ignore
    expect(stored(lines, [{ from: "el:a", to: "el:b" }])).toEqual([{ from: "el:a", to: "el:b" }]);
    expect(errors(lines, [{ from: "el:a", to: "el:a" }])["rows/0/to"]).toMatch(/no line between “A” and “A”/);
    const tools: InterviewField = { key: "rows", label: "Tools", kind: "rows", max: 3, columns: [{ key: "name", label: "Name", max: 40, required: true }, { key: "by", label: "By", max: 9, options }, { key: "what", label: "What", max: 40 }] }; // prettier-ignore
    expect(errors(tools, [{ name: "Vault", by: "el:a" }], {}, "c2:ask:tools")).toEqual({ "rows/0/what": TEXTS.whatPasses });
    expect(stored(tools, [{ name: "Vault" }], {}, "c2:ask:tools")).toEqual([{ name: "Vault" }]);
  });

  it("key code: the rules of the model, inside the paths of the element, open and there", () => {
    const f: InterviewField = { key: "files", label: "Files", kind: "keyCode", name: "Orders", paths: ["src"], max: 2 };
    const code = codeOf(["src/a.ts", "src/b.ts"], ["src/key.pem"]);
    expect(stored(f, [{ path: "src/a.ts", name: "run", line: 3 }], { code })).toEqual([{ path: "src/a.ts", name: "run", line: 3 }]);
    expect(errors(f, [{ path: "lib/a.ts" }], { code })).toHaveProperty("files");
    expect(errors(f, [{ path: "src/none.ts" }], { code })["files/0/path"]).toMatch(/is not in the code folder/);
    expect(errors(f, [{ path: "src" }], { code })["files/0/path"]).toMatch(/is a folder/);
    expect(errors(f, [{ path: "src/key.pem" }], { code })["files/0/path"]).toMatch(/is not opened/);
    expect(errors(f, [{ path: "src/a.ts" }, { path: "src/b.ts" }, { path: "src/c.ts" }], { code }).files).toMatch(/at most 2/);
    expect(code.asked).not.toContain("src/key.pem");
  });
});

describe("answers that go to intake.json", () => {
  const set = (id: string, over: Partial<InterviewCard>, input: Partial<InterviewAnswer>, o: Given = {}) =>
    answer(card(id, { choices: [{ key: "set", label: "Save" }], ...over }), { choice: "set", ...input }, o);

  it("stand only there", () => {
    const r = set("about:name", { fields: [text("name", { value: "shop" })] }, {});
    expect(r.intake.system.name).toBe("shop");
    // Of a text that is not the person's, the answer keeps whose it is and a mark of it, never the text.
    expect(r.file.answers["about:name"]).toEqual({ choice: "set", taken: { name: "scan" }, of: expect.stringMatching(/^[0-9a-f]{12}$/), by: "Ann", at: NOW });
    expect(set("about:owner", { fields: [text("owner")] }, { values: { owner: "Team A" } }).intake.ownership).toBe("Team A");
  });

  it("a text a person typed in the intake before is not dp's, although the page shows it as a prefill", () => {
    const intake = { ...defaultIntake(), audience: "New developers" };
    const f = [text("audience", { value: "New developers" })];
    const mine = set("about:audience", { fields: f }, {}, { intake });
    expect(mine.file.answers["about:audience"]!.taken).toBeUndefined();
    // What dp wrote stays dp's when it is confirmed again.
    const { file } = set("about:audience", { fields: f }, {});
    expect(file.answers["about:audience"]!.taken).toEqual({ audience: "scan" });
    expect(set("about:audience", { fields: f }, {}, { intake, file }).file.answers["about:audience"]).toBe(file.answers["about:audience"]);
    // Another text, written on the intake's own form since, is the person's when it is confirmed here.
    const other = { ...intake, audience: "Auditors" };
    expect(set("about:audience", { fields: [text("audience", { value: "Auditors" })] }, {}, { intake: other, file }).file.answers["about:audience"]!.taken).toBeUndefined();
    expect(takenIntake(file)).toEqual(new Set(["audience"]));
    expect(takenIntake(mine.file).size).toBe(0);
  });

  it("where it runs, how deep, the other repositories", () => {
    const where = { choices: ["cloud", "own", "laptop"].map((key) => ({ key, label: key, ...(key === "laptop" ? {} : { fields: [text("where")] }) })) };
    const runs = (choice: string, w?: string) => set("about:runtime", where, { choice, ...(w ? { values: { where: w } } : {}) }).intake.runtime;
    expect([runs("cloud", "AWS"), runs("cloud"), runs("own", "a rack"), runs("laptop")]).toEqual(["In a cloud: AWS", "In a cloud", "On our own servers: a rack", "Only on a laptop or desktop"]);

    const deep = { choices: ["c1", "c2", "c3"].map((key) => ({ key, label: key })) };
    const depth = (choice: string, was: Intake["depth"]) => set("about:depth", deep, { choice }, { intake: { ...defaultIntake(), depth: was } }).intake.depth;
    expect([depth("c1", "c4"), depth("c3", "c1"), depth("c3", "c4")]).toEqual(["c1", "c3", "c4"]);

    const repos = { choices: [{ key: "whole", label: "w" }, { key: "several", label: "s", fields: [text("repos", { lines: 4, required: true })] }] }; // prettier-ignore
    const several = set("about:repos", repos, { choice: "several", values: { repos: "web: the site\n\n web: the site \nbilling" } });
    expect(several.intake.scope.otherRepos).toEqual(["web: the site", "billing"]);
    expect(set("about:repos", repos, { choice: "whole" }, { intake: several.intake }).intake.scope.otherRepos).toEqual([]);
  });

  it("words are added, and one that is there gets its new meaning", () => {
    const intake = { ...defaultIntake(), glossary: [{ term: "Book", means: "a book" }] };
    const columns = [{ key: "term", label: "Word", max: 100, required: true as const }, { key: "means", label: "Means", max: 300, required: true as const }]; // prettier-ignore
    const r = set("about:glossary", { fields: [{ key: "terms", label: "Words", kind: "rows", max: 50, columns }] }, { values: { terms: [{ term: "book", means: "a ledger" }, { term: "Desk", means: "a team" }] } }, { intake }); // prettier-ignore
    expect(r.intake.glossary).toEqual([
      { term: "Book", means: "a ledger" },
      { term: "Desk", means: "a team" },
    ]);
    expect(r.file.answers["about:glossary"]!.values).toBeUndefined();
  });

  it("closed paths are only ever added, and each is held to the rules of the intake", () => {
    const intake = { ...defaultIntake(), mustNotOpen: ["clients/"] };
    const over = { fields: [text("globs", { lines: 4, max: 5000 })], choices: [{ key: "yes", label: "Yes" }] };
    const r = set("about:closed", over, { choice: "yes", values: { globs: "clients/\n**/*.dump\n" } }, { intake });
    expect(r.intake.mustNotOpen).toEqual(["clients/", "**/*.dump"]);
    expect(r.notes).toEqual([expect.stringContaining("**/*.dump")]);
    const bad = set("about:closed", over, { choice: "yes", values: { globs: `ok/\n${"x".repeat(301)}` } }, { intake });
    expect(bad.errors.map((e) => e.pointer)).toEqual(["/answers/about:closed/values/globs"]);
    expect(bad.intake).toEqual(intake);
  });

  it("left-out folders: a full leave-out goes to the intake, the rest is for the scan", () => {
    const items = ["docs", "a/tests", "b/tests"].map((id) => ({ id, label: id }));
    const options = ["keep", "back", "leave"].map((id) => ({ id, label: id }));
    const r = set("about:folders", { fields: [{ key: "folders", label: "Folders", kind: "each", items, options, value: "keep" }] }, { values: { folders: { docs: "leave", "b/tests": "back" } } });
    // A name alone would match at any depth.
    expect(r.intake.scope.exclude).toEqual(["docs/**"]);
    expect(r.file.answers["about:folders"]!.values).toEqual({ folders: { "a/tests": "keep", "b/tests": "back" } });
    expect(foldersAddedBack(r.file)).toEqual(["b/tests"]);
  });

  it("the result is always an intake dp can read", () => {
    const r = set("about:name", { fields: [text("name")] }, { values: { name: "Shop" } });
    expect(parseIntake(intakeData(r.intake)).errors).toEqual([]);
  });
});

describe("a package known in every scan", () => {
  const id = cardIds.package("npm", "libfoo");
  const dep = card(id, {
    backed: false,
    choices: [
      {
        key: "system",
        label: "An outside service",
        fields: [text("name", { required: true }), { key: "category", label: "Kind", kind: "pick", options: [{ id: "payments", label: "Payments" }, { id: OTHER_CATEGORY, label: "Other" }] }, { key: "remember", label: "Next time", kind: "ticks", options: [{ id: "yes", label: "Know it" }] }], // prettier-ignore
      },
      { key: "library", label: "A library" },
    ],
  });
  const system = (name: string, over: object = {}) => ({ choice: "system", values: { name, remember: { yes: ["yes"], no: [] }, ...over } });

  it("goes to the services of the intake, with a category always", () => {
    const r = answer(dep, system("Foo"));
    expect(r.intake.services).toEqual([{ match: { npm: ["libfoo"] }, system: "Foo", category: OTHER_CATEGORY }]);
    expect(r.known).toEqual([{ card: id, ecosystem: "npm", name: "libfoo", system: "Foo", category: OTHER_CATEGORY }]);
    expect(parseIntake(intakeData(r.intake)).errors).toEqual([]);
    expect(answer(dep, system("Foo", { category: "payments" })).intake.services[0]!.category).toBe("payments");
    expect(answer(dep, { choice: "system", values: { name: "Foo" } }).intake.services).toEqual([]);
  });

  it("follows a new name, and goes when the answer says it is a library", () => {
    const first = answer(dep, system("Foo"));
    const twin = cardIds.system("Foo");
    const file = { ...first.file, answers: { ...first.file.answers, [twin]: { choice: "yes", of: OF, by: "Ann", at: NOW } } };
    const renamed = answer(dep, system("Bar"), { file, intake: first.intake, now: LATER });
    expect(renamed.intake.services.map((s) => s.system)).toEqual(["Bar"]);
    expect(renamed.file.answers[twin]).toBeUndefined();
    const library = answer(dep, { choice: "library" }, { file, intake: first.intake, now: LATER });
    expect(library.intake.services).toEqual([]);
    // Someone answered the system's own card since: that stays.
    const own = { ...file, answers: { ...file.answers, [twin]: { choice: "no", of: OF, by: "Bob", at: LATER } } };
    expect(answer(dep, { choice: "library" }, { file: own, intake: first.intake, now: LATER }).file.answers[twin]!.choice).toBe("no");
  });
});

describe("Approve all of these", () => {
  it("takes the first choice as shown, and only what dp backs, is open, unchanged and complete", () => {
    const cards = [
      card("c1:a", { fields: [text("description", { value: "Payments" })] }),
      card("c1:b", { backed: false }),
      card("c1:c", { of: "new" }),
      card("c1:d", { fields: [text("name", { required: true })] }),
      card("c1:e", { state: "answered" }),
      card("c1:f", { state: "inModel", choices: [] }),
    ];
    const file = { ...emptyInterview(), answers: { "c1:e": { choice: "yes", of: OF, by: "Bob", at: NOW } } };
    const r = merge(cards, { approve: Object.fromEntries([...cards.map((c) => c.id), "c1:none"].map((id) => [id, OF])) }, { file });
    expect(r.errors).toEqual([]);
    expect(r.file.answers["c1:a"]).toEqual({ choice: "yes", values: { description: "Payments" }, taken: { description: "scan" }, of: OF, all: true, by: "Ann", at: NOW });
    expect(r.file.answers["c1:e"]!.by).toBe("Bob");
    expect(r.skipped).toEqual([
      { id: "c1:b", why: TEXTS.notBacked },
      { id: "c1:c", why: TEXTS.stale },
      { id: "c1:d", why: "“name” is still empty." },
      { id: "c1:e", why: TEXTS.stale },
      { id: "c1:f", why: TEXTS.changeInModel },
      { id: "c1:none", why: TEXTS.noSuchCard },
    ]);
  });
});

describe("the checklist", () => {
  it("gets what nobody knows, and gives it back once somebody does", () => {
    const c = card("c1:ask:support", { of: "-", question: "Q".repeat(600) });
    const r = answer(c, { of: "-", choice: DONT_KNOW });
    expect(r.checklist).toEqual({ add: [{ key: c.id, text: "Q".repeat(500) }], gone: [] });
    const knows = answer(c, { of: "-" }, { file: r.file });
    expect(knows.checklist).toEqual({ add: [], gone: [c.id] });
    expect(merge([c], { answers: { [c.id]: null } }, { file: r.file }).checklist.gone).toEqual([c.id]);
    // Saying it twice asks once.
    expect(answer(c, { of: "-", choice: DONT_KNOW }, { file: r.file, now: LATER }).checklist).toEqual({ add: [], gone: [] });
    // A description nobody has is no question for a meeting (R18).
    const about = card("el:api~about");
    expect(answer(about, { choice: DONT_KNOW }).checklist.add).toEqual([]);
  });
});

describe("general context", () => {
  it("is kept by section, checked, and gone when it is empty", () => {
    const r = merge([], { context: { c1: { text: " The bank is replaced next year. " } } });
    expect(r.file.context).toEqual({ c1: { text: "The bank is replaced next year.", by: "Ann", at: NOW } });
    expect(merge([], { context: { c1: { text: "The bank is replaced next year." } } }, { file: r.file, now: LATER }).file.context.c1!.at).toBe(NOW);
    expect(merge([], { context: { c1: { text: "" } } }, { file: r.file }).file.context).toEqual({});
    expect(merge([], { context: { c1: null } }, { file: r.file }).file.context).toEqual({});
    expect(merge([], { context: { c9: { text: "x" } } }).errors[0]!.pointer).toBe("/context/c9");
    expect(merge([], { context: { c1: { text: "token = ghp_0123456789abcdefghijABCDEFGHIJ012345" } } }).errors[0]!.pointer).toBe("/context/c1/text");
  });
});

describe("a rejection in the review", () => {
  it("opens the cards again and keeps what was typed", () => {
    const next = withRejected(FULL, ["c1:system:Stripe", "c1:line:none"], "Bob", LATER);
    const { choice, all, by, at } = FULL.answers["c1:system:Stripe"]!;
    const WAS = { choice, by, at, ...(all ? { all } : {}) };
    expect(next.answers["c1:system:Stripe"]).toEqual({ choice: REJECTED_IN_REVIEW, values: { description: "Payments service" }, taken: { description: "scan" }, note: "Card payments only", files: FULL.answers["c1:system:Stripe"]!.files, of: OF, was: WAS, by: "Bob", at: LATER }); // prettier-ignore
    expect(next.answers["c1:line:none"]).toEqual({ choice: REJECTED_IN_REVIEW, was: null, by: "Bob", at: LATER });
    expect(withRejected(next, ["c1:system:Stripe"], "Eve", LATER).answers["c1:system:Stripe"]!.by).toBe("Bob");
    expect(() => interviewText(next)).not.toThrow();
  });
});

describe("text from a repository", () => {
  it("is merged in time that grows with its length", () => {
    const long = `${" ".repeat(4_000)}x${" ".repeat(900)}`;
    const items = Array.from({ length: 2_000 }, (_, i) => ({ id: `npm:p${i}`, label: `p${i}` }));
    const c = card("c1:x", { fields: [text("t", { max: 5_000, lines: 4, value: long }), { key: "items", label: "Items", kind: "ticks", options: items, typed: "Other" }] });
    const started = performance.now();
    const r = answer(c, { values: { t: `${long}${long.slice(0, 50)}`, items: { yes: [], no: items.map((i) => i.id) } } });
    expect(r.errors).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1_500);
  });
});
