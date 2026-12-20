/** Variant flows (Wave 4, dp.variant and dp.variantOf): renumbering keeps them, make-variant copies steps, step data, description, positions and the layout entry in one undo step and nothing else, its group and title, who may use the route, duplicate labels, and two drafts that make the same variant (clean, or in conflict when the copies differ). */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/core/cliReports.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { Project } from "../../src/core/project.js";
import { readWorkspace } from "../../src/core/workspace.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import { client, ok, type Client } from "./helpers.js";
import { rewrite, shop, type Shop } from "./accessFixture.js";

const errorsOf = (dir: string) => checkProject(new Project(dir)).errors;
const sidecarOf = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, "architecture", "designperspectives.json"), "utf-8"));
const flowsOf = async (c: Client): Promise<any[]> => (await ok(c.get("/api/state"))).flows;
const viewOf = (dir: string, key: string) => readWorkspace(path.join(dir, "architecture", "workspace.json")).views.dynamicViews.find((v) => v.key === key);

/** The shop with a flow "Checkout" of four steps with step data, a description, box positions, a layout entry, a sticky note and an attached path, and a made-up dp key on its view. */
async function withFlow(): Promise<{ s: Shop; c: Client; key: string }> {
  const s = shop();
  const c = client(s.dir);
  const { key } = await ok(c.post("/api/flows", { title: "Checkout", description: "How an order is placed" }));
  await ok(
    c.put(`/api/flows/${key}`, {
      steps: [
        { relationshipId: s.rel.aliceWeb, description: "Opens the cart", example: '{"cart": 1}', format: "JSON" },
        { relationshipId: s.rel.webApi, description: "Places the order", example: "POST /orders", format: "HTTP" },
        { relationshipId: s.rel.apiDb, description: "Stores it" },
        { relationshipId: s.rel.webApi, description: "Confirms", response: true },
      ],
    }),
  );
  await ok(c.put(`/api/diagrams/${key}/positions`, { positions: { alice: { x: 40, y: 60 }, web: { x: 300, y: 60 } } }));
  await ok(c.put(`/api/diagrams/${key}/layout`, { lineShape: "straight", sizes: { web: { w: 240, h: 120 } } }));
  await ok(c.post(`/api/diagrams/${key}/stickies`, { text: "Remember the coupon", x: 10, y: 10 }));
  await ok(c.post(`/api/diagrams/${key}/attachments`, { add: [{ local: "~/specs/checkout.pdf" }] }));
  rewrite(s.dir, (ws) => {
    const v = ws.views.dynamicViews.find((x) => x.key === key)!;
    v.properties = { ...(v.properties ?? {}), "dp.future": "from a newer dp", "custom.keep": "not dp's" };
  });
  return { s, c: client(s.dir), key };
}

describe("renumbering", () => {
  it("keeps dp.variant and dp.variantOf when the steps change", async () => {
    const { c, key } = await withFlow();
    await ok(c.put(`/api/flows/${key}`, { variant: "A", variantOf: "Checkout" }));
    const steps = (await flowsOf(c)).find((f) => f.key === key).steps;
    // Drop the first step: every step after it is renumbered.
    await ok(c.put(`/api/flows/${key}`, { steps: steps.slice(1) }));
    const f = (await flowsOf(c)).find((x) => x.key === key);
    expect(f.steps.map((x: any) => x.order)).toEqual(["1", "2", "3"]);
    expect(f).toMatchObject({ variant: "A", variantOf: "Checkout" });
  });

  it("keeps them when a relationship goes and the steps are renumbered", async () => {
    const { s, c, key } = await withFlow();
    await ok(c.put(`/api/flows/${key}`, { variant: "A", variantOf: "Checkout" }));
    await ok(c.delete(`/api/relationships/${s.rel.apiDb}`));
    const f = (await flowsOf(c)).find((x) => x.key === key);
    expect(f.steps).toHaveLength(3);
    expect(f).toMatchObject({ variant: "A", variantOf: "Checkout" });
  });
});

describe("making a variant", () => {
  it("copies the steps, step data, description, positions and layout entry, and starts a group named after the source", async () => {
    const { s, c, key } = await withFlow();
    const r = await ok(c.post(`/api/flows/${key}/variants`, { label: "B" }));
    const flows = await flowsOf(c);
    const a = flows.find((f) => f.key === key);
    const b = flows.find((f) => f.key === r.key);
    expect(r.key).not.toBe(key);
    expect(a).toMatchObject({ variant: "A", variantOf: "Checkout", title: "Checkout" });
    expect(b).toMatchObject({ variant: "B", variantOf: "Checkout", title: "Checkout, variant B", description: "How an order is placed" });
    expect(b.steps).toEqual(a.steps);
    expect(b.steps[0]).toMatchObject({ description: "Opens the cart", example: '{"cart": 1}', format: "JSON", order: "1" });
    expect(b.steps[3]).toMatchObject({ response: true });
    // Positions are in the view; the layout entry is the sidecar's.
    const at = (k: string) => Object.fromEntries(viewOf(s.dir, k)!.elements.map((e) => [e.id, [e.x, e.y]]));
    expect(at(r.key)).toEqual(at(key));
    expect(at(r.key).alice).toEqual([80, 120]); // stored in Structurizr units: twice the canvas value
    const sc = sidecarOf(s.dir);
    expect(sc.layouts[r.key]).toEqual(sc.layouts[key]);
    expect(sc.layouts[r.key]).toMatchObject({ lineShape: "straight", sizes: { web: { w: 240, h: 120 } } });
    // The copy is its own: changing the copy's layout leaves the source's.
    await ok(c.put(`/api/diagrams/${r.key}/layout`, { lineShape: "curved" }));
    expect(sidecarOf(s.dir).layouts[key].lineShape).toBe("straight");
  });

  it("does not copy sticky notes, attached files, or other dp.* keys, and keeps keys that are not dp's", async () => {
    const { s, c, key } = await withFlow();
    const r = await ok(c.post(`/api/flows/${key}/variants`, { label: "B" }));
    const source = viewOf(s.dir, key)!;
    expect(Object.keys(source.properties ?? {})).toEqual(expect.arrayContaining(["dp.stickies", "dp.attachments", "dp.future"]));
    const copy = viewOf(s.dir, r.key)!;
    const keys = Object.keys(copy.properties ?? {}).sort();
    expect(keys).toEqual(["custom.keep", "dp.flow", "dp.stepData", "dp.variant", "dp.variantOf"]);
    expect(copy.properties!["dp.stepData"]).toBe(source.properties!["dp.stepData"]);
    expect(copy.properties!["dp.variant"]).toBe("B");
    expect(((await ok(c.get(`/api/diagrams/${r.key}`))) as any).stickies ?? []).toEqual([]);
    expect(errorsOf(s.dir)).toEqual([]);
  });

  it("is one undo step", async () => {
    const { c, key } = await withFlow();
    const before = await flowsOf(c);
    await ok(c.post(`/api/flows/${key}/variants`, { label: "B" }));
    expect(await flowsOf(c)).toHaveLength(before.length + 1);
    await ok(c.post("/api/undo"));
    const after = await flowsOf(c);
    expect(after).toEqual(before);
    expect(after.find((f) => f.key === key)).not.toHaveProperty("variant");
    await ok(c.post("/api/redo"));
    expect(await flowsOf(c)).toHaveLength(before.length + 1);
  });

  it("takes the group and the source's label from the request, and later variants join the group", async () => {
    const { c, key } = await withFlow();
    const b = await ok(c.post(`/api/flows/${key}/variants`, { label: "treatment", group: "Checkout test", sourceLabel: "control" }));
    const flows = await flowsOf(c);
    expect(flows.find((f) => f.key === key)).toMatchObject({ variant: "control", variantOf: "Checkout test" });
    expect(flows.find((f) => f.key === b.key)).toMatchObject({ variant: "treatment", variantOf: "Checkout test", title: "Checkout test, variant treatment" });
    // A third variant, made from the second, joins the same group.
    const third = await ok(c.post(`/api/flows/${b.key}/variants`, { label: "C" }));
    expect((await flowsOf(c)).find((f) => f.key === third.key)).toMatchObject({ variant: "C", variantOf: "Checkout test" });
    // A flow already in a group refuses a different group or a different label for itself.
    expect((await c.post(`/api/flows/${b.key}/variants`, { label: "D", group: "Elsewhere" })).status).toBe(422);
    expect((await c.post(`/api/flows/${b.key}/variants`, { label: "D", sourceLabel: "other" })).status).toBe(422);
    expect((await c.post(`/api/flows/nope/variants`, { label: "B" })).status).toBeGreaterThanOrEqual(400);
    expect((await c.post(`/api/flows/${key}/variants`, { label: "" })).status).toBe(422);
    expect((await c.post(`/api/flows/${key}/variants`, { label: "E", surprise: 1 })).status).toBe(422);
  });

  it("refuses a duplicate label in a group, case ignored, the source's own label included", async () => {
    const { c, key } = await withFlow();
    await ok(c.post(`/api/flows/${key}/variants`, { label: "B" }));
    for (const label of ["B", "b", "A", "a"]) {
      const r = await c.post(`/api/flows/${key}/variants`, { label });
      expect(r.status, label).toBe(422);
      expect(r.json().detail).toMatch(/already has a variant/);
    }
    expect((await flowsOf(c)).filter((f) => f.variantOf === "Checkout")).toHaveLength(2);
    // The same through an edit of a third flow's label.
    const { key: other } = await ok(c.post("/api/flows", { title: "Other" }));
    await ok(c.put(`/api/flows/${other}`, { variant: "C", variantOf: "Checkout" }));
    expect((await c.put(`/api/flows/${other}`, { variant: "b" })).status).toBe(422);
    expect((await c.put(`/api/flows/${other}`, { variant: "x" })).status, "a label alone is fine on a flow that already has its group").toBe(200);
  });

  it("checks the label and the group: one line, within 40 and 80 characters, both or neither", async () => {
    const { c, key } = await withFlow();
    expect((await c.post(`/api/flows/${key}/variants`, { label: "x".repeat(41) })).status).toBe(422);
    expect((await c.post(`/api/flows/${key}/variants`, { label: "a\nb" })).status).toBe(422);
    expect((await c.post(`/api/flows/${key}/variants`, { label: "B", group: "g".repeat(81) })).status).toBe(422);
    expect((await c.post(`/api/flows/${key}/variants`, { label: "x".repeat(40), group: "g".repeat(80) })).status).toBe(200);
    expect((await flowsOf(c)).find((f) => f.key === key)).toMatchObject({ variantOf: "g".repeat(80) });
    const { key: other } = await ok(c.post("/api/flows", { title: "Other" }));
    expect((await c.put(`/api/flows/${other}`, { variant: "A" })).status).toBe(422);
    await ok(c.put(`/api/flows/${other}`, { variant: "A", variantOf: "Group" }));
    await ok(c.put(`/api/flows/${other}`, { variant: "", variantOf: "" }));
    expect((await flowsOf(c)).find((f) => f.key === other)).not.toHaveProperty("variant");
  });
});

describe("who may make a variant", () => {
  const role = (id: string, perms: readonly ProjectPermission[]): RoleDef => ({ id, name: id, permissions: [...perms], defaultLens: "architect", cannotSee: [] });
  const ROLES = {
    editor: role("editor", ["open", "edit"]),
    drafter: role("drafter", ["open", "draft.create", "draft.edit"]),
    onlycreate: role("onlycreate", ["open", "draft.create"]),
    reader: role("reader", ["open"]),
  };

  const c0 = async (c: Client) => (await flowsOf(c)).filter((f) => f.variantOf);

  async function setup() {
    const { s, key } = await withFlow();
    saveRoles(s.dir, [...presetRoles(), ...Object.values(ROLES)], null);
    const c = client(s.dir, { users: [{ name: "admin", role: "architect" }, ...Object.keys(ROLES).map((r) => ({ name: r, role: r }))] });
    return { s, key, c, as: (n: string) => c.as(n) };
  }

  it("on main it needs `edit`", async () => {
    const { key, as } = await setup();
    expect((await (await as("reader")).post(`/api/flows/${key}/variants`, { label: "B" })).status).toBe(403);
    expect((await (await as("drafter")).post(`/api/flows/${key}/variants`, { label: "B" })).status).toBe(403);
    expect((await (await as("editor")).post(`/api/flows/${key}/variants`, { label: "B" })).status).toBe(200);
    expect((await c0(await as("admin"))).length).toBe(2);
  });

  it("in a draft it needs `draft.edit`, in one's own draft", async () => {
    const { key, as } = await setup();
    const drafter = await as("drafter");
    const { id } = await ok(drafter.post("/api/drafts", { title: "Variants" }));
    expect((await drafter.at(`draft:${id}`).post(`/api/flows/${key}/variants`, { label: "B" })).status).toBe(200);
    // main is untouched
    expect(await c0(drafter)).toEqual([]);
    const half = await as("onlycreate");
    const { id: id2 } = await ok(half.post("/api/drafts", { title: "No edit" }));
    expect((await half.at(`draft:${id2}`).post(`/api/flows/${key}/variants`, { label: "B" })).status).toBe(403);
    // Another person's draft: not without draft.edit.any.
    expect((await (await as("reader")).at(`draft:${id}`).post(`/api/flows/${key}/variants`, { label: "C" })).status).toBe(403);
  });
});

describe("a variant in a file", () => {
  const twoViews = (s: Shop, key: string, second: Record<string, string>) =>
    rewrite(s.dir, (ws) => {
      const v = ws.views.dynamicViews.find((x) => x.key === key)!;
      const copy = { ...structuredClone(v), key: "flow-twin", title: "Twin", properties: { ...(v.properties ?? {}), ...second } };
      ws.views.dynamicViews.push(copy);
    });

  it("is a dp check error when a label is used twice in a group, case ignored, naming both flows", async () => {
    const { s, key } = await withFlow();
    twoViews(s, key, { "dp.variant": "b", "dp.variantOf": "Checkout" });
    rewrite(s.dir, (ws) => {
      const v = ws.views.dynamicViews.find((x) => x.key === key)!;
      v.properties = { ...v.properties, "dp.variant": "B", "dp.variantOf": "Checkout" };
    });
    const e = errorsOf(s.dir);
    expect(e).toContain(`The flows with keys "${key}" and "flow-twin" are each variant "B" of the group "Checkout": a label is used once in a group.`);
    // The same label in another group is fine.
    twoViews(s, key, {});
    rewrite(s.dir, (ws) => {
      for (const v of ws.views.dynamicViews.filter((x) => x.key === "flow-twin")) v.properties = { ...v.properties, "dp.variantOf": "Another group" };
    });
  });

  it("is a dp check error for one of label and group without the other, a line break, or too long", () => {
    return withFlow().then(({ s, key }) => {
      const set = (props: Record<string, string>) =>
        rewrite(s.dir, (ws) => {
          const v = ws.views.dynamicViews.find((x) => x.key === key)!;
          const keep = Object.fromEntries(Object.entries(v.properties ?? {}).filter(([k]) => !k.startsWith("dp.variant")));
          v.properties = { ...keep, ...props };
        });
      set({ "dp.variant": "A" });
      expect(errorsOf(s.dir).join("\n")).toContain(`The flow with key "${key}" has a variant label but no variant group (dp.variantOf): set both or neither.`);
      set({ "dp.variantOf": "G" });
      expect(errorsOf(s.dir).join("\n")).toContain(`has a variant group but no variant label (dp.variant): set both or neither.`);
      set({ "dp.variant": "A\nB", "dp.variantOf": "G" });
      expect(errorsOf(s.dir).join("\n")).toContain("its variant label (dp.variant) has a line break");
      set({ "dp.variant": "x".repeat(41), "dp.variantOf": "G" });
      expect(errorsOf(s.dir).join("\n")).toContain("its variant label (dp.variant) is 41 characters; the limit is 40.");
      set({ "dp.variant": "A", "dp.variantOf": "g".repeat(81) });
      expect(errorsOf(s.dir).join("\n")).toContain("its variant group (dp.variantOf) is 81 characters; the limit is 80.");
      set({ "dp.variant": "A", "dp.variantOf": "G" });
      expect(errorsOf(s.dir)).toEqual([]);
    });
  });
});

describe("drafts that make variants", () => {
  const flowCount = async (c: Client) => (await flowsOf(c)).length;

  it("a draft's variant is a change, and applying it brings the new flow and the source's label to main", async () => {
    const { c, key } = await withFlow();
    const { id } = await ok(c.post("/api/drafts", { title: "A/B" }));
    const d = c.at(`draft:${id}`);
    const { key: b } = await ok(d.post(`/api/flows/${key}/variants`, { label: "B" }));
    const changes = await ok(c.at(`draft:${id}`, "base").get("/api/changes"));
    expect(changes.flows.find((f: any) => f.id === b)?.change).toBe("added");
    const source = changes.flows.find((f: any) => f.id === key);
    expect(source.change).toBe("changed");
    expect(source.fields.map((f: any) => f.label).sort()).toEqual(["Variant", "Variant group"]);
    const before = await flowCount(c);
    await ok(c.post(`/api/drafts/${id}/apply`));
    const flows = await flowsOf(c);
    expect(flows).toHaveLength(before + 1);
    expect(flows.find((f) => f.key === key)).toMatchObject({ variant: "A", variantOf: "Checkout" });
    expect(flows.find((f) => f.key === b)).toMatchObject({ variant: "B", variantOf: "Checkout" });
  });

  it("two drafts that each make the same variant B of one flow merge cleanly: the units are the same on both sides", async () => {
    const { c, key } = await withFlow();
    const one = await ok(c.post("/api/drafts", { title: "First" }));
    const two = await ok(c.post("/api/drafts", { title: "Second" }));
    const k1 = (await ok(c.at(`draft:${one.id}`).post(`/api/flows/${key}/variants`, { label: "B" }))).key;
    const k2 = (await ok(c.at(`draft:${two.id}`).post(`/api/flows/${key}/variants`, { label: "B" }))).key;
    expect(k1).toBe(k2);
    const before = await flowCount(c);
    await ok(c.post(`/api/drafts/${one.id}/apply`));
    const preview = await ok(c.get(`/api/drafts/${two.id}/apply-preview`));
    expect(preview.conflicts).toEqual([]);
    await ok(c.post(`/api/drafts/${two.id}/apply`));
    const flows = await flowsOf(c);
    expect(flows).toHaveLength(before + 1);
    expect(flows.filter((f) => f.variant === "B")).toHaveLength(1);
  });

  it("they conflict when the two copies differ, for example one draft also changes a step of its copy", async () => {
    const { c, key } = await withFlow();
    const one = await ok(c.post("/api/drafts", { title: "First" }));
    const two = await ok(c.post("/api/drafts", { title: "Second" }));
    await ok(c.at(`draft:${one.id}`).post(`/api/flows/${key}/variants`, { label: "B" }));
    const { key: k2 } = await ok(c.at(`draft:${two.id}`).post(`/api/flows/${key}/variants`, { label: "B" }));
    const dTwo = c.at(`draft:${two.id}`);
    const steps = (await flowsOf(dTwo)).find((f) => f.key === k2).steps;
    await ok(dTwo.put(`/api/flows/${k2}`, { steps: steps.slice(0, 2) }));
    await ok(c.post(`/api/drafts/${one.id}/apply`));
    const r = await c.post(`/api/drafts/${two.id}/apply`);
    expect(r.status).toBe(409);
    expect(r.json().conflicts.length).toBeGreaterThan(0);
    expect(
      r
        .json()
        .conflicts.map((x: any) => x.label)
        .join(" "),
    ).toContain("Checkout, variant B");
  });

  it("a duplicate label that only the merge brings is refused at apply, as a model rule", async () => {
    const { c, key } = await withFlow();
    // A group of two: "A" (the Checkout flow) and "C".
    const { key: other } = await ok(c.post(`/api/flows/${key}/variants`, { label: "C" }));
    const one = await ok(c.post("/api/drafts", { title: "Adds B" }));
    const two = await ok(c.post("/api/drafts", { title: "Renames C to B" }));
    await ok(c.at(`draft:${one.id}`).post(`/api/flows/${key}/variants`, { label: "B" }));
    await ok(c.at(`draft:${two.id}`).put(`/api/flows/${other}`, { variant: "B" }));
    await ok(c.post(`/api/drafts/${one.id}/apply`));
    const r = await c.post(`/api/drafts/${two.id}/apply`);
    expect(r.status).toBe(409);
    expect(
      r
        .json()
        .conflicts.map((x: any) => x.reason)
        .join(" "),
    ).toMatch(/variant "B" of the group "Checkout": a label is used once in a group/);
    // Nothing was applied: main has no flow named twice.
    expect((await flowsOf(c)).filter((f) => f.variant === "B")).toHaveLength(1);
  });
});
