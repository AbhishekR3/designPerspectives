/** Random requests of every route that changes something, by a person with a "Cannot see" list, on visible, hidden and invented parts: the hidden ones stay as they are on disk and no answer names one, and a person with an empty list gets what everybody gets (Wave 19, SEC-04). */

import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SURFACE_FILE, type Surface } from "../../scripts/surface.js";
import { getProps } from "../../src/core/modelEdits.js";
import { STEP_DATA_PROPERTY } from "../../src/core/flows.js";
import { canon, flatten, type Units } from "../../src/core/modelUnits.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { standIn } from "../../src/core/seenDrafts.js";
import { needsWhole } from "../../src/server/readFilters.js";
import { PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import type { Client, Res } from "./helpers.js";
import { modelFiles } from "./visibleFixture.js";
import { copyOf, hiddenNames, inventName, keptDir, leakProject, READS, serve, WORD, type Ask, type LeakIds } from "./visibilityLeakFixture.js";

const made = keptDir();
const start = path.join(made.dir, "start");
let ids: LeakIds;

beforeAll(async () => {
  fs.mkdirSync(start);
  ids = await leakProject(start);
}, 60_000);
afterAll(() => made.drop());

/** Numbers from a seed, the same each time. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What a request can name, of each kind: a name that everybody sees, a hidden one, or one that nothing has. */
type Kind = "element" | "line" | "diagram" | "flow" | "decision" | "draft" | "file" | "hash" | "thread" | "item" | "review" | "sticky" | "finding" | "contract" | "conversation" | "group" | "lens";
interface Pool {
  seen: Record<Kind, string[]>;
  hidden: Record<Kind, string[]>;
}

/** The names there are now: those of the model from the files, the others from the fixture. */
function pool(p: Project): Pool {
  const keys = [...flatten(p.workspace, p.sidecar, p.decisions).keys()];
  const of = (kind: string): string[] => keys.filter((k) => k.startsWith(`${kind}:`)).map((k) => k.slice(kind.length + 1));
  const split = (list: string[]): [string[], string[]] => [list.filter((x) => !WORD.test(x)), list.filter((x) => WORD.test(x))];
  const [el, hel] = split(of("el"));
  const [rel, hrel] = split(of("rel"));
  const flows = p.workspace.views.dynamicViews.map((v) => v.key);
  const [flow, hflow] = split(flows);
  const names = hiddenNames(ids);
  return {
    seen: {
      element: el,
      line: rel,
      diagram: ["landscape", "context-shop", "containers-shop", "components-api", "components-web", "code-orders", "connector-page--orders", ...flow],
      flow,
      decision: p.decisions.map((d) => d.id).filter((id) => !names.decision.includes(id)),
      draft: [ids.drafts.plain, ids.drafts.hers],
      file: ["src/web/page.ts", "src/api/orders/take.ts", "src/api/new.ts", "src/web/search.ts", "src/loose/more.ts"],
      hash: [ids.files.open],
      thread: [ids.threads.open, ids.threads.closed],
      item: [ids.items.open],
      review: [ids.reviews.mixed],
      sticky: [ids.stickies.open],
      finding: ids.findings.open,
      contract: ids.contracts.filter((c) => !c.isHidden).map((c) => c.id),
      conversation: [ids.conversations.nina],
      group: ["Data class"],
      lens: ["architect"],
    },
    hidden: {
      element: hel,
      line: hrel,
      diagram: [...names.diagram.filter((k) => !k.startsWith("flow-")), ...hflow],
      flow: hflow,
      decision: names.decision,
      draft: names.draft,
      file: names.file,
      hash: names.hash,
      thread: [],
      item: [ids.items.closed],
      review: names.review,
      sticky: [ids.stickies.closed],
      finding: ids.findings.closed,
      contract: ids.contracts.filter((c) => c.isHidden).map((c) => c.id),
      conversation: names.conversation,
      group: [],
      lens: [],
    },
  };
}

interface Give {
  /** A name of this kind. */
  one: (kind: Kind) => string;
  some: <T>(list: readonly T[]) => T;
  n: (max: number) => number;
  /** A word that nothing in the project has. */
  word: string;
}

const ask = (method: string, url: string, body?: unknown): Ask => ({ method, url, ...(body === undefined ? {} : { body }) });
const id = encodeURIComponent;

/** A change of an element with a few random fields, some of which name something else. */
const elementPatch = (g: Give): Record<string, unknown> => {
  const fields: Record<string, () => unknown> = {
    name: () => `Name ${g.word}`,
    description: () => `About ${g.word}`,
    technology: () => [g.some(["Go", "React"])],
    owner: () => `Team ${g.word}`,
    notes: () => `Notes ${g.word}`,
    codePaths: () => [g.one("file")],
    keyCode: () => [{ path: g.one("file"), name: "take" }],
    cost: () => [{ item: g.word, monthly: g.n(90) }],
    characteristic: () => ({ name: g.some(["Security", "Scalability"]), rating: 1 + g.n(4) }),
    tags: () => ({ "Data class": g.some(["Open", "Restricted", null]) }),
    data: () => [{ name: g.word, kind: "table" }],
    links: () => [{ label: g.word, url: "https://example.com/x" }],
  };
  return Object.fromEntries([0, 1].map(() => g.some(Object.keys(fields))).map((k) => [k, fields[k]!()]));
};

const linePatch = (g: Give): Record<string, unknown> => {
  const fields: Record<string, () => unknown> = {
    description: () => `Says ${g.word}`,
    technology: () => ["gRPC"],
    notes: () => g.word,
    codePaths: () => [g.one("file")],
    codeFrom: () => g.one("file"),
    codeTo: () => g.one("file"),
    stages: () => [{ name: "One", elementId: g.one("element") }, { name: g.word }],
    example: () => `{"${g.word}": 1}`,
    endpoints: () => [{ method: "GET", path: `/${g.word}` }],
    sourceId: () => g.one("element"),
    destinationId: () => g.one("element"),
    dataAccess: () => [{ asset: "orders", ops: "R" }],
  };
  return Object.fromEntries([0, 1].map(() => g.some(Object.keys(fields))).map((k) => [k, fields[k]!()]));
};
const target = (g: Give): unknown =>
  g.some([
    () => ({ type: "element", id: g.one("element") }),
    () => ({ type: "relationship", id: g.one("line") }),
    () => ({ type: "diagram", id: g.one("diagram") }),
    () => ({ type: "decision", id: g.one("decision") }),
  ])();
/** A thing of a contract to mark as checked, mostly on the relationship that uses it: a hidden one is used by a visible relationship too. */
const checked = (g: Give): unknown => {
  const id = g.one("contract");
  const known = ids.contracts.find((c) => c.id === id || inventName(c.id) === id);
  const line = g.one("line");
  return { relationshipId: known && g.n(4) ? known.line : line, items: [{ id, hash: known?.hash ?? null }] };
};
const files = (g: Give): unknown => g.some([{ add: [{ hash: g.one("hash"), name: "a.txt" }] }, { remove: [g.one("hash")] }]);

/** A list of one to three changes, each about another part of the model. */
const operations = (g: Give): unknown[] =>
  Array.from({ length: 1 + g.n(3) }, (_, i) =>
    g.some([
      { op: "add_element", ref: `$e${i}`, kind: "container", name: `New ${g.word} ${i}`, parent: g.one("element") },
      { op: "add_relationship", from: g.one("element"), to: g.one("element"), description: `${g.word} ${i}` },
      { op: "change", id: g.one("element"), set: { description: g.word } },
      { op: "change", id: g.one("line"), set: { notes: g.word } },
      { op: "remove", id: g.some([g.one("element"), g.one("line")]) },
    ]),
  );

/** A random request of each route that changes something in the project: what a person with every permission of a role can send. */
const WRITES: Record<string, (g: Give) => Ask> = {
  "POST /api/attachments": (g) => ({ method: "UPLOAD", url: `${g.word}.txt`, body: g.some(["ZQXfiletext", "What is open", g.word]) }),
  "DELETE /api/attachments/:hash": (g) => ask("DELETE", `/api/attachments/${g.one("hash")}`),
  "POST /api/attachments/remove-unused": () => ask("POST", "/api/attachments/remove-unused", {}),
  // `rev` 0: the change that makes her talk; once there is one, every other is refused as made on an older one.
  "PATCH /api/bmo/talk": (g) => {
    const round = g.one("element");
    const change = g.some([
      { do: "open", round },
      { do: "add", round },
      { do: "skip", round, skip: true },
      { do: "done", round, done: true },
    ]);
    return ask("PATCH", "/api/bmo/talk", { rev: 0, ...change });
  },
  "POST /api/bmo/run": (g) => ask("POST", "/api/bmo/run", { task: "ask", text: "What is it?", refs: [g.one("element")], hash: "0".repeat(40) }),
  "POST /api/bmo/handoff": (g) => ask("POST", "/api/bmo/handoff", { task: "ask", text: "What is it?", refs: [g.one("element")], hash: "0".repeat(40) }),
  "POST /api/bmo/handoff/result": (g) => ask("POST", "/api/bmo/handoff/result", { task: "ask", text: "What is it?", refs: [g.one("element")], hash: "0".repeat(40) }),
  "DELETE /api/bmo/conversations/:id": (g) => ask("DELETE", `/api/bmo/conversations/${g.one("conversation")}`),
  "PUT /api/characteristics": (g) => ask("PUT", "/api/characteristics", [{ name: "Security" }, { name: g.some(["Scalability", g.word]), description: g.word }]),
  "POST /api/checklist": (g) => ask("POST", "/api/checklist", { kind: "task", text: g.word, target: target(g) }),
  "PATCH /api/checklist/:id": (g) => ask("PATCH", `/api/checklist/${g.one("item")}`, g.some([{ status: "done" }, { answer: g.word }, { target: target(g) }])),
  "DELETE /api/checklist/:id": (g) => ask("DELETE", `/api/checklist/${g.one("item")}`),
  "POST /api/checklist/:id/comment": (g) => ask("POST", `/api/checklist/${g.one("item")}/comment`, { kind: "note", text: g.word, target: target(g) }),
  "POST /api/checklist/:id/follow-up": (g) => ask("POST", `/api/checklist/${g.one("item")}/follow-up`, { text: g.word }),
  "POST /api/checklist/clear": (g) => ask("POST", "/api/checklist/clear", { status: g.some(["done", "skipped"]) }),
  "POST /api/notes": (g) => ask("POST", "/api/notes", { target: target(g), text: g.word }),
  "POST /api/checklist/starters/:id": (g) => ask("POST", `/api/checklist/starters/${g.some(["start", "import"])}`, {}),
  "POST /api/code/file": (g) => ask("POST", "/api/code/file", { path: g.one("file"), content: g.word, ...(g.n(2) ? { mapTo: g.some([g.one("element"), g.one("line")]) } : {}) }),
  "PUT /api/code/file": (g) => ask("PUT", "/api/code/file", { path: g.one("file"), content: g.word }),
  "DELETE /api/code/file": (g) => ask("DELETE", `/api/code/file?path=${id(g.one("file"))}`),
  "POST /api/code/revert": (g) => ask("POST", "/api/code/revert", { path: g.one("file") }),
  "POST /api/comments": (g) =>
    ask("POST", "/api/comments", {
      kind: "note",
      text: g.word,
      target: target(g),
      ...(g.n(2) ? { diagram: g.one("diagram"), position: { x: 1, y: 1 }, anchor: { id: g.one("element"), dx: 1, dy: 1 } } : {}),
    }),
  "PATCH /api/comments/:id": (g) =>
    ask("PATCH", `/api/comments/${g.one("thread")}`, g.some([{ status: "resolved" }, { status: "open" }, { anchor: { id: g.one("element"), dx: 1, dy: 1 }, position: { x: 1, y: 2 } }])),
  "DELETE /api/comments/:id": (g) => ask("DELETE", `/api/comments/${g.one("thread")}`),
  "POST /api/comments/:id/replies": (g) => ask("POST", `/api/comments/${g.one("thread")}/replies`, { text: g.word }),
  "DELETE /api/comments/:id/replies/:rid": (g) => ask("DELETE", `/api/comments/${g.one("thread")}/replies/${ids.threads.reply}`),
  "POST /api/contracts/checked": (g) => ask("POST", "/api/contracts/checked", checked(g)),
  "PUT /api/cost-settings": () => ask("PUT", "/api/cost-settings", { currency: "EUR", bands: [{ name: "All", max: null, color: "#aabbcc" }] }),
  "POST /api/decisions": (g) =>
    ask("POST", "/api/decisions", {
      title: `Decide ${g.word}`,
      status: g.some(["accepted", "proposed"]),
      affects: [g.some([g.one("element"), g.one("line")])],
      ...(g.n(2) ? { supersedes: [g.one("decision")] } : {}),
      ...(g.n(3) ? {} : { links: [{ kind: "code", title: "", target: g.one("file") }] }),
    }),
  "PUT /api/decisions/:id": (g) =>
    ask(
      "PUT",
      `/api/decisions/${g.one("decision")}`,
      g.some([{ context: g.word }, { affects: [g.one("element")] }, { supersedes: [g.one("decision")] }, { links: [{ kind: "code", title: "", target: g.one("file") }] }, { status: "rejected" }]),
    ),
  "PATCH /api/decisions/:id/status": (g) => ask("PATCH", `/api/decisions/${g.one("decision")}/status`, { status: g.some(["accepted", "rejected", "proposed"]) }),
  "DELETE /api/decisions/:id": (g) => ask("DELETE", `/api/decisions/${g.one("decision")}`),
  "POST /api/diagrams/:key/attachments": (g) => ask("POST", `/api/diagrams/${id(g.one("diagram"))}/attachments`, files(g)),
  "PUT /api/diagrams/:key/layout": (g) =>
    ask(
      "PUT",
      `/api/diagrams/${id(g.one("diagram"))}/layout`,
      g.some([
        { lineShape: "curved" },
        { sizes: { [g.one("element")]: { w: 200, h: 100 } } },
        { edges: { [g.one("line")]: { labelT: 0.25 } } },
        { edges: { [g.one("line")]: null } },
        { positions: { [g.one("element")]: { x: 1, y: 2 } } },
        { positions: { [g.one("element")]: null } },
      ]),
    ),
  "PUT /api/diagrams/:key/pin": (g) => ask("PUT", `/api/diagrams/${id(g.one("diagram"))}/pin`, { pinned: g.n(3) > 0 }),
  "PUT /api/diagrams/:key/positions": (g) =>
    ask("PUT", `/api/diagrams/${id(g.one("diagram"))}/positions`, {
      positions: Object.fromEntries([g.one("element"), g.one("element"), g.one("element")].map((x) => [x, { x: g.n(500), y: g.n(500) }])),
      ...(g.n(2) ? { sizes: { [g.one("element")]: { w: 200, h: 100 } } } : {}),
    }),
  "POST /api/diagrams/:key/stickies": (g) =>
    ask("POST", `/api/diagrams/${id(g.one("diagram"))}/stickies`, { text: g.word, x: 1, y: 1, ...(g.n(2) ? { on: g.some([g.one("element"), g.one("line")]) } : {}) }),
  "PATCH /api/diagrams/:key/stickies/:id": (g) =>
    ask(
      "PATCH",
      `/api/diagrams/${g.some(["containers-shop", "components-zqxvaultid"])}/stickies/${g.one("sticky")}`,
      g.some([{ text: g.word }, { x: 4, y: 4 }, { on: g.one("element") }, { on: null }]),
    ),
  "DELETE /api/diagrams/:key/stickies/:id": (g) => ask("DELETE", `/api/diagrams/${g.some(["containers-shop", "components-zqxvaultid"])}/stickies/${g.one("sticky")}`),
  "POST /api/drafts": (g) => ask("POST", "/api/drafts", { title: `Draft ${g.word}`, ...(g.n(2) ? { operations: operations(g) } : {}) }),
  "POST /api/edits": (g) => ask("POST", "/api/edits", { operations: operations(g) }),
  "PATCH /api/drafts/:id": (g) => ask("PATCH", `/api/drafts/${g.one("draft")}`, g.some([{ title: g.word }, { description: g.word }, { branch: g.word }])),
  "DELETE /api/drafts/:id": (g) => ask("DELETE", `/api/drafts/${g.one("draft")}`),
  "POST /api/drafts/:id/apply": (g) => ask("POST", `/api/drafts/${g.one("draft")}/apply`, g.n(2) ? { code: true } : {}),
  "POST /api/drafts/:id/rebase": (g) => ask("POST", `/api/drafts/${g.one("draft")}/rebase`, {}),
  "POST /api/elements": (g) =>
    ask("POST", "/api/elements", {
      kind: g.some(["container", "component", "softwareSystem", "person"]),
      name: `New ${g.word}`,
      ...(g.n(3) ? { parentId: g.one("element") } : {}),
      ...(g.n(3) ? {} : { connectTo: g.one("element") }),
    }),
  "PATCH /api/elements/:id": (g) => ask("PATCH", `/api/elements/${g.one("element")}`, { ...elementPatch(g), ...(g.n(4) ? {} : { name: `Slug ${g.word}`, reslug: true }) }),
  "DELETE /api/elements/:id": (g) => ask("DELETE", `/api/elements/${g.one("element")}`),
  "POST /api/elements/:id/attachments": (g) => ask("POST", `/api/elements/${g.one("element")}/attachments`, files(g)),
  "POST /api/elements/:id/catalog": (g) => ask("POST", `/api/elements/${g.one("element")}/catalog`, { catalogId: g.one("element") }),
  "DELETE /api/elements/:id/catalog": (g) => ask("DELETE", `/api/elements/${g.one("element")}/catalog`),
  "POST /api/elements/:id/catalog/sync": (g) => ask("POST", `/api/elements/${g.one("element")}/catalog/sync`, {}),
  "POST /api/elements/:id/duplicate": (g) => ask("POST", `/api/elements/${g.one("element")}/duplicate`, g.n(2) ? { diagramKey: g.one("diagram"), position: { x: 1, y: 1 } } : {}),
  "POST /api/elements/:id/move": (g) => ask("POST", `/api/elements/${g.one("element")}/move`, { parentId: g.one("element") }),
  "POST /api/elements/delete": (g) => ask("POST", "/api/elements/delete", { ids: [g.one("element"), g.one("element")] }),
  "POST /api/elements/from-catalog": (g) => ask("POST", "/api/elements/from-catalog", { catalogId: g.one("element"), parentId: g.one("element") }),
  "POST /api/elements/update": (g) => ask("POST", "/api/elements/update", { updates: [{ id: g.one("element"), patch: elementPatch(g) }] }),
  "POST /api/findings/acknowledge": (g) => ask("POST", "/api/findings/acknowledge", { finding: g.one("finding"), reason: g.word }),
  "POST /api/findings/clear": (g) => ask("POST", "/api/findings/clear", { finding: g.one("finding") }),
  "POST /api/flows": (g) => ask("POST", "/api/flows", { title: `Flow ${g.word}` }),
  "PUT /api/flows/:key": (g) =>
    ask(
      "PUT",
      `/api/flows/${g.one("flow")}`,
      g.some([
        { title: `Title ${g.word}` },
        { description: g.word },
        { steps: [0, 1, 2].slice(g.n(3)).map(() => ({ relationshipId: g.one("line"), description: g.word, example: `{"${g.word}": 1}` })) },
      ]),
    ),
  "DELETE /api/flows/:key": (g) => ask("DELETE", `/api/flows/${g.one("flow")}`),
  "POST /api/flows/:key/variants": (g) => ask("POST", `/api/flows/${g.one("flow")}/variants`, { label: g.word, group: "Group" }),
  "POST /api/lenses": (g) => ask("POST", "/api/lenses", { name: `Lens ${g.word}`, hiddenTagGroups: ["Data class"] }),
  "PUT /api/lenses/:id": (g) => ask("PUT", `/api/lenses/${g.some(["architect", "nothing"])}`, { name: g.word }),
  "DELETE /api/lenses/:id": (g) => ask("DELETE", `/api/lenses/${g.some(["architect", "nothing"])}`),
  "POST /api/open-local": (g) => ask("POST", "/api/open-local", { path: g.some(["/tmp/zqxlocalfile.txt", "/tmp/nothing.txt"]) }),
  "POST /api/code/open-local": (g) => ask("POST", "/api/code/open-local", { path: g.one("file") }),
  "POST /api/undo": () => ask("POST", "/api/undo", {}),
  "POST /api/redo": () => ask("POST", "/api/redo", {}),
  "POST /api/reference": (g) => ask("POST", "/api/reference", { title: g.word, text: g.word }),
  "PUT /api/reference/:slug": (g) => ask("PUT", "/api/reference/nothing", { title: g.word }),
  "DELETE /api/reference/:slug": () => ask("DELETE", "/api/reference/nothing"),
  "POST /api/reference/:slug/copy-from-hub": () => ask("POST", "/api/reference/nothing/copy-from-hub", {}),
  "POST /api/reference/starters": () => ask("POST", "/api/reference/starters", { slugs: ["nothing"] }),
  "POST /api/relationships": (g) => ask("POST", "/api/relationships", { sourceId: g.one("element"), destinationId: g.one("element"), description: g.word }),
  "PATCH /api/relationships/:id": (g) => ask("PATCH", `/api/relationships/${g.one("line")}`, linePatch(g)),
  "DELETE /api/relationships/:id": (g) => ask("DELETE", `/api/relationships/${g.one("line")}`),
  "POST /api/relationships/:id/attachments": (g) => ask("POST", `/api/relationships/${g.one("line")}/attachments`, files(g)),
  "POST /api/reviews": (g) =>
    ask("POST", "/api/reviews", {
      scope: g.some([{ type: "project" }, { type: "element", id: g.one("element") }]),
      decisions: [g.one("decision")],
      ...(g.n(2) ? { findings: [g.one("finding")] } : {}),
    }),
  "DELETE /api/reviews/:id": (g) => ask("DELETE", `/api/reviews/${g.one("review")}`),
  "PATCH /api/rules-settings": (g) => ask("PATCH", "/api/rules-settings", { presets: { structure: g.n(2) === 1 } }),
  "POST /api/styles": (g) => ask("POST", "/api/styles", { updates: [{ target: g.some([g.one("element"), g.one("line")]), patch: { fill: "#112233" } }] }),
  "PUT /api/styles/:target{.+}": (g) => ask("PUT", `/api/styles/${id(g.some([g.one("element"), g.one("line")]))}`, g.some([{ fill: "#112233" }, null])),
  "POST /api/tag-groups": (g) => ask("POST", "/api/tag-groups", { name: `Group ${g.word}`, values: [{ name: "A", color: "#aabbcc" }] }),
  "PUT /api/tag-groups/:name": (g) =>
    ask("PUT", "/api/tag-groups/Data%20class", { name: g.some(["Data class", g.word]), values: ["Open", "Restricted", g.word].slice(g.n(2)).map((name) => ({ name, color: "#aabbcc" })) }),
  "DELETE /api/tag-groups/:name": () => ask("DELETE", "/api/tag-groups/Data%20class"),
  "PATCH /api/workspace": (g) => ask("PATCH", "/api/workspace", { description: g.word }),
};

/** Routes that are neither read in the walk nor asked here, with the reason. */
const NOT_ASKED: Record<string, string> = {
  "ALL /api/*": "the 404 answer, and in a hub what is passed on",
  "POST /api/login": "says nothing about the project",
  "POST /api/logout": "says nothing about the project",
  "PUT /api/roles": "changing the roles is withheld (visibility-attacks.test.ts)",
  "POST /api/roles/accept": "changing the roles is withheld (visibility-attacks.test.ts)",
  "PUT /api/attachments/open-types": "a permission that is withheld",
  "POST /api/bmo/test": "the settings, which only somebody else changes (visibility-bmo.test.ts)",
  "POST /api/bmo/runtime": "the settings, which only somebody else changes (visibility-bmo.test.ts)",
};
const FOR_THE_HUB = /^(POST|PUT|PATCH|DELETE) \/api\/(hub|people|credentials)(\/|$)|^GET \/api\/hub\//;

it("every route that changes something is asked here, needs the whole project, or is left out with a reason", () => {
  const surface = JSON.parse(fs.readFileSync(SURFACE_FILE, "utf8")) as Surface;
  const routes = [...new Set([...surface.routes, ...surface.hubRoutes].map((r) => `${r.method} ${r.path}`))];
  const known = (key: string): boolean => key in READS || key in WRITES || key in NOT_ASKED || needsWhole(key) || FOR_THE_HUB.test(key);
  expect(routes.filter((key) => !known(key))).toEqual([]);
  expect([...Object.keys(WRITES), ...Object.keys(NOT_ASKED)].filter((key) => !routes.includes(key))).toEqual([]);
});

// ------------------------------------------------------------------ what must stay

const hash = (file: string): string => fs.readFileSync(file).toString("base64");

/** Everything hidden of one version of the model, as it is in the files: the units that are about something hidden, and the hidden pieces inside of what is visible. */
function hiddenParts(p: Project): Map<string, string> {
  const out = new Map<string, string>();
  const units: Units = flatten(p.workspace, p.sidecar, p.decisions);
  for (const [key, u] of units) {
    if (WORD.test(key) || (u.t === "dec" && /ZQX/.test(u.v.title ?? ""))) out.set(key, canon(u));
  }
  // The steps of a visible flow over a hidden line, in their order, with their samples.
  for (const v of p.workspace.views.dynamicViews) {
    if (WORD.test(v.key)) continue;
    const data = JSON.parse(getProps(v)[STEP_DATA_PROPERTY] ?? "{}") as Record<string, unknown>;
    const steps = v.relationships.filter((r) => WORD.test(r.id)).map((r) => [r.id, r.description, data[r.order ?? ""] ?? null]);
    if (steps.length) out.set(`steps of ${v.key}`, canon(steps));
  }
  return out;
}

/** The files beside the model that hold something hidden. */
function hiddenFiles(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const at = path.join(dir, "architecture");
  const keep = [
    path.join("checklist", `${ids.items.closed}.json`),
    ...fs
      .readdirSync(path.join(at, "attachments"))
      .filter((f) => f.startsWith(ids.files.closed))
      .map((f) => path.join("attachments", f)),
    "roles.json",
  ];
  for (const rel of keep) out.set(rel, fs.existsSync(path.join(at, rel)) ? hash(path.join(at, rel)) : "gone");
  for (const draft of [ids.drafts.untags, ids.drafts.before]) {
    // Who changed it last is not hidden.
    const { changed: _changed, ...info } = JSON.parse(fs.readFileSync(path.join(at, "drafts", draft, "draft.json"), "utf-8")) as Record<string, unknown>;
    out.set(`the title of ${draft}`, canon(info));
  }
  const code = path.join(at, "drafts", ids.drafts.before);
  const walk = (folder: string): void => {
    for (const e of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, e.name);
      if (e.isDirectory()) walk(full);
      else if (/zqx/.test(path.relative(code, full))) out.set(path.relative(at, full), hash(full));
    }
  };
  if (fs.existsSync(code)) walk(code);
  return out;
}

const send = (who: Client, a: Ask): Promise<Res> => (a.method === "UPLOAD" ? who.upload(a.body as string, a.url) : who.req(a.method, a.url, a.body));
const KINDS = Object.keys(WRITES);

function giver(next: () => number, p: Pool, word: string, share: { hidden: number; invented: number }): Give {
  const some = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
  return {
    some,
    n: (max) => Math.floor(next() * max),
    word,
    one: (kind) => {
      const at = next();
      if (at < share.hidden && p.hidden[kind].length) return some(p.hidden[kind]);
      if (at < share.hidden + share.invented && p.hidden[kind].length) return inventName(some(p.hidden[kind]));
      return some(p.seen[kind]) ?? "nothing";
    },
  };
}

/** The text without the words that the request sent itself. */
const beyond = (text: string, a: Ask): string =>
  [...new Set(`${decodeURIComponent(a.url)} ${JSON.stringify(a.body ?? "")}`.match(/[\w-]+/g))].filter((x) => WORD.test(x)).reduce((t, x) => t.replaceAll(x, ""), text);

const showAsk = (a: Ask, model: string, r: Res): string => `${a.method} ${a.url} ${JSON.stringify(a.body ?? null)} [${model}] -> ${r.status} ${r.text.slice(0, 300)}`;
const differences = (what: string, was: Map<string, string>, now: Map<string, string>): string[] =>
  [...new Set([...was.keys(), ...now.keys()])].filter((k) => was.get(k) !== now.get(k)).map((k) => `${what} ${k}\n   was ${was.get(k)?.slice(0, 300)}\n   now ${now.get(k)?.slice(0, 300)}`);

describe("random requests", () => {
  it.each([1, 2, 3])(
    "leave every hidden part as it is, and name none (%i)",
    async (seed) => {
      const dir = copyOf(start, path.join(made.dir, `random-${seed}`));
      const next = random(seed);
      const nina = await serve(dir).as("nina");
      const folder = path.join(dir, "architecture");
      const bad: string[] = [];
      let done = 0;
      for (let i = 0; i < 100; i++) {
        const main = new Project(dir);
        const g = giver(next, pool(main), `w${seed}x${i}`, { hidden: 0.15, invented: 0.05 });
        const draft = next() < 0.7 ? null : g.some(fs.readdirSync(path.join(folder, "drafts")).sort());
        const look = (): [Map<string, string>, Map<string, string>, number] => {
          const now = new Project(dir);
          const drafted = draft && fs.existsSync(path.join(folder, "drafts", draft)) ? hiddenParts(new Drafts(now).get(draft)) : null;
          return [new Map([...hiddenParts(now), ...[...(drafted ?? [])].map(([k, v]): [string, string] => [`draft ${k}`, v])]), hiddenFiles(dir), now.loadErrors.length];
        };
        // What her list calls the draft: its own ID, or the stand-in of one with a hidden part.
        const shown = ((await nina.get("/api/state")).json().drafts as { id: string }[]).map((d) => d.id);
        const model = draft === null ? "main" : `draft:${shown.includes(draft) ? draft : standIn(folder, draft)}`;
        const a = WRITES[g.some(KINDS)]!(g);
        const [parts, files, errors] = look();
        const r = await send(nina.at(model), a);
        const [nowParts, nowFiles, nowErrors] = look();
        const found = [...differences("hidden part", parts, nowParts), ...differences("file", files, nowFiles)];
        if (nowErrors > errors) found.push("a new problem in the model");
        if (r.status >= 500) found.push("a mistake of the server");
        if (WORD.test(beyond([...r.headers].join("\n") + r.text, a))) found.push("a hidden word in the answer");
        if (found.length) bad.push(`${i} ${showAsk(a, model, r)}\n${found.join("\n")}`);
        if (r.status < 300) done++;
      }
      expect(bad).toEqual([]);
      expect(done, "enough of them are made, not refused").toBeGreaterThan(30);
    },
    60_000,
  );

  it("by a person with every permission and an empty list: the answers and the files are those of everybody", async () => {
    const [one, two] = ["arch", "fred"].map((name) => copyOf(start, path.join(made.dir, `as-${name}`))) as [string, string];
    const [arch, fred] = [await serve(one).as("arch"), await serve(two).as("fred")];
    // Who did it, when, and the IDs that are drawn by lot.
    const same = (text: string): string =>
      text
        .replace(/\bfred\b/g, "arch")
        .replace(/\b(c|k|r|st)-[0-9a-f]{10}\b/g, "$1-id")
        .replace(/\btalk-[0-9a-z-]+/g, "talk-id")
        // A talk's first `rev` is the time it was made.
        .replace(/"rev":\d+/g, '"rev":0')
        // The hash of a model, and of the two versions of a conflict, which hold the names, times and IDs above.
        .replace(/"version":"[0-9a-f]{16}"/g, '"version":"hash"')
        .replace(/"of":"[0-9a-f]{40}"/g, '"of":"hash"')
        .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z|"mtime":[\d.]+/g, "time");
    const filesOf = (dir: string): [string, string][] =>
      ["architecture", ...fs.readdirSync(path.join(dir, "architecture", "drafts")).map((d) => `architecture/drafts/${d}`)].flatMap((d) =>
        modelFiles(path.join(dir, d)).map(([f, text]): [string, string] => [`${d}/${f}`, same(text)]),
      );
    const next = random(7);
    let done = 0;
    for (let i = 0; i < 100; i++) {
      const g = giver(next, pool(new Project(one)), `w${i}`, { hidden: 0.3, invented: 0.05 });
      const model = g.n(10) < 7 ? "main" : `draft:${g.some(fs.readdirSync(path.join(one, "architecture", "drafts")).sort())}`;
      const a = WRITES[g.some(KINDS)]!(g);
      const [r, o] = [await send(arch.at(model), a), await send(fred.at(model), a)];
      expect([o.status, same(o.text)], showAsk(a, model, r)).toEqual([r.status, same(r.text)]);
      if (r.status < 300) done++;
    }
    expect(filesOf(two)).toEqual(filesOf(one));
    expect(done).toBeGreaterThan(30);
  }, 60_000);
});

describe("a hidden name and an invented one", () => {
  it("get the same answer from every route that changes something, but for a file that is closed", async () => {
    const [a, b] = ["same-a", "same-b"].map((name) => path.join(made.dir, name)) as [string, string];
    const fresh = async (): Promise<[Client, Client]> => {
      for (const dir of [a, b]) {
        fs.rmSync(dir, { recursive: true, force: true });
        copyOf(start, dir);
      }
      return [await serve(a).as("nina"), await serve(b).as("nina")];
    };
    let [one, two] = await fresh();
    const p = pool(new Project(start));
    const other: string[] = [];
    let asked = 0;
    let closed = 0;
    for (const key of KINDS) {
      for (let seed = 1; seed <= 12; seed++) {
        const shares = [
          { hidden: 0.6, invented: 0 },
          { hidden: 0, invented: 0.6 },
        ];
        const [x, y] = shares.map((share) => WRITES[key]!(giver(random(seed), p, `w${seed}`, share))) as [Ask, Ask];
        if (JSON.stringify(x) === JSON.stringify(y)) continue;
        for (const model of ["main", `draft:${ids.drafts.hers}`]) {
          const [r, o] = [await send(one.at(model), x), await send(two.at(model), y)];
          asked++;
          const named = new Set(`${decodeURIComponent(x.url)} ${JSON.stringify(x.body ?? "")}`.match(/[\w-]+/g));
          const same = (text: string): string =>
            [...named]
              .reduce((t, name) => t.replaceAll(name, inventName(name)), text)
              .replace(/\b(c|k|r|st)-[0-9a-f]{10}\b/g, "$1-id")
              .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "time");
          if (r.status < 300 || o.status < 300) [one, two] = await fresh();
          if (r.status === o.status && same(r.text) === same(o.text)) continue;
          // Whoever names a file gets to read it, so a closed one cannot be named, or planned: the one sentence, which does not say whether it is there.
          if (/src\/zqx/.test(JSON.stringify(x.body ?? "")) && r.status === 422 && r.json().detail === PARTS_HIDDEN) closed++;
          else other.push(`${showAsk(x, model, r)}\n   invented: ${o.status} ${o.text.slice(0, 300)}`);
        }
      }
    }
    expect(other).toEqual([]);
    expect(asked).toBeGreaterThan(500);
    expect(closed).toBeGreaterThan(5);
  }, 60_000);
});
