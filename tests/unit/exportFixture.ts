/** Helpers for the static export tests: a small hand-built model, running the export, reading a folder back. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initProject } from "../../src/core/project.js";
import { exportHtml, writeExport, type ExportOptions, type ExportResult } from "../../src/export/exportHtml.js";
import { readAnswers } from "../../src/export/exportReport.js";
import { readLazy } from "../../src/export/snapshot.js";
import type { AppState, ExportData, ExportedFile } from "../../src/shared/types.js";
import { docx, PDF, PNG } from "./attachmentFiles.js";
import { client, ok, tmpDir, type Client } from "./helpers.js";

/** Run the export in process (nothing is written). */
export const runExport = (root: string, o: Partial<ExportOptions> = {}): Promise<ExportResult> => exportHtml({ root, out: path.join(tmpDir(), "out"), date: "2026-12-01", ...o });

/** The same export as one file (nothing is written). */
export const runOneFile = (root: string, o: Partial<ExportOptions> = {}): Promise<ExportResult> => runExport(root, { out: path.join(tmpDir(), "snapshot.html"), singleFile: true, ...o });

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

/** `window.__DP_EXPORT__` as the text of data/index.js sets it. */
const dataIn = (index: string): ExportData => JSON.parse(/^window\.__DP_EXPORT__ = ([\s\S]*);\n$/.exec(index)![1]!) as ExportData;

/** An export as one file, taken apart. */
export interface OnePage {
  /** The Content-Security-Policy: each directive with what it allows, sorted. */
  policy: Record<string, string[]>;
  style: string;
  scripts: { id: string | null; type: string | null; text: string }[];
  /** The page without what stands in its style and its scripts. */
  rest: string;
  data: ExportData;
}

/** Take a page apart the way a browser reads HTML: a CR becomes a line feed, a NUL a replacement character, and the first `</script` or `</style` ends the element, whatever its letters. */
export function readOnePage(page: Buffer): OnePage {
  const html = page.toString("utf8").replace(/\r\n?/g, "\n").replace(/\0/g, "\ufffd");
  const styles: string[] = [];
  const scripts: OnePage["scripts"] = [];
  const attribute = (of: string, name: string): string | null => new RegExp(`\\s${name}="([^"]*)"`).exec(of)?.[1] ?? null;
  const rest = html.replace(/<(script|style)((?:\s[^>]*)?)>([\s\S]*?)<\/\1[\s/>]/gi, (_all, tag: string, of: string, text: string) => {
    if (tag === "style") styles.push(text);
    else scripts.push({ id: attribute(of, "id"), type: attribute(of, "type"), text });
    return `<${tag}>`;
  });
  if (styles.length !== 1) throw new Error(`The page has ${styles.length} styles.`);
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(rest)![1]!;
  const running = scripts.filter((s) => s.type === null);
  return {
    policy: Object.fromEntries(policy.split("; ").map((d) => [d.split(" ")[0]!, d.split(" ").slice(1).sort()])),
    style: styles[0]!,
    scripts,
    rest,
    data: dataIn(running[0]!.text),
  };
}

/** The attached files that an export holds, by their hash: from the data files of a folder, or from the blocks of its one page. */
export function heldFiles({ files, single }: ExportResult): Map<string, { mime: string; bytes: Buffer }> {
  const out = new Map<string, { mime: string; bytes: Buffer }>();
  const add = (apiPath: string, json: string) => {
    if (!apiPath.startsWith("/attachments/")) return;
    const { mime, base64 } = JSON.parse(json) as ExportedFile;
    out.set(apiPath.slice("/attachments/".length), { mime, bytes: Buffer.from(base64, "base64") });
  };
  if (single) {
    const { data, scripts } = readOnePage(single.page);
    for (const [apiPath, name] of Object.entries(data.lazy)) add(apiPath, scripts.find((s) => s.id === name)!.text);
  } else
    for (const [name, bytes] of files) {
      const lazy = name.startsWith("data/") ? readLazy(bytes) : null;
      if (lazy) add(lazy.apiPath, lazy.json.toString("utf8"));
    }
  return out;
}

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

/** The files of `filesProject`: one of each way to open a file. */
export const FILES = {
  "board.png": Buffer.concat([PNG, Buffer.from("board")]),
  "spec.pdf": PDF,
  "plan.docx": docx(),
  "runbook.md": Buffer.from("# Runbook\n\nPlantedrunbook: restart the web part first. Grüße, \u4f60\u597d.\n"),
};

/**
 * `smallProject` with FILES attached: the picture to Web, to the comment and to the decision, the PDF to the line Web -> Api, the Word file to the
 * container diagram of Shop, the text file to the decision and to the reply. `hashes`: by file name.
 */
export async function filesProject(): Promise<{ dir: string; c: Client; ids: Record<string, string>; hashes: Record<keyof typeof FILES, string> }> {
  const p = await smallProject();
  const { c, ids } = p;
  const hashes = {} as Record<keyof typeof FILES, string>;
  for (const [name, bytes] of Object.entries(FILES)) hashes[name as keyof typeof FILES] = (await ok(c.upload(bytes, name))).hash;
  const add = (...names: (keyof typeof FILES)[]) => ({ add: names.map((name) => ({ hash: hashes[name], name })) });
  await ok(c.post(`/api/elements/${ids.web}/attachments`, add("board.png")));
  await ok(c.post(`/api/relationships/${ids.r2}/attachments`, add("spec.pdf")));
  await ok(c.post(`/api/diagrams/containers-${ids.shop}/attachments`, add("plan.docx")));
  await ok(c.post("/api/decisions", { title: "Keep a runbook", attachments: add("board.png", "runbook.md") }));
  const t = await ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: ids.api }, text: "See the photo.", author: "Dana", attachments: add("board.png") }));
  await ok(c.post(`/api/comments/${t.id}/replies`, { text: "And the runbook.", author: "Eli", attachments: add("runbook.md") }));
  return { ...p, hashes };
}
