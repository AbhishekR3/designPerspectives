/** Tag group descriptions (Wave 27): the 200-character rule, line breaks folded, PUT keeping or removing it, the sidecar's key order, the change list and `dp diff`, and a three-way merge. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cleanTagGroupDescription } from "../../src/core/modelEdits.js";
import { diffMarkdown } from "../../src/core/cliReports.js";
import { parseSidecar, type Sidecar } from "../../src/core/designPerspectivesFile.js";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { merge3 } from "../../src/core/merge.js";
import { flatten, unflatten } from "../../src/core/modelUnits.js";
import { readWorkspace } from "../../src/core/workspace.js";
import { TAG_DESCRIPTION_MAX } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";

const groups = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, "architecture", "designperspectives.json"), "utf-8")).tagGroups as Record<string, unknown>[];
const group = (dir: string, name: string) => groups(dir).find((g) => g.name === name)!;
const VALUES = [{ name: "gold", color: "#fc0" }];

describe("the rule", () => {
  it("is 200 characters", () => {
    expect(TAG_DESCRIPTION_MAX).toBe(200);
  });

  it("200 characters are accepted and 201 refused with the length", async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.post("/api/tag-groups", { name: "Edge", values: VALUES, description: "a".repeat(200) }));
    expect(group(dir, "Edge").description).toBe("a".repeat(200));
    const r = await c.post("/api/tag-groups", { name: "Edge2", values: VALUES, description: "a".repeat(201) });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("(yours is 201)");
    expect(r.json().detail).toContain("at most 200 characters");
    const p = await c.put("/api/tag-groups/Edge", { name: "Edge", values: VALUES, description: "b".repeat(201) });
    expect(p.status).toBe(422);
    expect(p.json().detail).toContain("(yours is 201)");
    expect(group(dir, "Edge").description).toBe("a".repeat(200)); // refused: nothing changed
  });

  it("a stored description over the limit (a hand edit) never blocks another change: sent back as it is, it stays; changed, it is refused", async () => {
    const dir = demoDir();
    const file = path.join(dir, "architecture", "designperspectives.json");
    const long = "x".repeat(250);
    const sc = JSON.parse(fs.readFileSync(file, "utf-8"));
    sc.tagGroups.push({ name: "Hand", description: long, values: VALUES });
    fs.writeFileSync(file, JSON.stringify(sc, null, 2) + "\n");
    const c = client(dir);
    await ok(c.put("/api/tag-groups/Hand", { name: "Hand", values: [...VALUES, { name: "silver", color: "#ccc" }], description: long }));
    expect(group(dir, "Hand").description).toBe(long);
    expect((group(dir, "Hand").values as unknown[]).length).toBe(2);
    await ok(c.put("/api/tag-groups/Hand", { name: "Hand", values: VALUES }));
    expect(group(dir, "Hand").description).toBe(long);
    const r = await c.put("/api/tag-groups/Hand", { name: "Hand", values: VALUES, description: long + "y" });
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("(yours is 251)");
    expect(group(dir, "Hand").description).toBe(long);
    expect(cleanTagGroupDescription(long, long)).toBe(long);
    expect(() => cleanTagGroupDescription(long, "other")).toThrow(/yours is 250/);
  });

  it("is counted after line breaks are folded to spaces and the ends trimmed", async () => {
    const dir = demoDir();
    const c = client(dir);
    // 200 characters with a line break in the middle: the break becomes one space, so it still fits.
    await ok(c.post("/api/tag-groups", { name: "Lines", values: VALUES, description: `${"a".repeat(100)}\r\n${"b".repeat(99)}` }));
    expect(group(dir, "Lines").description).toBe(`${"a".repeat(100)} ${"b".repeat(99)}`);
    await ok(c.put("/api/tag-groups/Lines", { name: "Lines", values: VALUES, description: "  First\nsecond \n\n  third\n" }));
    expect(group(dir, "Lines").description).toBe("First second third");
    expect(cleanTagGroupDescription("one\r\ntwo\nthree")).toBe("one two three");
    expect(cleanTagGroupDescription("   padded   ")).toBe("padded");
    expect(cleanTagGroupDescription(" \n ")).toBe("");
    expect(cleanTagGroupDescription(null)).toBe("");
    // Trailing white space and line breaks do not count toward the limit.
    expect(cleanTagGroupDescription("a".repeat(200) + "\n\n  ")).toBe("a".repeat(200));
    expect(() => cleanTagGroupDescription("a".repeat(201) + " ")).toThrow(/yours is 201/);
  });

  it("a number, an object and a list are refused with 422", async () => {
    const dir = demoDir();
    const c = client(dir);
    for (const bad of [5, 0, {}, [], true]) {
      const r = await c.post("/api/tag-groups", { name: "Bad", values: VALUES, description: bad });
      expect(r.status, JSON.stringify(bad)).toBe(422);
      expect(r.json().detail).toBe("A tag group's description must be text.");
    }
    expect(groups(dir).some((g) => g.name === "Bad")).toBe(false);
    expect((await c.put("/api/tag-groups/Risk", { name: "Risk", values: VALUES, description: 12 })).status).toBe(422);
  });
});

describe("PUT keeps, sets and removes", () => {
  it('without `description` it keeps it; "" and null remove it; a new text replaces it', async () => {
    const dir = demoDir();
    const c = client(dir);
    const before = group(dir, "Risk");
    expect(typeof before.description).toBe("string");
    const values = (await ok(c.get("/api/state"))).tagGroups.find((g: any) => g.name === "Risk").values;
    await ok(c.put("/api/tag-groups/Risk", { name: "Risk", values }));
    expect(group(dir, "Risk").description).toBe(before.description);
    await ok(c.put("/api/tag-groups/Risk", { name: "Risk", values, description: "Harm if it fails" }));
    expect(group(dir, "Risk").description).toBe("Harm if it fails");
    await ok(c.put("/api/tag-groups/Risk", { name: "Risk", values, description: "" }));
    expect("description" in group(dir, "Risk")).toBe(false);
    await ok(c.put("/api/tag-groups/Risk", { name: "Risk", values, description: "Back again" }));
    await ok(c.put("/api/tag-groups/Risk", { name: "Risk", values, description: null }));
    expect("description" in group(dir, "Risk")).toBe(false);
    // The state has no `description` key for a group without one, and carries it for one with.
    const st = await ok(c.get("/api/state"));
    expect("description" in st.tagGroups.find((g: any) => g.name === "Risk")).toBe(false);
    expect(typeof st.tagGroups.find((g: any) => g.name === "Tier").description).toBe("string");
  });

  it("a rename keeps the description", async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.post("/api/tag-groups", { name: "Old", values: VALUES, description: "Kept" }));
    await ok(c.put("/api/tag-groups/Old", { name: "New", values: VALUES }));
    expect(group(dir, "New").description).toBe("Kept");
  });

  it("writes the keys in the order name, description, values, and no description key when empty", async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.post("/api/tag-groups", { name: "Ordered", values: VALUES, description: "Has one" }));
    await ok(c.post("/api/tag-groups", { name: "Plain", values: VALUES }));
    await ok(c.post("/api/tag-groups", { name: "Blank", values: VALUES, description: "   " }));
    expect(Object.keys(group(dir, "Ordered"))).toEqual(["name", "description", "values"]);
    expect(Object.keys(group(dir, "Plain"))).toEqual(["name", "values"]);
    expect(Object.keys(group(dir, "Blank"))).toEqual(["name", "values"]);
    for (const g of groups(dir)) if ("description" in g) expect(Object.keys(g)).toEqual(["name", "description", "values"]);
  });
});

describe("in a change and a merge", () => {
  const snapshotOf = (dir: string): Snapshot => ({
    workspace: readWorkspace(path.join(dir, "architecture", "workspace.json")),
    sidecar: parseSidecar(fs.readFileSync(path.join(dir, "architecture", "designperspectives.json"), "utf-8")),
  });
  const withGroup = (s: Snapshot, name: string, fn: (g: Sidecar["tagGroups"][number]) => void): Snapshot => {
    const sc = structuredClone(s.sidecar);
    fn(sc.tagGroups.find((g) => g.name === name)!);
    return { workspace: s.workspace, sidecar: sc };
  };

  it("the change list names the Description and Values fields", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Words" }));
    const draft = c.at(`draft:${id}`);
    const risk = (await ok(draft.get("/api/state"))).tagGroups.find((g: any) => g.name === "Risk");
    await ok(draft.put("/api/tag-groups/Risk", { name: "Risk", values: risk.values, description: "A new sentence" }));
    let changes = await ok(draft.at(`draft:${id}`, "base").get("/api/changes"));
    let setting = changes.settings.find((s: any) => s.kind === "tagGroup");
    expect(setting.change).toBe("changed");
    expect(setting.fields.map((f: any) => [f.field, f.label])).toEqual([["description", "Description"]]);
    expect(setting.fields[0]).toMatchObject({ before: risk.description, after: "A new sentence" });
    await ok(draft.put("/api/tag-groups/Risk", { name: "Risk", values: [...risk.values, { name: "Extreme", color: "#f00" }], description: risk.description }));
    changes = await ok(draft.at(`draft:${id}`, "base").get("/api/changes"));
    setting = changes.settings.find((s: any) => s.kind === "tagGroup");
    expect(setting.fields.map((f: any) => [f.field, f.label])).toEqual([["values", "Values"]]);
    expect(setting.fields[0].after).toContain("Extreme");
    expect(setting.fields[0].before).not.toContain("Extreme");
    await ok(draft.put("/api/tag-groups/Risk", { name: "Risk", values: [...risk.values, { name: "Extreme", color: "#f00" }], description: "Both changed" }));
    changes = await ok(draft.at(`draft:${id}`, "base").get("/api/changes"));
    expect(changes.settings.find((s: any) => s.kind === "tagGroup").fields.map((f: any) => f.label)).toEqual(["Description", "Values"]);
  });

  it("dp diff's Settings table has the columns Change, Setting and What changed", () => {
    const before = snapshotOf(demoDir());
    const after = withGroup(before, "Risk", (g) => (g.description = "Changed words"));
    const md = diffMarkdown(diffModels(before, after, "base"), before, after, "main", "head");
    expect(md).toContain("### Settings");
    expect(md).toContain("| Change | Setting | What changed |");
    expect(md).toContain("|---|---|---|");
    const row = md.split("\n").find((l) => l.includes("Risk") && l.includes("Description"));
    expect(row).toBeDefined();
    expect(row).toMatch(/^\| .+ \| .*Risk.* \| Description \|$/);
    // A removed description is a Description change; a removed group has an empty What changed.
    const without = withGroup(before, "Risk", (g) => delete g.description);
    expect(
      diffModels(before, without, "base")
        .settings.find((s) => s.kind === "tagGroup")!
        .fields.map((f) => f.field),
    ).toEqual(["description"]);
    const gone = { workspace: before.workspace, sidecar: { ...before.sidecar, tagGroups: before.sidecar.tagGroups.filter((g) => g.name !== "Risk") } };
    const goneMd = diffMarkdown(diffModels(before, gone, "base"), before, gone, "main", "head");
    expect(goneMd.split("\n").find((l) => l.includes("Risk") && l.startsWith("|"))).toMatch(/\| *\|$/);
  });

  const merged = (base: Snapshot, ours: Snapshot, theirs: Snapshot) => {
    const r = merge3(flatten(base.workspace, base.sidecar), flatten(ours.workspace, ours.sidecar), flatten(theirs.workspace, theirs.sidecar));
    return { conflicts: r.conflicts, sidecar: r.conflicts.length ? null : unflatten(r.units).sc };
  };

  it("a merge takes a description one side changed, and two different changes to the same group are a conflict", () => {
    const base = snapshotOf(demoDir());
    const theirs = withGroup(base, "Risk", (g) => (g.description = "From the draft"));
    const takes = merged(base, base, theirs);
    expect(takes.conflicts).toEqual([]);
    expect(takes.sidecar!.tagGroups.find((g) => g.name === "Risk")!.description).toBe("From the draft");
    const ours = withGroup(base, "Risk", (g) => (g.description = "From main"));
    expect(merged(base, ours, base).sidecar!.tagGroups.find((g) => g.name === "Risk")!.description).toBe("From main");
    const both = merged(base, ours, theirs);
    expect(both.conflicts).toHaveLength(1);
    expect(both.conflicts[0]!.reason).toBe("Changed in both main and the draft, differently.");
    expect(both.conflicts[0]!.label).toContain("Risk");
    // The same text on both sides is not a conflict; another group's change does not collide.
    expect(
      merged(
        base,
        ours,
        withGroup(base, "Risk", (g) => (g.description = "From main")),
      ).conflicts,
    ).toEqual([]);
    expect(
      merged(
        base,
        ours,
        withGroup(base, "Tier", (g) => (g.description = "Tier words")),
      ).conflicts,
    ).toEqual([]);
    // One side removes the description, the other changes it: a conflict.
    expect(
      merged(
        base,
        withGroup(base, "Risk", (g) => delete g.description),
        theirs,
      ).conflicts,
    ).toHaveLength(1);
  });
});
