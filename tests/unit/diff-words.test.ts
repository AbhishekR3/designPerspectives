/** Wave 4: dp diff's Before and after table says a condition with conditionText and data access with accessListText (letters, "old write", "none" when empty), never as JSON. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { diffMarkdown } from "../../src/core/cliReports.js";
import { prune, syncViews } from "../../src/core/diagrams.js";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { syncFlows } from "../../src/core/flows.js";
import { parseSidecar, type Sidecar } from "../../src/core/designPerspectivesFile.js";
import { updateRelationship } from "../../src/core/modelEdits.js";
import { readWorkspace, type Workspace } from "../../src/core/workspace.js";
import { accessListText } from "../../src/shared/dataAccess.js";
import { conditionText } from "../../src/shared/conditions.js";
import { setRaw, shop, type Shop } from "./accessFixture.js";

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
const md = (a: Snapshot, b: Snapshot): string => diffMarkdown(diffModels(a, b, "base"), a, b, "main", "head");
/** The Before and after row of a field of a relationship: [before, after]. */
function row(text: string, label: string): [string, string] {
  const line = text.split("\n").find((l) => l.startsWith("| ") && l.includes(` | ${label} | `));
  expect(line, `a row for ${label} in\n${text}`).toBeTruthy();
  const cells = line!.split(" | ");
  return [cells[2]!, cells[3]!.replace(/ \|$/, "")];
}

describe("dp diff: a condition", () => {
  const set = (s: Shop, condition: unknown) => (ws: Workspace) => updateRelationship(ws, s.rel.webApi, { condition });

  it("prints conditionText before and after, and none when added or removed", () => {
    const s = shop();
    const none = snapshotOf(s.dir);
    const one = changed(none, set(s, { flag: "checkout-v2", value: "on", text: "10% of users" }));
    const two = changed(one, set(s, { flag: "checkout-v2", text: "everyone" }));

    expect(row(md(none, one), "Condition")).toEqual(["none", conditionText({ flag: "checkout-v2", value: "on", text: "10% of users" })]);
    expect(row(md(one, two), "Condition")).toEqual(["checkout-v2 = on; 10% of users", "checkout-v2; everyone"]);
    expect(row(md(two, none), "Condition")).toEqual(["checkout-v2; everyone", "none"]);
  });

  it("never shows the condition as JSON", () => {
    const s = shop();
    const a = snapshotOf(s.dir);
    const b = changed(a, set(s, { flag: "f", value: "on" }));
    const out = md(a, b);
    expect(out).not.toMatch(/\{"flag"|"flag":|\{\s*flag/);
  });
});

describe("dp diff: data access", () => {
  const set = (s: Shop, dataAccess: unknown) => (ws: Workspace) => updateRelationship(ws, s.rel.apiDb, { dataAccess });

  it("prints accessListText, in the order stored, and none when empty", () => {
    const s = shop();
    const none = snapshotOf(s.dir);
    const one = changed(
      none,
      set(s, [
        { asset: "users", ops: "CRU" },
        { asset: "orders", ops: "D" },
      ]),
    );
    const two = changed(one, set(s, [{ asset: "users", ops: "R" }]));
    const gone = changed(two, set(s, []));

    expect(row(md(none, one), "Data access")).toEqual(["none", "users: CRU; orders: D"]);
    expect(row(md(one, two), "Data access")).toEqual(["users: CRU; orders: D", "users: R"]);
    expect(row(md(two, gone), "Data access")).toEqual(["users: R", "none"]);
    expect(
      accessListText([
        { asset: "users", ops: "CRU" },
        { asset: "orders", ops: "D" },
      ]),
    ).toBe("users: CRU; orders: D");
  });

  it("says an old write as 'old write', alone or after an R, and never as JSON", () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, "dp.data.access", '[{"asset":"orders","mode":"write"},{"asset":"users","mode":"read"}]');
    const before = snapshotOf(s.dir);
    const after = changed(before, (ws) => updateRelationship(ws, s.rel.apiDb, { dataAccess: [] }));
    const [b, a] = row(md(before, after), "Data access");
    expect(b).toBe("orders: old write; users: R");
    expect(a).toBe("none");
    expect(b).not.toContain("{");
    expect(b).not.toContain('"asset"');
  });
});
