/** The file types that open on this computer (Wave 16b, SEC-03): GET and PUT /api/attachments/open-types, .dp/open-types.json and the record of what dp saved there (next to the key file), a list dp did not write here, a copy in another folder, a record or a file that cannot be used, who may change the list and where. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_ADDED_TYPES, NEVER_OPEN, neverReason, NOT_SET_HERE, OPEN_BUILT_IN, openTypesText } from "../../src/core/openTypes.js";
import { createHubApp, DEMO_PROJECT_ID, initHub } from "../../src/server/hub.js";
import { OPEN_TYPES_NOT_HERE } from "../../src/server/routes/attachments.js";
import { Client, client, demoDir, ok, tmpDir } from "./helpers.js";
import { stubOpener } from "./openerFixture.js";

// Each test has its own key folder, so the records of one never reach another.
const savedConfig = process.env.XDG_CONFIG_HOME;
let config = "";
beforeEach(() => {
  config = tmpDir();
  process.env.XDG_CONFIG_HOME = config;
});
afterEach(() => {
  process.env.XDG_CONFIG_HOME = savedConfig;
});

const recordFile = () => path.join(config, "dp", "open-types-accepted.json");
const listFile = (dir: string) => path.join(dir, ".dp", "open-types.json");
const mode = (p: string) => fs.statSync(p).mode & 0o777;
const sha256 = (b: Buffer | string) => crypto.createHash("sha256").update(b).digest("hex");
/** The answer without what depends on the request (canOpen, canSave). */
const list = ({ canOpen: _o, canSave: _s, ...rest }: any) => rest;
const DEFAULT = { builtIn: [...OPEN_BUILT_IN], never: [...NEVER_OPEN], added: [], accepted: true, problem: null };

/** A demo project with a stand-in opener; `here` asks from this computer, `base` from nowhere. */
function setup(o: { readOnly?: boolean } = {}) {
  const dir = demoDir();
  const base = client(dir, { opener: stubOpener(), ...o });
  const here = base.from("127.0.0.1");
  const save = (added: unknown, who: Client = here) => who.put("/api/attachments/open-types", { added });
  return { dir, base, here, save };
}

const detail = async (r: Promise<{ status: number; json(): any; text: string }>, status: number) => {
  const res = await r;
  expect(res.status, res.text).toBe(status);
  return res.json().detail as string;
};

describe("GET /api/attachments/open-types", () => {
  it("answers the built-in and never lists, no added types, from anywhere (reading it opens nothing)", async () => {
    const s = setup();
    expect(list(await ok(s.base.get("/api/attachments/open-types")))).toEqual(DEFAULT);
    expect(list(await ok(s.base.from("10.0.0.5").get("/api/attachments/open-types")))).toEqual(DEFAULT);
    expect(list(await ok(client(s.dir).get("/api/attachments/open-types")))).toEqual(DEFAULT);
  });
});

describe("PUT /api/attachments/open-types", () => {
  it("saves the whole list (trimmed, no dot, lower case, built-in types and repeats dropped, sorted) and records it here", async () => {
    const s = setup();
    expect(fs.existsSync(path.join(s.dir, ".dp"))).toBe(false);
    const saved = list(await ok(s.save([" .DrawIO ", "pdf", "VSDX", "drawio", "bpmn"])));
    expect(saved).toEqual({ ...DEFAULT, added: ["bpmn", "drawio", "vsdx"], accepted: true, problem: null });
    expect(list(await ok(s.base.get("/api/attachments/open-types")))).toEqual(saved);
    // The list: as dp writes it, 0600 in a .dp folder made 0700.
    const text = fs.readFileSync(listFile(s.dir), "utf-8");
    expect(text).toBe(openTypesText(["bpmn", "drawio", "vsdx"]));
    expect(text).toBe('{\n  "added": [\n    "bpmn",\n    "drawio",\n    "vsdx"\n  ]\n}\n');
    expect(mode(listFile(s.dir))).toBe(0o600);
    expect(mode(path.join(s.dir, ".dp"))).toBe(0o700);
    // The record, outside every project: the sha256 of the list per real path of a project folder.
    const record = JSON.parse(fs.readFileSync(recordFile(), "utf-8"));
    expect(record).toEqual({ version: 1, accepted: { [fs.realpathSync(s.dir)]: { hash: sha256(text), at: expect.any(String) } } });
    expect(Number.isNaN(Date.parse(record.accepted[fs.realpathSync(s.dir)].at))).toBe(false);
    expect(mode(recordFile())).toBe(0o600);
    expect(mode(path.dirname(recordFile()))).toBe(0o700);
    // An empty list keeps the file (and its record) with nothing added.
    expect(list(await ok(s.save([])))).toEqual(DEFAULT);
    expect(fs.readFileSync(listFile(s.dir), "utf-8")).toBe(openTypesText([]));
  });

  it("refuses a type dp never opens, a name that is not an extension, a list that is not one, more than the most, and other fields", async () => {
    const s = setup();
    expect(await detail(s.save(["drawio", "sh"]), 422)).toBe(neverReason("sh"));
    expect(await detail(s.save([".HTML"]), 422)).toBe(neverReason("html"));
    expect(await detail(s.save(["draw.io"]), 422)).toBe('"draw.io" is not a file extension: use 1 to 16 lower-case letters and digits, without the dot.');
    expect(await detail(s.save([""]), 422)).toMatch(/is not a file extension/);
    expect(await detail(s.save(["a".repeat(17)]), 422)).toMatch(/is not a file extension/);
    expect(await detail(s.save("drawio"), 422)).toBe('"added" must be a list of file extensions, such as ["drawio", "vsdx"].');
    expect(await detail(s.save([7]), 422)).toBe('Every entry of "added" must be a file extension (text).');
    const many = Array.from({ length: MAX_ADDED_TYPES + 1 }, (_, i) => `t${i}`);
    expect(await detail(s.save(many), 422)).toBe(`A project can add at most ${MAX_ADDED_TYPES} types to open.`);
    expect(await ok(s.save(many.slice(1)))).toMatchObject({ accepted: true });
    expect(await detail(s.here.put("/api/attachments/open-types", { added: [], builtIn: ["exe"] }), 422)).toBe('"builtIn" is not part of the open types: send "added", the whole list of added types.');
    // Nothing refused was written.
    expect(list(await ok(s.base.get("/api/attachments/open-types"))).added).toHaveLength(MAX_ADDED_TYPES);
  });

  it("is refused where a file cannot open: another address, a request made in process, no opener, a hub, a read-only server", async () => {
    const s = setup();
    for (const who of [s.base.from("10.0.0.5"), s.base, s.here.header("X-Forwarded-For", "203.0.113.9")]) expect(await detail(s.save(["drawio"], who), 403)).toBe(OPEN_TYPES_NOT_HERE);
    expect(
      await detail(
        client(s.dir)
          .from("127.0.0.1")
          .put("/api/attachments/open-types", { added: ["drawio"] }),
        403,
      ),
    ).toBe(OPEN_TYPES_NOT_HERE);
    const ro = setup({ readOnly: true });
    expect((await ro.save(["drawio"])).status).toBe(403);
    const hubDir = tmpDir();
    initHub(hubDir);
    const { app } = createHubApp(hubDir, { opener: stubOpener() });
    const hub = new Client("", {}, app, { "X-DP-Project": DEMO_PROJECT_ID }).from("127.0.0.1");
    expect(await detail(hub.put("/api/attachments/open-types", { added: ["drawio"] }), 403)).toBe(OPEN_TYPES_NOT_HERE);
    expect(list(await ok(hub.get("/api/attachments/open-types")))).toEqual(DEFAULT);
    for (const d of [s.dir, ro.dir, path.join(hubDir, DEMO_PROJECT_ID)]) expect(fs.existsSync(listFile(d))).toBe(false);
    expect(fs.existsSync(recordFile())).toBe(false);
  });

  it("with sign-in on, needs people.manage", async () => {
    const dir = demoDir();
    const c = client(dir, { opener: stubOpener(), users: true }).from("127.0.0.1");
    for (const name of ["engineer", "viewer"]) expect((await (await c.as(name)).put("/api/attachments/open-types", { added: ["drawio"] })).status).toBe(403);
    expect(list(await ok((await c.as("engineer")).get("/api/attachments/open-types")))).toEqual(DEFAULT);
    // The answer says whether this request may open files here and change the list.
    expect(await ok((await c.as("engineer")).get("/api/attachments/open-types"))).toMatchObject({ canOpen: true, canSave: false });
    expect(await ok((await c.as("architect")).get("/api/attachments/open-types"))).toMatchObject({ canOpen: true, canSave: true });
    expect((await ok((await c.as("architect")).put("/api/attachments/open-types", { added: ["drawio"] }))).added).toEqual(["drawio"]);
  });
});

describe("what counts on this computer", () => {
  it("a list dp did not write here is ignored, and says so; saving it here makes it count; a change by hand undoes that", async () => {
    const s = setup();
    fs.mkdirSync(path.join(s.dir, ".dp"), { recursive: true });
    fs.writeFileSync(listFile(s.dir), openTypesText(["drawio"]));
    expect(list(await ok(s.base.get("/api/attachments/open-types")))).toEqual({ ...DEFAULT, added: ["drawio"], accepted: false, problem: NOT_SET_HERE });
    expect(NOT_SET_HERE).toBe("The added open types in .dp/open-types.json were not set on this computer, so dp ignores them. Save the list here to use them.");
    await ok(s.save(["drawio"]));
    expect(list(await ok(s.base.get("/api/attachments/open-types")))).toMatchObject({ added: ["drawio"], accepted: true, problem: null });
    fs.writeFileSync(listFile(s.dir), openTypesText(["drawio", "vsdx"]));
    expect(list(await ok(s.base.get("/api/attachments/open-types")))).toMatchObject({ added: ["drawio", "vsdx"], accepted: false, problem: NOT_SET_HERE });
  });

  it("a list copied into another project folder does not count there; each folder keeps its own record", async () => {
    const a = setup();
    const b = setup();
    await ok(a.save(["drawio"]));
    fs.mkdirSync(path.join(b.dir, ".dp"), { recursive: true });
    fs.copyFileSync(listFile(a.dir), listFile(b.dir));
    expect(await ok(b.base.get("/api/attachments/open-types"))).toMatchObject({ added: ["drawio"], accepted: false, problem: NOT_SET_HERE });
    await ok(b.save(["vsdx"]));
    const record = JSON.parse(fs.readFileSync(recordFile(), "utf-8"));
    expect(Object.keys(record.accepted)).toEqual([fs.realpathSync(a.dir), fs.realpathSync(b.dir)].sort());
    expect(await ok(a.base.get("/api/attachments/open-types"))).toMatchObject({ added: ["drawio"], accepted: true });
  });

  it("a record other accounts can read, a link or a damaged one accepts nothing and is never written over", async () => {
    const s = setup();
    await ok(s.save(["drawio"]));
    const before = fs.readFileSync(listFile(s.dir), "utf-8");
    fs.chmodSync(recordFile(), 0o644);
    const state = list(await ok(s.base.get("/api/attachments/open-types")));
    expect(state).toMatchObject({ added: ["drawio"], accepted: false });
    expect(state.problem).toBe(`dp ignores the added open types: ${recordFile()} can be read or written by other accounts; dp will not use it. Run \`chmod 600 ${recordFile()}\`.`);
    expect(await detail(s.save(["vsdx"]), 422)).toMatch(/can be read or written by other accounts/);
    expect(fs.readFileSync(listFile(s.dir), "utf-8")).toBe(before);
    expect(mode(recordFile())).toBe(0o644);

    fs.chmodSync(recordFile(), 0o600);
    const real = recordFile() + ".real";
    fs.renameSync(recordFile(), real);
    fs.symlinkSync(real, recordFile());
    expect(list(await ok(s.base.get("/api/attachments/open-types"))).problem).toMatch(/is a symbolic link; dp only uses a plain file it made\.$/);
    expect(await detail(s.save(["vsdx"]), 422)).toMatch(/is a symbolic link/);
    expect(fs.lstatSync(recordFile()).isSymbolicLink()).toBe(true);

    fs.rmSync(recordFile());
    fs.writeFileSync(recordFile(), '{"version": 2}', { mode: 0o600 });
    expect(list(await ok(s.base.get("/api/attachments/open-types"))).problem).toMatch(/is damaged; remove it and save the added open types again\.$/);
    expect(await detail(s.save(["vsdx"]), 422)).toMatch(/is damaged/);
    expect(fs.readFileSync(recordFile(), "utf-8")).toBe('{"version": 2}');
    expect(fs.readFileSync(listFile(s.dir), "utf-8")).toBe(before);
  });

  it("a list file that is a link, a folder, not JSON, another shape or names a never type is not used, and a link is never written through", async () => {
    const s = setup();
    const target = path.join(tmpDir(), "elsewhere.json");
    fs.writeFileSync(target, openTypesText(["drawio"]));
    fs.mkdirSync(path.join(s.dir, ".dp"), { recursive: true });
    fs.symlinkSync(target, listFile(s.dir));
    const unusable = (why: string) => ({ ...DEFAULT, added: [], accepted: false, problem: `.dp/open-types.json cannot be used (${why}), so dp ignores it. Save the list here to replace it.` });
    expect(list(await ok(s.base.get("/api/attachments/open-types")))).toEqual(unusable("it is not a plain file: a link or a folder"));
    expect(await detail(s.save(["vsdx"]), 422)).toBe(".dp/open-types.json is a link or a folder; dp does not write through it.");
    expect(fs.readFileSync(target, "utf-8")).toBe(openTypesText(["drawio"]));
    fs.rmSync(listFile(s.dir));
    for (const [text, why] of [
      ["not json", "it is not valid JSON"],
      ['{"added": ["drawio"], "builtIn": ["exe"]}', 'it must be {"added": [...]}'],
      ['{"added": "drawio"}', 'it must be {"added": [...]}'],
      ['{"added": [1]}', "an entry is not text"],
      ['{"added": ["exe"]}', "dp never opens .exe files: programs, installers, packages, libraries and plug-ins start or install a program"],
      ['{"added": ["Draw.IO"]}', '"Draw.IO" is not a file extension: use 1 to 16 lower-case letters and digits, without the dot'],
    ] as const) {
      fs.writeFileSync(listFile(s.dir), text);
      expect(list(await ok(s.base.get("/api/attachments/open-types"))), text).toEqual(unusable(why));
    }
    // A save replaces a file that cannot be used.
    expect(await ok(s.save(["vsdx"]))).toMatchObject({ added: ["vsdx"], accepted: true, problem: null });
  });
});
