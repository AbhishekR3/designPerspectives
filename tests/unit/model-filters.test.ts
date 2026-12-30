/** The filters of the page Model (Wave 38b): each keeps exactly what dp's own rule names, on the demo, on a shop with one of every warning and on random models; what a person is not told whose role hides something; "In no flow" and "Changed". */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CODE_KEY, createElement, createRelationship } from "../../src/core/modelEdits.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { CATALOG_NO_LINES, NO_LINE_YET, unreadList } from "../../src/shared/connected.js";
import { HIDDEN_NOT_CHECKED } from "../../src/shared/hidingWords.js";
import { PROJECT_PERMISSIONS } from "../../src/shared/permissions.js";
import type { ChangeSet, FindingsResponse } from "../../src/shared/types.js";
import { elementFilters, elementRows, lineFilters, lineRows, type FilterId, type Filters } from "../../ui/src/common/modelTables.js";
import { rulesAfter, run, saidBy } from "./detectorFixture.js";
import { brokenShop, byHand } from "./findingsFixture.js";
import { Client, client, demoDir, demoWs, ok, tmpDir } from "./helpers.js";
import { flow, line, pageState, part, randomStates, type PageState } from "./modelTablesFixture.js";
import { shop } from "./visibleFixture.js";

const hasGit = spawnSync("git", ["--version"]).status === 0;

const filtersOf = (state: PageState, changes: ChangeSet | null = null): Record<"elements" | "lines", Filters> => ({
  elements: elementFilters(state, elementRows(state), changes),
  lines: lineFilters(state, lineRows(state), changes),
});
const keptBy = ({ filters }: Filters, id: FilterId): string[] | null => {
  const f = filters.find((x) => x.id === id);
  return f ? [...f.ids].sort() : null;
};
const idsOf = ({ filters }: Filters): FilterId[] => filters.map((f) => f.id);

/** Each filter that means what a rule of dp's means. */
const SAME = [
  ["elements", "description", "descriptions"],
  ["elements", "technology", "technology"],
  ["elements", "code", "code-paths"],
  ["elements", "line", "c4/unconnected"],
  ["lines", "label", "labels"],
  ["lines", "technology", "c4/line-technology"],
] as const;
/** The rules as a project has them, with the one of the checklist about code paths switched on too. */
const WITH_CODE = { overrides: { "code-paths": { off: false } } };

/** The state and the findings that the server sends to one person, for one version. */
async function asked(c: Client): Promise<{ state: PageState; findings: FindingsResponse }> {
  return { state: await ok(c.get("/api/state")), findings: await ok(c.get("/api/findings")) };
}
const foundBy = ({ findings }: FindingsResponse, rule: string): string[] =>
  findings
    .filter((f) => f.rule === rule)
    .map((f) => (f.target.type === "project" ? "project" : f.target.id))
    .sort();

/** Every filter keeps what its rule names. Returns how many each of them keeps. */
function expectSame({ state, findings }: { state: PageState; findings: FindingsResponse }): number[] {
  const page = filtersOf(state);
  return SAME.map(([table, filter, rule]) => {
    const kept = keptBy(page[table], filter);
    expect(kept, `${table}: ${filter}`).toEqual(foundBy(findings, rule));
    return kept!.length;
  });
}

describe("a filter keeps exactly what dp's own rule names", () => {
  it("in the demo as it is", async () => {
    const c = client();
    await ok(c.patch("/api/rules-settings", WITH_CODE));
    expectSame(await asked(c));
  });

  it("in the demo with empty fields, a box on its own and a container with no code", async () => {
    const dir = demoDir({ unlabelled: true });
    byHand(dir, (ws, idx) => {
      for (const id of ["api-application", "atm"]) idx.el(id).description = " ";
      for (const id of ["database", "security-component"]) idx.el(id).technology = "";
      for (const r of [...idx.relationships.values()].slice(0, 25)) r.technology = "";
      const props = idx.el("web-application").properties;
      if (props) delete props[CODE_KEY];
      createElement(ws, { kind: "softwareSystem", name: "Lone One" });
      createElement(ws, { kind: "container", parentId: "lone-one", name: "Lone Part", technology: "Go" });
    });
    const c = client(dir);
    await ok(c.patch("/api/rules-settings", WITH_CODE));
    for (const n of expectSame(await asked(c))) expect(n).toBeGreaterThan(1);
  });

  it("in a shop with one of every warning", async () => {
    const dir = brokenShop();
    const c = client(dir);
    await ok(c.patch("/api/rules-settings", WITH_CODE));
    // It has no empty field: the box "Cards" has no code.
    expect(expectSame(await asked(c))).toEqual([0, 0, 1, 0, 0, 0]);
    byHand(dir, (_, idx) => {
      idx.el("cart").technology = undefined;
      idx.el("ana").description = "";
      idx.rel("api--cards").description = "uses 3";
      idx.rel("api--cards").technology = "\t";
    });
    expect(expectSame(await asked(c))).toEqual([1, 1, 1, 0, 1, 1]);
  });

  it("in random models, and where the rule does not look for a box with no line, the page has no such filter and says why", () => {
    const rules = rulesAfter(WITH_CODE);
    const total = SAME.map(() => 0);
    const reasons = new Set<string>();
    for (const { seed, ws, state } of randomStates(500)) {
      const [found, page] = [run(ws, rules), filtersOf(state)];
      for (const [i, [table, filter, rule]] of SAME.entries()) {
        const said = saidBy(found, rule);
        const kept = keptBy(page[table], filter);
        expect(kept ?? [], `seed ${seed}, ${table}: ${filter}`).toEqual([...said.targets].sort());
        if (rule === "c4/unconnected") {
          expect(page.elements.note, `seed ${seed}`).toBe(kept ? null : (said.notChecked[0] ?? null));
          if (!kept) reasons.add(page.elements.note!);
        } else expect(kept, `seed ${seed}, ${table}: ${filter}`).not.toBeNull();
        total[i]! += kept?.length ?? 0;
      }
    }
    for (const [i, n] of total.entries()) expect(n, SAME[i]!.join(" ")).toBeGreaterThan(150);
    expect([...reasons].sort()).toEqual([unreadList("stages", "dp.stages"), NO_LINE_YET].sort());
  });

  it("a person and a software system need no technology, and what others build no code", () => {
    const empty = { description: "", technology: "", codePaths: [] };
    const s: PageState = {
      elements: [
        part("anna", null, { kind: "person", ...empty }),
        part("shop", null, empty),
        part("api", "shop", empty),
        part("cart", "api", { kind: "component", ...empty }),
        part("theirs", null, { external: true, ...empty }),
        part("their-api", "theirs", { external: true, ...empty }),
      ],
      relationships: [],
      flows: [],
      compare: null,
    };
    const { elements } = filtersOf(s);
    expect(keptBy(elements, "description")).toHaveLength(6);
    expect(keptBy(elements, "technology")).toEqual(["api", "cart", "their-api"]);
    expect(keptBy(elements, "code")).toEqual(["api", "cart"]);
  });

  it("a stored code path that is no text maps nothing, for the rule and for the filter", () => {
    const dir = demoDir();
    byHand(dir, (_, idx) => (idx.el("web-application").properties = { [CODE_KEY]: "[5]" }));
    const ws = demoWs(dir);
    const said = saidBy(run(ws, rulesAfter(WITH_CODE)), "code-paths").targets;
    expect(keptBy(filtersOf(pageState(ws)).elements, "code")).toEqual([...said].sort());
  });
});

describe("a shared catalog, and a model with nothing in it", () => {
  it("says of the catalog of a hub that no box is looked at, as Findings does, and of a project which boxes have no line", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const { app } = createHubApp(dir);
    const of = (project: string): Client => new Client("", {}, app, { "X-DP-Project": project });
    const [catalog, payments] = [await asked(of("catalog")), await asked(of("payments"))];
    const page = filtersOf(catalog.state);
    expect([keptBy(page.elements, "line"), page.elements.note]).toEqual([null, CATALOG_NO_LINES]);
    expect(catalog.findings.notChecked).toContainEqual({ rules: ["c4/unconnected"], reason: CATALOG_NO_LINES });
    expect(filtersOf(payments.state).elements.note).toBeNull();
    expect(keptBy(filtersOf(payments.state).elements, "line")).toEqual(foundBy(payments.findings, "c4/unconnected"));
  });

  it("has nothing to say of a model with no element", () => {
    const { elements, lines } = filtersOf({ elements: [], relationships: [], flows: [], compare: null });
    expect([elements.note, lines.note, keptBy(elements, "line")]).toEqual([null, null, []]);
  });
});

describe("a person whose role hides something", () => {
  const role = (id: string, ...cannotSee: string[]) => ({ id, name: id, permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
  /** The shop of visibleFixture.ts: whoever has the role "guest" does not see the vault and its keys. */
  async function place(): Promise<{ guest: Client; other: Client }> {
    const { root } = shop((ws) => {
      createElement(ws, { kind: "softwareSystem", name: "Archive" });
      createRelationship(ws, { sourceId: "archive", destinationId: "vault", description: "Fills" });
    });
    saveRoles(root, [...presetRoles(), role("guest", "Access: Secret"), role("full")], null);
    const c = client(root, {
      users: [
        { name: "gina", role: "guest" },
        { name: "fred", role: "full" },
      ],
    });
    return { guest: await c.as("gina"), other: await c.as("fred") };
  }

  it('gets no "No line" and no "In no flow", and a sentence in their place, on both tables', async () => {
    const { guest } = await place();
    const { state } = await asked(guest);
    const { elements, lines } = filtersOf(state);
    // The archive has one line, to the vault: that it has none would be wrong, and that dp says so of nobody tells nothing.
    expect(elementRows(state).find((r) => r.id === "archive")).toMatchObject({ lines: 0, flows: 0 });
    expect([idsOf(elements), elements.note]).toEqual([["description", "technology", "code"], HIDDEN_NOT_CHECKED]);
    expect([idsOf(lines), lines.note]).toEqual([["label", "technology"], HIDDEN_NOT_CHECKED]);
  });

  it("the other filters keep what Findings tells this person, and nothing hidden", async () => {
    const { guest } = await place();
    const { state, findings } = await asked(guest);
    const page = filtersOf(state);
    for (const [table, filter, rule] of SAME.filter(([, , r]) => r !== "c4/unconnected" && r !== "code-paths")) expect(keptBy(page[table], filter), filter).toEqual(foundBy(findings, rule));
    expect(keptBy(page.elements, "technology")).toEqual(["api", "orders", "page", "payments", "web"]);
    expect(JSON.stringify([page.elements, page.lines].flatMap((f) => f.filters.map((x) => [...x.ids])))).not.toMatch(/vault|keys/);
  });

  it("somebody whose role hides nothing gets both", async () => {
    const { other } = await place();
    const { state } = await asked(other);
    const { elements, lines } = filtersOf(state);
    expect([idsOf(elements), elements.note]).toEqual([["description", "technology", "code", "line", "flow"], null]);
    expect([idsOf(lines), lines.note]).toEqual([["label", "technology", "flow"], null]);
    expect(keptBy(elements, "flow")).toEqual(["archive"]);
  });
});

describe('"In no flow"', () => {
  const elements = [part("shop"), part("web", "shop"), part("api", "shop"), part("bank"), part("anna")];
  const relationships = [line("anna", "web"), line("web", "api"), line("api", "bank")];

  it("keeps the elements that no flow passes, nor a part inside them, and the lines that no flow uses", () => {
    const page = filtersOf({ elements, relationships, flows: [flow("buy", "anna--web"), flow("gone", "not-there")], compare: null });
    expect(keptBy(page.elements, "flow")).toEqual(["api", "bank"]);
    expect(keptBy(page.lines, "flow")).toEqual(["api--bank", "web--api"]);
  });

  it("is not there in a model with no flow, where it would keep everything", () => {
    const page = filtersOf({ elements, relationships, flows: [], compare: null });
    expect([keptBy(page.elements, "flow"), keptBy(page.lines, "flow")]).toEqual([null, null]);
  });
});

describe('"Changed"', () => {
  const changedIn = async (c: Client): Promise<{ label: string | null; elements: string[] | null; lines: string[] | null }> => {
    const state = (await ok(c.get("/api/state"))) as PageState;
    const page = filtersOf(state, state.compare ? await ok(c.get("/api/changes")) : null);
    const labels = [page.elements, page.lines].map((f) => f.filters.find((x) => x.id === "changed")?.label ?? null);
    expect(labels[0]).toBe(labels[1]);
    return { label: labels[0]!, elements: keptBy(page.elements, "changed"), lines: keptBy(page.lines, "changed") };
  };

  /** A draft with an element renamed, one added, one deleted with its lines, a line with another label, and a box that was only moved. */
  async function drafted(c: Client): Promise<string> {
    const { id } = await ok(c.post("/api/drafts", { title: "Later" }));
    const d = c.at(`draft:${id}`, "base");
    await ok(d.patch("/api/elements/api-application", { name: "The API" }));
    await ok(d.post("/api/elements", { kind: "softwareSystem", name: "New One" }));
    await ok(d.delete("/api/elements/atm"));
    await ok(d.patch("/api/relationships/web-application--single-page-application", { description: "Sends the page" }));
    await ok(d.put("/api/diagrams/landscape/positions", { positions: { "e-mail-system": { x: 5, y: 5 } } }));
    return id as string;
  }

  it("is not there where nothing is compared", async () => {
    expect(await changedIn(client())).toEqual({ label: null, elements: null, lines: null });
  });

  it("in a draft keeps what was added or changed in it; what was deleted has no row", async () => {
    const c = client();
    const id = await drafted(c);
    expect(await changedIn(c.at(`draft:${id}`, "base"))).toEqual({
      label: "Changed in this draft",
      elements: ["api-application", "new-one"],
      lines: ["web-application--single-page-application"],
    });
  });

  it("against the main model as it is now, it also keeps what was changed there since", async () => {
    const c = client();
    const id = await drafted(c);
    await ok(c.patch("/api/elements/database", { description: "Changed on main" }));
    expect(await changedIn(c.at(`draft:${id}`, "main"))).toEqual({
      label: "Changed, compared with the main model as it is now",
      elements: ["api-application", "database", "new-one"],
      lines: ["web-application--single-page-application"],
    });
    expect((await changedIn(c.at(`draft:${id}`, "base"))).elements).toEqual(["api-application", "new-one"]);
  });

  it.skipIf(!hasGit)("against a commit, on the main model and in a draft", async () => {
    const dir = demoDir();
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "ignore" });
    if (!fs.existsSync(path.join(dir, ".git"))) git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "first");
    const c = client(dir);
    await ok(c.patch("/api/elements/database", { description: "Changed since" }));
    const main = await changedIn(c.at("main", "ref:HEAD"));
    expect([main.elements, main.lines]).toEqual([["database"], []]);
    expect(main.label).toMatch(/^Changed, compared with .*HEAD/);
    const id = await drafted(c);
    expect((await changedIn(c.at(`draft:${id}`, "ref:HEAD"))).elements).toEqual(["api-application", "database", "new-one"]);
    // The commit is shown, and the main model is what it is compared with.
    expect((await changedIn(c.at("ref:HEAD", "main"))).label).toBe("Changed, compared with the main model");
  });
});
