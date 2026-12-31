/** Wave 25a (COD-03): masked items in the preview (file, line, key; never the value), "send as it is", the "not a secret" list, and Test per route. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { entryMatches, notSecretPath, parseNotSecret, readNotSecret } from "../../src/assistant/notSecret.js";
import { runsDir } from "../../src/assistant/providerBackend.js";
import { redactItem, redactText, RedactionScope, selectFiles, withRedaction } from "../../src/assistant/redact.js";
import { confirmHashOf } from "../../src/assistant/runTask.js";
import { writeSettings } from "../../src/assistant/settings.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { ROUTE_RULES } from "../../src/server/auth.js";
import type { Fetch } from "../../src/core/util.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, ROLE_USERS, tmpDir } from "./helpers.js";

const V1 = "hunter2-planted-value";
const V2 = "zz-second-planted-value-9";
const FILE = "sample_code/api/sign_in.py";
const ASK = { task: "ask", text: "How does sign in work?", refs: ["sign-in-controller"] };
const ANSWER = citedAnswer([{ text: "The Sign In Controller signs users in.", cites: [{ kind: "model", ref: "sign-in-controller" }] }]);
const KEY = "sk-ant-api03-PLANTEDKEY0123456789abcdefghijkl";

/** A demo project whose sign-in code holds two planted secrets (lines 10 and 11 of FILE). */
function planted(): string {
  const dir = demoDir();
  fs.appendFileSync(path.join(dir, FILE), `\nDB_PASSWORD = "${V1}"\nAPI_TOKEN = "${V2}"\n`);
  return dir;
}
const at = (pv: any, line: number) => pv.masked.find((m: any) => m.file === FILE && m.line === line);
/** The preview without the prompt text: what lists the items. */
const lists = (pv: any) => JSON.stringify({ ...pv, system: undefined, user: undefined });
const runLog = (dir: string): string => {
  const d = runsDir(path.join(dir, ".dp"));
  return fs.existsSync(d)
    ? fs
        .readdirSync(d)
        .map((f) => fs.readFileSync(path.join(d, f), "utf-8"))
        .join("\n")
    : "";
};

describe("redactText's items", () => {
  it("give the line, the key name and the kind, never the value; the text is what it was", () => {
    const text = `A=1\nDB_PASSWORD=${V1}\nurl = postgres://bob:${V2}@db/x\n-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----\n`;
    const r = redactText(text);
    expect(r.text).toBe("A=1\nDB_PASSWORD=•••\nurl = postgres://•••@db/x\n•••\n•••\n•••\n");
    expect(r.count).toBe(3);
    expect([...r.items].sort((a, b) => a.line - b.line)).toEqual([
      { line: 2, key: "DB_PASSWORD", kind: "key value" },
      { line: 3, kind: "url credentials" },
      { line: 4, kind: "private key" },
    ]);
    expect(JSON.stringify(r.items)).not.toContain(V1);
    expect(JSON.stringify(r.items)).not.toContain(V2);
    // A value masked already is not an item again.
    expect(redactText(r.text).items).toEqual([]);
  });
});

describe("the preview's masked items", () => {
  it("list each masked value by file, line and key; the value appears nowhere in the preview but the masks", async () => {
    const c = client(planted(), { bmoBackend: fakeBackend({}) });
    const pv = await ok(c.post("/api/bmo/preview", ASK));
    expect(at(pv, 10)).toEqual({ file: FILE, line: 10, key: "DB_PASSWORD", kind: "key value" });
    expect(at(pv, 11)).toEqual({ file: FILE, line: 11, key: "API_TOKEN", kind: "key value" });
    expect(pv.sentAsIs).toEqual([]);
    expect(pv.notMasked).toEqual([]);
    const whole = JSON.stringify(pv);
    expect(whole).not.toContain(V1);
    expect(whole).not.toContain(V2);
    expect(whole).not.toContain("hunter2");
    // Sorted and byte-stable.
    const again = await ok(c.post("/api/bmo/preview", ASK));
    expect(JSON.stringify(again.masked)).toBe(JSON.stringify(pv.masked));
    const keys = pv.masked.map((m: any) => `${m.file}\u0000${String(m.line).padStart(6, "0")}`);
    expect(keys).toEqual([...keys].sort());
  });

  it("dP's own text is listed by its pack item: a note's secret is `note:<id>`", async () => {
    const dir = planted();
    const c = client(dir, { bmoBackend: fakeBackend({}) });
    await ok(c.patch("/api/elements/sign-in-controller", { notes: `Ops note\nAPI_KEY=${V1}` }));
    const pv = await ok(c.post("/api/bmo/preview", ASK));
    expect(pv.masked.filter((m: any) => m.file === "note:sign-in-controller")).toEqual([{ file: "note:sign-in-controller", line: 3, key: "API_KEY", kind: "key value" }]);
    expect(lists(pv)).not.toContain(V1);
    expect(pv.user).not.toContain(V1);
  });
});

describe("send as it is", () => {
  it("one item: only that value goes; the hash changes with the choice; the old hash is refused as stale", async () => {
    const dir = planted();
    const backend = fakeBackend({ ask: ANSWER });
    const c = client(dir, { bmoBackend: backend });
    const base = await ok(c.post("/api/bmo/preview", ASK));
    expect(base.user).not.toContain(V1);
    const one = { ...ASK, sendAsIs: [{ file: FILE, line: 10, key: "DB_PASSWORD" }] };
    const pv = await ok(c.post("/api/bmo/preview", one));
    expect(pv.user).toContain(`DB_PASSWORD = "${V1}"`);
    expect(pv.user).not.toContain(V2);
    expect(pv.sentAsIs).toEqual([{ file: FILE, line: 10, key: "DB_PASSWORD", kind: "key value" }]);
    expect(at(pv, 10)).toBeUndefined();
    expect(at(pv, 11)).toBeDefined();
    expect(pv.sendAsIs).toEqual([{ file: FILE, line: 10, key: "DB_PASSWORD" }]);
    expect(lists(pv)).not.toContain(V1);
    expect(pv.hash).not.toBe(base.hash);

    // The hash of the masked prompt does not run the unmasked one, nor the other way round.
    const stale = await c.post("/api/bmo/run", { ...one, hash: base.hash });
    expect(stale.status).toBe(409);
    expect(stale.json().stale).toBe(true);
    expect((await c.post("/api/bmo/run", { ...ASK, hash: pv.hash })).status).toBe(409);
    // Another choice is another hash.
    const two = await ok(c.post("/api/bmo/preview", { ...ASK, sendAsIs: [{ file: FILE, line: 11, key: "API_TOKEN" }] }));
    expect(two.hash).not.toBe(pv.hash);
    expect(backend.calls).toHaveLength(0);

    const run = await c.post("/api/bmo/run", { ...one, hash: pv.hash });
    expect(run.status, run.text).toBe(200);
    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0]!.user).toBe(pv.user);
    // The run log names where values went unmasked, never a value (the prompt is not kept by default).
    const log = runLog(dir);
    expect(log).toContain('"sentAsIs"');
    expect(log).toContain('"DB_PASSWORD"');
    expect(log).not.toContain(V1);
  });

  it('"all": nothing is masked in this run, and every item is listed as sent', async () => {
    const c = client(planted(), { bmoBackend: fakeBackend({}) });
    const base = await ok(c.post("/api/bmo/preview", ASK));
    const pv = await ok(c.post("/api/bmo/preview", { ...ASK, sendAsIs: "all" }));
    expect(pv.user).toContain(V1);
    expect(pv.user).toContain(V2);
    // Only dp's fixed head line still shows the mask sign.
    expect(pv.user.split("\n").filter((l: string) => l.includes("•••"))).toEqual(["File excerpts; values that looked secret are shown as •••"]);
    expect(pv.masked).toEqual([]);
    expect(pv.sentAsIs).toEqual(base.masked);
    expect(pv.sendAsIs).toBe("all");
    expect(pv.hash).not.toBe(base.hash);
  });

  it("an item that is not masked in this prompt is refused (422); a value is never a field", async () => {
    const c = client(planted(), { bmoBackend: fakeBackend({}) });
    const r = await c.post("/api/bmo/preview", { ...ASK, sendAsIs: [{ file: FILE, line: 3, key: "DB_PASSWORD" }] });
    expect(r.status).toBe(422);
    expect(r.json().detail).toMatch(/not masked in this prompt/);
    expect((await c.post("/api/bmo/preview", { ...ASK, sendAsIs: [{ file: FILE, line: 10 }] })).status).toBe(422); // the key is part of the item
    const v = await c.post("/api/bmo/preview", { ...ASK, sendAsIs: [{ file: FILE, line: 10, key: "DB_PASSWORD", value: V1 }] });
    expect(v.status).toBe(422);
    expect(v.json().detail).toMatch(/never a value/);
    expect((await c.post("/api/bmo/preview", { ...ASK, sendAsIs: "everything" })).status).toBe(422);
    expect((await c.post("/api/bmo/preview", { ...ASK, sendAsIs: [] })).status).toBe(422);
  });

  it("applies to an import run alike: a description's secret is listed by its pack item and can be sent as it is", async () => {
    const c = client(planted(), { bmoBackend: fakeBackend({}) });
    const body = { task: "describe-to-model", text: `The Ledger Service writes to the database.\nAPI_KEY=${V1}\n` };
    const pv = await ok(c.post("/api/bmo/preview", body));
    const item = pv.masked.find((m: any) => m.key === "API_KEY");
    expect(item).toMatchObject({ kind: "key value" });
    expect(item.file).not.toContain("/"); // a pack item of dp's own blocks, not a code path
    expect(pv.user).not.toContain(V1);
    const sent = await ok(c.post("/api/bmo/preview", { ...body, sendAsIs: [{ file: item.file, line: item.line, key: "API_KEY" }] }));
    expect(sent.user).toContain(`API_KEY=${V1}`);
    expect(sent.sentAsIs).toEqual([item]);
  });

  it("the hash covers the choice in one canonical form", () => {
    const dest = { provider: "fake", model: null, host: null };
    const a = { file: "a.py", line: 2, key: "K" };
    const b = { file: "b.py", line: 1 };
    expect(confirmHashOf("p", dest, [a, b])).toBe(confirmHashOf("p", dest, [b, a, a]));
    expect(confirmHashOf("p", dest, [a])).not.toBe(confirmHashOf("p", dest, [a, b]));
    expect(confirmHashOf("p", dest, "all")).not.toBe(confirmHashOf("p", dest, [a]));
    expect(confirmHashOf("p", dest, null)).toBe(confirmHashOf("p", dest));
  });

  it("works on BMO's handoff: the written prompt holds the value sent as it is, and the read-back needs the same choice", async () => {
    const dir = planted();
    const c = client(dir);
    const one = { ...ASK, sendAsIs: [{ file: FILE, line: 10, key: "DB_PASSWORD" }] };
    const pv = await ok(c.post("/api/bmo/preview", { ...one, route: "handoff" }));
    const offer = await ok(c.post("/api/bmo/handoff", { ...one, hash: pv.hash }));
    const prompt = fs.readFileSync(path.join(dir, "architecture", "import", "handoff", "bmo", "prompt.md"), "utf-8");
    expect(prompt).toBe(offer.prompt);
    expect(prompt).toContain(V1);
    expect(prompt).not.toContain(V2);
    fs.writeFileSync(path.join(dir, "architecture", "import", "handoff", "bmo", "result.json"), ANSWER);
    // Read back without the choice: another prompt, refused as stale.
    expect((await c.post("/api/bmo/handoff/result", ASK)).status).toBe(409);
    expect((await ok(c.post("/api/bmo/handoff/result", one))).output).toBe("text");
  });
});

describe('the "not a secret" list', () => {
  it("an entry stops a mask and the preview lists it under notMasked; a pattern matches key names only", async () => {
    const dir = planted();
    const c = client(dir, { bmoBackend: fakeBackend({}) });
    const base = await ok(c.post("/api/bmo/preview", ASK));
    expect(await ok(c.get("/api/bmo/not-secret"))).toEqual({ entries: [], file: ".dp/bmo-not-secret.json", problem: null });
    const put = await ok(c.put("/api/bmo/not-secret", { entries: [{ pattern: "*_token" }, { path: FILE, key: "db_password" }] }));
    expect(put.entries).toEqual([{ path: FILE, key: "db_password" }, { pattern: "*_token" }]);
    const file = notSecretPath(dir);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(file, "utf-8")).toBe(
      '{\n  "entries": [\n    {\n      "path": "sample_code/api/sign_in.py",\n      "key": "db_password"\n    },\n    {\n      "pattern": "*_token"\n    }\n  ]\n}\n',
    );

    const pv = await ok(c.post("/api/bmo/preview", ASK));
    expect(pv.user).toContain(V1);
    expect(pv.user).toContain(V2);
    expect(pv.notMasked).toEqual([
      { file: FILE, line: 10, key: "DB_PASSWORD", kind: "key value", entry: { path: FILE, key: "db_password" } },
      { file: FILE, line: 11, key: "API_TOKEN", kind: "key value", entry: { pattern: "*_token" } },
    ]);
    expect(at(pv, 10)).toBeUndefined();
    expect(at(pv, 7)).toBeDefined(); // `token` is not `*_token`
    expect(pv.hash).not.toBe(base.hash);
    expect(lists(pv)).not.toContain(V1);
  });

  it("is strict: unknown fields, a value, too many entries, a bare * and paths that climb are refused", async () => {
    const c = client(planted(), { bmoBackend: fakeBackend({}) });
    for (const body of [
      { entries: [{ path: FILE, key: "K", value: "x" }] },
      { entries: [{ pattern: "*" }] },
      { entries: [{ pattern: "*a*" }] },
      { entries: [{ pattern: "pass(word)?" }] },
      { entries: [{ path: "../etc/passwd", key: "K" }] },
      { entries: [{ path: "/abs", key: "K" }] },
      { entries: [{ path: "a\\b", key: "K" }] },
      { entries: [{ path: FILE, key: "" }] },
      { entries: Array.from({ length: 201 }, (_, i) => ({ pattern: `KEY_${i}` })) },
      { entries: [], extra: 1 },
    ]) {
      const r = await c.put("/api/bmo/not-secret", body);
      expect(r.status, JSON.stringify(body).slice(0, 80)).toBe(422);
    }
    expect(parseNotSecret({ entries: [{ pattern: "*_EXAMPLE" }] }).errors).toEqual([]);
  });

  it("a file that cannot be read is not applied (everything stays masked) and the preview says why", async () => {
    const dir = planted();
    fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
    fs.writeFileSync(notSecretPath(dir), '{"entries": [{"pattern": "*_TOKEN", "value": "x"}]}');
    const c = client(dir, { bmoBackend: fakeBackend({}) });
    const pv = await ok(c.post("/api/bmo/preview", ASK));
    expect(pv.user).not.toContain(V2);
    expect(pv.notSecretProblem).toMatch(/not applied/);
    expect((await ok(c.get("/api/bmo/not-secret"))).problem).toMatch(/not applied/);
  });

  it("never applies to a path under .dp/, a hidden path or a deny-listed name, even when an entry names it", () => {
    const scope = new RedactionScope({
      notSecret: [{ path: ".dp/bmo.json", key: "PASSWORD" }, { path: "config/secrets.yml", key: "PASSWORD" }, { path: "a/.env", key: "PASSWORD" }, { pattern: "PASS*" }],
      sendAsIs: "all",
    });
    for (const p of [".dp/bmo.json", "config/secrets.yml", "a/.env", "keys/id_rsa", "x/credentials.json"]) {
      const r = withRedaction(scope, () => redactItem({ key: `file:${p}`, kind: "file", path: p }, `1: PASSWORD=${V1}`));
      expect(r.text, p).toBe("1: PASSWORD=•••");
    }
    // A pattern entry still applies to an ordinary file.
    const ok2 = withRedaction(scope, () => redactItem({ key: "file:app/settings.py", kind: "file", path: "app/settings.py" }, `1: PASSWORD=${V1}`));
    expect(ok2.text).toBe(`1: PASSWORD=${V1}`);
    expect(entryMatches({ path: ".dp/bmo.json", key: "password" }, ".dp/bmo.json", "PASSWORD")).toBe(true); // the match itself; the scope refuses it
  });

  it("files under .dp/ and deny-listed names are never opened, so no entry or choice reaches them", async () => {
    const root = tmpDir();
    fs.mkdirSync(path.join(root, ".dp"));
    fs.mkdirSync(path.join(root, "app"));
    fs.writeFileSync(path.join(root, ".dp", "bmo.json"), `PASSWORD=${V1}\n`);
    fs.writeFileSync(path.join(root, "app", "secret_settings.py"), `PASSWORD=${V1}\n`);
    fs.writeFileSync(path.join(root, "app", "settings.py"), `PASSWORD=${V1}\n`);
    const gate = selectFiles(new DiskCode(root), { mustNotOpen: [], scope: { include: [], exclude: [], otherRepos: [] } });
    const scope = new RedactionScope({ notSecret: [{ pattern: "PASS*" }], sendAsIs: "all" });
    withRedaction(scope, () => {
      expect(gate.read(".dp/bmo.json")).toHaveProperty("refused");
      expect(gate.read("app/secret_settings.py")).toHaveProperty("refused");
      expect(gate.read("app/settings.py")).toMatchObject({ text: `PASSWORD=${V1}\n` });
    });
  });

  it("an import file holding a secret-looking value is still refused, whatever the list and the choice", async () => {
    const dir = planted();
    const answer = JSON.stringify({
      schemaVersion: 1,
      level: "all",
      objects: [
        {
          id: "ledger-service",
          type: "container",
          name: "Ledger Service",
          parent: "internet-banking-system",
          description: `Connects with DB_PASSWORD=${V1}`,
          evidence: [{ kind: "user", note: "the Ledger Service" }],
        },
      ],
      relationships: [],
    });
    const c = client(dir, { bmoBackend: fakeBackend({ "describe-to-model": answer }) });
    await ok(c.put("/api/bmo/not-secret", { entries: [{ pattern: "*PASSWORD*" }] }));
    const body = { task: "describe-to-model", text: "Customers pay through the Ledger Service, which writes to the database.", sendAsIs: "all" };
    const pv = await ok(c.post("/api/bmo/preview", body));
    const run = await c.post("/api/bmo/run", { ...body, hash: pv.hash });
    expect(run.status).toBe(422);
    expect(run.text).toMatch(/secret/);
    expect(run.text).not.toContain(V1);
    expect(fs.existsSync(path.join(dir, "architecture", "drafts"))).toBe(false);
  });

  it("changing it needs `bmo.settings` and a writable server; reading it does not", async () => {
    expect(ROUTE_RULES["PUT /api/bmo/not-secret"]).toBe("bmo.settings");
    expect(ROUTE_RULES["POST /api/bmo/test"]).toBe("bmo.settings");
    const dir = planted();
    const c = client(dir, { users: ROLE_USERS });
    const eng = await c.as("engineer");
    const refused = await eng.put("/api/bmo/not-secret", { entries: [{ pattern: "*_TOKEN" }] });
    expect(refused.status).toBe(403);
    expect(refused.json().detail).toMatch(/bmo\.settings/);
    expect((await eng.get("/api/bmo/not-secret")).status).toBe(200);
    expect(fs.existsSync(notSecretPath(dir))).toBe(false);
    const arch = await c.as("architect");
    await ok(arch.put("/api/bmo/not-secret", { entries: [{ pattern: "*_TOKEN" }] }));
    expect(readNotSecret(dir).entries).toEqual([{ pattern: "*_TOKEN" }]);

    // A read-only server (sign-in off) refuses the change and still answers the list.
    const dir2 = planted();
    await ok(client(dir2).put("/api/bmo/not-secret", { entries: [{ pattern: "*_TOKEN" }] }));
    const ro = client(dir2, { readOnly: true });
    const r = await ro.put("/api/bmo/not-secret", { entries: [] });
    expect(r.status).toBe(403);
    expect(r.json().detail).toMatch(/read-only/);
    expect(readNotSecret(dir2).entries).toEqual([{ pattern: "*_TOKEN" }]);
    expect((await ok(ro.get("/api/bmo/not-secret"))).entries).toEqual([{ pattern: "*_TOKEN" }]);
  });

  it("is the project's own in a hub: kept in that project's .dp/, not the hub's or another project's", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const { app: hubApp } = createHubApp(dir);
    const pay = new Client("", {}, hubApp, { "X-DP-Project": "payments" });
    const onb = new Client("", {}, hubApp, { "X-DP-Project": "onboarding" });
    await ok(pay.put("/api/bmo/not-secret", { entries: [{ pattern: "*_TOKEN" }] }));
    expect(readNotSecret(path.join(dir, "payments")).entries).toEqual([{ pattern: "*_TOKEN" }]);
    expect(fs.existsSync(path.join(dir, ".dp", "bmo-not-secret.json"))).toBe(false);
    expect((await ok(onb.get("/api/bmo/not-secret"))).entries).toEqual([]);
    expect((await ok(pay.get("/api/bmo/not-secret"))).entries).toEqual([{ pattern: "*_TOKEN" }]);
  });
});

describe("Test per route in a hub", () => {
  it("answers at hub level for the direct route, asks for a project for the handoff, and a project answers with X-DP-Project", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const { app: hubApp } = createHubApp(dir);
    const hubLevel = new Client("", {}, hubApp);
    const direct = await ok(hubLevel.post("/api/bmo/test", { route: "direct" }));
    expect(direct.route).toBe("direct");
    expect(["works", "refused", "unreachable", "locked"]).toContain(direct.result);
    const r = await hubLevel.post("/api/bmo/test", { route: "handoff" });
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe("Pick a project to test its handoff folder.");
    // No route given: the settings' (handoff by default), which needs a project.
    expect((await hubLevel.post("/api/bmo/test", {})).status).toBe(422);
    expect((await hubLevel.post("/api/bmo/test", { nope: 1 })).status).toBe(422);
    const pay = new Client("", {}, hubApp, { "X-DP-Project": "payments" });
    expect(await ok(pay.post("/api/bmo/test", { route: "handoff" }))).toMatchObject({ route: "handoff", result: "works" });
  });
});

describe("Test per route", () => {
  it("handoff: works on a fresh project, writes no file of its own, and refuses a result.json older than the prompt", async () => {
    const dir = planted();
    const c = client(dir);
    const first = await ok(c.post("/api/bmo/test", { route: "handoff" }));
    expect(first).toMatchObject({ route: "handoff", result: "works" });
    const folder = path.join(dir, "architecture", "import", "handoff", "bmo");
    expect(fs.readdirSync(folder)).toEqual([]);
    // Default route: the settings' (handoff by default).
    expect((await ok(c.post("/api/bmo/test", {}))).route).toBe("handoff");

    const pv = await ok(c.post("/api/bmo/preview", { ...ASK, route: "handoff" }));
    await ok(c.post("/api/bmo/handoff", { ...ASK, hash: pv.hash }));
    expect((await ok(c.post("/api/bmo/test", { route: "handoff" }))).reason).toMatch(/waits for an answer/);
    const result = path.join(folder, "result.json");
    fs.writeFileSync(result, ANSWER);
    expect((await ok(c.post("/api/bmo/test", { route: "handoff" }))).result).toBe("works");
    // An answer that dp could not use is no answer to another prompt.
    fs.writeFileSync(result, "{");
    expect((await c.post("/api/bmo/handoff/result", ASK)).status).toBe(422);
    const bad = await ok(c.post("/api/bmo/test", { route: "handoff" }));
    expect(bad).toMatchObject({ result: "refused", reason: expect.stringMatching(/^dP read the answer in result\.json and could not use it\./) });
    fs.writeFileSync(result, ANSWER);
    expect((await ok(c.post("/api/bmo/test", { route: "handoff" }))).result).toBe("works");
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(result, past, past);
    const old = await ok(c.post("/api/bmo/test", { route: "handoff" }));
    expect(old).toMatchObject({ result: "refused" });
    expect(old.reason).toMatch(/written for another prompt/);
  });

  it("handoff: a folder on the way that is a link is refused", async () => {
    const dir = planted();
    const elsewhere = tmpDir();
    fs.mkdirSync(path.join(dir, "architecture", "import", "handoff"), { recursive: true });
    fs.symlinkSync(elsewhere, path.join(dir, "architecture", "import", "handoff", "bmo"));
    const r = await ok(client(dir).post("/api/bmo/test", { route: "handoff" }));
    expect(r).toMatchObject({ route: "handoff", result: "refused" });
    expect(fs.readdirSync(elsewhere)).toEqual([]);
  });

  it("direct: the model list with the stored key, the answer never holds the key; refused and unreachable say so", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    let status = 200;
    const fetch: Fetch = (url, init) => {
      calls.push({ url, headers: init.headers });
      if (status === 0) return Promise.reject(new Error(`connect refused for ${KEY}`));
      return Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve({}), text: () => Promise.resolve(`{"echo": "${KEY}"}`) });
    };
    const dir = planted();
    const c = client(dir, { fetch });
    await ok(c.post("/api/credentials", { name: "anthropic-key", provider: "anthropic", value: KEY }));
    await ok(c.put("/api/bmo/settings", { enabled: true, backend: "direct", provider: "anthropic", credential: "anthropic-key" }));
    const works = await c.post("/api/bmo/test", {});
    expect(works.json()).toMatchObject({ route: "direct", result: "works" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.anthropic.com/v1/models");
    expect(calls[0]!.headers["x-api-key"]).toBe(KEY);
    status = 401;
    const refused = await c.post("/api/bmo/test", { route: "direct" });
    expect(refused.json()).toMatchObject({ result: "refused" });
    status = 0;
    const down = await c.post("/api/bmo/test", { route: "direct" });
    expect(down.json()).toMatchObject({ result: "unreachable" });
    for (const r of [works, refused, down]) expect(r.text).not.toContain(KEY);
    for (const r of [works, refused, down]) expect(r.text).not.toContain(KEY.slice(-12));
    // Nothing recorded in the credentials store by the route test.
    expect((await ok(c.get("/api/credentials"))).credentials[0].lastTested).toBeNull();
  });

  it("direct without a key, and with LLM use off, tries nothing", async () => {
    const calls: string[] = [];
    const fetch: Fetch = (url) => {
      calls.push(url);
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}), text: () => Promise.resolve("{}") });
    };
    const dir = planted();
    const c = client(dir, { fetch });
    writeSettings(dir, { enabled: true, backend: "direct", provider: "anthropic" });
    expect(await ok(c.post("/api/bmo/test", {}))).toMatchObject({ route: "direct", result: "refused" });
    writeSettings(dir, { enabled: false });
    expect(await ok(c.post("/api/bmo/test", { route: "handoff" }))).toMatchObject({ result: "refused" });
    expect(calls).toEqual([]);
    // The command route (Wave 25b) with LLM use off: refused, nothing started; a route dp does not have is a 422.
    expect(await ok(c.post("/api/bmo/test", { route: "command" }))).toMatchObject({ route: "command", result: "refused" });
    expect((await c.post("/api/bmo/test", { route: "shell" })).status).toBe(422);
  });

  it("needs `bmo.settings`", async () => {
    const c = client(planted(), { users: ROLE_USERS });
    const eng = await c.as("engineer");
    expect((await eng.post("/api/bmo/test", { route: "handoff" })).status).toBe(403);
    expect((await client(planted(), { readOnly: true }).post("/api/bmo/test", { route: "handoff" })).status).toBe(403);
  });
});
