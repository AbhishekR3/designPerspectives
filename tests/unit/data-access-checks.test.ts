/** The data access warnings of dp check (Wave 4): sensitive data a person can delete (one warning per data item, naming each person and the path), data nobody creates and its skips, data neither end lists and its skip, the order of the three checks, and no such warning on the demo. */
import { describe, expect, it } from "vitest";
import { checkProject, dataAccessWarnings } from "../../src/core/cliReports.js";
import { ACCESS_KEY, buildIndex, CATALOG_KEY, createElement, createRelationship, DATA_KEY, setProp } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { readWorkspace, type Workspace } from "../../src/core/workspace.js";
import { demoDir } from "./helpers.js";
import { setRaw, shop, wsFile, type Shop } from "./accessFixture.js";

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

  it("is in dp check as a warning, not an error", () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, ACCESS_KEY, acc(W("orders", "CD")));
    const r = checkProject(new Project(s.dir));
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter((w) => w.startsWith("Sensitive data"))).toHaveLength(1);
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
