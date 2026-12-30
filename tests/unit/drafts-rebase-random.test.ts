/** Seeded random models and random edits on main and a draft: what an update from main keeps, refers to, repeats and undoes, whatever is chosen. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { createDecision, deleteDecision, updateDecision } from "../../src/core/decisions.js";
import { readPins, type Sidecar } from "../../src/core/designPerspectivesFile.js";
import { keyIsValid, parseKey, setPositions, stickiesOf, titleFor } from "../../src/core/diagrams.js";
import { Drafts, RebaseConflict } from "../../src/core/drafts.js";
import { createFlow, deleteFlow, updateFlow } from "../../src/core/flows.js";
import {
  buildIndex,
  createElement,
  createRelationship,
  deleteElement,
  deleteRelationship,
  ModelError,
  moveElement,
  setPinned,
  setStyle,
  updateElement,
  updateRelationship,
} from "../../src/core/modelEdits.js";
import { canon, flatten, pinnedOn, unitLabel, type Unit, type Units } from "../../src/core/modelUnits.js";
import { initProject, Project } from "../../src/core/project.js";
import { addSticky, deleteSticky, updateSticky } from "../../src/core/stickies.js";
import { errors } from "../../src/core/validate.js";
import type { Workspace } from "../../src/core/workspace.js";
import type { Decision, RebaseChoice, RebasePreview, RebaseRow, RebaseSide } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";

/** A normal run; DP_REBASE_SEEDS and DP_REBASE_FROM ask for other and more cases. */
const SEEDS = Number(process.env.DP_REBASE_SEEDS ?? 200);
const FROM = Number(process.env.DP_REBASE_FROM ?? 1);
const NAMES = ["Cache", "Queue", "Search", "Worker", "Audit", "Mail"];
const WORDS = ["one", "two", "three"];

type Rng = { int: (n: number) => number; pick: <T>(a: readonly T[]) => T; chance: (p: number) => boolean; shuffle: <T>(a: readonly T[]) => T[] };

function rngOf(seed: number): Rng {
  let s = (seed * 2654435761) >>> 0;
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  return {
    int,
    pick: (a) => a[int(a.length)]!,
    chance: (p) => next() < p,
    shuffle: (a) => {
      const out = [...a];
      for (let i = out.length - 1; i > 0; i--) {
        const j = int(i + 1);
        [out[i], out[j]] = [out[j]!, out[i]!];
      }
      return out;
    },
  };
}

type Edit = (ws: Workspace, sc: Sidecar, decs: Decision[]) => void;

const diagramKeys = (ws: Workspace): string[] => {
  const idx = buildIndex(ws);
  const out = ["landscape"];
  for (const id of idx.elements.keys()) {
    if (idx.kindOf(id) === "softwareSystem") out.push(`containers-${id}`);
    if (idx.kindOf(id) === "container") out.push(`components-${id}`);
  }
  return out;
};
const flowKeys = (ws: Workspace) => ws.views.dynamicViews.map((v) => v.key);
const stickyRefs = (ws: Workspace) =>
  Object.values(ws.views)
    .flatMap((list) => (Array.isArray(list) ? list : []))
    .flatMap((v) => stickiesOf(v).map((n) => ({ key: v.key as string, id: n.id })));

/** One random edit. It may throw (a name already used, nothing of the kind to pick): then nothing is written and it is skipped. */
function randomEdit(r: Rng): Edit {
  const kind = r.pick([
    "add",
    "add",
    "describe",
    "describe",
    "rename",
    "reslug",
    "move",
    "remove",
    "remove",
    "line",
    "line",
    "lineText",
    "unline",
    "flow",
    "steps",
    "unflow",
    "decide",
    "redecide",
    "redecide",
    "undecide",
    "sticky",
    "sticky",
    "restick",
    "ack",
    "group",
    "tag",
    "style",
    "place",
    "characteristic",
    "pin",
    "pin",
    "unpin",
  ] as const);
  return (ws, sc, decs) => {
    const idx = buildIndex(ws);
    const ids = [...idx.elements.keys()];
    const rels = [...idx.relationships.keys()];
    const ofKind = (k: string) => ids.filter((i) => idx.kindOf(i) === k);
    const inner = [...ofKind("container"), ...ofKind("component")];
    const things = [...ids, ...rels];
    switch (kind) {
      case "add": {
        const what = r.pick(["softwareSystem", "container", "container", "component"] as const);
        const parentId = what === "container" ? r.pick(ofKind("softwareSystem")) : what === "component" ? r.pick(ofKind("container")) : undefined;
        createElement(ws, { kind: what, parentId, name: r.pick(NAMES), description: r.pick(WORDS) });
        break;
      }
      case "describe":
        updateElement(ws, sc, r.pick(ids), r.chance(0.3) ? { technology: r.pick(["Go", "Rust", "Java"]) } : { description: r.pick(WORDS) });
        break;
      case "rename":
        updateElement(ws, sc, r.pick(ids), { name: r.pick(NAMES) });
        break;
      case "reslug":
        updateElement(ws, sc, r.pick(ids), { name: r.pick(NAMES) }, { reslug: true });
        break;
      case "move": {
        const id = r.pick(inner);
        moveElement(ws, id, r.pick(ofKind(idx.kindOf(id) === "container" ? "softwareSystem" : "container")));
        break;
      }
      case "remove":
        deleteElement(ws, r.pick(ids));
        break;
      case "line":
        createRelationship(ws, { sourceId: r.pick(ids), destinationId: r.pick(ids), description: r.pick(["Reads", "Writes", "Calls"]) });
        break;
      case "lineText":
        updateRelationship(ws, r.pick(rels), r.chance(0.3) ? { technology: r.pick(["HTTP", "gRPC"]) } : { description: r.pick(["Asks", "Sends", "Loads"]) });
        break;
      case "unline":
        deleteRelationship(ws, r.pick(rels));
        break;
      case "flow":
        updateFlow(ws, createFlow(ws, r.pick(NAMES)), { steps: [{ relationshipId: r.pick(rels) }] });
        break;
      case "steps":
        updateFlow(ws, r.pick(flowKeys(ws)), {
          steps: r
            .shuffle(rels)
            .slice(0, 1 + r.int(3))
            .map((relationshipId) => ({ relationshipId })),
        });
        break;
      case "unflow":
        deleteFlow(ws, r.pick(flowKeys(ws)));
        break;
      case "decide":
        createDecision(decs, { title: `Use ${r.pick(NAMES)}`, context: r.pick(WORDS), affects: things.length ? [r.pick(things)] : [] });
        break;
      case "redecide": {
        const d = r.pick(decs);
        updateDecision(decs, d.id, r.chance(0.5) ? { context: r.pick(WORDS) } : { affects: r.shuffle(things).slice(0, r.int(3)) });
        break;
      }
      case "undecide":
        deleteDecision(decs, r.pick(decs).id);
        break;
      case "sticky": {
        const key = r.pick(diagramKeys(ws));
        addSticky(
          ws,
          key,
          { text: `Note ${r.int(100000)}`, x: r.int(50), y: r.int(50) },
          {
            id: `st-${r
              .int(2 ** 30)
              .toString(16)
              .padStart(10, "0")}`,
          },
        );
        break;
      }
      case "restick": {
        const n = r.pick(stickyRefs(ws));
        if (r.chance(0.3)) deleteSticky(ws, n.key, n.id);
        else updateSticky(ws, n.key, n.id, r.chance(0.5) ? { text: `Note ${r.int(100000)}` } : { x: r.int(500) });
        break;
      }
      case "ack": {
        const id = r.pick(ids);
        const target = { type: "element" as const, id };
        acknowledgeFinding(ws, idx, target, { finding: findingId("element/no-owner", target, ["x"]), reason: r.pick(WORDS), date: "2026-12-01" });
        break;
      }
      case "group": {
        const g = sc.tagGroups.find((x) => x.name === "Team");
        if (!g) sc.tagGroups.push({ name: "Team", values: [{ name: r.pick(NAMES), color: "#222222" }] });
        else if (r.chance(0.2)) sc.tagGroups.splice(sc.tagGroups.indexOf(g), 1);
        else if (r.chance(0.5)) g.values.push({ name: `V${r.int(1000)}`, color: "#333333" });
        else g.values.pop();
        break;
      }
      case "tag":
        updateElement(ws, sc, r.pick(ids), { tags: { Team: r.pick(sc.tagGroups.find((x) => x.name === "Team")!.values).name } });
        break;
      case "style":
        setStyle(ws, sc, r.pick(things), r.chance(0.2) ? null : { fill: r.pick(["#111111", "#222222", "#333333"]) });
        break;
      case "place": {
        const id = r.pick(inner);
        const parent = idx.parentOf(id)!;
        setPositions(ws, `${idx.kindOf(id) === "container" ? "containers" : "components"}-${parent}`, { [id]: { x: r.int(900), y: r.int(900) } });
        break;
      }
      case "characteristic":
        sc.characteristics.push({ name: `C${r.int(1000)}`, description: "" });
        break;
      case "pin":
        setPinned(sc, r.pick([...diagramKeys(ws), ...flowKeys(ws), ...things.map((id) => `code-${id}`), ...rels.map((id) => `connector-${id}`)]), true);
        break;
      case "unpin":
        setPinned(sc, r.pick(readPins(sc).keys), false);
        break;
    }
  };
}

function edit(project: Project, r: Rng, n: number): void {
  for (let done = 0, tries = 0; done < n && tries < n * 6; tries++) {
    try {
      project.edit(randomEdit(r));
      done++;
    } catch {
      /* not an edit that fits this model */
    }
  }
}

function filesOf(dir: string, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) Object.assign(out, { [`${prefix}${e.name}/`]: "" }, filesOf(path.join(dir, e.name), `${prefix}${e.name}/`));
    else out[`${prefix}${e.name}`] = fs.readFileSync(path.join(dir, e.name), "base64");
  }
  return out;
}

const unitsOf = (p: { workspace: Workspace; sidecar: Sidecar; decisions: Decision[] }): Units => structuredClone(flatten(p.workspace, p.sidecar, p.decisions));

/** Every reference of a model to something that is not in it, in words. */
function loose({ workspace: ws, sidecar: sc, decisions }: { workspace: Workspace; sidecar: Sidecar; decisions: Decision[] }): string[] {
  const idx = buildIndex(ws);
  const out: string[] = [];
  const el = (id: string) => idx.elements.has(id);
  const rel = (id: string) => idx.relationships.has(id);
  for (const id of idx.relationships.keys()) {
    const l = idx.rel(id);
    for (const end of [l.sourceId, l.destinationId]) if (!el(end)) out.push(`line ${id} ends at ${end}`);
    for (const m of (l.properties?.["dp.stages"] ?? "").matchAll(/"elementId":"([^"]+)"/g)) if (!el(m[1]!)) out.push(`stage of ${id} links ${m[1]}`);
  }
  const keys = new Set<string>();
  for (const [list, views] of Object.entries(ws.views)) {
    if (!Array.isArray(views)) continue;
    for (const v of views as { key: string; softwareSystemId?: string; containerId?: string; elementId?: string | null; elements?: { id: string }[]; relationships?: { id: string }[] }[]) {
      keys.add(v.key);
      for (const scope of [v.softwareSystemId, v.containerId, v.elementId]) if (scope && !el(scope)) out.push(`${list} ${v.key} is of ${scope}`);
      for (const e of v.elements ?? []) if (!el(e.id)) out.push(`view ${v.key} shows ${e.id}`);
      for (const e of v.relationships ?? []) if (!rel(e.id)) out.push(`view ${v.key} has line ${e.id}`);
      for (const n of stickiesOf(v as never)) if (n.on && !el(n.on) && !rel(n.on)) out.push(`sticky ${n.id} is on ${n.on}`);
    }
  }
  for (const id of Object.keys(sc.styles)) if (!el(id) && !rel(id)) out.push(`style of ${id}`);
  for (const key of Object.keys(sc.layouts)) if (!keys.has(key)) out.push(`layout of ${key}`);
  for (const key of readPins(sc).keys) if (!keyIsValid(ws, idx, key)) out.push(`pin of ${key}`);
  for (const d of decisions) for (const a of d.affects) if (!el(a) && !rel(a)) out.push(`decision ${d.title} affects ${a}`);
  return out;
}

/** The parts of a unit that are a person's, not what dp works out from the model. */
function meant(u: Unit | undefined): string {
  if (!u) return "nothing";
  if (u.t === "view") {
    const { elementId: _e, order: _o, description: _d, ...v } = u.v;
    return canon(u.mode === "flow" ? { ...v, description: _d } : v);
  }
  return canon(u);
}

/** How a unit is named in the lists of a row. */
function namedBy(u: Unit): string {
  if (u.t === "stk") return `Sticky note "${u.v.text}"`;
  if (u.t === "view") return String(u.v.title ?? u.v.key);
  if (u.t === "ack") return "cknowledge";
  return unitLabel(u);
}

/** How a pin is named there: by the title of its diagram, with the name that its element, line or flow has in the draft, else in main, else at the start. */
function pinNamed(diagram: string, versions: readonly Units[]): string {
  const any = (key: string): Unit | undefined => versions.map((units) => units.get(key)).find((u) => u !== undefined);
  const [about, flow] = [parseKey(diagram), any(`view:${diagram}`)];
  if (flow?.t === "view" && flow.mode === "flow") return `Pinned diagram: "${String(flow.v.title)}"`;
  const of = any(`el:${about?.scope}`) ?? any(`rel:${about?.scope}`);
  const name = of?.t === "el" ? of.v.name : of?.t === "rel" ? of.v.description : "";
  return `Pinned diagram: "${about ? titleFor(about, String(name)) : diagram}"`;
}

/** What one side alone changed and the updated draft does not have as that side had it, unless a row said so. */
function lostChanges(B: Units, O: Units, T: Units, R: Units, preview: RebasePreview, renamed: ReadonlySet<string>, shown: ReadonlySet<string>): string[] {
  const rows = new Set(preview.rows.map((r) => r.key));
  const said = preview.rows.flatMap((row) => row.options.filter((o) => o.take === row.taken).flatMap((o) => [...o.brings, ...o.drops]));
  const out: string[] = [];
  for (const key of new Set([...B.keys(), ...O.keys(), ...T.keys()])) {
    const [b, o, t, got] = [B.get(key), O.get(key), T.get(key), R.get(key)];
    const u = (t ?? o ?? b)!;
    // Places and sizes are never listed; a diagram as dp draws it is nobody's work.
    if (u.t === "lay" || u.t === "laymeta" || (u.t === "view" && u.mode === "diagram") || u.t === "vrel") continue;
    const want = meant(t) === meant(b) ? o : meant(o) === meant(b) ? t : meant(o) === meant(t) ? o : null;
    if (want === null || meant(got) === meant(want ?? undefined)) continue;
    // A flow may have more steps than the side had, when a line came back; which steps may be missing is `lostSteps`.
    if (want && got && restored(want, got)) continue;
    if (rows.has(key) || renamed.has(key)) continue;
    // A note that is there twice, because its element came back under its old ID, gets an ID of its own.
    const note = (x: Unit) => (x.t === "stk" ? canon([x.view, x.v.text, x.v.x, x.v.y]) : null);
    if (want?.t === "stk" && [...R.values()].some((x) => note(x) === note(want))) continue;
    // What main has on something the draft removed goes with it, and is listed among what the draft would change in main.
    if (meant(t) === meant(b) && u.t === "stk" && preview.changes?.stickies.some((x) => x.change === "removed" && x.id === u.v.id)) continue;
    if (meant(t) === meant(b) && u.t === "ack" && preview.changes?.acks.some((x) => x.change === "removed" && x.id === u.v.finding)) continue;
    const labels = u.t === "pin" ? [pinNamed(u.diagram, [T, O, B])] : [want, got, u].filter((x): x is Unit => !!x).map(namedBy);
    if (said.some((s) => labels.some((l) => s.includes(l)))) continue;
    // A pin that goes with its diagram is told, and nobody is asked about it.
    if (u.t === "pin" && !got && !pinnedOn(u.diagram).some((k) => R.has(k)) && preview.notes.some((s) => s.includes(labels[0]!))) continue;
    // Positions go with their box: dp keeps none for a box that the diagram no longer draws. Styles go with their object.
    const gone = (k: string) => B.has(k) && (!R.has(k) || !O.has(k) || !T.has(k));
    // A box or a diagram that one side removed and a choice brought back comes with its place, or its places.
    if (u.t === "vel" && (!shown.has(`${u.view} ${String(u.v.id)}`) || (got !== undefined && (gone(`el:${String(u.v.id)}`) || gone(`view:${u.view}`))))) continue;
    if (u.t === "style" && ((!R.has(`el:${u.target}`) && !R.has(`rel:${u.target}`)) || gone(`el:${u.target}`) || gone(`rel:${u.target}`))) continue;
    out.push(`${key}: base ${meant(b)} | main ${meant(o)} | draft ${meant(t)} | updated ${meant(got)}`);
  }
  return out;
}

/** "diagram element" for every box a diagram or flow draws. */
const shownOn = (ws: Workspace): Set<string> =>
  new Set(
    Object.values(ws.views)
      .flatMap((list) => (Array.isArray(list) ? (list as { key: string; elements?: { id: string }[] }[]) : []))
      .flatMap((v) => (v.elements ?? []).map((e) => `${v.key} ${e.id}`)),
  );

const stepIds = (u: Unit | undefined): string[] => (u?.t === "view" && u.mode === "flow" ? (u.v.relationships as { id: string }[]).map((x) => x.id) : []);

/** Whether `got` is the flow `want` with steps added. */
function restored(want: Unit, got: Unit): boolean {
  if (want.t !== "view" || want.mode !== "flow" || got.t !== "view") return false;
  const rest = ({ v }: typeof want): string => {
    const { relationships: _r, elementId: _e, order: _o, properties: _p, ...other } = v;
    return canon(other);
  };
  return rest(want) === rest(got) && stepIds(want).every((id) => stepIds(got).includes(id));
}

/**
 * A step of base, main or draft that the updated flow does not have, although its line is there: allowed only when a side took the
 * step out of its flow while it still had the line (or took the whole flow out), or a row's choice names it or is about the flow.
 */
function lostSteps(B: Units, O: Units, T: Units, R: Units, preview: RebasePreview): string[] {
  const rows = new Set(preview.rows.map((r) => r.key));
  const said = preview.rows.flatMap((row) => row.options.filter((o) => o.take === row.taken).flatMap((o) => o.drops));
  const out: string[] = [];
  for (const [key, u] of [...B, ...O, ...T]) {
    if (u.t !== "view" || u.mode !== "flow" || rows.has(key)) continue;
    for (const line of stepIds(u)) {
      if (!R.has(`rel:${line}`) || stepIds(R.get(key)).includes(line)) continue;
      const tookOut = [O, T].some((X) => (B.has(key) && !X.has(key)) || (stepIds(B.get(key)).includes(line) && !stepIds(X.get(key)).includes(line) && X.has(`rel:${line}`)));
      if (tookOut || said.some((s) => /step/i.test(s) && s.includes(String(u.v.title)))) continue;
      out.push(`${key} lost its step over ${line}`);
    }
  }
  return [...new Set(out)];
}

interface Case {
  dir: string;
  main: Project;
  drafts: Drafts;
  id: string;
  folder: string;
  r: Rng;
}

/** The folders of the case at hand. */
const folders: string[] = [];
const newFolder = (): string => {
  const dir = tmpDir();
  folders.push(dir);
  return dir;
};

function build(seed: number): Case {
  const r = rngOf(seed);
  const dir = newFolder();
  initProject(dir);
  const main = new Project(dir);
  main.edit((ws, sc, decs) => {
    for (const name of ["Shop", "Bank"]) createElement(ws, { kind: "softwareSystem", name });
    createElement(ws, { kind: "person", name: "Customer" });
    for (const name of ["Web", "Api", "Store"]) createElement(ws, { kind: "container", parentId: "shop", name });
    createElement(ws, { kind: "container", parentId: "bank", name: "Ledger" });
    for (const name of ["Orders", "Login"]) createElement(ws, { kind: "component", parentId: "api", name });
    for (const [sourceId, destinationId] of [
      ["customer", "web"],
      ["web", "api"],
      ["api", "store"],
      ["orders", "store"],
      ["api", "ledger"],
    ] as const)
      createRelationship(ws, { sourceId, destinationId, description: "Uses it" });
    sc.tagGroups.push({ name: "Team", values: [{ name: "Core", color: "#333333" }] });
    createDecision(decs, { title: "Keep one store", affects: ["store"] });
  });
  edit(main, r, r.int(8));
  const drafts = new Drafts(main);
  const id = drafts.create("Plan", "", "Ann");
  edit(main, r, 1 + r.int(7));
  edit(drafts.get(id), r, 1 + r.int(7));
  return { dir, main, drafts, id, folder: path.join(drafts.dir, id), r };
}

const fail = (what: string): never => {
  throw new Error(what);
};
const same = (a: unknown, b: unknown, what: string) => {
  if (canon(a) !== canon(b)) {
    const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
    const at = Object.keys({ ...x, ...y }).filter((k) => canon(x?.[k]) !== canon(y?.[k]));
    fail(`${what} (${at.slice(0, 6).join(", ")})`);
  }
};

/** Random choices until nothing is open, else a search. `stuck` when no choices close the update: a preview that says why. */
function settle(c: Case): { choices: RebaseChoice[]; preview: RebasePreview } | { stuck: RebasePreview } {
  const take = new Map<string, RebaseSide>();
  let preview = c.drafts.rebasePreview(c.id);
  const choicesOf = (p: RebasePreview): RebaseChoice[] => p.rows.flatMap((row) => (take.has(row.key) && row.options.length ? [{ key: row.key, take: take.get(row.key)!, of: row.of }] : []));
  for (let i = 0; i < 40; i++) {
    if (!preview.open && !preview.unused.length && preview.rows.every((row) => !row.problem)) return { choices: choicesOf(preview), preview };
    const open = preview.rows.filter((row) => row.open && row.options.length);
    if (!open.length && preview.open) break;
    const again = open.filter((row) => take.has(row.key));
    const random = (row: RebaseRow) => take.set(row.key, c.r.pick(row.options).take);
    for (const row of open) if (!take.has(row.key) || c.r.chance(0.6)) random(row);
    // A clash: change a choice on another row too.
    if (again.length) random(c.r.pick(preview.rows.filter((row) => row.options.length)));
    for (const row of preview.rows) if (row.problem && !row.open) take.delete(row.key);
    for (const key of preview.unused) take.delete(key);
    preview = c.drafts.rebasePreview(c.id, choicesOf(preview));
  }
  return searched(c);
}

/** Whether nothing is left that a person could choose about: only rules of the model that both sides break together, which are changed in the draft. */
const onlyRules = (p: RebasePreview): boolean => p.rows.every((row) => !row.open || !row.options.length);

/** Every combination of choices, taken up as rows appear, up to a limit. Of those that do not close the update, one that ends in rules alone comes first. */
function searched(c: Case): { choices: RebaseChoice[]; preview: RebasePreview } | { stuck: RebasePreview } {
  const waiting: RebaseChoice[][] = [[]];
  let stuck: RebasePreview | null = null;
  for (let tried = 0; waiting.length && tried < 1000; tried++) {
    const choices = waiting.pop()!;
    const preview = c.drafts.rebasePreview(c.id, choices);
    if (!preview.open && !preview.unused.length) return { choices, preview };
    const row = preview.rows.find((x) => x.open && x.options.length && !choices.some((chosen) => chosen.key === x.key));
    if (row) waiting.push(...row.options.map((o) => [...choices, { key: row.key, take: o.take, of: row.of }]));
    else if (!stuck || (onlyRules(preview) && !onlyRules(stuck))) stuck = preview;
  }
  return { stuck: stuck ?? c.drafts.rebasePreview(c.id) };
}

/**
 * The same choices after main or the draft changed: the update asks again, or each choice does what the person read when it was made.
 * Works on a copy of the project. Returns whether the update went through.
 */
function later(c: Case, seed: number, choices: RebaseChoice[], seen: RebasePreview): boolean {
  const dir = newFolder();
  fs.cpSync(c.dir, dir, { recursive: true });
  const drafts = new Drafts(new Project(dir));
  const r = rngOf(seed + 500_000);
  edit(r.chance(0.5) ? drafts.main : drafts.get(c.id), r, 1 + r.int(3));
  let now: RebasePreview | null = null;
  try {
    now = drafts.rebasePreview(c.id, choices);
    drafts.rebase(c.id, choices);
  } catch (e) {
    if (!(e instanceof RebaseConflict || e instanceof ModelError)) throw e;
    if (now?.mainChanged && !now.open && !now.unused.length) fail(`refused with nothing open: ${e.message}`);
    return false;
  }
  if (now.open || now.unused.length) fail("an update went through although its preview asked something");
  const says = (p: RebasePreview, { key, take }: RebaseChoice) => {
    const row = p.rows.find((x) => x.key === key);
    return { taken: row?.taken, option: row?.options.find((o) => o.take === take) };
  };
  for (const choice of choices) same(says(now, choice), says(seen, choice), `the choice on ${choice.key} does something else than was shown when it was made`);
  return true;
}

type Outcome = "same" | "clean" | "chosen" | "rules";
/** How many updates with older choices went through, and how many were refused. */
const older = { through: 0, refused: 0 };

/** One case from its seed; throws with what does not hold. */
function run(seed: number): Outcome {
  const c = build(seed);
  const { drafts, id, folder, main, r } = c;
  const draft = drafts.get(id);
  const before = filesOf(folder);
  const mainFiles = () => Object.fromEntries(Object.entries(filesOf(path.join(c.dir, "architecture"))).filter(([k]) => !k.startsWith("drafts/")));
  const mainBefore = mainFiles();
  const [B, O, T] = [unitsOf(drafts.base(id) as never), unitsOf(main), unitsOf(draft)];
  const [looseMain, looseDraft] = [loose(main), loose(draft)];
  const hadErrors = new Set([...errors(main.workspace, main.sidecar, main.decisions), ...errors(draft.workspace, draft.sidecar, draft.decisions)]);

  const first = drafts.rebasePreview(id);
  const moved = [...new Set([...B.keys(), ...O.keys()])].some((k) => canon(B.get(k) ?? null) !== canon(O.get(k) ?? null));
  if (!moved) return "same";
  if (first.open) {
    try {
      drafts.rebase(id);
      fail("an update with open rows went through");
    } catch (e) {
      if (!(e instanceof RebaseConflict)) throw e;
    }
    same(filesOf(folder), before, "a refused update changed the draft");
    same(mainFiles(), mainBefore, "a refused update changed main");
  }
  same(filesOf(folder), before, "a preview changed the draft");

  const settled = settle(c);
  if ("stuck" in settled) {
    if (onlyRules(settled.stuck)) return "rules";
    const open = settled.stuck.rows.filter((row) => row.open);
    return fail(`no choices close the update: ${JSON.stringify(open.map((row) => [row.key, row.options.map((o) => o.take), row.reasons, row.problem]))}`);
  }
  const { choices, preview } = settled;
  for (let i = 0; i < 2; i++) same({ p: drafts.rebasePreview(id, r.shuffle(choices)) }, { p: preview }, "the preview depends on the order of the choices");

  if (choices.length) older[later(c, seed, choices, preview) ? "through" : "refused"]++;

  try {
    drafts.rebase(id, choices);
  } catch (e) {
    return fail(`the preview had nothing open and the update was refused: ${(e as Error).message}`);
  }
  const updated = filesOf(folder);
  same(mainFiles(), mainBefore, "the update changed main");

  const after = drafts.get(id);
  const reloaded = new Drafts(new Project(c.dir)).get(id);
  same(Object.fromEntries(unitsOf(reloaded)), Object.fromEntries(unitsOf(after)), "the updated draft loads from disk as another model");
  const fresh = [...reloaded.loadErrors, ...errors(reloaded.workspace, reloaded.sidecar, reloaded.decisions)].filter((e) => !hadErrors.has(e));
  if (fresh.length) fail(`the updated draft has new errors: ${fresh.join("; ")}`);
  // A decision can be left naming what the other side removed with no choice made about it: the preview says so in its notes.
  const removed = [...B.keys()].filter((k) => /^(el|rel):/.test(k) && (!O.has(k) || !T.has(k))).map((k) => k.slice(k.indexOf(":") + 1));
  const leftNaming = (l: string) => l.startsWith("decision ") && removed.some((x) => l.endsWith(` affects ${x}`));
  const dangling = loose(reloaded).filter((l) => !looseMain.includes(l) && !looseDraft.includes(l) && !leftNaming(l));
  if (dangling.length) fail(`references to nothing: ${dangling.join("; ")}`);
  const renamed = new Set(preview.renamed.flatMap(({ from, to }) => [`el:${from}`, `el:${to}`, `rel:${from}`, `rel:${to}`]));
  // Objects under a new ID or number are compared by the tests of "both": what names one of them is left out here.
  const ids = preview.renamed.flatMap(({ from, to }) => [from, to]);
  const named = (k: string, u: Unit | undefined) => (preview.renumbered.length > 0 && k.startsWith("dec:")) || ids.some((x) => k.includes(x) || canon(u ?? null).includes(`"${x}"`));
  const without = (units: Units): Units => new Map([...units].filter(([k]) => ![B, O, T].some((v) => named(k, v.get(k)))));
  {
    const steps = lostSteps(B, O, T, unitsOf(reloaded), preview);
    if (steps.length && !preview.renamed.length) fail(`choices ${JSON.stringify(choices.map((x) => [x.key, x.take]))}; ${steps.slice(0, 3).join(" ;; ")}`);
    const lost = lostChanges(without(B), without(O), without(T), without(unitsOf(reloaded)), preview, renamed, shownOn(reloaded.workspace));
    if (lost.length) fail(`choices ${JSON.stringify(choices.map((x) => [x.key, x.take]))}; changes lost without a word: ${lost.slice(0, 3).join(" ;; ")}`);
  }

  if (drafts.info(id).behind !== 0) fail(`behind is ${drafts.info(id).behind} after the update`);
  const again = drafts.rebasePreview(id);
  if (again.behind || again.rows.length) fail(`a second preview still has ${again.behind} behind and rows ${again.rows.map((x) => x.key).join()}`);
  try {
    drafts.rebase(id);
    fail("a second update went through");
  } catch (e) {
    if (!/nothing to update/.test((e as Error).message)) throw e;
  }
  same(filesOf(folder), updated, "a second update changed the draft");

  if (!after.undo()) fail("nothing to undo");
  same(filesOf(folder), before, "undo does not give the draft back");
  if (!after.redo()) fail("nothing to redo");
  same(filesOf(folder), updated, "redo does not give the update back");
  after.undo();
  drafts.rebase(id, r.shuffle(choices));
  same(filesOf(folder), updated, "another order of the choices writes other bytes");

  const apply = drafts.preview(id, { code: false });
  if (apply.conflicts.length) fail(`apply of the updated draft has conflicts: ${JSON.stringify(apply.conflicts)}`);
  const wanted = unitsOf(drafts.get(id));
  drafts.apply(id, { code: false });
  const applied = unitsOf(new Project(c.dir));
  const differ = [...new Set([...wanted.keys(), ...applied.keys()])].filter((k) => meant(wanted.get(k)) !== meant(applied.get(k)));
  if (differ.length)
    fail(
      `apply does not make main the updated draft: ${differ
        .slice(0, 5)
        .map((k) => `${k}: ${meant(wanted.get(k))} != ${meant(applied.get(k))}`)
        .join(" ;; ")}`,
    );
  return preview.rows.length ? "chosen" : "clean";
}

describe("an update from main, over random edits", () => {
  it(
    "keeps one side's changes, refers to nothing that is gone, ignores the order of choices and undoes byte for byte",
    () => {
      const failures: string[] = [];
      const counts: Record<Outcome, number> = { same: 0, clean: 0, chosen: 0, rules: 0 };
      for (let seed = FROM; seed < FROM + SEEDS; seed++) {
        try {
          counts[run(seed)]++;
        } catch (e) {
          failures.push(`seed ${seed}: ${(e as Error).message.slice(0, 900)}`);
        } finally {
          for (const dir of folders.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); // a long run makes thousands
        }
      }
      if (process.env.DP_REBASE_SEEDS) process.stdout.write(`${JSON.stringify({ FROM, SEEDS, counts, older, failed: failures.length })}\n${failures.join("\n")}\n`);
      expect(failures).toEqual([]);
      // The run is worth something only while most cases get as far as an update.
      expect(counts.clean + counts.chosen).toBeGreaterThan(SEEDS / 2);
    },
    Math.max(60_000, SEEDS * 1000),
  );
});
