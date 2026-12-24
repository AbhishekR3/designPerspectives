/**
 * The one way BMO's answer to an import task comes onto the cards of the guided import (COD-17, Wave 15b), for a direct run, for the answer of
 * a person's own agent and for the parts of a conversation: what may not be kept is refused, what is gone or closed is left out, the
 * answer is stored, and its questions go to the checklist. No draft is made.
 */

import { ChecklistStore, checklistPath } from "../core/checklist.js";
import { cleanRel, type CodeGate, type CodeSource } from "../core/codeFiles.js";
import { withoutOwnFolders } from "../core/codeView.js";
import type { Drafts } from "../core/drafts.js";
import { checkKeyCode, keyCodeListText, proposedText } from "../core/keyCode.js";
import { buildIndex, ModelError } from "../core/modelEdits.js";
import type { Project } from "../core/project.js";
import { isMissingLine } from "../import/checks.js";
import { isLeft } from "../import/interview.js";
import { loadInterview, scanMark, type LoadedInterview } from "../import/importStatus.js";
import { bmoIds } from "../import/interviewFamilies.js";
import { pointer } from "../import/schema.js";
import { thingWords } from "../shared/interviewWords.js";
import type { BmoCardsMade, FieldError, ImportFile } from "../shared/types.js";
import { importToStore } from "./conversations.js";
import { fileGate, searchGate, type GateEnv } from "./fileGate.js";
import { proposalOf, withoutClosedPaths, withoutGonePaths } from "./importParts.js";
import { readKept, runSection, writeRun, type BmoKept, type BmoRunKept } from "./interviewBmo.js";
import { suggest } from "./interviewSuggest.js";
import { namesClosed, openNow } from "./openNow.js";
import type { SentValues } from "./redact.js";
import { isUnproven } from "./tasks.js";

/** Who asked what. The time and the scan are the ones of now. */
export interface KeepRun extends Omit<BmoRunKept, "at" | "scan" | "file"> {
  level?: string;
  container?: string;
}

export const NOT_KEPT = "The answer holds a value that this run sent as it is, or something that looks like a secret, so dp does not keep it.";

/** `sent`: what the run let through as it is; `{ values: [], complete: true }` for an answer dp sent nothing for. */
export function keepForCards(env: { project: Project; drafts: Drafts; disk: CodeSource }, run: KeepRun, file: ImportFile, warnings: FieldError[], sent: SentValues): BmoCardsMade {
  const { project, drafts } = env;
  const { level, container, ...who } = run;
  const section = runSection(run.task, level, container);
  // The lines that the code has and the answer not are questions of dp's own there, and nothing waits for an accept.
  const told = warnings.filter((w) => !isMissingLine(w) && !isUnproven(w));
  const refused = (reason: string): BmoCardsMade => ({ stored: false, section, reason, proposal: proposalOf(file, told) });
  const kept = importToStore(file, told, sent);
  if ("why" in kept) return refused(NOT_KEPT);
  project.reloadIfChanged();
  const gateEnv: GateEnv = { project, view: { code: withoutOwnFolders(project, env.disk) } };
  const [files, code] = [fileGate(gateEnv), searchGate(gateEnv)];
  // What is closed is not known, so nothing of the answer can be trusted to be open.
  if ("problem" in files || "problem" in code)
    return refused("The import intake or the ignore list has problems, so dp cannot tell which files are closed. Fix them on the Import page, under Advanced.");
  const { elements, relationships } = buildIndex(project.workspace);
  const now = openNow(gateEnv.view.code, files);
  const closed = namesClosed(gateEnv.view.code, files, now);
  const open = withoutClosedPaths(kept.file, now, (id) => elements.has(id) || relationships.has(id));
  const there = withoutGonePaths(open.file, gateEnv.view.code);
  const found = withoutLostKeyCode(there.file, gateEnv.view.code, code);
  // The check of the answer names what it did not find, also where dp may not look.
  const warned = kept.warnings.filter((w) => {
    const file = evidenceAt(kept.file, w.pointer);
    return !closed(w.message) && (file === undefined || now.file(cleanRel(file) ?? ""));
  });
  const said = [...warned, ...open.warnings, ...there.warnings, ...found.warnings];
  const next: BmoRunKept = { ...who, at: new Date().toISOString(), scan: scanMark(project.root), file: found.file };
  const earlier = whatStays(env, section, next);
  const stays = earlier !== null;
  try {
    // BMO has seen this scan now, also where its earlier answer stays.
    writeRun(project.root, section, earlier ? { ...earlier.run, scan: next.scan } : next);
  } catch (e) {
    if (!(e instanceof ModelError)) throw e;
    // The earlier answer is there as it was: only this one can be lost.
    if (!stays) return refused(e.message);
  }

  // A question that names what is closed is kept too: a person can answer it, and `answerNotes` says no word of it to BMO.
  const checklist = new ChecklistStore(checklistPath(project.root));
  const before = new Set(checklist.fromBmo().map((i) => i.id));
  let questionsAdded = 0;
  try {
    questionsAdded = checklist.addFromImport(null, open.file.questions ?? [], open.file.assumptions ?? []);
  } catch (e) {
    // The suggestions are what matters, and they are kept.
    if (!(e instanceof ModelError)) throw e;
    said.push({ pointer: "/questions", message: `BMO's questions are not on the checklist: ${e.message}` });
  }
  for (const { of, paths } of earlier?.also ?? []) {
    const files = paths.map((p) => (p === "." ? "the top folder" : p)).join(", ");
    said.push({ pointer: "", message: `BMO also counts these files to ${of}: ${files}. That is not kept beside the earlier suggestions.` });
  }
  const cards = loadInterview(project, drafts);
  const made = stays ? undefined : cards.made?.get(section);
  const questions = checklist.fromBmo().flatMap((i) => (before.has(i.id) ? [] : [bmoIds.check(i.id)]));
  const [suggestions, extras] = [made?.suggestions ?? 0, made?.extras ?? 0];
  return {
    stored: true,
    section,
    text: madeText(suggestions, extras, questionsAdded, stays, !!earlier?.also.length),
    suggestions,
    extras,
    questionsAdded,
    first: firstPage(cards, new Set([...(made?.cards ?? []), ...questions]), section),
    warnings: said,
  };
}

/**
 * The answer before this one, when this one gives nothing while that one still has something to say. It would take the place of that one,
 * and nobody can bring back what is gone: so the earlier one stays. `also`: the files that only this one counts to a part, which go with it.
 */
function whatStays(
  { project, drafts, disk }: { project: Project; drafts: Drafts; disk: CodeSource },
  section: string,
  run: BmoRunKept,
): { run: BmoRunKept; also: { of: string; paths: string[] }[] } | null {
  const { root, workspace } = project;
  const { runs } = readKept(root);
  const earlier = runs[section];
  if (!earlier) return null;
  const { plan, inputs } = loadInterview(project, drafts, { bmo: false });
  if (!plan || !inputs) return null;
  const said = (all: BmoKept["runs"]) => suggest({ base: plan, inputs, kept: { runs: all, problem: null }, workspace, scan: run.scan, there: (rel) => disk.kind(rel) === "file" });
  const gives = ({ made }: ReturnType<typeof said>): boolean => (made.get(section)?.suggestions ?? 0) + (made.get(section)?.extras ?? 0) > 0;
  try {
    const [before, now] = [said(runs), said({ ...runs, [section]: run })];
    if (!gives(before) || gives(now)) return null;
    const shown = new Map(before.bmo.also.map((a) => [a.card, a.paths]));
    const cards = new Map(plan.sections.find((s) => s.id === section)?.cards.map((c) => [c.id, c]));
    const also = now.bmo.also.flatMap(({ card, paths }) => {
      const left = paths.filter((p) => !shown.get(card)?.includes(p));
      const name = cards.get(card)?.name;
      return cards.has(card) && left.length ? [{ of: name ? `“${name}”` : thingWords(card), paths: left }] : [];
    });
    return { run: earlier, also };
  } catch {
    return null; // the page says that it cannot be shown
  }
}

/** The file that a warning about evidence is about. */
function evidenceAt(file: ImportFile, at: string): string | undefined {
  const [, list, n, field, m] = at.split("/");
  if ((list !== "objects" && list !== "relationships") || field !== "evidence") return undefined;
  const e = file[list][Number(n)]?.evidence?.[Number(m)];
  return e?.kind === "file" ? e.path : undefined;
}

/** The file without the key code dp does not find, each said in a warning: a name BMO made up is no place to start reading. */
function withoutLostKeyCode(file: ImportFile, code: CodeSource, gate: CodeGate): { file: ImportFile; warnings: FieldError[] } {
  const warnings: FieldError[] = [];
  if (!code.hasRoot || !file.objects.some((o) => o.keyCode?.length)) return { file, warnings };
  const objects = file.objects.map((o, i) => {
    if (!o.keyCode?.length) return o;
    const lost = new Map(
      checkKeyCode(code, gate, { codePaths: o.codePaths ?? [], keyCode: o.keyCode }).flatMap((c) => (c.status === "ok" || c.status === "moved" ? [] : [[c.entry, proposedText(c)] as const])),
    );
    if (!lost.size) return o;
    for (const [entry, why] of lost) warnings.push({ pointer: pointer(pointer("/objects", i), "keyCode"), message: `Left out of the key code: ${keyCodeListText([entry])}. ${why}` });
    const { keyCode, ...rest } = o;
    const left = keyCode.filter((k) => !lost.has(k));
    return left.length ? { ...rest, keyCode: left } : rest;
  });
  return { file: { ...file, objects }, warnings };
}

const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** What became of the answer, in whole sentences. `stays`: the answer before it is still the one that is shown. */
export function madeText(suggestions: number, extras: number, questions: number, stays = false, also = false): string {
  const made = [...(suggestions ? [`made ${counted(suggestions, "suggestion")}`] : []), ...(extras ? [`found ${extras} more ${extras === 1 ? "thing" : "things"}`] : [])];
  if (made.length) return `BMO ${made.join(" and ")}.${questions ? ` ${counted(questions, "question")} ${questions === 1 ? "was" : "were"} added.` : ""}`;
  if (questions) return `BMO made no ${stays ? "new suggestions. Its earlier ones stay" : "suggestions"}. It asks ${counted(questions, "question")}.`;
  if (stays && also) return "BMO made no new suggestions. Its earlier ones stay.";
  return stays ? "This answer adds nothing new. BMO's earlier suggestions stay." : "BMO's answer has no new suggestions.";
}

/** The page to start with: in the part that was asked about before any other, and one that still asks something before one that is answered. */
function firstPage(l: LoadedInterview, cards: ReadonlySet<string>, asked: string): { section: string; page: string } | null {
  const pages = (l.plan?.sections ?? []).flatMap((s) => {
    const left = new Set(s.cards.filter(isLeft).map((c) => c.id));
    return s.pages.flatMap((p) => {
      const on = p.cards.filter((c) => cards.has(c));
      return on.length ? [{ section: s.id, page: p.id, rank: (s.id === asked ? 0 : 2) + (on.some((c) => left.has(c)) ? 0 : 1) }] : [];
    });
  });
  const [first] = pages.sort((a, b) => a.rank - b.rank);
  return first ? { section: first.section, page: first.page } : null;
}
