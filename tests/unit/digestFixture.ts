/** Fixtures of the digest tests (COD-13): a small shop on disk with code for two containers and three components, its builds and looks, and what its folders hold, with times. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DiskCode } from "../../src/core/codeFiles.js";
import * as ops from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { buildDigests, digestStates, type BuildOptions, type LookOptions } from "../../src/import/digests.js";
import { readIntake } from "../../src/import/intake.js";
import { scanRepo, writeEvidence } from "../../src/import/scan.js";
import type { DigestRow } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";

export type Files = Record<string, string>;
export const DAY = "2026-12-01";

/** A value that dp masks. */
export const SECRET = "Sup3rS3cretPw!";

/**
 * The web container imports the orders; the orders import the billing and a file that both of them name; the demo kit lies in `examples/`;
 * `server.ts` belongs to the API container alone, and `tools/loose.ts` to no part.
 */
export const CODE: Files = {
  "src/web/app.ts": 'import { placeOrder } from "../api/orders/place.js";\nexport function renderApp() {\n  return placeOrder();\n}\n',
  "src/api/server.ts": 'import express from "express";\nconst app = express();\napp.get("/health", () => 1);\napp.listen(3000);\n',
  "src/api/orders/place.ts": 'import { chargeCard } from "../billing/charge.js";\nimport { money } from "../shared.js";\nexport function placeOrder() {\n  return chargeCard(money(1));\n}\n',
  "src/api/orders/place.test.ts": "export function testPlaceOrder() {}\n",
  "src/api/orders/README.md": "# Orders\n",
  "src/api/orders/rates.json": '{"rate": 1}\n',
  "src/api/billing/charge.ts": "export function chargeCard(n: number) {\n  return n;\n}\n",
  "src/api/billing/keys.ts": `export function signWith() {\n  const password = "${SECRET}";\n  return password.length;\n}\n`,
  "src/api/shared.ts": "export function money(n: number) {\n  return n;\n}\n",
  "src/api/examples/kit/demo.ts": "export function demoKit() {}\n",
  "tools/loose.ts": "export function looseTool() {}\n",
};

/** The components and containers, in the order of the model. */
export const PARTS = ["web", "api", "orders", "billing", "kit"] as const;

export const write = (root: string, files: Files): void => {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
};

export interface Setup {
  files?: Files;
  /** Code paths by part, over the shop's own. */
  paths?: Record<string, string[]>;
  /** Names by part. */
  names?: Record<string, string>;
  /** The code lies in a folder of its own, not in the project's. */
  apart?: boolean;
}

const PATHS: Record<string, string[]> = {
  web: ["src/web"],
  api: ["src/api"],
  orders: ["src/api/orders", "src/api/shared.ts"],
  billing: ["src/api/billing", "src/api/shared.ts"],
  kit: ["src/api/examples/kit"],
};

export function shop(o: Setup = {}): Project {
  const root = tmpDir();
  initProject(root, { name: "Shop" });
  const code = o.apart ? tmpDir() : root;
  write(code, o.files ?? CODE);
  const project = new Project(root, o.apart ? code : undefined);
  const paths = { ...PATHS, ...o.paths };
  project.edit((ws, sc) => {
    const el = (kind: string, id: string, parentId?: string): void => {
      ops.createElement(ws, { kind, id, name: o.names?.[id] ?? `The ${id}`, parentId });
      if (paths[id]?.length) ops.updateElement(ws, sc, id, { codePaths: paths[id] });
    };
    el("softwareSystem", "shop");
    el("container", "web", "shop");
    el("container", "api", "shop");
    el("component", "orders", "api");
    el("component", "billing", "api");
    el("component", "kit", "api");
  });
  return project;
}

export const digestsDir = (root: string): string => path.join(root, "architecture", "import", "digests");
export const build = (project: Project, o: Partial<BuildOptions> = {}) => buildDigests(project, { today: DAY, ...o });
export async function built(o: Setup = {}): Promise<Project> {
  const project = shop(o);
  await build(project);
  return project;
}

/** A scan of the code, as `dp scan` stores it. */
export const scan = (project: Project): void => writeEvidence(project.root, scanRepo(new DiskCode(project.root), readIntake(project.root).intake));

export async function look(project: Project, o: LookOptions = {}) {
  const res = await digestStates(project, { budgetMs: null, ...o });
  const rows = Object.fromEntries(res.rows.map((r) => [r.id, r])) as Record<string, DigestRow>;
  return { res, rows, states: Object.fromEntries(res.rows.map((r) => [r.id, r.state])) };
}

/** Everything below a folder: the text of each file (a link: where it points), with its time when `times`. */
export function holds(dir: string, times = false): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string, rel: string): void => {
    for (const name of fs.readdirSync(at).sort()) {
      const [full, key] = [path.join(at, name), rel ? `${rel}/${name}` : name];
      const st = fs.lstatSync(full, { bigint: true });
      const time = times ? ` @${st.mtimeNs}` : "";
      if (st.isDirectory()) {
        if (times) out[`${key}/`] = time;
        walk(full, key);
      } else out[key] = (st.isSymbolicLink() ? `-> ${fs.readlinkSync(full)}` : fs.readFileSync(full, "utf-8")) + time;
    }
  };
  if (fs.existsSync(dir)) walk(dir, "");
  return out;
}

/** The record of a part, as its file has it. */
export const recordFile = (root: string, id: string): string => path.join(digestsDir(root), `${id}.json`);

export function gitInit(root: string, ignore: string): void {
  execFileSync("git", ["init", "-q"], { cwd: root });
  fs.writeFileSync(path.join(root, ".gitignore"), ignore);
}
