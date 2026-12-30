/** What a person is told when the app makes no export (Wave 38b): each sentence for each reason, with no folder of this computer, no option of a command and no name of an account in it; what went wrong stands in dp's log only, without control characters; and each wrong field of the two requests. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { attachmentsPath, MAX_FILE_BYTES } from "../../src/core/attachments.js";
import type { ChildCall, ChildOutcome } from "../../src/core/childRun.js";
import { Project } from "../../src/core/project.js";
import { acceptedPath, presetRoles, rolesPath, saveRoles, serializeRoles } from "../../src/core/roles.js";
import { singleFileHtml } from "../../src/export/singleFile.js";
import { gitCommit, runExport, smallProject } from "./exportFixture.js";
import { detailOf, made, ownTmp, served, sha256 } from "./exportPageFixture.js";
import { ok, type Client } from "./helpers.js";
import { GUEST } from "./mcpFixture.js";
import { byHand } from "./visibleFixture.js";

/** `before`: done just before the process starts, when dp has looked at the project already (the first is 1). `instead`: an answer in place of the process. */
const run = vi.hoisted(() => ({ times: 0, before: null as null | ((time: number) => void), instead: null as null | ChildOutcome }));
vi.mock("../../src/core/childRun.js", async (original) => {
  const real = await original<typeof import("../../src/core/childRun.js")>();
  const runChild = (call: ChildCall): Promise<ChildOutcome> => {
    run.before?.(++run.times);
    return run.instead ? Promise.resolve(run.instead) : real.runChild(call);
  };
  return { ...real, runChild };
});

let tmp: ReturnType<typeof ownTmp>;
let log: MockInstance<typeof console.error>;
beforeEach(() => {
  Object.assign(run, { times: 0, before: null, instead: null });
  tmp = ownTmp();
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const logged = (): string => log.mock.calls.map((args) => args.map(String).join(" ")).join("\n");

/** No export is made of `ask`: the person is told `detail` and nothing else, and the log says `inLog`, or nothing at all. */
async function told(dir: string, ask: object, status: number, detail: string, inLog: RegExp | null, c: Client = served(dir)): Promise<void> {
  log.mockClear();
  const r = await c.post("/api/export", ask);
  expect([r.status, r.json()]).toEqual([status, { detail }]);
  for (const place of [dir, fs.realpathSync(dir), path.basename(dir), tmp.dir, os.homedir(), "/private/", "dp-export-page", "--"]) expect(detail).not.toContain(place);
  expect(detail).not.toMatch(new RegExp(`\\b${os.userInfo().username}\\b`));
  expect(tmp.left()).toEqual([]);
  if (inLog === null) expect(logged()).toBe("");
  else {
    expect(log).toHaveBeenCalledTimes(1);
    expect(logged()).toMatch(inLog);
    // A line feed stands between the lines of a stack; nothing else in it acts on a terminal.
    // eslint-disable-next-line no-control-regex
    expect(logged()).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e]/);
  }
}

const answered = (answer: unknown): ChildOutcome => ({ ok: true, stdout: Buffer.from(JSON.stringify(answer)), stderr: Buffer.alloc(0) });
const nothing = { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
const hiding = [...presetRoles(), GUEST];
const VERSION = "dp cannot read this version from git. Choose another one.";
const ROLES_BROKEN = "The roles of this project cannot be read, so dp cannot tell what each role cannot see. The log of dp says what is wrong.";
const ROLE_NEEDED = "Some role of this project, now or in the version you chose, cannot see everything. Choose the role that this export is for.";

describe("why there is no export, in dp's words", () => {
  it("the roles: one has to be named, is not there, or it is not settled what they cannot see", async () => {
    const { dir } = await smallProject();
    await told(dir, { role: "nobody" }, 422, "This project has no such role. Choose another one.", null);
    saveRoles(dir, hiding, null);
    await told(dir, {}, 422, ROLE_NEEDED, null);
    await told(dir, { role: "  " }, 422, ROLE_NEEDED, null);
    fs.writeFileSync(rolesPath(dir), serializeRoles([...presetRoles(), { ...GUEST, cannotSee: ["Access: Open"] }]));
    await told(
      dir,
      { role: GUEST.id },
      422,
      "The roles of this project have a change that nobody accepted on this computer yet (architecture/roles.json), so it is not settled what each role cannot see. Someone who manages the roles accepts it on the Roles tab of People and permissions.",
      null,
    );
    fs.writeFileSync(rolesPath(dir), "{");
    await told(dir, { role: GUEST.id }, 422, ROLES_BROKEN, /\(roles-broken\): architecture\/roles\.json is not valid/);
    expect(run.times).toBe(0); // all of this is known before anything is started
  });

  it("the roles in a commit: one that could not see everything then, or a file that cannot be read", async () => {
    const { dir } = await smallProject();
    saveRoles(dir, hiding, null);
    const hid = gitCommit(dir, "With a list", "2026-11-05T10:00:00Z");
    fs.writeFileSync(rolesPath(dir), "{");
    const broken = gitCommit(dir, "Broken", "2026-11-06T10:00:00Z");
    fs.rmSync(rolesPath(dir));
    fs.rmSync(acceptedPath(dir));
    await told(dir, { version: `ref:${hid}` }, 422, ROLE_NEEDED, null);
    await told(
      dir,
      { version: `ref:${broken}` },
      422,
      "The roles in this version cannot be read, so dp cannot tell whether one of them could not see everything. Choose the role that this export is for.",
      /\(commit-roles-broken\)/,
    );
    // With a role both can be made.
    for (const version of [`ref:${hid}`, `ref:${broken}`]) await made(served(dir), { version, role: "architect" });
  });

  it("the version: no repository, no such commit, no ref at all, control characters in it, and one that holds no model that can be read", async () => {
    const { dir } = await smallProject();
    await told(dir, { version: "ref:HEAD" }, 422, VERSION, /\(version\): The project is not in a git repository/);
    const file = path.join(dir, "architecture", "workspace.json");
    const good = fs.readFileSync(file, "utf-8");
    fs.writeFileSync(file, "{ not a model");
    const broken = gitCommit(dir, "Broken", "2026-11-05T10:00:00Z");
    fs.writeFileSync(file, good);
    gitCommit(dir, "Good", "2026-11-06T10:00:00Z");
    await told(dir, { version: "ref:nowhere" }, 422, VERSION, /\(version\): No git commit "nowhere"\./);
    await told(dir, { version: "ref:--output=x" }, 422, VERSION, /\(version\): ".*" is not a valid git ref/);
    await told(dir, { version: "ref:a\u001b[31m\u202eb\rc" }, 422, VERSION, /\(version\): "a \[31m b c" is not a valid git ref/);
    await told(dir, { version: `ref:${broken}` }, 422, VERSION, /\(version\): Error: The model in commit [0-9a-f]{7} cannot be read: it is not valid JSON/);
  });

  it("the main model breaks while the export is made: what a role cannot see is not known, or there is nothing to read", async () => {
    const { dir } = await smallProject();
    saveRoles(dir, hiding, null);
    const commit = gitCommit(dir, "One", "2026-11-05T10:00:00Z");
    const file = path.join(dir, "architecture", "workspace.json");
    const good = fs.readFileSync(file, "utf-8");
    // Once, in the first try: the second finds it as it is then.
    run.before = (time) => time === 1 && fs.writeFileSync(file, "{ not a model");
    await told(
      dir,
      { version: `ref:${commit}`, role: GUEST.id },
      422,
      "What a role cannot see is worked out from the main model as it is now, and dp cannot read that. The log of dp says what is wrong.",
      /\(main-unreadable\): .*Guest/s,
    );
    expect(run.times).toBe(2);
    fs.writeFileSync(file, good);
    run.times = 0;
    await told(dir, { role: "architect" }, 422, "dp cannot read the model, because one of its files is not valid. The log of dp says which one.", /\(model-broken\): .*workspace\.json/s);
    fs.writeFileSync(file, good);
    Object.assign(run, { times: 0, before: (time: number) => time === 1 && fs.rmSync(file) });
    await told(dir, { role: "architect" }, 422, "This version has no model, so there is nothing to export.", null);
  });

  it("two objects with one ID, for a role that cannot see everything", async () => {
    const { dir, ids } = await smallProject();
    saveRoles(dir, hiding, null);
    byHand(new Project(dir), (ws) => {
      const [shop] = ws.model.softwareSystems;
      shop.containers.push({ ...shop.containers.find((c: { id: string }) => c.id === ids.db), name: "Another" });
    });
    await told(dir, { role: GUEST.id }, 422, "Two objects of the model share an ID, so dp cannot tell what a role does not see. `dp check` names them.", /\(same-id\)/);
  });

  it("too much: attached files over the limit, a page over it, and a full disk", async () => {
    const { dir, c, ids } = await smallProject();
    const store = attachmentsPath(dir);
    fs.mkdirSync(store);
    // Sparse files, 21 of 10 MB.
    const hashes = Array.from({ length: 21 }, (_, i) => sha256(Buffer.from(`file ${i}`)));
    for (const hash of hashes) {
      fs.writeFileSync(path.join(store, `${hash}.txt`), "");
      fs.truncateSync(path.join(store, `${hash}.txt`), MAX_FILE_BYTES);
    }
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: hashes.map((h) => `[a](attachment:${h})`).join("\n") }));
    await told(dir, { with: ["attachments"] }, 422, "The attached files are too large together: an export holds at most 200.0 MB of them. Make it without them, or attach less.", null);

    run.instead = answered({ ok: false, why: "page-too-large", detail: "--single-file" });
    await told(dir, {}, 422, "This export is too large for one file, which holds at most 100.0 MB. Leave something out, or make a folder of it with `dp export html`.", null);
    const FULL = "There is not enough room on the disk of this computer to make the export.";
    run.instead = answered({ ok: false, why: "no-room", detail: `ENOSPC: ${dir}` });
    await told(dir, {}, 507, FULL, /\(no-room\): ENOSPC/);
    // dp itself cannot make the folder.
    const mkdtemp = vi.spyOn(fs, "mkdtempSync").mockImplementation(() => {
      throw Object.assign(new Error(`EDQUOT: ${tmp.dir}`), { code: "EDQUOT" });
    });
    await told(dir, {}, 507, FULL, /\(no-room\): EDQUOT/);
    mkdtemp.mockRestore();
  });

  it("a page over the limit is refused with the reason that the app has a sentence for", async () => {
    const { files } = await runExport((await smallProject()).dir);
    // The same 33 MB under three names, so that they are in memory once.
    const big = Buffer.concat([Buffer.from('window.__DP_EXPORT__.answers["/attachments/x"] = "'), Buffer.alloc(33 * 1024 * 1024, 0x61), Buffer.from('";\n')]);
    const large = new Map([...files, ...[1, 2, 3].map((n) => [`data/d-${"0".repeat(15)}${n}.js`, big] as const)]);
    expect(() => singleFileHtml(large, "Large", { files: true })).toThrow(expect.objectContaining({ why: "page-too-large" }));
  });

  it("the process takes too long, or ends in a way that dp does not know: the fixed sentence, and the rest in the log", async () => {
    const { dir } = await smallProject();
    run.instead = { ok: false, why: "timeout", ...nothing };
    await told(dir, {}, 500, "The export was not ready after 10 minutes, so dp ended it. `dp export html` has no such limit.", null);
    const OTHER = "dp could not make the export. The log of dp says why.";
    run.instead = { ok: false, why: "exit", code: 7, signal: null, ...nothing, stderr: Buffer.from(`\u001b[2JError at ${dir}\u0007\r\nsecond line`) };
    await told(dir, {}, 500, OTHER, /\(other\): The export ended with code 7\.\n \[2JError at .*\n?second line/);
    run.instead = { ok: false, why: "exit", code: null, signal: "SIGSEGV", ...nothing };
    await told(dir, {}, 500, OTHER, /\(other\): The export ended with SIGSEGV\./);
    run.instead = { ok: false, why: "start", errno: "EACCES" };
    await told(dir, {}, 500, OTHER, /\(other\): The export could not be started \(EACCES\)/);
    run.instead = { ok: false, why: "too-large", ...nothing };
    await told(dir, {}, 500, OTHER, /\(other\): The answer of the export is larger than/);
    run.instead = { ok: true, ...nothing, stdout: Buffer.from("not JSON"), stderr: Buffer.from("a warning") };
    await told(dir, {}, 500, OTHER, /\(other\): The export gave no answer that dp can read\.\na warning/);
    run.instead = answered({ ok: false, why: "other", detail: `Error: ${dir}\n    at x` });
    await told(dir, {}, 500, OTHER, /\(other\): Error: /);
    // What dp's own code throws is not known either.
    vi.stubEnv("TMPDIR", path.join(tmp.dir, "not-there"));
    await told(dir, {}, 500, OTHER, /\(other\): Error: ENOENT/);
  });
});

describe("a request that dp cannot take", () => {
  const DATE = '"date" must be a day, such as 2026-12-17.';
  const WHICH = '"version" must be "main" or "ref:" and a git version.';
  const DRAFT = "A draft is never exported, because it is a proposal. Choose the main model or a version from git.";
  const WITH = '"with" can only have these names: attachments, code, checklist, import-review, bmo-runs, metrics.';
  const WITHOUT = '"without" can only have these names: notes, decisions, comments, costs, links, owners, addresses, local-paths, library, keycode, findings, contracts.';
  const later = (names: string): string => `An export cannot hold this yet: ${names}.`;

  it("is told which field is wrong, and nothing is started", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Later" }));
    const cases: [body: object, detail: string][] = [
      [{ version: `draft:${id}` }, DRAFT],
      [{ version: "draft:" }, DRAFT],
      ...["", "ref:", "HEAD", "Main", "main ", " ref:HEAD"].map((version): [object, string] => [{ version }, WHICH]),
      [{ version: 1 }, '"version" must be text.'],
      [{ version: ["main"] }, '"version" must be text.'],
      [{ role: 1 }, '"role" must be text.'],
      [{ with: "metrics" }, '"with" must be a list of text.'],
      [{ with: [1] }, '"with" must be a list of text.'],
      [{ with: ["everything"] }, WITH],
      [{ with: ["notes"] }, WITH],
      [{ with: ["__proto__"] }, WITH],
      [{ with: ["metrics", "code"] }, later("code")],
      [{ with: ["code", "bmo-runs", "import-review"] }, later("code, bmo-runs, import-review")],
      [{ without: { 0: "notes" } }, '"without" must be a list of text.'],
      [{ without: ["metrics"] }, WITHOUT],
      [{ date: 20261217 }, '"date" must be text.'],
      ...["", "today", "2026-02-30", "2026-12-17T10:00", "17-12-2026", "2026-12-17\n"].map((date): [object, string] => [{ date }, DATE]),
      // What the command takes besides is no field of the request.
      ...["out", "singleFile", "codeRoot", "allowSecretLooking", "root", "as"].map((name): [object, string] => [{ [name]: "x" }, `"${name}" is not a field of this request.`]),
    ];
    for (const [body, detail] of cases) {
      const r = await c.post("/api/export", body);
      expect([r.status, detailOf(r)], JSON.stringify(body)).toEqual([422, detail]);
    }
    for (const body of [[], "main", null, 3]) expect(detailOf(await c.post("/api/export", body))).toBe("The request body must be a JSON object.");
    expect(run.times).toBe(0);
    expect(tmp.left()).toEqual([]);
    expect(logged()).toBe("");
  });

  it("null in a field that may be left out is the same as leaving it out", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const nulls = await c.post("/api/export", { version: null, role: null, with: null, without: null, date: null });
    expect(nulls.status, nulls.text).toBe(200);
    expect(nulls.json().hash).toBe((await made(c, {})).hash);
  });

  it("for the file: the hash and the list of names, and nothing else", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const hash = "0".repeat(64);
    const cases: [body: unknown, detail: string][] = [
      [{ allow: [] }, '"hash" is required and must be text.'],
      [{ hash: null, allow: [] }, '"hash" is required and must be text.'],
      [{ hash }, '"allow" must be a list of text.'],
      [{ hash, allow: "all" }, '"allow" must be a list of text.'],
      [{ hash, allow: [], name: "mine.html" }, '"name" is not a field of this request.'],
      [[], "The request body must be a JSON object."],
    ];
    for (const [body, detail] of cases) {
      const r = await c.post("/api/export/file", body);
      expect([r.status, detailOf(r)], JSON.stringify(body)).toEqual([422, detail]);
    }
  });
});
