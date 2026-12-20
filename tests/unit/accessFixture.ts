/** A small model for the Wave 4 data access, condition and variant tests: built through the edit operations, with raw property values written the way a file or an older dp holds them. */

import fs from "node:fs";
import path from "node:path";
import { initProject, Project } from "../../src/core/project.js";
import { ACCESS_KEY, createElement, createRelationship, updateElement } from "../../src/core/modelEdits.js";
import { dumpWorkspace, readWorkspace, type Workspace } from "../../src/core/workspace.js";
import { atomicWrite } from "../../src/core/util.js";
import { tmpDir } from "./helpers.js";

export interface Shop {
  dir: string;
  /** Relationship IDs. */
  rel: { aliceWeb: string; webApi: string; apiDb: string; apiDb2: string; bobApi: string; bobDb: string };
}

/**
 * People Alice and Bob; the system Shop with containers Web, Api and Database (data: orders, sensitive, and users);
 * lines Alice to Web, Web to Api, Bob to Api, Api to Database (two lines), Bob to Database.
 */
export function shop(): Shop {
  const dir = tmpDir();
  initProject(dir, { name: "Shop" });
  const p = new Project(dir);
  const rel = {} as Shop["rel"];
  p.edit((ws, sc) => {
    createElement(ws, { kind: "person", name: "Alice", id: "alice" });
    createElement(ws, { kind: "person", name: "Bob", id: "bob" });
    createElement(ws, { kind: "softwareSystem", name: "Shop", id: "shop" });
    for (const [id, name] of [
      ["web", "Web"],
      ["api", "Api"],
      ["db", "Database"],
    ] as const)
      createElement(ws, { kind: "container", name, id, parentId: "shop" });
    updateElement(ws, sc, "db", {
      data: [
        { name: "orders", kind: "table", sensitive: true },
        { name: "users", kind: "table" },
      ],
    });
    rel.aliceWeb = createRelationship(ws, { sourceId: "alice", destinationId: "web", description: "Browses" });
    rel.webApi = createRelationship(ws, { sourceId: "web", destinationId: "api", description: "Calls" });
    rel.bobApi = createRelationship(ws, { sourceId: "bob", destinationId: "api", description: "Administers" });
    rel.apiDb = createRelationship(ws, { sourceId: "api", destinationId: "db", description: "Reads and writes" });
    rel.apiDb2 = createRelationship(ws, { sourceId: "api", destinationId: "db", description: "Cleans up" });
    rel.bobDb = createRelationship(ws, { sourceId: "bob", destinationId: "db", description: "Queries" });
  });
  return { dir, rel };
}

export const wsFile = (dir: string): string => path.join(dir, "architecture", "workspace.json");
export const readFile = (dir: string): string => fs.readFileSync(wsFile(dir), "utf-8");

/** Rewrite workspace.json through `fn` (dp's own writer, so everything else keeps its bytes). */
export function rewrite(dir: string, fn: (ws: Workspace) => void): void {
  const ws = readWorkspace(wsFile(dir));
  fn(ws);
  atomicWrite(wsFile(dir), dumpWorkspace(ws));
}

/** Write a relationship property's raw text exactly as given, as a file or an older dp holds it. */
export function setRaw(dir: string, relId: string, key: string, raw: string | null): void {
  rewrite(dir, (ws) => {
    const all = [
      ...ws.model.people,
      ...ws.model.softwareSystems,
      ...ws.model.softwareSystems.flatMap((s) => s.containers ?? []),
      ...ws.model.softwareSystems.flatMap((s) => (s.containers ?? []).flatMap((c) => c.components ?? [])),
    ];
    for (const e of all) {
      for (const r of e.relationships) {
        if (r.id !== relId) continue;
        const props = { ...(r.properties ?? {}) };
        if (raw === null) delete props[key];
        else props[key] = raw;
        r.properties = Object.keys(props).length ? props : null;
      }
    }
  });
}

/** The raw text of a relationship property in the file, or undefined. */
export function rawOf(dir: string, relId: string, key: string): string | undefined {
  const ws = readWorkspace(wsFile(dir));
  const all = [...ws.model.people, ...ws.model.softwareSystems, ...ws.model.softwareSystems.flatMap((s) => s.containers ?? [])];
  for (const e of all) for (const r of e.relationships) if (r.id === relId) return r.properties?.[key];
  return undefined;
}

export const accessRaw = (dir: string, relId: string): string | undefined => rawOf(dir, relId, ACCESS_KEY);
