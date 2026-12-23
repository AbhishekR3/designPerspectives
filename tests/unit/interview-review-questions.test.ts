/** What BMO's answer says of closed files beside the things it proposes (COD-17, Wave 15b): a question or an assumption that names one is left out and counted, and no warning names one. */

import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bmoSuggestionsPath, readKept } from "../../src/assistant/interviewBmo.js";
import { keepForCards } from "../../src/assistant/interviewKeep.js";
import { ChecklistStore, checklistPath } from "../../src/core/checklist.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { checkImport } from "../../src/import/checks.js";
import { readIntake, writeIntake } from "../../src/import/intake.js";
import type { BmoCardsMade, FieldError, ImportFile } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { Walk } from "./interviewWalkFixture.js";

beforeEach(() => {
  // The key of the suggestions is made in the settings folder of the account.
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});

const REPO = {
  "compose.yml": "services:\n  api:\n    build: ./api\n",
  "api/Dockerfile": "FROM node:20\n",
  "api/src/prices.ts": "export const price = 3;\n",
  "api/src/hsm.pem.ts": "export const x = 1;\n",
  "api/.env": "A=1\n",
  "vault/charge.ts": "export const charge = 1;\n",
  "web/a.ts": "export const a = 1;\n",
  "notes.txt": "none\n",
  "credentials.json": "{}\n",
};

/** A project with `vault/` closed. `keep` gives what is on the checklist after the answer, and what is said of it. */
function project(o: { mustNotOpen?: string[]; include?: string[] } = {}) {
  const w = new Walk(tmpDir(), REPO).begin({ name: "Shop" });
  const { intake } = readIntake(w.dir);
  writeIntake(w.dir, { ...intake, mustNotOpen: [...intake.mustNotOpen, ...(o.mustNotOpen ?? ["vault/"])], scope: { ...intake.scope, include: o.include ?? [] } });
  const checklist = (): string[] => new ChecklistStore(checklistPath(w.dir)).fromBmo().map((i) => i.text);
  const keep = (said: Partial<ImportFile>, warnings?: FieldError[]): { made: BmoCardsMade & { stored: true }; texts: string[]; warnings: string[] } => {
    const file: ImportFile = { schemaVersion: 1, level: "c2", objects: [], relationships: [], ...said };
    const disk = new DiskCode(w.dir);
    const all = warnings ?? checkImport(file, w.main, disk).warnings;
    const made = keepForCards(
      { project: w.main, drafts: w.drafts, disk },
      { task: "import-level", level: "c2", by: "Ann", template: "import-level@4.0.0", backend: "handoff", model: null },
      file,
      all,
      { values: [], complete: true },
    );
    if (!made.stored) throw new Error(made.reason);
    return { made, texts: checklist(), warnings: made.warnings.map((x) => x.message) };
  };
  return { w, keep };
}
/** Which of these questions come onto the checklist. */
const asked = (questions: string[], o?: Parameters<typeof project>[0]): string[] => project(o).keep({ questions }).texts;

describe("a question or an assumption that names a closed path", () => {
  it("is left out of the checklist and of the stored answer, and one warning says how many and never which", () => {
    const { w, keep } = project();
    const r = keep({
      objects: [
        {
          id: "api",
          type: "container",
          name: "API",
          parent: "shop",
          evidence: [
            { kind: "file", path: "vault/charge.ts" },
            { kind: "file", path: "api/src/prices.ts" },
          ],
        },
      ],
      questions: ["Is vault/hsm-prod still used for payouts?", "Who runs the API?"],
      assumptions: ["The key in `vault/charge.ts:12` is rotated.", "The API is public."],
    });
    expect(r.texts).toEqual(["Who runs the API?", "The API is public."]);
    expect(r.made).toMatchObject({ questionsAdded: 2 });
    expect(r.warnings.filter((x) => /may not open/.test(x))).toEqual([
      "The answer names 1 file or folder that dp may not open for BMO. dp leaves out that one, and what stands only there. 2 questions or assumptions that name one are left out too.",
    ]);
    expect(JSON.stringify(r.made)).not.toContain("vault");
    expect(fs.readFileSync(bmoSuggestionsPath(w.dir), "utf-8")).not.toContain("vault");
    expect(readKept(w.dir).runs.c2!.file).toMatchObject({ questions: ["Who runs the API?"], assumptions: ["The API is public."] });
  });

  it("is said when the answer names no other closed path", () => {
    const one = project().keep({ questions: ["Is vault/hsm-prod still used?"] });
    expect(one.texts).toEqual([]);
    expect(one.made.text).toBe("BMO's answer has nothing new for the cards.");
    expect(one.warnings).toEqual(["1 question or assumption names a file or folder that dp may not open for BMO, and is left out."]);
    const two = project().keep({ questions: ["Is vault/hsm-prod still used?"], assumptions: ["`vault/` holds the keys."] });
    expect(two.warnings).toEqual(["2 questions or assumptions name files or folders that dp may not open for BMO, and are left out."]);
  });

  it("is known however the path is written", () => {
    const names = [
      "Is vault/ still used?",
      "Is (vault/hsm-prod) still used?",
      "Does it read vault/charge.ts, or not?",
      "Does it read ./vault/charge.ts?",
      "Does it read vault\\charge.ts?",
      "What is vault/charge.ts:12-14 for?",
      "What does [the key](vault/charge.ts#L3) do?",
      "What is **vault/charge.ts** for?",
      "What is vault/charge.ts's job?",
      "It starts in vault/charge.ts.",
      "KEY_FILE=vault/hsm-prod is set where?",
      "What is api/.env for?",
      "Who writes credentials.json?",
    ];
    for (const text of names) expect(asked([text]), text).toEqual([]);
    expect(asked(["What is hsm.pem for?", "What is api/hsm.pem for?"], { mustNotOpen: ["*.pem"] })).toEqual([]);
    expect(asked(["What is web/a.ts for?", "What is web/ for?", "What is api/src/prices.ts for?"], { include: ["api/**"] })).toEqual(["What is api/src/prices.ts for?"]);
  });

  it("is not any word with a slash or a dot, also when only some folders are in the scope", () => {
    const fine = [
      "Is it read and/or written?",
      "Does the API speak HTTP/2 or TCP/IP?",
      "Which Node.js version runs it?",
      "Is this ASP.NET/.NET 8?",
      "Who calls POST /api/credentials and /api/orders?",
      "Is https://example.com/a/b the production address?",
      "Is api/src/prices.ts still used?",
      "Is api/src/gone.ts still used?",
      "Is ../other/a.ts part of it... or 1.5/2?",
      "Where are the values of .env kept?",
      "Is the vault an outside service?",
    ];
    expect(asked(fine)).toEqual(fine);
    expect(asked(fine, { include: ["api/**"] })).toEqual(fine);
  });
});

describe("a warning about the answer", () => {
  it("does not name a closed path, and still names an open one", () => {
    const { keep } = project();
    const r = keep({
      objects: [
        {
          id: "api",
          type: "container",
          name: "API",
          parent: "shop",
          codePaths: ["api"],
          evidence: [
            { kind: "file", path: "vault/old.ts" },
            { kind: "file", path: "vault/charge.ts", lines: [9, 2] },
            { kind: "file", path: "api/src/gone.ts" },
          ],
        },
      ],
      relationships: [{ source: "api", target: "shop-mail", description: "Sends letters with", evidence: [{ kind: "file", path: "vault/older.ts" }] }],
    });
    expect(r.warnings).toEqual([
      expect.stringMatching(/^"api\/src\/gone\.ts" is not a file in /),
      "The answer names 3 files or folders that dp may not open for BMO. dp leaves out those, and what stands only there.",
    ]);
  });

  it("is judged by what it says when it points to no evidence: key code dp left out, a part's folder that is gone", () => {
    const say = (message: string): FieldError => ({ pointer: "/objects/0/keyCode/0", message });
    const { keep } = project();
    const r = keep({}, [
      say('Left out of the key code: vault/charge.ts: charge. "vault/charge.ts" is outside the code paths.'),
      say("Left out of the key code: api/src/prices.ts: discount. There is no such name."),
      { pointer: "/objects/0/codePaths", message: 'The code path "vault/old" of "api" is left out: it is no longer in the code folder.' },
      { pointer: "/objects/0", message: "A warning." },
    ]);
    expect(r.warnings).toEqual(["Left out of the key code: api/src/prices.ts: discount. There is no such name.", "A warning."]);
  });
});
