/** Scan facts in BMO's prompts (COD-03): a path that the intake or the ignore list closes after a scan takes its facts out of the prompt at once, with no new scan. */

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { buildDigest } from "../../src/assistant/codeExcerpts.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { writeState } from "../../src/import/analysis.js";
import { intakePath, readIntake, writeIntake } from "../../src/import/intake.js";
import { scanRepo, writeEvidence } from "../../src/import/scan.js";
import { blocks } from "./bmoReviewFixture.js";
import { envOf, place, unsearched } from "./bmoSearchFixture.js";

const FILES = { "src/orders/api/route.ts": "export const route = 1;\n", "src/orders/vault/keep.ts": 'import { route } from "../api/route.js";\nexport const keep = route;\n' };
const EXPLAIN = { task: "explain", element: "orders", lens: "architect" };
const ASK = { task: "ask", refs: ["orders"], text: "What is in here?" };

/** The facts block of a prompt, "" when there is none. */
const factsOf = (project: ReturnType<typeof place>, sel: object): string => blocks(unsearched(envOf(project), sel).pv.user).facts ?? "";

describe("the facts of a path that was closed after the scan", () => {
  const scanned = () => {
    const p = place(FILES);
    writeEvidence(p.root, scanRepo(new DiskCode(p.root), readIntake(p.root).intake));
    for (const sel of [EXPLAIN, ASK]) expect(factsOf(p, sel), "before anything is closed").toMatch(/orders\/api[^]*orders\/vault/);
    return p;
  };
  const without = (p: ReturnType<typeof place>): void => {
    for (const sel of [EXPLAIN, ASK]) {
      expect(factsOf(p, sel)).toContain("orders/api");
      expect(factsOf(p, sel)).not.toContain("vault");
    }
  };

  it("are not sent: must-not-open, left out of the scope, and not in what the scope includes", () => {
    const p = scanned();
    writeIntake(p.root, { mustNotOpen: ["src/orders/vault/**"] });
    without(p);
    writeIntake(p.root, { scope: { exclude: ["src/orders/vault"] } });
    without(p);
    writeIntake(p.root, { scope: { include: ["src/orders/api/**"] } });
    without(p);
  });

  it("are not sent when the import's ignore list closes it", () => {
    const p = scanned();
    writeState(p.root, { ignore: ["src/orders/vault/**"], levels: { c1: false, c2: false, c3: false, c4: false } });
    without(p);
  });

  it("are not sent of a file whose name says that it holds secrets, nor of a link that leads to a closed file", () => {
    const service = (name: string): string => `services:\n  ${name}:\n    image: redis\n`;
    const p = place({
      ...FILES,
      "src/orders/open/docker-compose.yml": service("zzopen"),
      "src/orders/open/docker-compose.secrets.yml": service("zzdenied"),
      "src/orders/linked/compose.txt": service("zzlinked"),
    });
    fs.symlinkSync("compose.txt", `${p.root}/src/orders/linked/docker-compose.yml`);
    const evidence = scanRepo(new DiskCode(p.root), readIntake(p.root).intake);
    writeEvidence(p.root, evidence);
    expect(JSON.stringify(evidence.facts)).toContain("zzdenied");
    for (const sel of [EXPLAIN, ASK]) expect(factsOf(p, sel)).toMatch(/zzlinked[^]*zzopen/);
    writeIntake(p.root, { mustNotOpen: ["src/orders/linked/compose.txt"] });
    for (const sel of [EXPLAIN, ASK]) {
      expect(factsOf(p, sel)).toContain("zzopen");
      expect(factsOf(p, sel)).not.toMatch(/zzlinked|zzdenied/);
    }
  });

  it("are not in the prompt of an import either, also when only the ignore list closes it", () => {
    const p = place({ ...FILES, "src/orders/vault/docker-compose.yml": "services:\n  zzvault:\n    image: redis\n" });
    const { intake } = readIntake(p.root);
    const evidence = scanRepo(new DiskCode(p.root), intake);
    const facts = (ignore: string[]): string =>
      buildDigest(evidence, new DiskCode(p.root), intake, { level: "c3", budgetTokens: 20_000, ignore, container: { id: "orders", name: "Orders", codePaths: ["src/orders"] } }).text;
    expect(facts([])).toContain("zzvault");
    expect(facts(["src/orders/vault/**"])).not.toContain("zzvault");
  });

  it("no fact is sent when dp cannot read what is closed", () => {
    const p = scanned();
    fs.writeFileSync(intakePath(p.root), "{ not json");
    for (const sel of [EXPLAIN, ASK]) expect(factsOf(p, sel)).toBe("");
  });
});
