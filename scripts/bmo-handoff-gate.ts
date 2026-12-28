/**
 * The real-run gate of Wave 1 through the handoff route (not shipped: scripts/ is not in the package). It builds a
 * BMO text task exactly as the server does, writes the handoff folder, and after a person's own chat app or coding
 * agent has written `result.json`, checks the answer on the real path: `runBmo` with the handoff backend, so the
 * task's `validate` and the citation check (`citations.ts`) run as they do for a direct answer.
 *
 *   npx tsx scripts/bmo-handoff-gate.ts write <projectDir> <task> [--element ID | --relationship ID | --diagram KEY] [--lens L] [--question TEXT] [--local-file PATH]
 *   npx tsx scripts/bmo-handoff-gate.ts check <projectDir> <task> <the same selectors>
 *
 * For ask, --question is the question and --element / --relationship become its "refs".
 * The reviews (Wave 11): --entries (antipattern-review) and --decisions (check-decisions) are lists with commas between
 * (`list:loop,note:entity-trap`, `0002,0005`); --relationship becomes the `refs` of one line.
 * --local-file (Wave 16b): the `localFile` selector, a file on this computer that a local attachment of the scope names,
 * read for this one run as the server reads it where dp runs on this computer (packAttachments.ts `readPickedFile`).
 *
 * `write` prints the folder and the template; give `prompt.md` to the agent ("Read this file and follow it").
 * `check` rebuilds the same prompt (a changed model or code makes the handoff refuse the result), then prints the
 * label, every statement with its status and where its cites lead, the held-back claims with the reasons, and
 * BMO's questions back; for propose-key-code and resolve-imports also the verified and not verified rows, for the reviews the
 * row of each thing asked about, with dp's own word, and for a round of a talk (Wave 20: `talk --element ID`, asked as
 * `dp bmo run talk` asks it, with nothing said before) each question with its options, its reason and where the cites of that lead,
 * the ones dp held back, and how many it left out. The answer to a digest-summary (Wave 22; the digest has to be built first) is
 * kept as a proposal, as a run keeps it. It never calls a network and never changes the BMO settings; `check` writes one run record
 * to `<projectDir>/.dp/bmo/runs/` like any run.
 *
 * The import tasks (Wave 15b) go the way of the Import page's own prompt and its check (server/routes/import.ts):
 *
 *   npx tsx scripts/bmo-handoff-gate.ts write <projectDir> --task import-level --level c1|c2|c3 [--container ID] [--chat]
 *   npx tsx scripts/bmo-handoff-gate.ts write <projectDir> --task suggest-labels [--chat]
 *   npx tsx scripts/bmo-handoff-gate.ts check <projectDir>
 *
 * The project needs a scan first (`dp scan`). `--chat`: the prompt is for a chat app that cannot open files; save its whole reply as
 * `result.json`. `check` reads the reply to the last import prompt, keeps it for the cards of the guided import (no draft is made)
 * and prints one line for each suggestion (`card | field | value`) and one for each thing BMO found and dp did not.
 */

import fs from "node:fs";
import path from "node:path";
import { BmoError } from "../src/assistant/backend.js";
import { citeMark, citedCountText } from "../src/assistant/citations.js";
import { readPickedFile } from "../src/assistant/packAttachments.js";
import { BMO_HANDOFF_FOLDER, templateRef } from "../src/assistant/prompts.js";
import { bmoHandoffDir, handoffBackendAt, readHandoffResult, readManifest, writeBmoHandoff } from "../src/assistant/handoffBackend.js";
import { checkHandoffResult, parseHandoffRequest, pasteExpected, readRequest, writeImportHandoff } from "../src/assistant/importTasks.js";
import { keepSummary } from "../src/assistant/digestKeep.js";
import { keepForCards } from "../src/assistant/interviewKeep.js";
import { checkPaste } from "../src/assistant/pasteCheck.js";
import { BmoInvalid, destinationOf, parseSelectors, planOptionsOf, previewOf, runBmo, type BmoEnv } from "../src/assistant/runTask.js";
import { planWithSearch, planWritten } from "../src/assistant/retrieval/forPrompt.js";
import { readSettings, requireLlmOn } from "../src/assistant/settings.js";
import { talkLeftOut } from "../src/assistant/talkAnswer.js";
import { preview, sizeRefusal } from "../src/assistant/tasks.js";
import { diskCodeOf, type DiskCode } from "../src/core/codeFiles.js";
import { Drafts } from "../src/core/drafts.js";
import { gitUserName } from "../src/core/git.js";
import { keyCodeListText } from "../src/core/keyCode.js";
import { ModelError } from "../src/core/modelEdits.js";
import { NotFound, Project } from "../src/core/project.js";
import { terminalLine } from "../src/core/util.js";
import { loadInterview } from "../src/import/importStatus.js";
import { bmoVerdictLabel, entryKey } from "../src/shared/bmoReview.js";
import { searchText } from "../src/shared/foundWords.js";
import { SUMMARY_KEPT } from "../src/shared/digestWords.js";
import type { BmoCheckedCite, BmoStatement, BmoTalkQuestion, ImportChoice, InterviewCard, InterviewSuggestion, KeyCodeProposal } from "../src/shared/types.js";

const USAGE = `usage: npx tsx scripts/bmo-handoff-gate.ts write|check <projectDir> <task> [--element ID | --relationship ID | --diagram KEY] [--lens L] [--question TEXT] [--local-file PATH] [--entries KEY,...] [--decisions NUMBER,...]
       npx tsx scripts/bmo-handoff-gate.ts write <projectDir> --task import-level --level c1|c2|c3 [--container ID] [--chat]
       npx tsx scripts/bmo-handoff-gate.ts write <projectDir> --task suggest-labels [--chat]
       npx tsx scripts/bmo-handoff-gate.ts check <projectDir>`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** The tasks whose answer has a place on the cards of the guided import. */
const CARD_TASKS: readonly unknown[] = ["import-level", "suggest-labels"];

/** `body` without a task: the answer to the last import prompt, which knows what it asked for. */
function parseArgs(argv: string[]): { mode: "write" | "check"; dir: string; body: Record<string, unknown> } {
  const [mode, dir, ...given] = argv;
  if ((mode !== "write" && mode !== "check") || !dir) fail(USAGE);
  if (given[0] === "--task") given.shift();
  const [task, ...rest] = given;
  if (task === undefined && mode === "check") return { mode, dir: path.resolve(dir), body: {} };
  if (!task || task.startsWith("--")) fail(USAGE);
  const body: Record<string, unknown> = { task };
  if (CARD_TASKS.includes(task)) {
    // What an answer belongs to is kept with its prompt, so a check takes no other word for it.
    if (mode === "check" && rest.length) fail(USAGE);
    for (let i = 0; i < rest.length; i++) {
      const flag = rest[i];
      if (flag === "--chat") body.chat = true;
      else if ((flag === "--level" || flag === "--container") && rest[i + 1] !== undefined) body[flag.slice(2)] = rest[++i];
      else fail(USAGE);
    }
    return { mode, dir: path.resolve(dir), body };
  }
  const flags: Record<string, string> = {
    "--element": "element",
    "--relationship": "relationship",
    "--diagram": "diagram",
    "--lens": "lens",
    "--question": "text",
    "--local-file": "localFile",
    "--entries": "entries",
    "--decisions": "decisions",
  };
  const review = task === "antipattern-review" || task === "check-decisions";
  for (let i = 0; i < rest.length; i += 2) {
    const key = flags[rest[i]!];
    const value = rest[i + 1];
    if (!key || value === undefined) fail(USAGE);
    // ask refers to objects through "refs" (it refuses "element" and "relationship").
    if ((task === "ask" && key === "element") || ((task === "ask" || review) && key === "relationship")) body.refs = [...((body.refs as string[] | undefined) ?? []), value];
    else body[key] = key === "entries" || key === "decisions" ? value.split(",") : value;
  }
  // As `dp bmo run`: explain reads the model through a lens, the Architect lens unless one is named.
  if (task === "explain" && body.lens === undefined) body.lens = "architect";
  return { mode, dir: path.resolve(dir), body };
}

const where = (c: BmoCheckedCite): string => (c.ok ? citeMark(c) : `${citeMark(c)} (${c.problem ?? "does not hold"})`);

function printStatement(s: BmoStatement): void {
  console.log(`- [${s.status}] ${s.text}`);
  for (const c of s.cites) console.log(`    ${c.ok ? "ok " : "bad"} ${where(c)}`);
  if (s.refersTo.length) console.log(`    refers to: ${s.refersTo.join(", ")}`);
}

function printQuestion(q: BmoTalkQuestion): void {
  console.log(terminalLine(`${q.n}. [${q.kind}, evidence: ${q.evidence}] ${q.text}${q.about ? ` (about ${q.about.name})` : ""}`));
  for (const o of q.options ?? []) console.log(terminalLine(`    ( ) ${o}`));
  console.log(terminalLine(`    why: ${q.why ? `[${q.why.status}] ${q.why.text}` : "BMO does not say."}`));
  for (const c of q.why?.cites ?? []) console.log(terminalLine(`    ${c.ok ? "ok " : "bad"} ${where(c)}`));
}

// ------------------------------------------------------------------ the import tasks

interface ImportEnv {
  project: Project;
  drafts: Drafts;
  disk: DiskCode;
}

function writeImport({ project, drafts, disk }: ImportEnv, body: Record<string, unknown>): void {
  const offer = writeImportHandoff(project, drafts, disk, parseHandoffRequest(body), requireLlmOn(project.root));
  console.log(`Wrote ${offer.folder}/ for ${offer.task}, template ${offer.template}, about ${offer.estTokens} tokens.`);
  if (offer.told) for (const line of [offer.told.text, ...offer.told.notSent]) console.log(terminalLine(line));
  if (offer.split) console.log(terminalLine(`One prompt leaves something out for its size: ${offer.split.reason}.`));
  if (body.chat) console.log(`Paste ${offer.folder}/prompt.md into the chat app and save its whole reply as ${offer.folder}/result.json, then run this script with "check".`);
  else console.log(`Give the agent this line, then run this script with "check": ${offer.instruction}`);
}

const suggested = (v: InterviewSuggestion["value"]): string => (v === undefined ? "(the choice itself)" : typeof v === "string" ? v : Array.isArray(v) ? keyCodeListText(v) : `tick ${v.tick}`);

/** The texts a card is filled with, as a person would see them: `name: Card Vault; technology: Redis`. */
const filledWith = (fields: readonly { key: string; kind: string; value?: unknown }[]): string =>
  fields.flatMap((f) => (typeof f.value === "string" && f.value ? [`${f.key}: ${f.value}`] : [])).join("; ");

function checkImportReply({ project, drafts, disk }: ImportEnv, asked: unknown): void {
  const stored = readRequest(project.root);
  if (stored && !CARD_TASKS.includes(stored.task)) fail(`The last import prompt is for ${stored.task}, whose answer adds nothing to the questions of the guided import.`);
  if (stored && asked !== undefined && asked !== stored.task) fail(`The last import prompt is for ${stored.task}, not for ${String(asked)}.`);
  // A chat app's reply can stand in prose and in a fence: it is read as the page reads what a person pastes.
  let text: string | undefined;
  if (stored?.chat) {
    const reply = readHandoffResult(project.root);
    const pasted = reply && checkPaste(reply.raw, pasteExpected(stored));
    if (pasted && !pasted.ok) fail(pasted.message);
    for (const note of pasted?.notes ?? []) console.log(terminalLine(note));
    text = pasted?.json;
  }
  const { task, request, result } = checkHandoffResult(project, drafts, disk, text);
  if (!result.ok) throw new BmoInvalid(result.errors, result.pasteBack);
  if (result.output !== "import-file" || (task !== "import-level" && task !== "suggest-labels")) fail(`Unexpected answer kind: ${result.output}.`);
  const made = keepForCards(
    { project, drafts, disk },
    {
      task,
      ...(request.level ? { level: request.level } : {}),
      ...(request.container ? { container: request.container } : {}),
      by: gitUserName(project.dir),
      template: readManifest(project.root)?.template ?? "",
      backend: "handoff",
      model: null,
    },
    result.file,
    result.warnings,
    { values: [], complete: true },
  );
  if (!made.stored) fail(made.reason);
  console.log(`BMO · handoff · ${made.section} · ${made.text}`);

  const { plan, bmo, made: all } = loadInterview(project, drafts);
  const mine = all?.get(made.section)?.cards ?? new Set<string>();
  const cards: InterviewCard[] = (plan?.sections ?? []).flatMap((s) => s.cards);
  const row = (...parts: string[]) => console.log(terminalLine(parts.join(" | ")));
  for (const s of bmo?.suggestions ?? []) if (mine.has(s.card)) row(s.card, [s.choice, s.field].filter(Boolean).join("."), `${suggested(s.value)}${s.unsure ? " (not sure)" : ""}`);
  for (const c of cards)
    if (mine.has(c.id) && c.basis === "bmo") row(c.id, `${c.question}${c.why.startsWith("BMO is not sure") ? " (not sure)" : ""}`, filledWith([...c.fields, ...(c.choices[0]?.fields ?? [])]));
  for (const c of cards) if (c.via === "checklist" && c.state === "open") row(c.id, "question", c.question);
  for (const n of bmo?.notes ?? []) if (n.section === made.section || n.section === "") console.log(terminalLine(`note: ${n.text}`));
  for (const w of made.warnings) console.log(terminalLine(`left out or changed: ${w.pointer ? `${w.pointer}: ` : ""}${w.message}`));
}

// ------------------------------------------------------------------ the text tasks

async function main(): Promise<void> {
  const { mode, dir, body } = parseArgs(process.argv.slice(2));
  const project = new Project(dir, null);
  const drafts = new Drafts(project);
  const disk = diskCodeOf(project);
  if (body.task === undefined || CARD_TASKS.includes(body.task)) return mode === "write" ? writeImport({ project, drafts, disk }, body) : checkImportReply({ project, drafts, disk }, body.task);
  // The model on disk, as the routes build it for X-DP-Model: main (src/server/routes/bmo.ts, `env`). With --local-file, the
  // picked file is read as the server reads it where dp runs on this computer and the request comes from it.
  const env: BmoEnv = {
    project,
    drafts,
    disk,
    view: { src: project, ref: "main", code: disk },
    ...(body.localFile !== undefined ? { readLocal: (stored: string) => readPickedFile(stored) } : {}),
  };
  const settings = readSettings(project.root);
  const selectors = parseSelectors(body);
  const options = planOptionsOf(settings, { handoff: true });
  // As the routes plan it: a new prompt gets the code a search finds for it, and a reply is read against what was found then.
  const plan = mode === "write" ? await planWithSearch(env, selectors, options, { save: true }) : await planWritten(env, selectors, options);
  const template = templateRef(plan.template);
  if (plan.task.output !== "text") fail(`The gate is for text tasks; ${plan.task.id} answers with ${plan.task.output}.`);

  if (mode === "write") {
    const built = preview(plan.task, plan.inputs, plan.context);
    const tooLarge = sizeRefusal(plan.task, built.estTokens, plan.context);
    if (tooLarge) fail(tooLarge.message);
    writeBmoHandoff(project.root, plan.task, built, { template, found: plan.found, digests: plan.digests });
    console.log(`Wrote ${bmoHandoffDir(project.root)} (${BMO_HANDOFF_FOLDER}/) for ${plan.task.id}, template ${template}.`);
    if (plan.search) console.log(terminalLine(searchText(plan.search)));
    const lf = plan.localFile;
    if (lf) console.log(`Read ${lf.name} from this computer for this run: ${lf.bytes} bytes, ${lf.redactions} value${lf.redactions === 1 ? "" : "s"} masked.`);
    console.log(`Give ${BMO_HANDOFF_FOLDER}/prompt.md to the agent ("Read this file and follow it"), then run this script with "check".`);
    return;
  }

  const backend = handoffBackendAt(bmoHandoffDir(project.root), BMO_HANDOFF_FOLDER);
  const dest = destinationOf(settings, backend);
  const pv = previewOf(plan, settings, dest);
  const result = await runBmo(
    { env, settings, backend, dest, dpDir: path.join(project.root, ".dp"), who: null, onSummary: (made) => keepSummary(project, made, { by: gitUserName(project.dir) ?? null }) },
    plan,
    pv.hash,
  );
  if (result.output !== "text") fail(`Unexpected answer kind: ${result.output}.`);
  const a = result.answer;
  // DP_GATE_JSON=<file>: also write the whole run result, so the answer can be checked in the UI as it came back.
  if (process.env.DP_GATE_JSON) fs.writeFileSync(process.env.DP_GATE_JSON, JSON.stringify(result, null, 2) + "\n");
  console.log(`BMO · handoff · ${citedCountText(a.counts)} · not checked by a person`);
  console.log(`template ${a.template}; ${a.counts.partly} partly cited, ${a.counts.general} general, ${a.counts.heldBack} held back`);
  console.log("");
  for (const s of a.shown) printStatement(s);
  if (a.heldBack.length) {
    console.log("");
    console.log(`${a.heldBack.length} claim${a.heldBack.length === 1 ? "" : "s"} without a valid citation:`);
    for (const s of a.heldBack) printStatement(s);
  }
  if (a.unknowns.length) {
    console.log("");
    console.log("BMO asks:");
    for (const u of a.unknowns) console.log(`- ${u}`);
  }
  if (result.summary) console.log(`\nThe summary: ${result.summary.text}\n${result.summary.notKept ?? SUMMARY_KEPT}`);
  // propose-key-code: the rows dp made from the verified file cites (a person pins them one by one; nothing is saved here).
  if (result.proposals) {
    const row = (p: KeyCodeProposal) =>
      `- ${p.entry.path}${p.entry.name ? `: ${p.entry.name}${p.entry.line ? ` (line ${p.entry.line})` : ""}` : ""} · ${p.why.slice(0, 120)}${p.problem ? ` · ${p.problem}` : ""}`;
    const ok = result.proposals.filter((p) => p.verified);
    const no = result.proposals.filter((p) => !p.verified);
    console.log("");
    console.log(`Key code proposals: ${ok.length} verified, ${no.length} not verified`);
    for (const p of ok) console.log(row(p));
    if (no.length) console.log("Not verified (cannot be pinned):");
    for (const p of no) console.log(row(p));
  }
  // The reviews: a row for each thing that was asked about (nothing is saved).
  if (result.review) {
    console.log("");
    for (const r of result.review.rows) {
      const word = r.verdict === null ? "no answer" : bmoVerdictLabel(r.verdict);
      console.log(
        terminalLine(`- ${entryKey(r.from)} · ${word}${r.problem ? ` (${r.problem})` : ""}${r.status ? ` · ${r.status}?` : ""} · dp: ${r.dp.state}${r.disagreement ? ` · ${r.disagreement}` : ""}`),
      );
    }
  }
  for (const r of result.ratings?.rows ?? []) console.log(terminalLine(`- ${r.name} · current ${r.current ?? "none"}, needed ${r.needed ?? "none"}${r.problem ? ` (${r.problem})` : ""}`));
  for (const x of (result.review ?? result.ratings)?.ignored ?? []) console.log(terminalLine(`Left out: ${x}`));
  // A round of a talk: BMO's questions to the person, as the page numbers them (nothing is saved, and none can be answered here).
  if (result.asked) {
    const { questions, heldBack } = result.asked;
    console.log("");
    console.log(`Questions: ${questions.length}`);
    for (const q of questions) printQuestion(q);
    if (heldBack.length) console.log("Held back:");
    for (const q of heldBack) printQuestion(q);
    for (const line of talkLeftOut(result.asked)) console.log(line);
  }
  // resolve-imports: the rows dp checked (shown only; nothing is saved and no line is drawn).
  if (result.imports) {
    const row = (r: ImportChoice) => `- ${r.file}:${r.line} imports "${r.spec}"${r.target ? ` -> ${r.target}` : ""} · ${r.why.slice(0, 120)}${r.problem ? ` · ${r.problem}` : ""}`;
    const ok = result.imports.filter((r) => r.verified);
    const no = result.imports.filter((r) => !r.verified);
    console.log("");
    console.log(`Imports: ${ok.length} verified, ${no.length} not verified`);
    for (const r of ok) console.log(terminalLine(row(r)));
    if (no.length) console.log("Not verified:");
    for (const r of no) console.log(terminalLine(row(r)));
  }
}

main().catch((e: unknown) => {
  if (e instanceof BmoInvalid) {
    console.error(e.message);
    for (const x of e.errors) console.error(`- ${x.pointer ? `${x.pointer}: ` : ""}${x.message}`);
    console.error(`\nTo ask again, give BMO this:\n${e.pasteBack}`);
    process.exit(1);
  }
  if (e instanceof BmoError || e instanceof ModelError || e instanceof NotFound) fail(e.message);
  throw e;
});
