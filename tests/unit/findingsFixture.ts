/** A small shop with one of everything `dp check` warns about (Wave 6), and ways to change its files by hand, for the tests of findings. */

import fs from "node:fs";
import path from "node:path";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { projectRefs } from "../../src/core/attachmentRefs.js";
import { AttachmentStore, attachmentsPath, MAX_PROJECT_BYTES } from "../../src/core/attachments.js";
import { checklistPath, ChecklistStore } from "../../src/core/checklist.js";
import { checkProject, type CheckOptions, type CheckResult } from "../../src/core/cliReports.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { ownFolderTest } from "../../src/core/codeView.js";
import { commentsPath, CommentStore, targetNamesIn } from "../../src/core/comments.js";
import { Drafts } from "../../src/core/drafts.js";
import type { FindingsInput } from "../../src/core/findingChecks.js";
import { createFlow, STEP_DATA_PROPERTY, updateFlow } from "../../src/core/flows.js";
import {
  ACCESS_KEY,
  ATTACHMENTS_KEY,
  buildIndex,
  CODE_KEY,
  createElement,
  createRelationship,
  DATA_KEY,
  EXAMPLE_KEY,
  KEY_CODE_KEY,
  setProp,
  STAGES_KEY,
  type Index,
} from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { referencePath, ReferenceStore } from "../../src/core/reference.js";
import { readRules } from "../../src/core/rules/settings.js";
import { atomicWrite, stableJson } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace, type Workspace } from "../../src/core/workspace.js";
import { projectCodeGate } from "../../src/assistant/fileGate.js";
import { defaultIntake, intakePath, type Intake } from "../../src/import/intake.js";
import type { Finding } from "../../src/shared/types.js";
import { ageStoredFiles } from "./attachmentFiles.js";
import { tmpDir } from "./helpers.js";
import { scanShop, writeAll } from "./importPartsFixture.js";

/** The hash of the stored file nothing uses, and of the attached file that is not stored. */
export const UNUSED = "ab".repeat(32);
export const MISSING = "cd".repeat(32);
export const DAY = "2026-12-23";
/** Over the sample cap. */
export const LONG = "x".repeat(1200);
/** From this many bytes on, the store is near its cap. */
export const NEAR_CAP = Math.ceil(0.8 * MAX_PROJECT_BYTES);

export const wsFile = (dir: string): string => path.join(dir, "architecture", "workspace.json");
export const decisionFile = (dir: string, name = "0007-use-one-database.md"): string => path.join(dir, "architecture", "decisions", name);

/** Change the model as a person does who edits the file: nothing is checked. */
export function byHand(dir: string, change: (ws: Workspace, idx: Index) => void): void {
  const ws = readWorkspace(wsFile(dir));
  change(ws, buildIndex(ws));
  fs.writeFileSync(wsFile(dir), dumpWorkspace(ws));
}

/** A property of an element or a relationship as JSON (null takes it away). */
export function put(dir: string, id: string, key: string, value: unknown): void {
  byHand(dir, (_, idx) => setProp(idx.elements.get(id) ?? idx.rel(id), key, value === null ? null : typeof value === "string" ? value : JSON.stringify(value)));
}

export function writeIntake(dir: string, change: Partial<Intake>): void {
  atomicWrite(intakePath(dir), stableJson({ ...defaultIntake(), ...change }));
}

/** The key code of the API: a file that is gone, a name that is gone, a file outside the code paths, a name that moved, and a file the intake closes. */
const KEY_CODE = [
  { path: "src/api/gone.ts", name: "run" },
  { path: "src/api/a.ts", name: "lost", line: 1 },
  { path: "src/worker/w.ts" },
  { path: "src/api/a.ts", name: "run", line: 3 },
  { path: "src/api/closed/k.ts", name: "secretly" },
];

export const DECISION = `---
status: accepted
kind: choice
date: 2026-12-01
affects: [old-store]
assumptions: [k-0123456789]
---

# Use one database

## Links

- [The schema](code:db/schema.sql#L10-L20)
- [The model](code:architecture/workspace.json)
`;

/**
 * The shop: Ana uses the API, which works on the Cards database, and each of the warnings of `dp check` once, but for the one
 * that needs a model too large for a test. The flow "Buy" goes Ana → API → Cards. No field is empty and no box is on its own (the
 * cart does a step of the line API → Cards), so the rules of the preset "C4 basics" (Wave 8) find nothing here: they have tests of their own.
 */
export function brokenShop(): string {
  const dir = tmpDir();
  writeAll(dir, {
    "src/api/a.ts": "export function run() {}\n",
    "src/api/loose.ts": "export const loose = 1;\n",
    "src/api/closed/k.ts": "export const secretly = 1;\n",
    "src/worker/w.ts": "export const w = 1;\n",
    "architecture/decisions/0007-use-one-database.md": DECISION,
  });
  initProject(dir, { name: "Shop" });
  writeIntake(dir, { mustNotOpen: ["src/api/closed/**"] });
  new Project(dir).edit((ws) => {
    createElement(ws, { kind: "person", name: "Ana", description: "A customer." });
    createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells things." });
    createElement(ws, { kind: "container", parentId: "shop", name: "API", description: "Takes orders.", technology: "Node.js" });
    createElement(ws, { kind: "component", parentId: "api", name: "Cart", description: "What is bought.", technology: "TypeScript" });
    createElement(ws, { kind: "container", parentId: "shop", name: "Cards", description: "How it is paid.", technology: "PostgreSQL" });
    createRelationship(ws, { sourceId: "ana", destinationId: "api", description: "Buys" });
    createRelationship(ws, { sourceId: "api", destinationId: "cards", description: "Stores", technology: "SQL" });
    const buy = createFlow(ws, "Buy");
    updateFlow(ws, buy, { steps: [{ relationshipId: "ana--api" }, { relationshipId: "api--cards", example: "short" }] });
  });
  byHand(dir, (ws, idx) => {
    const set = (id: string, key: string, value: unknown): void => setProp(idx.elements.get(id) ?? idx.rel(id), key, typeof value === "string" ? value : JSON.stringify(value));
    set("api", CODE_KEY, ["src/api", ".secret/x", "architecture/import", "src/none"]);
    set("api", KEY_CODE_KEY, KEY_CODE);
    set("api", ATTACHMENTS_KEY, [{ hash: MISSING, name: "runbook.txt", type: "text", size: 1204, by: "Ana", at: "2026-12-01T10:00:00.000Z" }]);
    set("cart", CODE_KEY, ["src/api/a.ts"]);
    set("cards", DATA_KEY, [
      { name: "card numbers", kind: "table", sensitive: true },
      { name: "audit log", kind: "table" },
    ]);
    set("api--cards", CODE_KEY, ["src/link"]);
    set("api--cards", ACCESS_KEY, [
      { asset: "card numbers", mode: "write", ops: "CD" },
      { asset: "audit log", mode: "read", ops: "R" },
      { asset: "coupons", mode: "read", ops: "R" },
    ]);
    set("api--cards", EXAMPLE_KEY, LONG);
    set("api--cards", STAGES_KEY, [{ id: "st-1", name: "Mask", elementId: "cart", example: `${LONG}yy` }]);
    ws.views.dynamicViews[0]!.properties![STEP_DATA_PROPERTY] = JSON.stringify({ "2": { example: `${LONG}yyy` } });
  });
  scanShop(dir);
  storeFile(dir, UNUSED, NEAR_CAP);
  ageStoredFiles(dir);
  return dir;
}

/** A stored PDF of `size` bytes (a file with nothing in it takes no room on the disk). */
export function storeFile(dir: string, hash: string, size = 10): void {
  const file = path.join(attachmentsPath(dir), `${hash}.pdf`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "");
  fs.truncateSync(file, size);
}

/** `dp check` of the project, with the gate of the command line. */
export function check(dir: string, opts: CheckOptions = {}): CheckResult {
  const project = new Project(dir);
  return checkProject(project, { keyCode: projectCodeGate(project), ...opts });
}

/** What the checks of the shop's main model are given, with `over` in place of some of it. */
export function inputOf(dir: string, over: Partial<FindingsInput> = {}): FindingsInput {
  const project = new Project(dir);
  const source = new DiskCode(dir);
  const readOnly = { readOnly: true };
  const sources = {
    project,
    drafts: new Drafts(project),
    comments: new CommentStore(commentsPath(dir), readOnly),
    reference: new ReferenceStore(referencePath(dir), "project", readOnly),
    nameOf: targetNamesIn(project.workspace),
  };
  return {
    workspace: project.workspace,
    decisions: project.decisions,
    index: buildIndex(project.workspace),
    rules: readRules(project.sidecar),
    tagGroups: project.sidecar.tagGroups,
    characteristics: project.sidecar.characteristics,
    code: { source, own: ownFolderTest(project, source), folder: dir },
    keyCode: projectCodeGate(project),
    scan: { root: dir },
    attachments: { store: new AttachmentStore(attachmentsPath(dir), readOnly), sources, refs: projectRefs },
    checklist: { open: () => new ChecklistStore(checklistPath(dir), readOnly) },
    ...over,
  };
}

/** Acknowledge findings, as the edit does it. */
export function acknowledge(dir: string, findings: readonly Finding[], reason = "Known."): void {
  byHand(dir, (ws, idx) => {
    for (const f of findings) acknowledgeFinding(ws, idx, f.target, { finding: f.id, reason, by: "Ann", date: DAY });
  });
}

/** The shop with every warning acknowledged. */
export function acknowledgedShop(): string {
  const dir = brokenShop();
  acknowledge(
    dir,
    check(dir).findings.filter((f) => f.severity === "warning"),
  );
  return dir;
}
