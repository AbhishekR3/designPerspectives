/** Seeded random drafts for a person whose role has a "Cannot see" list (Wave 19): whatever they may apply or update leaves the hidden part of main as it was, and nothing they are told names it. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NO_CODE } from "../../src/core/codeFiles.js";
import { syncSupersedes } from "../../src/core/decisions.js";
import { ApplyConflict, Drafts, RebaseConflict } from "../../src/core/drafts.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { canon, flatten, type Unit, type Units } from "../../src/core/modelUnits.js";
import { Project, type ModelParts } from "../../src/core/project.js";
import { needSeenStep } from "../../src/core/seenDrafts.js";
import { editSeen, HiddenPart } from "../../src/core/visibleEdit.js";
import { sightOf, type Sight } from "../../src/core/visibleModel.js";
import type { RebaseChoice } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { EDITS, editOf, random, SECRET, shop } from "./visibleFixture.js";

/** A normal run; DP_SIGHT_SEEDS and DP_SIGHT_FROM ask for other and more cases. */
const SEEDS = Number(process.env.DP_SIGHT_SEEDS ?? 60);
const FROM = Number(process.env.DP_SIGHT_FROM ?? 1);
const KINDS = Object.keys(EDITS);

const unitsOf = (m: ModelParts): Units => flatten(m.workspace, m.sidecar, m.decisions);

/** What a model holds, whatever the order of its parts and the numbers of its views, which the hidden ones among them move. What replaced a decision is as dp's next edit has it: in a chain of three it settles only then. */
function content({ workspace, sidecar, decisions }: ModelParts): Record<string, string> {
  const m = { workspace, sidecar, decisions: structuredClone(decisions) };
  syncSupersedes(m.decisions);
  const text = (u: Unit): string => (u.t === "view" ? canon({ ...u, v: { ...u.v, order: 0 } }) : canon(u));
  return Object.fromEntries([...unitsOf(m)].map(([key, u]): [string, string] => [key, text(u)]).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * What is hidden in a model, told apart here on its own and not by the code under test: the elements with the tag and all in them, their
 * lines, the steps over those, what is decided about them, the notes on a flow of such steps only. The text of each, by a name for it, in
 * the order of the names.
 */
function hiddenPart(m: ModelParts): [string, string][] {
  const units = unitsOf(m);
  const ids = new Set<string>();
  for (let more = true; more;) {
    more = false;
    for (const u of units.values()) {
      if (u.t !== "el" || ids.has(String(u.v.id))) continue;
      const tag = (u.v.properties as Record<string, string> | undefined)?.["dp.tag.Access"];
      if (tag === "Secret" || (u.parent !== null && ids.has(u.parent))) more = !!ids.add(String(u.v.id));
    }
  }
  for (const u of units.values()) if (u.t === "rel" && [u.owner, String(u.v.sourceId), String(u.v.destinationId)].some((id) => ids.has(id))) ids.add(String(u.v.id));
  const out: [string, string][] = [];
  for (const [key, u] of units) {
    if ((u.t === "el" || u.t === "rel") && ids.has(String(u.v.id))) out.push([key, canon(u)]);
    if (u.t === "dec" && u.v.affects.some((id) => ids.has(id))) out.push([key, canon({ ...u, v: { ...u.v, supersededBy: [] } })]);
    if (u.t !== "view" || u.mode !== "flow") continue;
    const steps = (u.v.relationships as { id: string; order: string }[] | undefined) ?? [];
    for (const s of steps) if (ids.has(String(s.id))) out.push([`${key} ${s.order}`, canon(s)]);
    if (!steps.length || !steps.every((s) => ids.has(String(s.id)))) continue;
    for (const [k, note] of units) if (note.t === "stk" && note.view === u.v.key) out.push([k, canon(note)]);
  }
  return out.sort(([a], [b]) => (a < b ? -1 : 1));
}

/** Every text in a value; the names of its fields are none. */
function* textsIn(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (typeof v === "object" && v !== null) for (const x of Object.values(v)) yield* textsIn(x);
}

/** The texts of the hidden part of some versions that no version as the person sees it holds: none of them may be in an answer. */
function secretsOf(versions: ModelParts[], seen: ModelParts[]): string[] {
  const open = seen.map((m) => JSON.stringify([m.workspace, m.sidecar, m.decisions])).join("\n");
  const secrets = new Set<string>();
  for (const m of versions) for (const [, text] of hiddenPart(m)) for (const t of textsIn(JSON.parse(text))) if (t.length > 3 && !open.includes(JSON.stringify(t).slice(1, -1))) secrets.add(t);
  return [...secrets];
}

interface World {
  root: string;
  main: Project;
  drafts: Drafts;
  sight: Sight;
  id: string;
}

const open = (root: string, id: string): World => {
  const main = new Project(root);
  return { root, main, drafts: new Drafts(main), sight: sightOf(main, SECRET), id };
};

/** What a person with the rule made over all seeds, by kind: a kind that is always refused tries nothing out. */
const made = new Map<string, number>();

/** A shop with a draft; main and the draft changed at random. The draft's changes are those a person with the rule can make, or now and then anybody's. */
function world(seed: number, still = false): World & { alone: boolean } {
  const next = random(seed);
  const n = (below: number): number => Math.floor(next() * below);
  const root = shop().root;
  const main = new Project(root);
  const w: World = { root, main, drafts: new Drafts(main), sight: sightOf(main, SECRET), id: "" };
  const kind = (): string => KINDS[n(KINDS.length)]!;
  const some = (project: Project, count: number, seen: boolean): void => {
    for (let done = 0, tries = 0; done < count && tries < count * 8; tries++) {
      const what = kind();
      const edit = editOf(what, n(2 ** 30), [...w.drafts.decisionNumbers()]);
      try {
        if (seen) editSeen(project, w.sight.see(project, w.drafts.base(w.id)), edit);
        else project.edit(edit);
        if (seen) made.set(what, (made.get(what) ?? 0) + 1);
        done++;
      } catch (e) {
        if (!(e instanceof ModelError)) throw e;
      }
    }
  };
  some(main, n(3), false);
  w.id = w.drafts.create("Plan", "", null, "2026-01-02"); // no day that a decision has
  const alone = still || n(4) > 0;
  some(w.drafts.get(w.id), 1 + n(4), alone);
  // What they may edit is theirs to apply, update and discard: no edit that was taken shuts them out of their own draft.
  if (alone) expect(w.drafts.info(w.id, w.sight).partial, "their own draft").toBeUndefined();
  if (!still) some(main, n(5), false);
  return { ...w, alone };
}

const copyOf = (w: World): World => {
  const root = tmpDir();
  fs.cpSync(path.join(w.root, "architecture"), path.join(root, "architecture"), { recursive: true });
  return open(root, w.id);
};

/** What came of something: its answer, or why it was refused. */
type Outcome = { ok: true; answer: unknown } | { ok: false; error: Error; said: unknown };
function outcome(work: () => unknown): Outcome {
  try {
    return { ok: true, answer: work() };
  } catch (e) {
    if (!(e instanceof ModelError || e instanceof ApplyConflict || e instanceof RebaseConflict)) throw e;
    return { ok: false, error: e, said: [e.message, e instanceof RebaseConflict ? e.preview : null, "conflicts" in e ? e.conflicts : null] };
  }
}

/** Choose something on each open row until nothing more can be chosen. */
function choices(w: World, n: (below: number) => number): RebaseChoice[] {
  const chosen = new Map<string, RebaseChoice>();
  for (let round = 0; round < 8; round++) {
    const { rows } = w.drafts.rebasePreview(w.id, [...chosen.values()], w.sight);
    const open = rows.filter((r) => r.open && r.key && r.options.length && !chosen.has(r.key));
    if (!open.length) break;
    for (const r of open) chosen.set(r.key, { key: r.key, of: r.of, take: r.options[n(r.options.length)]!.take });
  }
  return [...chosen.values()];
}

const cases = Array.from({ length: SEEDS }, (_, i) => FROM + i);
/** How often each thing happened over all seeds: a run in which nothing is ever applied proves nothing. */
const seen = { applied: 0, updated: 0, refused: 0, conflicts: 0, hiddenMoved: 0, touched: 0, stepped: 0 };

describe("a random draft in the hands of a person with a rule", () => {
  it.each(cases)("seed %i", (seed) => {
    const w = world(seed);
    const next = random(seed + 77);
    const n = (below: number): number => Math.floor(next() * below);
    const { main, drafts, sight, id } = w;
    const versions = (x: World): ModelParts[] => [x.main, x.drafts.base(id), x.drafts.get(id)].map(({ workspace, sidecar, decisions }) => ({ workspace, sidecar, decisions }));
    const real = versions(w);
    const secrets = secretsOf(real, [sight.see(main, drafts.base(id), drafts.get(id)), sight.see(drafts.base(id), drafts.get(id)), sight.see(drafts.get(id), drafts.base(id))]);
    const says = (what: string, answer: unknown): void => {
      const text = JSON.stringify(answer).replaceAll("flows with keys", ""); // dp's own words, and "keys" is the ID of a hidden part
      for (const s of secrets) expect(text.includes(JSON.stringify(s).slice(1, -1)), `${what} says "${s}": ${text.slice(0, 2000)}`).toBe(false);
    };
    const [ofMain, ofBase, ofDraft] = real.map((m) => JSON.stringify(hiddenPart(m)));
    if (ofMain !== ofBase) seen.hiddenMoved++;

    const info = drafts.info(id, sight);
    says("the list", drafts.list(sight));
    if (ofBase !== ofDraft) expect(info.partial).toBe(true);
    if (info.partial) seen.touched++;
    says("the coding plan", drafts.plan(id, null, sight));
    says("the preview of the apply", drafts.previewWithResult(id, { sight }).preview);

    const updating = copyOf(w);
    const chosen = choices(updating, n);
    says("the preview of the update", updating.drafts.rebasePreview(id, chosen, updating.sight));
    const before = hiddenPart(updating.main);
    const files = fs.readFileSync(updating.main.wsPath, "utf-8");
    const updated = outcome(() => updating.drafts.rebase(id, chosen, updating.sight));
    says("the update", updated.ok ? updated.answer : updated.said);
    expect(fs.readFileSync(updating.main.wsPath, "utf-8")).toBe(files);
    if (updated.ok) {
      seen.updated++;
      expect(info.partial).toBeUndefined();
      // The hidden part of the draft is that of main now, whatever main did to it meanwhile, and stays so when it is applied by anybody.
      expect(hiddenPart(updating.drafts.get(id))).toEqual(before);
      updating.drafts.apply(id);
      expect(hiddenPart(updating.main)).toEqual(before);
    }

    // Somebody else applies it: what the person may undo, and do again, changes nothing hidden either.
    const others = copyOf(w);
    if (outcome(() => others.drafts.apply(id)).ok) {
      for (const way of ["undo", "redo"] as const) {
        const then = hiddenPart(others.main);
        const may = outcome(() => needSeenStep(others.sight, others.main, NO_CODE, way));
        others.main.step(way);
        if (!may.ok) continue;
        seen.stepped++;
        expect(hiddenPart(others.main), way).toEqual(then);
      }
    }

    const was = hiddenPart(main);
    const ordinary = copyOf(w);
    const applied = outcome(() => drafts.applyAndReport(id, { sight }));
    says("the apply", applied.ok ? applied.answer : applied.said);
    expect(hiddenPart(main)).toEqual(was);
    if (!applied.ok) {
      expect(unitsOf(main)).toEqual(unitsOf(real[0]!));
      if (applied.error instanceof HiddenPart) seen.refused++;
      if (applied.error instanceof ApplyConflict) seen.conflicts++;
      return;
    }
    seen.applied++;
    expect(info.partial).toBeUndefined();
    // It is the apply that anybody else would have made. (Where that is one: of a flow with a hidden step, main and the draft can both have changed the steps for somebody who sees them all.)
    const other = outcome(() => ordinary.drafts.apply(id));
    if (!other.ok) return expect(other.error).toBeInstanceOf(ApplyConflict);
    const [then, ours, theirs, shown] = [real[0]!, new Project(main.root), new Project(ordinary.root), ordinary.sight.see(ordinary.main)].map(content) as Record<string, string>[];
    const onBox = (note: string | undefined): unknown => (note === undefined ? undefined : JSON.parse(note).v.on);
    for (const key of Object.keys({ ...ours, ...theirs })) {
      if (ours![key] === theirs![key]) continue;
      // When only a hidden line still brings a box to a diagram, the box is not there for them. So nor is the place that the draft gave it, and main
      // keeps its own; and a note on it stays on the diagram without it, as when the last line to a box goes.
      const [place, note] = [key.startsWith("vel:") && !(key in shown!), key.startsWith("stk:") && ours![key] === shown![key] && onBox(ours![key]) === undefined];
      if (!place && !note) continue;
      if (place) expect(ours![key], key).toBe(then![key]);
      else expect(onBox(theirs![key]), key).toBeDefined();
      delete ours![key];
      delete theirs![key];
    }
    expect(ours).toEqual(theirs);
  });

  it.each(cases)("seed %i, on a main that nobody changed since: what they were let do in the draft is theirs to apply", (seed) => {
    const { main, drafts, sight, id } = world(seed, true);
    const was = hiddenPart(main);
    const applied = outcome(() => drafts.applyAndReport(id, { sight }));
    expect(applied.ok ? null : applied.error).toBeNull();
    expect(hiddenPart(main)).toEqual(was);
  });

  it("the seeds do try it all", () => {
    if (SEEDS < 60) return;
    for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(2);
    expect(made.size, "kinds of edits").toBeGreaterThan(20);
    expect(made.get("new decision"), "decisions").toBeGreaterThan(2);
  });
});
