/** The five built-in lenses (Wave 19): what each shows, the overlay of Security, and a project's own lens that takes the place of a built-in one. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { planTask, type BmoEnv } from "../../src/assistant/runTask.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { BUILTIN_LENSES, emptySidecar, lensesOf, lensNameTaken, makeLens, type Sidecar } from "../../src/core/designPerspectivesFile.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { errors } from "../../src/core/validate.js";
import { emptyWorkspace } from "../../src/core/workspace.js";
import type { Lens } from "../../src/shared/types.js";
import { decodeSpec } from "../../ui/src/colourOverlays.js";
import { client, demoDir, ok } from "./helpers.js";

/** A sidecar with these lenses of its own. */
const having = (...lenses: Partial<Lens>[]): Sidecar => ({ ...emptySidecar(), lenses: lenses.map((l) => makeLens({ id: "own", name: "Own", ...l })) });
const ids = (lenses: readonly { id: string }[]): string[] => lenses.map((l) => l.id);

describe("the built-in lenses", () => {
  it("are five, each with an ID and a name of its own, and each is what makeLens makes of it", () => {
    expect(ids(BUILTIN_LENSES)).toEqual(["engineer", "architect", "devops", "security", "business"]);
    expect(new Set(BUILTIN_LENSES.map((l) => l.name.toLowerCase())).size).toBe(5);
    for (const l of BUILTIN_LENSES) {
      expect(l.builtin).toBe(true);
      expect(makeLens(l)).toEqual(l);
    }
  });

  const TABLE: Record<string, Partial<Lens>> = {
    devops: {
      name: "DevOps",
      visibleLevels: ["context", "container", "component"],
      visibleSections: ["technology", "characteristics", "details", "notes", "usage", "sensitive", "code", "contracts"],
      defaultOverlay: "@tech",
      showTechnology: true,
    },
    security: {
      name: "Security",
      visibleLevels: ["landscape", "context", "container", "component"],
      visibleSections: ["technology", "characteristics", "details", "notes", "tradeoffs", "usage", "sensitive", "contracts"],
      defaultOverlay: "@char:Security",
      showTechnology: true,
    },
    business: {
      name: "Business",
      visibleLevels: ["landscape", "context"],
      visibleSections: ["characteristics", "cost", "details", "notes", "tradeoffs"],
      defaultOverlay: "@cost",
      showTechnology: false,
    },
  };

  it.each(Object.entries(TABLE))("%s shows what its row of the table says, and hides no tag group", async (id, row) => {
    const { lenses } = await ok(client().get("/api/state"));
    expect(lenses.find((l: Lens) => l.id === id)).toEqual({ id, ...row, hiddenTagGroups: [], showDescriptions: true, builtin: true });
  });

  it("start on an overlay that the page can read", () => {
    const start = (id: string) => decodeSpec(lensesOf(emptySidecar()).find((l) => l.id === id)!.defaultOverlay);
    expect(start("devops")).toEqual({ kind: "tech" });
    expect(start("security")).toEqual({ kind: "char", name: "Security" });
    expect(start("business")).toEqual({ kind: "cost" });
  });

  it("Security starts on the characteristic as the project spells it, and on none when the project has no such characteristic", () => {
    const overlay = (...names: string[]) => lensesOf({ ...emptySidecar(), characteristics: names.map((name) => ({ name, description: "" })) }).find((l) => l.id === "security")!.defaultOverlay;
    expect(overlay("Scalability", "SECURITY")).toBe("@char:SECURITY");
    expect(overlay("Scalability", "Cyber security")).toBeNull();
    expect(overlay()).toBeNull();
    expect(BUILTIN_LENSES.find((l) => l.id === "security")!.defaultOverlay).toBeNull();
  });
});

describe("a project's own lens with the ID or the name of a built-in one", () => {
  it("is listed instead of DevOps, Security or Business, and the others stay", () => {
    expect(ids(lensesOf(having({ id: "devops", name: "Our operations" })))).toEqual(["engineer", "architect", "security", "business", "devops"]);
    expect(ids(lensesOf(having({ id: "ours", name: "devops " })))).toEqual(["engineer", "architect", "security", "business", "ours"]);
    expect(ids(lensesOf(having({ id: "security-review", name: "Security review" })))).toEqual(["engineer", "architect", "devops", "security", "business", "security-review"]);
    expect(lensesOf(having({ id: "business", name: "B" })).find((l) => l.id === "business")).toMatchObject({ name: "B", builtin: false });
  });

  it("is no problem for dp check, where one with the ID of Engineer or Architect still is", () => {
    const problems = (l: Partial<Lens>) => errors(emptyWorkspace("W"), having(l));
    for (const l of [
      { id: "devops", name: "DevOps" },
      { id: "ours", name: "SECURITY" },
      { id: "business", name: "Money" },
    ])
      expect(problems(l)).toEqual([]);
    expect(problems({ id: "engineer", name: "Ours" })).toEqual(['The lens ID "engineer" is reserved for the built-in Engineer lens.']);
    expect(problems({ id: "architect", name: "Ours" })).toHaveLength(1);
  });

  it("a name that would take the place of a built-in lens is taken in any case, but not from the lens that has it", () => {
    expect(["DevOps", "devops", " BUSINESS ", "Architect"].map((n) => lensNameTaken(emptySidecar(), n))).toEqual([true, true, true, true]);
    expect(["Ops", "Security review"].map((n) => lensNameTaken(emptySidecar(), n))).toEqual([false, false]);
    const own = having({ id: "ours", name: "devops" });
    expect(lensNameTaken(own, "devops", "ours")).toBe(false);
    expect(lensNameTaken(own, "DevOps", "ours")).toBe(false);
    expect(lensNameTaken(own, "security", "ours")).toBe(true);
    // As before Wave 19: a lens may be called "architect" beside Architect.
    expect(lensNameTaken(emptySidecar(), "architect")).toBe(false);
  });
});

/** A demo project from before the wave, with two lenses of its own that the wave would now make: one by its ID, one by its name. */
function before(): { dir: string; file: string } {
  const dir = demoDir();
  const file = path.join(dir, "architecture", "designperspectives.json");
  const sc = JSON.parse(fs.readFileSync(file, "utf-8"));
  const lens = (id: string, name: string) => ({ ...sc.lenses[0], id, name, visibleLevels: ["container"], defaultOverlay: "@findings" });
  sc.lenses.push(lens("devops", "DevOps"), lens("money", "business"));
  fs.writeFileSync(file, JSON.stringify(sc, null, 2) + "\n");
  return { dir, file };
}

describe("a project from before the wave", () => {
  it("opens with its own lenses as they are, and its file is not touched by an edit of the model", async () => {
    const { dir, file } = before();
    const was = fs.readFileSync(file, "utf-8");
    const c = client(dir);
    const { lenses, loadErrors } = await ok(c.get("/api/state"));
    expect(loadErrors).toEqual([]);
    expect(ids(lenses)).toEqual(["engineer", "architect", "security", "security-review", "product-owner", "operations", "finance", "devops", "money"]);
    expect(lenses.find((l: Lens) => l.id === "devops")).toMatchObject({ builtin: false, visibleLevels: ["container"], defaultOverlay: "@findings" });
    await ok(c.post("/api/elements", { kind: "person", name: "Auditor" }));
    expect(fs.readFileSync(file, "utf-8")).toBe(was);
  });

  it("its own lens can be changed and deleted, and then the built-in one is back", async () => {
    const c = client(before().dir);
    const listed = async () => ids((await ok(c.get("/api/state"))).lenses);
    await ok(c.put("/api/lenses/devops", { name: "Operations team", visibleLevels: ["component"] }));
    expect(await listed(), "still by its ID").not.toContain("business");
    expect((await ok(c.get("/api/state"))).lenses.filter((l: Lens) => l.id === "devops")).toMatchObject([{ name: "Operations team", builtin: false }]);
    await ok(c.delete("/api/lenses/devops"));
    const built = (await ok(c.get("/api/state"))).lenses.filter((l: Lens) => l.id === "devops");
    expect(built).toMatchObject([{ name: "DevOps", builtin: true }]);
    expect((await c.put("/api/lenses/devops", { name: "X" })).status).toBe(403);
    expect((await c.delete("/api/lenses/devops")).status).toBe(403);
    // By its name: a new name is enough.
    await ok(c.put("/api/lenses/money", { name: "business", visibleLevels: ["context"] }));
    expect(await listed()).not.toContain("business");
    await ok(c.put("/api/lenses/money", { name: "Money" }));
    expect(await listed()).toContain("business");
    expect((await c.put("/api/lenses/money", { name: "business" })).status).toBe(422);
  });

  it("a new lens never gets the ID or the name of a built-in one that is listed", async () => {
    const c = client();
    for (const name of ["DevOps", "security", " Business"]) expect((await c.post("/api/lenses", { name })).json().detail, name).toBe(`A lens named "${name.trim()}" already exists.`);
    expect(await ok(c.post("/api/lenses", { name: "Dev/Ops" }))).toEqual({ id: "dev-ops" });
    expect(await ok(c.post("/api/lenses", { name: "Security!" }))).toEqual({ id: "security-2" });
  });

  it("BMO sends what the project's own lens shows, and what the built-in one shows elsewhere", () => {
    const sections = (dir: string, lens: string): string => {
      const project = new Project(dir);
      const code = new DiskCode(null);
      const env: BmoEnv = { project, drafts: new Drafts(project, null), disk: code, view: { src: project, ref: "main", code } };
      const plan = planTask(env, { task: "explain", element: "payments-service", lens });
      return /Sections this audience sees: (.*)/.exec(plan.pack!.blocks.map((b) => b.text).join("\n"))![1]!;
    };
    const [old, fresh] = [before().dir, demoDir()];
    expect(sections(fresh, "business")).toBe("characteristics, cost, details, notes, tradeoffs");
    expect(sections(fresh, "devops")).toBe(sections(fresh, "DevOps"));
    const own = new Project(old).sidecar.lenses[0]!.visibleSections.join(", ");
    expect(sections(old, "devops")).toBe(own);
    expect(sections(old, "Business")).toBe(own);
    expect(() => sections(fresh, "Finance team")).toThrow(/Lenses: Engineer, Architect, DevOps, Security, Business, /);
  });
});

describe("a role's default lens", () => {
  it("can be one of the new ones, which its holders then start in, and the Roles tab offers all five", async () => {
    const dir = demoDir();
    saveRoles(
      dir,
      presetRoles().map((r) => (r.id === "viewer" ? { ...r, defaultLens: "business" } : r)),
      null,
    );
    const c = client(dir, { users: true });
    const viewer = await c.as("viewer");
    const architect = await c.as("architect");
    expect((await ok(viewer.get("/api/state"))).defaultLens).toBe("business");
    expect((await ok(architect.get("/api/state"))).defaultLens).toBe("architect");
    expect((await ok(architect.get("/api/roles"))).lenses.slice(0, 5)).toEqual(BUILTIN_LENSES.map(({ id, name }) => ({ id, name })));
  });
});
