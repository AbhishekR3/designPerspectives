/** Boxes with no line, as the page works them out from its state (Wave 38b, MOD-16): `withoutLineIn` names the boxes that the findings of `c4/unconnected` name, or gives their reason, on the demo and on random models, and each reason comes in its order. */

import { describe, expect, it } from "vitest";
import { buildIndex, elementSummary, isUnreadList, relationshipSummary, STAGES_KEY } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { boxesWithoutLine, CATALOG_NO_LINES, NO_LINE_YET, unreadList, withoutLineIn, type BoxAt, type LineAt, type WithoutLine } from "../../src/shared/connected.js";
import { HIDDEN_NOT_CHECKED } from "../../src/shared/hidingWords.js";
import { PROJECT_PERMISSIONS } from "../../src/shared/permissions.js";
import { DEFAULT_RULES } from "../../src/shared/rules.js";
import type { AppState, Finding, FindingsResponse } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, tmpDir } from "./helpers.js";
import { box, boxes, line, model, run, system, type Obj, type Parts } from "./detectorFixture.js";
import { projectOf } from "./reviewFixture.js";
import { byHand, random, shop } from "./visibleFixture.js";

const RULE = "c4/unconnected";
const UNREAD = unreadList("stages", "dp.stages");

/** A normal run; DP_CONNECTED_SEEDS and DP_CONNECTED_FROM ask for other and more models. */
const SEEDS = Number(process.env.DP_CONNECTED_SEEDS ?? 1500);
const FROM = Number(process.env.DP_CONNECTED_FROM ?? 1);

/** What dp's own check says, in the form that the page has: the boxes in the order of the state, or the reason. */
function ofFindings(findings: readonly Finding[], notChecked: FindingsResponse["notChecked"], order: readonly string[]): WithoutLine {
  const reason = notChecked.find((n) => n.rules.includes(RULE))?.reason;
  const ids = findings.flatMap((f) => (f.rule === RULE && f.target.type === "element" ? [f.target.id] : []));
  if (reason === undefined) return { ids: order.filter((id) => ids.includes(id)) };
  expect(ids).toEqual([]);
  return { reason };
}
/** The answer of the page for a server's version, after checking that it is the one of the findings. */
async function same(c: Client, what: string): Promise<WithoutLine> {
  const [state, found] = [(await ok(c.get("/api/state"))) as AppState, (await ok(c.get("/api/findings"))) as FindingsResponse];
  const page = withoutLineIn(state);
  const own = ofFindings(
    found.findings,
    found.notChecked,
    state.elements.map((e) => e.id),
  );
  // Findings say of steps that cannot be read also when each box has a line all the same: then there is no box to name.
  if ("reason" in own && own.reason === UNREAD && "ids" in page) expect(page, what).toEqual({ ids: [] });
  else expect(page, what).toEqual(own);
  return page;
}

describe("the page and dp's own check say the same", () => {
  it("on the demo, before and after a line goes and a box comes", async () => {
    const c = client(demoDir());
    const before = await same(c, "the demo");
    expect(before).toHaveProperty("ids");
    await ok(c.post("/api/elements", { kind: "softwareSystem", name: "Lone system" }));
    expect(await same(c, "with a box")).toEqual({ ids: expect.arrayContaining(["lone-system"]) });
    const person = ((await ok(c.get("/api/state"))) as AppState).elements.find((e) => e.kind === "person")!;
    await ok(c.post("/api/relationships", { sourceId: "lone-system", destinationId: person.id, description: "Writes to" }));
    expect(await same(c, "with its line")).toEqual(before);
  });

  it("in a draft and beside a version to compare", async () => {
    const c = client(shop().root);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    await ok(c.at(`draft:${id}`).post("/api/elements", { kind: "person", name: "Auditor" }));
    expect(await same(c.at(`draft:${id}`), "the draft")).toEqual({ ids: ["auditor"] });
    expect(await same(c.at(`draft:${id}`, "base"), "the draft, compared")).toEqual({ ids: ["auditor"] });
    expect(await same(c, "main")).toEqual({ ids: [] });
  });

  /**
   * A model with nested boxes, and lines and steps as an edited file can have them: to a box around it, to itself, to and from what is
   * not there, and with steps by anybody, by nobody and by things that are no step.
   */
  function anyModel(seed: number, noStep: readonly unknown[] = [{ elementId: "gone" }, { elementId: 7 }, "s0", 7, null]): Parts {
    const next = random(seed);
    const n = (below: number): number => Math.floor(next() * below);
    const one = <T>(list: readonly T[]): T => list[n(list.length)]!;
    const ids: string[] = ["shop"];
    const make = (prefix: string, count: number, more: (id: string) => Obj = () => ({})): Obj[] =>
      Array.from({ length: count }, (_v, i) => {
        const id = `${prefix}${i}`;
        ids.push(id);
        return box(id, {}, more(id));
      });
    const inside = (id: string): Obj => ({ containers: make(`${id}-c`, n(4), (c) => ({ components: make(`${c}-p`, n(3)) })) });
    const [people, containers, systems] = [make("ana", n(3)), make("api", n(3), (c) => ({ components: make(`${c}-p`, n(3)) })), make("s", 1 + n(4), inside)];
    const around = (id: string): string => id.replace(/-[a-z]\d+$/, "");
    const stages = (): Obj => {
      const kind = n(10);
      if (kind < 6) return {};
      if (kind === 6) return { stages: one(["{broken", '{"elementId":"s0"}', '"s0"', "7"]) };
      return {
        stages: Array.from({ length: 1 + n(3) }, (_v, i) =>
          one<unknown>([{ id: `st-${i}`, name: "Step", elementId: one(ids) }, { id: `st-${i}`, name: "Step", elementId: one(ids) }, { id: `st-${i}`, name: "Step" }, ...noStep]),
        ),
      };
    };
    // Few lines, so that many boxes are left without one; in some models none at all.
    const lines = Array.from({ length: n(4) ? n(ids.length) : 0 }, () => {
      const from = one(ids);
      const to = one([one(ids), one(ids), one(ids), around(from), from, "gone"]);
      return line(from, to, {}, {}, stages());
    });
    return { people, containers, systems, lines };
  }

  /** A line that starts at a box that is not there: only a file edited by hand has one. */
  const [asks] = model({ systems: [box("s0")], lines: [line("s0", "shop")] }).model.softwareSystems[1]!.relationships;
  const fromNowhere = { ...asks!, id: "from-nowhere", sourceId: "gone", destinationId: "s0" };

  it("on random models, whatever is in them", () => {
    const seen = { alone: 0, all: 0, none: 0, unread: 0 };
    for (let seed = FROM; seed < FROM + SEEDS; seed++) {
      const parts = anyModel(seed);
      const ws = model(parts);
      if (seed % 5 === 0) ws.model.softwareSystems[0]!.relationships.push(fromNowhere);
      const idx = buildIndex(ws);
      const elements = [...idx.elements.keys()].map((id) => elementSummary(idx, id));
      // As the state has them.
      const page = withoutLineIn({ elements, relationships: [...idx.relationships.values()].map(relationshipSummary) });
      const said = (): WithoutLine => {
        const { items, notChecked } = run(ws, DEFAULT_RULES);
        return ofFindings(
          items.map((i) => i.finding),
          notChecked,
          elements.map((e) => e.id),
        );
      };
      const own = said();
      // Where steps cannot be read, a box is left to ask about only when the readable rest of the model has one without a line.
      for (const r of buildIndex(ws).relationships.values()) if (isUnreadList(r, STAGES_KEY)) delete r.properties![STAGES_KEY];
      const rest = said();
      expect(page, `seed ${seed}`).toEqual("reason" in own && own.reason === UNREAD && "ids" in rest && !rest.ids.length ? rest : own);
      if ("ids" in page) seen[page.ids.length ? "alone" : "all"]++;
      else seen[page.reason === UNREAD ? "unread" : "none"]++;
      if ("reason" in page) expect([UNREAD, NO_LINE_YET], `seed ${seed}`).toContain(page.reason);
    }
    // Every kind of answer came up, so none of them is the same by chance.
    if (SEEDS >= 1000) for (const [kind, count] of Object.entries(seen)) expect(count, kind).toBeGreaterThan(10);
  });

  it("on some of them as files, through the server", async () => {
    for (let seed = 1; seed <= 25; seed++) {
      const parts = anyModel(seed, [{ elementId: "gone" }]);
      for (const l of parts.lines!) if (l.destinationId === "gone") delete l.properties;
      const root = projectOf(parts);
      if (seed % 5 === 0)
        byHand(new Project(root), (ws) => {
          const [first] = ws.model.softwareSystems;
          first.relationships = [...(first.relationships ?? []), fromNowhere];
        });
      await same(client(root), `seed ${seed}`);
    }
  });
});

describe("why no box is named", () => {
  const LONE: Parts = { systems: [box("bank"), box("east"), box("west")], lines: [line("east", "west"), line("east", "shop")] };

  it("the shared catalog of a hub, whatever is in it; its projects are looked at", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const { app } = createHubApp(dir);
    const at = (id: string): Client => new Client("", {}, app, { "X-DP-Project": id });
    expect(await same(at("catalog"), "the catalog")).toEqual({ reason: CATALOG_NO_LINES });
    for (const name of ["Left", "Right"]) await ok(at("catalog").post("/api/elements", { kind: "softwareSystem", name }));
    await ok(at("catalog").post("/api/relationships", { sourceId: "left", destinationId: "right", description: "Sends orders" }));
    expect(await same(at("catalog"), "the catalog with a line")).toEqual({ reason: CATALOG_NO_LINES });
    for (const id of ["onboarding", "payments"]) expect(await same(at(id), id)).toHaveProperty("ids");
  });

  it('a person whose role has a "Cannot see" list gets the reason and no box, also where nothing hidden has a part in it', async () => {
    const { root } = shop();
    saveRoles(root, [...presetRoles(), { id: "part", name: "The part", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee: ["Access: Secret"] }], null);
    const c = client(root, {
      users: [
        { name: "ada", role: "architect" },
        { name: "gina", role: "part" },
      ],
    });
    const [ada, gina] = [await c.as("ada"), await c.as("gina")];
    await ok(ada.post("/api/elements", { kind: "person", name: "Auditor" }));
    expect(await same(ada, "ada")).toEqual({ ids: ["auditor"] });
    expect(await same(gina, "gina")).toEqual({ reason: HIDDEN_NOT_CHECKED });
  });

  it("a model with boxes and no line yet; one without a box has nothing to say", async () => {
    expect(await same(client(projectOf({ people: boxes("ana") })), "no line")).toEqual({ reason: NO_LINE_YET });
    expect(withoutLineIn({ elements: [], relationships: [] })).toEqual({ ids: [] });
  });

  it("steps that cannot be read count only while a box is without a line, since it may do one of them", async () => {
    const broken = (parts: Parts): Parts => ({ ...parts, lines: [...parts.lines!, line("west", "east", {}, {}, { stages: "{broken" })] });
    expect(await same(client(projectOf(LONE)), "read")).toEqual({ ids: ["bank"] });
    expect(await same(client(projectOf(broken(LONE))), "not read")).toEqual({ reason: UNREAD });
    const { systems, lines } = LONE;
    const all = client(projectOf(broken({ systems, lines: [...lines!, line("bank", "west")] })));
    expect(withoutLineIn(await ok(all.get("/api/state")))).toEqual({ ids: [] });
  });

  it("come in the order of the rule: the catalog, then what the person cannot see, then no line, then steps that cannot be read", () => {
    const element = (id: string) => ({ id, parentId: null }) as AppState["elements"][number];
    const relationship = (more: object) => ({ sourceId: "a", destinationId: "b", stages: [], ...more }) as unknown as AppState["relationships"][number];
    const elements = [element("a"), element("b"), element("lone")];
    const unread = [relationship({ stagesUnread: true })];
    const everything = { elements, relationships: unread, noLinesExpected: true, partial: { roleName: "Guest" } } as unknown as Pick<
      AppState,
      "elements" | "relationships" | "noLinesExpected" | "partial"
    >;
    const { noLinesExpected: _catalog, ...seenInPart } = everything;
    const { partial: _partial, ...whole } = seenInPart;
    expect(withoutLineIn(everything)).toEqual({ reason: CATALOG_NO_LINES });
    expect(withoutLineIn({ ...everything, relationships: [] })).toEqual({ reason: CATALOG_NO_LINES });
    expect(withoutLineIn(seenInPart)).toEqual({ reason: HIDDEN_NOT_CHECKED });
    expect(withoutLineIn({ ...seenInPart, relationships: [] })).toEqual({ reason: HIDDEN_NOT_CHECKED });
    expect(withoutLineIn({ ...whole, relationships: [] })).toEqual({ reason: NO_LINE_YET });
    expect(withoutLineIn(whole)).toEqual({ reason: UNREAD });
    expect(withoutLineIn({ ...whole, relationships: [relationship({})] })).toEqual({ ids: ["lone"] });
  });

  it("a list of steps with nothing in one place, as only a file edited by hand has it: the page still opens, and the other steps count", async () => {
    const c = client(projectOf({ ...LONE, lines: [...LONE.lines!, line("west", "east", {}, {}, { stages: JSON.stringify([null, { id: "st-1", name: "Step", elementId: "bank" }]) })] }));
    expect(await same(c, "nothing in one place")).toEqual({ ids: [] });
  });

  it("the state says that steps cannot be read only of the line they are in, and still lists the others", async () => {
    const c = client(
      projectOf({
        systems: [box("east"), box("west"), system("mail", "smtp")],
        lines: [line("east", "west", {}, {}, { stages: "{broken" }), line("west", "east"), line("east", "smtp", {}, {}, { stages: [] })],
      }),
    );
    const { relationships } = (await ok(c.get("/api/state"))) as AppState;
    expect(relationships.map((r) => [r.id, r.stagesUnread, r.stages])).toEqual([
      ["east--west", true, []],
      ["east--smtp", undefined, []],
      ["west--east", undefined, []],
    ]);
  });
});

describe("the rule by itself", () => {
  /** `mail` holds `smtp`, which holds `queue` and `out`; `bank` stands beside it. */
  const BOXES: BoxAt[] = [
    { id: "mail", parentId: null },
    { id: "smtp", parentId: "mail" },
    { id: "queue", parentId: "smtp" },
    { id: "out", parentId: "smtp" },
    { id: "bank", parentId: null },
  ];
  const at = (sourceId: string, destinationId: string, ...doneBy: string[]): LineAt => ({ sourceId, destinationId, doneBy });
  const ALL = BOXES.map((b) => b.id);

  it.each<[string, LineAt[], string[]]>([
    ["no line", [], ALL],
    ["a line to the outside, for all the boxes around its end", [at("queue", "bank")], ["out"]],
    ["one from the outside just the same", [at("bank", "queue")], ["out"]],
    ["a line between two parts of a box says nothing of the box", [at("queue", "out")], ["mail", "smtp", "bank"]],
    ["a line to itself", [at("bank", "bank")], ALL],
    ["a line to a box around it, one or two up, and back", [at("queue", "smtp"), at("queue", "mail"), at("mail", "queue")], ALL],
    ["an end that is gone counts for the other one", [at("queue", "gone"), at("gone", "bank")], ["out"]],
    ["both ends gone", [at("gone", "lost")], ALL],
    ["a step, for all the boxes around who does it, on a line that says nothing itself", [at("bank", "bank", "queue")], ["out", "bank"]],
    ["a step on a line whose end is gone", [at("bank", "gone", "queue")], ["out"]],
    ["a step by nobody that is there", [at("bank", "bank", "gone")], ALL],
  ])("%s", (_what, lines, alone) => {
    expect(boxesWithoutLine(BOXES, lines)).toEqual(alone);
  });

  it("boxes that are inside each other, as only a broken file has them, do not hold it up", () => {
    const loop: BoxAt[] = [
      { id: "a", parentId: "b" },
      { id: "b", parentId: "a" },
      { id: "c", parentId: "gone" },
    ];
    expect(boxesWithoutLine(loop, [at("a", "x")])).toEqual(["c"]);
    expect(boxesWithoutLine(loop, [at("c", "a")])).toEqual([]);
  });
});
