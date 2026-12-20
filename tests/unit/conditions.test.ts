/** Conditions on relationships (Wave 4, dp.condition): cleaning and limits, bytes kept when nothing changed, the chip and the words, chips on direct and derived lines (each once, in linear time for 40,000 relationships behind one line) and the filter semantics as data, the change-list label and dp diff, a three-way merge, and dp check errors for bad stored values. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/core/cliReports.js";
import { prune, syncViews } from "../../src/core/diagrams.js";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { syncFlows } from "../../src/core/flows.js";
import { merge3 } from "../../src/core/merge.js";
import { updateRelationship } from "../../src/core/modelEdits.js";
import { diffMarkdown } from "../../src/core/cliReports.js";
import { flatten, unflatten } from "../../src/core/modelUnits.js";
import { parseSidecar, type Sidecar } from "../../src/core/designPerspectivesFile.js";
import { Project } from "../../src/core/project.js";
import { readWorkspace, type Workspace } from "../../src/core/workspace.js";
import { conditionChip, conditionText, CONDITION_CHIP_MAX, edgeConditions } from "../../src/shared/conditions.js";
import type { DiagramEdge } from "../../src/shared/types.js";
import { client, ok } from "./helpers.js";
import { rawOf, setRaw, shop } from "./accessFixture.js";
import { scaleFactor } from "./largeModel.js";

const KEY = "dp.condition";
const patch = (c: ReturnType<typeof client>, id: string, condition: unknown) => c.patch(`/api/relationships/${id}`, { condition });
const errorsOf = (dir: string) => checkProject(new Project(dir)).errors;

describe("cleaning a condition", () => {
  it("writes only the parts set, trimmed, in the order flag, value, text", async () => {
    const s = shop();
    const c = client(s.dir);
    await ok(patch(c, s.rel.webApi, { text: "  10% of users ", value: " on ", flag: " checkout-v2 " }));
    expect((await ok(c.get("/api/state"))).relationships.find((r: any) => r.id === s.rel.webApi).condition).toEqual({ flag: "checkout-v2", value: "on", text: "10% of users" });
    expect(rawOf(s.dir, s.rel.webApi, KEY)).toBe(`{"flag": "checkout-v2", "value": "on", "text": "10% of users"}`);
    await ok(patch(c, s.rel.webApi, { flag: "beta" }));
    expect(rawOf(s.dir, s.rel.webApi, KEY)).toBe(`{"flag": "beta"}`);
    await ok(patch(c, s.rel.webApi, { text: "only words" }));
    expect(rawOf(s.dir, s.rel.webApi, KEY)).toBe(`{"text": "only words"}`);
  });

  it("holds the limits: flag and value 60, text 200, characters of one line", async () => {
    const s = shop();
    const c = client(s.dir);
    await ok(patch(c, s.rel.webApi, { flag: "f".repeat(60), value: "v".repeat(60), text: "t".repeat(200) }));
    for (const bad of [{ flag: "f".repeat(61) }, { flag: "f", value: "v".repeat(61) }, { text: "t".repeat(201) }]) {
      const r = await patch(c, s.rel.webApi, bad);
      expect(r.status, JSON.stringify(bad).slice(0, 30)).toBe(422);
    }
    expect((await patch(c, s.rel.webApi, { text: "a\nb" })).status).toBe(422);
    expect((await patch(c, s.rel.webApi, { flag: "a\rb" })).status).toBe(422);
    expect((await patch(c, s.rel.webApi, { flag: 5 })).status).toBe(422);
    expect((await patch(c, s.rel.webApi, "words")).status).toBe(422);
    // The refused requests changed nothing.
    expect(JSON.parse(rawOf(s.dir, s.rel.webApi, KEY)!).flag).toBe("f".repeat(60));
  });

  it("needs a flag for a value", async () => {
    const s = shop();
    const r = await patch(client(s.dir), s.rel.webApi, { value: "on" });
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe("A condition value needs a flag.");
    expect((await patch(client(s.dir), s.rel.webApi, { value: "on", text: "words" })).status).toBe(422);
  });

  it("removes the condition when every part is empty, or when it is null", async () => {
    const s = shop();
    const c = client(s.dir);
    await ok(patch(c, s.rel.webApi, { flag: "x" }));
    await ok(patch(c, s.rel.webApi, { flag: " ", value: "", text: "\t" }));
    expect(rawOf(s.dir, s.rel.webApi, KEY)).toBeUndefined();
    await ok(patch(c, s.rel.webApi, { flag: "x" }));
    await ok(patch(c, s.rel.webApi, null));
    expect(rawOf(s.dir, s.rel.webApi, KEY)).toBeUndefined();
    expect((await ok(c.get("/api/state"))).relationships.find((r: any) => r.id === s.rel.webApi).condition).toBeNull();
  });

  it("keeps a hand-formatted stored value's bytes when the same content is sent again", async () => {
    const s = shop();
    const hand = `{ "flag":"checkout-v2",\n  "value" : "on" }`;
    setRaw(s.dir, s.rel.webApi, KEY, hand);
    await ok(patch(client(s.dir), s.rel.webApi, { flag: "checkout-v2", value: "on" }));
    expect(rawOf(s.dir, s.rel.webApi, KEY)).toBe(hand);
    await ok(patch(client(s.dir), s.rel.webApi, { flag: "checkout-v2", value: "off" }));
    expect(rawOf(s.dir, s.rel.webApi, KEY)).toBe(`{"flag": "checkout-v2", "value": "off"}`);
  });
});

describe("the words and the chip", () => {
  it("conditionText gives the condition in full on one line", () => {
    expect(conditionText({ flag: "checkout-v2", value: "on", text: "10% of users" })).toBe("checkout-v2 = on; 10% of users");
    expect(conditionText({ flag: "beta" })).toBe("beta");
    expect(conditionText({ text: "words" })).toBe("words");
    expect(conditionText({ flag: "f", text: "t" })).toBe("f; t");
    expect(conditionText(null)).toBe("");
  });

  it("conditionChip is `flag = value`, or the flag, or the words, and is cut to 28 characters with the ellipsis in every form", () => {
    expect(CONDITION_CHIP_MAX).toBe(28);
    expect(conditionChip({ flag: "checkout-v2", value: "on", text: "ignored when there is a flag" })).toBe("checkout-v2 = on");
    expect(conditionChip({ flag: "beta" })).toBe("beta");
    expect(conditionChip({ text: "10% of users" })).toBe("10% of users");
    expect(conditionChip(null)).toBe("");
    const long = "x".repeat(40);
    for (const c of [{ flag: long }, { flag: "flag", value: long }, { text: long }]) {
      const chip = conditionChip(c);
      expect(chip).toHaveLength(28);
      expect(chip.endsWith("…")).toBe(true);
    }
    expect(conditionChip({ text: "y".repeat(28) })).toBe("y".repeat(28));
    expect(conditionChip({ text: "y".repeat(29) })).toBe(`${"y".repeat(27)}…`);
  });
});

/** The edge of a diagram between two elements. */
const edgeOf = async (c: ReturnType<typeof client>, diagram: string, source: string, target: string): Promise<DiagramEdge> => {
  const d = await ok(c.get(`/api/diagrams/${diagram}`));
  return d.edges.find((e: DiagramEdge) => e.source === source && e.target === target);
};

describe("conditions on diagram lines", () => {
  it("a direct line carries its own chip and flag, and is not plain", async () => {
    const s = shop();
    const c = client(s.dir);
    await ok(patch(c, s.rel.webApi, { flag: "checkout-v2", value: "on" }));
    const e = await edgeOf(c, "containers-shop", "web", "api");
    expect(e.derived).toBe(false);
    expect(e.conditions).toEqual({ chips: ["checkout-v2 = on"], flags: ["checkout-v2"], plain: false });
    // A line with no condition is plain.
    expect((await edgeOf(c, "containers-shop", "api", "db")).conditions).toEqual({ chips: [], flags: [], plain: true });
  });

  it("a derived line has the union of its relationships' chips and flags, and is plain when any of them has none", async () => {
    const s = shop();
    const c = client(s.dir);
    await ok(patch(c, s.rel.bobApi, { flag: "f1", value: "on" }));
    await ok(patch(c, s.rel.bobDb, { flag: "f2" }));
    await ok(patch(c, s.rel.aliceWeb, { text: "10% of users" }));
    const both = await edgeOf(c, "landscape", "bob", "shop");
    expect(both.derived).toBe(true);
    expect(both.relationshipIds).toEqual([s.rel.bobApi, s.rel.bobDb]);
    expect(both.conditions).toEqual({ chips: ["f1 = on", "f2"], flags: ["f1", "f2"], plain: false });
    expect((await edgeOf(c, "landscape", "alice", "shop")).conditions).toEqual({ chips: ["10% of users"], flags: [], plain: false });
    // One of Bob's two relationships loses its condition: the line is plain again, and keeps the other's chip.
    await ok(patch(c, s.rel.bobDb, null));
    expect((await edgeOf(c, "landscape", "bob", "shop")).conditions).toEqual({ chips: ["f1 = on"], flags: ["f1"], plain: true });
  });

  it("the same chip from two relationships is shown once", async () => {
    const s = shop();
    const c = client(s.dir);
    await ok(patch(c, s.rel.bobApi, { flag: "f1" }));
    await ok(patch(c, s.rel.bobDb, { flag: "f1" }));
    expect((await edgeOf(c, "landscape", "bob", "shop")).conditions).toEqual({ chips: ["f1"], flags: ["f1"], plain: false });
  });

  it("edgeConditions: no relationships is plain, and chips are cut", () => {
    expect(edgeConditions([])).toEqual({ chips: [], flags: [], plain: true });
    expect(edgeConditions([{ flag: "x".repeat(40) }]).chips[0]).toHaveLength(28);
    expect(edgeConditions([{ flag: "x".repeat(40) }]).flags[0]).toBe("x".repeat(40));
  });

  it("edgeConditions keeps each chip and flag once, in first-seen order", () => {
    expect(edgeConditions([{ flag: "b" }, { flag: "a", value: "on" }, null, { flag: "b" }, { text: "words" }, { flag: "a", value: "off" }])).toEqual({
      chips: ["b", "a = on", "words", "a = off"],
      flags: ["b", "a"],
      plain: true,
    });
  });

  it("edgeConditions on 40,000 relationships behind one derived line takes a few milliseconds (security review)", () => {
    // Measured 5 ms; the lists it searched before took 5,873 ms on the same input.
    const list = Array.from({ length: 40_000 }, (_, i) => ({ flag: `flag-${i}`, value: "on" }));
    const t0 = performance.now();
    const out = edgeConditions(list);
    const ms = performance.now() - t0;
    expect(ms, `${ms.toFixed(0)} ms`).toBeLessThan(300 * scaleFactor);
    expect(out.chips).toHaveLength(40_000);
    expect(out.flags).toHaveLength(40_000);
    expect([out.chips[0], out.chips.at(-1), out.flags.at(-1), out.plain]).toEqual(["flag-0 = on", "flag-39999 = on", "flag-39999", false]);
  });

  it("the line filters of the page are plain data: without conditions, with any, only flag X", async () => {
    const s = shop();
    const c = client(s.dir);
    await ok(patch(c, s.rel.bobApi, { flag: "f1", value: "on" }));
    await ok(patch(c, s.rel.webApi, { flag: "f2" }));
    await ok(patch(c, s.rel.aliceWeb, { text: "words only" }));
    const d = await ok(c.get("/api/diagrams/landscape"));
    const edges: DiagramEdge[] = d.edges;
    const ids = (f: (e: DiagramEdge) => boolean) =>
      edges
        .filter(f)
        .map((e) => `${e.source}>${e.target}`)
        .sort();
    expect(ids((e) => e.conditions.plain)).toEqual(["bob>shop"]);
    // Bob's line has f1 on one of two relationships (bob--db has none): plain and conditional at once.
    expect(ids((e) => e.conditions.chips.length > 0)).toEqual(["alice>shop", "bob>shop"]);
    expect(ids((e) => e.conditions.flags.includes("f1"))).toEqual(["bob>shop"]);
    expect(ids((e) => e.conditions.flags.includes("f2"))).toEqual([]);
    const containers = (await ok(c.get("/api/diagrams/containers-shop"))).edges as DiagramEdge[];
    expect(containers.filter((e) => e.conditions.flags.includes("f2")).map((e) => `${e.source}>${e.target}`)).toEqual(["web>api"]);
  });
});

describe("a condition in a change", () => {
  const snapshotOf = (dir: string): Snapshot => ({
    workspace: readWorkspace(path.join(dir, "architecture", "workspace.json")),
    sidecar: parseSidecar(fs.readFileSync(path.join(dir, "architecture", "designperspectives.json"), "utf-8")),
  });
  const changed = (s: Snapshot, fn: (ws: Workspace, sc: Sidecar) => void): Snapshot => {
    const ws = structuredClone(s.workspace);
    const sc = structuredClone(s.sidecar);
    fn(ws, sc);
    syncViews(ws);
    syncFlows(ws);
    prune(ws, sc);
    return { workspace: ws, sidecar: sc };
  };

  it("is the field 'Condition' in the change list, in a draft and in dp diff", async () => {
    const s = shop();
    const c = client(s.dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Flag it" }));
    await ok(c.at(`draft:${id}`).patch(`/api/relationships/${s.rel.webApi}`, { condition: { flag: "checkout-v2", value: "on" } }));
    const changes = await ok(c.at(`draft:${id}`, "base").get("/api/changes"));
    const rel = changes.relationships.find((r: any) => r.id === s.rel.webApi);
    expect(rel.change).toBe("changed");
    expect(rel.fields.map((f: any) => [f.field, f.label])).toEqual([["condition", "Condition"]]);

    const before = snapshotOf(s.dir);
    const after = changed(before, (ws) => updateRelationship(ws, s.rel.webApi, { condition: { flag: "checkout-v2", value: "on" } }));
    const md = diffMarkdown(diffModels(before, after, "base"), before, after, "main", "head");
    expect(md).toContain("Condition");
    expect(md).toContain("Web → Api");
  });

  const merged = (base: Snapshot, ours: Snapshot, theirs: Snapshot) => {
    const r = merge3(flatten(base.workspace, base.sidecar), flatten(ours.workspace, ours.sidecar), flatten(theirs.workspace, theirs.sidecar));
    return { conflicts: r.conflicts, model: r.conflicts.length ? null : unflatten(r.units).ws };
  };
  const condOf = (ws: Workspace, relId: string) => {
    for (const e of [...ws.model.people, ...ws.model.softwareSystems, ...ws.model.softwareSystems.flatMap((x) => x.containers ?? [])])
      for (const r of e.relationships) if (r.id === relId) return r.properties?.[KEY];
    return undefined;
  };

  it("a three-way merge applies a condition one side changed and refuses two different ones", () => {
    const s = shop();
    const base = snapshotOf(s.dir);
    const set = (flag: string) => (ws: Workspace) => updateRelationship(ws, s.rel.webApi, { condition: { flag } });
    const draft = changed(base, set("checkout-v2"));
    const one = merged(base, base, draft);
    expect(one.conflicts).toEqual([]);
    expect(condOf(one.model!, s.rel.webApi)).toBe(`{"flag": "checkout-v2"}`);
    // The other way round: main changed it, the draft did not.
    expect(merged(base, draft, base).conflicts).toEqual([]);
    const both = merged(base, changed(base, set("main-flag")), draft);
    expect(both.conflicts).toHaveLength(1);
    expect(both.conflicts[0]!.reason).toBe("Changed in both main and the draft, differently.");
    // The same condition on both sides is not a conflict.
    expect(merged(base, draft, changed(base, set("checkout-v2"))).conflicts).toEqual([]);
  });
});

describe("a bad stored condition is a dp check error", () => {
  const cases: [string, string, string][] = [
    ["not JSON", `{flag`, "its condition (dp.condition) cannot be read: the value is not JSON."],
    ["not an object", `["flag"]`, "its condition (dp.condition) cannot be read: the value is not a JSON object."],
    ["a part that is not text", `{"flag": 5}`, "its condition's flag is not text."],
    ["a line break", `{"flag": "a\\nb"}`, "its condition's flag has a line break; a condition is one line."],
    ["a text over the limit", `{"flag": "f", "text": "${"t".repeat(201)}"}`, "its condition's text is 201 characters; the limit is 200."],
    ["a flag over the limit", `{"flag": "${"f".repeat(61)}"}`, "its condition's flag is 61 characters; the limit is 60."],
    ["a value with no flag", `{"value": "on"}`, "its condition has a value but no flag"],
  ];
  it.each(cases)("%s", (_name, raw, message) => {
    const s = shop();
    setRaw(s.dir, s.rel.webApi, KEY, raw);
    expect(errorsOf(s.dir).join("\n")).toContain(`Relationship "Web → Api": ${message}`);
  });

  it("is no error for a good one, and the edit of another relationship is not blocked by a bad one", async () => {
    const s = shop();
    setRaw(s.dir, s.rel.webApi, KEY, `{"flag": "ok", "value": "on", "text": "fine"}`);
    expect(errorsOf(s.dir)).toEqual([]);
    setRaw(s.dir, s.rel.webApi, KEY, `{"value": "on"}`);
    await ok(client(s.dir).patch(`/api/relationships/${s.rel.apiDb}`, { description: "Still editable" }));
  });
});
