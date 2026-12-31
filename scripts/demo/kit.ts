/** What the files in this folder share: short forms of dP's own edit functions, for the inside of the demo bank's boxes (scripts/make-demo.ts). */

import fs from "node:fs";
import path from "node:path";
import type { Sidecar } from "../../src/core/designPerspectivesFile.js";
import * as flows from "../../src/core/flows.js";
import * as ops from "../../src/core/modelEdits.js";
import { DEMO_DIR } from "../../src/core/project.js";
import type { Workspace } from "../../src/core/workspace.js";

type Rating = [name: string, stars: number, note?: string, driving?: "driving"];

/** What a box says of itself beside its name, description and technology. */
export interface Details {
  arch?: string;
  owner?: string;
  links?: [label: string, url: string][];
  notes?: string;
  cost?: [item: string, monthly: number, note?: string][];
  tradeoffs?: [kind: "benefit" | "cost" | "risk", text: string][];
  details?: { title: string; columns: string[]; rows: string[][] }[];
  usage?: { users: string; frequency: string; volume?: string }[];
  sensitive?: [item: string, level: string][];
  rate?: Rating[];
  tags?: Record<string, string>;
  data?: { name: string; kind: string; description: string; owner?: string; sensitive?: boolean }[];
}

export interface Box extends Details {
  name: string;
  says: string;
  tech: string[];
}

export interface Part extends Box {
  /** Files under sample_code/. The first one is the main file. */
  code: string[];
  /** Key code: a name in one of the files, with what a reader finds there. The line is looked up, so it cannot be wrong. */
  key?: [file: string, name: string, note?: string][];
}

interface LineMore {
  data?: [asset: string, letters: string][];
  notes?: string;
  sensitive?: [item: string, level: string][];
}

export type Step = [line: string, says: string, more?: { back?: true; format?: string; example?: string }];

export interface Kit {
  ws: Workspace;
  tell(id: string, d: Details): void;
  box(parentId: string, b: Box): string;
  parts<K extends string>(containerId: string, specs: Record<K, Part>): Record<K, string>;
  /** A line; its ID. */
  line(from: string, to: string, says: string, tech?: string[], more?: LineMore): string;
  flow(title: string, description: string, steps: Step[]): string;
}

const CODE = "sample_code";

function lineOf(file: string, name: string): number {
  const lines = fs.readFileSync(path.join(DEMO_DIR, CODE, file), "utf-8").split("\n");
  const at = lines.findIndex((l) => new RegExp(`(function|class|def|func|fun|const|interface|void|table|record) (\\([^)]*\\) |\\w+\\.)?${name}\\b`, "i").test(l));
  const any = at >= 0 ? at : lines.findIndex((l) => new RegExp(`\\b${name}\\b`).test(l) && !/^\s*(\/\*\*|\/\/|--|#|import|package|namespace)/.test(l));
  if (any < 0) throw new Error(`demo: ${file} has no "${name}"`);
  return any + 1;
}

export function kit(ws: Workspace, sc: Sidecar): Kit {
  const tell = (id: string, d: Details): void => {
    const patch: Record<string, unknown> = {};
    if (d.arch) patch.archType = d.arch;
    if (d.owner) patch.owner = d.owner;
    if (d.links) patch.links = d.links.map(([label, url]) => ({ label, url }));
    if (d.notes) patch.notes = d.notes;
    if (d.cost) patch.cost = d.cost.map(([item, monthly, note]) => ({ item, monthly, ...(note ? { note } : {}) }));
    if (d.tradeoffs) patch.tradeoffs = d.tradeoffs.map(([kind, text]) => ({ kind, text }));
    if (d.details) patch.details = d.details;
    if (d.usage) patch.usage = d.usage;
    if (d.sensitive) patch.sensitive = d.sensitive.map(([item, level]) => ({ item, level }));
    if (d.rate) patch.characteristics = d.rate.map(([name, rating, note, driving]) => ({ name, rating, ...(driving ? { driving: true } : {}), ...(note ? { note } : {}) }));
    if (d.tags) patch.tags = d.tags;
    if (d.data) patch.data = d.data;
    ops.updateElement(ws, sc, id, patch);
  };
  const make = (kind: string, parentId: string, b: Box): string => {
    const id = ops.createElement(ws, { kind, name: b.name, parentId, description: b.says, technology: b.tech });
    tell(id, b);
    return id;
  };
  return {
    ws,
    tell,
    box: (parentId, b) => make("container", parentId, b),
    parts<K extends string>(containerId: string, specs: Record<K, Part>): Record<K, string> {
      const ids = {} as Record<K, string>;
      for (const [k, p] of Object.entries(specs) as [K, Part][]) {
        const id = make("component", containerId, p);
        const patch: Record<string, unknown> = { codePaths: p.code.map((f) => `${CODE}/${f}`) };
        if (p.key) patch.keyCode = p.key.map(([file, name, note]) => ({ path: `${CODE}/${file}`, name, line: lineOf(file, name), ...(note ? { note } : {}) }));
        ops.updateElement(ws, sc, id, patch);
        ids[k] = id;
      }
      return ids;
    },
    line(from, to, says, tech = [], more = {}) {
      const id = ops.createRelationship(ws, { sourceId: from, destinationId: to, description: says, technology: tech.length ? tech : null, kind: null });
      const patch: Record<string, unknown> = {};
      if (more.data) patch.dataAccess = more.data.map(([asset, letters]) => ({ asset, ops: letters }));
      if (more.notes) patch.notes = more.notes;
      if (more.sensitive) patch.sensitive = more.sensitive.map(([item, level]) => ({ item, level }));
      if (Object.keys(patch).length) ops.updateRelationship(ws, id, patch);
      return id;
    },
    flow(title, description, steps) {
      const key = flows.createFlow(ws, title, description);
      flows.updateFlow(ws, key, {
        steps: steps.map(([relationshipId, says, { back, format, example } = {}]) => ({
          relationshipId,
          description: says,
          ...(back ? { response: true } : {}),
          ...(format ? { format } : {}),
          ...(example ? { example } : {}),
        })),
      });
      return key;
    },
  };
}

/**
 * Where each call leaves and arrives in the code: the main file of the component at that end, for each line that does not say it yet, so that the
 * code diagrams draw every line to a file. A line of make-demo.ts between two parts with code is left alone: there dP finds the file by the imports (but for
 * the Java files of the API Application: they are in one package, where no import is needed).
 */
export function fillCodeEnds(ws: Workspace, before: ReadonlySet<string>): void {
  const idx = ops.buildIndex(ws);
  const mainFile = (id: string) => (ops.getJson(idx.el(id), ops.CODE_KEY) as string[])[0];
  for (const [id, r] of idx.relationships) {
    const [from, to] = [mainFile(r.sourceId), mainFile(r.destinationId)];
    if (before.has(id) && from && to && !from.endsWith(".java")) continue;
    const set = ops.relationshipSummary(r);
    const patch = { ...(from && !set.codeFrom ? { codeFrom: from } : {}), ...(to && !set.codeTo ? { codeTo: to } : {}) };
    if (Object.keys(patch).length) ops.updateRelationship(ws, id, patch);
  }
}

/** A line of the model by its two ends, for one that make-demo.ts drew. */
export function lineBetween(ws: Workspace, from: string, to: string): string {
  const found = [...ops.buildIndex(ws).relationships.values()].filter((r) => r.sourceId === from && r.destinationId === to);
  if (found.length !== 1) throw new Error(`demo: ${found.length} lines from ${from} to ${to}`);
  return found[0]!.id;
}
