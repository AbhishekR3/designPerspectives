/**
 * Reports for the command line and CI (Stage C3): `dp check` (problems in the model, its drafts
 * and its code mapping) and `dp diff` (what changed between two versions, as Markdown for a pull
 * request comment, or JSON).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checklistPath, ChecklistStore } from "./checklist.js";
import { expandPaths } from "./codeMap.js";
import { decisionWarnings } from "./decisions.js";
import { Drafts } from "./drafts.js";
import type { Snapshot } from "./diff.js";
import { buildIndex, CODE_KEY, getJson, type Index } from "./modelEdits.js";
import { isHidden } from "./util.js";
import { unmappedCodeWarnings } from "../import/unmappedCode.js";
import type { Project } from "./project.js";
import type { ChangeSet, ObjectChange } from "../shared/types.js";

export interface CheckResult {
  errors: string[];
  warnings: string[];
  /** Notes that never fail `dp check` (not even with `--strict`): things only this computer can tell. */
  infos: string[];
}

export interface CheckOptions {
  /**
   * Look on this computer for the files of decisions' `local:` links (an info line for each one that is not there). Only
   * the CLI asks for it: a server never looks at paths outside the project for a request.
   */
  localLinks?: boolean;
}

/** `~/x` with the home folder; an absolute path as it is. */
const expandHome = (p: string): string => (p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p);

/** Model rule errors in the main model and every draft; warnings for code paths that do not exist or are
 *  hidden, for decisions about objects no longer in the model, decisions' `code:` links to files not in the code folder,
 *  decisions citing assumptions the checklist does not have, and (once an import was started) for source files under a
 *  container that no component maps. With `localLinks`, infos for `local:` links whose file is not on this computer. */
export function checkProject(main: Project, opts: CheckOptions = {}): CheckResult {
  const errors = [...main.loadErrors];
  const warnings: string[] = [];
  const infos: string[] = [];
  const drafts = new Drafts(main);
  for (const d of drafts.list()) {
    try {
      for (const e of drafts.get(d.id).loadErrors) errors.push(`Draft "${d.title}": ${e}`);
    } catch (e) {
      errors.push(`Draft "${d.title}" cannot be read: ${(e as Error).message}`);
    }
  }
  let idx: Index | null = null;
  try {
    idx = buildIndex(main.workspace);
  } catch {
    /* duplicate IDs: already an error */
  }
  if (idx) {
    const check = (label: string, all: string[]) => {
      // Hidden paths are never read (SEC-02): say so, rather than calling them missing.
      const hidden = all.filter((p) => isHidden(String(p)));
      for (const h of hidden) warnings.push(`${label} points to "${h}", a hidden path (a name starting with a dot); hidden files are never read, so it maps nothing.`);
      const paths = all.filter((p) => !hidden.includes(p));
      if (!paths.length) return;
      const [, missing] = expandPaths(main.codeRoot, paths);
      for (const m of missing) warnings.push(`${label} points to "${m}", which does not exist in ${main.codeRoot}.`);
    };
    for (const el of idx.elements.values()) check(`"${el.name}"`, getJson<string>(el, CODE_KEY));
    for (const r of idx.relationships.values()) {
      const name = `${idx.elements.get(r.sourceId)?.name ?? r.sourceId} → ${idx.elements.get(r.destinationId)?.name ?? r.destinationId}`;
      check(`Relationship "${name}"`, getJson<string>(r, CODE_KEY));
    }
    const i = idx;
    warnings.push(...decisionWarnings(main.decisions, (id) => i.elements.has(id) || i.relationships.has(id)));
    warnings.push(...unmappedCodeWarnings(main.root, main.workspace));
  }
  warnings.push(...decisionLinkWarnings(main));
  if (opts.localLinks) infos.push(...localLinkInfos(main));
  return { errors, warnings, infos };
}

/** Decisions' `code:` links whose file is not in the code folder, and cited assumptions that are not in the checklist. */
function decisionLinkWarnings(main: Project): string[] {
  const out: string[] = [];
  const readable = main.decisions.filter((d) => d.error === undefined);
  for (const d of readable) {
    const code = [...new Set(d.links.filter((l) => l.kind === "code").map((l) => l.target))];
    // The same reading as the code paths of elements: through the code folder's source, confined to it.
    if (code.length) for (const m of expandPaths(main.codeRoot, code)[1]) out.push(`Decision ${d.id} links to "${m}", which does not exist in ${main.codeRoot}.`);
  }
  const cited = readable.filter((d) => d.assumptions.length);
  if (cited.length) {
    let ids: Set<string>;
    try {
      ids = new Set(new ChecklistStore(checklistPath(main.root), { readOnly: true }).list().map((i) => i.id));
    } catch {
      return out; // a checklist that cannot be read is not this check's business
    }
    for (const d of cited) for (const a of d.assumptions) if (!ids.has(a)) out.push(`Decision ${d.id} cites an assumption that is not in the checklist (${a}).`);
  }
  return out;
}

/** Decisions' `local:` links whose file is not on this computer (CLI only: it looks at paths outside the project). */
function localLinkInfos(main: Project): string[] {
  const out: string[] = [];
  for (const d of main.decisions) {
    if (d.error !== undefined) continue;
    for (const t of new Set(d.links.filter((l) => l.kind === "local").map((l) => l.target))) {
      if (!fs.existsSync(expandHome(t))) out.push(`Decision ${d.id} links to ${t}, which is not on this computer.`);
    }
  }
  return out;
}

// ------------------------------------------------------------------ dp diff

const SIGN: Record<string, string> = { added: "Added", changed: "Changed", removed: "Removed" };
const KIND: Record<string, string> = { person: "Person", softwareSystem: "Software system", container: "Container", component: "Component" };

/** Text for one Markdown table cell. */
function cell(v: unknown): string {
  const s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  return s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").replace(/</g, "&lt;").slice(0, 300);
}

function fields(c: ObjectChange): string {
  return c.fields.map((f) => f.label).join(", ");
}

/** A sticky note's changed fields; "Stuck to" with its before and after (a note freed from a deleted box: "Stuck to: Payments → the diagram"). */
function fieldText(c: ObjectChange): string {
  return c.fields.map((f) => (f.field === "on" ? `${f.label}: ${String(f.before)} → ${String(f.after)}` : f.label)).join(", ");
}

/** The change set as Markdown, for a pull request comment. */
export function diffMarkdown(cs: ChangeSet, before: Snapshot, after: Snapshot, baseLabel: string, headLabel: string): string {
  const ia = buildIndex(before.workspace);
  const ib = buildIndex(after.workspace);
  const s = cs.summary;
  const out: string[] = ["## Architecture changes", "", `Compared ${baseLabel} with ${headLabel}.`, ""];
  if (s.added + s.changed + s.removed === 0 && !cs.code.length) {
    out.push(s.layout ? `No model changes (${s.layout} layout change${s.layout === 1 ? "" : "s"} only).` : "No architecture changes.");
    return out.join("\n") + "\n";
  }
  out.push(
    `**${s.added} added · ${s.changed} changed · ${s.removed} removed**${s.code ? ` · ${s.code} code file${s.code === 1 ? "" : "s"}` : ""}${s.layout ? ` (and ${s.layout} layout changes)` : ""}`,
    "",
  );

  const where = (id: string, removed: boolean) => {
    const idx = removed ? ia : ib;
    const p = idx.parentOf(id);
    return p ? (idx.elements.get(p)?.name ?? p) : "";
  };
  if (cs.elements.length) {
    out.push("### Elements", "", "| Change | Type | Name | In | What changed |", "|---|---|---|---|---|");
    for (const c of cs.elements) {
      out.push(`| ${SIGN[c.change]} | ${cell(KIND[c.kind] ?? c.kind)} | ${cell(c.name)} | ${cell(where(c.id, c.change === "removed"))} | ${cell(fields(c))} |`);
    }
    out.push("");
  }
  if (cs.relationships.length) {
    out.push("### Relationships", "", "| Change | Relationship | What changed |", "|---|---|---|");
    for (const c of cs.relationships) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fields(c))} |`);
    out.push("");
  }
  if (cs.flows.length) {
    out.push("### Flows", "", "| Change | Flow | What changed |", "|---|---|---|");
    for (const c of cs.flows) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fields(c))} |`);
    out.push("");
  }
  if (cs.decisions.length) {
    out.push("### Decisions", "", "| Change | Decision | What changed |", "|---|---|---|");
    for (const c of cs.decisions) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fields(c))} |`);
    out.push("");
  }
  const roles = cs.settings.filter((c) => c.kind === "role");
  const settings = cs.settings.filter((c) => c.kind !== "role");
  if (roles.length) {
    out.push("### Roles", "", "Role definitions (`architecture/roles.json`): a changed file takes effect only once it is accepted.", "", "| Change | Role |", "|---|---|");
    for (const c of roles) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} |`);
    out.push("");
  }
  if (cs.stickies.length) {
    out.push("### Sticky notes", "", "| Change | Sticky note | What changed |", "|---|---|---|");
    for (const c of cs.stickies) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} | ${cell(fieldText(c))} |`);
    out.push("");
  }
  if (settings.length) {
    out.push("### Settings", "", "| Change | Setting |", "|---|---|");
    for (const c of settings) out.push(`| ${SIGN[c.change]} | ${cell(c.name)} |`);
    out.push("");
  }
  if (cs.code.length) {
    out.push("### Code", "", "Files behind objects mapped to code (`dp.code.paths`).", "", "| Object | File | Change |", "|---|---|---|");
    for (const c of cs.code) for (const f of c.files) out.push(`| ${cell(c.ownerName)} | \`${cell(f.path)}\` | ${SIGN[f.change]} |`);
    const imports = cs.code.flatMap((c) => c.imports.map((i) => ({ ...i, owner: c.ownerName })));
    if (imports.length) {
      out.push("", "| Object | Import | Change |", "|---|---|---|");
      for (const i of imports) out.push(`| ${cell(i.owner)} | \`${cell(i.from)}\` → \`${cell(i.to)}\` | ${SIGN[i.change]} |`);
    }
    out.push("");
  }
  // Field details for changed elements and relationships, collapsed.
  const detailed = [...cs.elements, ...cs.relationships].filter((c) => c.change === "changed" && c.fields.some((f) => f.field !== "other"));
  if (detailed.length) {
    out.push("<details><summary>Before and after</summary>", "", "| Object | Field | Before | After |", "|---|---|---|---|");
    for (const c of detailed) {
      for (const f of c.fields) if (f.field !== "other") out.push(`| ${cell(c.name)} | ${cell(f.label)} | ${cell(f.before)} | ${cell(f.after)} |`);
    }
    out.push("", "</details>", "");
  }
  return out.join("\n");
}
