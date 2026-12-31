/** The shown owner (Wave 27, MOD-18): an element's own owner, else its nearest ancestor's; computed on read, never stored, and no change for a diff, backtracking or a static export's `--without owners`. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { diffMarkdown } from "../../src/core/cliReports.js";
import { diffModels } from "../../src/core/diff.js";
import { BANK_DIR, Project } from "../../src/core/project.js";
import { readDemoHistory, writeDemoHistory } from "../../src/demo/demoHistory.js";
import { materialise } from "../../src/export/materialise.js";
import { parseChoices } from "../../src/export/exportHtml.js";
import { shownOwner, type OwnerElement } from "../../src/shared/owner.js";
import { client, demoDir, ok } from "./helpers.js";

const el = (id: string, owner: string | undefined, parentId: string | null = null, name = id.toUpperCase()): OwnerElement => ({ id, name, owner: owner as string, parentId: parentId as string });
const map = (...list: OwnerElement[]) => new Map(list.map((e) => [e.id, e]));

describe("shownOwner", () => {
  const tree = map(el("sys", "Core team", null, "System"), el("box", "", "sys", "Box"), el("part", "", "box", "Part"), el("mine", "Part team", "box", "Mine"));

  it("an element's own owner wins, with no ancestor named", () => {
    expect(shownOwner(tree, "sys")).toEqual({ owner: "Core team", from: null });
    expect(shownOwner(tree, "mine")).toEqual({ owner: "Part team", from: null });
  });

  it("falls back to the nearest ancestor's: from a parent and from a grandparent", () => {
    expect(shownOwner(tree, "box")).toEqual({ owner: "Core team", from: { id: "sys", name: "System" } });
    expect(shownOwner(tree, "part")).toEqual({ owner: "Core team", from: { id: "sys", name: "System" } });
    const nearer = map(el("sys", "Core team"), el("box", "Box team", "sys"), el("part", "", "box"));
    expect(shownOwner(nearer, "part")).toEqual({ owner: "Box team", from: { id: "box", name: "BOX" } });
  });

  it("none gives an empty owner and no source", () => {
    const none = map(el("sys", ""), el("box", "", "sys"));
    expect(shownOwner(none, "box")).toEqual({ owner: "", from: null });
    expect(shownOwner(none, "sys")).toEqual({ owner: "", from: null });
  });

  it("white space only counts as none, and an owner is trimmed", () => {
    const m = map(el("sys", "  Core team \n"), el("box", " \t\n ", "sys"), el("deep", "   ", "box"));
    expect(shownOwner(m, "box")).toEqual({ owner: "Core team", from: { id: "sys", name: "SYS" } });
    expect(shownOwner(m, "deep")).toEqual({ owner: "Core team", from: { id: "sys", name: "SYS" } });
    expect(shownOwner(m, "sys")).toEqual({ owner: "Core team", from: null });
  });

  it("an unknown ID, a missing owner field and a parent that is not in the map end quietly", () => {
    expect(shownOwner(tree, "nope")).toEqual({ owner: "", from: null });
    expect(shownOwner(map(el("a", undefined, "ghost")), "a")).toEqual({ owner: "", from: null });
    expect(shownOwner(map(el("a", "", "ghost")), "a")).toEqual({ owner: "", from: null });
  });

  it("a cycle in hand-made data ends, and a self parent too", () => {
    const loop = map(el("a", "", "b"), el("b", "", "c"), el("c", "", "a"));
    expect(shownOwner(loop, "a")).toEqual({ owner: "", from: null });
    const loopWithOwner = map(el("a", "", "b"), el("b", "", "c"), el("c", "Ring team", "a"));
    expect(shownOwner(loopWithOwner, "a")).toEqual({ owner: "Ring team", from: { id: "c", name: "C" } });
    expect(shownOwner(map(el("s", "", "s")), "s")).toEqual({ owner: "", from: null });
  });
});

describe("with the demo, through the API", () => {
  const SYSTEM = "internet-banking-system";
  const owners = async (c: ReturnType<typeof client>) => Object.fromEntries((await ok(c.get("/api/state"))).elements.map((e: any) => [e.id, e.owner]));
  const shown = async (c: ReturnType<typeof client>, id: string) => {
    const s = await ok(c.get("/api/state"));
    const byId = new Map<string, OwnerElement>(s.elements.map((e: any) => [e.id, e]));
    return shownOwner(byId, id);
  };

  it("changing a system's owner changes what its components show, and writes nothing for them", async () => {
    const dir = demoDir();
    const c = client(dir);
    const file = path.join(dir, "architecture", "workspace.json");
    // The components have no owner of their own; the container "statement-job" has none either, so the system's shows through both.
    expect((await shown(c, "currency-converter")).from).toEqual({ id: SYSTEM, name: "Internet Banking System" });
    expect((await shown(c, "currency-converter")).owner).toBe("Digital Channels team");
    const before = fs.readFileSync(file, "utf-8");
    const storedBefore = await owners(c);
    await ok(c.patch(`/api/elements/${SYSTEM}`, { owner: "Renamed team" }));
    const after = fs.readFileSync(file, "utf-8");
    const changedLines = before.split("\n").filter((l) => !after.split("\n").includes(l));
    expect(changedLines.join("\n")).toContain("Digital Channels team");
    expect(after).not.toBe(before);
    expect((await shown(c, "currency-converter")).owner).toBe("Renamed team");
    expect((await shown(c, "batch-fetcher")).owner).toBe("Renamed team");
    // A component of a container with its own owner shows that one, and the system's change does not reach it.
    expect(await shown(c, "sign-in-controller")).toEqual({ owner: "Digital Channels team", from: { id: "api-application", name: "API Application" } });
    // Stored owners: only the system's own changed.
    const storedAfter = await owners(c);
    for (const id of Object.keys(storedBefore)) if (id !== SYSTEM) expect(storedAfter[id], id).toBe(storedBefore[id]);
    expect(storedAfter["currency-converter"]).toBe("");
    // The workspace file differs from the old one only in the system's owner: the text of every other element is the same.
    expect(after.replace("Renamed team", "Digital Channels team")).toBe(before);
    // An owner of its own wins over the system's.
    await ok(c.patch("/api/elements/statement-job", { owner: "Statements team" }));
    expect(await shown(c, "currency-converter")).toEqual({ owner: "Statements team", from: { id: "statement-job", name: "Statement Job" } });
    await ok(c.patch("/api/elements/statement-job", { owner: "" }));
    expect((await shown(c, "currency-converter")).owner).toBe("Renamed team");
  });

  it("the diff shows the system as changed and the child not at all", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "New owner" }));
    const draft = c.at(`draft:${id}`);
    await ok(draft.patch(`/api/elements/${SYSTEM}`, { owner: "Renamed team" }));
    const changes = await ok(draft.at(`draft:${id}`, "base").get("/api/changes"));
    expect(changes.elements.map((e: any) => [e.id, e.change])).toEqual([[SYSTEM, "changed"]]);
    expect(changes.elements[0].fields.map((f: any) => f.field)).toEqual(["owner"]);
    expect(changes.summary).toMatchObject({ added: 0, changed: 1, removed: 0 });

    const p = new Project(dir);
    const before = { workspace: structuredClone(p.workspace), sidecar: structuredClone(p.sidecar) };
    p.edit((ws) => {
      const s = ws.model.softwareSystems.find((x) => x.id === SYSTEM)!;
      (s.properties ??= {})["dp.owner"] = "Renamed team";
    });
    const after = { workspace: structuredClone(p.workspace), sidecar: structuredClone(p.sidecar) };
    const cs = diffModels(before, after, "base");
    expect(cs.elements.map((e) => e.id)).toEqual([SYSTEM]);
    const md = diffMarkdown(cs, before, after, "main", "head");
    expect(md).toContain("Internet Banking System");
    expect(md).not.toContain("Currency Converter");
  });

  it("backtracking from a stage does not see a changed system owner as a change to its component", async () => {
    const dir = demoDir();
    expect(writeDemoHistory(dir, readDemoHistory(BANK_DIR)!, Date.parse("2026-11-15T12:00:00Z"))).toBe(5);
    const c = client(dir);
    const url = "/api/backtrack?connector=mainframe-banking-system--statement-store&stage=8&days=365";
    const first = await ok(c.get(url));
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: dir, encoding: "utf-8" });
    await ok(c.patch(`/api/elements/${SYSTEM}`, { owner: "Renamed team" }));
    git("add", "architecture");
    git("commit", "-q", "-m", "The system has a new owner");
    const second = await ok(c.get(url));
    const componentSteps = (r: any) => r.steps.filter((s: any) => s.elementId && s.elementId !== SYSTEM).map((s: any) => [s.index, s.elementId, s.modelChanges]);
    expect(componentSteps(second).length).toBeGreaterThan(0);
    expect(componentSteps(second)).toEqual(componentSteps(first));
    for (const s of second.steps) for (const m of s.modelChanges) expect(String(m.what)).not.toMatch(/owner/);
  });

  it("`--without owners` removes every stored owner, so none is left to inherit", async () => {
    const dir = demoDir();
    const m = materialise(dir, { version: "main", choices: parseChoices([], ["owners"]), rule: null });
    try {
      const c = client(m.dir);
      const s = await ok(c.get("/api/state"));
      expect(s.elements.every((e: any) => e.owner === "")).toBe(true);
      const byId = new Map<string, OwnerElement>(s.elements.map((e: any) => [e.id, e]));
      for (const e of s.elements) expect(shownOwner(byId, e.id), e.id).toEqual({ owner: "", from: null });
      expect(fs.readFileSync(path.join(m.dir, "architecture", "workspace.json"), "utf-8")).not.toContain("dp.owner");
    } finally {
      m.cleanup();
    }
    // Without the choice the owners are there to inherit.
    const kept = materialise(dir, { version: "main", choices: parseChoices([], []), rule: null });
    try {
      const s = await ok(client(kept.dir).get("/api/state"));
      const byId = new Map<string, OwnerElement>(s.elements.map((e: any) => [e.id, e]));
      expect(shownOwner(byId, "sign-in-controller").owner).toBe("Digital Channels team");
    } finally {
      kept.cleanup();
    }
  });
});
