/** BMO's reviews in tests (Wave 11): a version of a project as a run sees it, the prompt of a request and a run with a canned answer. */

import fs from "node:fs";
import path from "node:path";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { parseSelectors, planTask, previewOf, runBmo, type BmoEnv, type PlanOptions } from "../../src/assistant/runTask.js";
import { defaultSettings } from "../../src/assistant/settings.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import type { BmoCite } from "../../src/shared/types.js";
import { client, demoDir, ok, type Client } from "./helpers.js";

export const DEST = { provider: "fake", model: null, host: null };
export const SYSTEM = "internet-banking-system";
export const CONTAINERS = `containers-${SYSTEM}`;
export const API = "api-application";

/** The demo with its checklist item and reference notes. */
export const demo = (): string => demoDir({ withSampleRecords: true });

export function env(dir = demo(), draft?: string): BmoEnv {
  const project = new Project(dir);
  const disk = new DiskCode(project.codeRoot);
  const drafts = new Drafts(project, null);
  const view = draft ? { src: drafts.get(draft), ref: `draft:${draft}`, code: drafts.code(draft) } : { src: project, ref: "main", code: disk };
  return { project, drafts, disk, view, comments: new CommentStore(commentsPath(dir)).list() };
}

export function shown(e: BmoEnv, body: Record<string, unknown>, opts: PlanOptions = {}) {
  const plan = planTask(e, parseSelectors(body), opts);
  return { plan, pv: previewOf(plan, defaultSettings(), DEST) };
}

export async function run(e: BmoEnv, body: Record<string, unknown>, answer: string) {
  const { plan, pv } = shown(e, body);
  const dpDir = path.join(e.project.root, ".dp");
  fs.mkdirSync(dpDir, { recursive: true });
  const backend = fakeBackend({ [String(body.task)]: answer });
  const result = await runBmo({ env: e, settings: defaultSettings(), backend, dest: DEST, dpDir, who: null }, plan, pv.hash);
  if (result.output !== "text") throw new Error("not a text answer");
  return { plan, pv, result, request: backend.calls[0]! };
}

export const cite = (ref: string, kind: BmoCite["kind"] = "model"): BmoCite => ({ kind, ref });
export const because = (text: string, ...refs: string[]) => ({ text, cites: refs.map((r) => cite(r)) });

/** What stands outside every data block of a prompt: nothing a person or the repository wrote may be there. */
export const outsideBlocks = (user: string): string => user.replace(/<<<DATA name="[^"]*" fence="([0-9a-f]+)">>>[\s\S]*?<<<END DATA fence="\1">>>/g, "[block]");

/** The data blocks of a prompt by name. */
export function blocks(user: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of user.matchAll(/<<<DATA name="([^"]*)" fence="([0-9a-f]+)">>>\n?([\s\S]*?)<<<END DATA fence="\2">>>/g)) out[m[1]!] = (out[m[1]!] ?? "") + m[3]!;
  return out;
}

/** Add an accepted decision over the API; its number. */
export async function accepted(c: Client, input: Record<string, unknown>): Promise<string> {
  const { id } = await ok(c.post("/api/decisions", { title: "A decision", context: "Some context.", decision: "We do it so.", ...input }));
  await ok(c.put(`/api/decisions/${id}`, { status: "accepted" }));
  return id as string;
}

/** A reference note of the project, pre-selected for review; its slug. */
export async function addNote(c: Client, slug: string, input: Record<string, unknown> = {}): Promise<string> {
  await ok(c.post("/api/reference", { slug, title: slug, kind: "anti-pattern", summary: "A thing that goes wrong.", signs: "It shows.", check: true, ...input }));
  return slug;
}

export const api = (dir: string): Client => client(dir);
