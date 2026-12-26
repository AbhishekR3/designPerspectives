/** Findings for a person whose role has a "Cannot see" list (Wave 19): every finding they are told is one that the checks make of the parts they see alone, word for word, over random models with every preset on; and nothing of a hidden part, its files or its decisions is told. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createDecision } from "../../src/core/decisions.js";
import { computeFindings } from "../../src/core/findingChecks.js";
import { hidesIn } from "../../src/core/findings.js";
import { createFlow, updateFlow } from "../../src/core/flows.js";
import { buildIndex, DATA_KEY, getJson } from "../../src/core/modelEdits.js";
import { modelRun } from "../../src/core/modelRun.js";
import { initProject, Project } from "../../src/core/project.js";
import { changeRules } from "../../src/core/rules/settings.js";
import { sightOf, type VisibleModel } from "../../src/core/visibleModel.js";
import { HIDDEN_NOT_CHECKED } from "../../src/shared/hidingWords.js";
import { PRESET_IDS, RULE_IDS, ruleDef } from "../../src/shared/rules.js";
import { box, flow, line, model, type Obj } from "./detectorFixture.js";
import { brokenShop, inputOf, put } from "./findingsFixture.js";
import { tmpDir } from "./helpers.js";
import { byHand, random, SECRET, shop } from "./visibleFixture.js";

/** Whether a text has a name or an ID in it as a whole word: "k1" is not in "k1x0". */
const names = (text: string, name: string): boolean => new RegExp(`(?<![\\w])${name}(?![\\w])`).test(text);

describe("random models with every preset on", () => {
  const ASSETS = ["orders", "cards", "people", "t1", "t2"];
  const SYMBOLS = ["web", "mobile", "service", "service", "gateway", "database", "database", "queue", "queue", ""];
  const LETTERS = ["C", "R", "U", "D", "CR", "RU", "CRUD", "old"];

  /** Boxes with symbols, data and layers, some of them hidden, with lines between them that have letters or none, two flows and three decisions. */
  function draw(project: Project, seed: number): VisibleModel {
    const next = random(seed);
    const n = (below: number): number => Math.floor(next() * below);
    const one = <T>(list: readonly T[]): T => list[n(list.length)]!;
    const tags = (hidden: number): Obj => ({ ...(next() < hidden ? { "tag.Access": "Secret" } : {}), "tag.Layer": one(["Top", "Middle", "Bottom"]) });
    const components: string[] = [];
    const containers = Array.from({ length: 4 + n(6) }, (_, i): Obj => {
      const id = `k${i}`;
      const archType = one(SYMBOLS);
      const data = ["database", "queue", "service"].includes(archType)
        ? ASSETS.filter(() => next() < 0.4).map((name) => ({ name, kind: archType === "queue" ? "topic" : "table", sensitive: name === "cards" }))
        : [];
      const inside = next() < 0.4 ? [`${id}x0`, `${id}x1`] : [];
      components.push(...inside);
      return box(
        id,
        { ...(archType ? { archType } : {}), ...(data.length ? { data } : {}), ...tags(0.2) },
        { name: `${one(["Order Manager", "Box"])} ${id}`, components: inside.map((x) => box(x, tags(0.15))) },
      );
    });
    const people = [box("ana", {}, next() < 0.5 ? { location: "External" } : {}), box("bob", tags(0.3))];
    const systems = [box("bank", tags(0.3), { location: "External" }), box("mail", {}, { containers: [box("smtp", tags(0.2)), box("imap")] })];
    const parentOf = (id: string): string | null => (/^k\dx/.test(id) ? id.slice(0, 2) : /^k\d/.test(id) ? "shop" : ["smtp", "imap"].includes(id) ? "mail" : null);
    const within = (id: string, of: string): boolean => id === of || (parentOf(id) !== null && within(parentOf(id)!, of));
    const boxes = containers.map((c) => String(c.id));
    const ends = ["ana", "bob", "bank", "mail", "smtp", "imap", "shop", ...boxes, ...boxes, ...components];
    const lines = Array.from({ length: 8 + n(22) }, () => [one(ends), one(ends)] as const).flatMap(([from, to]) => {
      if (within(from, to) || within(to, from)) return [];
      const at = containers.find((c) => within(to, String(c.id)));
      const held = at ? getJson<{ name: string }>(at as never, DATA_KEY).map((d) => d.name) : [];
      const access = Object.fromEntries(held.filter(() => next() < 0.6).map((name) => [name, one(LETTERS)]));
      return [line(from, to, access, { technology: one(["HTTPS", "HTTP", "AMQP", "", "JDBC"]) })];
    });
    const drawn = [...buildIndex(model({ people, containers, systems, lines })).relationships.keys()];
    const flows = drawn.length
      ? ["f1", "f2"].map((key) =>
          flow(
            key,
            Array.from({ length: 5 }, () => one(drawn)),
          ),
        )
      : [];
    const made = model({ people, containers, systems, lines, flows });
    const numbers = RULE_IDS.flatMap((id) => {
      const limits = (ruleDef(id).params ?? []).filter((p) => p.kind === "number").map((p) => [p.id, 2 + n(2)]);
      return limits.length ? [[id, { params: Object.fromEntries(limits) }]] : [];
    });
    project.edit((ws, sc, decisions) => {
      ws.model = made.model;
      ws.views = made.views;
      sc.tagGroups = Object.entries({ Access: ["Secret"], Layer: ["Top", "Middle", "Bottom"] }).map(([name, values]) => ({ name, values: values.map((v) => ({ name: v, color: "#aabbcc" })) }));
      changeRules(sc, { presets: Object.fromEntries(PRESET_IDS.map((id) => [id, true])), overrides: { ...Object.fromEntries(numbers), "structure/layers": { params: { group: "Layer" } } } });
      decisions.length = 0;
      for (let i = 0; i < 3; i++) createDecision(decisions, { title: `Decision ${i}`, affects: [one(ends), ...(drawn.length && n(2) ? [one(drawn)] : [])], status: "accepted", date: "2026-12-01" });
    });
    return sightOf(project, SECRET).see(project);
  }

  it("what is told is told of the seen part alone, and names nothing hidden", { timeout: 60_000 }, () => {
    const root = tmpDir();
    initProject(root, { name: "Shop" });
    const project = new Project(root);
    const [told, left] = [new Map<string, number>(), new Set<string>()];
    for (let seed = 1; seed <= 200; seed++) {
      const view = draw(project, seed);
      expect(view.hidden.everything).toBe(false);
      const { run } = modelRun(view);
      const { workspace, decisions, sidecar } = view;
      const alone = modelRun({ workspace, decisions, sidecar, readOnly: true, revision: "", loadErrors: [], reloadIfChanged: () => false }).run;
      const known = new Map(alone.items.map((i) => [i.finding.id, i.finding]));
      const hidden = [...view.hidden.elements].map((id) => buildIndex(project.workspace).el(id).name);
      for (const { finding } of run.items) {
        expect(finding, `seed ${seed}`).toEqual(known.get(finding.id));
        const text = JSON.stringify(finding);
        expect(
          [...view.hidden.ids, ...hidden].filter((word) => names(text, word)),
          `seed ${seed}: ${text}`,
        ).toEqual([]);
        told.set(finding.rule, (told.get(finding.rule) ?? 0) + 1);
      }
      for (const { reason } of run.notChecked)
        expect(
          hidden.filter((name) => names(reason, name)),
          `seed ${seed}: ${reason}`,
        ).toEqual([]);
      const shown = new Set(run.items.map((i) => i.finding.id));
      for (const { finding } of modelRun(project).run.items) if (!shown.has(finding.id)) left.add(finding.rule);
    }
    // The models are varied enough: nearly every detector found something that was told, and something that was not.
    expect(told.size).toBeGreaterThan(18);
    expect(left.size).toBeGreaterThan(18);
  });
});

describe("the shop with one of every warning, one part hidden after the other", () => {
  const PATHS: Record<string, RegExp> = { api: /src\/(api|none)|\.secret|architecture\/import/, cart: /src\/api\/a\.ts/, cards: /src\/link|card numbers|audit log|coupons/ };
  for (const id of ["ana", "api", "cart", "cards"]) {
    it(`${id}: neither it, nor its files, data and lines`, () => {
      const dir = brokenShop();
      put(dir, id, "dp.tag.Access", "Secret");
      const project = new Project(dir);
      const { hidden } = sightOf(project, SECRET).see(project);
      expect(hidden.elements.has(id)).toBe(true);
      const all = new Map(computeFindings(inputOf(dir)).items.map((i) => [i.finding.id, i.finding]));
      const run = computeFindings(inputOf(dir, { hidden }));
      expect(run.items.length).toBeLessThan(all.size);
      const name = buildIndex(project.workspace).el(id).name;
      for (const { finding } of run.items) {
        expect(finding).toEqual(all.get(finding.id));
        const text = JSON.stringify(finding);
        expect(names(text, name) || names(text, id), text).toBe(false);
        if (PATHS[id]) expect(text).not.toMatch(PATHS[id]);
      }
      for (const { reason } of run.notChecked) expect(names(reason, name) || !!PATHS[id]?.test(reason), reason).toBe(false);
      // Whether something else uses a stored file is not known to someone who does not see everything.
      expect(run.items.map((i) => i.finding.rule)).not.toContain("attachment/unused");
      expect(run.notChecked.find((x) => x.rules.includes("attachment/unused"))?.reason).toBe(HIDDEN_NOT_CHECKED);
    });
  }

  it("a link into a hidden part's files: what is in the file is not told through the link's name", () => {
    const dir = brokenShop();
    fs.symlinkSync("../worker/w.ts", path.join(dir, "src/api/side.ts"));
    // The worker's files are those of Cards, which is hidden; the API, which is seen, pins a name in one of them through the link.
    put(dir, "cards", "dp.code.paths", ["src/worker"]);
    put(dir, "cards", "dp.tag.Access", "Secret");
    put(dir, "api", "dp.code.key", [{ path: "src/api/side.ts", name: "guessed" }]);
    const project = new Project(dir);
    const { hidden } = sightOf(project, SECRET).see(project);
    const found = (over = {}) => computeFindings(inputOf(dir, over)).items.filter((i) => JSON.stringify(i.finding).includes("side.ts"));
    expect(found().map((i) => i.finding.rule)).toContain("key-code/name-missing");
    expect(found({ hidden })).toEqual([]);
  });

  it("a flow of another program, whose key reads like that of a diagram, is told of like any other", () => {
    const project = shop();
    project.edit((ws) => updateFlow(ws, createFlow(ws, "Pay"), { steps: [{ relationshipId: "payments--bank", description: "Pay" }] }));
    const keyed = byHand(project, (ws) => {
      for (const v of ws.views.dynamicViews) if (v.key === "flow-pay") v.key = "components-pay";
    });
    const index = buildIndex(keyed.workspace);
    const hides = hidesIn(keyed.workspace, index, sightOf(keyed, SECRET).see(keyed).hidden)!;
    expect(["components-pay", "flow-unlock", "components-vault", "components-gone", "flow-gone"].map(hides.diagram)).toEqual([false, true, true, true, true]);
  });

  it("a decision about something the model does not have is not told of: nothing says whether it is hidden or gone", () => {
    const dir = brokenShop();
    put(dir, "cards", "dp.tag.Access", "Secret");
    const project = new Project(dir);
    const { hidden } = sightOf(project, SECRET).see(project);
    const rules = (over = {}) => computeFindings(inputOf(dir, over)).items.map((i) => i.finding.rule);
    expect(rules()).toContain("decision/about-gone");
    expect(rules({ hidden })).not.toContain("decision/about-gone");
  });
});
