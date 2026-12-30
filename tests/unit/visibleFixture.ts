/** Fixtures of the tests of what a role cannot see: a small shop with a hidden vault, random edits that are the same for the same seed, and a project's model files as text. */

import fs from "node:fs";
import path from "node:path";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { findingId } from "../../src/core/ackData.js";
import { contractKey, storedContracts, storedMarks, writeMarks, type StoredMark } from "../../src/core/contractData.js";
import { createDecision, deleteDecision, setDecisionStatus, updateDecision } from "../../src/core/decisions.js";
import { diagramRefs, moveWithLayout, setPositions } from "../../src/core/diagrams.js";
import { readPins, type Sidecar } from "../../src/core/designPerspectivesFile.js";
import { createFlow, deleteFlow, listFlows, makeVariant, updateFlow } from "../../src/core/flows.js";
import * as ops from "../../src/core/modelEdits.js";
import { changeRules } from "../../src/core/rules/settings.js";
import { addSticky, deleteSticky, updateSticky } from "../../src/core/stickies.js";
import { readStickies } from "../../src/core/stickyData.js";
import { initProject, Project } from "../../src/core/project.js";
import type { Obj } from "../../src/core/util.js";
import type { HideRule } from "../../src/core/visibility.js";
import { VIEW_LISTS, type Workspace } from "../../src/core/workspace.js";
import type { Decision } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";

export const ruleOf = (...cannotSee: string[]): HideRule => ({ role: "guest", name: "Guest", cannotSee });

/** Hides the vault of the shop. */
export const SECRET = ruleOf("Access: Secret");

/**
 * A shop, made by dp's own edits. In it, by ID (the name in capitals is hidden for `SECRET`):
 *
 *     customer            a person
 *     shop                web (page), api (orders, payments), VAULT (KEYS)
 *     bank                an outside system
 *
 *     customer--page, page--orders, payments--KEYS, KEYS--bank, orders--VAULT, orders--payments, payments--bank
 *
 * A flow "Buy" (customer--page, orders--VAULT, page--orders, payments--KEYS, payments--bank) and one, "Unlock", of hidden steps only.
 * Decisions: 0001 about api; 0002 about the vault, replaces 0001; 0003 about orders, replaces 0005; 0004 about nothing; 0005 about the keys.
 */
export function shop(change?: Edit): Project {
  const root = tmpDir();
  initProject(root, { name: "Shop" });
  const p = new Project(root);
  p.edit((ws, sc, decisions) => {
    sc.tagGroups.push({ name: "Access", values: ["Open", "Secret"].map((name) => ({ name, color: "#aabbcc" })) });
    const el = (kind: string, id: string, parentId?: string, codePaths: string[] = []): void => {
      ops.createElement(ws, { kind, id, name: `The ${id}`, parentId });
      if (codePaths.length) ops.updateElement(ws, sc, id, { codePaths });
    };
    el("person", "customer");
    el("softwareSystem", "shop");
    el("container", "web", "shop", ["src/web"]);
    el("component", "page", "web");
    el("container", "api", "shop", ["src"]);
    el("component", "orders", "api", ["src/orders"]);
    el("component", "payments", "api");
    el("container", "vault", "shop", ["src/vault"]);
    el("component", "keys", "vault", ["src/vault/keys.ts", "lib/keys"]);
    el("softwareSystem", "bank");
    ops.updateElement(ws, sc, "vault", { tags: { Access: "Secret" }, notes: "The vault's own words" });
    ops.updateElement(ws, sc, "api", { tags: { Access: "Open" } });
    const line = (sourceId: string, destinationId: string, patch: Obj = {}): void => {
      const id = ops.createRelationship(ws, { sourceId, destinationId, description: `${sourceId} to ${destinationId}` });
      ops.updateRelationship(ws, id, patch);
    };
    line("customer", "page");
    line("page", "orders", { stages: [{ name: "Check", elementId: "keys" }, { name: "Queue", elementId: "bank" }, { name: "Send" }] });
    line("payments", "keys", { codePaths: ["src/sign.ts"] });
    line("keys", "bank");
    line("orders", "vault");
    line("orders", "payments");
    line("payments", "bank");
    const flow = (title: string, ids: string[]): void => {
      const steps = ids.map((relationshipId, i) => ({ relationshipId, description: `Step ${i + 1}`, example: `{"step": ${i + 1}}` }));
      updateFlow(ws, createFlow(ws, title), { steps });
    };
    flow("Buy", ["customer--page", "orders--vault", "page--orders", "payments--keys", "payments--bank"]);
    flow("Unlock", ["orders--vault", "payments--keys"]);
    const decide = (title: string, affects: string[], supersedes: string[] = []): string =>
      createDecision(decisions, { title, affects, supersedes, status: "accepted", date: "2026-12-01", context: `Why: ${title}` });
    decide("Use an API", ["api"]);
    decide("Lock the vault", ["vault"], ["0001"]);
    decide("Order first", ["orders"]);
    decide("Keep it small", []);
    decide("Lose the keys", ["keys"]);
    updateDecision(decisions, "0003", { supersedes: ["0005"] });
    change?.(ws, sc, decisions);
  });
  return p;
}

/** Change a project's files by hand, as another program would, and read them again. */
export function byHand(p: Project, change: (workspace: any, sidecar: any) => void): Project {
  const [ws, sc] = ["workspace.json", "designperspectives.json"].map((f) => path.join(p.dir, f)) as [string, string];
  const [w, s] = [JSON.parse(fs.readFileSync(ws, "utf-8")), fs.existsSync(sc) ? JSON.parse(fs.readFileSync(sc, "utf-8")) : {}];
  change(w, s);
  fs.writeFileSync(ws, JSON.stringify(w, null, 2));
  fs.writeFileSync(sc, JSON.stringify(s, null, 2));
  return new Project(p.root);
}

/** Numbers from 0 up to 1, the same for the same seed. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Edit = (ws: Workspace, sc: Sidecar, decisions: Decision[]) => unknown;

/** What an edit of a kind is given: the model, and choices that depend on the seed and the model alone. */
interface Given {
  ws: Workspace;
  sc: Sidecar;
  decisions: Decision[];
  idx: ops.Index;
  n: (below: number) => number;
  one: <T>(list: readonly T[]) => T;
  word: string;
  /** Decision numbers that a new one may not get, though the model given does not hold them. */
  taken: readonly string[];
}

const LEVEL_KINDS = { person: null, softwareSystem: "container", container: "component", component: null } as const;
const ofKind = (g: Given, ...kinds: string[]): string[] => [...g.idx.elements.keys()].filter((id) => kinds.includes(g.idx.kindOf(id)));
const lines = (g: Given): string[] => [...g.idx.relationships.keys()];
const flows = (g: Given): string[] => g.ws.views.dynamicViews.map((v) => v.key);
const diagrams = (g: Given): string[] => diagramRefs(g.idx).map((r) => r.key);
const notes = (g: Given): [string, string][] => VIEW_LISTS.flatMap((l) => g.ws.views[l].flatMap((v) => readStickies(v).map((s): [string, string] => [v.key, s.id])));
const elementsIn = (g: Given): string[] => [...g.idx.elements.keys()];
/** Every diagram that can be pinned: those with a view of their own, the connector and the code diagrams, and the flows. */
const pinnable = (g: Given): string[] => [
  ...diagrams(g),
  ...lines(g).map((id) => `connector-${id}`),
  ...[...g.idx.elements, ...g.idx.relationships].flatMap(([id, o]) => (ops.storedCodePaths(o).length ? [`code-${id}`] : [])),
  ...flows(g),
];

export const EDITS: Record<string, (g: Given) => unknown> = {
  "new system": (g) => ops.createElement(g.ws, { kind: "softwareSystem", name: `System ${g.word}`, external: g.n(2) === 1 }),
  "new inside": (g) => {
    const inside = g.one(ofKind(g, "softwareSystem", "container"));
    return ops.createElement(g.ws, { kind: LEVEL_KINDS[g.idx.kindOf(inside)]!, name: `Part ${g.word}`, parentId: inside, technology: "Go" });
  },
  "new connected": (g) => ops.createConnectedElement(g.ws, { kind: "person", name: `Person ${g.word}` }, { to: g.one(elementsIn(g)) }),
  describe: (g) => ops.updateElement(g.ws, g.sc, g.one(elementsIn(g)), { description: g.word, notes: `Note ${g.word}`, owner: "Team" }),
  rename: (g) => ops.updateElement(g.ws, g.sc, g.one(elementsIn(g)), { name: `Name ${g.word}` }),
  "rename with its ID": (g) => ops.updateElement(g.ws, g.sc, g.one(elementsIn(g)), { name: `Slug ${g.word}` }, { reslug: true }),
  tag: (g) => {
    const group = g.one(g.sc.tagGroups);
    return ops.updateElement(g.ws, g.sc, g.one(elementsIn(g)), { tags: { [group.name]: g.one(group.values).name } });
  },
  "code paths": (g) => ops.updateElement(g.ws, g.sc, g.one(elementsIn(g)), { codePaths: [`src/${g.word}`] }),
  move: (g) => {
    const id = g.one(ofKind(g, "container", "component"));
    return moveWithLayout(g.ws, g.sc, id, g.one(ofKind(g, g.idx.kindOf(id) === "container" ? "softwareSystem" : "container")));
  },
  copy: (g) => ops.duplicateElement(g.ws, g.sc, g.one(elementsIn(g))),
  "delete an element": (g) => ops.deleteElement(g.ws, g.one(elementsIn(g))),
  "new line": (g) => ops.createRelationship(g.ws, { sourceId: g.one(elementsIn(g)), destinationId: g.one(elementsIn(g)), description: g.word }),
  "change a line": (g) => ops.updateRelationship(g.ws, g.one(lines(g)), { description: g.word, technology: ["HTTP"] }),
  stages: (g) => ops.updateRelationship(g.ws, g.one(lines(g)), { stages: [{ name: "One", elementId: g.one(elementsIn(g)) }, { name: g.word }] }),
  "turn a line": (g) => ops.updateRelationship(g.ws, g.one(lines(g)), { sourceId: g.one(elementsIn(g)) }),
  "delete a line": (g) => ops.deleteRelationship(g.ws, g.one(lines(g))),
  "new flow": (g) => {
    const key = createFlow(g.ws, `Flow ${g.word}`);
    updateFlow(g.ws, key, { steps: [0, 1, 2].map((i) => ({ relationshipId: g.one(lines(g)), description: `Step ${i}`, example: `{"n": ${i}}` })) });
    return key;
  },
  "change a flow": (g) => {
    const key = g.one(flows(g));
    const { steps } = listFlows(g.ws).find((f) => f.key === key)!;
    return updateFlow(g.ws, key, { title: `Title ${g.word}`, steps: [...steps].reverse() });
  },
  "name a flow": (g) => updateFlow(g.ws, g.one(flows(g)), { title: `Title ${g.word}` }),
  "copy a flow": (g) => makeVariant(g.ws, g.sc, g.one(flows(g)), { label: g.word, group: "Group", sourceLabel: "Source" }),
  "delete a flow": (g) => deleteFlow(g.ws, g.one(flows(g))),
  positions: (g) => setPositions(g.ws, g.one([...diagrams(g), ...flows(g)]), Object.fromEntries(elementsIn(g).map((id) => [id, { x: g.n(900), y: g.n(900) }]))),
  style: (g) => ops.setStyle(g.ws, g.sc, g.one([...elementsIn(g), ...lines(g)]), { fill: "#112233" }),
  "line layout": (g) => {
    const layout = (g.sc.layouts[g.one(diagrams(g))] ??= { sizes: {}, edges: {}, positions: {} });
    layout.edges[g.one(lines(g))] = { labelT: 0.25 };
    layout.sizes[g.one(elementsIn(g))] = { w: 200 + g.n(90), h: 100 };
    layout.lineShape = "curved";
  },
  pin: (g) => ops.setPinned(g.sc, g.one(pinnable(g)), true),
  "take a pin out": (g) => ops.setPinned(g.sc, g.one(readPins(g.sc).keys), false),
  "new note": (g) => {
    const key = g.one([...diagrams(g), ...flows(g)]);
    return addSticky(g.ws, key, { text: `Sticky ${g.word}`, x: g.n(500), y: g.n(500) }, { id: `st-${g.word}` });
  },
  "note on something": (g) => {
    const key = g.one(diagrams(g));
    const on = g.ws.views.systemLandscapeViews.concat(g.ws.views.containerViews, g.ws.views.componentViews, g.ws.views.systemContextViews).find((v) => v.key === key);
    if (!on) throw new ops.ModelError("There is nothing to choose from."); // an empty model has no stored view
    return addSticky(g.ws, key, { text: `On ${g.word}`, x: 5, y: 5, on: g.one([...on.elements, ...on.relationships]).id }, { id: `st-${g.word}` });
  },
  "change a note": (g) => updateSticky(g.ws, ...g.one(notes(g)), { text: `Changed ${g.word}`, x: g.n(100) }),
  "delete a note": (g) => deleteSticky(g.ws, ...g.one(notes(g))),
  "new decision": (g) =>
    createDecision(
      g.decisions,
      {
        title: `Decision ${g.word}`,
        date: "2026-12-26",
        status: g.one(["accepted", "proposed"]),
        affects: [g.one(elementsIn(g))],
        context: g.word,
        supersedes: g.n(2) ? [g.one(g.decisions).id] : [],
      },
      { taken: g.taken },
    ),
  "change a decision": (g) => updateDecision(g.decisions, g.one(g.decisions).id, { context: `Because ${g.word}`, affects: [g.one([...elementsIn(g), ...lines(g)])] }),
  "decide again": (g) => setDecisionStatus(g.decisions, g.one(g.decisions).id, g.one(["accepted", "rejected", "proposed"])),
  "delete a decision": (g) => deleteDecision(g.decisions, g.one(g.decisions).id),
  "tag group": (g) => g.sc.tagGroups.push({ name: `Group ${g.word}`, values: [{ name: "A", color: "#aabbcc" }] }),
  "tag group renamed": (g) => {
    const group = g.one(g.sc.tagGroups);
    const was = group.name;
    group.name = `Group ${g.word}`;
    ops.renameTagGroupEverywhere(g.ws, g.sc, was, group.name);
  },
  lens: (g) =>
    g.sc.lenses.push({
      id: `lens-${g.word}`,
      name: `Lens ${g.word}`,
      visibleLevels: ["container"],
      defaultOverlay: null,
      hiddenTagGroups: [],
      visibleSections: [],
      showTechnology: true,
      showDescriptions: true,
      builtin: false,
    }),
  rules: (g) => changeRules(g.sc, { presets: { structure: g.n(2) === 1, data: g.n(2) === 1 }, overrides: { descriptions: { severity: "info" } } }),
  acknowledge: (g) => {
    const id = g.one(elementsIn(g));
    return acknowledgeFinding(g.ws, g.idx, { type: "element", id }, { finding: findingId("descriptions", { type: "element", id }, []), reason: `Fine ${g.word}`, by: "Ada", date: "2026-12-26" });
  },
  cost: (g) => ops.updateElement(g.ws, g.sc, g.one(elementsIn(g)), { cost: [{ item: g.word, monthly: g.n(100) }] }),
  contracts: (g) => {
    const of = [
      { kind: "openapi", file: "api/shop.json" },
      { kind: "openapi", file: "api/shop.json", pointer: "/paths/~1orders/get" },
      { kind: "jsonschema", file: `schemas/${g.word}.json`, direction: "message" },
      { kind: "sample" },
    ];
    return ops.updateRelationship(g.ws, g.one(lines(g)), { contract: of.filter(() => g.n(2) === 1) });
  },
  "mark as checked": (g) => {
    const held = lines(g).flatMap((on) => storedContracts(g.idx.rel(on)).map((c) => ({ c, on })));
    const { c, on } = g.one(held);
    const r = g.idx.rel(g.one(lines(g)));
    const mark = {
      ...c,
      ...(c.kind === "sample" ? { line: on } : c.kind === "openapi" && !c.pointer ? { pointer: "/paths/~1pay/post" } : {}),
      hash: `1:${g.word}`,
      by: "Ada",
      date: "2026-12-26",
    } as StoredMark;
    writeMarks(r, [...storedMarks(r).filter((m) => contractKey(m) !== contractKey(mark)), mark]);
  },
};

/** An edit of a kind: the same choices for the same seed and the same model. `taken`: as the server has them of every version (`Drafts.decisionNumbers`). */
export const editOf =
  (kind: string, seed: number, taken: readonly string[] = []): Edit =>
  (ws, sc, decisions) => {
    const next = random(seed);
    const n = (below: number): number => Math.floor(next() * below);
    const one = <T>(list: readonly T[]): T => {
      if (!list.length) throw new ops.ModelError("There is nothing to choose from.");
      return list[n(list.length)]!;
    };
    return EDITS[kind]!({ ws, sc, decisions, idx: ops.buildIndex(ws), n, one, word: `w${seed.toString(36)}`, taken });
  };

/** The files of a model folder with their text, sorted by name. */
export function modelFiles(dir: string): [string, string][] {
  const files = ["workspace.json", "designperspectives.json", ...(fs.existsSync(path.join(dir, "decisions")) ? fs.readdirSync(path.join(dir, "decisions")).map((f) => `decisions/${f}`) : [])];
  return files
    .filter((f) => fs.existsSync(path.join(dir, f)))
    .sort()
    .map((f) => [f, fs.readFileSync(path.join(dir, f), "utf-8")]);
}
