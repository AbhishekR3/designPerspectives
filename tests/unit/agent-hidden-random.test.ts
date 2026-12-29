/** Seeded random lists of a coding agent in a draft of a project where a role has a "Cannot see" list (Wave 36): a list is refused when, made by a person and applied, it would show that role something, and only then. */

import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parseBatch } from "../../src/core/batch.js";
import { editDraft } from "../../src/core/batchEdit.js";
import { ApplyConflict, Drafts } from "../../src/core/drafts.js";
import { buildIndex, createElement, deleteElement, ModelError, storedCodePaths, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { Project, type ModelParts } from "../../src/core/project.js";
import { saveRoles } from "../../src/core/roles.js";
import { closesPath } from "../../src/core/visibility.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { change, element, line, remove, ROLES, type Ops } from "./agentDraftFixture.js";
import { tmpDir } from "./helpers.js";
import { EDITS, editOf, random, SECRET, shop } from "./visibleFixture.js";

/** A normal run; DP_SIGHT_SEEDS and DP_SIGHT_FROM ask for other and more cases. */
const SEEDS = Number(process.env.DP_SIGHT_SEEDS ?? 50);
const FROM = Number(process.env.DP_SIGHT_FROM ?? 1);
const KINDS = Object.keys(EDITS);
const PATHS = ["src", "src/web", "src/vault", "src/vault/keys.ts", "src/vault/x/y.ts", "SRC/Vault", "lib", "lib/keys", "lib/keys/a.ts", "src/sign.ts", "src/orders", "docs", "."];

/** A list of an agent's: most of it touches what is hidden, or the paths and places of it. `more`: an element that is hidden on main alone. */
function listOf(model: ModelParts, seed: number, more: string | null): Ops {
  const next = random(seed);
  const n = (below: number): number => Math.floor(next() * below);
  const one = <T>(list: readonly T[]): T => list[n(list.length)]!;
  const idx = buildIndex(model.workspace);
  const elements = [...idx.elements.keys()];
  const inMore = elements.filter((id) => more !== null && idx.parentOf(id) === more);
  const lines = [...idx.relationships.keys()];
  // Often none, so that a path does not always say what a place says too.
  const some = (): string[] => (n(2) ? PATHS.filter(() => n(4) === 0) : []);
  const out: Ops = [];
  for (let i = 0; i <= n(3); i++) {
    const special = inMore.length > 0 && n(2) === 0;
    const id = one(special ? inMore : elements);
    const kind = idx.kindOf(id);
    const about = special ? 7 : n(8);
    if (about === 0) out.push(change(id, { codePaths: some() }));
    if (about === 1 && lines.length) out.push(change(one(lines), { codePaths: some() }));
    if (about === 2 && lines.length) out.push(change(one(lines), { contract: some().map((file) => ({ kind: "openapi", file })) }));
    if (about === 3) out.push(remove(n(3) || !lines.length ? id : one(lines)));
    if (about === 4 && kind !== "person") out.push(change(id, { tags: { Access: one(["Open", "Secret", null]) } }));
    if (about === 5) out.push(line(id, one(elements), `new ${i}`, { codePaths: some() }));
    if (about === 6)
      out.push(element("container", `New ${i}`, one(elements.filter((e) => idx.kindOf(e) === "softwareSystem")), { codePaths: some(), ...(n(2) ? { tags: { Access: "Secret" } } : {}) }));
    // Removed and added again under its ID, often somewhere else.
    if (about === 7 && (kind === "component" || kind === "container")) {
      const inside = elements.filter((e) => idx.kindOf(e) === (kind === "component" ? "container" : "softwareSystem"));
      out.push(remove(id), element(kind, id, one(inside), { codePaths: some(), ...(n(4) === 0 ? { tags: { Access: "Secret" } } : {}) }));
    }
  }
  return out;
}

/** Everything that the guest sees of main, and which of these paths are closed. */
function guestSees(main: Project, paths: ReadonlySet<string>) {
  const seen = sightOf(main, SECRET).see(main);
  const keys = [...seen.units].flatMap(([k, u]) => (["el", "rel", "dec", "stk", "ack"].includes(u.t) || (u.t === "view" && u.mode === "flow") ? [k] : []));
  const closed = closesPath(seen.hidden);
  return { keys: new Set(keys), closed: [...paths].filter(closed), open: (p: string) => !closed(p) };
}

const copyOf = (dir: string): Drafts => {
  const to = tmpDir();
  fs.cpSync(dir, to, { recursive: true });
  return new Drafts(new Project(to));
};

/** Main as an apply of the draft leaves it; null when a person has to choose something first. */
function applied(drafts: Drafts, id: string): Project | null {
  try {
    drafts.apply(id);
    return new Project(drafts.main.root);
  } catch (e) {
    if (e instanceof ApplyConflict || e instanceof ModelError) return null;
    throw e;
  }
}

const tried = <T>(work: () => T): T | ModelError => {
  try {
    return work();
  } catch (e) {
    if (e instanceof ModelError) return e;
    throw e;
  }
};

describe("random lists of an agent", () => {
  it(`show a role nothing that it cannot see (seeds ${FROM} to ${FROM + SEEDS - 1})`, { timeout: 60_000 + SEEDS * 1_000 }, () => {
    vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
    const count = { refused: 0, made: 0, moved: 0, conflicts: 0, closed: 0 };
    for (let seed = FROM; seed < FROM + SEEDS; seed++) {
      const next = random(seed * 7919);
      const some = (max: number): string[] => Array.from({ length: Math.floor(next() * (max + 1)) }, () => KINDS[Math.floor(next() * KINDS.length)]!);
      // A file of the hidden box that a container, a line or a contract which everybody sees holds as well.
      const holder = [null, null, "till", "codePaths", "contract"][Math.floor(next() * 5)]!;
      const held = holder === "contract" ? { contract: [{ kind: "openapi", file: "docs/box.yaml" }] } : { codePaths: ["docs/box.yaml"] };
      const holds = (patch: Record<string, unknown>) => (ws: ModelParts["workspace"], sc: ModelParts["sidecar"]) =>
        holder === "till" ? updateElement(ws, sc, "till", patch) : holder ? updateRelationship(ws, "orders--payments", patch) : undefined;
      const main = shop((ws, sc) => {
        createElement(ws, { kind: "container", name: "Box", parentId: "shop" });
        createElement(ws, { kind: "component", name: "Pin", parentId: "box" });
        updateElement(ws, sc, "box", { tags: { Access: "Secret" } });
        createElement(ws, { kind: "container", name: "Till", parentId: "shop" });
        if (holder) updateElement(ws, sc, "box", { codePaths: ["docs/box.yaml"] });
        holds(held)(ws, sc);
      });
      saveRoles(main.root, ROLES, null);
      const drafts = new Drafts(main);
      const id = drafts.create("Payments");
      some(2).forEach((kind, i) => tried(() => drafts.get(id).edit(editOf(kind, seed * 100 + i))));
      const moves = next() < 0.4;
      if (moves) some(3).forEach((kind, i) => tried(() => main.edit(editOf(kind, seed * 100 + 50 + i))));
      const more = moves && next() < 0.6 ? ["web", "api"][Math.floor(next() * 2)]! : null;
      if (more) tried(() => main.edit((ws, sc) => updateElement(ws, sc, more, { tags: { Access: "Secret" } })));
      // A person closes that file in main, and the agent empties the box in the older draft.
      const closes = holder !== null && moves && !(tried(() => main.edit(holds(holder === "contract" ? { contract: [] } : { codePaths: [] }))) instanceof ModelError);

      // Sometimes a person took a part out of the draft, and the agent adds one with its ID.
      const away = next() < 0.15 && !tried(() => drafts.get(id).edit((ws) => void deleteElement(ws, "pin")));
      const empties = holder !== null && next() < 0.6 && buildIndex(drafts.get(id).workspace).elements.has("box") ? [next() < 0.5 ? change("box", { codePaths: [] }) : remove("box")] : [];
      const list = [...(away ? [element("component", "Pin", "api")] : []), ...listOf(drafts.get(id), seed, more), ...empties];
      if (!list.length) continue;
      const operations = parseBatch(list);
      // The same made by a person, and without it, each applied.
      const [without, withIt] = [copyOf(main.root), copyOf(main.root)];
      const byPerson = tried(() => editDraft(withIt, id, { operations, sight: null, agent: null }));
      if (byPerson instanceof ModelError) continue; // not a list that anybody can make
      const olds = [without.get(id), without.base(id), without.main].map((m) => new Set([...sightOf(without.main, SECRET).hiddenIn({ workspace: m.workspace, decisions: m.decisions }).ids]));
      const known = [without.get(id), without.base(id)].map((m) => buildIndex(m.workspace));
      const [p, q] = [applied(without, id), applied(withIt, id)];

      const byAgent = tried(() => editDraft(drafts, id, { operations, sight: null, agent: "ann" }));
      const why = byAgent instanceof ModelError ? byAgent.message : null;
      if (why !== null) expect(why, `seed ${seed}`).toMatch(/ would show .+ to people whose role cannot see it\. Only a person|^An agent does not take the tag /);
      count[why === null ? "made" : "refused"]++;
      if (!p || !q) {
        count.conflicts++;
        continue;
      }
      if (moves) count.moved++;
      const real = buildIndex(p.workspace);
      const hold = [real, buildIndex(q.workspace)].flatMap((idx) => [...idx.elements.values(), ...idx.relationships.values()].flatMap(storedCodePaths));
      const paths = new Set(["docs/box.yaml", ...PATHS, ...hold, ...hold.map((h) => `${h}/deeper.ts`)]);
      const [was, is] = [guestSees(p, paths), guestSees(q, paths)];
      const there = (key: string): boolean => {
        const at = key.slice(key.indexOf(":") + 1);
        if (key.startsWith("el:")) return real.elements.has(at);
        if (key.startsWith("rel:")) return real.relationships.has(at);
        return true;
      };
      // New in the result, and hidden in the draft or in its copy of main when it was there last.
      const again = (key: string): boolean => {
        const at = key.slice(key.indexOf(":") + 1);
        const v = known.findIndex((idx) => idx.elements.has(at) || idx.relationships.has(at));
        return v >= 0 && olds[v]!.has(at);
      };
      const isNew = (key: string): boolean => !was.keys.has(key) && (key.startsWith("stk:") || key.startsWith("dec:") || key.startsWith("view:") || there(key) || again(key));
      const shown = [...[...is.keys].filter(isNew), ...was.closed.filter(is.open)];
      if (closes && shown.includes("docs/box.yaml")) count.closed++;
      const about = `seed ${seed}: ${JSON.stringify(list)} shows ${shown.join(", ")}; the agent is told: ${why}`;
      if (shown.length) expect(why, about).not.toBeNull();
      else if (!moves) expect(why === null || why.startsWith("An agent does not take the tag"), about).toBe(true);
    }
    vi.unstubAllEnvs();
    if (SEEDS >= 50) expect(Math.min(...Object.values(count)), JSON.stringify(count)).toBeGreaterThan(2);
  });
});
