/** Key code in an import file (COD-15, COD-17, Wave 15a): what the checks let through, that only entries found in the code reach a draft, and that a second import keeps what a person changed. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { projectCodeGate } from "../../src/assistant/fileGate.js";
import { describeSystem, importLevelSystem, suggestLabelsSystem } from "../../src/assistant/prompts.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { buildIndex, createElement, elementSummary, updateElement } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { stableJson } from "../../src/core/util.js";
import { checkImport } from "../../src/import/checks.js";
import { ImportRejected, importToDraft, type ImportOptions } from "../../src/import/importer.js";
import { ledgerPath, readLedger } from "../../src/import/lastImport.js";
import { readReview, setDecision } from "../../src/import/review.js";
import { IMPORT_SCHEMA } from "../../src/import/schema.js";
import type { ImportFile, ImportObject, KeyCodeEntry } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";

const CODE = {
  "api/start.ts": "export function start() {\n  return listen();\n}\n",
  "api/pay/charge.ts": "import x from 'y';\nexport function charge() {}\n",
  "api/.env": "TOKEN=abc\n",
  "web/page.ts": "export const page = 1;\n",
};

function setup() {
  const dir = tmpDir();
  for (const [f, text] of Object.entries(CODE)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  initProject(dir, { name: "Shop" });
  const main = new Project(dir);
  main.edit((ws) => {
    createElement(ws, { kind: "softwareSystem", name: "Shop" });
    createElement(ws, { kind: "container", parentId: "shop", name: "Web" });
  });
  return { dir, main, drafts: new Drafts(main), code: new DiskCode(dir) };
}
type Setup = ReturnType<typeof setup>;

const api = (keyCode: KeyCodeEntry[], more: Partial<ImportObject> = {}): ImportFile => ({
  schemaVersion: 1,
  level: "c2",
  source: { kind: "hand" },
  objects: [{ id: "api", type: "container", name: "API", parent: "shop", codePaths: ["api"], keyCode, ...more }],
  relationships: [],
});
const START: KeyCodeEntry = { path: "api/start.ts", name: "start", line: 1, note: "Every run begins here" };
const CHARGE: KeyCodeEntry = { path: "api/pay/charge.ts", name: "charge" };

const go = (s: Setup, file: ImportFile, opts: Partial<ImportOptions> = {}) => importToDraft(s.drafts, file, { title: "Key code", date: "2026-12-23", ...opts });
const inDraft = (s: Setup, id: string) => elementSummary(buildIndex(s.drafts.get(id).workspace), "api");
function applied(s: Setup, id: string): void {
  for (const key of Object.keys(readReview(s.main.dir, id)!.items)) setDecision(s.drafts, id, key, "accepted", "Tester");
  s.drafts.apply(id);
  s.main.reloadIfChanged();
}
const gate = (s: Setup) => {
  const g = projectCodeGate(s.main, s.code);
  if ("problem" in g) throw new Error(g.problem);
  return g.gate;
};

describe("the checks", () => {
  it("only containers and components have key code, and each entry lies inside the code paths", () => {
    const s = setup();
    const system: ImportFile = { schemaVersion: 1, level: "c1", objects: [{ id: "mail", type: "system", name: "Mail", keyCode: [START] }], relationships: [] };
    expect(checkImport(system, s.main, s.code, gate(s)).errors).toEqual([{ pointer: "/objects/0/keyCode", message: "Only containers and components have key code." }]);
    const { errors } = checkImport(api([{ path: "web/page.ts" }]), s.main, s.code, gate(s));
    expect(errors).toEqual([{ pointer: "/objects/0/keyCode", message: expect.stringContaining("web/page.ts") }]);
    expect(checkImport(api([{ path: "../outside.ts" }]), s.main, s.code, gate(s)).errors).toHaveLength(1);
  });

  it("leaves out what is not found in the code, or is closed, with a warning, and keeps one whose line moved", () => {
    const s = setup();
    const file = api([START, { path: "api/start.ts", name: "gone" }, { path: "api/nothing.ts" }, { ...CHARGE, line: 1 }]);
    const { errors, warnings } = checkImport(file, s.main, s.code, gate(s));
    expect(errors).toEqual([]);
    expect(warnings.map((w) => w.pointer)).toEqual(["/objects/0/keyCode/1", "/objects/0/keyCode/2"]);
    // BMO can make up a name or a file, so nothing says that it was there once.
    expect(warnings.map((w) => w.message)).toEqual([
      'Left out of the key code: api/start.ts: gone. dp did not find "gone" in the file.',
      "Left out of the key code: api/nothing.ts. There is no such file.",
    ]);
    expect(file.objects[0]!.keyCode).toEqual([START, { ...CHARGE, line: 1 }]);
  });

  it("with no gate nothing is left out, and a warning says that the entries were not checked", () => {
    const s = setup();
    const file = api([START, { path: "api/nothing.ts" }]);
    expect(checkImport(file, s.main, s.code).warnings).toEqual([{ pointer: "/objects/0/keyCode", message: "The key code was not checked against the code." }]);
    expect(file.objects[0]!.keyCode).toHaveLength(2);
  });

  it("BMO's prompts print the schema with it, and ask for it for components only", () => {
    const printed = stableJson(IMPORT_SCHEMA).trimEnd();
    expect(printed).toContain('"keyCode"');
    const asks = "keyCode, at most 5 files inside its codePaths";
    for (const variant of ["direct", "handoff"] as const) {
      for (const text of [describeSystem(variant), suggestLabelsSystem(variant), ...(["c1", "c2", "c3"] as const).flatMap((l) => [importLevelSystem(l, variant), importLevelSystem(l, variant, true)])])
        expect(text).toContain(printed);
      for (const level of ["c1", "c2", "c3"] as const) expect(importLevelSystem(level, variant).includes(asks), level).toBe(level === "c3");
    }
  });
});

describe("the importer", () => {
  it("writes the entries that are found, and an import is never made without the check", () => {
    const s = setup();
    const r = go(s, api([START, { path: "api/nothing.ts" }, CHARGE]));
    expect(inDraft(s, r.draftId).keyCode).toEqual([START, CHARGE]);
    expect(r.warnings.map((w) => w.pointer)).toEqual(["/objects/0/keyCode/1"]);
    applied(s, r.draftId);
    const again = go(s, api([{ note: START.note!, line: 1, name: "start", path: "api/start.ts" }, CHARGE]), { title: "Again" });
    expect(again.report).toMatchObject({ created: [], updated: [], kept: [], unchanged: 1 });
    // The ledger holds one text per entry, with the keys in one order.
    expect(readLedger(ledgerPath(s.main.dir)).elements.api!.keyCode).toEqual([JSON.stringify(START), JSON.stringify(CHARGE)]);
  });

  it("leaves every entry out when the intake that says what is closed cannot be read", () => {
    const s = setup();
    fs.mkdirSync(path.join(s.main.dir, "import"), { recursive: true });
    fs.writeFileSync(path.join(s.main.dir, "import", "intake.json"), "{ not json");
    const r = go(s, api([START]));
    expect(inDraft(s, r.draftId).keyCode).toEqual([]);
    expect(r.warnings).toHaveLength(1);
  });

  it("keeps what a person changed since the last import", () => {
    const s = setup();
    applied(s, go(s, api([START])).draftId);
    s.main.edit((ws, sc) => updateElement(ws, sc, "api", { keyCode: [CHARGE] }));
    const r = go(s, api([START, CHARGE]), { title: "Again" });
    expect(r.report.kept).toMatchObject([{ id: "api", field: "keyCode", reason: "your-edit" }]);
    expect(inDraft(s, r.draftId).keyCode).toEqual([CHARGE]);
  });

  it("keeps main's when the file's lies outside the code paths a person set, and takes the rest of the file", () => {
    const s = setup();
    applied(s, go(s, api([CHARGE], { codePaths: ["api"] })).draftId);
    s.main.edit((ws, sc) => updateElement(ws, sc, "api", { codePaths: ["api/pay"] }));
    const r = go(s, api([START, CHARGE], { description: "Takes orders." }), { title: "Again" });
    expect(r.report.kept.map((k) => [k.field, k.reason, k.message])).toEqual([
      ["codePaths", "your-edit", expect.any(String)],
      ["keyCode", "outside-paths", "Kept: the file's key code lies outside the code paths the model has."],
    ]);
    expect(inDraft(s, r.draftId)).toMatchObject({ description: "Takes orders.", codePaths: ["api/pay"], keyCode: [CHARGE] });
  });

  it("a file may repeat what the model has, although the file or folder is gone by now", () => {
    const s = setup();
    applied(s, go(s, api([START, CHARGE])).draftId);
    fs.rmSync(path.join(s.dir, "api"), { recursive: true });
    const r = go(s, api([START, CHARGE], { owner: "Orders team" }), { title: "Again" });
    expect(r.warnings).toEqual([]);
    expect(inDraft(s, r.draftId)).toMatchObject({ owner: "Orders team", codePaths: ["api"], keyCode: [START, CHARGE] });
    expect(() => go(s, api([{ path: "elsewhere/x.ts" }]), { title: "Third" })).toThrow(ImportRejected);
  });
});
