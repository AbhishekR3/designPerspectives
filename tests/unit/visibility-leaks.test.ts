/** The leak walk: every route that reads, in every version and comparison, on a server of one project, in a hub and as an export's role: no word of a hidden part in what a person with a "Cannot see" list gets, and a hidden name answers like an invented one (Wave 19, SEC-04). */

import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SURFACE_FILE, type Surface } from "../../scripts/surface.js";
import { createElement, updateElement } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { projectScopes, saveRoles } from "../../src/core/roles.js";
import { setRole, usersPath } from "../../src/core/users.js";
import { ruleFor } from "../../src/core/visibility.js";
import { buildApp } from "../../src/server/app.js";
import { createHubApp, initHub, servedProjects } from "../../src/server/hub.js";
import { needsWhole } from "../../src/server/readFilters.js";
import { NEEDS_WHOLE } from "../../src/shared/hidingWords.js";
import { Client, ok, writeTestUsers } from "./helpers.js";
import {
  BY_VERSION,
  copyOf,
  git,
  hiddenNames,
  inventedNames,
  inventName,
  keptDir,
  leakProject,
  leaks,
  READS,
  ROLES,
  seenNames,
  signIn,
  USERS,
  walk,
  WORD,
  type LeakPlace,
  type Names,
  type Said,
} from "./visibilityLeakFixture.js";

const surface = JSON.parse(fs.readFileSync(SURFACE_FILE, "utf8")) as Surface;
const made = keptDir();
const start = path.join(made.dir, "start");
let p: LeakPlace;

beforeAll(async () => {
  fs.mkdirSync(start);
  p = await signIn(start, await leakProject(start));
}, 60_000);
afterAll(() => made.drop());

/** Fewer names of each kind, for the walks through many versions. */
const few = (n: Names): Names => ({
  ...n,
  element: ["api"],
  line: ["page--orders"],
  diagram: ["containers-shop", "code-orders", "flow-buy"],
  decision: ["0001", "0004"],
  file: ["src/api/orders/take.ts", "src/web/search.ts"],
  folder: ["src"],
  words: ["vault"],
  stage: n.stage.slice(2, 3),
  step: n.step.slice(3, 4),
});
/** What a version is asked: `quick` in every one, `slow` in a few, because each asks for many versions or searches all of one. */
const slow = ["GET /api/backtrack", "GET /api/context", "GET /api/find", "POST /api/bmo/preview"];
const quick = [...BY_VERSION].filter((key) => !slow.includes(key));

it("the walk asks every route that reads", () => {
  const reads = surface.routes.filter((r) => r.method === "GET").map((r) => `${r.method} ${r.path}`);
  expect(
    reads.filter((key) => !(key in READS)),
    "say in READS (visibilityLeakFixture.ts) what to ask this route",
  ).toEqual([]);
});

/** Every word of a hidden part that stands in the files of the project, but for the version control and what dp keeps for itself. */
function wordsOf(dir: string): string[] {
  const out = new Set<string>();
  const look = (folder: string): void => {
    for (const e of fs.readdirSync(folder, { withFileTypes: true })) {
      if (e.name === ".git" || e.name === ".dp") continue;
      const full = path.join(folder, e.name);
      for (const m of e.name.matchAll(/zqx[a-z0-9]*/gi)) out.add(m[0].toLowerCase());
      if (e.isDirectory()) look(full);
      else for (const m of fs.readFileSync(full, "utf-8").matchAll(/zqx[a-z0-9]*/gi)) out.add(m[0].toLowerCase());
    }
  };
  look(dir);
  return [...out].sort();
}

/** Words that no route tells anybody, so the walk proves nothing about them; with the reason. */
const TOLD_BY_NONE: Record<string, string> = {
  zqxplaintag: "a plain tag of Structurizr is shown nowhere",
};

describe("a server of one project", () => {
  let whole: Said[];

  it("somebody who sees everything is told each word of a hidden part somewhere, so the walk looks in the right places", async () => {
    const ids = p.ids;
    whole = [
      ...(await walk(p.arch, few(seenNames(ids)))),
      ...(await walk(p.arch, hiddenNames(ids))),
      ...(await walk(p.arch, hiddenNames(ids), [[`draft:${ids.drafts.before}`, "base"]], ["GET /api/changes", "GET /api/code/file"])),
      ...(await walk(p.arch, few(seenNames(ids)), [["ref:v1"]], quick)),
    ];
    const text = whole
      .map((s) => s.headers + s.text)
      .join("\n")
      .toLowerCase();
    const words = wordsOf(start);
    expect(words.length).toBeGreaterThan(80);
    expect(words.filter((w) => !text.includes(w) && !(w in TOLD_BY_NONE))).toEqual([]);
    expect(
      Object.keys(TOLD_BY_NONE).filter((w) => text.includes(w) || !words.includes(w)),
      "no reason is kept that is not needed",
    ).toEqual([]);
  }, 60_000);

  it("in main: no word of a hidden part in any answer or header", async () => {
    const ids = p.ids;
    const said = [...(await walk(p.nina, seenNames(ids))), ...(await walk(p.nina, inventedNames(hiddenNames(ids))))];
    expect(leaks(said)).toEqual([]);
    // It is refused, not answered with a mistake; and each route that is not refused answers something.
    expect(said.filter((s) => s.status >= 500).map((s) => s.ask)).toEqual([]);
    for (const key of Object.keys(READS)) {
      const answers = said.filter((s) => s.key === key);
      if (needsWhole(key))
        expect(
          answers.map((s) => [s.status, JSON.parse(s.text)]),
          key,
        ).toEqual(answers.map(() => [403, { detail: NEEDS_WHOLE }]));
    }
    const silent = Object.keys(READS).filter((key) => !needsWhole(key) && !said.some((s) => s.key === key && s.status === 200));
    // Nothing to compare in main; two that need a permission of a hub or of who manages the project; a note and a split question that there are none of.
    expect(silent.sort()).toEqual([
      "GET /api/changes",
      "GET /api/credentials",
      "GET /api/people",
      "GET /api/reference/:slug",
      "GET /api/roles/pending",
      "POST /api/bmo/conversations",
      "POST /api/bmo/conversations/:id/plan",
    ]);
  }, 60_000);

  it("in every version, compared with every other one: none either", async () => {
    const drafts = ((await ok(p.nina.get("/api/state"))).drafts as { id: string }[]).map((d) => `draft:${d.id}`);
    expect(drafts.filter((d) => d.startsWith("draft:hidden-"))).toHaveLength(2);
    const versions: [string, string?][] = [
      ["main", "ref:v1"],
      ...drafts.flatMap((d): [string, string][] => [
        ["main", d],
        [d, "main"],
        [d, "base"],
      ]),
      [drafts[0]!, drafts[1]!],
      [drafts[1]!, "ref:v1"],
      ["ref:v1", "main"],
      ["ref:HEAD~1", "ref:v1"],
      [`ref:${p.ids.commits.first}`, `draft:${p.ids.drafts.plain}`],
    ];
    const names = few(seenNames(p.ids));
    const said = await walk(p.nina, names, versions, quick);
    expect(leaks(said)).toEqual([]);
    for (const [model, compare] of versions) expect(said.filter((s) => s.at === `${model} against ${compare}` && s.status === 200).length, `${model} ${compare}`).toBeGreaterThan(20);
    expect(leaks(await walk(p.nina, names, [...drafts.map((d): [string] => [d]), ["ref:v1"]], slow))).toEqual([]);
    const plans = ["GET /api/drafts/:id/apply-preview", "GET /api/drafts/:id/plan", "POST /api/drafts/:id/rebase-preview"];
    for (const d of drafts) expect(leaks(await walk(p.nina, { ...names, draft: [d.slice("draft:".length)] }, [["main"]], plans))).toEqual([]);
  }, 90_000);

  it.each([
    ["in main", "main", undefined],
    ["in an old commit", "ref:v1", undefined],
    ["in a draft of their own compared with main", "hers", "main"],
  ])(
    "a hidden name answers like an invented one %s",
    async (_where, model, compare) => {
      const at = model === "hers" ? `draft:${p.ids.drafts.hers}` : model;
      const hidden = hiddenNames(p.ids);
      const keys = model === "main" ? Object.keys(READS) : quick;
      const [real, none] = [await walk(p.nina, hidden, [[at, compare]], keys), await walk(p.nina, inventedNames(hidden), [[at, compare]], keys)];
      expect(real).toHaveLength(none.length);
      const other: string[] = [];
      real.forEach((s, n) => {
        const o = none[n]!;
        // The names of the request may stand in its answer: they are the only difference.
        const named = new Set(`${decodeURIComponent(s.ask.url)} ${JSON.stringify(s.ask.body ?? "")}`.match(/[\w-]+/g));
        const same = (text: string): string => [...named].reduce((t, name) => t.replaceAll(name, inventName(name)), text).replace(/"now":"[^"]*"|"since":"[^"]*"/g, "");
        if (s.status !== o.status || same(s.text) !== same(o.text))
          other.push(`${s.ask.method} ${s.ask.url} ${JSON.stringify(s.ask.body ?? "")}: ${s.status} ${s.text.slice(0, 200)} / ${o.status} ${o.text.slice(0, 200)}`);
      });
      expect(other).toEqual([]);
    },
    60_000,
  );
});

// ------------------------------------------------------------------ in a hub

/** The routes of the hub itself that read, beside those of READS. */
const HUB_READS: Record<string, string[]> = {
  "GET /api/hub/folders": ["/api/hub/folders"],
  "GET /api/hub/projects/:id/removal": ["shop", "other", "nothing"].map((id) => `/api/hub/projects/${id}/removal`),
  "GET /api/hub/projects/:id/settings": ["shop", "other", "nothing"].map((id) => `/api/hub/projects/${id}/settings`),
  "GET /api/hub/reference": ["/api/hub/reference"],
  "GET /api/hub/reference/:slug": ["/api/hub/reference/nothing"],
};

describe("a hub", () => {
  let hub: string;
  let on: (who: Client, id: string) => Client;
  let arch: Client;
  let nina: Client;

  beforeAll(async () => {
    hub = path.join(made.dir, "hub");
    initHub(hub, { name: "Hub" });
    copyOf(start, path.join(hub, "shop"));
    initProject(path.join(hub, "other"), { name: "Other" });
    // The same tag in another project, where nina has no list: her rule of the shop does not follow her there.
    new Project(path.join(hub, "other")).edit((ws, sc) => {
      sc.tagGroups.push({ name: "Data class", values: [{ name: "Restricted", color: "#aabbcc" }] });
      createElement(ws, { kind: "softwareSystem", id: "openhere", name: "Openhere" });
      updateElement(ws, sc, "openhere", { tags: { "Data class": "Restricted" }, codePaths: ["src/openhere"] });
    });
    const file = path.join(hub, "hub.json");
    const listed = JSON.parse(fs.readFileSync(file, "utf-8")) as { projects: unknown[] };
    listed.projects = ["shop", "other"].map((id) => ({ id, path: id }));
    fs.writeFileSync(file, JSON.stringify(listed));
    new Project(path.join(hub, "catalog")).edit((ws, sc) => {
      sc.tagGroups.push({ name: "Data class", values: [{ name: "Restricted", color: "#aabbcc" }] });
      createElement(ws, { kind: "softwareSystem", id: "mail", name: "Mail" });
      createElement(ws, { kind: "softwareSystem", id: "zqxentryid", name: "ZQXentryname" });
      updateElement(ws, sc, "zqxentryid", { description: "ZQXentrydescription", tags: { "Data class": "Restricted" }, data: [{ name: "zqxentrytable", kind: "table" }] });
    });
    for (const id of ["shop", "other", "catalog"]) saveRoles(path.join(hub, id), ROLES, null);
    writeTestUsers(
      hub,
      USERS.map((u) => ({ ...u, role: "architect" })),
    );
    const scopes = projectScopes(servedProjects(hub));
    setRole(usersPath(hub), "nina", "partner", "shop", scopes);
    setRole(usersPath(hub), "nina", "partner", "catalog", scopes);
    setRole(usersPath(hub), "nina", "full", "other", scopes);
    const c = new Client("", {}, createHubApp(hub).app);
    [arch, nina, on] = [await c.as("arch"), await c.as("nina"), (who, id) => who.header("X-DP-Project", id)];
    for (const id of ["shop", "other"]) for (const entry of ["mail", "zqxentryid"]) await ok(on(arch, id).post("/api/elements/from-catalog", { catalogId: entry }));
  }, 60_000);

  it("asks every route of the hub that reads", () => {
    expect(
      surface.hubRoutes
        .filter((r) => r.method === "GET")
        .map((r) => `${r.method} ${r.path}`)
        .filter((key) => !(key in READS) && !(key in HUB_READS)),
    ).toEqual([]);
  });

  it("the shop says nothing of its hidden parts; asked after and before somebody who sees them", async () => {
    const names = few(seenNames(p.ids));
    const first = await walk(on(nina, "shop"), names);
    expect(leaks(await walk(on(arch, "shop"), names)).length).toBeGreaterThan(10);
    const again = await walk(on(nina, "shop"), names);
    // A copy of a hidden entry of the catalog is hidden in the shop only by its own tags. In the other project she sees everything, copies of hidden entries too.
    expect(leaks(first, /zqx(?!entry)/i)).toEqual([]);
    expect(leaks(again, /zqx(?!entry)/i)).toEqual([]);
  }, 60_000);

  it("what the hub says of all projects, with no project asked for: nothing of the shop's hidden parts", async () => {
    const urls = Object.values(HUB_READS).flat();
    const said = [...(await walk(nina, few(seenNames(p.ids))))];
    for (const url of urls) {
      const r = await nina.get(url);
      said.push({ key: url, ask: { method: "GET", url }, at: "main", status: r.status, headers: "", text: r.text });
    }
    expect(leaks(said, /zqx(?!entry)/i)).toEqual([]);
    expect(said.filter((s) => s.status === 200).map((s) => s.key)).toEqual(
      expect.arrayContaining(["GET /api/hub", "GET /api/home", "GET /api/home/notices", "GET /api/history", "GET /api/catalog", "GET /api/catalog/usage"]),
    );
  }, 60_000);

  it("the catalog and who uses it are without the hidden entry, for a person who sees the other project whole", async () => {
    for (const who of [nina, on(nina, "catalog")]) for (const url of ["/api/catalog", "/api/catalog/usage"]) expect(WORD.test((await who.get(url)).text), url).toBe(false);
    expect((await arch.get("/api/catalog")).text).toMatch(/ZQXentryname/);
  });

  it("in the other project she sees what has the same tag", async () => {
    const state = await ok(on(nina, "other").get("/api/state"));
    expect(state.elements.map((e: { id: string }) => e.id)).toContain("openhere");
    expect(state).not.toHaveProperty("partial");
    expect((await on(nina, "other").get("/api/import")).status).toBe(200);
    expect((await on(nina, "shop").get("/api/import")).status).toBe(403);
  });
});

// ------------------------------------------------------------------ as the role of an export

describe("a server that answers everybody as one role (the export)", () => {
  /** These ask what the person may see in each project of a hub, and an export has no person: it asks neither, and runs on a folder without the hidden parts. */
  const OF_A_PERSON = ["GET /api/home", "GET /api/home/notices", "GET /api/catalog/usage"];

  it("says nothing of a hidden part in what it answers about the project, even on the folder that still has them", async () => {
    const dir = copyOf(start, path.join(made.dir, "export"));
    fs.rmSync(path.join(dir, ".dp", "users.json"));
    new Project(dir).edit((ws, sc) => updateElement(ws, sc, "zqxvaultid", { description: "ZQXlastwords" }));
    git(dir, "commit", "-q", "-a", "-m", "ZQXlastsubject");
    const rule = ruleFor(ROLES.find((r) => r.id === "partner")!)!;
    const { app } = buildApp(dir, { viewAs: { rule, marks: { elements: [], flows: [] } } });
    const said = await walk(new Client("", {}, app), few(seenNames(p.ids)));
    expect(leaks(said.filter((s) => !OF_A_PERSON.includes(s.key)))).toEqual([]);
  }, 60_000);
});
