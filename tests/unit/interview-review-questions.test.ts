/** What BMO's answer says of closed files beside the things it proposes (COD-17, Wave 15b): a question or an assumption that names one is kept for a person and left out of the next prompt, where it is counted, and no warning names one. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handoffDir } from "../../src/assistant/handoffBackend.js";
import { writeImportHandoff } from "../../src/assistant/importTasks.js";
import { keepForCards } from "../../src/assistant/interviewKeep.js";
import { ChecklistStore, checklistPath, type ItemPatch } from "../../src/core/checklist.js";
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
  const disk = new DiskCode(w.dir);
  const close = (...more: string[]): void => {
    const { intake } = readIntake(w.dir);
    writeIntake(w.dir, { ...intake, mustNotOpen: [...intake.mustNotOpen, ...more], scope: { ...intake.scope, include: o.include ?? [] } });
  };
  close(...(o.mustNotOpen ?? ["vault/"]));
  const checklist = new ChecklistStore(checklistPath(w.dir));
  const keep = (said: Partial<ImportFile>, warnings?: FieldError[]): { made: BmoCardsMade & { stored: true }; texts: string[]; warnings: string[] } => {
    const file: ImportFile = { schemaVersion: 1, level: "c2", objects: [], relationships: [], ...said };
    const all = warnings ?? checkImport(file, w.main, disk).warnings;
    const made = keepForCards(
      { project: w.main, drafts: w.drafts, disk },
      { task: "import-level", level: "c2", by: "Ann", template: "import-level@4.0.0", backend: "handoff", model: null },
      file,
      all,
      { values: [], complete: true },
    );
    if (!made.stored) throw new Error(made.reason);
    return { made, texts: checklist.fromBmo().map((i) => i.text), warnings: made.warnings.map((x) => x.message) };
  };
  /** What a person does with BMO's questions and assumptions on the checklist, by their text. */
  const answer = (patches: Record<string, ItemPatch>): void => {
    for (const i of checklist.fromBmo()) if (patches[i.text]) checklist.update(i.id, patches[i.text]!, "Ann");
  };
  /** The next prompt: its feedback block, all that is written for it, and what the person is told of it. */
  const prompt = (level: "c1" | "c2" = "c2"): { feedback: string; all: string; told: string } => {
    const offer = writeImportHandoff(w.main, w.drafts, disk, { task: "import-level", level });
    const feedback = /<<<DATA name="feedback" fence="(\w+)">>>\n([\s\S]*?)\n<<<END DATA fence="\1">>>/.exec(offer.prompt)![2]!;
    const all = fs.readdirSync(handoffDir(w.dir), { withFileTypes: true }).flatMap((e) => (e.isFile() ? [fs.readFileSync(path.join(handoffDir(w.dir), e.name), "utf-8")] : []));
    return { feedback, all: [offer.prompt, ...all].join("\n"), told: offer.told!.text };
  };
  return { w, keep, close, answer, prompt, checklist };
}
/** Which of these questions of BMO's reach the next prompt once they are answered. */
function told(questions: string[], o?: Parameters<typeof project>[0]): string[] {
  const p = project(o);
  expect(p.keep({ questions }).texts).toEqual(questions);
  p.answer(Object.fromEntries(questions.map((q, i) => [q, { answer: `Answer ${i}.` }])));
  const { feedback } = p.prompt();
  const gone = questions.filter((_q, i) => !feedback.includes(`Answer ${i}.`));
  if (gone.length) expect(feedback).toContain(gone.length === 1 ? "1 more answer is not listed." : `${gone.length} more answers are not listed.`);
  else expect(feedback).not.toContain("not listed");
  return questions.filter((q) => !gone.includes(q));
}

describe("a question or an assumption that names a closed path", () => {
  const VAULT = "Is vault/hsm-prod still used for payouts?";
  const ROTATED = "The key in `vault/charge.ts:12` is rotated.";
  const said = { questions: [VAULT, "Who runs the API?"], assumptions: [ROTATED, "The API is public."] };

  it("comes onto the checklist as any other: a person may want to answer it", () => {
    const { keep } = project();
    const r = keep(said);
    expect(r.texts).toEqual([...said.questions, ...said.assumptions]);
    expect(r.made).toMatchObject({ questionsAdded: 4 });
    expect(r.warnings).toEqual([]);
  });

  it("is left out of the next prompt with its answer, whatever the person did with it, and counted there", () => {
    const { keep, answer, prompt } = project();
    keep(said);
    const before = prompt();
    expect(before.feedback).toContain("(no feedback yet)");
    const mine = { "Who runs the API?": { answer: "The shop team." }, "The API is public.": { status: "done" } } as const;
    answer(mine);
    const without = prompt();
    expect(without.feedback).toContain('Answer to the question "Who runs the API?": The shop team.');
    expect(without.feedback).not.toContain("not listed");
    const patches: ItemPatch[] = [{ status: "skipped" }, { answer: "Yes, each night." }];
    for (const [n, patch] of patches.entries()) {
      answer({ [VAULT]: patch, [ROTATED]: n ? { status: "wrong" } : { status: "done" } });
      for (const level of ["c1", "c2"] as const) {
        const { feedback, all, told } = prompt(level);
        // The rest of the block is what it was, byte for byte.
        if (level === "c2") expect(feedback).toBe(`${without.feedback}\n2 more answers are not listed.`);
        expect(all).not.toMatch(/vault\/(?:hsm|charge)|each night/);
        expect(told).toContain("your answers on the checklist");
      }
    }
  });

  it("is not said to be told when nothing else is", () => {
    const { keep, answer, prompt } = project();
    keep({ questions: [VAULT] });
    answer({ [VAULT]: { answer: "Yes." } });
    const { feedback, told } = prompt();
    expect(feedback).toBe("1 more answer is not listed.");
    expect(told).not.toContain("checklist");
  });

  it("is left out from the moment its path is closed, and told again once it is open; a person's own words are always theirs", () => {
    const { keep, answer, prompt, close, checklist, w } = project({ mustNotOpen: [] });
    keep({ questions: [VAULT] });
    answer({ [VAULT]: { answer: "Yes." } });
    checklist.add({ kind: "question", text: "What is vault/charge.ts for?", author: "Ann" });
    const own = checklist.list().find((i) => i.source === "person")!;
    checklist.update(own.id, { answer: "It takes the money." }, "Ann");
    const { intake } = readIntake(w.dir);
    const open = prompt().feedback;
    expect(open).toContain("vault/hsm-prod");
    close("vault/");
    const closed = prompt().feedback;
    expect(closed).not.toContain("vault/hsm-prod");
    expect(closed).toContain('Answer to the question "What is vault/charge.ts for?": It takes the money.');
    expect(closed).toMatch(/\n1 more answer is not listed\.$/);
    writeIntake(w.dir, intake);
    expect(prompt().feedback).toBe(open);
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
    for (const text of names) expect(told([text]), text).toEqual([]);
    expect(told(["What is hsm.pem for?", "What is api/hsm.pem for?"], { mustNotOpen: ["*.pem"] })).toEqual([]);
    expect(told(["What is web/a.ts for?", "What is web/ for?", "What is api/src/prices.ts for?"], { include: ["api/**"] })).toEqual(["What is api/src/prices.ts for?"]);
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
    expect(told(fine)).toEqual(fine);
    expect(told(fine, { include: ["api/**"] })).toEqual(fine);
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
