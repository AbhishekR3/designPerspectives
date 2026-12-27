/** Fixtures of the tests of digests in BMO's prompts (COD-13): the shop of digestFixture.ts with lines between its parts, a request previewed as the routes plan it, and what the digests block of a prompt says. */

import { planWithSearch } from "../../src/assistant/retrieval/forPrompt.js";
import { parseSelectors, planOptionsOf, previewOf, type BmoEnv } from "../../src/assistant/runTask.js";
import { defaultSettings } from "../../src/assistant/settings.js";
import { preview as promptOf } from "../../src/assistant/tasks.js";
import * as ops from "../../src/core/modelEdits.js";
import type { Project } from "../../src/core/project.js";
import type { BmoCitedAnswer, BmoPreview } from "../../src/shared/types.js";
import { blocks } from "./bmoReviewFixture.js";
import { DEST } from "./bmoSearchFixture.js";
import { build, shop, type Setup } from "./digestFixture.js";

const LINES: [string, string][] = [
  ["web", "orders"],
  ["orders", "kit"],
  ["orders", "billing"],
  ["orders", "billing"],
];
/** The shop with lines between its parts, which one of them, and a tag that a role may not see. */
export function place(o: Setup = {}): Project {
  const project = shop(o);
  project.edit((ws, sc) => {
    LINES.forEach(([sourceId, destinationId], n) => ops.createRelationship(ws, { sourceId, destinationId, description: `Line ${n}` }));
    sc.tagGroups.push({ name: "Access", values: [{ name: "Secret", color: "#aabbcc" }] });
    ops.updateElement(ws, sc, "kit", { tags: { Access: "Secret" } });
  });
  return project;
}
export async function placed(o: Setup = {}): Promise<Project> {
  const project = place(o);
  await build(project);
  return project;
}

export const EXPLAIN = { task: "explain", element: "orders", lens: "architect" };
export const ASK = { task: "ask", text: "What does an order need?", lens: "architect" };
export const S = defaultSettings();
/** What the preview of a request says, planned as the routes plan it. */
export async function preview(env: BmoEnv, body: object, settings = S): Promise<BmoPreview> {
  return previewOf(await planWithSearch(env, parseSelectors({ ...body }), planOptionsOf(settings)), settings, DEST);
}
export const block = (pv: Pick<BmoPreview, "user">): string => blocks(pv.user).digests ?? "";
/** The IDs of the parts whose digests a prompt has, in order. */
export const partsIn = (pv: Pick<BmoPreview, "user">): string[] => [...block(pv).matchAll(/^### The digest of the .*\(`([^`]+)`\), /gm)].map((m) => m[1]!);
/** One digest of a prompt: its title and its lines. */
export const digestOf = (pv: Pick<BmoPreview, "user">, id: string): string =>
  block(pv)
    .split(/^(?=### )/m)
    .find((s) => s.startsWith("### The digest") && s.includes(`(\`${id}\`), `)) ?? "";
/** The IDs of the lines of a digest that can be cited. */
export const citable = (text: string): string[] => text.split("\n").flatMap((l) => /^- (digest:\S+) \| /.exec(l)?.[1] ?? []);

/** The answer `raw` to a request, checked as a run checks it. */
export async function checked(env: BmoEnv, body: object, raw: string): Promise<BmoCitedAnswer> {
  const plan = await planWithSearch(env, parseSelectors({ ...body }), planOptionsOf(S));
  const out = plan.task.validate(raw, plan.context, plan.inputs, promptOf(plan.task, plan.inputs, plan.context));
  if (!out.ok || out.output !== "text") throw new Error("not a text answer");
  return out.answer;
}
