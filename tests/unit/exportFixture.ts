/** Helpers for the static export tests: a small hand-built model, running the export, reading a folder back. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initProject } from "../../src/core/project.js";
import { exportHtml, writeExport, type ExportOptions, type ExportResult } from "../../src/export/exportHtml.js";
import { readAnswers } from "../../src/export/exportReport.js";
import type { AppState } from "../../src/shared/types.js";
import { client, ok, tmpDir, type Client } from "./helpers.js";

/** Run the export in process (nothing is written). */
export const runExport = (root: string, o: Partial<ExportOptions> = {}): Promise<ExportResult> => exportHtml({ root, out: path.join(tmpDir(), "out"), date: "2026-12-01", ...o });

/** Run the export and write it; returns the folder. */
export async function writeOut(root: string, o: Partial<ExportOptions> = {}): Promise<{ out: string; result: ExportResult }> {
  const out = path.join(tmpDir(), "out");
  const result = await exportHtml({ root, out, date: "2026-12-01", ...o });
  writeExport(result.outDir, result.files);
  return { out, result };
}

/** Every file of a folder: relative path (with "/") to bytes. */
export function readFolder(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.set(path.relative(dir, p).split(path.sep).join("/"), fs.readFileSync(p));
    }
  };
  walk(dir);
  return out;
}

/** Every file under `dir`, with its bytes, as one comparable object. */
export const snapshotOfFolder = (dir: string): Record<string, string> => Object.fromEntries([...readFolder(dir)].map(([k, v]) => [k, v.toString("base64")]));

/** The files holding `needle` (as text). */
export const filesWith = (files: ReadonlyMap<string, Buffer>, needle: string): string[] => [...files].filter(([, b]) => b.toString("utf8").includes(needle)).map(([k]) => k);

export const stateOf = (files: ReadonlyMap<string, Buffer>): AppState => readAnswers(files).answers.get("/state") as AppState;

const tsx = path.resolve("node_modules", ".bin", "tsx");
/** Run `dp` from source. */
export const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });

/**
 * A small model, hand-countable:
 *   1 person (Ana), 1 software system (Shop), 3 containers (Web, Api, Db), 2 components (Auth, Cart, both in Api)
 *   3 relationships: Ana -> Web, Web -> Api, Api -> Db
 *   notes: on Web and on the Web -> Api relationship (2)
 *   a cost line and a run address on Api; an e-mail owner, a link and a note on Web
 *   one comment thread by Dana with one reply by Eli; one checklist item
 */
export async function smallProject(): Promise<{ dir: string; c: Client; ids: Record<string, string> }> {
  const dir = tmpDir();
  initProject(dir);
  const c: Client = client(dir);
  const ids: Record<string, string> = {};
  const el = async (key: string, body: Record<string, unknown>) => {
    const r = await ok(c.post("/api/elements", body));
    ids[key] = typeof r === "string" ? r : (r.id ?? r.elementId);
    return ids[key]!;
  };
  await el("ana", { kind: "person", name: "Ana" });
  await el("shop", { kind: "softwareSystem", name: "Shop" });
  await el("web", { kind: "container", parentId: ids.shop, name: "Web" });
  await el("api", { kind: "container", parentId: ids.shop, name: "Api" });
  await el("db", { kind: "container", parentId: ids.shop, name: "Db" });
  await el("auth", { kind: "component", parentId: ids.api, name: "Auth" });
  await el("cart", { kind: "component", parentId: ids.api, name: "Cart" });
  const rel = async (key: string, s: string, d: string, description: string) => {
    const r = await ok(c.post("/api/relationships", { sourceId: s, destinationId: d, description }));
    ids[key] = typeof r === "string" ? r : (r.id ?? r.relationshipId);
  };
  await rel("r1", ids.ana!, ids.web!, "Uses");
  await rel("r2", ids.web!, ids.api!, "Calls");
  await rel("r3", ids.api!, ids.db!, "Reads from");
  return { dir, c, ids };
}

/** A temporary git repo of `dir`'s project folder with one commit (a fixed date). Returns the commit. */
export function gitCommit(dir: string, message: string, date: string): string {
  const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  const git = (...a: string[]) => spawnSync("git", ["-c", "user.name=Ana", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: dir, env, encoding: "utf-8" });
  if (!fs.existsSync(path.join(dir, ".git"))) git("init", "-q", "-b", "main");
  git("add", "architecture");
  git("commit", "-q", "-m", message);
  return git("rev-parse", "HEAD").stdout.trim();
}

export const homeDir = os.homedir();

/** The strings the report tests plant (each appears once in the model). */
export const PLANT = {
  note: "Plantednote-alpha is the web note",
  relNote: "Plantednote-beta is the line note",
  cost: "Plantedcost-hosting",
  author: "Dana Plantedauthor",
  replier: "Eli Plantedreplier",
  runUrl: "http://localhost:4710/",
  link: "https://wiki.example.org/plantedlink",
  owner: "owner.planted@example.org",
  comment: "Plantedcomment-text",
  checklist: "Plantedchecklist-item",
};

/** `smallProject` plus the data the report talks about (see PLANT). */
export async function richProject(): Promise<{ dir: string; c: Client; ids: Record<string, string> }> {
  const p = await smallProject();
  const { c, ids } = p;
  await ok(c.patch(`/api/elements/${ids.web}`, { notes: PLANT.note, owner: PLANT.owner, links: [{ label: "Wiki", url: PLANT.link }] }));
  await ok(c.patch(`/api/elements/${ids.api}`, { cost: [{ item: PLANT.cost, monthly: 120 }], runUrl: PLANT.runUrl }));
  await ok(c.patch(`/api/relationships/${ids.r2}`, { notes: PLANT.relNote }));
  const t = await ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: ids.web }, text: PLANT.comment, author: PLANT.author }));
  await ok(c.post(`/api/comments/${t.id}/replies`, { text: "Agreed", author: PLANT.replier }));
  await ok(c.post("/api/checklist", { text: PLANT.checklist, kind: "task" }));
  return p;
}
