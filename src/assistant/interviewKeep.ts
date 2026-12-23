/**
 * The one way BMO's answer to an import task comes onto the cards of the guided import (COD-17, Wave 15b), for a direct run, for the answer of
 * a person's own agent and for the parts of a conversation: what may not be kept is refused, what is gone or closed is left out, the
 * answer is stored, and its questions go to the checklist. No draft is made.
 */

import { ChecklistStore, checklistPath } from "../core/checklist.js";
import type { CodeGate, CodeSource } from "../core/codeFiles.js";
import { withoutOwnFolders } from "../core/codeView.js";
import type { Drafts } from "../core/drafts.js";
import { checkKeyCode, keyCodeListText } from "../core/keyCode.js";
import { buildIndex, ModelError } from "../core/modelEdits.js";
import type { Project } from "../core/project.js";
import { isMissingLine } from "../import/checks.js";
import { loadInterview, scanMark, type LoadedInterview } from "../import/importStatus.js";
import { bmoIds } from "../import/interviewFamilies.js";
import type { Intake } from "../import/intake.js";
import { openPaths } from "../import/openOnly.js";
import { pointer } from "../import/schema.js";
import type { BmoCardsMade, FieldError, ImportFile } from "../shared/types.js";
import { importToStore } from "./conversations.js";
import { fileGate, searchGate, type GateEnv } from "./fileGate.js";
import { proposalOf, withoutClosedPaths, withoutGonePaths } from "./importParts.js";
import { runSection, writeRun, type BmoRunKept } from "./interviewBmo.js";
import { selectFiles, type SentValues } from "./redact.js";

/** Who asked what. The time and the scan are the ones of now. */
export interface KeepRun extends Omit<BmoRunKept, "at" | "scan" | "file"> {
  level?: string;
  container?: string;
}

export const NOT_KEPT = "The answer holds a value that this run sent as it is, or something that looks like a secret, so it is not put on the cards.";

/** `sent`: what the run let through as it is; `{ values: [], complete: true }` for an answer dp sent nothing for. */
export function keepForCards(env: { project: Project; drafts: Drafts; disk: CodeSource }, run: KeepRun, file: ImportFile, warnings: FieldError[], sent: SentValues): BmoCardsMade {
  const { project, drafts } = env;
  const { level, container, ...who } = run;
  const section = runSection(run.task, level, container);
  const refused = (reason: string): BmoCardsMade => ({ stored: false, section, reason, proposal: proposalOf(file, warnings) });
  // The lines that the code has and the answer not are questions of dp's own there.
  const kept = importToStore(
    file,
    warnings.filter((w) => !isMissingLine(w)),
    sent,
  );
  if ("why" in kept) return refused(NOT_KEPT);
  project.reloadIfChanged();
  const gateEnv: GateEnv = { project, view: { code: withoutOwnFolders(project, env.disk) } };
  const [files, code] = [fileGate(gateEnv), searchGate(gateEnv)];
  // What is closed is not known, so nothing of the answer can be trusted to be open.
  if ("problem" in files || "problem" in code)
    return refused("The answer is not put on the cards: the import intake or the ignore list has problems, so dp cannot tell which files are closed. Fix them under Advanced.");
  const { elements, relationships } = buildIndex(project.workspace);
  const open = withoutClosedPaths(kept.file, openNow(gateEnv.view.code, files), (id) => elements.has(id) || relationships.has(id));
  const there = withoutGonePaths(open.file, gateEnv.view.code);
  const found = withoutLostKeyCode(there.file, gateEnv.view.code, code);
  const said = [...kept.warnings, ...open.warnings, ...there.warnings, ...found.warnings];
  try {
    writeRun(project.root, section, { ...who, at: new Date().toISOString(), scan: scanMark(project.root), file: found.file });
  } catch (e) {
    if (e instanceof ModelError) return refused(e.message);
    throw e;
  }

  const checklist = new ChecklistStore(checklistPath(project.root));
  const before = new Set(checklist.fromBmo().map((i) => i.id));
  let questionsAdded = 0;
  try {
    questionsAdded = checklist.addFromImport(null, file.questions ?? [], file.assumptions ?? []);
  } catch (e) {
    // The suggestions are what matters, and they are kept.
    if (!(e instanceof ModelError)) throw e;
    said.push({ pointer: "/questions", message: `BMO's questions are not on the checklist: ${e.message}` });
  }
  const now = loadInterview(project, drafts);
  const made = now.made?.get(section);
  const questions = checklist.fromBmo().flatMap((i) => (before.has(i.id) ? [] : [bmoIds.check(i.id)]));
  const [suggestions, extras] = [made?.suggestions ?? 0, made?.extras ?? 0];
  return {
    stored: true,
    section,
    text: madeText(suggestions, extras, questionsAdded),
    suggestions,
    extras,
    questionsAdded,
    first: firstPage(now, new Set([...(made?.cards ?? []), ...questions])),
    warnings: said,
  };
}

/** What may be named: as for any file dp opens for BMO, with a folder open when something in it can be. */
function openNow(code: CodeSource, g: { intake: Intake; ignore: string[]; own: (rel: string) => boolean }): Parameters<typeof withoutClosedPaths>[1] {
  const paths = openPaths(g.intake);
  const file = selectFiles(code, g.intake, g.ignore, g.own);
  // A folder above the ones in the scope is in it: `openPaths` judges that, so the gate is asked about the rest.
  const folder = selectFiles(code, { ...g.intake, scope: { ...g.intake.scope, include: [] } }, g.ignore, g.own);
  return {
    file: (rel) => file.closedBy(rel) === null,
    folder: (rel) => {
      if (rel === "" || rel === ".") return true;
      if (!paths.folder(rel)) return false;
      // The rules are for files, by name too: a folder is judged by a file in it, so that `src/credentials` can be a part.
      return folder.closedBy(code.kind(rel) === "dir" ? `${rel}/_` : rel) === null;
    },
  };
}

/** The file without the key code dp does not find, each said in a warning: a name BMO made up is no place to start reading. */
function withoutLostKeyCode(file: ImportFile, code: CodeSource, gate: CodeGate): { file: ImportFile; warnings: FieldError[] } {
  const warnings: FieldError[] = [];
  if (!code.hasRoot || !file.objects.some((o) => o.keyCode?.length)) return { file, warnings };
  const objects = file.objects.map((o, i) => {
    if (!o.keyCode?.length) return o;
    const lost = new Map(
      checkKeyCode(code, gate, { codePaths: o.codePaths ?? [], keyCode: o.keyCode }).flatMap((c) => (c.status === "ok" || c.status === "moved" ? [] : [[c.entry, c.text] as const])),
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

/** What became of the answer, in whole sentences. */
export function madeText(suggestions: number, extras: number, questions: number): string {
  const made = [...(suggestions ? [`made ${counted(suggestions, "suggestion")}`] : []), ...(extras ? [`found ${extras} more ${extras === 1 ? "thing" : "things"}`] : [])];
  const first = made.length ? `BMO ${made.join(" and ")}.` : "BMO's answer has nothing new for the cards.";
  return questions ? `${first} ${counted(questions, "question")} ${questions === 1 ? "was" : "were"} added.` : first;
}

/** The first page with one of these cards, in the order the pages are asked. */
function firstPage(l: LoadedInterview, cards: ReadonlySet<string>): { section: string; page: string } | null {
  for (const s of l.plan?.sections ?? []) for (const p of s.pages) if (p.cards.some((c) => cards.has(c))) return { section: s.id, page: p.id };
  return null;
}
