/** Fixtures of the tests of contracts: a shop whose payments service has an OpenAPI file and whose orders have a JSON Schema, with those who use both, and ways to change the files and to mark things as checked. */

import fs from "node:fs";
import path from "node:path";
import { contractsOf, markChecked, markPlan, type ContractsFound, type ContractsInput, type FoundItem } from "../../src/core/contracts.js";
import { CONTRACT_KEY } from "../../src/core/contractData.js";
import { heldFacts } from "../../src/core/impact.js";
import { ACCESS_KEY, buildIndex, createElement, createRelationship, DATA_KEY, ENDPOINTS_KEY, setProp } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { projectCodeGate } from "../../src/assistant/fileGate.js";
import type { ContractRef } from "../../src/shared/types.js";
import { byHand } from "./findingsFixture.js";
import { tmpDir } from "./helpers.js";

export const DAY = "2026-12-24";
export const API: ContractRef = { kind: "openapi", file: "api/payments.json", direction: "response" };
export const ORDER: ContractRef = { kind: "jsonschema", file: "schemas/order.json", direction: "message" };
export const POST = "/paths/~1api~1payments/post";

type Props = Record<string, unknown>;
const object = (properties: Props): Props => ({ type: "object", properties: Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, typeof v === "string" ? { type: v } : v])) });

/** What `POST /api/payments` answers when nothing changed. */
export const PAID: Props = { id: "string", total: "number" };
/** An OpenAPI text: each operation ("POST /api/payments") with the fields it answers. */
export function openApi(operations: Record<string, Props>, more: Props = {}): string {
  const paths: Record<string, Props> = {};
  for (const [name, fields] of Object.entries(operations)) {
    const [method = "", at = ""] = name.split(" ");
    paths[at] = { ...paths[at], [method.toLowerCase()]: { responses: { 200: { description: "ok", content: { "application/json": { schema: object(fields) } } } } } };
  }
  return JSON.stringify({ openapi: "3.0.0", info: { title: "Payments", version: "1" }, ...more, paths: { ...paths, ...(more.paths as Props | undefined) } });
}
export const PAYMENTS: Record<string, Props> = { "POST /api/payments": PAID, "GET /api/payments/{id}": { id: "string", state: "string" }, "DELETE /api/payments/{id}": {} };
export const schema = (fields: Props): string => JSON.stringify(object(fields));

export function write(dir: string, file: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
}

/** Set a `dp.*` list, or a text, of an element or a relationship as a person does who edits the file; null takes it away. */
export function put(dir: string, id: string, key: string, value: unknown): void {
  byHand(dir, (_, idx) => setProp(idx.elements.get(id) ?? idx.rel(id), key, value === null ? null : typeof value === "string" ? value : JSON.stringify(value)));
}

/**
 * The shop: Web and App call Payments (`web--payments` has the contract of its OpenAPI file and names two operations, `app--payments` one),
 * and Orders calls it too without saying how. Orders publishes Order on Events (`orders--events` has the contract of the schema), and Stats
 * reads it. Nothing is marked as checked.
 */
export function payShop(): string {
  const dir = tmpDir();
  write(dir, "api/payments.json", openApi(PAYMENTS));
  write(dir, "schemas/order.json", schema({ id: "string", total: "number" }));
  initProject(dir, { name: "Shop" });
  new Project(dir).edit((ws) => {
    createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells things." });
    for (const name of ["Web", "App", "Orders", "Payments", "Stats"]) createElement(ws, { kind: "container", parentId: "shop", name, description: "A part of it.", technology: "Node.js" });
    createElement(ws, { kind: "container", parentId: "shop", name: "Events", description: "Carries them.", technology: "Kafka" });
    const line = (sourceId: string, destinationId: string, description: string): string => createRelationship(ws, { sourceId, destinationId, description, technology: "HTTPS" });
    line("web", "payments", "Pays with");
    line("app", "payments", "Pays by");
    line("orders", "payments", "Asks");
    line("orders", "events", "Publishes orders to");
    line("stats", "events", "Reads orders from");
  });
  put(dir, "events", DATA_KEY, [{ name: "Order", kind: "topic" }]);
  put(dir, "web--payments", ENDPOINTS_KEY, [
    { method: "POST", path: "/api/payments" },
    { method: "GET", path: "/api/payments/{id}" },
  ]);
  put(dir, "app--payments", ENDPOINTS_KEY, [{ method: "POST", path: "/api/payments" }]);
  put(dir, "orders--events", ACCESS_KEY, [{ asset: "Order", mode: "write", ops: "C" }]);
  put(dir, "stats--events", ACCESS_KEY, [{ asset: "Order", mode: "read", ops: "R" }]);
  put(dir, "web--payments", CONTRACT_KEY, [API]);
  put(dir, "orders--events", CONTRACT_KEY, [ORDER]);
  return dir;
}

/** What the engine finds in the project as it is now. */
export function look(dir: string, over: Partial<ContractsInput> = {}): ContractsFound {
  const project = new Project(dir);
  const index = buildIndex(project.workspace);
  return contractsOf({ index, code: projectCodeGate(project), facts: heldFacts(index), ...over })!;
}

export const itemsOf = (found: ContractsFound): FoundItem[] => found.contracts.flatMap((c) => c.items);
/** Each item as "relationship, what: state". */
export const states = (dir: string, over: Partial<ContractsInput> = {}): string[] => itemsOf(look(dir, over)).map((i) => `${i.relationshipId}, ${i.what}: ${i.state}`);
/** What is said of each contract, or a part of it, that dp cannot use. */
export const problems = (dir: string, over: Partial<ContractsInput> = {}): string[] => look(dir, over).contracts.flatMap((c) => c.problems.map((p) => `${p.state}: ${p.text}`));

/** Mark things on a relationship as checked, as the edit does it: all of them, or those that are of one of `what`. */
export function mark(dir: string, relationshipId: string, what?: readonly string[], who: { by?: string | null; date: string } = { by: "Ann", date: DAY }): void {
  const items = itemsOf(look(dir)).filter((i) => i.relationshipId === relationshipId && (!what || what.includes(i.what)));
  if (!items.length) throw new Error(`nothing to mark on ${relationshipId}`);
  const found = look(dir);
  new Project(dir).edit((ws) => markChecked(buildIndex(ws), markPlan(found, relationshipId, items), who));
}

/** The shop with everything marked as checked. */
export function checkedShop(): string {
  const dir = payShop();
  for (const id of ["web--payments", "app--payments", "stats--events"]) mark(dir, id);
  return dir;
}
