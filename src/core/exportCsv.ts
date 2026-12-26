/**
 * `dp export csv` (PRO-24, Wave 27): the elements of one version of the model as CSV text (the columns are in
 * `src/shared/elementsCsv.ts`). Reads the model on disk (`main`) or a commit (`ref:<git ref>`); a draft is refused.
 *
 * Hiding rules (Wave 19): a CSV is a file people take elsewhere, like the HTML export, so in a project where a role cannot see
 * something it is made for a role (`--as`, src/export/asRole.ts), without what that role cannot see.
 */

import fs from "node:fs";
import path from "node:path";
import { asRole, sightFrom, versionFor, type AsRole } from "../export/asRole.js";
import { ExportRefused, parseVersion } from "../export/exportHtml.js";
import { elementsCsv } from "../shared/elementsCsv.js";
import { GitModels } from "./git.js";
import { buildIndex, elementSummary } from "./modelEdits.js";
import { ARCH_DIR, NotFound, Project, WORKSPACE_FILE, type ModelSource } from "./project.js";
import { atomicWrite, realLoose } from "./util.js";

export interface ExportCsvOptions {
  root: string;
  /** `main` (default) or `ref:<git ref>`. */
  version?: string;
  /** The role the CSV is for: its ID or its name. */
  as?: string | null;
  /** A file to write (with a byte order mark, as the page's download). Null or none: the text is only returned (no byte order mark). */
  out?: string | null;
}

export interface ExportCsvResult {
  text: string;
  rows: number;
  outFile: string | null;
}

const DP_DIR = ".dp";

const inside = (child: string, parent: string): boolean => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

/**
 * The real path of `p`'s parent folder joined with its name: links in the folder part are resolved, and the folder part is
 * in the letters the disk holds (`realpathSync.native`), so on a disk that ignores letter case (macOS) `ARCHITECTURE/` reads
 * as `architecture/` in the checks below.
 */
function realTarget(p: string): string {
  const parent = path.dirname(p);
  let realParent: string;
  try {
    realParent = fs.realpathSync.native(parent);
  } catch {
    throw new ExportRefused(`--out ${p}: the folder ${parent} does not exist. Nothing was written.`);
  }
  return path.join(realParent, path.basename(p));
}

/**
 * The file to write, or a refusal: not a folder, in a folder that exists, not inside architecture/ or .dp/ of the project.
 * The file itself and, for a link, where it leads must both be outside those folders, compared in the letters the disk
 * holds on both sides.
 */
export function checkCsvOut(out: string, root: string): string {
  if (!out.trim()) throw new ExportRefused("--out needs a file.");
  const given = path.resolve(out);
  const target = realTarget(given);
  let st: fs.Stats | null = null;
  try {
    st = fs.lstatSync(target);
  } catch {
    /* does not exist yet */
  }
  if (st?.isDirectory()) throw new ExportRefused(`--out ${out}: that is a folder, not a file. Nothing was written.`);
  const places = [target];
  if (st?.isSymbolicLink()) {
    let real: string;
    try {
      real = fs.realpathSync.native(target);
    } catch {
      throw new ExportRefused(`--out ${out}: that is a link that leads nowhere. Nothing was written.`);
    }
    if (fs.statSync(real).isDirectory()) throw new ExportRefused(`--out ${out}: that is a folder, not a file. Nothing was written.`);
    places.push(real);
  }
  const realRoot = realLoose(root);
  for (const sub of [ARCH_DIR, DP_DIR]) {
    const guarded = realLoose(path.join(realRoot, sub));
    if (places.some((p) => inside(p, guarded))) throw new ExportRefused(`--out ${out}: not inside ${sub}/ of the project. Nothing was written.`);
  }
  return target;
}

/** The elements CSV of a version. Throws ExportRefused (exit 1), NotFound or GitError (exit 2). Writes only `out`. */
export function exportCsv(opts: ExportCsvOptions): ExportCsvResult {
  const root = path.resolve(opts.root);
  const version = parseVersion(opts.version);
  const outFile = opts.out ? checkCsvOut(opts.out, root) : null;
  let role: AsRole | null;
  let source: ModelSource;
  if (version === "main") {
    if (!fs.existsSync(path.join(root, ARCH_DIR, WORKSPACE_FILE))) throw new NotFound(`No ${ARCH_DIR}/${WORKSPACE_FILE} in ${root}`);
    role = asRole(root, opts.as);
    source = new Project(root);
  } else {
    const snap = new GitModels(path.join(root, ARCH_DIR)).at(version.slice(4));
    if (!snap.present) throw new NotFound(`The commit ${snap.sha.slice(0, 7)} has no model.`);
    role = asRole(root, opts.as, { roles: snap.roles, sha: snap.sha });
    source = snap;
  }
  if (role?.rule) source = versionFor(sightFrom(root, role.rule, version === "main" ? source : undefined), source);
  const { workspace, sidecar } = source;
  const idx = buildIndex(workspace);
  const elements = [...idx.elements.keys()].map((id) => elementSummary(idx, id));
  const text = elementsCsv(elements, sidecar.tagGroups, { bom: false });
  if (outFile) atomicWrite(outFile, elementsCsv(elements, sidecar.tagGroups, { bom: true }));
  return { text, rows: elements.length, outFile };
}
