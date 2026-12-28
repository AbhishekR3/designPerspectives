/** What may be named to BMO now (`namesClosed`): paths that were closed since, the dot paths among them, against words that only look like one. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { closedNow, namesClosed } from "../../src/assistant/openNow.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { defaultIntake } from "../../src/import/intake.js";
import { tmpDir } from "./helpers.js";

function names(files: string[], ignore: string[] = []) {
  const dir = tmpDir();
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), "x = 1\n");
  }
  const code = new DiskCode(dir);
  const gate = { intake: defaultIntake(), ignore, own: () => false };
  return { closed: namesClosed(code, gate), now: closedNow(code, gate) };
}

describe("a text that names a path which is closed now", () => {
  it("is one with a dot path that dp does not open, whether the code shows it or not", () => {
    const { closed } = names([".circleci/config.yml", ".github/workflows/ci.yml", ".tool-versions", ".yarn/releases/yarn.cjs", ".env", "src/app.ts"]);
    for (const text of ["See .circleci/config.yml.", "(.circleci/old.yml)", "It reads `.tool-versions`", "the folder .circleci/", "the values of .env", ".yarn/releases/yarn.cjs"])
      expect(closed(text), text).toBe(true);
    const other = names(["docs/pricing.md", "docs/plan.md"], ["docs/pricing.md"]);
    for (const text of ["docs/pricing.md—why?", "the prices –docs/pricing.md– are old"]) expect(other.closed(text), text).toBe(true);
    expect(other.closed("docs/plan.md—why?")).toBe(false);
    // The dash can be in the name itself.
    const dash = names(["docs/Q1–Q2.md", "docs/Q3–Q4.md"], ["docs/Q1–Q2.md"]);
    for (const text of ["See docs/Q1–Q2.md.", "(docs/Q1–Q2.md)", "docs/Q1–Q2.md, page 3"]) expect(dash.closed(text), text).toBe(true);
    expect(dash.closed("See docs/Q3–Q4.md.")).toBe(false);
    for (const text of ["See .github/workflows/ci.yml.", "the folder .github/workflows", "all of .github", ".gitlab-ci.yml and .editorconfig", "src/app.ts"]) expect(closed(text), text).toBe(false);
  });

  it("is not one with the ending of a file name or a word that starts with a dot", () => {
    const { closed } = names([".env", "src/app.ts"]);
    for (const text of [
      "all .ts files",
      "a .NET service",
      "ASP.NET/.NET 8",
      ".js/.jsx files",
      "and/or",
      "Node.js",
      "It ends here...",
      "v1.2.3",
      ".5 seconds",
      ".NET-based service",
      ".properties files",
      "nightly .parquet files",
      ".NET/Java",
      "https://host/.well-known/jwks.json",
      `.${"x".repeat(400)}`,
      ".a\u0000b/c",
    ])
      expect(closed(text), text).toBe(false);
  });

  it("asks the same of the path of a file", () => {
    const { now } = names(["src/app.ts", "src/vault/key.ts"], ["src/vault/**"]);
    expect(["src/app.ts", "src/vault/key.ts", ".circleci/config.yml", "src/gone.ts"].map(now.file)).toEqual([false, true, true, false]);
  });
});
