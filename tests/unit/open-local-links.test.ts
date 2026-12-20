/** Files on this computer, checked from outside (Wave 16b): a link whose real file is a script, an .app, an .html, an .svg or an .xlsm is refused whatever the stored name says (and the reverse), a local reference is refused at every attach route when its path is relative, goes up, has a control character, is empty or too long, a missing file is stored as it is with nothing touched on disk, and a hub never opens or saves types. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { A_FOLDER, AN_APP, neverReason } from "../../src/core/openTypes.js";
import { LOCAL_PATH_MAX } from "../../src/core/util.js";
import { NOT_HERE } from "../../src/server/openLocal.js";
import { createHubApp, DEMO_PROJECT_ID, initHub } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, tmpDir } from "./helpers.js";
import { put, stubOpener } from "./openerFixture.js";

function setup() {
  const dir = demoDir();
  const files = tmpDir();
  const opener = stubOpener("darwin");
  const base = client(dir, { opener });
  const c = base.from("127.0.0.1").header("X-DP-Open", "1");
  const attach = (p: string, to = "payments-service") => ok(base.post(`/api/elements/${to}/attachments`, { add: [{ local: p }] }));
  return { dir, files, opener, base, c, attach };
}

describe("a link hides what the file is", () => {
  it("a harmless stored name whose link resolves to a script, an .app, an .html, an .svg or an .xlsm is refused with the matching sentence, and nothing starts", async () => {
    const s = setup();
    const app = path.join(s.files, "Viewer.app");
    fs.mkdirSync(path.join(app, "Contents"), { recursive: true });
    const targets: [string, string, string][] = [
      ["sh", put(s.files, "run.sh", "echo hi\n"), neverReason("sh")!],
      ["app", app, AN_APP],
      ["html", put(s.files, "page.html", "<p>hi</p>"), neverReason("html")!],
      ["svg", put(s.files, "pic.svg", "<svg/>"), neverReason("svg")!],
      ["xlsm", put(s.files, "sheet.xlsm", "PK"), neverReason("xlsm")!],
    ];
    for (const [ext, target, why] of targets) {
      const link = path.join(s.files, `report-${ext}.pdf`);
      fs.symlinkSync(target, link);
      await s.attach(link);
      const r = await s.c.post("/api/open-local", { path: link });
      expect(r.status, `${ext}: ${r.text}`).toBe(422);
      expect(r.json().detail, ext).toBe(why);
    }
    expect(s.opener.calls).toEqual([]);
  });

  it("the reverse: a name on the never list whose link resolves to a real PDF is refused too", async () => {
    const s = setup();
    const pdf = put(s.files, "real.pdf", "%PDF-1.4\n");
    for (const name of ["tool.sh", "page.html", "pic.svg", "macro.xlsm"]) {
      const link = path.join(s.files, name);
      fs.symlinkSync(pdf, link);
      await s.attach(link);
      const r = await s.c.post("/api/open-local", { path: link });
      expect(r.status, r.text).toBe(422);
      expect(r.json().detail).toBe(neverReason(name.split(".")[1]!)!);
    }
    // A link to a folder named like a PDF is a folder, not a file.
    const folder = path.join(s.files, "docs");
    fs.mkdirSync(folder);
    const dirLink = path.join(s.files, "docs.pdf");
    fs.symlinkSync(folder, dirLink);
    await s.attach(dirLink);
    const r = await s.c.post("/api/open-local", { path: dirLink });
    expect(r.json().detail).toBe(A_FOLDER);
    expect(s.opener.calls).toEqual([]);
    // And the plain PDF itself still opens, once.
    await s.attach(pdf);
    await ok(s.c.post("/api/open-local", { path: pdf }));
    expect(s.opener.calls).toHaveLength(1);
  });
});

describe("a local reference at every attach route", () => {
  /** The attach routes: each takes `{add: [...]}` for its thing. */
  async function routes(base: Client) {
    const rel = (await ok(base.get("/api/state"))).relationships[0].id as string;
    const thread = await ok(base.post("/api/comments", { kind: "comment", target: { type: "element", id: "payments-service" }, text: "Hello" }));
    const decision = await ok(base.post("/api/decisions", { title: "A choice" }));
    const decisionId = decision.id ?? decision.file;
    const add = (items: unknown[]) => ({ add: items });
    return [
      ["element", (items: unknown[]) => base.post("/api/elements/payments-service/attachments", add(items))],
      ["relationship", (items: unknown[]) => base.post(`/api/relationships/${rel}/attachments`, add(items))],
      ["diagram", (items: unknown[]) => base.post("/api/diagrams/landscape/attachments", add(items))],
      ["comment", (items: unknown[]) => base.post("/api/comments", { kind: "comment", target: { type: "element", id: "payments-service" }, text: "x", attachments: add(items) })],
      ["reply", (items: unknown[]) => base.post(`/api/comments/${thread.id}/replies`, { text: "x", attachments: add(items) })],
      ["decision", (items: unknown[]) => base.put(`/api/decisions/${decisionId}`, { attachments: add(items) })],
    ] as const;
  }

  it("a relative path, ../x, a control character, an empty path and one over the length limit are refused with 422", async () => {
    const s = setup();
    const bad = ["docs/plan.pdf", "../x.pdf", "./x.pdf", "/a/b\nc.pdf", "/a/b\u0000c.pdf", "/a/b\tc.pdf", "", "   ", `/${"a".repeat(LOCAL_PATH_MAX)}.pdf`, " /a/b.pdf "];
    for (const [where, post] of await routes(s.base)) {
      for (const p of bad) {
        const r = await post([{ local: p }]);
        // Surrounding spaces are trimmed by the server before the check; only a path still wrong after that is refused.
        if (p === " /a/b.pdf ") {
          expect(r.status, `${where} ${JSON.stringify(p)}: ${r.text}`).toBe(200);
          continue;
        }
        expect(r.status, `${where} ${JSON.stringify(p)}: ${r.text}`).toBe(422);
      }
    }
  });

  it("a path to a file that does not exist is accepted and stored as {local, name, by, at}; nothing on disk is created or changed", async () => {
    const s = setup();
    const folder = path.join(s.files, "kept");
    put(folder, "a.txt", "keep me\n");
    const before = { list: fs.readdirSync(folder), stat: fs.statSync(folder).mtimeMs, file: fs.statSync(path.join(folder, "a.txt")) };
    const noParent = path.join(s.files, "no", "such", "folder", "ghost.pdf");
    const ghost = path.join(folder, "ghost.pdf");
    for (const [where, post] of await routes(s.base)) {
      for (const p of [ghost, noParent, `~/dp-test-nowhere-${where}/ghost.pdf`]) {
        const r = await post([{ local: p }]);
        expect(r.status, `${where} ${p}: ${r.text}`).toBe(200);
        const list = r.json().attachments ?? r.json().thread?.attachments ?? r.json().replies?.at(-1)?.attachments;
        if (list) {
          const entry = list.find((a: { local?: string }) => a.local === p);
          expect(entry, where).toEqual({ local: p, name: "ghost.pdf", by: expect.any(String), at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) });
          expect(Object.keys(entry)).toEqual(["local", "name", "by", "at"]);
        }
      }
    }
    expect(fs.readdirSync(folder)).toEqual(before.list);
    expect(fs.statSync(folder).mtimeMs).toBe(before.stat);
    const after = fs.statSync(path.join(folder, "a.txt"));
    expect([after.mtimeMs, after.size, after.ctimeMs]).toEqual([before.file.mtimeMs, before.file.size, before.file.ctimeMs]);
    expect(fs.existsSync(path.join(s.files, "no"))).toBe(false);
    expect(fs.existsSync(path.join(process.env.HOME ?? "/nonexistent", "dp-test-nowhere-element"))).toBe(false);
    // Attaching never stores a file: the attachment store holds nothing.
    expect(fs.existsSync(path.join(s.dir, "architecture", "attachments"))).toBe(false);
  });

  it("a missing file is stored, but opening it says so", async () => {
    const s = setup();
    const ghost = path.join(s.files, "ghost.pdf");
    await s.attach(ghost);
    const r = await s.c.post("/api/open-local", { path: ghost });
    expect(r.status).toBe(422);
    expect(s.opener.calls).toEqual([]);
  });
});

describe("a hub", () => {
  it("never offers to open a file or to save added types, even when it is handed an opener", async () => {
    const hubDir = tmpDir();
    initHub(hubDir);
    const opener = stubOpener();
    const { app } = createHubApp(hubDir, { opener });
    const hc = new Client("", {}, app, { "X-DP-Project": DEMO_PROJECT_ID }).from("127.0.0.1").header("X-DP-Open", "1");
    expect((await ok(hc.get("/api/state"))).can.openLocal).toBe(false);
    const types = await ok(hc.get("/api/attachments/open-types"));
    expect(types).toMatchObject({ canOpen: false, canSave: false });
    const save = await hc.put("/api/attachments/open-types", { added: ["drawio"] });
    expect(save.status).toBe(403);
    expect((await hc.post("/api/code/open-local", { path: "sample_code/api/accounts.py" })).json().detail).toBe(NOT_HERE);
    expect(opener.calls).toEqual([]);
  });
});
