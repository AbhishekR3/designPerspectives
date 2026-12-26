/** BMO's answers as they are kept for the cards of the guided import (COD-17, Wave 15b): the sealed file, what may go into it (`keepForCards`), and what the page gets of it (`loadInterview`). */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BMO_KEPT_LIMITS, bmoSuggestionsPath, CANNOT_READ, readKept, runSection, TOO_LARGE, writeRun, type BmoRunKept } from "../../src/assistant/interviewBmo.js";
import { keepForCards, madeText, NOT_KEPT, type KeepRun } from "../../src/assistant/interviewKeep.js";
import { CONVERSATION_KEY_FILE } from "../../src/assistant/localKey.js";
import type { SentValues } from "../../src/assistant/redact.js";
import { ChecklistStore, checklistPath } from "../../src/core/checklist.js";
import { DiskCode, diskCodeOf } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { createElement, updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { evidencePath } from "../../src/import/scan.js";
import { ensureImportGitignore, importDir, readIntake, writeIntake } from "../../src/import/intake.js";
import { interviewResponse, loadInterview, scanMark } from "../../src/import/importStatus.js";
import { interviewPath } from "../../src/import/interviewState.js";
import type { BmoCardsMade, FieldError, ImportFile, ImportObject, ImportRelationship, InterviewBmo } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { put, Walk } from "./interviewWalkFixture.js";

const SCAN = "a".repeat(40);
const file = (o: Partial<ImportFile> = {}): ImportFile => ({ schemaVersion: 1, level: "c2", objects: [], relationships: [], ...o });
const at = (minute: number): string => new Date(Date.UTC(2026, 11, 23, 9, minute)).toISOString();
const run = (minute: number, o: Partial<BmoRunKept> = {}): BmoRunKept => ({
  at: at(minute),
  by: "Ann",
  task: "import-level",
  template: "import-level@2.0.0",
  backend: "api",
  model: "a model",
  scan: SCAN,
  file: file({ objects: [part(`Part ${minute}`)] }),
  ...o,
});
const part = (name: string, o: Partial<ImportObject> = {}): ImportObject => ({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), type: "container", name, ...o });
const rel = (source: string, target: string, description: string, o: Partial<ImportRelationship> = {}): ImportRelationship => ({ source, target, description, ...o });
/** What the page says of a stored answer. */
const seenOf = ({ at, by, model }: BmoRunKept) => ({ at, by, model });
const mode = (p: string): number => fs.statSync(p).mode & 0o777;
const cannot = { runs: {}, problem: CANNOT_READ };

let keys: string;
beforeEach(() => {
  const config = tmpDir();
  keys = path.join(config, "dp");
  vi.stubEnv("XDG_CONFIG_HOME", config);
  return () => vi.unstubAllEnvs();
});
const keyFile = (): string => path.join(keys, CONVERSATION_KEY_FILE);

// ---------------------------------------------------------------- the file

describe("the file of BMO's answers", () => {
  let root: string;
  let stored: string;
  beforeEach(() => {
    root = tmpDir();
    stored = bmoSuggestionsPath(root);
    fs.mkdirSync(path.dirname(stored), { recursive: true });
  });

  it("is nothing while there is none, and a look makes neither it nor the key", () => {
    expect(readKept(root)).toEqual({ runs: {}, problem: null });
    fs.writeFileSync(stored, "{}");
    expect(readKept(root)).toEqual(cannot);
    expect(fs.existsSync(keys)).toBe(false);
    expect(fs.readFileSync(stored, "utf-8")).toBe("{}");
  });

  it("keeps the newest answer of each section, sealed, for this account only, and out of git", () => {
    ensureImportGitignore(importDir(root));
    const ignored = path.join(importDir(root), ".gitignore");
    fs.writeFileSync(ignored, "# mine\nhandoff/\nnotes.txt\n"); // of a project from before this wave
    writeRun(root, "c2", run(1));
    writeRun(root, "c3:api", run(2));
    writeRun(root, "labels", run(3, { task: "suggest-labels", by: null, backend: null, model: null, scan: "" }));
    writeRun(root, "c2", run(4));
    expect(readKept(root)).toEqual({
      runs: { c2: run(4), "c3:api": run(2), labels: run(3, { task: "suggest-labels", by: null, backend: null, model: null, scan: "" }) },
      problem: null,
    });
    expect([mode(stored), mode(keyFile()), mode(keys)]).toEqual([0o600, 0o600, 0o700]);
    const text = fs.readFileSync(stored, "utf-8");
    expect(text).toMatch(/^\{"seal":"[0-9a-f]{64}",/);
    expect(Object.keys((JSON.parse(text) as { runs: object }).runs)).toEqual(["c2", "c3:api", "labels"]);
    const lines = fs.readFileSync(ignored, "utf-8").split("\n");
    expect(lines).toEqual(expect.arrayContaining(["# mine", "notes.txt", "bmo-suggestions.json"]));
    expect(lines.filter((l) => l === "handoff/")).toHaveLength(1);
  });

  it("names the section of a task", () => {
    expect([runSection("import-level", "c1"), runSection("import-level", "c2"), runSection("import-level", "c3", "api"), runSection("suggest-labels", "c2")]).toEqual(["c1", "c2", "c3:api", "labels"]);
  });

  it("is not read without the seal of this computer, for this use and these bytes", () => {
    writeRun(root, "c2", run(1));
    const good = fs.readFileSync(stored);
    const read = (bytes: Buffer | string) => {
      fs.writeFileSync(stored, bytes);
      return readKept(root);
    };
    const body = (JSON.parse(good.toString("utf-8")) as { runs: Record<string, unknown> }).runs;
    // Planted: no seal, a made-up one, and one changed letter in the answer.
    expect(read(JSON.stringify({ schemaVersion: 1, runs: body }))).toEqual(cannot);
    expect(read(`{"seal":"${"0".repeat(64)}",${good.toString("utf-8").slice(76)}`)).toEqual(cannot);
    expect(read(good.toString("utf-8").replace("Part 1", "Part X"))).toEqual(cannot);
    // Sealed with the same key for a conversation.
    const key = Buffer.from(fs.readFileSync(keyFile(), "utf-8").trim(), "base64");
    const rest = good.subarray(76);
    const other = crypto.createHmac("sha256", key).update("dp-bmo-conversation\u0000").update(rest).digest("hex");
    expect(read(Buffer.concat([Buffer.from(`{"seal":"${other}",`), rest]))).toEqual(cannot);
    expect(read(good)).toEqual({ runs: { c2: run(1) }, problem: null });
    // On another computer.
    fs.writeFileSync(keyFile(), `${crypto.randomBytes(32).toString("base64")}\n`, { mode: 0o600 });
    expect(readKept(root)).toEqual(cannot);
    fs.rmSync(keyFile());
    expect(readKept(root)).toEqual(cannot);
    expect(fs.existsSync(keyFile())).toBe(false);
  });

  it("is refused whole when something in it is not what dp writes, though the seal is right", () => {
    writeRun(root, "c2", run(1));
    const key = Buffer.from(fs.readFileSync(keyFile(), "utf-8").trim(), "base64");
    const good = JSON.parse(fs.readFileSync(stored, "utf-8")) as { seal?: string; schemaVersion: number; runs: Record<string, Record<string, unknown>> };
    delete good.seal;
    const read = (change: (doc: typeof good) => void) => {
      const doc = structuredClone(good);
      change(doc);
      const rest = Buffer.from(JSON.stringify(doc).slice(1));
      const seal = crypto.createHmac("sha256", key).update("dp-bmo-suggestions\u0000").update(rest).digest("hex");
      fs.writeFileSync(stored, Buffer.concat([Buffer.from(`{"seal":"${seal}",`), rest]));
      return readKept(root);
    };
    expect(read(() => {}).problem).toBeNull();
    const second = run(2) as unknown as Record<string, unknown>;
    for (const change of [
      (d: typeof good) => void (d.schemaVersion = 2),
      (d: typeof good) => void Object.assign(d, { more: 1 }),
      (d: typeof good) => void (d.runs.about = second),
      (d: typeof good) => void (d.runs["c3:"] = second),
      (d: typeof good) => void (d.runs.c1 = { ...second, more: 1 }),
      (d: typeof good) => void (d.runs.c1 = { ...second, at: "yesterday" }),
      (d: typeof good) => void (d.runs.c1 = { ...second, task: "ask" }),
      (d: typeof good) => void (d.runs.c1 = { ...second, scan: "x" }),
      (d: typeof good) => void (d.runs.c1 = { ...second, by: 3 }),
      (d: typeof good) => void (d.runs.c1 = { ...second, file: { schemaVersion: 1, level: "c2" } }),
      (d: typeof good) => void delete d.runs.c2!.by,
    ])
      expect(read(change), String(change)).toEqual(cannot);
  });

  it("is written over when it cannot be read, but never through a link", () => {
    fs.writeFileSync(stored, "not a file of dp's");
    writeRun(root, "c2", run(1));
    expect(readKept(root).runs).toEqual({ c2: run(1) });

    const outside = path.join(tmpDir(), "theirs.json");
    fs.copyFileSync(stored, outside);
    const bytes = fs.readFileSync(outside, "utf-8");
    fs.rmSync(stored);
    fs.symlinkSync(outside, stored);
    expect(readKept(root)).toEqual(cannot);
    expect(() => writeRun(root, "c2", run(2))).toThrow("dp does not write architecture/import/bmo-suggestions.json: it leads out of the project through a link. Remove the link, then ask BMO again.");
    // Inside the project too: it can be the model.
    const inside = path.join(root, "architecture", "workspace.json");
    fs.copyFileSync(outside, inside);
    fs.rmSync(stored);
    fs.symlinkSync(inside, stored);
    expect(readKept(root)).toEqual(cannot);
    expect(() => writeRun(root, "c2", run(2))).toThrow("it is a link");
    expect([fs.readFileSync(outside, "utf-8"), fs.readFileSync(inside, "utf-8")]).toEqual([bytes, bytes]);
  });

  it("is neither read nor written where the folder above leads out of the project, and nothing is made there", () => {
    writeRun(root, "c2", run(1));
    const elsewhere = path.join(tmpDir(), "import");
    fs.renameSync(importDir(root), elsewhere);
    fs.rmSync(path.join(elsewhere, ".gitignore"));
    fs.symlinkSync(elsewhere, importDir(root));
    expect(readKept(root)).toEqual(cannot);
    expect(() => writeRun(root, "c2", run(2))).toThrow("it leads out of the project through a link");
    expect(fs.readdirSync(elsewhere)).toEqual(["bmo-suggestions.json"]);
  });

  it("is a problem and no crash when it is a folder or cannot be opened", () => {
    fs.mkdirSync(stored);
    expect(readKept(root)).toEqual(cannot);
    expect(() => writeRun(root, "c2", run(1))).toThrow(/^dp cannot write architecture\/import\/bmo-suggestions\.json \(E/);
  });

  it("says why nothing can be kept when the key cannot be used, and leaves the key as it is", () => {
    fs.mkdirSync(keys, { recursive: true });
    fs.writeFileSync(keyFile(), "broken", { mode: 0o600 });
    expect(() => writeRun(root, "c2", run(1))).toThrow(/bmo-conversations\.key \(next to dp's key file\) is damaged, so BMO's suggestions are not kept/);
    expect(fs.readFileSync(keyFile(), "utf-8")).toBe("broken");
    fs.writeFileSync(keyFile(), `${crypto.randomBytes(32).toString("base64")}\n`);
    fs.chmodSync(keyFile(), 0o644);
    expect(() => writeRun(root, "c2", run(1))).toThrow("can be read or written by other accounts");
    expect(fs.existsSync(stored)).toBe(false);
  });

  it("drops the oldest answers when it would be too large, and refuses one that is too large by itself", () => {
    const large = (n: number, bytes: number) =>
      run(n, { file: file({ objects: Array.from({ length: Math.ceil(bytes / 1000) }, (_, k) => part(`Part ${n} ${k}`, { description: "x".repeat(900) })) }) });
    for (const n of [1, 2, 3, 4]) writeRun(root, `c3:part-${n}`, large(n, 900_000));
    expect(Object.keys(readKept(root).runs)).toEqual(["c3:part-1", "c3:part-2", "c3:part-3", "c3:part-4"]);
    writeRun(root, "c3:part-5", large(5, 900_000));
    expect(Object.keys(readKept(root).runs)).toEqual(["c3:part-2", "c3:part-3", "c3:part-4", "c3:part-5"]);
    expect(fs.statSync(stored).size).toBeLessThanOrEqual(BMO_KEPT_LIMITS.bytes);
    // The answer of a section takes the room of the one before it.
    writeRun(root, "c3:part-3", large(6, 900_000));
    expect(Object.keys(readKept(root).runs)).toHaveLength(4);
    const before = fs.readFileSync(stored);
    expect(() => writeRun(root, "c1", large(7, 2_300_000))).toThrow(TOO_LARGE); // more than any answer dp takes
    expect(fs.readFileSync(stored).equals(before)).toBe(true);
  });

  it("keeps 200 answers", () => {
    for (let n = 0; n <= BMO_KEPT_LIMITS.runs; n++) writeRun(root, `c3:n-${n}`, run(n, { file: file() }));
    const kept = Object.keys(readKept(root).runs);
    expect(kept).toHaveLength(BMO_KEPT_LIMITS.runs);
    expect(kept).not.toContain("c3:n-0");
    expect(kept).toContain("c3:n-200");
  });

  it("is read again only when it or the key changed", () => {
    writeRun(root, "c2", run(1));
    const first = readKept(root);
    expect(readKept(root)).toBe(first);
    writeRun(root, "c1", run(2));
    const second = readKept(root);
    expect(second).not.toBe(first);
    expect(Object.keys(second.runs)).toEqual(["c1", "c2"]);
    fs.chmodSync(keyFile(), 0o644);
    expect(readKept(root)).toEqual(cannot);
    fs.chmodSync(keyFile(), 0o600);
    expect(readKept(root)).toEqual(second);
    fs.rmSync(stored);
    expect(readKept(root)).toEqual({ runs: {}, problem: null });
  });
});

// ---------------------------------------------------------------- the way in

const REPO = {
  "compose.yml": "services:\n  web:\n    build: ./web\n    depends_on: [api]\n  api:\n    build: ./api\n",
  "web/Dockerfile": "FROM node:20\n",
  "web/src/index.ts": "export function start(): void {}\n",
  "api/Dockerfile": "FROM node:20\n",
  "api/src/prices.ts": "export function price(): number {\n  return 3;\n}\n",
  "api/keys/list.ts": "export const keys = [];\n",
  "tools/night.ts": "export const night = 1;\n",
};
const NOTHING_SENT: SentValues = { values: [], complete: true };
const ASKED: KeepRun = { task: "import-level", level: "c2", by: "Ann", template: "import-level@2.0.0", backend: "api", model: "a model" };

class Kept extends Walk {
  constructor() {
    super(tmpDir(), REPO, {
      model: (ws) => {
        const shop = ws.model.softwareSystems[0]?.id ?? createElement(ws, { kind: "softwareSystem", name: "Shop" });
        createElement(ws, { kind: "container", name: "Archive", parentId: shop });
      },
    });
    this.begin({ name: "Shop" });
  }

  keep(answer: ImportFile, o: { run?: Partial<KeepRun>; warnings?: FieldError[]; sent?: SentValues } = {}): BmoCardsMade {
    return keepForCards({ project: this.main, drafts: this.drafts, disk: new DiskCode(this.dir) }, { ...ASKED, ...o.run }, answer, o.warnings ?? [], o.sent ?? NOTHING_SENT);
  }

  get bmo(): InterviewBmo | undefined {
    return loadInterview(this.main, this.drafts).bmo;
  }

  get stored(): ImportFile {
    return Object.values(readKept(this.dir).runs)[0]!.file;
  }
}
const web = part("Web", { codePaths: ["web"], description: "Shows the tea list." });
const api = part("API", { codePaths: ["api"] });
const search = part("Search", { description: "Finds tea.", evidence: [{ kind: "file", path: "tools/night.ts", lines: [1, 1] }] });

describe("an answer of BMO's goes onto the cards", () => {
  it("is kept, adds its questions, makes no draft, and says what it brought and where to start", () => {
    const w = new Kept();
    const made = w.keep(file({ objects: [web, api, search], relationships: [rel("web", "search", "Looks up tea in")], questions: ["Who runs Search?"], assumptions: ["The web part is public."] }), {
      warnings: [
        { pointer: "/objects/0", message: "A warning." },
        // dp has a card for each line the code shows, so nobody is told that BMO left one out.
        { pointer: "/objects/0", message: 'The code of "Web" imports the code of "API" (1 import), but there is no relationship from "Web" to "API".' },
        // And nothing waits for an accept: a person says yes to each thing.
        { pointer: "/objects/0/evidence", message: '"web" has no evidence; it will be unverified and needs an explicit accept.' },
      ],
    });
    expect(made).toEqual({
      stored: true,
      section: "c2",
      text: "BMO made 1 suggestion and found 2 more things. 2 questions were added.",
      suggestions: 1,
      extras: 2,
      questionsAdded: 2,
      first: expect.objectContaining({ section: "c2" }) as unknown,
      warnings: [{ pointer: "/objects/0", message: "A warning." }],
    });
    const page = w.section("c2").pages.find((p) => p.id === (made as { first: { page: string } }).first.page)!;
    expect(page.cards).toContain("c2:web");
    expect(w.drafts.list()).toEqual([]);
    expect(readKept(w.dir).runs.c2).toMatchObject({ by: "Ann", task: "import-level", template: "import-level@2.0.0", backend: "api", model: "a model", scan: scanMark(w.dir) });
    expect(new ChecklistStore(checklistPath(w.dir)).fromBmo().map((i) => [i.kind, i.text, i.draft])).toEqual([
      ["question", "Who runs Search?", undefined],
      ["assumption", "The web part is public.", undefined],
    ]);
    // The same answer once more brings the same, and no question twice.
    expect(w.keep(file({ objects: [web, api, search], questions: ["Who runs Search?"] }))).toMatchObject({ text: "BMO made 1 suggestion and found 1 more thing.", questionsAdded: 0 });
  });

  it("says it in the right number, and says so when there is nothing new", () => {
    expect(madeText(3, 1, 2)).toBe("BMO made 3 suggestions and found 1 more thing. 2 questions were added.");
    expect(madeText(1, 0, 1)).toBe("BMO made 1 suggestion. 1 question was added.");
    expect(madeText(0, 2, 0)).toBe("BMO found 2 more things.");
    expect(madeText(0, 0, 0)).toBe("BMO's answer has no new suggestions.");
    expect(madeText(0, 0, 1)).toBe("BMO made no suggestions. It asks 1 question.");
    expect(madeText(0, 0, 3)).toBe("BMO made no suggestions. It asks 3 questions.");
    const w = new Kept();
    expect(w.keep(file())).toMatchObject({ stored: true, text: "BMO's answer has no new suggestions.", first: null });
  });

  it("leaves the earlier answer of the part in place when it gives nothing itself; its questions still come", () => {
    const w = new Kept();
    w.keep(file({ objects: [web, search] }));
    w.keep(file({ level: "c1", objects: [part("Bank", { type: "system", description: "Takes the money." })] }), { run: { level: "c1" } });
    const seen = w.bmo;
    const ids = w.ids("c2");
    const bytes = fs.readFileSync(bmoSuggestionsPath(w.dir));
    expect(seen!.suggestions.length).toBeGreaterThan(0);
    expect(ids).toContain("bmo:c2:object:search");
    const nothing = { stored: true, section: "c2", suggestions: 0, extras: 0 };
    expect(w.keep(file())).toMatchObject({ ...nothing, text: "This answer adds nothing new. BMO's earlier suggestions stay.", questionsAdded: 0, first: null });
    // Something dp has already, or could not place, is nothing either.
    expect(w.keep(file({ objects: [part("API", { codePaths: ["api"] })] }))).toMatchObject({ ...nothing, text: "This answer adds nothing new. BMO's earlier suggestions stay." });
    expect(w.keep(file({ questions: ["Who runs Search?"], assumptions: ["The web part is public."] }))).toMatchObject({
      ...nothing,
      text: "BMO made no new suggestions. Its earlier ones stay. It asks 2 questions.",
      questionsAdded: 2,
      first: { section: "bmo" },
    });
    expect(w.bmo).toEqual(seen);
    expect(w.ids("c2")).toEqual(ids);
    expect(fs.readFileSync(bmoSuggestionsPath(w.dir))).toEqual(bytes);
    // An answer with something in it takes the place of the last one, as before.
    expect(w.keep(file({ objects: [part("Mail")] }))).toMatchObject({ stored: true, extras: 1, text: "BMO found 1 more thing." });
    expect(w.ids("c2").filter((x) => x.startsWith("bmo:"))).toEqual(["bmo:c2:object:mail"]);
    expect(w.bmo!.suggestions).toEqual([]);
  });

  it("says which files an answer counts to a part when the earlier one stays, since nothing else shows them", () => {
    const w = new Kept();
    put(w.dir, { "main.ts": "export {};\n", "docs/list.ts": "export {};\n" });
    w.scan();
    const own = part("Scripts", { codePaths: ["."] });
    w.keep(file({ objects: [web, { ...api, codePaths: ["api", "docs"] }, own] }));
    w.say("c2:folder:.", "own", { name: "Scripts" });
    const seen = w.bmo;
    const more = w.keep(file({ objects: [part("Web", { codePaths: ["web"] }), { ...api, codePaths: ["api", "docs", "tools"] }, { ...own, codePaths: [".", "tools"] }] }));
    expect(more).toMatchObject({ text: "BMO made no new suggestions. Its earlier ones stay.", suggestions: 0, extras: 0 });
    // Not what the earlier one says already. A part goes by its name, and the top folder, which has none, by dp's words for it.
    expect((more as { warnings: FieldError[] }).warnings.map((x) => x.message)).toEqual([
      "BMO also counts these files to “api”: tools. That is not kept beside the earlier suggestions.",
      "BMO also counts these files to the top folder: tools. That is not kept beside the earlier suggestions.",
    ]);
    expect(w.bmo).toEqual(seen);
    const whole = w.keep(file({ objects: [part("Web", { codePaths: ["web"] }), { ...api, codePaths: ["api", "docs", "."] }] }));
    expect(whole).toMatchObject({ warnings: [{ message: "BMO also counts these files to “api”: the top folder. That is not kept beside the earlier suggestions." }] });
    const same = w.keep(file({ objects: [part("Web", { codePaths: ["web"] }), { ...api, codePaths: ["api", "docs"] }] }));
    expect(same).toMatchObject({ text: "This answer adds nothing new. BMO's earlier suggestions stay.", warnings: [] });
  });

  it("counts for the scan it was asked about when it adds nothing: the earlier answer is not called old any more, and keeps its time and who asked", () => {
    const w = new Kept();
    w.keep(file({ objects: [web] }));
    w.keep(file({ level: "c1", objects: [part("Bank", { type: "system", description: "Takes the money." })] }), { run: { level: "c1" } });
    const before = readKept(w.dir).runs;
    w.change({ "jobs/run.ts": "export {};\n" });
    expect(w.bmo!.runs.c2).toMatchObject({ old: true });
    expect(w.keep(file(), { run: { by: "Bob" } })).toMatchObject({ stored: true, text: "This answer adds nothing new. BMO's earlier suggestions stay." });
    expect(w.bmo!.runs).toEqual({ c1: expect.objectContaining({ old: true }) as unknown, c2: { ...seenOf(before.c2!), old: false } });
    expect(w.bmo!.notes.map((n) => n.section)).toEqual(["c1"]);
    expect(readKept(w.dir).runs).toEqual({ ...before, c2: { ...before.c2, scan: scanMark(w.dir) } });
  });

  it("an answer that adds nothing is no refusal when dp cannot write: what is there stays, and its questions still come", () => {
    const w = new Kept();
    w.keep(file({ objects: [web] }));
    const { runs } = readKept(w.dir);
    vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("no space"), { code: "ENOSPC" });
    });
    try {
      expect(w.keep(file({ questions: ["Who runs it?"] }))).toMatchObject({ stored: true, text: "BMO made no new suggestions. Its earlier ones stay. It asks 1 question.", questionsAdded: 1 });
    } finally {
      vi.restoreAllMocks();
    }
    expect(readKept(w.dir).runs).toEqual(runs);
  });

  it("is kept when the earlier one has nothing left to say, or none was for this part", () => {
    const w = new Kept();
    w.keep(file({ level: "c1", objects: [part("Bank", { type: "system", description: "Takes the money." })] }), { run: { level: "c1" } });
    expect(w.keep(file())).toMatchObject({ text: "BMO's answer has no new suggestions." });
    w.keep(file({ objects: [search] }));
    w.say("bmo:c2:object:search", "no");
    const { at: before } = readKept(w.dir).runs.c2!;
    vi.useFakeTimers({ now: Date.parse(before) + 1000, toFake: ["Date"] });
    try {
      expect(w.keep(file())).toMatchObject({ text: "BMO's answer has no new suggestions." });
    } finally {
      vi.useRealTimers();
    }
    expect(readKept(w.dir).runs.c2!.at > before).toBe(true);
  });

  it("starts in the part that was asked about, with a question that is still open", () => {
    const w = new Kept();
    w.say("about:purpose", "set", { purpose: "Sells tea." }).say("c2:web", "yes", { description: "Shows what there is." });
    const c1 = file({ level: "c1", objects: [part("Shop", { type: "system", description: "Sells tea online." }), part("Bank", { type: "system", external: true })] });
    const first = (made: BmoCardsMade) => (made.stored && made.first ? [made.first.section, w.section(made.first.section).pages.find((p) => p.id === made.first!.page)!.cards] : null);
    expect(first(w.keep(c1, { run: { level: "c1" } }))).toEqual(["c1", ["bmo:c1:object:bank"]]);
    expect(w.bmo!.suggestions.map((s) => s.card)).toEqual(["about:purpose"]);
    expect(first(w.keep(file({ objects: [web, { ...api, description: "Knows what tea costs." }] })))).toEqual(["c2", expect.arrayContaining(["c2:api"])]);
    expect(w.bmo!.suggestions.map((s) => s.card)).toEqual(expect.arrayContaining(["c2:api", "c2:web"]));
    // One that is answered when no other is left, and another part when this one has none.
    expect(first(w.keep(file({ objects: [web] })))).toEqual(["c2", expect.arrayContaining(["c2:web"])]);
    expect(first(w.keep(file({ level: "c1", objects: [part("Shop", { type: "system", description: "Sells tea online." })] }), { run: { level: "c1" } }))).toEqual(["about", ["about:purpose"]]);
  });

  it("opens the page of its questions when that is all it brought", () => {
    const w = new Kept();
    expect(w.keep(file({ questions: ["Who runs it?"] }))).toMatchObject({ first: { section: "bmo" } });
  });

  it("is not kept with a value this run sent as it is, or a text that looks like a secret; the person still sees it", () => {
    const w = new Kept();
    const answer = file({ objects: [{ ...web, description: "Uses tea-time-1234 to sign in." }], questions: ["Who runs it?"] });
    for (const made of [
      w.keep(answer, { sent: { values: ["tea-time-1234"], complete: true } }),
      w.keep(answer, { sent: { values: [], complete: false } }),
      w.keep(file({ objects: [{ ...web, description: "postgres://admin:hunter2hunter2@db.internal/shop" }] })),
    ])
      expect(made).toMatchObject({ stored: false, section: "c2", reason: NOT_KEPT, proposal: { objects: [{ name: "Web" }] } });
    expect(fs.existsSync(bmoSuggestionsPath(w.dir))).toBe(false);
    expect(new ChecklistStore(checklistPath(w.dir)).fromBmo()).toEqual([]);
  });

  it("leaves out what is closed without naming it, and what is gone with its name", () => {
    const w = new Kept();
    const { intake } = readIntake(w.dir);
    writeIntake(w.dir, { ...intake, mustNotOpen: [...intake.mustNotOpen, "api/keys/"] });
    const made = w.keep(
      file({
        objects: [
          {
            ...api,
            codePaths: ["api", "api/keys", "api/old"],
            evidence: [
              { kind: "file", path: "api/keys/list.ts", lines: [1, 1] },
              { kind: "file", path: "api/src/prices.ts", lines: [1, 1] },
            ],
          },
          part("Key ring", { codePaths: ["api/keys"], evidence: [{ kind: "file", path: "api/keys/list.ts" }] }),
        ],
      }),
    );
    expect(made).toMatchObject({ stored: true, extras: 0 });
    const said = (made as { warnings: FieldError[] }).warnings.map((x) => x.message).join("\n");
    expect(said).toContain("files or folders that dp may not open for BMO");
    expect(said).toContain("api/old");
    expect(said).not.toContain("api/keys");
    const text = fs.readFileSync(bmoSuggestionsPath(w.dir), "utf-8");
    expect(text).not.toMatch(/api\/keys|Key ring/);
    expect(w.stored.objects).toMatchObject([{ codePaths: ["api"], evidence: [{ path: "api/src/prices.ts" }] }]);
  });

  it("leaves out what the ignore list closes, dot files, keys and the project's own folder", () => {
    const w = new Kept();
    fs.writeFileSync(path.join(importDir(w.dir), "ignore.json"), JSON.stringify({ ignore: ["tools/"] }));
    put(w.dir, { ".hidden/a.ts": "x\n", "web/id_rsa": "x\n", "web/credentials/form.ts": "x\n" });
    const places = ["tools", "architecture", "architecture/import", ".hidden", "web/id_rsa", "web/src"];
    // A folder may be called so: only a file of that name is one that holds secrets.
    const made = w.keep(
      file({ objects: [{ ...web, codePaths: [...places, "web/credentials"], evidence: [...places, "tools/night.ts", "web/src/index.ts"].map((p) => ({ kind: "file", path: p }) as const) }] }),
    );
    expect(w.stored.objects[0]).toMatchObject({ codePaths: ["web/src", "web/credentials"] });
    expect(w.stored.objects[0]!.evidence).toEqual([
      { kind: "file", path: "web/src" },
      { kind: "file", path: "web/src/index.ts" },
    ]);
    expect((made as { warnings: FieldError[] }).warnings.map((x) => x.message)).toEqual([
      "The answer names 6 files or folders that dp may not open for BMO. dp leaves out those, and what stands only there.",
    ]);
  });

  it("keeps only key code that dp finds", () => {
    const w = new Kept();
    const keyCode = [
      { path: "api/src/prices.ts", name: "price" },
      { path: "api/src/prices.ts", name: "discount" },
      { path: "api/src/gone.ts", name: "gone" },
    ];
    const made = w.keep(file({ objects: [{ ...api, keyCode }] }));
    expect(w.stored.objects[0]!.keyCode).toEqual([{ path: "api/src/prices.ts", name: "price" }]);
    const messages = (made as { warnings: FieldError[] }).warnings.map((x) => x.message);
    expect(messages).toHaveLength(2);
    expect(messages.join("\n")).toMatch(/api\/src\/gone\.ts/);
    // Not that it is not there "any more": nothing says that it ever was.
    expect(messages).toContain('Left out of the key code: api/src/prices.ts: discount. dp did not find "discount" in the file.');
  });

  it("is not kept when dp cannot tell what is closed, or the file cannot be written", () => {
    const w = new Kept();
    fs.symlinkSync(path.join(tmpDir(), "x.json"), bmoSuggestionsPath(w.dir));
    expect(w.keep(file({ objects: [web], questions: ["Who?"] }))).toMatchObject({ stored: false, reason: expect.stringContaining("leads out of the project") as unknown });
    fs.rmSync(bmoSuggestionsPath(w.dir));
    fs.writeFileSync(path.join(importDir(w.dir), "intake.json"), "{ not json");
    expect(w.keep(file({ objects: [web], questions: ["Who?"] }))).toMatchObject({ stored: false, reason: expect.stringContaining("dp cannot tell which files are closed") as unknown });
    expect(fs.existsSync(bmoSuggestionsPath(w.dir))).toBe(false);
    expect(new ChecklistStore(checklistPath(w.dir)).fromBmo()).toEqual([]);
  });

  it("is kept when its questions find no place on the checklist, and says so", () => {
    const w = new Kept();
    fs.mkdirSync(path.join(w.dir, "architecture"), { recursive: true });
    fs.rmSync(path.join(w.dir, "architecture", "checklist"), { recursive: true, force: true });
    fs.writeFileSync(path.join(w.dir, "architecture", "checklist.json"), "{ not json"); // of an earlier dp, damaged: every write is refused
    const made = w.keep(file({ objects: [web], questions: ["Who?"] }));
    expect(made).toMatchObject({ stored: true, suggestions: 1, questionsAdded: 0 });
    expect((made as { warnings: FieldError[] }).warnings).toMatchObject([{ pointer: "/questions", message: expect.stringMatching(/^BMO's questions are not on the checklist: /) as unknown }]);
  });
});

// ---------------------------------------------------------------- on the page

describe("the page with BMO's answers", () => {
  const answer = file({ objects: [web, api, search], relationships: [rel("web", "search", "Looks up tea in")] });

  it("has nothing of BMO, not even a key, while there is nothing, and the same bytes of dp's with it", () => {
    const w = new Kept();
    const before = interviewResponse(loadInterview(w.main, w.drafts));
    expect("bmo" in before).toBe(false);
    w.keep(answer);
    const l = loadInterview(w.main, w.drafts);
    const after = interviewResponse(l);
    expect(Object.keys(after).at(-1)).toBe("bmo");
    expect(after.bmo).toMatchObject({ suggestions: [{ card: "c2:web", field: "description" }], also: [], notes: [], runs: { c2: { by: "Ann", old: false } } });
    const mine = (r: typeof before) =>
      r.sections!.map((s) => ({ ...s, cards: s.cards.filter((c) => !c.id.startsWith("bmo:")), pages: s.pages.filter((p) => !p.cards.some((c) => c.startsWith("bmo:"))) }));
    const cards = (r: typeof before) => mine(r).map((s) => JSON.stringify([s.id, s.cards, s.lists, s.pages]));
    expect(cards(after)).toEqual(cards(before));
    // Asked for dp's own only, as for the files of a card.
    const plain = loadInterview(w.main, w.drafts, { bmo: false });
    expect(JSON.stringify(interviewResponse(plain))).toBe(JSON.stringify(before));
  });

  it("shows what only BMO found as cards nobody approved; an answer to one stands without the file, and builds", () => {
    const w = new Kept();
    w.keep(answer);
    const id = "bmo:c2:object:search";
    const line = "bmo:c2:line:web>search";
    expect(w.ids("c2").slice(-2)).toEqual([id, line]);
    expect(w.card(id)).toMatchObject({ state: "open", backed: false });
    expect(w.file.answers[id]).toBeUndefined();
    w.say("c2:web", "yes").say("c2:api", "yes").say(id, "yes", { name: "Search", description: "Finds tea." }).say(line, "yes", { label: "Looks up tea in" });
    fs.rmSync(bmoSuggestionsPath(w.dir));
    expect(w.bmo).toMatchObject({ suggestions: [], runs: {} });
    expect(w.card(id).state).toBe("answered");
    const r = w.build("c2");
    w.apply(r.draftId);
    expect(w.names()).toContain("Search");
    expect(w.lines()).toContain("web -> Search: Looks up tea in");
    // And the next answer about it is about something the model has.
    w.keep(answer);
    expect(w.ids("c2").filter((x) => x.startsWith("bmo:") && w.card(x).state === "open")).toEqual([]);
  });

  it("does not show again what a person said no to, whatever BMO says next", () => {
    const w = new Kept();
    w.keep(answer);
    w.say("bmo:c2:object:search", "no");
    expect(w.keep(answer)).toMatchObject({ extras: 0 });
    expect(w.section("c2").cards.filter((c) => c.id.startsWith("bmo:") && c.state === "open")).toEqual([]);
  });

  it("marks a value a person took from BMO", () => {
    const w = new Kept();
    w.keep(answer);
    w.say("c2:web", "yes", { description: "Shows the tea list." }).say("c2:api", "yes", { description: "Has the prices." });
    expect(w.answer("c2:web")!.taken).toMatchObject({ description: "bmo" });
    expect(Object.values(w.answer("c2:api")!.taken ?? {})).not.toContain("bmo");
  });

  it("says when BMO answered before the last scan", () => {
    const w = new Kept();
    w.keep(answer);
    expect(scanMark(w.dir)).toBe(
      crypto
        .createHash("sha1")
        .update(fs.readFileSync(evidencePath(w.dir)))
        .digest("hex"),
    );
    w.scan();
    expect(w.bmo).toMatchObject({ notes: [], runs: { c2: { old: false } } }); // the same code, so the same bytes
    w.change({ "jobs/run.ts": "export {};\n" });
    expect(w.bmo).toMatchObject({ notes: [{ section: "c2", text: "BMO's answer is older than the last scan. Ask again if the code has changed." }], runs: { c2: { old: true } } });
  });

  it("takes a path a person closes off the page at once, before a new scan", () => {
    const w = new Kept();
    w.keep(answer);
    expect(w.ids("c2")).toContain("bmo:c2:object:search");
    const { intake } = readIntake(w.dir);
    writeIntake(w.dir, { ...intake, mustNotOpen: [...intake.mustNotOpen, "tools/"] });
    expect(w.ids("c2").filter((x) => x.startsWith("bmo:"))).toEqual([]);
    expect(JSON.stringify(w.bmo)).not.toMatch(/tools|Search/);
  });

  it("offers no key code whose file is gone since, which dp would not save", () => {
    const w = new Kept();
    w.change({ "api/src/orders/take.ts": "export {};\n", "api/src/prices/list.ts": "export {};\n", "api/src/prices/sale.ts": "export {};\n" });
    w.say("c2:api", "yes").bring("c2");
    const keyCode = [{ path: "api/src/prices/list.ts" }, { path: "api/src/prices/sale.ts" }];
    const prices = part("Prices", { type: "component", parent: "api", codePaths: ["api/src/prices"], keyCode });
    w.keep(file({ level: "c3", objects: [prices] }), { run: { level: "c3", container: "api" } });
    const code = (): unknown => w.bmo!.suggestions.find((s) => s.field === "code");
    expect(code()).toMatchObject({ card: "c3:api/src/prices~files", value: keyCode });
    fs.renameSync(path.join(w.dir, "api/src/prices/list.ts"), path.join(w.dir, "api/src/prices/index.ts"));
    w.scan();
    expect(code()).toMatchObject({ card: "c3:api/src/prices~files", value: [{ path: "api/src/prices/sale.ts" }] });
    fs.rmSync(path.join(w.dir, "api/src/prices/sale.ts"));
    expect(code()).toBeUndefined();
  });

  it("goes on offering key code while there is no code folder to look for its files in", () => {
    const w = new Kept();
    w.change({ "api/src/orders/take.ts": "export {};\n", "api/src/prices/list.ts": "export {};\n", "api/src/prices/sale.ts": "export {};\n" });
    w.say("c2:api", "yes").bring("c2");
    const inApi = { level: "c3", container: "api" };
    const prices = part("Prices", { type: "component", parent: "api", codePaths: ["api/src/prices"] });
    const keyCode = [{ path: "api/src/prices/list.ts" }];
    w.keep(file({ level: "c3", objects: [{ ...prices, keyCode }] }), { run: inApi });
    const gone = path.join(tmpDir(), "code");
    for (const place of [
      { codeRoot: null, codeOff: "Nobody has confirmed this folder." },
      { codeRoot: gone, codeReal: gone },
    ]) {
      const main = new Project(w.dir, place);
      const drafts = new Drafts(main);
      const code = (): unknown => loadInterview(main, drafts).bmo!.suggestions.find((s) => s.field === "code");
      expect(code()).toMatchObject({ card: "c3:api/src/prices~files", value: keyCode });
      // Nor does an answer that adds nothing take the place of the one with these files.
      const next = keepForCards({ project: main, drafts, disk: diskCodeOf(main) }, { ...ASKED, ...inApi }, file({ level: "c3", objects: [prices] }), [], NOTHING_SENT);
      expect(next).toMatchObject({ text: "This answer adds nothing new. BMO's earlier suggestions stay." });
      expect(code()).toMatchObject({ value: keyCode });
    }
  });

  it("an answer with only such key code has nothing left to say, so one that adds nothing takes its place", () => {
    const w = new Kept();
    w.change({ "api/src/orders/take.ts": "export {};\n", "api/src/prices/list.ts": "export {};\n", "api/src/prices/sale.ts": "export {};\n" });
    w.say("c2:api", "yes").bring("c2");
    const inApi = { run: { level: "c3", container: "api" } };
    const prices = part("Prices", { type: "component", parent: "api", codePaths: ["api/src/prices"] });
    w.keep(file({ level: "c3", objects: [{ ...prices, keyCode: [{ path: "api/src/prices/list.ts" }] }] }), inApi);
    expect(w.keep(file({ level: "c3", objects: [prices] }), inApi)).toMatchObject({ text: "This answer adds nothing new. BMO's earlier suggestions stay." });
    fs.rmSync(path.join(w.dir, "api/src/prices/list.ts"));
    expect(w.keep(file({ level: "c3", objects: [prices] }), inApi)).toMatchObject({ text: "BMO's answer has no new suggestions." });
    expect(w.stored.objects[0]!.keyCode).toBeUndefined();
  });

  it("says that a file cannot be read, and goes on without it", () => {
    const w = new Kept();
    const before = w.section("c2");
    put(w.dir, { "architecture/import/bmo-suggestions.json": '{"schemaVersion":1,"runs":{}}' }); // came with the repository
    expect(w.bmo).toEqual({ suggestions: [], also: [], runs: {}, notes: [{ section: "", text: CANNOT_READ }] });
    expect(w.section("c2")).toEqual(before);
    expect(fs.existsSync(keyFile())).toBe(false);
  });

  it("follows the main model: what is there by now is no suggestion", () => {
    const w = new Kept();
    w.keep(file({ objects: [part("Archive", { description: "Keeps old orders." })] }));
    expect(w.bmo!.suggestions).toMatchObject([{ card: "el:archive~about", field: "description", value: "Keeps old orders." }]);
    const archive = w.element("Archive").id;
    w.edit((ws, sidecar) => void updateElement(ws, sidecar, archive, { description: "Has all old orders." }));
    expect(w.bmo!.suggestions).toEqual([]);
  });

  it("does not write anything on a look", () => {
    const w = new Kept();
    w.keep(answer);
    const all = () => [bmoSuggestionsPath(w.dir), interviewPath(w.dir), keyFile()].map((p) => fs.statSync(p).mtimeMs);
    const before = all();
    void w.bmo;
    expect(all()).toEqual(before);
  });
});
