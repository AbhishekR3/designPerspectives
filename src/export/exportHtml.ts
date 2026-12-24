/**
 * `dp export html` (PRO-18, Wave 21a): a read-only snapshot of one project as a folder that opens in a browser with
 * no server, from a web host or from disk.
 *
 * `exportHtml` checks the options, the hiding rules and the out folder, then makes the export in memory:
 * materialise.ts copies the chosen version (with the `--without` choices applied) into a temporary project,
 * snapshot.ts asks the real app for every answer the page needs, the built export UI (`static-export/assets/`) and the
 * fixed page are added, and exportReport.ts says what will leave the machine and checks it for secrets. Nothing is
 * written: `writeExport` writes the folder, which the CLI calls only with `--yes` and only when nothing was refused.
 *
 * The folder holds only:
 *   index.html                 the fixed page (`pageHtml`): a CSP that allows nothing but the export's own files
 *   assets/app.js, app.css, diagram-layout.js   the export build of the UI
 *   data/index.js, data/d-<hex16>.js            the answers (snapshot.ts)
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { exportAssetsDir, NotFound, Project, version as dpVersion, ARCH_DIR, WORKSPACE_FILE } from "../core/project.js";
import { readRolesFile, roleAccess, rolesFor, usedRoles } from "../core/roles.js";
import { USERS_DIR } from "../core/users.js";
import { realLoose } from "../core/util.js";
import type { RoleDef } from "../shared/permissions.js";
import type { ExportMeta } from "../shared/types.js";
import { materialise } from "./materialise.js";
import { buildSnapshot } from "./snapshot.js";
import { buildReport, type ExportReport } from "./exportReport.js";
import { EXPORT_WITH, EXPORT_WITHOUT, isWithName, isWithoutName, NOT_AVAILABLE_YET, type ExportChoices } from "./options.js";

/** An export that is refused: a bad option, an out folder it may not use, a hiding rule, an unknown role (exit 1). */
export class ExportRefused extends Error {}

/** The `dp export html` exit codes (public surface, scripts/surface.ts). */
export const EXPORT_EXIT = { ok: 0, refused: 1, noModel: 2 } as const;

/** The generator marker: it tells an earlier export apart from a folder that only looks like one. */
export const GENERATOR_META = '<meta name="generator" content="designPerspectives static export" />';

const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The page of an export. Fixed: only the title text varies (HTML-escaped). The export UI relies on it exactly. */
export function pageHtml(title: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'" />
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

export const HIDING_REFUSED = "This project has hiding rules (roles that cannot see some tags). They are stored but not enforced yet, so an export cannot keep that data out; nothing was written.";

// ---------------------------------------------------------------- options

export interface ExportOptions {
  /** The project folder (holds architecture/). */
  root: string;
  out: string;
  /** The code folder (default: the project folder). Only used to keep the out folder and the data away from it. */
  codeRoot?: string | null;
  /** "main" (default) or "ref:<git ref>": the CLI's --model, the values of the X-DP-Model header. */
  version?: string;
  as?: string | null;
  with?: readonly string[];
  without?: readonly string[];
  /** YYYY-MM-DD. */
  date?: string | null;
  allowSecretLooking?: readonly string[];
}

export interface ExportResult {
  report: ExportReport;
  /** Every file to write, by relative path. */
  files: Map<string, Buffer>;
  /** The out folder with links resolved: where `writeExport` writes. */
  outDir: string;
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

// ---------------------------------------------------------------- hiding rules and --as

/** Refuse when any role the project has, uses or had at the exported commit can not see something (Wave 19 is not built). */
export function checkHidingRules(root: string, commit: { roles: RoleDef[] | null | undefined; sha: string } | null): void {
  const used = usedRoles(root);
  if (used.problem) throw new ExportRefused(`The roles of this project cannot be used, so its hiding rules cannot be checked: ${used.problem} Nothing was written.`);
  let onDisk: RoleDef[] | null;
  try {
    onDisk = readRolesFile(root);
  } catch (e) {
    throw new ExportRefused(`${(e as Error).message} Its hiding rules cannot be checked, so nothing was written.`);
  }
  if (commit && commit.roles === undefined)
    throw new ExportRefused(`architecture/roles.json in commit ${commit.sha.slice(0, 7)} is not valid, so its hiding rules cannot be checked; nothing was written.`);
  const all = [...used.roles, ...(onDisk ?? []), ...(commit?.roles ?? [])];
  if (all.some((r) => r.cannotSee.length > 0)) throw new ExportRefused(HIDING_REFUSED);
}

/** The role named with --as, or an error naming the roles there are. */
export function roleFor(root: string, id: string): { id: string; name: string } {
  const access = roleAccess(root, id);
  const def = rolesFor(root).find((r) => r.id === id);
  if (!access || !def) {
    const there = rolesFor(root).map((r) => `${r.id} (${r.name})`);
    throw new ExportRefused(`There is no role "${id}" in this project.${there.length ? ` Roles: ${there.join(", ")}.` : ""}`);
  }
  return { id: def.id, name: def.name };
}

// ---------------------------------------------------------------- the out folder

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

/** Whether `dir` holds an earlier export and nothing else: index.html with the generator marker, assets/ and data/ with their files. */
const ignorable = (n: string) => n === ".DS_Store";

/** Whether a folder has anything besides a .DS_Store. */
const hasContent = (dir: string): boolean => fs.readdirSync(dir).some((n) => !ignorable(n));

export function isEarlierExport(dir: string): boolean {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !ignorable(e.name));
  const allowed: Record<string, "file" | "dir"> = { "index.html": "file", assets: "dir", data: "dir" };
  for (const e of entries) {
    const want = allowed[e.name];
    if (!want || (want === "file" ? !e.isFile() : !e.isDirectory())) return false;
  }
  const index = path.join(dir, "index.html");
  if (!fs.existsSync(index) || !fs.readFileSync(index, "utf8").includes(GENERATOR_META)) return false;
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

/**
 * The out folder with links resolved, or a refusal: not inside architecture/ or .dp/ of the project, not the project
 * or code folder or a parent of either (a subfolder such as ./public is fine), not a link, and empty or an earlier export.
 */
export function checkOut(out: string, root: string, codeRoot: string): string {
  if (!out.trim()) throw new ExportRefused("--out needs a folder.");
  const given = path.resolve(out);
  let st: fs.Stats | null = null;
  try {
    st = fs.lstatSync(given);
  } catch {
    /* does not exist yet */
  }
  if (st?.isSymbolicLink()) throw new ExportRefused(`--out ${out} is a link: give the folder itself.`);
  if (st && !st.isDirectory()) throw new ExportRefused(`--out ${out} is a file, not a folder.`);
  const real = realLoose(given);
  const proj = realLoose(root);
  const code = realLoose(codeRoot);
  for (const sub of [ARCH_DIR, USERS_DIR]) {
    if (inside(real, path.join(proj, sub))) throw new ExportRefused(`--out ${out} is inside the project's ${sub}/ folder: choose a folder outside it.`);
  }
  for (const [what, p] of [
    ["project folder", proj],
    ["code folder", code],
  ] as const) {
    if (real === p) throw new ExportRefused(`--out ${out} is the ${what}: choose a new folder (a subfolder such as ./public is fine).`);
    if (inside(p, real)) throw new ExportRefused(`--out ${out} holds the ${what}: choose a new folder (a subfolder such as ./public is fine).`);
  }
  if (st && hasContent(given) && !isEarlierExport(given)) {
    throw new ExportRefused(`--out ${out} is not empty and does not hold an earlier export: choose an empty or new folder.`);
  }
  return real;
}

/**
 * Write `files` as the folder `outDir`. The whole tree is written into a new sibling folder first; then an earlier
 * export is moved aside, the new one renamed into place, and the old one removed. On a failure the new folder is
 * removed and the earlier export stays as it was.
 */
export function writeExport(outDir: string, files: ReadonlyMap<string, Buffer>): void {
  const parent = path.dirname(outDir);
  const base = path.basename(outDir);
  fs.mkdirSync(parent, { recursive: true });
  const fresh = (what: string) => path.join(parent, `.${base}.dp-export-${what}${crypto.randomBytes(6).toString("hex")}`);
  const tmp = fresh("");
  fs.mkdirSync(tmp); // fails if it exists; the mode follows the umask, as a folder made by hand would
  let aside: string | null = null;
  try {
    for (const [rel, data] of files) {
      if (rel.split("/").some((p) => !p || p === "." || p === "..") || path.isAbsolute(rel)) throw new Error(`Not a file name an export writes: ${rel}`);
      const to = path.join(tmp, ...rel.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, data, { flag: "wx" });
    }
    let st: fs.Stats | null = null;
    try {
      st = fs.lstatSync(outDir);
    } catch {
      /* new */
    }
    if (st) {
      // Checked again just before the swap: only an earlier export is ever replaced.
      if (!st.isDirectory() || st.isSymbolicLink() || (hasContent(outDir) && !isEarlierExport(outDir))) {
        throw new ExportRefused(`${outDir} changed and no longer holds only an earlier export; nothing was written.`);
      }
      aside = fresh("old-");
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
  const outDir = checkOut(opts.out, root, codeRoot);
  const assets = exportAssetsDir();
  if (!assets) throw new Error("The export UI is not built (static-export/): run npm run build in ui/ first.");

  // The roles on disk first (cheap); the commit's roles once it has been read.
  checkHidingRules(root, null);
  const role = opts.as ? roleFor(root, opts.as) : null;

  const mat = materialise(root, { version: versionArg, choices });
  try {
    if (isRef) checkHidingRules(root, { roles: mat.source.roles, sha: mat.source.sha ?? "" });
    const project = new Project(mat.dir);
    const meta: ExportMeta = {
      project: project.workspace.name,
      ref: versionArg,
      commit: mat.source.sha,
      date: date ?? mat.source.commitDate ?? null,
      role: role?.name ?? null,
      generator: `designPerspectives ${dpVersion()}`,
    };
    const data = await buildSnapshot(mat.dir, meta, {
      forbid: [
        { label: "the project folder", path: root },
        { label: "the code folder", path: codeRoot },
      ],
      localPaths: choices.without.has("local-paths") ? "name" : "keep",
      findings: !choices.without.has("findings"),
      metrics: choices.with.has("metrics"),
    });
    const files = new Map<string, Buffer>();
    files.set("index.html", Buffer.from(pageHtml(`${meta.project} (read-only snapshot)`), "utf8"));
    for (const name of ASSET_FILES) files.set(`assets/${name}`, fs.readFileSync(path.join(assets, name)));
    for (const [rel, text] of data) files.set(rel, Buffer.from(text, "utf8"));
    const sorted = new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    const report = buildReport({ project, files: sorted, meta, choices, role, allow: opts.allowSecretLooking ?? [], out: outDir, draftReviews: mat.draftReviews });
    return { report, files: sorted, outDir };
  } finally {
    mat.cleanup();
  }
}
