/**
 * The process that makes an export for the page (PRO-18, Wave 38b), so that dp goes on answering meanwhile. exportRun.ts starts it, with one
 * request as JSON on standard input, and it prints one answer as JSON. It is no command of dp: nothing else starts it, and no person reads
 * what it prints.
 *
 * It makes the page with the code of `dp export html --single-file` (`exportHtml`) and writes it into the private folder it was given.
 */

import fs from "node:fs";
import path from "node:path";
import { text } from "node:stream/consumers";
import { GitError } from "../core/git.js";
import { NotFound } from "../core/project.js";
import { UnreadableFile } from "../core/workspace.js";
import { ExportRefused, exportHtml } from "./exportHtml.js";
import { factsOf } from "./exportReport.js";
import { PAGE_FILE, whyNoRoom, type ExportAnswer, type ExportRequest, type NotMadeWhy } from "./exportRun.js";

function whyNot(e: unknown): NotMadeWhy {
  if (e instanceof ExportRefused) return e.why;
  if (e instanceof NotFound) return "no-model";
  if (e instanceof GitError) return "version";
  if (e instanceof UnreadableFile) return "model-broken";
  return whyNoRoom(e) ?? "other";
}

async function make({ dir, parent, ...ask }: ExportRequest): Promise<ExportAnswer> {
  const page = path.join(dir, PAGE_FILE);
  try {
    const { report, single } = await exportHtml({ ...ask, out: page, singleFile: true });
    fs.writeFileSync(page, single!.page, { flag: "wx", mode: 0o600 });
    return { ok: true, facts: factsOf(report) };
  } catch (e) {
    return { ok: false, why: whyNot(e), detail: e instanceof Error ? (e.stack ?? e.message) : String(e) };
  } finally {
    // dp was killed in a way that it could not clear up after: then nobody else takes this folder away.
    if (process.ppid !== parent) fs.rmSync(dir, { recursive: true, force: true });
  }
}

process.stdout.write(JSON.stringify(await make(JSON.parse(await text(process.stdin)) as ExportRequest)));
