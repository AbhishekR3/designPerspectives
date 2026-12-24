/** BMO's suggested labels replace the current ones when a person accepts them (COD-02, OQ-COD-1): only for suggest-labels, chosen by the server, never by the file. */

import { afterEach, describe, expect, it } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { Drafts, registerDraftHooks } from "../../src/core/drafts.js";
import { buildIndex, createRelationship } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { ImportRejected, importToDraft } from "../../src/import/importer.js";
import { importDir } from "../../src/import/intake.js";
import { readImportFile, readReview, rebuildReview, reviewHooks, setDecision } from "../../src/import/review.js";
import { reviewPath } from "../../src/import/lastImport.js";
import { parseImportFile } from "../../src/import/schema.js";
import type { ImportFile, ImportRelationship } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";
import fs from "node:fs";
import path from "node:path";

const DATE = "2026-12-18";
const SIGN_IN = "sign-in-controller--security-component";
const RESET = "reset-password-controller--security-component";

function setup() {
  const dir = demoDir({ unlabelled: true });
  const main = new Project(dir);
  const drafts = new Drafts(main);
  return { dir, main, drafts };
}
type Setup = ReturnType<typeof setup>;

const rel = (id: string, description: string): ImportRelationship => {
  const [source, target] = id.split("--") as [string, string];
  return { id, source, target, description, evidence: [{ kind: "user", note: "the person said so" }] };
};
const labels = (...rels: ImportRelationship[]): ImportFile => ({ schemaVersion: 1, level: "all", objects: [], relationships: rels });
const NEW_LABELS = () => labels(rel(SIGN_IN, "Checks sign-in credentials with"), rel(RESET, "Hashes new passwords with"));

const run = (s: Setup, file: ImportFile, replaceDescriptions?: boolean) =>
  importToDraft(s.drafts, file, { title: "BMO: relationship labels", author: "BMO", date: DATE, ...(replaceDescriptions !== undefined ? { replaceDescriptions } : {}) });
const descIn = (p: Project, id: string) => buildIndex(p.workspace).rel(id).description;

afterEach(() => registerDraftHooks(reviewHooks));

describe("replaceDescriptions (suggest-labels)", () => {
  it('writes the suggested label over "Uses" in the draft, and the review item carries the old label', () => {
    const s = setup();
    expect(descIn(s.main, SIGN_IN)).toBe("Uses");
    const r = run(s, NEW_LABELS(), true);
    expect(r.report.kept).toEqual([]);
    expect(r.report.updated.map((u) => [u.id, u.fields])).toEqual([
      [SIGN_IN, ["description"]],
      [RESET, ["description"]],
    ]);
    const draft = s.drafts.get(r.draftId);
    expect(descIn(draft, SIGN_IN)).toBe("Checks sign-in credentials with");
    expect(descIn(draft, RESET)).toBe("Hashes new passwords with");
    expect(descIn(s.main, SIGN_IN)).toBe("Uses"); // main untouched until applied
    const review = readReview(s.main.dir, r.draftId)!;
    expect(review.items[`relationship:${SIGN_IN}`]).toMatchObject({ name: "Checks sign-in credentials with", oldDescription: "Uses", decision: "pending" });
    expect(review.items[`relationship:${RESET}`]!.oldDescription).toBe("Uses");
    // The review file keeps it (round trip), and a review made again from the draft finds it too.
    expect(fs.readFileSync(reviewPath(s.main.dir, r.draftId), "utf-8")).toContain('"oldDescription": "Uses"');
    fs.rmSync(reviewPath(s.main.dir, r.draftId));
    expect(rebuildReview(s.drafts, r.draftId).items[`relationship:${SIGN_IN}`]!.oldDescription).toBe("Uses");
  });

  it('an accepted item applies the new label; a rejected one keeps "Uses" after apply', () => {
    const s = setup();
    const id = run(s, NEW_LABELS(), true).draftId;
    setDecision(s.drafts, id, `relationship:${SIGN_IN}`, "accepted", "Ann");
    const rejected = setDecision(s.drafts, id, `relationship:${RESET}`, "rejected", "Ann");
    expect(rejected.reverted).toEqual([`rel:${RESET}`]);
    expect(descIn(s.drafts.get(id), RESET)).toBe("Uses"); // the reject put the old label back in the draft
    expect(s.drafts.apply(id)).toMatchObject({ kept: false });
    s.main.reloadIfChanged();
    expect(descIn(s.main, SIGN_IN)).toBe("Checks sign-in credentials with");
    expect(descIn(s.main, RESET)).toBe("Uses");
  });

  it("replaces a label a person wrote too (whatever it is), but no other field and no other kind of entry", () => {
    const s = setup();
    s.main.edit((ws) => {
      buildIndex(ws).rel(SIGN_IN).description = "Calls";
      buildIndex(ws).rel(SIGN_IN).technology = "Python";
    });
    const file = labels({ ...rel(SIGN_IN, "Checks sign-in credentials with"), technologies: ["Java"] });
    const r = run(s, file, true);
    expect(descIn(s.drafts.get(r.draftId), SIGN_IN)).toBe("Checks sign-in credentials with");
    expect(buildIndex(s.drafts.get(r.draftId).workspace).rel(SIGN_IN).technology).toBe("Python");
    expect(r.report.kept.map((k) => [k.field, k.reason])).toEqual([["technologies", "not-empty"]]);
    expect(readReview(s.main.dir, r.draftId)!.items[`relationship:${SIGN_IN}`]!.oldDescription).toBe("Calls");
  });

  it('an ordinary import of the same file keeps "Uses" (not-empty) and makes no item', () => {
    const s = setup();
    const r = run(s, NEW_LABELS());
    expect(r.report.updated).toEqual([]);
    expect(r.report.kept.map((k) => [k.id, k.field, k.reason])).toEqual([
      [SIGN_IN, "description", "not-empty"],
      [RESET, "description", "not-empty"],
    ]);
    expect(descIn(s.drafts.get(r.draftId), SIGN_IN)).toBe("Uses");
    expect(readReview(s.main.dir, r.draftId)!.items).toEqual({});
  });

  it("cannot be set through an import file: the parser refuses the field, and a file object carrying it changes nothing", () => {
    const text = JSON.stringify({ ...NEW_LABELS(), replaceDescriptions: true });
    const parsed = parseImportFile(text);
    expect(parsed.file).toBeUndefined();
    expect(parsed.errors.map((e) => e.pointer).join(" ")).toContain("replaceDescriptions");
    const s = setup();
    const sneaky = { ...NEW_LABELS(), replaceDescriptions: true } as unknown as ImportFile;
    const r = run(s, sneaky);
    expect(descIn(s.drafts.get(r.draftId), SIGN_IN)).toBe("Uses");
    expect(r.report.kept.every((k) => k.reason === "not-empty")).toBe(true);
  });

  it("two relationships between the same pair cannot get the same label: the file is refused, no draft is kept, nothing crashes", () => {
    const s = setup();
    s.main.edit((ws) => {
      createRelationship(ws, { sourceId: "sign-in-controller", destinationId: "security-component", description: "Reads session tokens from", id: "sign-in-controller--security-component-2" });
    });
    // The label another relationship of the pair already has.
    expect(() => run(s, labels(rel(SIGN_IN, "Reads session tokens from")), true)).toThrow(ImportRejected);
    // The same new label for both relationships of the pair.
    s.main.edit((ws) => {
      buildIndex(ws).rel("sign-in-controller--security-component-2").description = "";
    });
    const twin = labels(rel(SIGN_IN, "Checks sign-in credentials with"), { ...rel(SIGN_IN, "Checks sign-in credentials with"), id: "sign-in-controller--security-component-2" });
    let err: unknown;
    try {
      run(s, twin, true);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ImportRejected);
    expect((err as ImportRejected).errors.map((e) => e.message).join(" ")).toMatch(/already in this file/);
    expect(s.drafts.list()).toEqual([]);
    expect(descIn(s.main, SIGN_IN)).toBe("Uses");
  });
});

describe("through BMO (makeImportDraft sets the option for suggest-labels only)", () => {
  it('a suggest-labels run makes a draft whose item replaces "Uses" and shows the old label', async () => {
    const dir = demoDir({ unlabelled: true });
    const answer = JSON.stringify(labels(rel(SIGN_IN, "Checks sign-in credentials with")));
    const c = client(dir, { bmoBackend: fakeBackend({ "suggest-labels": answer }) });
    const pv = await c.post("/api/bmo/preview", { task: "suggest-labels" });
    expect(pv.status, pv.text).toBe(200);
    const res = await c.post("/api/bmo/run", { task: "suggest-labels", hash: pv.json().hash });
    expect(res.status, res.text).toBe(200);
    const { draftId } = res.json();
    const onDraft = c.at(`draft:${draftId}`);
    const state = await ok(onDraft.get("/api/state"));
    expect(state.relationships.find((r: { id: string }) => r.id === SIGN_IN).description).toBe("Checks sign-in credentials with");
    const { review } = await ok(onDraft.get("/api/import/review"));
    expect(review.items[`relationship:${SIGN_IN}`]).toMatchObject({ oldDescription: "Uses", decision: "pending" });
    const main = await ok(c.get("/api/state"));
    expect(main.relationships.find((r: { id: string }) => r.id === SIGN_IN).description).toBe("Uses");
  });
});

describe("through the Import page's handoff (the answer of a person's own coding agent)", () => {
  /** Writes the handoff of a task and gives back its result as the agent leaves it: result.json in the handoff folder. */
  const asked = async (dir: string, request: object) => {
    const c = client(dir);
    await ok(c.post("/api/import/handoff", request));
    return (file: ImportFile) => {
      fs.writeFileSync(path.join(importDir(dir), "handoff", "result.json"), JSON.stringify(file));
      return c.post("/api/import/handoff/result", {});
    };
  };
  const modelDir = (dir: string) => path.join(dir, "architecture");
  const labelsIn = (dir: string, draftId: string) => {
    const draft = new Drafts(new Project(dir)).get(draftId);
    return [SIGN_IN, RESET].map((id) => descIn(draft, id));
  };

  it('a new label replaces "Uses" in the draft, as in a direct run, and the review shows the old one', async () => {
    const dir = demoDir({ unlabelled: true });
    const answer = await asked(dir, { task: "suggest-labels" });
    const made = await ok(answer(NEW_LABELS()));
    expect(made.report.kept).toEqual([]);
    expect(labelsIn(dir, made.draftId)).toEqual(["Checks sign-in credentials with", "Hashes new passwords with"]);
    expect(readReview(modelDir(dir), made.draftId)!.items[`relationship:${SIGN_IN}`]).toMatchObject({ oldDescription: "Uses", decision: "pending" });
    expect(descIn(new Project(dir), SIGN_IN)).toBe("Uses"); // main untouched until applied
  });

  it("a label a person wrote stays: it is not asked about, and an answer that names it all the same makes no draft", async () => {
    const dir = demoDir({ unlabelled: true });
    const write = (id: string, label: string) =>
      new Project(dir).edit((ws) => {
        buildIndex(ws).rel(id).description = label;
      });
    write(RESET, "Hashes with");
    const answer = await asked(dir, { task: "suggest-labels" });
    const made = await ok(answer(labels(rel(SIGN_IN, "Checks sign-in credentials with"))));
    expect(labelsIn(dir, made.draftId)).toEqual(["Checks sign-in credentials with", "Hashes with"]);
    // Written while the agent was at work.
    write(SIGN_IN, "Signs people in with");
    const late = await answer(NEW_LABELS());
    expect([late.status, late.json().errors.map((e: { message: string }) => e.message)]).toEqual([
      422,
      [`"${SIGN_IN}" is not one of the relationships asked about.`, `"${RESET}" is not one of the relationships asked about.`],
    ]);
    expect(new Drafts(new Project(dir)).list()).toHaveLength(1);
  });

  it("only for suggest-labels: the answer to another task keeps the label of the model, and so does the same file pasted under Import", async () => {
    const dir = demoDir({ unlabelled: true });
    const answer = await asked(dir, { task: "describe-to-model", text: "The sign-in controller checks sign-in credentials." });
    for (const res of [await answer(NEW_LABELS()), await client(dir).post("/api/import/file", { text: JSON.stringify(NEW_LABELS()) })]) {
      const made = await ok(Promise.resolve(res));
      expect(made.report.kept.map((k: { reason: string }) => k.reason)).toEqual(["not-empty", "not-empty"]);
      expect(labelsIn(dir, made.draftId)).toEqual(["Uses", "Uses"]);
    }
  });

  it("the draft says where the answer came from, whatever the answer says of itself; a file a person brings in keeps its own words", async () => {
    const dir = demoDir({ unlabelled: true });
    const file: ImportFile = { ...NEW_LABELS(), source: { kind: "hand", model: "a person, honestly" } };
    const answer = await asked(dir, { task: "suggest-labels" });
    const made = await ok(answer(file));
    expect(readImportFile(modelDir(dir), made.draftId)!.source).toEqual({ kind: "bmo", backend: "handoff" });
    const brought = await ok(client(dir).post("/api/import/file", { text: JSON.stringify(file) }));
    expect(readImportFile(modelDir(dir), brought.draftId)!.source).toEqual(file.source);
  });
});
