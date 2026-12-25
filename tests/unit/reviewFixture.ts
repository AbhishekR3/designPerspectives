/** Design reviews in tests (Wave 31): a small model of detectorFixture.ts as a project on disk, reviews over the API, and which files a step wrote. */

import fs from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import { ChecklistStore, checklistPath, type NewReviewRow } from "../../src/core/checklist.js";
import { initProject, Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { changeRules } from "../../src/core/rules/settings.js";
import { dumpWorkspace } from "../../src/core/workspace.js";
import type { ProjectPermission } from "../../src/shared/permissions.js";
import type { RulesChange } from "../../src/shared/rules.js";
import type { ChecklistItem, DesignReviewResponse, DesignReviewRow, Finding, FindingsResponse, ObjectTarget } from "../../src/shared/types.js";
import { box, boxes, line, model, type Obj, type Parts } from "./detectorFixture.js";
import { client, ok, tmpDir, type Client } from "./helpers.js";

// ------------------------------------------------------------------ a project

/** A project whose model is made of `parts`, with this change of its rules. */
export function projectOf(parts: Parts, rules: RulesChange | null = null): string {
  const dir = tmpDir();
  initProject(dir, { name: "Shop" });
  fs.writeFileSync(path.join(dir, "architecture", "workspace.json"), dumpWorkspace(model(parts)));
  if (rules) new Project(dir).edit((_ws, sc) => changeRules(sc, rules));
  return dir;
}

/** A line with a label and a technology, so nothing is said about the line itself. */
export const says = (from: string, to: string): Obj => line(from, to, {}, { technology: "HTTPS" });

/** The shop: A, B and C call each other in a loop, D stands alone, and so does the system "bank" with its container VAULT. */
export const LOOP: Parts = {
  people: boxes("ana"),
  containers: [box("a", {}, { components: boxes("a1") }), ...boxes("b", "c", "d")],
  systems: [box("bank", {}, { containers: boxes("vault") })],
  lines: [says("a", "b"), says("b", "c"), says("c", "a")],
};

export const PROJECT: ObjectTarget = { type: "project" };
export const at = (id: string): { type: "element"; id: string } => ({ type: "element", id });
/** Whether no character that takes two places is cut in two: half of one does not survive being written. */
export const isWhole = (text: string): boolean => Buffer.from(text, "utf-8").toString("utf-8") === text;

/** Sign-in on, with one person for each entry, named after it and holding just these permissions (and `open`). */
export async function people<T extends string>(dir: string, who: Record<T, readonly ProjectPermission[]>, opts: { readOnly?: boolean } = {}): Promise<Record<T, Client>> {
  const names = Object.keys(who) as T[];
  const role = (name: T) => ({ id: name, name, permissions: [...new Set<ProjectPermission>(["open", ...who[name]])], defaultLens: "architect", cannotSee: [] });
  saveRoles(dir, [...presetRoles(), ...names.map(role)], null);
  // Somebody has to be able to change the roles.
  const c = client(dir, { users: [{ name: "keeper", role: "architect" }, ...names.map((name) => ({ name, role: name }))], ...opts });
  const out = {} as Record<T, Client>;
  for (const name of names) out[name] = await c.as(name);
  return out;
}

// ------------------------------------------------------------------ reviews over the API

export interface Picks {
  scope?: ObjectTarget;
  list?: boolean;
  notes?: string[];
  findings?: string[];
  rules?: string[];
  decisions?: string[];
}
export const start = (c: Client, picks: Picks): Promise<DesignReviewResponse> => ok(c.post("/api/reviews", { scope: PROJECT, list: false, notes: [], findings: [], rules: [], ...picks }));
export const review = (c: Client, id: string): Promise<DesignReviewResponse> => ok(c.get(`/api/reviews/${id}`));
export const patch = (c: Client, row: DesignReviewRow | ChecklistItem, change: object): Promise<ChecklistItem> => ok(c.patch(`/api/checklist/${"item" in row ? row.item.id : row.id}`, change));

/** The row made from this entry of the list, note, finding or rule. */
export function rowFrom({ rows }: DesignReviewResponse, id: string): DesignReviewRow {
  const found = rows.filter((r) => r.item.review?.from.id === id);
  expect(found, id).toHaveLength(1);
  return found[0]!;
}
export const froms = (r: DesignReviewResponse): string[] => r.rows.map((x) => `${x.item.review?.from.type}:${x.item.review?.from.id}`);

export const findingsOf = async (c: Client, rule?: string): Promise<Finding[]> =>
  ((await ok(c.get("/api/findings"))) as FindingsResponse).findings.filter((f) => rule === undefined || f.rule === rule);

/** A request that must be refused with this status and a message like this. */
export async function refused(p: ReturnType<Client["get"]>, status: number, says: RegExp | string): Promise<void> {
  const r = await p;
  expect(r.status, r.text).toBe(status);
  const { detail } = r.json() as { detail: string };
  if (typeof says === "string") expect(detail).toBe(says);
  else expect(detail).toMatch(says);
}

// ------------------------------------------------------------------ the store without the API

export const storeOf = (dir: string, opts: { now?: () => number; readOnly?: boolean } = {}): ChecklistStore => new ChecklistStore(checklistPath(dir), opts);
export const ruleRows = (...ids: string[]): NewReviewRow[] => ids.map((id) => ({ text: `Problem ${id}`, from: { type: "rule", id } }));

// ------------------------------------------------------------------ the disk

/** Every file under `dir`, links not followed, by its path from there. */
export function filesIn(dir: string): Record<string, string> {
  const all = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
  return Object.fromEntries(all.map((e) => path.join(e.parentPath, e.name)).map((f) => [path.relative(dir, f).split(path.sep).join("/"), fs.readFileSync(f, "utf-8")]));
}

/** Which files a step added (`+`), changed (`~`) and took away (`-`). */
export function written(before: Record<string, string>, after: Record<string, string>): string[] {
  const out = Object.keys(after).flatMap((f) => (before[f] === undefined ? [`+ ${f}`] : before[f] === after[f] ? [] : [`~ ${f}`]));
  return [...out, ...Object.keys(before).flatMap((f) => (after[f] === undefined ? [`- ${f}`] : []))].sort();
}

/** What `step` answers, and the files it wrote. */
export async function watched<T>(dir: string, step: () => Promise<T>): Promise<{ answer: T; files: string[] }> {
  const before = filesIn(dir);
  const answer = await step();
  return { answer, files: written(before, filesIn(dir)) };
}

export const itemFile = (dir: string, id: string): string => path.join(checklistPath(dir), `${id}.json`);
export const readItem = (dir: string, id: string): Obj => JSON.parse(fs.readFileSync(itemFile(dir, id), "utf-8")) as Obj;
/** Write an item file as somebody does by hand, or a newer dp. */
export function putItem(dir: string, item: Obj): void {
  fs.mkdirSync(checklistPath(dir), { recursive: true });
  fs.writeFileSync(itemFile(dir, String(item.id)), `${JSON.stringify(item, null, 2)}\n`);
}
