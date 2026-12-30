/**
 * `dp export html` (PRO-18, Wave 21): a read-only snapshot of one project that opens in a browser with no server: a folder,
 * for a web host or for opening from disk, or with `--single-file` one file, for passing on.
 *
 * `exportHtml` checks the options, the role the export is for (`--as`, asRole.ts: required when a role of the project
 * cannot see something) and the out folder, then makes the export in memory: materialise.ts copies the chosen version
 * (with the `--without` choices applied, and without what that role cannot see) into a temporary project,
 * snapshot.ts asks the real app for every answer the page needs, the built export UI (`static-export/assets/`) and the
 * fixed page are added, and exportReport.ts says what will leave the machine and checks it for secrets. Nothing is
 * written: `writeResult` writes the export, which the CLI calls only with `--yes` and only when nothing was refused.
 *
 * The folder holds only:
 *   index.html                 the fixed page (`pageHtml`): a CSP that allows nothing but the export's own files
 *   assets/app.js, app.css, diagram-layout.js   the export build of the UI
 *   data/index.js, data/d-<hex16>.js            the answers, and with `--with attachments` the attached files (snapshot.ts)
 * One file holds the same, put together by singleFile.ts after all the checks.
 *
 * What is there already is replaced only when it is an earlier export of the same form: a folder by `isEarlierExport`, a file by the marker of
 * the one-file form near its start (`isEarlierFile`). So the `index.html` of a folder is never replaced by one file, which would leave the old
 * `data/` beside it, and a folder with one such file in it is no earlier export.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportAssetsDir, NotFound, Project, version as dpVersion, ARCH_DIR, WORKSPACE_FILE } from "../core/project.js";
import { USERS_DIR } from "../core/users.js";
import { atomicWrite, realLoose } from "../core/util.js";
import { noLinesIn } from "../server/hub.js";
import type { ExportMeta } from "../shared/types.js";
import { asRole, ExportRefused } from "./asRole.js";
import { materialise } from "./materialise.js";
import { buildSnapshot, type LocalFolder } from "./snapshot.js";
import { buildReport, forOneFile, type ExportReport } from "./exportReport.js";
import { escapeHtml, imagesFrom, SINGLE_FILE_META, singleFileHtml } from "./singleFile.js";
import { EXPORT_WITH, EXPORT_WITHOUT, isWithName, isWithoutName, NOT_AVAILABLE_YET, type ExportChoices } from "./options.js";

export { ExportRefused };

/** The `dp export html` exit codes (public surface, scripts/surface.ts). */
export const EXPORT_EXIT = { ok: 0, refused: 1, noModel: 2 } as const;

/** The generator marker: it tells an earlier export apart from a folder that only looks like one. */
export const GENERATOR_META = '<meta name="generator" content="designPerspectives static export" />';

/**
 * The page of an export as a folder. Fixed: only the title text varies (HTML-escaped), and `files`, whether attached files are in the export,
 * which the page shows from blob: addresses. The export UI relies on it exactly.
 */
export function pageHtml(title: string, { files }: { files: boolean }): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="dark light" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' ${imagesFrom(files)}; font-src 'self'" />
    ${GENERATOR_META}
    <title>${escapeHtml(title)}</title>
    <link rel="stylesheet" href="assets/app.css" />
    <script src="data/index.js"></script>
    <script src="assets/app.js" defer></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`;
}

/** The files of the export build of the UI, copied to `assets/`. */
export const ASSET_FILES = ["app.css", "app.js", "diagram-layout.js"] as const;

// ---------------------------------------------------------------- options

export interface ExportOptions {
  /** The project folder (holds architecture/). */
  root: string;
  /** Where to write: a folder, or with `singleFile` a file whose name ends in .html. */
  out: string;
  /** Write one file instead of a folder. */
  singleFile?: boolean;
  /** The code folder (default: the project folder). Only used to keep the out folder and the data away from it. */
  codeRoot?: string | null;
  /** "main" (default) or "ref:<git ref>": the CLI's --model, the values of the X-DP-Model header. */
  version?: string;
  /** The role the export is for: its ID or its name. */
  as?: string | null;
  with?: readonly string[];
  without?: readonly string[];
  /** YYYY-MM-DD. */
  date?: string | null;
  allowSecretLooking?: readonly string[];
  /** What the marks of secret-looking texts are made with (`ExportSecret.mark`): the same key gives the same text the same mark in the next export. */
  markKey?: string;
}

export interface ExportResult {
  report: ExportReport;
  /** Every file of the folder form, by relative path: what is written, or what `single` was made from. */
  files: Map<string, Buffer>;
  /** The folder that is written, or that `single` goes into, with links resolved. */
  outDir: string;
  /** With `singleFile`: the one file to write, with links resolved, and its bytes. Null for a folder. */
  single: { file: string; page: Buffer } | null;
}

/** `--with` and `--without` as choices; an unknown name is refused with the valid ones. */
export function parseChoices(withNames: readonly string[] = [], withoutNames: readonly string[] = []): ExportChoices {
  const bad = (flag: string, name: string, valid: readonly string[]) => new ExportRefused(`${flag} ${name}: not a name it knows. Use one of: ${valid.join(", ")}.`);
  const choices: ExportChoices = { with: new Set(), without: new Set() };
  for (const n of withNames) {
    if (!isWithName(n)) throw bad("--with", n, EXPORT_WITH);
    choices.with.add(n);
  }
  for (const n of withoutNames) {
    if (!isWithoutName(n)) throw bad("--without", n, EXPORT_WITHOUT);
    choices.without.add(n);
  }
  const later = [...choices.with].filter((n) => NOT_AVAILABLE_YET.includes(n));
  if (later.length) throw new ExportRefused(`--with ${later.join(", ")}: not available yet. Nothing was written.`);
  return choices;
}

/** "main" or "ref:<git ref>"; a draft is never exported. */
export function parseVersion(v: string | undefined): "main" | `ref:${string}` {
  const version = (v ?? "main").trim();
  if (version === "main") return "main";
  if (version.startsWith("ref:") && version.length > 4) return version as `ref:${string}`;
  if (version.startsWith("draft:")) throw new ExportRefused("A draft is never exported: a draft is a proposal, not a published state. Use --model main or ref:<git ref>.");
  throw new ExportRefused(`--model ${version}: use main or ref:<git ref> (e.g. ref:HEAD).`);
}

/** A calendar day, YYYY-MM-DD. */
export function parseDate(d: string | null | undefined): string | null {
  if (d === null || d === undefined) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  const ok = m && new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)).toISOString().slice(0, 10) === d;
  if (!ok) throw new ExportRefused(`--date ${d}: use a day as YYYY-MM-DD, e.g. 2026-12-17.`);
  return d;
}

// ---------------------------------------------------------------- the out folder

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

const ignorable = (n: string) => n === ".DS_Store";

/** Whether a folder has anything besides a .DS_Store. */
const hasContent = (dir: string): boolean => fs.readdirSync(dir).some((n) => !ignorable(n));

/** How much of a page is read to find its marker, which stands before the title. */
const MARKER_WITHIN = 4096;

/** Whether the start of `file` holds `marker`. False for a link, which is not followed, and for a file that cannot be read. */
function hasMarker(file: string, marker: string): boolean {
  let fd: number;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch {
    return false;
  }
  try {
    const start = Buffer.alloc(MARKER_WITHIN);
    return start.toString("utf8", 0, fs.readSync(fd, start, 0, MARKER_WITHIN, 0)).includes(marker);
  } finally {
    fs.closeSync(fd);
  }
}

/** Whether `file` is an earlier export as one file. */
export const isEarlierFile = (file: string): boolean => !!lookAt(file)?.isFile() && hasMarker(file, SINGLE_FILE_META);

/** Whether `dir` holds an earlier export and nothing else: index.html with the generator marker, assets/ and data/ with their files. */
export function isEarlierExport(dir: string): boolean {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !ignorable(e.name));
  const allowed: Record<string, "file" | "dir"> = { "index.html": "file", assets: "dir", data: "dir" };
  for (const e of entries) {
    const want = allowed[e.name];
    if (!want || (want === "file" ? !e.isFile() : !e.isDirectory())) return false;
  }
  if (!hasMarker(path.join(dir, "index.html"), GENERATOR_META)) return false;
  const only = (sub: string, ok: (n: string) => boolean) => {
    const p = path.join(dir, sub);
    if (!fs.existsSync(p)) return true;
    return fs
      .readdirSync(p, { withFileTypes: true })
      .filter((e) => !ignorable(e.name))
      .every((e) => e.isFile() && ok(e.name));
  };
  return only("assets", (n) => (ASSET_FILES as readonly string[]).includes(n)) && only("data", (n) => n === "index.js" || /^d-[0-9a-f]{16}\.js$/.test(n));
}

/** What is at `p` itself, a link not followed; null when there is nothing that can be looked at. */
function lookAt(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

/** Where `--out` points, and what is there now. */
interface OutPlace {
  /** With links resolved. */
  real: string;
  /** Null: nothing. */
  there: fs.Stats | null;
}

/**
 * The place `out` names, or a refusal: not inside architecture/ or .dp/ of the project, not the project or code folder or a parent of
 * either, not a link, and no file where a folder is written or the other way round.
 */
function outPlace(out: string, root: string, codeRoot: string, form: "folder" | "file"): OutPlace {
  const given = path.resolve(out);
  const there = lookAt(given);
  if (there?.isSymbolicLink()) throw new ExportRefused(`--out ${out} is a link: give the ${form} itself.`);
  if (there && form === "folder" && !there.isDirectory()) throw new ExportRefused(`--out ${out} is a file, not a folder.`);
  if (there && form === "file" && !there.isFile()) throw new ExportRefused(`--out ${out} is a folder, not a file.`);
  const real = realLoose(given);
  const proj = realLoose(root);
  const code = realLoose(codeRoot);
  for (const sub of [ARCH_DIR, USERS_DIR]) {
    if (inside(real, realLoose(path.join(proj, sub)))) throw new ExportRefused(`--out ${out} is inside the project's ${sub}/ folder: choose a ${form} outside it.`);
  }
  for (const [what, p] of [
    ["project folder", proj],
    ["code folder", code],
  ] as const) {
    if (real === p) throw new ExportRefused(`--out ${out} is the ${what}: choose a new folder (a subfolder such as ./public is fine).`);
    if (inside(p, real)) throw new ExportRefused(`--out ${out} holds the ${what}: choose a new folder (a subfolder such as ./public is fine).`);
  }
  return { real, there };
}

/** Whether a path names a page: a file name that ends in .html. */
const namesPage = (out: string): boolean => /.\.html$/i.test(path.basename(path.resolve(out)));

/** The out folder with links resolved, or a refusal (`outPlace`): new, empty or an earlier export as a folder. */
export function checkOut(out: string, root: string, codeRoot: string): string {
  if (!out.trim()) throw new ExportRefused("--out needs a folder.");
  const now = lookAt(path.resolve(out));
  if (namesPage(out) && (!now || now.isFile()))
    throw new ExportRefused(`--out ${out} names a file, and without --single-file dp writes a folder. Add --single-file to write one file, or name a folder.`);
  const { real, there } = outPlace(out, root, codeRoot, "folder");
  if (there && hasContent(real) && !isEarlierExport(real)) {
    throw new ExportRefused(`--out ${out} is not empty and does not hold an earlier export: choose an empty or new folder.`);
  }
  return real;
}

/** The out file of `--single-file` with links resolved, or a refusal (`outPlace`): a name that ends in .html, new or an earlier export as one file. */
export function checkOutFile(out: string, root: string, codeRoot: string): string {
  if (!namesPage(out)) throw new ExportRefused(`--single-file writes one file: --out ${out} has to be a file name that ends in .html, such as snapshot.html.`);
  const { real, there } = outPlace(out, root, codeRoot, "file");
  if (there && !isEarlierFile(real)) {
    throw new ExportRefused(
      hasMarker(real, GENERATOR_META)
        ? `--out ${out} is the page of an export as a folder, and the rest of that export would stay beside it: choose another file name.`
        : `--out ${out} is there already and is not an earlier export as one file: choose another file name.`,
    );
  }
  return real;
}

/** A new name beside `target`, for what is written before it takes its place. */
const beside = (target: string, what = ""): string => path.join(path.dirname(target), `.${path.basename(target)}.dp-export-${what}${crypto.randomBytes(6).toString("hex")}`);

/**
 * Write `page` as the file `file`: into a new file beside it, which then takes its place in one step. On a failure the new file is removed
 * and the earlier one stays as it was.
 */
export function writeSingleFile(file: string, page: Buffer): void {
  atomicWrite(file, page, undefined, () => {
    // Checked again just before the swap: only an earlier export is ever replaced.
    if (lookAt(file) && !isEarlierFile(file)) throw new ExportRefused(`${file} changed and is no longer an earlier export as one file; nothing was written.`);
  });
}

/** Write what `exportHtml` made: the folder or the one file. */
export function writeResult({ files, outDir, single }: ExportResult): void {
  if (single) writeSingleFile(single.file, single.page);
  else writeExport(outDir, files);
}

/**
 * Write `files` as the folder `outDir`. The whole tree is written into a new sibling folder first; then an earlier
 * export is moved aside, the new one renamed into place, and the old one removed. On a failure the new folder is
 * removed and the earlier export stays as it was.
 */
export function writeExport(outDir: string, files: ReadonlyMap<string, Buffer>): void {
  fs.mkdirSync(path.dirname(outDir), { recursive: true });
  const tmp = beside(outDir);
  fs.mkdirSync(tmp); // fails if it exists; the mode follows the umask, as a folder made by hand would
  let aside: string | null = null;
  try {
    for (const [rel, data] of files) {
      if (rel.split("/").some((p) => !p || p === "." || p === "..") || path.isAbsolute(rel)) throw new Error(`Not a file name an export writes: ${rel}`);
      const to = path.join(tmp, ...rel.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, data, { flag: "wx" });
    }
    const st = lookAt(outDir);
    if (st) {
      // Checked again just before the swap: only an earlier export is ever replaced.
      if (!st.isDirectory() || st.isSymbolicLink() || (hasContent(outDir) && !isEarlierExport(outDir))) {
        throw new ExportRefused(`${outDir} changed and no longer holds only an earlier export; nothing was written.`);
      }
      aside = beside(outDir, "old-");
      fs.renameSync(outDir, aside);
    }
    try {
      fs.renameSync(tmp, outDir);
    } catch (e) {
      if (aside) fs.renameSync(aside, outDir);
      aside = null;
      throw e;
    }
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  if (aside) fs.rmSync(aside, { recursive: true, force: true });
}

// ---------------------------------------------------------------- the export

/**
 * Make the export in memory and its report. Throws ExportRefused (exit 1), NotFound or GitError (exit 2: no model,
 * or the version cannot be read). A report with refused secrets is returned, not thrown: the caller shows it and
 * writes nothing.
 */
export async function exportHtml(opts: ExportOptions): Promise<ExportResult> {
  const root = path.resolve(opts.root);
  const codeRoot = opts.codeRoot ? path.resolve(opts.codeRoot) : root;
  const versionArg = parseVersion(opts.version);
  const choices = parseChoices(opts.with, opts.without);
  const date = parseDate(opts.date);
  const isRef = versionArg !== "main";
  if (!isRef && !fs.existsSync(path.join(root, ARCH_DIR, WORKSPACE_FILE))) throw new NotFound(`No ${ARCH_DIR}/${WORKSPACE_FILE} in ${root}`);
  const outFile = opts.singleFile ? checkOutFile(opts.out, root, codeRoot) : null;
  const outDir = outFile === null ? checkOut(opts.out, root, codeRoot) : path.dirname(outFile);
  const assets = exportAssetsDir();
  if (!assets) throw new Error("The export UI is not built (static-export/): run npm run build in ui/ first.");

  // The roles in use first (cheap); the commit's roles, a reason to ask for a role too, once it has been read.
  const role = asRole(root, opts.as);

  const mat = materialise(root, { version: versionArg, choices, rule: role?.rule ?? null });
  try {
    if (isRef) asRole(root, opts.as, { roles: mat.source.roles, sha: mat.source.sha ?? "" });
    const project = new Project(mat.dir);
    const meta: ExportMeta = {
      project: project.workspace.name,
      ref: versionArg,
      commit: mat.source.sha,
      date: date ?? mat.source.commitDate ?? null,
      role: role?.name ?? null,
      generator: `designPerspectives ${dpVersion()}`,
    };
    const folders: LocalFolder[] = [
      { label: "the project folder", path: root },
      { label: "the code folder", path: codeRoot },
    ];
    const { files: data, attached } = await buildSnapshot(mat.dir, meta, {
      forbid: folders,
      seen: mat.seen,
      localPaths: choices.without.has("local-paths") ? "name" : "keep",
      findings: !choices.without.has("findings"),
      metrics: choices.with.has("metrics"),
      attachments: choices.with.has("attachments"),
      noLinesExpected: noLinesIn(root),
    });
    const files = new Map<string, Buffer>();
    const title = `${meta.project} (read-only snapshot)`;
    const withFiles = !!attached?.held.length;
    files.set("index.html", Buffer.from(pageHtml(title, { files: withFiles }), "utf8"));
    for (const name of ASSET_FILES) files.set(`assets/${name}`, fs.readFileSync(path.join(assets, name)));
    for (const [rel, text] of data) files.set(rel, Buffer.from(text, "utf8"));
    for (const [rel, bytes] of attached?.data ?? []) files.set(rel, bytes);
    const sorted = new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    const report = buildReport({
      project,
      files: sorted,
      meta,
      choices,
      role,
      allow: opts.allowSecretLooking ?? [],
      out: outFile ?? outDir,
      leftOutRows: mat.leftOutRows,
      seen: mat.seen,
      attached,
      folders: [...folders, { label: "the home folder", path: os.homedir() }],
      markKey: opts.markKey,
    });
    if (outFile === null) return { report, files: sorted, outDir, single: null };
    const page = singleFileHtml(sorted, title, { files: withFiles });
    return { report: forOneFile(report, page), files: sorted, outDir, single: { file: outFile, page } };
  } finally {
    mat.cleanup();
  }
}
