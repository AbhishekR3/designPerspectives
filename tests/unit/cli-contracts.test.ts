/** `dp contracts` (Wave 13): the text and JSON it prints, `--fail-on` and its exit codes, and a project of a hub. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CONTRACTS_EXIT } from "../../src/cli.js";
import { CONTRACT_KEY } from "../../src/core/contractData.js";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { ACCESS_KEY, buildIndex, createElement, createRelationship, ENDPOINTS_KEY } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { changeRules } from "../../src/core/rules/settings.js";
import { HUB_FILE } from "../../src/server/hub.js";
import type { ContractsResponse } from "../../src/shared/types.js";
import { API, checkedShop, mark, openApi, PAID, PAYMENTS, payShop, put, write } from "./contractFixture.js";
import { tmpDir } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", "contracts", ...args], { encoding: "utf-8" });
const change = (dir: string, post: Record<string, unknown>): void => write(dir, "api/payments.json", openApi({ ...PAYMENTS, "POST /api/payments": post }));
const exits = (dir: string): (number | null)[] => [dp(dir).status, dp(dir, "--fail-on", "breaking").status, dp(dir, "--fail-on", "any").status];

describe("dp contracts", () => {
  it("prints who makes and uses each contract, the changes, who checked, and the counts", () => {
    const dir = checkedShop();
    change(dir, { id: "string" });
    const r = dp(dir);
    expect(r.status, r.stderr).toBe(CONTRACTS_EXIT.ok);
    expect(r.stdout).toContain('Payments: OpenAPI api/payments.json (response)\n  On the relationship Web → Payments "Pays with"\n  Web, POST /api/payments: breaking\n');
    expect(r.stdout).toContain('    Breaking: "total" is gone from response 200.\n    Checked by Ann on 2026-12-24.\n');
    expect(r.stdout).toContain("2 contracts, 4 uses: 2 breaking, 2 as checked.\ndP cannot tell: 1 relationship may use a contract, counted under each.\n");
    const json = JSON.parse(dp(dir, "--json").stdout) as ContractsResponse;
    expect(json.contracts.map((c) => c.ref)).toEqual([API, { kind: "jsonschema", file: "schemas/order.json", direction: "message" }]);
  });

  it("counts a use once when two relationships name the same file", () => {
    const dir = checkedShop();
    put(dir, "app--payments", CONTRACT_KEY, [API]);
    put(dir, "orders--payments", ENDPOINTS_KEY, [{ method: "POST", path: "/api/payments" }]);
    mark(dir, "orders--payments");
    change(dir, { id: "string" });
    const r = dp(dir, "--fail-on", "breaking");
    expect(r.stdout.match(/Orders, POST/g), "under both contracts").toHaveLength(2);
    expect(r.stdout).toContain("3 contracts, 5 uses: 3 breaking, 2 as checked.\n");
    expect(r.stderr).toContain("Failed: 3 uses to look at.");
  });

  it("says that nobody uses a contract only when the model says so", () => {
    const nobody = "Nobody is known to use it.";
    const dir = payShop();
    put(dir, "stats--events", ACCESS_KEY, [{ asset: "Order", mode: "write", ops: "C" }]);
    const unread = dp(dir).stdout;
    expect(unread).toContain(`schemas/order.json (message)\n  On the relationship Orders → Events "Publishes orders to"\n  ${nobody}\n`);
    expect(unread.split(nobody)).toHaveLength(2);
    // Its own line uses the API, whatever dp can read of it.
    put(dir, "orders--events", CONTRACT_KEY, null);
    const said = [];
    for (const text of ["openapi: 3.0.0\n", openApi({ "GET /other": {} }), null]) {
      if (text === null) fs.rmSync(path.join(dir, "api/payments.json"));
      else write(dir, "api/payments.json", text);
      const r = dp(dir);
      expect(r.status, r.stderr).toBe(CONTRACTS_EXIT.ok);
      expect(r.stdout).toContain("  dP cannot tell whether ");
      said.push(r.stdout);
    }
    // A kind that a newer dp wrote: nobody can say.
    put(dir, "web--payments", CONTRACT_KEY, [{ kind: "asyncapi", file: "events.json" }]);
    for (const text of [...said, dp(dir).stdout]) {
      expect(text).toContain("  Problem: ");
      expect(text).not.toContain(nobody);
      expect(text).toContain("\n1 contract.\n");
    }
  });

  it("says so in one sentence when there is no contract", () => {
    const dir = tmpDir();
    initProject(dir);
    const r = dp(dir, "--fail-on", "any");
    expect([r.status, r.stdout]).toEqual([CONTRACTS_EXIT.ok, "No relationship has a contract.\n"]);
  });

  it("says once that some of them refer to another file", () => {
    const dir = checkedShop();
    expect(dp(dir).stdout).not.toContain("refer to another file");
    write(dir, "schemas/order.json", JSON.stringify({ type: "object", properties: { id: { $ref: "id.json" } } }));
    expect(dp(dir).stdout.match(/Some of them refer to another file, which dP does not follow: a change there is not seen\./g)).toHaveLength(1);
  });

  it("--fail-on breaking: passes for an answer whose type allows less than before, and fails when it allows more", { timeout: 60_000 }, () => {
    const dir = checkedShop();
    change(dir, { ...PAID, total: "integer" });
    expect(exits(dir)).toEqual([0, 0, 1]);
    expect(dp(dir).stdout).toContain("Of another type: response 200 total.");
    change(dir, { ...PAID, total: { type: "number", nullable: true } });
    expect(exits(dir)).toEqual([0, 1, 1]);
    expect(dp(dir).stdout).toContain('Breaking: "total" in response 200 was number and is null or number now.');
  });

  it("--fail-on: breaking, changed, unreadable after it was checked, and unreadable before", { timeout: 120_000 }, () => {
    const dir = checkedShop();
    expect(exits(dir)).toEqual([0, 0, 0]);
    change(dir, { ...PAID, extra: "string" });
    expect(exits(dir)).toEqual([0, 0, 1]);
    change(dir, { id: "string" });
    expect(exits(dir)).toEqual([0, 1, 1]);
    write(dir, "api/payments.json", "nope");
    expect(exits(dir)).toEqual([0, 1, 1]);
    const never = payShop();
    expect(exits(never)).toEqual([0, 0, 0]);
    write(never, "api/payments.json", "nope");
    expect(exits(never)).toEqual([0, 0, 1]);
  });

  it("an acknowledged finding and a rule that is off do not fail", () => {
    const dir = checkedShop();
    change(dir, { id: "string" });
    const json = JSON.parse(dp(dir, "--json").stdout) as ContractsResponse;
    new Project(dir).edit((ws) => {
      for (const i of json.contracts.flatMap((c) => c.items)) {
        if (i.finding) acknowledgeFinding(ws, buildIndex(ws), { type: "relationship", id: i.consumer.relationshipId }, { finding: i.finding, reason: "Known.", date: "2026-12-27" });
      }
    });
    expect(exits(dir)).toEqual([0, 0, 0]);
    expect(dp(dir).stdout).toContain("breaking (acknowledged)");
    const off = checkedShop();
    change(off, { id: "string" });
    new Project(off).edit((_ws, sc) => changeRules(sc, { overrides: { "contract/breaking": { off: true } } }));
    expect(exits(off)).toEqual([0, 0, 0]);
  });

  it("does not pass when a contract file could not be looked at, or an entry cannot be read", () => {
    const dir = checkedShop();
    const r = dp(dir, "--code-root", path.join(dir, "nowhere"), "--fail-on", "breaking");
    expect(r.status).toBe(CONTRACTS_EXIT.failed);
    expect(r.stderr).toContain("Failed: Contract files were not checked");
    expect(dp(dir, "--code-root", path.join(dir, "nowhere")).status).toBe(CONTRACTS_EXIT.ok);
    const closed = checkedShop();
    put(closed, "web--payments", CONTRACT_KEY, [{ ...API, file: ".hidden/payments.json" }]);
    const shut = dp(closed, "--fail-on", "breaking");
    expect([shut.status, shut.stderr]).toEqual([CONTRACTS_EXIT.failed, expect.stringContaining("Failed:")]);
    // Of a newer dp: nobody can say that it did not change.
    const newer = checkedShop();
    put(newer, "app--payments", CONTRACT_KEY, [{ kind: "asyncapi", file: "events.json" }]);
    for (const on of ["breaking", "any"]) expect(dp(newer, "--fail-on", on).status, on).toBe(CONTRACTS_EXIT.failed);
    const broken = checkedShop();
    put(broken, "app--payments", CONTRACT_KEY, "not a list");
    expect(dp(broken, "--fail-on", "breaking").stderr).toContain("dP cannot read");
  });

  it("exit 2 for no model, and for one that cannot be read", () => {
    expect(dp(tmpDir()).status).toBe(CONTRACTS_EXIT.noModel);
    const dir = payShop();
    fs.writeFileSync(path.join(dir, "architecture", "workspace.json"), "{");
    expect(dp(dir).status).toBe(CONTRACTS_EXIT.noModel);
  });

  it("prints a name of the model so that a terminal acts on none of it", () => {
    const dir = tmpDir();
    initProject(dir);
    new Project(dir).edit((ws) => {
      createElement(ws, { kind: "softwareSystem", name: "Bad\u001b[31mred", id: "bad" });
      createElement(ws, { kind: "softwareSystem", name: "Other", id: "other" });
      createRelationship(ws, { sourceId: "other", destinationId: "bad", description: "Calls" });
    });
    write(dir, "a.json", openApi(PAYMENTS));
    put(dir, "other--bad", CONTRACT_KEY, [{ kind: "openapi", file: "a.json", direction: "response" }]);
    expect(dp(dir).stdout).not.toContain("\u001b");
  });

  it("reads the code folder that a hub gives the project", () => {
    const hub = tmpDir();
    const dir = path.join(hub, "shop");
    fs.cpSync(checkedShop(), dir, { recursive: true });
    const code = path.join(hub, "code");
    fs.mkdirSync(code);
    for (const sub of ["api", "schemas"]) fs.renameSync(path.join(dir, sub), path.join(code, sub));
    fs.writeFileSync(path.join(hub, HUB_FILE), JSON.stringify({ name: "Hub", projects: [{ id: "shop", name: "Shop", path: "shop", codeRoot: "code" }] }));
    const r = dp(dir, "--fail-on", "any");
    expect(r.status, r.stderr + r.stdout).toBe(CONTRACTS_EXIT.ok);
    expect(r.stdout).toContain("4 uses: 4 as checked.");
  });
});
