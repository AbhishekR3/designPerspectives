/**
 * Coding plan for a draft (model first, then code): what to build, change, connect or remove,
 * derived from the draft's changes, and a progress check against the code (the code folder or a
 * git branch).
 *
 * Only what the code can show is checked automatically (no code scan beyond imports is built):
 *   - an added or re-mapped element: its code paths exist;
 *   - a removed element: its code paths are gone;
 *   - an added relationship between two mapped elements: some file of the source imports some
 *     file of the destination (removed relationship: no such import remains). Where the import
 *     scan cannot tell, it is listed to check by hand, with the reason;
 *   - a planned code edit: the file exists / is gone / was changed.
 * Everything else (technology changes, flows, unmapped elements) is listed to check by hand.
 */

import { END_FILES_MAX, expandPaths, filesBehind } from "./codeMap.js";
import { sha1, whyNoCode, type CodePlan, type CodeSource } from "./codeFiles.js";
import type { Snapshot } from "./diff.js";
import { ImportReader } from "./importReader.js";
import { keyCodeListText } from "./keyCode.js";
import { buildIndex, CODE_KEY, getJson, relationshipSummary, splitTech, type Index } from "./modelEdits.js";
import { ratingsChangeText } from "../shared/characteristics.js";
import { contractListText } from "../shared/contractText.js";
import { CODE_COVERAGE, type ChangeSet, type CodingPlan, type ContractRef, type DraftInfo, type PlanItem, type PlanMoved, type PlanSteps } from "../shared/types.js";

const KIND: Record<string, string> = { person: "person", softwareSystem: "software system", container: "container", component: "component" };
/** Fields that need code work when they change; the rest are documentation in the model. */
const CODE_FIELDS = new Set(["technologies", "codePaths", "archType", "sourceId", "destinationId", "kind", "stages"]);

type Check =
  | { type: "paths-exist"; paths: string[] }
  | { type: "paths-gone"; paths: string[] }
  | { type: "imports"; from: string[]; to: string[]; want: boolean }
  | { type: "file"; path: string; change: "added" | "changed" | "deleted"; base: string | null; planned: string | null }
  | { type: "manual"; why: string }
  | { type: "none" };

/** A plan as it is worked out from the changes alone. */
type PlanText = Omit<CodingPlan, "version">;

interface Item extends Omit<PlanItem, "status" | "evidence" | "auto"> {
  check: Check;
}

function sectionOf(idx: Index, id: string): string {
  const chain = idx
    .ancestors(id)
    .slice(1)
    .reverse()
    .map((a) => idx.elements.get(a)!.name);
  return chain.length ? chain.join(" / ") : "Landscape";
}

const paths = (idx: Index, id: string) => getJson<string>(idx.elements.get(id), CODE_KEY);
const code = (ps: string[]) => ps.map((p) => `\`${p}\``).join(", ");

export function buildPlanItems(base: Snapshot, draft: Snapshot, cs: ChangeSet, plan: Pick<CodePlan, "files" | "content"> | null): Item[] {
  const ia = buildIndex(base.workspace);
  const ib = buildIndex(draft.workspace);
  const items: Item[] = [];
  const removedEls = new Set(cs.elements.filter((e) => e.change === "removed").map((e) => e.id));

  const connections = (idx: Index, id: string) => {
    const out: string[] = [];
    for (const r of idx.relationships.values()) {
      const tech = splitTech(r.technology).join(", ");
      const text = `${r.description || "uses"}${tech ? ` [${tech}]` : ""}`;
      if (r.sourceId === id) out.push(`→ ${idx.elements.get(r.destinationId)?.name ?? r.destinationId}: ${text}`);
      else if (r.destinationId === id) out.push(`← ${idx.elements.get(r.sourceId)?.name ?? r.sourceId}: ${text}`);
    }
    return out;
  };

  for (const c of cs.elements) {
    if (c.change === "added") {
      const el = ib.el(c.id);
      const ps = paths(ib, c.id);
      const tech = splitTech(el.technology).join(", ");
      const conns = connections(ib, c.id);
      const kind = ib.kindOf(c.id);
      // A person, and a system of someone else, is connected to and not built: the work is in the lines, which have their own items.
      if (!ps.length && (kind === "person" || ib.isExternal(c.id))) {
        const what = `${ib.isExternal(c.id) ? "external " : ""}${KIND[kind]}`;
        items.push({
          id: `el:${c.id}:add`,
          section: sectionOf(ib, c.id),
          kind: "model",
          title: `New ${what} "${el.name}": connected to, not built here`,
          details: el.description ? [el.description] : [],
          check: { type: "none" },
        });
        continue;
      }
      items.push({
        id: `el:${c.id}:add`,
        section: sectionOf(ib, c.id),
        kind: "build",
        title: `Build the ${KIND[kind]} "${el.name}"${tech ? ` (${tech})` : ""}`,
        details: [
          ...(el.description ? [el.description] : []),
          ps.length ? `Code: ${code(ps)}` : "Code: not mapped yet. Add code paths to it in the draft so progress can be checked.",
          ...(conns.length ? [`Connections: ${conns.join("; ")}`] : []),
        ],
        check: ps.length ? { type: "paths-exist", paths: ps } : { type: "manual", why: "no code paths in the draft" },
      });
    } else if (c.change === "removed") {
      const el = ia.el(c.id);
      // Children of a removed element are covered by removing the element.
      if (
        ia
          .ancestors(c.id)
          .slice(1)
          .some((a) => removedEls.has(a))
      )
        continue;
      const ps = paths(ia, c.id);
      items.push({
        id: `el:${c.id}:remove`,
        section: sectionOf(ia, c.id),
        kind: "remove",
        title: `Remove the ${KIND[ia.kindOf(c.id)]} "${el.name}"${ia.childrenOf(c.id).length ? " and everything inside it" : ""}`,
        details: [ps.length ? `Code to remove: ${code(ps)}` : "Code: not mapped; find and remove it by hand."],
        check: ps.length ? { type: "paths-gone", paths: ps } : { type: "manual", why: "no code paths" },
      });
    } else {
      const codeFields = c.fields.filter((f) => CODE_FIELDS.has(f.field));
      const el = ib.el(c.id);
      const detail = c.fields.map((f) => {
        const words = f.field === "characteristics" ? ratingsChangeText(f.before, f.after) : { before: valueText(f.field, f.before), after: valueText(f.field, f.after) };
        return `${f.label}: ${words.before} → ${words.after}`;
      });
      if (!codeFields.length) {
        items.push({
          id: `el:${c.id}:doc`,
          section: sectionOf(ib, c.id),
          kind: "model",
          title: `"${el.name}": ${c.fields.map((f) => f.label.toLowerCase()).join(", ")}`,
          details: detail,
          check: { type: "none" },
        });
        continue;
      }
      const newPaths = c.fields.find((f) => f.field === "codePaths");
      const ps = paths(ib, c.id);
      const tech = c.fields.find((f) => f.field === "technologies");
      items.push({
        id: `el:${c.id}:change`,
        section: sectionOf(ib, c.id),
        kind: "change",
        title: tech ? `Move "${el.name}" from ${show(tech.before)} to ${show(tech.after)}` : `Change "${el.name}": ${codeFields.map((f) => f.label.toLowerCase()).join(", ")}`,
        details: detail,
        check: newPaths && ps.length ? { type: "paths-exist", paths: ps } : { type: "manual", why: tech ? "technology is not visible to the import scan" : "not visible in the code paths" },
      });
    }
  }

  for (const c of cs.relationships) {
    const idx = c.change === "removed" ? ia : ib;
    const r = idx.rel(c.id);
    if (c.change === "removed" && (removedEls.has(r.sourceId) || removedEls.has(r.destinationId))) continue;
    const a = idx.elements.get(r.sourceId)!;
    const b = idx.elements.get(r.destinationId)!;
    const tech = splitTech(r.technology).join(", ");
    const pa = paths(idx, r.sourceId);
    const pb = paths(idx, r.destinationId);
    const mapped = pa.length > 0 && pb.length > 0;
    if (c.change === "changed") {
      const codeFields = c.fields.filter((f) => CODE_FIELDS.has(f.field));
      const detail = c.fields.map((f) => `${f.label}: ${valueText(f.field, f.before)} → ${valueText(f.field, f.after)}`);
      items.push({
        id: `rel:${c.id}:${codeFields.length ? "change" : "doc"}`,
        section: sectionOf(idx, r.sourceId),
        kind: codeFields.length ? "change" : "model",
        title: `${a.name} → ${b.name}: ${c.fields.map((f) => f.label.toLowerCase()).join(", ")}`,
        details: detail,
        check: codeFields.length ? { type: "manual", why: "protocol and technology are not visible to the import scan" } : { type: "none" },
      });
      continue;
    }
    const add = c.change === "added";
    items.push({
      id: `rel:${c.id}:${add ? "add" : "remove"}`,
      section: sectionOf(idx, r.sourceId),
      kind: add ? "connect" : "disconnect",
      title: `${add ? "Connect" : "Disconnect"} ${a.name} → ${b.name}${r.description ? `: ${r.description}` : ""}${tech ? ` [${tech}]` : ""}`,
      details: [
        ...(mapped ? [`Checked by imports from ${code(pa)} to ${code(pb)}.`] : ["Not checked automatically: both ends need code paths."]),
        ...(add && relationshipSummary(r).codeFrom ? [`Leaves ${a.name} from ${relationshipSummary(r).codeFrom}.`] : []),
        ...(add && relationshipSummary(r).codeTo ? [`Arrives at ${b.name} in ${relationshipSummary(r).codeTo}.`] : []),
      ],
      check: mapped ? { type: "imports", from: pa, to: pb, want: add } : { type: "manual", why: "an end has no code paths" },
    });
  }

  for (const c of cs.flows) {
    if (c.change === "removed") {
      items.push({ id: `flow:${c.id}:remove`, section: "Flows", kind: "model", title: `Flow "${c.name}" removed`, details: [], check: { type: "none" } });
      continue;
    }
    const view = draft.workspace.views.dynamicViews.find((v) => v.key === c.id);
    const steps = (view?.relationships ?? []).map((s, i) => {
      const r = ib.relationships.get(s.id);
      return r ? `${i + 1}. ${ib.elements.get(r.sourceId)?.name} → ${ib.elements.get(r.destinationId)?.name}: ${s.description || r.description || ""}` : "";
    });
    items.push({
      id: `flow:${c.id}:${c.change}`,
      section: "Flows",
      kind: "build",
      title: `${c.change === "added" ? "Implement" : "Update"} the flow "${c.name}"`,
      details: steps.filter(Boolean),
      check: { type: "manual", why: "flows are checked by testing the running system" },
    });
  }

  for (const s of cs.settings) items.push({ id: `setting:${s.id}`, section: "Settings", kind: "model", title: `${s.name} ${s.change}`, details: [], check: { type: "none" } });

  if (plan) {
    for (const [rel, p] of plan.files()) {
      items.push({
        id: `file:${rel}`,
        section: "Planned code edits",
        kind: "file",
        title: `${p.change === "added" ? "Create" : p.change === "deleted" ? "Delete" : "Change"} ${rel}`,
        details: p.change === "deleted" ? [] : ["The draft holds the planned content (open the file in the draft to see it)."],
        check: { type: "file", path: rel, change: p.change, base: p.base, planned: p.change === "deleted" ? null : plan.content(rel) },
      });
    }
  }
  return items;
}

/** A changed field's value in a plan line: key code and contracts in words (as in `dp diff`), anything else as `show` gives it. */
const valueText = (field: string, v: unknown): string => {
  if (!Array.isArray(v) || !v.length) return show(v);
  return field === "keyCode" ? keyCodeListText(v) : field === "contracts" ? contractListText(v as ContractRef[]) : show(v);
};

function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (Array.isArray(v)) return v.length ? v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(", ") : "—";
  return typeof v === "string" ? v : JSON.stringify(v);
}

/** Why the imports of the files `from` do not settle whether one of them leads to a file of `to`, in a few words. No text of the code is in it. */
function whyUnsettled(reader: ImportReader, from: string[], to: string[]): string {
  const { ambiguous, notRead, partly, read } = reader.scan(from);
  const targets = new Set(to);
  const several = ambiguous.find((a) => a.candidates.some((c) => targets.has(c)) || a.matches > a.candidates.length);
  if (several) return `an import in ${several.file}, line ${several.line}, matches ${several.matches} files`;
  const closed = notRead[0] ?? partly[0];
  if (closed) return `${closed.file}: ${closed.why}`;
  return read.size ? "not every file could be read" : "the source has no file whose imports dp reads";
}

/** Evaluate one check against the code. `reader`: over `src`. */
function evaluate(check: Check, src: CodeSource, reader: ImportReader): Pick<PlanItem, "status" | "evidence"> {
  switch (check.type) {
    case "none":
      return { status: "info", evidence: "" };
    case "manual":
      return { status: "manual", evidence: `Check by hand: ${check.why}.` };
    case "paths-exist": {
      const [files, missing] = expandPaths(src, check.paths);
      if (missing.length) return { status: "open", evidence: `Missing: ${missing.join(", ")}` };
      return files.length ? { status: "done", evidence: `${files.length} file${files.length === 1 ? "" : "s"} found` } : { status: "open", evidence: "The folder has no source files yet" };
    }
    case "paths-gone": {
      const left = check.paths.filter((p) => expandPaths(src, [p])[1].length === 0);
      return left.length ? { status: "open", evidence: `Still there: ${left.join(", ")}` } : { status: "done", evidence: "Removed" };
    }
    case "imports": {
      const from = filesBehind(src, check.from, END_FILES_MAX);
      const to = filesBehind(src, check.to, END_FILES_MAX);
      // With no files at an end there is nothing to import yet, or any more.
      if (from.files.length && to.files.length) {
        // A file that both ends have counts for both: the code of one can be inside the code of the other.
        const edge = reader.between(from.files, to.files, true);
        if (edge) return check.want ? { status: "done", evidence: `${edge.from} imports ${edge.to}` } : { status: "open", evidence: `Still imported: ${edge.from} → ${edge.to}` };
        const cut = from.more ? "source" : to.more ? "destination" : null;
        const why = edge === undefined ? whyUnsettled(reader, from.files, to.files) : cut && `only the first ${END_FILES_MAX.toLocaleString("en-US")} files of the ${cut} were looked at`;
        if (why) return { status: "manual", evidence: `Check by hand: dp cannot tell whether the source's files import the destination's files (${why}).` };
      }
      return check.want ? { status: "open", evidence: "No import from the source's files to the destination's files yet" } : { status: "done", evidence: "No imports left" };
    }
    case "file": {
      const now = src.read(check.path);
      if (check.change === "deleted") return now === null ? { status: "done", evidence: "Deleted" } : { status: "open", evidence: "The file is still there" };
      if (now === null) return { status: "open", evidence: "The file does not exist yet" };
      if (now === check.planned) return { status: "done", evidence: "Matches the planned content" };
      if (check.change === "added" || check.base === null || sha1(now) !== check.base) return { status: "done", evidence: "Written (differs from the planned content)" };
      return { status: "open", evidence: "Not changed yet" };
    }
  }
}

/** The most steps of one list that `planMoved` names. */
const STEPS_TOLD = 20;

type Step = Pick<PlanItem, "id" | "kind" | "title" | "details">;

/** What a change of a draft did to its coding plan: the steps before and after it (`buildPlanItems`). */
export function planMoved(before: readonly Step[], after: readonly Step[]): PlanMoved {
  const count = (steps: readonly Step[]): PlanMoved["before"] => {
    const n: PlanMoved["before"] = { build: 0, change: 0, remove: 0, connect: 0, disconnect: 0, file: 0, model: 0 };
    for (const s of steps) n[s.kind]++;
    return n;
  };
  const told = (steps: readonly Step[]): PlanSteps => ({
    steps: steps.slice(0, STEPS_TOLD).map(({ id, kind, title }) => ({ id, kind, title })),
    more: Math.max(0, steps.length - STEPS_TOLD),
  });
  const [was, is] = [before, after].map((steps) => new Map(steps.map((s) => [s.id, JSON.stringify([s.kind, s.title, s.details])]))) as [Map<string, string>, Map<string, string>];
  return {
    before: count(before),
    after: count(after),
    added: told(after.filter((s) => !was.has(s.id))),
    changed: told(after.filter((s) => was.has(s.id) && was.get(s.id) !== is.get(s.id))),
    removed: told(before.filter((s) => !is.has(s.id))),
  };
}

/** The plan, optionally checked against `target` (the code folder or a branch). Which version of the draft it is of, the caller adds (`Drafts.plan`). */
export function codingPlan(info: DraftInfo, items: Item[], target: CodeSource | null): PlanText {
  const reader = target ? new ImportReader(target) : null;
  const out: PlanItem[] = items.map(({ check, ...it }) => {
    const auto = check.type !== "manual" && check.type !== "none";
    if (check.type === "none") return { ...it, auto, status: "info", evidence: "" };
    if (!target || !reader) return { ...it, auto, status: check.type === "manual" ? "manual" : "unchecked", evidence: check.type === "manual" ? `Check by hand: ${check.why}.` : "" };
    if (!target.hasRoot && auto) return { ...it, auto, status: "unchecked", evidence: whyNoCode(target) ?? "No code to check against" };
    return { ...it, auto, ...evaluate(check, target, reader) };
  });
  const count = (s: string) => out.filter((i) => i.status === s).length;
  const plan: PlanText = {
    draftId: info.id,
    title: info.title,
    description: info.description,
    ...(info.author ? { author: info.author } : {}),
    branch: info.branch,
    link: info.link,
    checkedAgainst: target ? target.label : null,
    items: out,
    summary: { done: count("done"), open: count("open"), manual: count("manual"), unchecked: count("unchecked") },
    markdown: "",
  };
  plan.markdown = planMarkdown(plan);
  return plan;
}

const BOX: Record<string, string> = { done: "[x]", open: "[ ]", manual: "[ ]", unchecked: "[ ]" };

export function planMarkdown(p: PlanText): string {
  const out: string[] = [`# Coding plan: ${p.title}`, ""];
  if (p.description) out.push(p.description, "");
  const meta = [`Draft \`${p.draftId}\``];
  if (p.author) meta.push(`by ${p.author}`);
  if (p.branch) meta.push(`branch \`${p.branch}\``);
  if (p.link) meta.push(p.link);
  out.push(meta.join(" · "), "");
  if (p.checkedAgainst) {
    out.push(`Checked against ${p.checkedAgainst}: **${p.summary.done} done · ${p.summary.open} open · ${p.summary.manual} to check by hand**`, "");
  }
  // Only a connection between two mapped ends is checked by itself, by its imports.
  if (p.items.some((i) => i.auto && (i.kind === "connect" || i.kind === "disconnect"))) out.push(`Imports: ${CODE_COVERAGE}`, "");
  const work = p.items.filter((i) => i.status !== "info");
  const docs = p.items.filter((i) => i.status === "info");
  if (!work.length) out.push("No code work: the draft changes only the model's documentation.", "");
  const sections = [...new Set(work.map((i) => i.section))];
  for (const s of sections) {
    out.push(`## ${s}`, "");
    for (const i of work.filter((x) => x.section === s)) {
      const note = i.status === "manual" ? " _(check by hand)_" : i.status === "open" && p.checkedAgainst ? " _(open)_" : "";
      out.push(`- ${BOX[i.status]} **${i.title}**${note}`);
      for (const d of i.details) out.push(`  - ${d}`);
      // What is always checked by hand says so in its details.
      if (p.checkedAgainst && i.evidence && (i.auto || i.status !== "manual")) out.push(`  - _${i.evidence}_`);
    }
    out.push("");
  }
  if (docs.length) {
    out.push("## Model-only changes (no code work)", "");
    for (const i of docs) out.push(`- ${i.title}`);
    out.push("");
  }
  return out.join("\n");
}
