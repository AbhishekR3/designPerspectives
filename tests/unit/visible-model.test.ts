/** A version of the model as a role sees it (Wave 19): what is left out, what is cleaned, the marks, and that it follows the real version. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { ACKS_KEY, findingId } from "../../src/core/ackData.js";
import { blankDecision, updateDecision } from "../../src/core/decisions.js";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import { diagram, diagramRefs, setPositions } from "../../src/core/diagrams.js";
import { diffModels } from "../../src/core/diff.js";
import { listFlows } from "../../src/core/flows.js";
import { buildIndex, createRelationship, DP_PROPERTY_KEYS, getJson, ModelError, setJson, setProp, setStyle, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { flatten, sameUnit } from "../../src/core/modelUnits.js";
import { FileSnapshot, Project } from "../../src/core/project.js";
import { addSticky } from "../../src/core/stickies.js";
import { readStickies, STICKIES_KEY } from "../../src/core/stickyData.js";
import { stableJson } from "../../src/core/util.js";
import { CLEANED, isVisibleModel, realOf, sightOf, type VisibleModel } from "../../src/core/visibleModel.js";
import { allViews, dumpWorkspace, type Workspace } from "../../src/core/workspace.js";
import { CANNOT_FILTER } from "../../src/shared/hidingWords.js";
import type { ObjectTarget } from "../../src/shared/types.js";
import { demoDir, tmpDir } from "./helpers.js";
import { byHand, editOf, EDITS, random, ruleOf, SECRET, shop } from "./visibleFixture.js";

const seen = (p: Project, rule = SECRET): VisibleModel => sightOf(p, rule).see(p);
const view = (ws: Workspace, key: string): ReturnType<typeof allViews>[number] => allViews(ws).find((v) => v.key === key)!;
/** What a version holds for a person, as one text. */
const heldBy = (v: VisibleModel): string => [dumpWorkspace(v.workspace), stableJson(v.sidecar), JSON.stringify(v.decisions), JSON.stringify(v.marks), v.loadErrors.join("\n")].join("\n");
/** Everything a person could read of a version, as one text. */
const textOf = (v: VisibleModel): string => `${heldBy(v)}\n${v.revision}`;

const el = (id: string): ObjectTarget => ({ type: "element", id });
const PROJECT: ObjectTarget = { type: "project" };

describe("the table of what may name something hidden", () => {
  it("has every dp.* key", () => {
    expect(Object.keys(CLEANED.property).sort()).toEqual([...DP_PROPERTY_KEYS].sort());
  });

  it("has every part of designperspectives.json", () => {
    expect(Object.keys(CLEANED.sidecar).sort()).toEqual([...new Set([...Object.keys(emptySidecar()), "pinned", "rules"])].sort());
  });

  // Every field of a decision and every kind of unit is there, or the table does not compile; here, that those in use are.
  it("has every field of a decision and every kind of unit that the demo holds", () => {
    const p = new Project(demoDir({ withSampleNotes: true, withSampleAttachments: true }));
    for (const d of [...p.decisions, blankDecision("0001", "a.md", "A")]) for (const field of Object.keys(d)) expect(CLEANED.decision, field).toHaveProperty(field);
    const kinds = new Set([...flatten(p.workspace, p.sidecar, p.decisions).values()].map((u) => u.t));
    expect(kinds.size).toBeGreaterThan(9);
    for (const t of kinds) expect(CLEANED.unit, t).toHaveProperty(t);
  });

  it("says of each entry what it may name", () => {
    for (const part of Object.values(CLEANED)) for (const [key, entry] of Object.entries(part)) expect(entry.names, key).toMatch(/\w/);
  });
});

describe("a version without its hidden parts", () => {
  it("does not hold a word of them", () => {
    const text = textOf(seen(shop()));
    for (const word of ["vault", "keys", "Lock", "unlock", "Unlock", "sign.ts", "0002", "0005", "Lose"]) expect(text, word).not.toContain(word);
    for (const word of ["The page", "The payments", "Order first", "Buy"]) expect(text).toContain(word);
  });

  it("with nothing hidden is the version as an edit would leave it", () => {
    const p = new Project(demoDir({ withSampleNotes: true, withSampleAttachments: true }));
    p.edit(() => undefined);
    const v = seen(p, ruleOf("nobody"));
    const units = flatten(p.workspace, p.sidecar, p.decisions);
    expect([...v.units.keys()].filter((k) => !units.has(k))).toEqual([]);
    expect([...units.keys()].filter((k) => !v.units.has(k))).toEqual([]);
    for (const [key, u] of units) expect(sameUnit(u, v.units.get(key)), key).toBe(true);
    expect(v.cleaned.size).toBe(0);
    expect(v.marks).toEqual({ elements: [], flows: [] });
    expect(v.loadErrors).toEqual(p.loadErrors);
  });

  it("draws no line to them on any level", () => {
    const p = shop((ws) => void createRelationship(ws, { sourceId: "customer", destinationId: "keys", description: "asks" }));
    const v = seen(p);
    const drawn = (m: { workspace: Workspace }, key: string): string[] => diagram(m.workspace, key)!.edges.map((e) => `${e.source}>${e.target}`);
    // The customer has two lines into the shop, one of them to the keys: the line of the context diagram stays and names one.
    expect(drawn(p, "context-shop")).toContain("customer>shop");
    const line = diagram(v.workspace, "context-shop")!.edges.find((e) => e.source === "customer")!;
    expect(JSON.stringify(line)).toContain("customer--page");
    expect(JSON.stringify(line)).not.toContain("keys");
    // The bank is reached from the keys and from the payments.
    expect(drawn(v, "containers-shop").sort()).toEqual(["api>bank", "customer>web", "web>api"]);
    expect(drawn(p, "containers-shop")).toContain("vault>bank");
    expect(diagram(v.workspace, "components-vault")).toBeNull();
    expect(diagramRefs(buildIndex(v.workspace)).map((r) => r.key)).not.toContain("components-vault");
  });

  it("has no line at all where only hidden parts were connected", () => {
    const p = shop(
      (ws) =>
        void (buildIndex(ws).el("payments").relationships = buildIndex(ws)
          .el("payments")
          .relationships.filter((r) => r.destinationId !== "bank")),
    );
    expect(diagram(p.workspace, "landscape")!.edges.map((e) => `${e.source}>${e.target}`)).toContain("shop>bank");
    const v = seen(p);
    expect(diagram(v.workspace, "landscape")!.edges.map((e) => `${e.source}>${e.target}`)).not.toContain("shop>bank");
    expect(v.marks.elements).toContain("bank");
  });

  it("leaves the places of what is shown, and forgets those of what is not", () => {
    const at = { web: { x: 10, y: 20 }, vault: { x: 300, y: 40 }, api: { x: 500, y: 60 } };
    const v = seen(shop((ws) => setPositions(ws, "containers-shop", at)));
    const spots = view(v.workspace, "containers-shop").elements;
    expect(spots.find((e) => e.id === "web")).toMatchObject({ x: 20, y: 40 });
    expect(spots.map((e) => e.id)).not.toContain("vault");
  });

  it("has the styles, sizes and line layouts of what is shown", () => {
    const p = shop((ws, sc) => {
      for (const id of ["vault", "page", "orders--vault", "page--orders"]) setStyle(ws, sc, id, { fill: "#112233" });
      sc.layouts["containers-shop"] = {
        sizes: { vault: { w: 200, h: 90 }, web: { w: 210, h: 90 } },
        edges: { "derived:api->vault": { labelT: 0.3 }, "derived:web->api": { labelT: 0.4 } },
        positions: {},
      };
      sc.layouts["components-vault"] = { sizes: { keys: { w: 200, h: 90 } }, edges: {}, positions: {}, lineShape: "curved" };
    });
    expect(Object.keys(p.sidecar.layouts).sort()).toEqual(["components-vault", "containers-shop"]);
    const { sidecar } = seen(p);
    expect(Object.keys(sidecar.styles).sort()).toEqual(["page", "page--orders"]);
    expect(Object.keys(sidecar.layouts)).toEqual(["containers-shop"]);
    expect(sidecar.layouts["containers-shop"]).toMatchObject({ sizes: { web: { w: 210, h: 90 } }, edges: { "derived:web->api": { labelT: 0.4 } } });
    expect(JSON.stringify(sidecar.layouts)).not.toContain("vault");
  });
});

describe("a flow", () => {
  it("loses the hidden steps; the rest are numbered again, each with its own sample", () => {
    const [flow, ...others] = listFlows(seen(shop()).workspace);
    expect(others).toEqual([]);
    expect(flow!.steps.map((s) => [s.relationshipId, s.description, s.example])).toEqual([
      ["customer--page", "Step 1", `{"step": 1}`],
      ["page--orders", "Step 3", `{"step": 3}`],
      ["payments--bank", "Step 5", `{"step": 5}`],
    ]);
    expect(view(seen(shop()).workspace, "flow-buy").relationships.map((s) => s.order)).toEqual(["1", "2", "3"]);
  });

  it("of another program shows no gap either", () => {
    const p = byHand(shop(), (ws) => {
      const flow = ws.views.dynamicViews.find((v: { key: string }) => v.key === "flow-buy");
      delete flow.properties["dp.flow"];
      // Stored in another order than the steps are taken, and with a number that is no number.
      flow.relationships = [flow.relationships[4], flow.relationships[1], flow.relationships[0], { ...flow.relationships[2], order: "3a" }];
    });
    const steps = view(seen(p).workspace, "flow-buy").relationships;
    expect(steps.map((s) => [s.id, s.order])).toEqual([
      ["customer--page", "1"],
      ["payments--bank", "2"],
      ["page--orders", "3"],
    ]);
    expect(JSON.stringify(view(seen(p).workspace, "flow-buy").properties)).not.toContain('step\\\\\\": 2');
  });

  it("of another program that lost no step is as it was", () => {
    const p = byHand(shop(), (ws) => {
      const flow = ws.views.dynamicViews.find((v: { key: string }) => v.key === "flow-buy");
      delete flow.properties["dp.flow"];
      flow.relationships = [
        { ...flow.relationships[0], order: "2.5" },
        { ...flow.relationships[4], order: "7" },
      ];
    });
    expect(view(seen(p).workspace, "flow-buy").relationships.map((s) => s.order)).toEqual(["2.5", "7"]);
    expect(seen(p).marks.flows).toEqual([]);
  });

  it("with no step left is gone, and one that never had a step stays", () => {
    const v = seen(byHand(shop(), (ws) => ws.views.dynamicViews.push({ key: "flow-new", title: "New", properties: { "dp.flow": "true" }, relationships: [], elements: [] })));
    expect(listFlows(v.workspace).map((f) => f.key)).toEqual(["flow-buy", "flow-new"]);
    expect(v.marks.flows).toEqual(["flow-buy"]);
  });
});

describe("sticky notes", () => {
  const noted = (): Project =>
    shop((ws) => {
      addSticky(ws, "containers-shop", { text: "Free words", x: 1, y: 2 }, { id: "st-free" });
      addSticky(ws, "containers-shop", { text: "On the web", x: 1, y: 2, on: "web" }, { id: "st-web" });
      addSticky(ws, "containers-shop", { text: "Combination 1234", x: 1, y: 2, on: "vault" }, { id: "st-vault" });
      addSticky(ws, "components-api", { text: "Signed with 5678", x: 1, y: 2, on: "orders--payments" }, { id: "st-line" });
      addSticky(ws, "components-vault", { text: "Inside 9999", x: 1, y: 2 }, { id: "st-inside" });
      addSticky(ws, "flow-buy", { text: "In the flow", x: 1, y: 2, on: "vault" }, { id: "st-flow" });
    });

  it("on something hidden go with it, and never come free with their words", () => {
    const v = seen(noted());
    expect(readStickies(view(v.workspace, "containers-shop")).map((s) => s.id)).toEqual(["st-free", "st-web"]);
    expect(readStickies(view(v.workspace, "components-api")).map((s) => s.id)).toEqual(["st-line"]);
    const text = textOf(v);
    for (const words of ["Combination", "Inside", "In the flow"]) expect(text).not.toContain(words);
  });

  it("not stored as dp writes them are left out whole", () => {
    const p = byHand(noted(), (ws) => {
      const v = ws.views.containerViews.find((x: { key: string }) => x.key === "containers-shop");
      v.properties[STICKIES_KEY] = JSON.stringify(JSON.parse(v.properties[STICKIES_KEY]), null, 2);
    });
    expect(readStickies(view(p.workspace, "containers-shop")).length).toBe(3);
    const v = seen(p);
    expect(readStickies(view(v.workspace, "containers-shop"))).toEqual([]);
    expect(textOf(v)).not.toContain("Combination");
  });
});

describe("a property", () => {
  it("that names a hidden element or a closed file loses that part", () => {
    const p = shop((ws) => {
      const api = buildIndex(ws).el("api");
      setJson(api, "dp.code.key", [
        { path: "src/vault/keys.ts", name: "open" },
        { path: "src/a.ts", name: "start", note: "entry" },
      ]);
      setJson(api, "dp.code.paths", ["src", "src/vault/shared"]);
      const line = buildIndex(ws).rel("page--orders");
      setProp(line, "dp.code.from", "src/web/a.ts");
      setProp(line, "dp.code.to", "src/vault/api.ts");
    });
    // Main holds src/vault/shared for the api as well: that part of the vault's folder is open, and stays.
    const v = seen(p);
    expect(getJson(buildIndex(v.workspace).el("api"), "dp.code.paths")).toEqual(["src", "src/vault/shared"]);
    expect(getJson(buildIndex(v.workspace).el("api"), "dp.code.key")).toEqual([{ path: "src/a.ts", name: "start", note: "entry" }]);
    const line = buildIndex(v.workspace).rel("page--orders").properties!;
    expect(line["dp.code.from"]).toBe("src/web/a.ts");
    expect(line).not.toHaveProperty(["dp.code.to"]);
    // The stage stays; what it opens does not.
    expect(getJson(buildIndex(v.workspace).rel("page--orders"), "dp.stages")).toEqual([
      { id: "check", name: "Check" },
      { id: "queue", name: "Queue", elementId: "bank" },
      { id: "send", name: "Send" },
    ]);
    expect([...v.cleaned]).toEqual(expect.arrayContaining(["el:api", "rel:page--orders"]));
  });

  it("with a code path that only a draft maps into a hidden folder loses it", () => {
    const main = shop();
    const draft = shop((ws, sc) => void updateElement(ws, sc, "page", { codePaths: ["src/vault/a.ts", "src/web/page.ts"] }));
    const v = sightOf(main, SECRET).see(draft);
    expect(getJson(buildIndex(v.workspace).el("page"), "dp.code.paths")).toEqual(["src/web/page.ts"]);
  });

  it("that cannot be read as its key says goes; words stay", () => {
    const p = byHand(shop(), (ws) => {
      ws.model.people[0].properties = { "dp.code.paths": "src/vault", "dp.code.key": "{}", "dp.notes": "Ask the vault team", "dp.stages": "x", team: "vault", "dp.tag.Access": "Open" };
    });
    expect(buildIndex(seen(p).workspace).el("customer").properties).toEqual({ "dp.notes": "Ask the vault team", team: "vault", "dp.tag.Access": "Open" });
  });

  it("or a field that dp does not know stays, unless it holds the ID of something hidden", () => {
    const p = byHand(shop(), (ws) => {
      Object.assign(ws.model.people[0], { likes: ["page"], knows: { best: ["vault"] }, group: "Staff", byId: { "payments--keys": 1 } });
      ws.model.people[0].properties = { "dp.later": `{"to": "keys"}`, "dp.other": `{"to": "page"}`, "dp.plain": "vault" };
    });
    const customer = buildIndex(seen(p).workspace).el("customer") as unknown as Record<string, unknown>;
    expect(customer).toMatchObject({ likes: ["page"], group: "Staff" });
    expect(customer).not.toHaveProperty("knows");
    expect(customer).not.toHaveProperty("byId");
    expect(customer.properties).toEqual({ "dp.other": `{"to": "page"}` });
  });
});

describe("what dp shows nobody", () => {
  it("is left out whole: other views, deployment nodes, settings of views, unknown parts", () => {
    const p = byHand(shop(), (ws, sc) => {
      ws.model.deploymentNodes = [{ id: "n1", name: "Server room", containerInstances: [{ containerId: "vault" }] }];
      ws.model.enterprise = { name: "Corp" };
      ws.views.configuration = { branding: { logo: "vault.png" } };
      ws.views.containerViews.push({ key: "Containers", softwareSystemId: "shop", title: "Imported", elements: [{ id: "vault" }, { id: "web" }], relationships: [] });
      ws.documentation = { sections: [{ content: "The vault is in the cellar" }] };
      ws.lastModifiedAgent = "x";
      sc.later = { hides: "vault" };
    });
    const v = seen(p);
    expect(v.workspace.model).not.toHaveProperty("deploymentNodes");
    expect(v.workspace.model).not.toHaveProperty("enterprise");
    expect(v.workspace.views).not.toHaveProperty("configuration");
    expect(allViews(v.workspace).map((x) => x.key)).not.toContain("Containers");
    expect(v.workspace).not.toHaveProperty("documentation");
    expect(v.sidecar).not.toHaveProperty("later");
    const text = textOf(v);
    for (const word of ["vault", "Server room", "cellar", "Imported"]) expect(text).not.toContain(word);
  });
});

describe("a decision", () => {
  it("about something hidden is gone, also from what it replaced and what replaced it", () => {
    const { decisions } = seen(shop());
    expect(decisions.map((d) => d.id)).toEqual(["0001", "0003", "0004"]);
    expect(decisions.map((d) => [d.supersedes, d.supersededBy])).toEqual([
      [[], []],
      [[], []],
      [[], []],
    ]);
    // Its own state stays: it is not in force any more.
    expect(decisions[0]!.status).toBe("superseded");
  });

  it("about several things goes when one of them is hidden", () => {
    const p = shop((_ws, _sc, decisions) => updateDecision(decisions, "0004", { affects: ["page", "keys", "api"] }));
    expect(seen(p).decisions.map((d) => d.id)).toEqual(["0001", "0003"]);
  });

  it("loses a link to a closed file, and front matter that names something hidden", () => {
    const p = shop((_ws, _sc, decisions) => {
      updateDecision(decisions, "0004", {
        links: [
          { kind: "code", title: "Keys", target: "src/vault/keys.ts" },
          { kind: "code", title: "Page", target: "src/web/a.ts" },
          { kind: "web", title: "Site", target: "https://example.com/src/vault" },
        ],
      });
      decisions[3]!.extraMeta = [
        ["team", "[web, vault]"],
        ["colour", "blue"],
        ["after", "0002"],
      ];
    });
    const d = seen(p).decisions.find((x) => x.id === "0004")!;
    expect(d.links.map((l) => l.title)).toEqual(["Page", "Site"]);
    expect(d.extraMeta).toEqual([["colour", "blue"]]);
  });

  it("that cannot be read is hidden", () => {
    const p = shop();
    fs.writeFileSync(path.join(p.dir, "decisions", "0006-broken.md"), "no front matter: the vault\n");
    const q = new Project(p.root);
    expect(q.decisions.find((d) => d.id === "0006")?.error).toBeTruthy();
    expect(seen(q).decisions.map((d) => d.id)).toEqual(["0001", "0003", "0004"]);
    expect(seen(q).loadErrors.join()).not.toContain("0006");
  });
});

describe("an acknowledgement", () => {
  const give = (ws: Workspace, target: ObjectTarget, rule: string, facts: string[], reason: string): void =>
    void acknowledgeFinding(ws, buildIndex(ws), target, { finding: findingId(rule, target, facts), reason, by: "Ada", date: "2026-12-26" });
  const acknowledged = (): Project =>
    shop((ws, _sc, decisions) => {
      give(ws, el("vault"), "descriptions", [], "on the vault");
      give(ws, el("page"), "descriptions", [], "on the page");
      give(ws, { type: "relationship", id: "payments--keys" }, "labels", [], "on a hidden line");
      give(ws, el("api"), "code/path-missing", ["src/vault"], "a closed path");
      give(ws, { type: "diagram", id: "components-vault" }, "size", [], "on its diagram");
      give(ws, { type: "diagram", id: "components-api" }, "broken/line", ["payments--keys"], "names a hidden line");
      give(ws, { type: "diagram", id: "components-api" }, "broken/line", ["never-there"], "names an unknown line");
      updateDecision(decisions, "0004", { affects: ["gone-a"] });
      updateDecision(decisions, "0002", { affects: ["vault", "gone-b"] });
      give(ws, PROJECT, "decision/about-gone", ["keep-it-small.md", "gone-a"], "about a shown decision");
      give(ws, PROJECT, "decision/about-gone", ["lock-the-vault.md", "gone-b"], "about a hidden decision");
      give(ws, PROJECT, "checklist/none", [], "about the project");
    });

  it("goes with what it is about, and when its finding names something hidden", () => {
    const text = textOf(seen(acknowledged()));
    for (const reason of ["on the page", "about a shown decision", "about the project", "names an unknown line"]) expect(text, reason).toContain(reason);
    for (const reason of ["on the vault", "on a hidden line", "on its diagram", "names a hidden line", "a closed path", "about a hidden decision"]) expect(text, reason).not.toContain(reason);
  });

  it("about a code path goes when the holder names a closed one", () => {
    // The api holds src/vault in this draft only, so the path is closed, and with it the acknowledgement about it.
    const q = shop((ws, sc) => {
      updateElement(ws, sc, "page", { codePaths: ["src/vault/a.ts"] });
      give(ws, el("page"), "code/path-missing", ["src/vault/a.ts"], "a closed path");
      give(ws, el("page"), "code/path-missing", ["src/web/a.ts"], "an open path");
    });
    const text = textOf(sightOf(shop(), SECRET).see(q));
    expect(text).toContain("an open path");
    expect(text).not.toContain("a closed path");
  });

  it("typed onto another object, or not stored as dp writes it, is not shown", () => {
    const q = byHand(acknowledged(), (ws) => {
      const customer = ws.model.people[0];
      customer.properties = { [ACKS_KEY]: JSON.stringify([{ finding: findingId("descriptions", el("vault"), []), reason: "misplaced", date: "2026-12-26" }]) };
      const web = ws.model.softwareSystems[0].containers[0];
      web.properties[ACKS_KEY] = JSON.stringify([{ finding: "?", reason: "the vault is fine", date: "2026-12-26" }], null, 1);
    });
    const text = textOf(seen(q));
    expect(text).not.toContain("misplaced");
    expect(text).not.toContain("is fine");
  });
});

describe("the errors of a version", () => {
  it("are worked out on what is shown, so none names a hidden part", () => {
    const p = byHand(shop(), (ws) => {
      const keys = ws.model.softwareSystems[0].containers[2].components[0];
      ws.model.softwareSystems[0].containers[2].components.push({ ...structuredClone(keys), id: "keys-2", relationships: [] });
      ws.model.softwareSystems[0].containers[0].components.push({ id: "page-2", name: "The page", tags: "Element,Component", relationships: [] });
    });
    expect(p.loadErrors.join(" ")).toContain("The keys");
    const v = seen(p);
    expect(v.loadErrors).toHaveLength(1);
    expect(v.loadErrors[0]).toContain("The page");
    expect(v.loadErrors.join(" ")).not.toContain("keys");
  });

  it("are one sentence for a version that cannot be taken apart, of which nothing is shown", () => {
    const p = byHand(shop(), (ws) => void (ws.model.softwareSystems[1].id = "page"));
    const v = seen(p);
    expect(v.hidden.everything).toBe(true);
    expect(v.loadErrors).toEqual([CANNOT_FILTER]);
    expect([v.workspace.model.people, v.workspace.model.softwareSystems, allViews(v.workspace), v.decisions]).toEqual([[], [], [], []]);
    expect(v.sidecar).toEqual(emptySidecar());
    expect(v.marks).toEqual({ elements: [], flows: [] });
    expect(textOf(v)).not.toContain("The ");
  });
});

describe("the marks", () => {
  it("are on each visible end of a hidden line, on the boxes that stood for it, and on flows that lost a step", () => {
    // orders and payments reach the vault, the api stood for both on the containers diagram, and the keys reach the bank.
    expect(seen(shop()).marks).toEqual({ elements: ["api", "bank", "orders", "payments"], flows: ["flow-buy"] });
  });

  it("are not on a box around a hidden part, nor on one whose lines are all shown", () => {
    const { elements } = seen(shop()).marks;
    for (const id of ["shop", "web", "page", "customer"]) expect(elements).not.toContain(id);
  });

  it("reach up to the system when the line left it", () => {
    const p = shop((ws, sc) => void updateElement(ws, sc, "bank", { tags: { Access: "Secret" } }));
    // payments--bank: the payments, the api, and the shop on the landscape.
    expect(seen(p).marks.elements).toEqual(["api", "orders", "payments", "shop"]);
  });
});

describe("another version", () => {
  it("hides what main hides now: an old commit from before the tag, and a draft that took it away", () => {
    const main = shop();
    const old = shop((ws, sc) => {
      updateElement(ws, sc, "vault", { tags: { Access: null } });
      createRelationship(ws, { sourceId: "vault", destinationId: "page", description: "opens the page" });
    });
    const v = sightOf(main, SECRET).see(old);
    expect(buildIndex(v.workspace).elements.has("vault")).toBe(false);
    expect(textOf(v)).not.toContain("opens the page");
    expect(v.marks.elements).toContain("page");
  });

  it("hides what the version beside it hides, so that a comparison shows no part as new or gone", () => {
    const main = shop();
    const draft = shop((ws, sc) => void updateElement(ws, sc, "bank", { tags: { Access: "Secret" }, description: "Moved" }));
    const sight = sightOf(main, SECRET);
    const [before, after] = [sight.see(main, draft), sight.see(draft, main)];
    expect(before.hidden.elements).toEqual(after.hidden.elements);
    const changes = diffModels(before, after, "main");
    expect(changes.summary).toMatchObject({ added: 0, changed: 0, removed: 0, layout: 0, code: 0 });
    // Alone, the main model shows the bank.
    expect(buildIndex(sight.see(main).workspace).elements.has("bank")).toBe(true);
    expect(sight.see(main, draft)).not.toBe(sight.see(main));
  });

  it("shows the changes of what is seen", () => {
    const main = shop();
    const draft = shop((ws, sc) => {
      updateElement(ws, sc, "page", { description: "New" });
      updateElement(ws, sc, "keys", { description: "New keys" });
      updateRelationship(ws, "payments--keys", { description: "signs" });
    });
    const sight = sightOf(main, SECRET);
    const changes = diffModels(sight.see(main, draft), sight.see(draft, main), "main");
    expect(changes.elements.map((c) => c.id)).toEqual(["page"]);
    expect(changes.relationships).toEqual([]);
  });
});

describe("a sight", () => {
  it("is one for each main and rule, and gives one view for each version and what is beside it", () => {
    const [main, other] = [shop(), shop()];
    const sight = sightOf(main, SECRET);
    expect(sightOf(main, { ...SECRET, cannotSee: [...SECRET.cannotSee] })).toBe(sight);
    expect(sightOf(main, ruleOf("Open"))).not.toBe(sight);
    expect(sightOf(other, SECRET)).not.toBe(sight);
    expect(sight.see(main)).toBe(sight.see(main));
    expect(sight.see(main, null, undefined, main)).toBe(sight.see(main));
    expect(sight.see(main, other)).toBe(sight.see(main, other, other));
    // A view of a version stands for the version itself, also as main and beside another.
    expect(sight.see(sight.see(main))).toBe(sight.see(main));
    expect(sight.see(main, sight.see(other))).toBe(sight.see(main, other));
    expect(sightOf(sight.see(main), SECRET)).toBe(sight);
  });

  it("is told apart from the version it stands for", () => {
    const main = shop();
    const v = sightOf(main, SECRET).see(main);
    expect(isVisibleModel(v)).toBe(true);
    expect(isVisibleModel(main)).toBe(false);
    expect(realOf(v)).toBe(main);
    expect(realOf(main)).toBe(main);
  });

  it("leaves the real version as it is", () => {
    const p = shop();
    const was = [structuredClone(p.workspace), structuredClone(p.sidecar), structuredClone(p.decisions)];
    const v = seen(p);
    void [textOf(v), v.cleaned];
    expect([p.workspace, p.sidecar, p.decisions]).toEqual(was);
  });

  it("filters a model that is no version, for once", () => {
    const main = shop();
    const { workspace, sidecar, decisions } = shop((ws, sc) => void updateElement(ws, sc, "vault", { tags: { Access: null } }));
    const sight = sightOf(main, SECRET);
    const out = sight.filter({ workspace, sidecar, decisions });
    expect(buildIndex(out.workspace).elements.has("vault")).toBe(false);
    expect(out.hidden.elements).toEqual(sight.hiddenIn({ workspace, decisions }).elements);
    // What is hidden in a view is what is hidden in its version.
    expect(sight.hiddenIn(sight.see(main))).toBe(sight.see(main).hidden);
    expect(sight.hiddenIn(main)).toBe(sight.see(main).hidden);
    expect(out.decisions.map((d) => d.id)).toEqual(["0001", "0003", "0004"]);
  });
});

describe("a view follows", () => {
  it("the version, and keeps what it built while nothing changed", () => {
    const p = shop();
    const v = seen(p);
    const [ws, revision] = [v.workspace, v.revision];
    expect(v.workspace).toBe(ws);
    expect(seen(p).units).toBe(v.units);
    expect(v.revision).toBe(revision);
    expect(revision).not.toBe(p.revision);
    p.edit((w, sc) => void updateElement(w, sc, "page", { description: "Now" }));
    expect(v.revision).not.toBe(revision);
    expect(buildIndex(v.workspace).el("page").description).toBe("Now");
    p.undo();
    expect(buildIndex(v.workspace).el("page").description).toBeFalsy();
  });

  it("main, when another version is shown", () => {
    const [main, draft] = [shop(), shop()];
    const v = sightOf(main, SECRET).see(draft);
    expect(buildIndex(v.workspace).elements.has("bank")).toBe(true);
    const revision = v.revision;
    main.edit((ws, sc) => void updateElement(ws, sc, "bank", { tags: { Access: "Secret" } }));
    expect(buildIndex(v.workspace).elements.has("bank")).toBe(false);
    expect(v.revision).not.toBe(revision);
  });

  it("the version beside it", () => {
    const [main, draft] = [shop(), shop()];
    const v = sightOf(main, SECRET).see(main, draft);
    expect(v.decisions.length).toBe(3);
    draft.edit((ws, sc) => void updateElement(ws, sc, "api", { tags: { Access: "Secret" } }));
    expect(buildIndex(v.workspace).elements.has("orders")).toBe(false);
    expect(v.decisions.map((d) => d.id)).toEqual(["0004"]);
  });

  it("files that another program changed, when it is told to look", () => {
    const p = shop();
    const v = seen(p);
    expect(v.reloadIfChanged()).toBe(false);
    const revision = v.revision;
    byHand(p, (ws) => void (ws.model.people[0].name = "The buyer, renamed"));
    // A getter never looks at the disk.
    expect(v.workspace.model.people[0]!.name).toBe("The customer");
    expect(v.revision).toBe(revision);
    expect(v.reloadIfChanged()).toBe(true);
    expect(v.workspace.model.people[0]!.name).toBe("The buyer, renamed");
  });

  // With many drafts open each edit of main would otherwise build three versions of every one of them again.
  it("main only as far as what it hides: an edit of something else leaves the view of a draft as it is, and main is built once for all drafts", () => {
    const [main, base, draft, other] = [shop(), shop(), shop(), shop()];
    const sight = sightOf(main, SECRET);
    const [v, plain] = [sight.see(draft, base), sight.see(main)];
    const [ws, revision] = [v.workspace, v.revision];
    main.edit((w, sc) => void updateElement(w, sc, "page", { description: "Now" }));
    expect(v.revision).toBe(revision);
    expect(v.workspace).toBe(ws);
    expect(sight.see(main, base, draft).workspace).toBe(plain.workspace);
    expect(sight.see(main, other).workspace).toBe(plain.workspace);
  });

  it("the view of main alone is kept, however many drafts are looked at", () => {
    const main = shop();
    const sight = sightOf(main, SECRET);
    const plain = sight.see(main);
    for (let i = 0; i < 12; i++) sight.see(main, shop());
    expect(sight.see(main)).toBe(plain);
  });

  // What is kept is worked out again by nobody, so it must be what a server that has just started would show.
  it("after random edits of main, a draft and its base every view is as one that was built just now", () => {
    const views = (main: Project, base: Project, draft: Project): VisibleModel[] => {
      const sight = sightOf(main, SECRET);
      return [sight.see(main), sight.see(main, base, draft), sight.see(base, draft), sight.see(draft, base)];
    };
    const said = (v: VisibleModel): [string, string[]] => [heldBy(v), [...v.cleaned].sort()];
    let differ = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const all = [shop(), shop(), shop((ws, sc) => void updateElement(ws, sc, "bank", { tags: { Access: "Secret" } }))];
      const next = random(seed);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
      for (let i = 0; i < 14; i++) {
        const p = pick(all);
        try {
          if (next() < 0.2) p.undo();
          else if (next() < 0.25) p.edit((ws, sc) => void updateElement(ws, sc, pick(["vault", "bank", "api"]), { tags: { Access: pick(["Secret", null]) } }));
          else p.edit(editOf(pick(Object.keys(EDITS)), seed * 100 + i));
        } catch (e) {
          if (!(e instanceof ModelError)) throw e;
        }
        const kept = views(all[0]!, all[1]!, all[2]!).map(said);
        expect(kept, `seed ${seed}, edit ${i}`).toEqual(views(new Project(all[0]!.root), new Project(all[1]!.root), new Project(all[2]!.root)).map(said));
        if (kept[0]![0] !== kept[1]![0]) differ++;
      }
    }
    expect(differ).toBeGreaterThan(20); // else nothing beside main ever hid a part of it, and the test says little
  });

  it("a version that is only read, such as the base of a draft", () => {
    const p = shop();
    const dir = tmpDir();
    fs.cpSync(p.dir, dir, { recursive: true });
    const base = new FileSnapshot(path.join(dir, "workspace.json"), path.join(dir, "designperspectives.json"));
    const v = sightOf(p, SECRET).see(base);
    expect(v.readOnly).toBe(true);
    expect(seen(p).readOnly).toBe(false);
    expect(textOf(v)).not.toContain("vault");
  });
});
