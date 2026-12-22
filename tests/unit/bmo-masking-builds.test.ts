/** Wave 25a code review: one masking state per build (the same plan built twice gives the same prompt), every place a value goes out unmasked is listed, handoff files are 0600, and the handoff Test never fails with 500. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { testHandoffRoute } from "../../src/assistant/handoffBackend.js";
import { PROMPT_VERSION } from "../../src/assistant/prompts.js";
import { runsDir } from "../../src/assistant/providerBackend.js";
import { destinationOf, planHashOf, planTask, previewOf, runBmo, type BmoEnv, type Selectors } from "../../src/assistant/runTask.js";
import { readSettings } from "../../src/assistant/settings.js";
import { preview } from "../../src/assistant/tasks.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { client, demoDir, ok } from "./helpers.js";

const VALUE = "hunter22a";
const A = "sign-in-controller";
const B = "accounts-summary-controller";
const ASK = { task: "ask", text: "How does sign in work?", refs: [A, B] };
const ANSWER = citedAnswer([{ text: "The Sign In Controller signs users in.", cites: [{ kind: "model", ref: A }] }]);
const bmoDir = (dir: string) => path.join(dir, "architecture", "import", "handoff", "bmo");
const count = (s: string, v: string) => s.split(v).length - 1;
const runLog = (dir: string): string => {
  const d = runsDir(path.join(dir, ".dp"));
  return fs.existsSync(d)
    ? fs
        .readdirSync(d)
        .map((f) => fs.readFileSync(path.join(d, f), "utf-8"))
        .join("\n")
    : "";
};

/** A demo project where the notes of A and B both hold `password: hunter22a`, and `notSecret` is the project's list. */
async function twoNotes(notSecret: unknown[] = []): Promise<string> {
  const dir = demoDir();
  const c = client(dir);
  await ok(c.patch(`/api/elements/${A}`, { notes: `Ops note A\npassword: ${VALUE}` }));
  await ok(c.patch(`/api/elements/${B}`, { notes: `Ops note B\npassword: ${VALUE}` }));
  if (notSecret.length) await ok(c.put("/api/bmo/not-secret", { entries: notSecret }));
  return dir;
}
const envOf = (dir: string): BmoEnv => {
  const project = new Project(dir);
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: disk } };
};
/** The note items of a preview's lists. */
const notes = (xs: { file: string }[]) => xs.filter((x) => x.file.startsWith("note:")).map((x) => x.file);

/** Each place the value goes out unmasked is listed (sent as it is, or not a secret); each masked place is listed as masked. */
function expectListed(pv: any): void {
  const out = [...notes(pv.sentAsIs), ...notes(pv.notMasked)];
  expect(new Set(out).size).toBe(out.length);
  expect(out.length, JSON.stringify({ sentAsIs: pv.sentAsIs, notMasked: pv.notMasked })).toBe(count(pv.user, VALUE));
  expect(out.length + notes(pv.masked).length).toBe(2);
}

describe("every place a value goes out unmasked is listed", () => {
  for (const b of [A, B]) {
    it(`not a secret at note:${b}: the other note holding the same value is listed too`, async () => {
      const dir = await twoNotes([{ path: `note:${b}`, key: "password" }]);
      const c = client(dir, { bmoBackend: fakeBackend({ ask: ANSWER }) });
      const pv = await ok(c.post("/api/bmo/preview", ASK));
      expect(count(pv.user, VALUE)).toBeGreaterThan(0);
      expectListed(pv);
      expect(notes(pv.notMasked)).toContain(`note:${b}`);
      const run = await c.post("/api/bmo/run", { ...ASK, hash: pv.hash });
      expect(run.status, run.text).toBe(200);
      const log = runLog(dir);
      for (const f of [...notes(pv.notMasked), ...notes(pv.sentAsIs)]) expect(log).toContain(f);
      expect(log).not.toContain(VALUE);
    });
  }

  it("ticking both places sends both, lists both, and the run log names both", async () => {
    const dir = await twoNotes();
    const c = client(dir, { bmoBackend: fakeBackend({ ask: ANSWER }) });
    const base = await ok(c.post("/api/bmo/preview", ASK));
    const items = base.masked.filter((m: any) => m.file.startsWith("note:"));
    expect(items.map((m: any) => m.file).sort()).toEqual([`note:${B}`, `note:${A}`].sort());
    const both = { ...ASK, sendAsIs: items.map((m: any) => ({ file: m.file, line: m.line, key: m.key })) };
    const pv = await ok(c.post("/api/bmo/preview", both));
    expect(notes(pv.sentAsIs).sort()).toEqual([`note:${A}`, `note:${B}`].sort());
    expect(count(pv.user, VALUE)).toBe(2);
    expectListed(pv);
    const run = await c.post("/api/bmo/run", { ...both, hash: pv.hash });
    expect(run.status, run.text).toBe(200);
    const log = runLog(dir);
    expect(log).toContain(`note:${A}`);
    expect(log).toContain(`note:${B}`);
    expect(log).not.toContain(VALUE);
  });
});

describe("the same plan built twice gives the same prompt", () => {
  for (const b of [A, B]) {
    it(`not a secret at note:${b}: preview, rebuild and a direct run (the CLI's path) send the bytes previewed`, async () => {
      const dir = await twoNotes([{ path: `note:${b}`, key: "password" }]);
      const env = envOf(dir);
      const settings = readSettings(dir);
      const backend = fakeBackend({ ask: ANSWER });
      const dest = destinationOf(settings, backend);
      const plan = planTask(env, ASK as Selectors);
      const pv = previewOf(plan, settings, dest);
      expect(plan.pack!.info.hash).toBe(pv.pack.hash);
      const again = previewOf(plan, settings, dest);
      expect(again.user).toBe(pv.user);
      expect({ m: again.masked, s: again.sentAsIs, n: again.notMasked }).toEqual({ m: pv.masked, s: pv.sentAsIs, n: pv.notMasked });
      expectListed(pv);
      await runBmo({ env, settings, backend, dest, dpDir: path.join(dir, ".dp"), who: null }, plan, pv.hash);
      expect(backend.calls[0]!.user).toBe(pv.user);
    });
  }

  it("an import task (no pack in the plan): the preview and the run in one process are one prompt, no stale preview", async () => {
    const dir = demoDir();
    const env = envOf(dir);
    const settings = readSettings(dir);
    const text = `The Ledger Service writes to the database.\npassword: ${VALUE}\npassword: ${VALUE}\n`;
    const sel0 = { task: "describe-to-model", text };
    const first = previewOf(planTask(env, sel0 as Selectors), settings, destinationOf(settings, fakeBackend({})));
    const items = first.masked.filter((m) => m.key === "password");
    expect(items).toHaveLength(2);
    const last = items.sort((x, y) => y.line - x.line)[0]!;
    const sel = { ...sel0, sendAsIs: [{ file: last.file, line: last.line, key: "password" }] } as Selectors;
    const plan = planTask(env, sel);
    const backend = fakeBackend({ "describe-to-model": JSON.stringify({ schemaVersion: 1, level: "all", objects: [], relationships: [] }) });
    const dest = destinationOf(settings, backend);
    const pv = previewOf(plan, settings, dest);
    const rebuilt = preview(plan.task, plan.inputs, plan.context);
    expect(rebuilt.user).toBe(pv.user);
    expect(planHashOf(plan, rebuilt.hash, dest)).toBe(pv.hash);
    expect(count(pv.user, VALUE)).toBe(1);
    expect(pv.sentAsIs.map((m) => m.line)).toEqual([last.line]);
    await runBmo({ env, settings, backend, dest, dpDir: path.join(dir, ".dp"), who: null }, plan, pv.hash).catch((e) => {
      expect(e?.constructor?.name).not.toBe("StalePreview");
    });
    expect(backend.calls[0]!.user).toBe(pv.user);
  });

  for (const b of [A, B]) {
    it(`not a secret at note:${b}: handoff preview, write and read-back are one prompt`, async () => {
      const dir = await twoNotes([{ path: `note:${b}`, key: "password" }]);
      const c = client(dir);
      const pv = await ok(c.post("/api/bmo/preview", { ...ASK, route: "handoff" }));
      expectListed(pv);
      const offer = await ok(c.post("/api/bmo/handoff", { ...ASK, hash: pv.hash }));
      const prompt = fs.readFileSync(path.join(bmoDir(dir), "prompt.md"), "utf-8");
      expect(prompt).toBe(offer.prompt);
      expect(prompt).toContain(pv.user.trimEnd());
      fs.writeFileSync(path.join(bmoDir(dir), "result.json"), ANSWER);
      const r = await c.post("/api/bmo/handoff/result", ASK);
      expect(r.status, r.text).toBe(200);
    });
  }

  it("the CLI's handoff writes the prompt it shows", async () => {
    const dir = await twoNotes([{ path: `note:${B}`, key: "password" }]);
    const tsx = path.resolve("node_modules", ".bin", "tsx");
    const r = await new Promise<{ status: number | null; stderr: string }>((resolve) => {
      const child = spawn(tsx, ["src/cli.ts", "bmo", "run", "ask", dir, "--question", ASK.text, "--element", A, "--relationship", B, "--show-prompt", "--yes-send"]);
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.stdout.resume();
      child.on("close", (status) => resolve({ status, stderr }));
    });
    expect(r.status, r.stderr).toBe(0);
    const user = r.stderr.split("\n--- user ---\n")[1]!.split("\n--- end ---")[0]!;
    const prompt = fs.readFileSync(path.join(bmoDir(dir), "prompt.md"), "utf-8");
    expect(prompt).toContain(user.trimEnd());
  }, 30_000);
});

describe("BMO's handoff files", () => {
  it("are written with mode 0600", async () => {
    const dir = await twoNotes([{ path: `note:${B}`, key: "password" }]);
    const c = client(dir);
    const pv = await ok(c.post("/api/bmo/preview", { ...ASK, route: "handoff" }));
    const offer = await ok(c.post("/api/bmo/handoff", { ...ASK, hash: pv.hash }));
    for (const f of offer.files as string[]) expect(fs.statSync(path.join(bmoDir(dir), f)).mode & 0o777, f).toBe(0o600);
  });
});

describe("the handoff Test", () => {
  it("answers plainly (no throw, so no 500) when result.json or the manifest goes away while it looks", () => {
    const dir = demoDir();
    const folder = bmoDir(dir);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "handoff.json"), JSON.stringify({ task: "ask", promptVersion: PROMPT_VERSION, output: "text", hash: "x", files: [] }));
    fs.writeFileSync(path.join(folder, "result.json"), ANSWER);
    for (const gone of ["result.json", "handoff.json"]) {
      const real = fs.statSync;
      const spy = vi.spyOn(fs, "statSync").mockImplementation(((p: fs.PathLike, o?: fs.StatSyncOptions) => {
        if (String(p).endsWith(gone)) throw Object.assign(new Error(`ENOENT: no such file, stat ${String(p)}`), { code: "ENOENT" });
        return real(p, o);
      }) as typeof fs.statSync);
      try {
        const r = testHandoffRoute(dir);
        expect(["works", "refused", "unreachable"]).toContain(r.result);
        expect(r.reason).not.toMatch(/ENOENT/);
      } finally {
        spy.mockRestore();
      }
    }
  });
});

describe("a file that is cut in the middle of an object named like a secret (OQ-COD-2)", () => {
  it("keeps the names of a file of data as they are, also when it stands in the prompt line by line", async () => {
    const dir = demoDir();
    const folder = path.join(dir, "sample_code", "tables");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "a.json"), '[\n  { "name": "credentials", "kind": "table" },\n  { "name": "orders", "kind": "table" }\n]\n');
    fs.writeFileSync(path.join(folder, "b.json"), `[\n  { "name": "credentials", "kind": "table" },\n  "${VALUE}"\n]\n`);
    const c = client(dir);
    await ok(c.patch(`/api/elements/${A}`, { codePaths: ["sample_code/tables"] }));
    const pv = await ok(c.post("/api/bmo/preview", { ...ASK, refs: [A], route: "handoff" }));
    expect(pv.user).toContain('2:   { "name": "credentials", "kind": "table" },');
    // A list with a value nobody can place: the text counts as one that may hold a secret, and says so.
    expect(pv.user).toContain('2:   { "name": "credentials", "•••": "table" },');
    expect(pv.masked).toEqual([expect.objectContaining({ file: "sample_code/tables/b.json", line: 2, key: "credentials" })]);
  });
  it("does not refuse the run: the next file is not read as part of it", async () => {
    const dir = demoDir();
    const folder = path.join(dir, "sample_code", "tokens");
    fs.mkdirSync(folder, { recursive: true });
    const rows = Array.from({ length: 3000 }, (_, i) => `    { "id": "c${i}", "hex": "#a${i}" }`).join(",\n");
    fs.writeFileSync(path.join(folder, "a.json"), `{\n  "name": "design-tokens",\n  "values": [\n${rows}\n  ]\n}\n`);
    fs.writeFileSync(path.join(folder, "b.ts"), 'import { x } from "./other";\nexport const y = x("plain");\n');
    fs.writeFileSync(path.join(folder, "c.json"), `{ "name": "DB_PASSWORD", "type": "string", "value": "${VALUE}" }\n`);
    const c = client(dir);
    await ok(c.patch(`/api/elements/${A}`, { codePaths: ["sample_code/tokens"] }));
    const pv = await ok(c.post("/api/bmo/preview", { ...ASK, refs: [A], route: "handoff" }));
    expect(pv.user).toContain("sample_code/tokens/a.json (first ");
    expect(pv.user).toContain('from "./other"');
    expect(pv.user).toContain('{ "name": "DB_PASSWORD", "type": "string", "value": "•••" }');
    expect(pv.masked).toContainEqual(expect.objectContaining({ file: "sample_code/tokens/c.json", line: 1, key: "DB_PASSWORD" }));
  });
});
