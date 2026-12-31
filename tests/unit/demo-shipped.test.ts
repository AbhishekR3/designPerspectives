/** The demo as people get it, beyond its model: its git history can be written and backtracked, and it can be exported with nothing in it that looks like a secret. */

import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { DEMO_DIR } from "../../src/core/project.js";
import { readDemoHistory, writeDemoHistory } from "../../src/demo/demoHistory.js";
import { runExport, stateOf } from "./exportFixture.js";
import { client, ok, shippedDemoDir } from "./helpers.js";

describe("the demo that people get", () => {
  it("writes its five commits, leaves nothing to commit, and backtracks a wrong statement to the converter", async () => {
    const dir = shippedDemoDir();
    expect(writeDemoHistory(dir, readDemoHistory(DEMO_DIR)!)).toBe(5);
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" })).toBe("");
    const r = await ok(client(dir).get("/api/backtrack?connector=mainframe-banking-system--statement-store&stage=8"));
    expect(r.codeHistory && r.modelHistory).toBe(true);
    expect(r.steps.map((s: any) => s.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const convert = r.steps[5];
    expect(convert.elementId).toBe("currency-converter");
    expect(convert.files.find((f: any) => f.path.endsWith("convert_currency.ts")).commits[0].subject).toBe("Convert currency: round each converted amount to cents");
  });

  it("exports with its whole model, and no text in it is refused as a secret", async () => {
    const dir = shippedDemoDir();
    const result = await runExport(dir);
    expect(result.report.secrets.refused).toEqual([]);
    const state = stateOf(result.files);
    expect(state.diagrams.map((d) => d.key)).toEqual(expect.arrayContaining(["containers-fraud-detection-system", "components-payment-posting", "code-posting-program"]));
  });

  it("points at code that is where it says: no key code has moved, and the API's files draw their imports", async () => {
    const c = client(shippedDemoDir());
    const { elements } = await ok(c.get("/api/state"));
    const all = (Object.values(elements) as any[]).filter((e) => e.keyCode?.length);
    expect(all.length).toBeGreaterThan(10);
    const wrong: string[] = [];
    for (const e of all) for (const k of (await ok(c.get(`/api/code/key?owner=${e.id}`))).entries) if (k.status !== "ok") wrong.push(`${e.id}: ${k.entry.path} ${k.text}`);
    expect(wrong).toEqual([]);
    const code = await ok(c.get("/api/diagrams/code-sign-in-controller"));
    expect(code.edges.map((x: any) => x.id)).toContain("file:sample_code/api/SignInController.java->sample_code/api/SecurityComponent.java");
  });
});
