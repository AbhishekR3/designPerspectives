/** What the server answers a person whose role has a "Cannot see" list (Wave 19): the model, changes, undo, withheld permissions, routes that need the whole project, findings, tag groups, decisions and the hub. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiskCode } from "../../src/core/codeFiles.js";
import { ApplyConflict } from "../../src/core/drafts.js";
import { createDecision } from "../../src/core/decisions.js";
import { createElement, createRelationship, updateElement } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { presetRoles, projectScopes, rolesPath, saveRoles, serializeRoles } from "../../src/core/roles.js";
import { standIn } from "../../src/core/seenDrafts.js";
import { changeUser, setRole, usersPath } from "../../src/core/users.js";
import { ruleFor } from "../../src/core/visibility.js";
import { sightOf, type VisibleModel } from "../../src/core/visibleModel.js";
import { actingAs, ruleOf, signedOutWho, type Who } from "../../src/server/auth.js";
import { createHubApp, initHub, servedProjects } from "../../src/server/hub.js";
import { READ_FILTERS } from "../../src/server/readFilters.js";
import { markSeen, seenCode } from "../../src/server/routeContext.js";
import { CANNOT_FILTER, HIDDEN_DRAFT, NEEDS_WHOLE, PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import { effectivePermissions, PROJECT_PERMISSIONS, WITHHELD, withheld, type RoleDef } from "../../src/shared/permissions.js";
import { PRESET_IDS } from "../../src/shared/rules.js";
import { Client, client, ok, tmpDir, writeTestUsers, type Res } from "./helpers.js";
import { byHand, modelFiles, shop } from "./visibleFixture.js";

afterEach(() => vi.restoreAllMocks());

/** A role with every permission: what it lacks comes from its list alone. */
const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: id[0]!.toUpperCase() + id.slice(1), permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
const GUEST = role("guest", "Access: Secret");
const FULL = role("full");
const ROLES = [...presetRoles(), GUEST, FULL];
const USERS = [
  { name: "ada", role: "architect" },
  { name: "gina", role: "guest" },
  { name: "fred", role: "full" },
];

type Shop = Parameters<typeof shop>[0];

/** The shop of visibleFixture.ts with sign-in on: ada and fred see everything, gina does not see the vault. */
async function place(change?: Shop, opts = {}): Promise<{ dir: string; project: Project; ada: Client; fred: Client; gina: Client }> {
  const project = shop(change);
  const dir = project.root;
  saveRoles(dir, ROLES, null);
  const c = client(dir, { users: USERS, ...opts });
  return { dir, project, ada: await c.as("ada"), fred: await c.as("fred"), gina: await c.as("gina") };
}

/** No word of the vault: its ID, its name, its parts, its files, its notes, what is decided about it, and the flow that only it has. */
function saysNothing(text: string, what = ""): void {
  expect(text, what).not.toMatch(/vault|The keys|--keys|keys--|"keys"|lib\/keys|src\/sign|Unlock/i);
}
const detail = (r: Res): string => r.json().detail as string;
function refused(r: Res, status = 422, sentence = PARTS_HIDDEN): void {
  expect(r.status, r.text).toBe(status);
  expect(r.json()).toEqual({ detail: sentence });
}
/** What gina's lists call a draft that touches the vault: its own ID is made from its title. */
const herDraft = (dir: string, id: string): string => standIn(path.join(dir, "architecture"), id);

describe("the model a person sees", () => {
  it("the state leaves the hidden parts out, says so, and is the ordinary one for everybody else", async () => {
    const { ada, gina, dir } = await place();
    const [all, part] = [await ok(ada.get("/api/state")), await gina.get("/api/state")];
    saysNothing(part.text);
    const seen = part.json();
    expect(seen.partial).toMatchObject({ role: "Guest" });
    expect(all.elements.map((e: any) => e.id).filter((id: string) => !seen.elements.some((e: any) => e.id === id))).toEqual(["vault", "keys"]);
    expect(seen.decisions.map((d: any) => d.title)).toEqual(["Use an API", "Order first", "Keep it small"]);
    expect(seen.flows.map((f: any) => f.title)).toEqual(["Buy"]);
    expect(all).not.toHaveProperty("partial");
    const file = JSON.parse(fs.readFileSync(path.join(dir, "architecture", "workspace.json"), "utf-8"));
    expect(all.elements).toHaveLength(8 + 2);
    expect(JSON.stringify(file)).toContain("vault");
  });

  it("the version stays the same until something changed, and is not the one of the whole model", async () => {
    const { ada, gina } = await place();
    const version = async (who: Client) => (await ok(who.get("/api/state"))).version as string;
    const was = await version(gina);
    expect(await version(gina)).toBe(was);
    expect(await version(ada)).not.toBe(was);
    await ok(ada.patch("/api/elements/web", { description: "The page" }));
    expect(await version(gina)).not.toBe(was);
  });

  it("a person whose role has no list gets byte for byte what a server without sign-in answers", async () => {
    const { dir, fred } = await place();
    const other = tmpDir();
    fs.cpSync(path.join(dir, "architecture"), path.join(other, "architecture"), { recursive: true });
    const plain = client(other);
    for (const url of [
      "diagrams/landscape",
      "diagrams/containers-shop",
      "diagrams/components-vault",
      "changes?against=main",
      "notes",
      "decisions",
      "decisions/0002/markdown",
      "decisions/compliance",
      "characteristics",
      "metrics",
      "findings",
      "nothing",
    ]) {
      const [a, b] = [await fred.get(`/api/${url}`), await plain.get(`/api/${url}`)];
      expect([a.status, a.text], url).toEqual([b.status, b.text]);
    }
  });

  it("diagrams: the hidden box is not drawn, and its own diagram is not there, as one that never was", async () => {
    const { ada, gina } = await place();
    expect((await ada.get("/api/diagrams/containers-shop")).text).toContain("vault");
    const r = await gina.get("/api/diagrams/containers-shop");
    expect(r.status).toBe(200);
    saysNothing(r.text);
    const [hidden, invented] = [await gina.get("/api/diagrams/components-vault"), await gina.get("/api/diagrams/components-other")];
    expect(hidden.status).toBe(404);
    expect(hidden.text.replaceAll("vault", "other")).toBe(invented.text);
  });

  it("every route that reads the model says nothing of the hidden parts", async () => {
    const { gina } = await place();
    for (const url of [
      "notes",
      "decisions",
      "decisions/compliance",
      "metrics",
      "characteristics",
      "findings",
      "diagrams/landscape",
      "diagrams/context-shop",
      "diagrams/components-api",
      "diagrams/flow-buy",
      "roles",
      "hub",
      "me",
    ]) {
      const r = await gina.get(`/api/${url}`);
      expect(r.status, `${url}: ${r.text}`).toBe(200);
      if (url !== "roles") saysNothing(r.text, url);
    }
  });

  it("comparing versions: a change of a hidden part is no change, and a draft's title is not told", async () => {
    const { dir, ada, gina } = await place();
    const { id } = await ok(ada.post("/api/drafts", { title: "New locks" }));
    const draft = ada.at(`draft:${id}`);
    await ok(draft.patch("/api/elements/vault", { description: "Better locks" }));
    await ok(draft.patch("/api/elements/web", { description: "The page" }));
    const at = gina.at(`draft:${herDraft(dir, id)}`, "main");
    const changes = await at.get("/api/changes?against=main");
    expect(changes.status, changes.text).toBe(200);
    saysNothing(changes.text);
    expect(changes.text).toContain("web");
    const state = await at.get("/api/state");
    saysNothing(state.text);
    expect(state.text).not.toMatch(/new.locks/i);
    expect(state.json().model.title).toBe(`Draft: ${HIDDEN_DRAFT}`);
    expect(state.json().drafts).toMatchObject([{ id: herDraft(dir, id), title: HIDDEN_DRAFT, partial: true }]);
  });

  it("a tag taken away in a draft does not bring the part back: main still hides it", async () => {
    const { dir, ada, gina } = await place();
    const { id } = await ok(ada.post("/api/drafts", { title: "Open it" }));
    await ok(ada.at(`draft:${id}`).patch("/api/elements/vault", { tags: { Access: "Open" } }));
    expect((await ada.at(`draft:${id}`).get("/api/state")).text).toContain("vault");
    saysNothing((await gina.at(`draft:${herDraft(dir, id)}`).get("/api/state")).text);
    // Nor does one that was made before the tag was given in main.
    await ok(ada.patch("/api/elements/api", { tags: { Access: "Secret" } }));
    const later = await ok(gina.at(`draft:${herDraft(dir, id)}`).get("/api/state"));
    expect(later.elements.map((e: any) => e.id).sort()).toEqual(["bank", "customer", "page", "shop", "web"]);
  });

  it("a draft whose copy of main is gone is not shown: nothing says what was hidden in it", async () => {
    const { ada, gina, dir } = await place();
    const { id } = await ok(ada.post("/api/drafts", { title: "No base" }));
    fs.rmSync(path.join(dir, "architecture", "drafts", id, "base"), { recursive: true });
    refused(await gina.at(`draft:${herDraft(dir, id)}`).get("/api/state"), 422, CANNOT_FILTER);
    refused(await gina.at(`draft:${herDraft(dir, id)}`).get("/api/diagrams/landscape"), 422, CANNOT_FILTER);
  });

  it.each([
    ["its copy of main", "base/workspace.json"],
    ["its model", "workspace.json"],
  ])("a draft that has lost %s does not say where its files are, or what it is called", async (_what, file) => {
    const { ada, gina, dir } = await place();
    const { id } = await ok(ada.post("/api/drafts", { title: "Move the vault" }));
    const hers = herDraft(dir, id);
    const at = `draft:${hers}`;
    fs.rmSync(path.join(dir, "architecture", "drafts", id, file));
    const urls = ["/api/state", "/api/changes", "/api/diagrams/landscape", "/api/findings", "/api/notices", "/api/home", `/api/drafts/${hers}/plan`, `/api/drafts/${hers}/apply-preview`];
    const answers = [
      ...(await Promise.all([gina.at(at), gina.at(at, "base"), gina.at(at, "main"), gina.at("main", at)].flatMap((who) => urls.map((url) => who.get(url))))),
      await gina.post(`/api/drafts/${hers}/rebase-preview`, {}),
      await gina.post(`/api/drafts/${hers}/apply`, {}),
    ];
    for (const r of answers) {
      saysNothing(r.text);
      expect(r.text).not.toContain(dir);
      expect(r.status, r.text).toBeLessThan(500);
    }
    expect(answers.some((r) => r.status === 404)).toBe(true);
  });

  it("a version that dp cannot read says only that, not what is in its files", async () => {
    const { ada, gina, dir } = await place();
    const file = path.join(dir, "architecture", "workspace.json");
    const good = fs.readFileSync(file, "utf-8");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: dir, stdio: "pipe" });
    git("init", "-q", "-b", "main");
    const commit = (text: string, tag: string) => {
      fs.writeFileSync(file, text);
      git("add", "architecture/workspace.json");
      git("commit", "-q", "-m", tag);
      git("tag", tag);
    };
    commit('{"model": the vault', "broken");
    commit(good, "whole");
    const { id } = await ok(ada.post("/api/drafts", { title: "Torn" }));
    const hers = `draft:${herDraft(dir, id)}`;
    const says = async (who: Client, url = "/api/state", status = 422): Promise<string> => {
      const r = await who.get(url);
      expect(r.status, r.text).toBe(status);
      return detail(r);
    };
    for (const url of ["/api/state", "/api/diagrams/landscape", "/api/findings"]) {
      expect(await says(ada.at("ref:broken"), url)).toMatch(/^The model in commit \w+ cannot be read: it is not valid JSON \(line 1, column 11\)\.$/);
      expect(await says(gina.at("ref:broken"), url)).toBe(CANNOT_FILTER);
      expect(await says(gina.at("main", "ref:broken"), url)).toBe(CANNOT_FILTER);
    }
    // One that is not there is what the person asked for, and says so.
    expect(await says(gina.at("ref:none"), "/api/state", 404)).toBe(await says(ada.at("ref:none"), "/api/state", 404));
    expect((await gina.at("ref:whole").get("/api/state")).status).toBe(200);

    fs.writeFileSync(path.join(dir, "architecture", "drafts", id, "workspace.json"), '{"model": the vault');
    for (const at of [gina.at(hers), gina.at("main", hers)]) saysNothing((await at.get("/api/state")).text);
    fs.writeFileSync(file, '{"model": the vault');
    saysNothing((await gina.get("/api/state")).text);
    saysNothing((await gina.at("ref:whole").get("/api/state")).text);
  });

  it("how many problems the model has is not told to anybody who is not signed in, as soon as a role has a list", async () => {
    const broken = (project: Project) =>
      byHand(project, (ws) => {
        for (const id of ["payments--keys", "orders--vault"])
          for (const r of ws.model.softwareSystems
            .flatMap((s: any) => s.containers ?? [])
            .flatMap((c: any) => c.components ?? [])
            .flatMap((c: any) => c.relationships ?? []))
            if (r.id === id) r.destinationId = "gone";
      });
    const project = broken(shop());
    expect(project.loadErrors.length).toBeGreaterThan(1);
    const health = async (roles: RoleDef[]) => {
      saveRoles(project.root, roles, null);
      return (await ok(client(project.root, { users: USERS }).get("/api/health"))).loadErrors as number;
    };
    expect(await health([...presetRoles(), role("guest"), FULL])).toBe(project.loadErrors.length);
    expect(await health(ROLES)).toBe(1);
  });

  it("a git version from before the tag hides what main hides now", async () => {
    const project = shop();
    const dir = project.root;
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: dir, stdio: "pipe" });
    // The vault had no tag at the time.
    byHand(project, (ws) => {
      for (const c of ws.model.softwareSystems[0].containers) if (c.id === "vault") delete c.properties["dp.tag.Access"];
    });
    expect(modelFiles(project.dir).find(([f]) => f === "workspace.json")![1]).not.toContain("Secret");
    git("init", "-q", "-b", "main");
    git("add", "architecture/workspace.json", "architecture/designperspectives.json", "architecture/decisions");
    git("commit", "-q", "-m", "before");
    new Project(dir).edit((ws) => {
      ws.model.softwareSystems[0]!.containers!.find((x) => x.id === "vault")!.properties!["dp.tag.Access"] = "Secret";
    });
    saveRoles(dir, ROLES, null);
    const c = client(dir, { users: USERS });
    const [ada, gina] = [await c.as("ada"), await c.as("gina")];
    expect((await ada.at("ref:main").get("/api/state")).text).toContain("vault");
    const r = await gina.at("ref:main").get("/api/state");
    expect(r.status, r.text).toBe(200);
    saysNothing(r.text);
    const changes = await gina.at("main", "ref:main").get("/api/changes", { against: "ref:main" });
    expect(changes.status, changes.text).toBe(200);
    saysNothing(changes.text);
    expect(changes.json().summary ?? {}).not.toHaveProperty("vault");
  });
});

describe("changing what is seen", () => {
  it("an ordinary change is made, answers as always, and keeps every hidden part as it was", async () => {
    const { gina, project } = await place();
    const stored = () => new Project(project.root);
    const hidden = () => {
      const { workspace, decisions } = stored();
      const s = workspace.model.softwareSystems[0]!;
      return JSON.stringify([s.containers!.find((c) => c.id === "vault"), decisions.find((d) => d.id === "0002"), workspace.views.dynamicViews.find((v) => v.key.includes("unlock"))]);
    };
    const was = hidden();
    await ok(gina.patch("/api/elements/web", { description: "The page" }));
    const made = await ok(gina.post("/api/elements", { kind: "container", name: "Search", parentId: "shop" }));
    expect(made.id).toBe("search");
    await ok(gina.post("/api/relationships", { sourceId: "search", destinationId: "bank", description: "Asks" }));
    expect(hidden()).toBe(was);
    expect(stored().workspace.model.softwareSystems[0]!.containers!.map((c) => c.id)).toEqual(["web", "api", "vault", "search"]);
  });

  it("a hidden part cannot be changed: it is not there, as something that never was", async () => {
    const { gina, project } = await place();
    const before = modelFiles(project.dir);
    const asks: [string, string, unknown][] = [
      ["PATCH", "/api/elements/%", { description: "x" }],
      ["DELETE", "/api/elements/%", undefined],
      ["POST", "/api/elements/%/duplicate", {}],
      ["POST", "/api/elements/%/move", { parentId: "bank" }],
      ["POST", "/api/relationships", { sourceId: "web", destinationId: "%", description: "x" }],
      ["PUT", "/api/diagrams/components-%/positions", { web: { x: 1, y: 2 } }],
      ["POST", "/api/elements/update", { updates: [{ id: "%", patch: { description: "x" } }] }],
      ["POST", "/api/decisions", { title: "About it", affects: ["%"] }],
      ["PUT", "/api/decisions/0001", { affects: ["%"] }],
      ["PATCH", "/api/relationships/orders--%", { description: "x" }],
      ["DELETE", "/api/relationships/orders--%", undefined],
      ["PUT", "/api/flows/flow-buy", { steps: [{ relationshipId: "orders--%" }] }],
      ["PUT", "/api/styles/%", { fill: "#112233" }],
      ["POST", "/api/diagrams/components-%/stickies", { text: "x", x: 1, y: 1 }],
      ["POST", "/api/findings/clear", { finding: "%:aaaaaaaaaa-bbbbbbbbbb" }],
    ];
    for (const [method, url, body] of asks) {
      const ask = (id: string) => gina.req(method, url.replace("%", id), body && JSON.parse(JSON.stringify(body).replace("%", id)));
      const [hidden, invented] = [await ask("vault"), await ask("thing")];
      expect(hidden.status, `${method} ${url}: ${hidden.text}`).toBeGreaterThanOrEqual(400);
      expect([hidden.status, hidden.text.replaceAll("vault", "thing")], `${method} ${url}`).toEqual([invented.status, invented.text]);
    }
    expect(modelFiles(project.dir)).toEqual(before);
  });

  it("a change that reaches a hidden part is refused with the one sentence, and writes nothing", async () => {
    const { gina, project } = await place();
    const before = modelFiles(project.dir);
    refused(await gina.delete("/api/elements/shop")); // the vault is inside
    refused(await gina.post("/api/elements", { kind: "container", name: "The vault", parentId: "shop" })); // the name is taken
    refused(await gina.patch("/api/elements/web", { tags: { Access: "Secret" } })); // it would be gone for them
    refused(await gina.patch("/api/elements/web", { codePaths: ["src/vault"] })); // whoever names a file reads it
    expect(modelFiles(project.dir)).toEqual(before);
  });

  it("a new decision gets a number above every one there is, hidden ones and those of the drafts too, and is made", async () => {
    const { dir, ada, gina, project } = await place();
    // 0005, about the hidden keys, is the last one in main.
    const file = (id: string) => fs.readdirSync(project.decisionsDir).filter((f) => f.startsWith(id));
    const [lost] = file("0005");
    const words = fs.readFileSync(path.join(project.decisionsDir, lost!), "utf-8");
    expect(words).toContain("Lose the keys");
    expect((await ok(gina.post("/api/decisions", { title: "Paint it", affects: ["web"] }))).id).toBe("0006");
    const { id } = await ok(ada.post("/api/drafts", { title: "More locks" }));
    expect((await ok(ada.at(`draft:${id}`).post("/api/decisions", { title: "Hide the vault better", affects: ["vault"] }))).id).toBe("0007");
    expect((await ok(gina.post("/api/decisions", { title: "Paint it again", affects: [] }))).id).toBe("0008");
    expect((await ok(gina.at(`draft:${herDraft(dir, id)}`).post("/api/decisions", { title: "Paint it in the draft", affects: ["web"] }))).id).toBe("0009");
    expect(fs.readFileSync(path.join(project.decisionsDir, lost!), "utf-8")).toBe(words);
    expect(file("0005")).toEqual([lost]);
  });

  it("a decision that replaces one which a hidden decision replaced too is theirs to apply, to discard and to take back", async () => {
    // 0002, about the vault, replaces 0001.
    const { gina, ada } = await place();
    const mine = { title: "Use another API", affects: ["api"], supersedes: ["0001"], status: "accepted", context: "Why not" };
    const { id } = await ok(gina.post("/api/drafts", { title: "Mine" }));
    await ok(gina.at(`draft:${id}`).post("/api/decisions", mine));
    const listed = (await ok(gina.get("/api/state"))).drafts.find((d: any) => d.id === id);
    expect(listed).toMatchObject({ title: "Mine" });
    expect(listed.partial).toBeUndefined();
    await ok(gina.post(`/api/drafts/${id}/apply`, {}));
    const replaced = async () => (await ok(ada.get("/api/state"))).decisions.find((d: any) => d.id === "0001").supersededBy as string[];
    expect(await replaced()).toHaveLength(2);
    await ok(gina.post("/api/undo"));
    expect(await replaced()).toEqual(["0002"]);
    await ok(gina.post("/api/decisions", mine));
    await ok(gina.post("/api/undo"));
    expect(await replaced()).toEqual(["0002"]);
  });

  it("an answer that lists what went with a change lists only what was seen", async () => {
    const { ada, gina } = await place((ws, sc) => {
      const id = createElement(ws, { kind: "container", name: "Search", parentId: "shop" });
      createElement(ws, { kind: "component", name: "Index", parentId: id });
      updateElement(ws, sc, createElement(ws, { kind: "component", name: "Hidden vault index", parentId: id }), { tags: { Access: "Secret" } });
    });
    refused(await gina.delete("/api/elements/search")); // more would go than was seen
    await ok(ada.delete("/api/elements/hidden-vault-index"));
    const r = await gina.delete("/api/elements/search");
    expect(r.status, r.text).toBe(200);
    saysNothing(r.text);
  });

  it("box positions: a hidden box and an invented one get the same answer; what the automatic layout placed is not stored", async () => {
    const { gina, project } = await place();
    const at = (id: string, auto = false) => gina.put(`/api/diagrams/containers-shop/positions${auto ? "?auto=true" : ""}`, { positions: { [id]: { x: 10, y: 20 }, web: { x: 30, y: 40 } } });
    const before = modelFiles(project.dir);
    await ok(at("web", true));
    await ok(gina.put("/api/diagrams/containers-shop/layout?auto=true", { positions: { web: { x: 1, y: 1 } } }));
    expect(modelFiles(project.dir)).toEqual(before);
    const [hidden, invented] = [await at("vault"), await at("thing")];
    expect([hidden.status, hidden.text]).toEqual([invented.status, invented.text]);
    expect(modelFiles(project.dir)).not.toEqual(before);
    project.reloadIfChanged();
    const view = project.workspace.views.containerViews.find((v) => v.key === "containers-shop")!;
    expect(view.elements.find((e) => e.id === "vault")).not.toMatchObject({ x: 20 });
  });

  it("undo and redo: offered and taken only for a step that touches nothing hidden", async () => {
    const { ada, gina } = await place();
    await ok(ada.patch("/api/elements/web", { description: "One" }));
    expect(await ok(gina.get("/api/state"))).toMatchObject({ canUndo: true, canRedo: false });
    await ok(gina.post("/api/undo"));
    expect(await ok(gina.get("/api/state"))).toMatchObject({ canRedo: true });
    await ok(gina.post("/api/redo"));
    await ok(ada.patch("/api/elements/vault", { description: "Two" }));
    expect(await ok(ada.get("/api/state"))).toMatchObject({ canUndo: true });
    expect(await ok(gina.get("/api/state"))).toMatchObject({ canUndo: false });
    refused(await gina.post("/api/undo"));
    await ok(ada.post("/api/undo"));
    expect(await ok(gina.get("/api/state"))).toMatchObject({ canRedo: false });
    refused(await gina.post("/api/redo"));
  });

  it("nothing to undo is said as before", async () => {
    const { ada, gina } = await place();
    const [a, g] = [await ada.post("/api/undo"), await gina.post("/api/undo")];
    expect([g.status, g.text]).toEqual([a.status, a.text]);
  });
});

describe("what such a role does not hold", () => {
  it("the withheld permissions, whatever the definition says", async () => {
    expect(withheld(GUEST)).toEqual([...WITHHELD]);
    expect(withheld(FULL)).toEqual([]);
    expect(effectivePermissions(FULL)).toEqual(FULL.permissions);
    const { gina, fred } = await place();
    const held = async (who: Client) => (await ok(who.get("/api/state"))).permissions as string[];
    expect((await held(fred)).filter((p) => !["hub.admin", "credentials"].includes(p)).sort()).toEqual([...PROJECT_PERMISSIONS].sort());
    const [all, part] = [await held(fred), await held(gina)];
    expect(all.filter((p) => !part.includes(p)).sort()).toEqual([...WITHHELD].sort());
    expect((await ok(gina.get("/api/state"))).can).toMatchObject({ editThis: true, import: false, test: false });
    expect((await gina.get("/api/people")).status).toBe(403);
    refused(await gina.patch("/api/people/ada", { role: "viewer" }), 403, NEEDS_WHOLE);
    refused(await gina.post("/api/roles/accept", {}), 403, NEEDS_WHOLE);
    refused(await gina.put("/api/roles", { roles: ROLES }), 403, NEEDS_WHOLE);
  });

  it("each route that needs the whole project is refused, reading too, and says why", async () => {
    const { gina, fred } = await place();
    const url = (key: string) =>
      key
        .split(" ")[1]!
        .replace(/\{[^}]*\}/g, "")
        .replace(/:\w+/g, "x");
    for (const [key, filter] of Object.entries(READ_FILTERS)) {
      if (filter !== "whole") continue;
      const method = key.split(" ")[0]!;
      // The upload's body is a file, not JSON.
      refused(key === "POST /api/attachments" ? await gina.upload("a note", "note.txt") : await gina.req(method, url(key), method === "GET" ? undefined : {}), 403, NEEDS_WHOLE);
      if (method === "GET") expect((await fred.req(method, url(key))).text, key).not.toContain(NEEDS_WHOLE);
    }
    const head = await gina.req("HEAD", "/api/import");
    expect(head.status).toBe(403);
    expect((await gina.get("/api/no-such-route")).status).toBe(404);
  });

  it("the roles answer: a person with a list sees that one, and of no other role that it has one", async () => {
    const two = role("other", "Access: Open");
    const project = shop();
    saveRoles(project.root, [...ROLES, two], null);
    const c = client(project.root, { users: USERS });
    const lists = async (who: Client) => Object.fromEntries((await ok(who.get("/api/roles"))).roles.map((r: any) => [r.id, r.cannotSee]));
    expect(await lists(await c.as("gina"))).toMatchObject({ guest: ["Access: Secret"], other: [], full: [] });
    expect(await lists(await c.as("ada"))).toMatchObject({ guest: ["Access: Secret"], other: ["Access: Open"] });
    const answer = await ok((await c.as("ada")).get("/api/roles"));
    expect(answer.withheld).toMatchObject({ guest: [...WITHHELD] });
    expect(answer).not.toHaveProperty("partial");
    // She is told that lists are left out, whether there is one or not.
    expect((await ok((await c.as("gina")).get("/api/roles"))).partial).toBe(true);
    saveRoles(project.root, ROLES, null);
    expect((await ok((await c.as("gina")).get("/api/roles"))).partial).toBe(true);
  });

  it("the people answer: a person with a list who holds hub.admin is not told that a role has one", async () => {
    const project = shop();
    saveRoles(project.root, [...ROLES, role("other", "Access: Open")], null);
    const c = client(project.root, { users: USERS });
    changeUser(usersPath(project.root), "gina", { hub: ["hub.admin"] });
    const kept = async (who: string): Promise<string[]> => (await ok((await c.as(who)).get("/api/people"))).projects[0].roles.filter((r: object) => "withheld" in r).map((r: { id: string }) => r.id);
    expect(await kept("ada")).toEqual(["guest", "other"]);
    expect(await kept("gina")).toEqual([]);
  });

  it("a changed roles.json changes nothing until it is accepted, in either direction", async () => {
    const { dir, ada, gina, fred } = await place();
    fs.writeFileSync(rolesPath(dir), serializeRoles([...presetRoles(), role("guest"), role("full", "Access: Secret")]));
    saysNothing((await gina.get("/api/state")).text);
    expect((await fred.get("/api/state")).text).toContain("vault");
    const { hash } = await ok(ada.get("/api/roles/pending")).then((r) => r.pending ?? r);
    await ok(ada.post("/api/roles/accept", { hash }));
    expect((await gina.get("/api/state")).text).toContain("vault");
    saysNothing((await fred.get("/api/state")).text);
  });

  it("nobody can be left who manages the project: a role with a list does not count", async () => {
    const { ada, dir } = await place();
    const roles = ROLES.map((r) => (r.id === "full" || r.id === "architect" ? { ...r, cannotSee: ["Access: Secret"] } : r));
    const saved = await ada.put("/api/roles", { roles });
    expect(saved.status, saved.text).toBe(422);
    expect(detail(saved)).toContain(`"Cannot see" list`);
    fs.writeFileSync(rolesPath(dir), serializeRoles(roles));
    const { hash } = await ok(ada.get("/api/roles/pending")).then((r) => r.pending ?? r);
    const accepted = await ada.post("/api/roles/accept", { hash });
    expect(accepted.status, accepted.text).toBe(422);
    expect((await ada.get("/api/state")).text).toContain("vault");
  });

  it("a person whose role was not looked up is refused, never taken for one without a rule", () => {
    const who = (over: Partial<Who>): Who => ({ ...signedOutWho(false), user: { name: "gina", role: "guest" }, role: "guest", loginRequired: true, ...over }) as Who;
    expect(ruleOf(signedOutWho(false))).toBeNull();
    expect(ruleOf(who({ cannotSee: [] }))).toBeNull();
    expect(ruleOf(who({ cannotSee: ["Access: Secret"] }))).toMatchObject({ role: "guest", cannotSee: ["Access: Secret"] });
    expect(() => ruleOf(who({ cannotSee: undefined }))).toThrow(/not looked up/);
    expect(() => ruleOf(actingAs(who({ cannotSee: [] }), null))).toThrow(/not looked up/);
  });
});

describe("the code a version shows", () => {
  /** The shop with its files: the vault holds src/vault and lib/keys, the line to it src/sign.ts; everything else under src is the API's or the page's. */
  function withFiles() {
    const project = shop();
    const files = ["src/a.ts", "src/web/page.ts", "src/orders/o.ts", "src/vault/v.ts", "src/vault/keys.ts", "lib/keys/k.ts", "lib/open.ts", "src/sign.ts"];
    for (const f of files) {
      fs.mkdirSync(path.join(project.root, path.dirname(f)), { recursive: true });
      fs.writeFileSync(path.join(project.root, f), `export const at = "${f}";\n`);
    }
    // Other ways in: a link to a file, one to a folder, and one from a closed name to an open file.
    fs.symlinkSync("../vault/v.ts", path.join(project.root, "src/web/link.ts"));
    fs.symlinkSync("src/vault", path.join(project.root, "side"));
    const sight = sightOf(project, ruleFor(GUEST)!);
    const view = sight.see(project);
    return { project, view, code: seenCode(project, new DiskCode(project.root), () => (view as VisibleModel).hidden) };
  }
  const CLOSED = [
    "src/vault",
    "src/vault/v.ts",
    "src/vault/keys.ts",
    "lib/keys",
    "lib/keys/k.ts",
    "src/sign.ts",
    "src/web/link.ts",
    "side",
    "side/v.ts",
    "src/VAULT/v.ts",
    "src/web/../vault/v.ts",
    "./src/vault/v.ts",
  ];

  it("has none of the files that only hidden parts hold, by name or through a link, and none of the project's own", () => {
    const { project, code } = withFiles();
    const all = seenCode(project, new DiskCode(project.root), null);
    for (const rel of [...CLOSED, "architecture", "architecture/workspace.json", ".dp"]) {
      expect([code.kind(rel), code.read(rel), code.resolved?.(rel) ?? null, code.list(rel)], rel).toEqual([null, null, null, []]);
    }
    expect(all.read("src/vault/v.ts")).toContain("vault");
    expect(all.read("src/web/link.ts")).toContain("vault");
    expect(all.kind("architecture")).toBeNull();
    const names = (rel: string) => code.list(rel).map((e) => e.name);
    expect(names("")).toEqual(expect.arrayContaining(["src", "lib"]));
    expect(names("")).not.toContain("side");
    expect(names("src").sort()).toEqual(["a.ts", "orders", "web"]);
    expect(names("lib")).toEqual(["open.ts"]);
    const listed = [...(code.files?.() ?? [])].map((f) => (typeof f === "string" ? f : (f as { path: string }).path)).sort();
    expect(listed).toEqual(["lib/open.ts", "src/a.ts", "src/orders/o.ts", "src/web/page.ts"]);
    const many = new Map(code.readMany!(["src/vault/v.ts", "src/a.ts", "src/web/link.ts"], 10_000));
    expect([many.get("src/vault/v.ts"), many.get("src/web/link.ts"), many.get("src/a.ts")]).toEqual([null, null, 'export const at = "src/a.ts";\n']);
  });

  it("follows the model: a part that is hidden from now on closes its files at the next look", () => {
    const { project, view, code } = withFiles();
    expect(code.read("src/orders/o.ts")).toContain("orders");
    project.edit((ws, sc) => updateElement(ws, sc, "orders", { tags: { Access: "Secret" } }));
    view.reloadIfChanged();
    expect(code.read("src/orders/o.ts")).toBeNull();
    expect(code.read("src/a.ts")).toContain("src/a.ts");
  });
});

describe("errors", () => {
  it("a conflict, which is worked out on the real models, is answered without its rows unless it was filtered", async () => {
    const { ada, gina } = await place();
    const about = (what: string) => new ApplyConflict([{ what }] as never);
    const change = (who: Client) => who.patch("/api/elements/web", { description: "x" });
    vi.spyOn(Project.prototype, "put").mockImplementation(() => {
      throw about("the vault");
    });
    refused(await change(gina), 409);
    expect((await change(ada)).text).toContain("vault");
    vi.spyOn(Project.prototype, "put").mockImplementation(() => {
      throw markSeen(about("web"));
    });
    expect((await change(gina)).json()).toEqual({ detail: about("web").message, conflicts: [{ what: "web" }] });
  });

  it("the error of an edit names only what the edit was given", async () => {
    const { gina } = await place();
    const r = await gina.post("/api/elements", { kind: "container", name: "The web", parentId: "shop" });
    expect(r.status).toBe(422);
    expect(detail(r)).toContain("The web");
  });
});

/** All presets on, so every detector says what it finds. */
const everyPreset = { presets: Object.fromEntries(PRESET_IDS.map((id) => [id, true])) };

describe("findings, figures and compliance", () => {
  it("findings: what tells of a hidden part is left out, and the rest is the same finding everybody gets", async () => {
    const { ada, gina } = await place();
    await ok(ada.patch("/api/rules-settings", everyPreset));
    const all = await ok(ada.get("/api/findings"));
    const r = await gina.get("/api/findings");
    saysNothing(r.text);
    const byId = new Map(all.findings.map((f: any) => [f.id, f]));
    const part = r.json();
    expect(part.findings.length).toBeGreaterThan(5);
    for (const f of part.findings) expect(f).toEqual(byId.get(f.id));
    // The flow "Buy" goes through the vault and the keys in it: the whole finding goes, although the flow is seen.
    const mixed = (x: any) => x.findings.filter((f: any) => f.rule === "c4/mixed-levels" && f.target.id === "flow-buy");
    expect([mixed(all).length, mixed(part).length]).toEqual([1, 0]);
  });

  it("findings with a hidden neighbour: a box is not told how many others depend on it when one of them is hidden", async () => {
    const { ada, gina } = await place((ws) => {
      for (const n of [1, 2]) createRelationship(ws, { sourceId: createElement(ws, { kind: "container", name: `User ${n}`, parentId: "shop" }), destinationId: "bank", description: "Asks" });
    });
    await ok(ada.patch("/api/rules-settings", { ...everyPreset, overrides: { "structure/bottleneck": { params: { dependents: 3 } } } }));
    const about = async (who: Client) => (await ok(who.get("/api/findings"))).findings.filter((f: any) => f.target.id === "bank").map((f: any) => f.rule);
    // user-1, user-2 and api, which gina sees, and the vault.
    expect(await about(ada)).toContain("structure/bottleneck");
    expect((await about(gina)).filter((rule: string) => rule.startsWith("structure/"))).toEqual([]);
    await ok(ada.delete("/api/elements/vault"));
    expect(await about(gina)).toEqual(await about(ada));
  });

  it("findings: a loop that is made by a line that they cannot see is not told", async () => {
    // In the draft the line from the orders to the vault goes to the page instead, and closes a loop. In main it is a line to a hidden part.
    const { ada, gina, dir } = await place();
    await ok(ada.patch("/api/rules-settings", everyPreset));
    const { id } = await ok(ada.post("/api/drafts", { title: "Round" }));
    const file = path.join(dir, "architecture", "drafts", id, "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf-8"));
    const parts = ws.model.softwareSystems.find((x: any) => x.id === "shop").containers.flatMap((x: any) => x.components ?? []);
    parts.flatMap((x: any) => x.relationships ?? []).find((r: any) => r.id === "orders--vault").destinationId = "page";
    fs.writeFileSync(file, JSON.stringify(ws));
    const loops = async (who: Client) => (await ok(who.get("/api/findings"))).findings.filter((f: any) => f.rule === "structure/cycle").map((f: any) => f.target.id);
    expect(await loops(ada)).toEqual([]);
    expect(await loops(ada.at(`draft:${id}`))).not.toEqual([]);
    const hers = gina.at(`draft:${herDraft(dir, id)}`);
    expect((await ok(hers.get("/api/state"))).relationships.map((r: any) => r.id)).not.toContain("orders--vault");
    expect(await loops(hers)).toEqual([]);
  });

  it("acknowledging and clearing works for what is told, and only for that", async () => {
    const { ada, gina, project } = await place();
    const first = (await ok(gina.get("/api/findings"))).findings.find((f: any) => f.rule === "descriptions" && f.target.id === "web");
    const hidden = (await ok(ada.get("/api/findings"))).findings.find((f: any) => f.rule === "descriptions" && f.target.id === "vault");
    const after = await gina.post("/api/findings/acknowledge", { finding: first.id, reason: "Known" });
    expect(after.status, after.text).toBe(200);
    saysNothing(after.text);
    const now = after.json().findings.find((f: any) => f.id === first.id);
    expect(now.acknowledged).toMatchObject({ reason: "Known", by: "gina" });
    expect((await ok(ada.get("/api/findings"))).findings.find((f: any) => f.id === first.id).acknowledged).toMatchObject({ by: "gina" });
    const [no, never] = [
      await gina.post("/api/findings/acknowledge", { finding: hidden.id, reason: "x" }),
      await gina.post("/api/findings/acknowledge", { finding: "descriptions:aaaaaaaaaa-bbbbbbbbbb", reason: "x" }),
    ];
    expect(no.status).toBe(404);
    expect(no.text).toBe(never.text);
    const cleared = await gina.post("/api/findings/clear", { finding: first.id });
    expect(cleared.status, cleared.text).toBe(200);
    expect(cleared.json().findings.find((f: any) => f.id === first.id).acknowledged ?? null).toBeNull();
    expect(new Project(project.root).workspace.model.softwareSystems[0]!.containers!.map((c) => c.id)).toContain("vault");
    // An acknowledgement of a hidden part's finding is not there to clear.
    await ok(ada.post("/api/findings/acknowledge", { finding: hidden.id, reason: "Known" }));
    const [there, gone] = [await gina.post("/api/findings/clear", { finding: hidden.id }), await gina.post("/api/findings/clear", { finding: "descriptions:aaaaaaaaaa-bbbbbbbbbb" })];
    expect([there.status, there.text]).toEqual([gone.status, gone.text]);
    saysNothing((await gina.get("/api/findings")).text);
  });

  it("metrics and characteristics are those of the seen part", async () => {
    const { ada, gina } = await place();
    await ok(ada.patch("/api/elements/vault", { characteristic: { name: "Security", rating: 2, target: 5, driving: true } }));
    await ok(ada.patch("/api/elements/api", { characteristic: { name: "Security", rating: 3, target: 4 } }));
    const ids = (x: any) => x.levels.container.rows.map((r: any) => r.id);
    expect(ids(await ok(ada.get("/api/metrics")))).toEqual(["web", "api", "vault"]);
    expect(ids(await ok(gina.get("/api/metrics")))).toEqual(["web", "api"]);
    expect((await ada.get("/api/characteristics")).text).toContain("vault");
    const r = await gina.get("/api/characteristics");
    saysNothing(r.text);
    expect(r.text).toContain('"api"');
  });

  it("decisions: a hidden one is not there in any route, and compliance says nothing of what is hidden", async () => {
    let [both, page] = ["", ""];
    const { ada, gina } = await place((_ws, _sc, decisions) => {
      // Both name a rule; the first is about something seen and something hidden, so it is hidden too.
      const decide = (title: string, affects: string[]) =>
        createDecision(decisions, { title, affects, status: "accepted", date: "2026-12-02", compliance: "Every box has a description (`descriptions`)." });
      [both, page] = [decide("Describe the vault and the API", ["vault", "api"]), decide("Describe the page", ["web", "api"])];
    });
    for (const url of ["/api/decisions/0002", "/api/decisions/0002/markdown", `/api/decisions/${both}`]) {
      const [hidden, never] = [await gina.get(url), await gina.get(url.replace(/000\d/, "0099"))];
      expect(hidden.status).toBe(404);
      expect(hidden.text.replace(/000\d/, "0099")).toBe(never.text);
    }
    const all = await ok(ada.get("/api/decisions/compliance"));
    expect(all.decisions.map((d: any) => d.id)).toEqual([both, page]);
    const r = await gina.get("/api/decisions/compliance");
    saysNothing(r.text);
    expect(r.json().decisions.map((d: any) => d.id)).toEqual([page]);
    expect(r.json().decisions[0].dp.state).toBe(all.decisions[1].dp.state);
  });

  it("compliance never says what something was called that is gone", async () => {
    const { ada, gina, dir } = await place((_ws, _sc, decisions) => {
      createDecision(decisions, { title: "Describe it", affects: ["web", "api"], status: "accepted", date: "2026-12-02", compliance: "`descriptions`" });
    });
    const folder = path.join(dir, "architecture", "decisions");
    const file = path.join(
      folder,
      fs.readdirSync(folder).find((f) => f.endsWith("-describe-it.md"))!,
    );
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace("affects: [web, api]", "affects: [web, old-vault]"));
    expect((await ada.get("/api/decisions/compliance")).text).toContain("old-vault");
    const answer = await gina.get("/api/decisions/compliance");
    saysNothing(answer.text);
    expect(answer.json().decisions).toHaveLength(1);
  });
});

describe("tag groups and characteristics", () => {
  const values = (...names: string[]) => names.map((name) => ({ name, color: "#aabbcc" }));

  it("a person with a list adds, and never renames or removes: hidden parts may use it, and that is not said", async () => {
    const { ada, gina } = await place((_ws, sc) => void sc.tagGroups.push({ name: "Team", values: values("Red", "Blue") }));
    // "Team" is used by nothing, "Access" by the vault: the same answer.
    for (const group of ["Team", "Access"]) {
      refused(await gina.delete(`/api/tag-groups/${group}`));
      refused(await gina.put(`/api/tag-groups/${group}`, { name: "Other", values: values("Red", "Blue", "Open", "Secret") }));
      refused(await gina.put(`/api/tag-groups/${group}`, { name: group, values: values("New") }));
    }
    refused(await gina.put("/api/tag-groups/Team", { name: "Team", values: [{ name: "Rose", color: "#aabbcc", previousName: "Red" }, ...values("Blue")] }));
    await ok(gina.put("/api/tag-groups/Team", { name: "Team", description: "Who owns it", values: values("Red", "Blue", "Green") }));
    expect((await ok(ada.get("/api/state"))).tagGroups.find((g: any) => g.name === "Team")).toMatchObject({ description: "Who owns it", values: values("Red", "Blue", "Green") });
    const list = (await ok(gina.get("/api/state"))).characteristics as { name: string }[];
    refused(await gina.put("/api/characteristics", list.slice(1)));
    refused(
      await gina.put(
        "/api/characteristics",
        list.map((x, i) => (i ? x : { ...x, name: "New name", previousName: x.name })),
      ),
    );
    await ok(gina.put("/api/characteristics", [...list, { name: "Kindness", description: "" }]));
  });

  it("nobody renames or removes what a role's list names, in main or in a draft; the sentence says which role to change first", async () => {
    const { ada } = await place((_ws, sc) => void sc.tagGroups.push({ name: "Team", values: values("Red", "Blue") }));
    const { id } = await ok(ada.post("/api/drafts", { title: "Tags" }));
    for (const who of [ada, ada.at(`draft:${id}`)]) {
      for (const r of [
        await who.delete("/api/tag-groups/Access"),
        await who.put("/api/tag-groups/Access", { name: "Rights", values: values("Open", "Secret") }),
        await who.put("/api/tag-groups/Access", { name: "Access", values: values("Open") }),
        await who.put("/api/tag-groups/Access", { name: "Access", values: [...values("Open"), { name: "Closed", color: "#aabbcc", previousName: "Secret" }] }),
      ]) {
        expect(r.status, r.text).toBe(422);
        expect(detail(r)).toContain("Guest");
        expect(detail(r)).toContain("Access: Secret");
      }
      await ok(who.put("/api/tag-groups/Access", { name: "Access", values: [{ name: "Public", color: "#aabbcc", previousName: "Open" }, ...values("Secret", "More")] }));
      await ok(who.delete("/api/tag-groups/Team"));
    }
  });

  it("nor by a draft from before the list, or by taking a step back or again, on main or in a draft", async () => {
    const { dir, ada, gina, fred } = await place(undefined);
    saveRoles(dir, [...presetRoles(), role("guest"), FULL], null);
    const says = (r: Res, entry: string): void => {
      expect(r.status, r.text).toBe(422);
      expect(detail(r)).toContain("Guest");
      expect(detail(r)).toContain(entry);
    };
    const rename = (who: Client, from: string, to: string) => ok(who.put(`/api/tag-groups/${from}`, { name: to, values: values("Open", "Secret") }));
    const list = (...cannotSee: string[]) => saveRoles(dir, [...presetRoles(), role("guest", ...cannotSee), FULL], null);
    const shown = async () => (await gina.get("/api/state")).text.includes("The vault");

    const draft = (await ok(ada.post("/api/drafts", { title: "Reach" }))).id as string;
    await rename(ada.at(`draft:${draft}`), "Access", "Reach");
    list("Access: Secret");
    expect(await shown()).toBe(false);
    // The preview says so already, in the same words.
    const [preview, apply] = [await ok(ada.get(`/api/drafts/${draft}/apply-preview`)), await ada.post(`/api/drafts/${draft}/apply`, {})];
    expect(apply.status, apply.text).toBe(409);
    expect(apply.json().conflicts).toEqual(preview.conflicts);
    expect(preview.conflicts).toEqual([{ label: "Tag groups", reason: expect.stringMatching(/Guest.*Access: Secret/) }]);
    expect(await shown()).toBe(false);

    list();
    await rename(ada, "Access", "Rights");
    list("Rights: Secret");
    expect(await shown()).toBe(false);
    says(await ada.post("/api/undo"), "Rights: Secret");
    // For a person with a list too, who is not told what the list names.
    refused(await gina.post("/api/undo"));
    expect(await shown()).toBe(false);
    list("Access: Secret");
    await ok(ada.post("/api/undo"));
    expect(await shown()).toBe(false);
    says(await fred.post("/api/redo"), "Access: Secret");
    expect(await shown()).toBe(false);

    // What takes away nothing that a list names is as before.
    await ok(ada.put("/api/tag-groups/Access", { name: "Access", values: values("Open", "Secret", "More") }));
    await ok(ada.post("/api/undo"));
    await ok(ada.post("/api/redo"));
  });

  it("nor what a change of the roles that waits names", async () => {
    const { ada, dir } = await place((_ws, sc) => void sc.tagGroups.push({ name: "Team", values: values("Red", "Blue") }));
    fs.writeFileSync(rolesPath(dir), serializeRoles([...ROLES, role("late", "Team: Red")]));
    const r = await ada.delete("/api/tag-groups/Team");
    expect(r.status, r.text).toBe(422);
    expect(detail(r)).toContain("Late");
  });
});

describe("in a hub", () => {
  /** A hub with the shop and another project; gina is a guest in the shop only. */
  async function hub() {
    const dir = tmpDir();
    initHub(dir, { name: "Hub" });
    const project = shop();
    fs.cpSync(project.root, path.join(dir, "shop"), { recursive: true });
    initProject(path.join(dir, "other"), { name: "Other" });
    const file = path.join(dir, "hub.json");
    const listed = JSON.parse(fs.readFileSync(file, "utf-8")) as { projects: unknown[] };
    listed.projects = [
      { id: "shop", path: "shop" },
      { id: "other", path: "other" },
    ];
    fs.writeFileSync(file, JSON.stringify(listed));
    saveRoles(path.join(dir, "shop"), ROLES, null);
    writeTestUsers(dir, [
      { name: "ada", role: "architect" },
      { name: "gina", role: "architect" },
    ]);
    setRole(usersPath(dir), "gina", "guest", "shop", projectScopes(servedProjects(dir)));
    const c = new Client("", {}, createHubApp(dir).app);
    const on = (who: Client, id: string) => who.header("X-DP-Project", id);
    const [ada, gina] = [await c.as("ada"), await c.as("gina")];
    return { dir, ada, gina, on };
  }

  it("the project's own rule holds there, and the other project is seen whole", async () => {
    const { ada, gina, on } = await hub();
    const r = await on(gina, "shop").get("/api/state");
    expect(r.status, r.text).toBe(200);
    saysNothing(r.text);
    expect(r.json().partial).toMatchObject({ role: "Guest" });
    expect((await on(ada, "shop").get("/api/state")).text).toContain("vault");
    const other = await ok(on(gina, "other").get("/api/state"));
    expect(other).not.toHaveProperty("partial");
    refused(await on(gina, "shop").get("/api/import"), 403, NEEDS_WHOLE);
    expect((await on(gina, "other").get("/api/import")).status).toBe(200);
  });

  it("what the hub answers itself about models is refused to a person with a rule in any project, until it is filtered; the list of projects is not", async () => {
    const { ada, gina } = await hub();
    for (const [key, filter] of Object.entries(READ_FILTERS)) {
      if (filter !== "whole" || !/^GET \/api\/(home|catalog|history)/.test(key)) continue;
      const url = key.slice("GET ".length);
      refused(await gina.get(url), 403, NEEDS_WHOLE);
      expect((await ada.get(url)).status, key).not.toBe(403);
    }
    const list = await gina.get("/api/hub");
    expect(list.status).toBe(200);
    saysNothing(list.text);
    expect(list.json().projects.map((p: any) => p.id)).toEqual(["shop", "other", "catalog"]);
  });

  it("a project that cannot be loaded is not explained to a person with a rule there", async () => {
    const { dir, ada, gina, on } = await hub();
    fs.writeFileSync(path.join(dir, "shop", "architecture", "workspace.json"), '{"model": the vault');
    const error = async (who: Client) => (await ok(who.get("/api/hub"))).projects[0].error as string;
    expect(await error(ada)).not.toBe(CANNOT_FILTER);
    expect(await error(gina)).toBe(CANNOT_FILTER);
    // Nor to one who opens it, though no app of the project has looked their role up.
    const opened = async (who: Client) => detail(await on(who, "shop").get("/api/state"));
    expect(await opened(ada)).toMatch(/^dp cannot read architecture\/workspace\.json: it is not valid JSON \(line 1, column 11\)\./);
    expect(await opened(gina)).toBe(CANNOT_FILTER);
  });
});
