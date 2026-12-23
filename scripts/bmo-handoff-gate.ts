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
 * --local-file (Wave 16b): the `localFile` selector, a file on this computer that a local attachment of the scope names,
 * read for this one run as the server reads it where dp runs on this computer (packAttachments.ts `readPickedFile`).
 *
 * `write` prints the folder and the template; give `prompt.md` to the agent ("Read this file and follow it").
 * `check` rebuilds the same prompt (a changed model or code makes the handoff refuse the result), then prints the
 * label, every statement with its status and where its cites lead, the held-back claims with the reasons, and
 * BMO's questions back; for propose-key-code and resolve-imports also the verified and not verified rows. It never calls a network and never changes the BMO settings; `check` writes one run record
 * to `<projectDir>/.dp/bmo/runs/` like any run.
 */

import fs from "node:fs";
import path from "node:path";
import { BmoError } from "../src/assistant/backend.js";
import { citeMark, citedCountText } from "../src/assistant/citations.js";
import { readPickedFile } from "../src/assistant/packAttachments.js";
import { BMO_HANDOFF_FOLDER, templateRef } from "../src/assistant/prompts.js";
import { bmoHandoffDir, handoffBackendAt, writeBmoHandoff } from "../src/assistant/handoffBackend.js";
import { BmoInvalid, destinationOf, parseSelectors, planOptionsOf, planTask, previewOf, runBmo, type BmoEnv } from "../src/assistant/runTask.js";
import { readSettings } from "../src/assistant/settings.js";
import { preview, sizeRefusal } from "../src/assistant/tasks.js";
import { DiskCode } from "../src/core/codeFiles.js";
import { Drafts } from "../src/core/drafts.js";
import { ModelError } from "../src/core/modelEdits.js";
import { NotFound, Project } from "../src/core/project.js";
import { terminalLine } from "../src/core/util.js";
import type { BmoCheckedCite, BmoStatement, ImportChoice, KeyCodeProposal } from "../src/shared/types.js";

const USAGE = "usage: npx tsx scripts/bmo-handoff-gate.ts write|check <projectDir> <task> [--element ID | --relationship ID | --diagram KEY] [--lens L] [--question TEXT] [--local-file PATH]";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function parseArgs(argv: string[]): { mode: "write" | "check"; dir: string; body: Record<string, unknown> } {
  const [mode, dir, task, ...rest] = argv;
  if ((mode !== "write" && mode !== "check") || !dir || !task) fail(USAGE);
  const body: Record<string, unknown> = { task };
  const flags: Record<string, string> = { "--element": "element", "--relationship": "relationship", "--diagram": "diagram", "--lens": "lens", "--question": "text", "--local-file": "localFile" };
  for (let i = 0; i < rest.length; i += 2) {
    const key = flags[rest[i]!];
    const value = rest[i + 1];
    if (!key || value === undefined) fail(USAGE);
    // ask refers to objects through "refs" (it refuses "element" and "relationship").
    if (task === "ask" && (key === "element" || key === "relationship")) body.refs = [...((body.refs as string[] | undefined) ?? []), value];
    else body[key] = value;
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

async function main(): Promise<void> {
  const { mode, dir, body } = parseArgs(process.argv.slice(2));
  const project = new Project(dir, null);
  const drafts = new Drafts(project);
  const disk = new DiskCode(project.codeRoot);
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
  const plan = planTask(env, selectors, planOptionsOf(settings, { handoff: true }));
  const template = templateRef(plan.template);
  if (plan.task.output !== "text") fail(`The gate is for text tasks; ${plan.task.id} answers with ${plan.task.output}.`);

  if (mode === "write") {
    const built = preview(plan.task, plan.inputs, plan.context);
    const tooLarge = sizeRefusal(plan.task, built.estTokens, plan.context);
    if (tooLarge) fail(tooLarge.message);
    writeBmoHandoff(project.root, plan.task, built, { template });
    console.log(`Wrote ${bmoHandoffDir(project.root)} (${BMO_HANDOFF_FOLDER}/) for ${plan.task.id}, template ${template}.`);
    const lf = plan.localFile;
    if (lf) console.log(`Read ${lf.name} from this computer for this run: ${lf.bytes} bytes, ${lf.redactions} value${lf.redactions === 1 ? "" : "s"} masked.`);
    console.log(`Give ${BMO_HANDOFF_FOLDER}/prompt.md to the agent ("Read this file and follow it"), then run this script with "check".`);
    return;
  }

  const backend = handoffBackendAt(bmoHandoffDir(project.root), BMO_HANDOFF_FOLDER);
  const dest = destinationOf(settings, backend);
  const pv = previewOf(plan, settings, dest);
  const result = await runBmo({ env, settings, backend, dest, dpDir: path.join(project.root, ".dp"), who: null }, plan, pv.hash);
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
