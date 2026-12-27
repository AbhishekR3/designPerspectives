/** What a person with a "Cannot see" list gets is what everybody would get of a project that never had the hidden parts: compared with one they were deleted from, and before and after a change of hidden parts alone (Wave 19, SEC-04). */

import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { deleteDecision, updateDecision } from "../../src/core/decisions.js";
import { deleteFlow, listFlows, updateFlow } from "../../src/core/flows.js";
import { buildIndex, deleteElement, getProps, updateRelationship } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { deleteSticky } from "../../src/core/stickies.js";
import { elementsCsv } from "../../src/shared/elementsCsv.js";
import type { AppState } from "../../src/shared/types.js";
import { ok, type Client } from "./helpers.js";
import { copyOf, keptDir, leakProject, READS, seenNames, serve, signIn, walk, WORD, write, type LeakIds, type Said } from "./visibilityLeakFixture.js";

const made = keptDir();
const start = path.join(made.dir, "start");
let ids: LeakIds;

beforeAll(async () => {
  fs.mkdirSync(start);
  ids = await leakProject(start);
}, 60_000);
afterAll(() => made.drop());

/** The answer without the clock and the number of the last change. */
const still = (text: string): string => text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "time").replace(/"version":"[^"]*"/, "");

it("a change of hidden parts alone changes no answer to a person who does not see them", async () => {
  const dir = copyOf(start, path.join(made.dir, "changed"));
  const { arch, nina } = await signIn(dir, ids);
  const names = { ...seenNames(ids), element: ["shop", "api", "payments"], line: ["page--orders"], words: ["vault", "take"] };
  const hers = `draft:${ids.drafts.hers}`;
  // The whole of it in main; the versions without the slow reads that search, or look through the history.
  const quick = Object.keys(READS).filter((key) => !["GET /api/backtrack", "GET /api/context", "GET /api/find", "GET /api/bmo/command", "POST /api/bmo/preview"].includes(key));
  const look = async (): Promise<Said[]> => [
    ...(await walk(nina, names)),
    ...(await walk(
      nina,
      names,
      [
        ["main", "ref:v1"],
        [hers, "main"],
        [hers, "base"],
        [`draft:${ids.drafts.plain}`, "main"],
        ["ref:HEAD", "main"],
      ],
      quick,
    )),
  ];

  const before = await look();
  const seenBefore = still((await arch.get("/api/state")).text);

  await ok(
    arch.patch("/api/elements/zqxvaultid", {
      name: "ZQXother",
      description: "ZQXother",
      technology: ["ZQXothertech"],
      cost: [{ item: "ZQXmore", monthly: 9 }],
      characteristics: [{ name: "Scalability", rating: 1, target: 5 }],
      data: [],
    }),
  );
  await ok(arch.post("/api/elements", { kind: "component", name: "ZQXnew", parentId: "zqxvaultid" }));
  await ok(arch.post("/api/elements", { kind: "container", name: "ZQXnewbox", parentId: "zqxledgerid" }));
  await ok(arch.post("/api/relationships", { sourceId: "zqxbooksid", destinationId: "zqxvaultid", description: "ZQXnewline" }));
  await ok(arch.patch("/api/relationships/payments--zqxkeysid", { description: "ZQXrenamed", stages: [], endpoints: [] }));
  await ok(arch.post("/api/decisions", { title: "ZQXnewdecision", affects: ["zqxvaultid"], status: "accepted" }));
  await ok(arch.post("/api/findings/acknowledge", { finding: ids.findings.closed[1], reason: "ZQXno" }));
  await ok(arch.post("/api/checklist", { kind: "question", text: "ZQXquestion", target: { type: "element", id: "zqxkeysid" } }));
  await ok(arch.post("/api/reviews", { scope: { type: "element", id: "zqxledgerid" }, list: true }));
  await ok(arch.post("/api/diagrams/containers-shop/stickies", { text: "ZQXsecondsticky", x: 1, y: 1, on: "zqxvaultid" }));
  await ok(arch.put("/api/diagrams/containers-shop/positions", { positions: { zqxvaultid: { x: 900, y: 900 } } }));
  await ok(arch.put("/api/styles/zqxvaultid", { fill: "#112233" }));
  await ok(arch.put("/api/flows/flow-zqxflowtitle", { title: "ZQXothertitle", description: "ZQXotherwords" }));
  const { hash } = await ok(arch.upload("ZQXmorefile", "zqxmore.txt"));
  await ok(arch.post("/api/elements/zqxkeysid/attachments", { add: [{ hash, name: "zqxmore.txt" }] }));
  await ok(arch.at(`draft:${ids.drafts.before}`).patch("/api/elements/zqxlateid", { description: "ZQXmoredraftwords" }));
  write(dir, { "src/zqxvault/zqxthird.ts": "export const zqxThird = 1;\n" });
  await ok(arch.delete("/api/elements/zqxpagesid"));

  expect(still((await arch.get("/api/state")).text)).not.toBe(seenBefore);
  const after = await look();
  const other = before.flatMap((s, n) => {
    const [was, now] = [still(s.text), still(after[n]!.text)];
    if (s.status === after[n]!.status && was === now) return [];
    let at = 0;
    while (was[at] === now[at] && at < was.length) at++;
    return [`${s.ask.method} ${s.ask.url} [${s.at}]: ...${was.slice(Math.max(0, at - 80), at + 120)}... is now ...${now.slice(Math.max(0, at - 80), at + 120)}...`];
  });
  expect(other).toEqual([]);
  expect(before.length).toBeGreaterThan(300);
}, 90_000);

// ------------------------------------------------------------------ really deleted

/** The project with the hidden parts taken out of its model, as somebody who sees them would: with the notes that are stuck to them, which would come free with their words. */
function withoutHidden(dir: string): void {
  new Project(dir).edit((ws, _sc, decisions) => {
    deleteSticky(ws, "containers-shop", ids.stickies.closed);
    for (const f of listFlows(ws)) {
      const steps = f.steps.filter((st) => !WORD.test(st.relationshipId));
      if (WORD.test(f.key)) deleteFlow(ws, f.key);
      else if (steps.length < f.steps.length) updateFlow(ws, f.key, { steps: steps.map(({ relationshipId, description, example, format }) => ({ relationshipId, description, example, format })) });
    }
    const idx = buildIndex(ws);
    for (const [id] of idx.relationships) {
      const stages = JSON.parse(getProps(idx.rel(id))["dp.stages"] ?? "[]") as { elementId?: string }[];
      if (!WORD.test(id) && stages.some((st) => WORD.test(st.elementId ?? "")))
        updateRelationship(ws, id, { stages: stages.map(({ elementId, ...st }) => (WORD.test(elementId ?? "") ? st : { ...st, elementId })) });
    }
    for (const id of ["zqxvaultid", "zqxlateid", "zqxledgerid"]) deleteElement(ws, id);
    updateDecision(decisions, "0004", { supersedes: [], links: [{ kind: "code", title: "The other code", target: "src/api/payments/pay.ts" }] });
    updateDecision(decisions, "0002", { supersedes: [] });
    for (const id of ["0002", "0003"]) deleteDecision(decisions, id);
  });
}

it("the model as they see it is the model of a project from which the hidden parts were deleted", async () => {
  const [dir, whole] = [copyOf(start, path.join(made.dir, "deleted")), copyOf(start, path.join(made.dir, "whole"))];
  // Comments are not of the model. One about a part that is gone is there for everybody, with the ID it was about; for them it has a sentence there.
  for (const d of [dir, whole]) fs.rmSync(path.join(d, "architecture/comments"), { recursive: true });
  withoutHidden(dir);
  const [real, less] = [await serve(whole).as("nina"), await serve(dir).as("fred")];
  const other: string[] = [];
  const compare = (what: string, a: unknown, b: unknown): void => {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b) && (!Array.isArray(a) || a.length === (b as unknown[]).length))
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) compare(`${what}.${k}`, (a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]);
    else other.push(`${what}: ${JSON.stringify(a)?.slice(0, 200)} / ${JSON.stringify(b)?.slice(0, 200)}`);
  };
  const [a, b] = [await ok(real.get("/api/state")), await ok(less.get("/api/state"))];
  // Who asks, what they may do, where the folder is, the number of the last change, the marks, who else sees what (told to who sees all); and the drafts and the undo steps, which are not of the model.
  const beside = ["me", "permissions", "can", "root", "codeRoot", "version", "partial", "audience", "drafts", "canUndo", "canRedo"];
  expect([a.audience, b.audience]).toEqual([undefined, expect.objectContaining({ hidden: {} })]);
  for (const k of Object.keys({ ...a, ...b })) if (!beside.includes(k)) compare(`state.${k}`, a[k], b[k]);
  const read = async (url: string, version: [string, string?] = ["main"]): Promise<void> => {
    const get = async (c: Client): Promise<unknown> => {
      const r = await c.at(...version).get(url);
      return { status: r.status, body: /json/.test(r.headers.get("content-type") ?? "") ? r.json() : r.text };
    };
    compare(`${url} [${version.join(" against ")}]`, await get(real), await get(less));
  };
  const keys = (a as AppState).diagrams.map((d) => d.key);
  expect(keys.length).toBeGreaterThan(8);
  for (const key of [...keys, "flow-buy", "code-orders", "connector-page--orders"]) await read(`/api/diagrams/${encodeURIComponent(key)}`);
  for (const url of ["/api/metrics", "/api/characteristics", "/api/notes", "/api/decisions", "/api/decisions/compliance", "/api/catalog/usage", "/api/bmo/command?line=notes"]) await read(url);
  for (const id of ["0001", "0004", "0005"]) await read(`/api/decisions/${id}/markdown`);
  compare("the CSV", elementsCsv(a.elements, a.tagGroups), elementsCsv(b.elements, b.tagGroups));
  // Only the mark that it is of what they see, which is there whether or not anything is left out.
  expect(other).toEqual(["/api/catalog/usage [main].body.partial: true / undefined"]);
});
