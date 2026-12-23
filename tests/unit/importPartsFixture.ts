/** A project with too much code for one import prompt, for the tests of imports in parts (Wave 33b): a shop of small services, one of them with component folders that import each other. */

import fs from "node:fs";
import path from "node:path";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { createElement, updateElement } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { scanProject } from "../../src/import/importStatus.js";
import type { BmoEnv } from "../../src/assistant/runTask.js";
import type { ImportFile, ImportObject, ImportRelationship } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";

export const SERVICES = ["accounts", "baskets", "catalog", "delivery", "invoices", "loyalty", "orders", "payments", "pricing", "returns", "search", "stock"] as const;
/** The component folders of the orders service: each imports the next, and the last the first. */
export const FOLDERS = ["approval", "booking", "checkout", "discounts", "export", "fulfilment", "history", "intake"] as const;

export const candidateOf = (service: string): string => `c2:${service}`;
export const folderOf = (folder: string): string => `services/orders/src/${folder}`;
export const componentOf = (folder: string): string => `c3:${folderOf(folder)}`;

/** Source text of about this many bytes, different for every file. */
const filler = (name: string, bytes: number): string => {
  let out = "";
  for (let n = 1; out.length < bytes; n++) out += `export function ${name}Step${n}(order: string): string {\n  return order + "-${name}-${n}";\n}\n`;
  return out;
};

export interface ShopOptions {
  /** Bytes of each service's entry point. */
  entry?: number;
  /** Bytes of the first file of each component folder of the orders service. */
  folder?: number;
  /** Files written over the generated ones, or added to them. */
  files?: Record<string, string>;
  services?: readonly string[];
  /** Whether the code is scanned (default true). */
  scan?: boolean;
}

/** A shop: `services/<name>/` for each service, a compose file, and a model that has the system, the orders service and a customer. */
export function shopDir(o: ShopOptions = {}): string {
  const dir = tmpDir();
  const services = o.services ?? SERVICES;
  const files: Record<string, string> = { "README.md": "# Shop\n\nSells things online.\n" };
  files["docker-compose.yml"] =
    `services:\n${services.map((s, i) => `  ${s}:\n    build: ./services/${s}\n    ports: ["${4100 + i}:80"]\n    depends_on: [${services[(i + 1) % services.length]}]\n`).join("")}`;
  for (const s of services) {
    files[`services/${s}/Dockerfile`] = `FROM node:22-alpine\nCOPY . /app\nCMD ["node", "src/server.js"]\n`;
    files[`services/${s}/package.json`] = `${JSON.stringify({ name: s, private: true, main: "src/server.ts", dependencies: { express: "^4.19.0" } }, null, 2)}\n`;
    files[`services/${s}/src/server.ts`] = `import express from "express";\nexport const app = express();\n${filler(s, o.entry ?? 6000)}`;
  }
  if (services.includes("orders"))
    FOLDERS.forEach((f, i) => {
      const next = FOLDERS[(i + 1) % FOLDERS.length]!;
      files[`${folderOf(f)}/index.ts`] = `import { ${next}Step1 } from "../${next}/index.js";\nexport const run = () => ${next}Step1("x");\n${filler(f, o.folder ?? 6000)}`;
      files[`${folderOf(f)}/helpers.ts`] = filler(`${f}Help`, 1500);
    });
  writeAll(dir, { ...files, ...o.files });
  initProject(dir, { name: "Shop" });
  new Project(dir).edit((ws, sc) => {
    createElement(ws, { kind: "person", name: "Customer" });
    const system = createElement(ws, { kind: "softwareSystem", name: "Shop" });
    updateElement(ws, sc, createElement(ws, { kind: "container", parentId: system, name: "Orders" }), { codePaths: ["services/orders"] });
  });
  if (o.scan !== false) scanShop(dir);
  return dir;
}

export function writeAll(dir: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
}

export function scanShop(dir: string): void {
  const { project, drafts, disk } = envOf(dir);
  scanProject(project, drafts, disk);
}

export function envOf(dir: string): BmoEnv {
  const project = new Project(dir, null);
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project), disk, view: { src: project, ref: "main", code: disk } };
}

/** An import file of a level with these objects and relationships, and nothing else. */
export const importFile = (level: "c2" | "c3", objects: ImportObject[], relationships: ImportRelationship[] = [], more: Partial<ImportFile> = {}): ImportFile => ({
  schemaVersion: 1,
  level,
  objects,
  relationships,
  ...more,
});

/** The container a part proposes for a service of the shop, as a model would answer it. */
export const serviceObject = (service: string, more: Partial<ImportObject> = {}): ImportObject => ({
  id: `${service}-service`,
  type: "container",
  name: service[0]!.toUpperCase() + service.slice(1),
  parent: "shop",
  description: `Keeps the ${service} of the shop.`,
  technologies: ["Node.js"],
  codePaths: [`services/${service}`],
  confidence: "high",
  evidence: [{ kind: "file", path: `services/${service}/package.json` }],
  ...more,
});

export const folderObject = (folder: string, more: Partial<ImportObject> = {}): ImportObject => ({
  id: `${folder}-component`,
  type: "component",
  name: folder[0]!.toUpperCase() + folder.slice(1),
  parent: "orders",
  description: `Does the ${folder} of an order.`,
  technologies: ["TypeScript"],
  codePaths: [folderOf(folder)],
  confidence: "high",
  evidence: [{ kind: "file", path: `${folderOf(folder)}/index.ts` }],
  ...more,
});
