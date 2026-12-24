/** The data access warnings of dp check (Wave 4): sensitive data a person can delete (one warning per data item, naming the first five people with the path, then how many more; skipped with one warning when the walks from the people pass their step budget, so a 2,000-person model finishes in time), data nobody creates and its skips, data neither end lists and its skip, the order of the three checks, and no such warning on the demo. */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { checkProject, dataAccessChecks, dataAccessWarnings } from "../../src/core/cliReports.js";
import { ACCESS_KEY, buildIndex, CATALOG_KEY, createElement, createRelationship, DATA_KEY, setProp } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace, tagsFor, toWorkspace, type Element, type Workspace } from "../../src/core/workspace.js";
import { createApp } from "../../src/server/app.js";
import { Client, demoDir, ok, tmpDir } from "./helpers.js";
import { setRaw, shop, wsFile, type Shop } from "./accessFixture.js";
import { scaleFactor } from "./largeModel.js";

type Row = { asset: string; mode?: string; ops?: string };
const acc = (...rows: Row[]): string => JSON.stringify(rows);
const W = (asset: string, ops: string): Row => ({ asset, mode: /[CUD]/.test(ops) ? "write" : "read", ops });
const OLD_WRITE = (asset: string): Row => ({ asset, mode: "write" });

/** The shop's workspace with `fn` applied (in memory), and its warnings. */
function warnings(s: Shop, fn: (ws: Workspace, set: (relId: string, rows: string) => void) => void = () => {}): string[] {
  const ws = readWorkspace(wsFile(s.dir));
  const set = (relId: string, rows: string) => setProp(buildIndex(ws).rel(relId), ACCESS_KEY, rows);
  fn(ws, set);
  return dataAccessWarnings(buildIndex(ws));
}

describe("sensitive data a person can delete", () => {
  it("is one warning per data item, naming each person in name order with their own line or the path", () => {
    const s = shop();
    const out = warnings(s, (_ws, set) => {
      set(s.rel.apiDb, acc(W("orders", "UD")));
      set(s.rel.apiDb2, acc(W("orders", "C")));
      set(s.rel.bobDb, acc(W("orders", "D")));
    });
    // Alice reaches the line through Web and Api; Bob has his own line (he reaches the Api's line too, but his own comes first).
    expect(out).toEqual(['Sensitive data "orders" in Database can be deleted by 2 people: Alice (can reach, through Web → Api); Bob (on their own line).']);
  });

  it("says '1 person' for one, ignores data that is not sensitive, and a reader or an updater who cannot delete", () => {
    const s = shop();
    const out = warnings(s, (_ws, set) => {
      set(s.rel.apiDb, acc(W("orders", "CRU"), W("users", "CUD")));
      set(s.rel.bobDb, acc(W("orders", "D")));
    });
    expect(out).toEqual(['Sensitive data "orders" in Database can be deleted by 1 person: Bob (on their own line).']);
    expect(warnings(s, (_ws, set) => set(s.rel.apiDb, acc(W("orders", "RU"), W("users", "D"))))).toEqual([
      'Nobody creates "orders" of Database: lines read, update or delete it, but none creates it.',
      'Nobody creates "users" of Database: lines read, update or delete it, but none creates it.',
    ]);
  });

  it("adds the legacy note to the person whose deletion comes from an old write", () => {
    const s = shop();
    const out = warnings(s, (_ws, set) => set(s.rel.apiDb, acc(OLD_WRITE("orders"))));
    expect(out).toEqual([
      'Sensitive data "orders" in Database can be deleted by 2 people: Alice (can reach, through Web → Api, an old write: choose its letters); Bob (can reach, through Api, an old write: choose its letters).',
    ]);
  });

  it("names the surest way first: a path of chosen letters before an old write", () => {
    const s = shop();
    const out = warnings(s, (_ws, set) => {
      set(s.rel.apiDb, acc(OLD_WRITE("orders")));
      set(s.rel.apiDb2, acc(W("orders", "D")));
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("Alice (can reach, through Web → Api)");
    expect(out[0]).not.toContain("an old write");
  });

  it("lists the holders in name order, then their data", () => {
    const s = shop();
    const out = warnings(s, (ws, set) => {
      const archive = createElement(ws, { kind: "container", name: "Archive", parentId: "shop" });
      setProp(buildIndex(ws).el(archive), DATA_KEY, JSON.stringify([{ name: "logs", sensitive: true }]));
      const line = createRelationship(ws, { sourceId: "api", destinationId: archive, description: "Archives" });
      set(line, acc(W("logs", "CD")));
      set(s.rel.apiDb, acc(W("orders", "CD")));
    });
    expect(out.map((w) => w.slice(0, w.indexOf(" can be")))).toEqual(['Sensitive data "logs" in Archive', 'Sensitive data "orders" in Database']);
  });

  it("names the first five people in name order, then how many more", () => {
    const s = shop();
    const more = (names: string[]) =>
      warnings(s, (ws, set) => {
        for (const name of names) createRelationship(ws, { sourceId: createElement(ws, { kind: "person", name }), destinationId: "api", description: "Uses" });
        set(s.rel.apiDb, acc(W("orders", "CD")));
      });
    expect(more(["Gus", "Carol", "Fay", "Dan", "Eve"])).toEqual([
      'Sensitive data "orders" in Database can be deleted by 7 people: Alice (can reach, through Web → Api); Bob (can reach, through Api); Carol (can reach, through Api); Dan (can reach, through Api); Eve (can reach, through Api); and 2 more.',
    ]);
    // Five are all named, with nothing counted.
    expect(more(["Eve", "Carol", "Dan"])).toEqual([
      'Sensitive data "orders" in Database can be deleted by 5 people: Alice (can reach, through Web → Api); Bob (can reach, through Api); Carol (can reach, through Api); Dan (can reach, through Api); Eve (can reach, through Api).',
    ]);
  });

  it("is in dp check as a warning, not an error", () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, ACCESS_KEY, acc(W("orders", "CD")));
    const r = checkProject(new Project(s.dir));
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter((w) => w.startsWith("Sensitive data"))).toHaveLength(1);
  });
});

describe("a model too large for the check (security review)", () => {
  /**
   * Measured on arm64, Apple M6 (the reference machine of tests/unit/scale.test.ts), 2026-12-20: dp check takes 115 to
   * 139 ms on the 2,000-person model below and 63 to 67 ms on the 1,000-person one. The whole matrix it used to build took
   * 6,026 ms and 4.4 GB of memory on 2,000 people, and 1,357 ms and 1.5 GB on 1,000, with warnings that named every person.
   */
  const BUDGET_MS = 1_000 * scaleFactor;
  const SKIPPED = (people: string, elements: string, lines: string, steps: string) =>
    `The check for sensitive data that people can delete was skipped: the model is too large for it (${people} people, ${elements} elements and ${lines} lines; following the lines from the people takes more than ${steps} steps). Nothing was checked for deletes. The Data access page still shows every letter: look there for who can reach which data.`;

  /**
   * A project of m people who each use one gateway, which calls n services, each of which creates, reads, updates and
   * deletes the sensitive table "t" of its own database: every person can delete every table, so the whole matrix has m
   * times n cells. Each person's walk takes 5n + 3 steps (ACCESS_CHECK_STEPS), so 1,000 over 1,000 is checked and 2,000
   * over 2,000 is not.
   */
  function gatewayProject(m: number, n: number): Project {
    const dir = tmpDir();
    initProject(dir, { name: "Gateway" });
    const pad = (i: number) => String(i).padStart(4, "0");
    const line = (sourceId: string, destinationId: string, description: string, properties?: Record<string, string>) => ({
      id: `${sourceId}--${destinationId}`,
      sourceId,
      destinationId,
      description,
      tags: "Relationship",
      ...(properties ? { properties } : {}),
    });
    const people: Element[] = Array.from({ length: m }, (_, i) => ({ id: `p${pad(i)}`, name: `Person ${pad(i)}`, tags: tagsFor("person"), relationships: [line(`p${pad(i)}`, "gw", "Uses")] }));
    const containers: Element[] = [{ id: "gw", name: "Gateway", tags: tagsFor("container"), relationships: Array.from({ length: n }, (_, i) => line("gw", `svc${pad(i)}`, "Calls")) }];
    for (let i = 0; i < n; i++) {
      containers.push({
        id: `svc${pad(i)}`,
        name: `Service ${pad(i)}`,
        tags: tagsFor("container"),
        relationships: [line(`svc${pad(i)}`, `db${pad(i)}`, "Stores", { [ACCESS_KEY]: acc(W("t", "CRUD")) })],
      });
      containers.push({
        id: `db${pad(i)}`,
        name: `DB ${pad(i)}`,
        tags: tagsFor("container"),
        relationships: [],
        properties: { [DATA_KEY]: JSON.stringify([{ name: "t", kind: "table", sensitive: true }]) },
      });
    }
    const ws = toWorkspace({ name: "Gateway", model: { people, softwareSystems: [{ id: "sys", name: "Sys", tags: tagsFor("softwareSystem"), relationships: [], containers }] }, views: {} });
    atomicWrite(path.join(dir, "architecture", "workspace.json"), dumpWorkspace(ws));
    return new Project(dir);
  }

  function timedCheck(p: Project) {
    const t0 = performance.now();
    const r = checkProject(p);
    const ms = performance.now() - t0;
    expect(ms, `dp check took ${ms.toFixed(0)} ms`).toBeLessThan(BUDGET_MS);
    return r;
  }

  it("2,000 people over 2,000 services: dp check finishes within its budget and says in one warning that the check was skipped", async () => {
    const p = gatewayProject(2000, 2000);
    const r = timedCheck(p);
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter((w) => w.startsWith("Sensitive data"))).toEqual([]);
    expect(r.warnings.filter((w) => w.includes("people can delete"))).toEqual([SKIPPED("2,000", "6,002", "6,000", "10,000,000")]);
    expect(r.infos.filter((i) => i.includes("people can delete"))).toEqual([]);
    // The home page counts it and shows it (it shows only errors and warnings), so a skip is not read as a clean check.
    const home = await ok(new Client("", {}, createApp(p.root)).get("/api/home"));
    expect(home.projects[0].problems.warnings).toBe(1);
    expect(home.attention.some((a: { kind: string; text: string }) => a.kind === "finding" && a.text.includes("was not checked"))).toBe(true);
  });

  it("1,000 people over 1,000 services: each warning names five people and counts the rest, so the text grows with the model", () => {
    const r = timedCheck(gatewayProject(1000, 1000));
    const sensitive = r.warnings.filter((w) => w.startsWith("Sensitive data"));
    expect(sensitive).toHaveLength(1000);
    const via = (i: number) => `Person ${String(i).padStart(4, "0")} (can reach, through Gateway → Service 0000)`;
    expect(sensitive[0]).toBe(`Sensitive data "t" in DB 0000 can be deleted by 1000 people: ${[0, 1, 2, 3, 4].map(via).join("; ")}; and 995 more.`);
    // 359 characters a warning, 359,000 in all; naming every person made 54.8 MB.
    expect(sensitive.join("").length).toBeLessThan(500_000);
    expect(r.infos.filter((i) => i.includes("people can delete"))).toEqual([]);
  });

  it("the budget counts the walks' steps: past it the check is skipped, with the counts, and the other two checks still run", () => {
    const s = shop();
    const ws = readWorkspace(wsFile(s.dir));
    setProp(buildIndex(ws).rel(s.rel.apiDb), ACCESS_KEY, acc(W("orders", "UD"), W("ghost", "R")));
    const others = ['Nobody creates "orders" of Database: lines read, update or delete it, but none creates it.', 'Relationship "Api → Database" names the data "ghost", which neither end lists.'];
    expect(dataAccessChecks(buildIndex(ws), { maxSteps: 5 })).toEqual({ warnings: [SKIPPED("2", "6", "6", "5"), ...others], infos: [] });
    // The default budget checks the same model.
    const checked = dataAccessChecks(buildIndex(ws));
    expect(checked.infos).toEqual([]);
    expect(checked.warnings).toEqual(['Sensitive data "orders" in Database can be deleted by 2 people: Alice (can reach, through Web → Api); Bob (can reach, through Api).', ...others]);
  });
});

describe("data nobody creates", () => {
  it("is a warning for data that lines read, update or delete but none creates", () => {
    const s = shop();
    expect(warnings(s, (_ws, set) => set(s.rel.apiDb, acc(W("users", "RU"))))).toEqual(['Nobody creates "users" of Database: lines read, update or delete it, but none creates it.']);
  });

  it("is not a warning when any line creates it, wherever that line is", () => {
    const s = shop();
    expect(
      warnings(s, (_ws, set) => {
        set(s.rel.apiDb, acc(W("users", "RU")));
        set(s.rel.bobDb, acc(W("users", "C")));
      }),
    ).toEqual([]);
  });

  it("is skipped for a legacy write, whose letters were never chosen", () => {
    const s = shop();
    expect(warnings(s, (_ws, set) => set(s.rel.apiDb, acc(OLD_WRITE("users"))))).toEqual([]);
    // One legacy entry among the lines is enough to skip it.
    expect(
      warnings(s, (_ws, set) => {
        set(s.rel.apiDb, acc(W("users", "RU")));
        set(s.rel.bobDb, acc(OLD_WRITE("users")));
      }),
    ).toEqual([]);
  });

  it("is skipped for an external holder and for a linked catalog copy", () => {
    const s = shop();
    const out = warnings(s, (ws, set) => {
      const ext = createElement(ws, { kind: "softwareSystem", name: "Bank", external: true });
      const extDb = createElement(ws, { kind: "container", name: "Bank DB", parentId: ext });
      setProp(buildIndex(ws).el(extDb), DATA_KEY, JSON.stringify([{ name: "ledger" }]));
      set(createRelationship(ws, { sourceId: "api", destinationId: extDb, description: "Reads" }), acc(W("ledger", "RU")));
      // A linked copy listing its own data (the catalog is not in view for dp check).
      const copy = createElement(ws, { kind: "softwareSystem", name: "Shared Ledger" });
      setProp(buildIndex(ws).el(copy), CATALOG_KEY, "shared-ledger");
      setProp(buildIndex(ws).el(copy), DATA_KEY, JSON.stringify([{ name: "entries" }]));
      set(createRelationship(ws, { sourceId: "api", destinationId: copy, description: "Reads" }), acc(W("entries", "RU")));
    });
    expect(out).toEqual([]);
  });
});

describe("data neither end lists", () => {
  it("names the line and the data", () => {
    const s = shop();
    expect(warnings(s, (_ws, set) => set(s.rel.apiDb, acc(W("ghost", "R"))))).toEqual(['Relationship "Api → Database" names the data "ghost", which neither end lists.']);
  });

  it("is skipped when an end is a linked catalog copy", () => {
    const s = shop();
    const out = warnings(s, (ws, set) => {
      const copy = createElement(ws, { kind: "softwareSystem", name: "Shared Ledger" });
      setProp(buildIndex(ws).el(copy), CATALOG_KEY, "shared-ledger");
      set(createRelationship(ws, { sourceId: "api", destinationId: copy, description: "Reads" }), acc(W("audit", "R")));
    });
    expect(out).toEqual([]);
  });

  it("comes last, after the sensitive and nobody-creates warnings", () => {
    const s = shop();
    const out = warnings(s, (_ws, set) => {
      set(s.rel.apiDb, acc(W("orders", "UD"), W("ghost", "R")));
    });
    expect(out.map((w) => w.split(" ")[0] + " " + w.split(" ")[1])).toEqual(["Sensitive data", "Nobody creates", 'Relationship "Api']);
    expect(out.at(-1)).toContain("neither end lists");
  });

  it("is in dp check as a warning", () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, ACCESS_KEY, acc(W("ghost", "R")));
    const r = checkProject(new Project(s.dir));
    expect(r.warnings).toContain('Relationship "Api → Database" names the data "ghost", which neither end lists.');
  });
});

describe("a model with no data access", () => {
  it("has no data access warnings", () => {
    expect(warnings(shop())).toEqual([]);
  });

  it("a demo copy has none", () => {
    const dir = demoDir();
    const r = checkProject(new Project(dir));
    expect(r.warnings.filter((w) => /^Sensitive data|^Nobody creates|neither end lists/.test(w))).toEqual([]);
  });
});
