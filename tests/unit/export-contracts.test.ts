/** Contracts in a static export (Wave 13, PRO-18): the reference stays as text, no mark and no name of who checked is in any file, no state is worked out, and `--without contracts` leaves neither file name nor pointer. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseChoices } from "../../src/export/exportHtml.js";
import { materialise } from "../../src/export/materialise.js";
import { leftOutLines, readAnswers } from "../../src/export/exportReport.js";
import type { FindingsResponse } from "../../src/shared/types.js";
import { API, checkedShop, DAY, mark, POST, put } from "./contractFixture.js";
import { filesWith, runExport, stateOf } from "./exportFixture.js";

type Files = Awaited<ReturnType<typeof runExport>>["files"];
const data = (files: Files, needle: string): string[] => filesWith(files, needle).filter((f) => !f.startsWith("assets/"));

/** The checked shop, with a name of who checked that appears nowhere else, one contract by pointer and one of example data. */
function shop(): string {
  const dir = checkedShop();
  put(dir, "app--payments", "dp.contract", [{ ...API, pointer: POST }]);
  put(dir, "app--payments", "dp.example", '{"id":"p1"}');
  put(dir, "web--payments", "dp.example", '{"id":"p1"}');
  put(dir, "stats--events", "dp.example", '{"order":1}');
  put(dir, "stats--events", "dp.contract", [{ kind: "sample" }]);
  mark(dir, "stats--events", undefined, { by: "Zelda Marker", date: DAY });
  mark(dir, "app--payments", undefined, { by: "Zelda Marker", date: DAY });
  return dir;
}

describe("contracts in a static export", () => {
  it("keeps the reference, and no mark or name of who checked, whatever is chosen", async () => {
    const { files, report } = await runExport(shop());
    expect(stateOf(files).relationships.find((r) => r.id === "web--payments")!.contracts).toEqual([API]);
    for (const needle of ["dp.contract.seen", "Zelda Marker", '"Ann"']) expect(data(files, needle), needle).toEqual([]);
    expect(readAnswers(files).answers.has("/contracts")).toBe(false);
    expect(leftOutLines(report.leftOut).byDefault).toContain("what was checked of contracts, by whom, and whether they changed since: the export shows the reference of a contract only");
  });

  it("takes the marks out of the copy it is made from, so that no answer can show one", () => {
    const copy = materialise(shop(), { version: "main", choices: parseChoices(), rule: null });
    try {
      const model = fs.readFileSync(path.join(copy.dir, "architecture", "workspace.json"), "utf-8");
      expect(model).toContain("dp.contract");
      expect(model).not.toContain("dp.contract.seen");
      expect(model).not.toContain("Zelda Marker");
    } finally {
      copy.cleanup();
    }
  });

  it("works out no state, also for example data, which needs no code folder", async () => {
    const { files } = await runExport(shop());
    const answer = readAnswers(files).answers.get("/findings") as FindingsResponse;
    expect(answer.findings.filter((f) => f.rule.startsWith("contract/"))).toEqual([]);
    expect(answer.notChecked.find((n) => n.rules.includes("contract/unchecked"))?.reason).toBe("A static export does not hold who checked a contract, so contracts were not compared.");
  });

  it("leaves neither file name nor pointer with --without contracts, and says nothing of states", async () => {
    const { files, report } = await runExport(shop(), { without: ["contracts"] });
    for (const needle of ["api/payments.json", "schemas/order.json", POST, "paths/~1api", "dp.contract"]) expect(data(files, needle), needle).toEqual([]);
    expect(leftOutLines(report.leftOut).byDefault.join("\n")).not.toContain("what was checked of contracts");
    const answer = readAnswers(files).answers.get("/findings") as FindingsResponse;
    expect(answer.notChecked.filter((n) => n.rules.some((r) => r.startsWith("contract/")))).toEqual([]);
  });
});
