/** Attacks on starting a hub project from a folder (HUB-01, Wave 15a) and on what leaves a project with interview answers (COD-17): links to files of another project, hostile model names, files where folders belong, every combination of the start options, requests of another site, and the static export and the CSV. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Client, client, ok, tmpDir } from "./helpers.js";
import { runExport } from "./exportFixture.js";
import { exportCsv } from "../../src/core/exportCsv.js";
import { initProject } from "../../src/core/project.js";
import { acceptedPath, presetRoles, serializeRoles } from "../../src/core/roles.js";
import { ONE_LINE_BAD } from "../../src/core/util.js";
import { createHubApp, HUB_FILE } from "../../src/server/hub.js";
import type { HubFoldersAnswer, InterviewCard, InterviewResponse } from "../../src/shared/types.js";

const write = (file: string, text = "x\n") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const link = (to: string, at: string) => {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(to, at);
};
/** Every file, folder and link below `dir`, with the files' text: nothing may change on a refusal. */
const tree = (dir: string): string[] =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((e) => path.join(e.parentPath, e.name))
    .sort()
    .map((p) => (fs.lstatSync(p).isFile() ? `${p}\n${fs.readFileSync(p, "utf-8")}` : p));

/** A hub with one project and a catalog whose names nobody but their own people may learn. */
function hubDir(): string {
  const dir = path.join(tmpDir(), "hub");
  initProject(path.join(dir, "deal"), { name: "Zqxdeal" });
  initProject(path.join(dir, "shared"), { name: "Zqxcatalog" });
  write(path.join(dir, HUB_FILE), JSON.stringify({ version: 1, name: "Hub", catalog: "shared", projects: [{ id: "deal", path: "deal" }] }));
  return dir;
}
const hubClient = (dir: string, opts = {}) => new Client("", {}, createHubApp(dir, opts).app);
const FOLDERS = "/api/hub/folders";
const PROJECTS = "/api/hub/projects";
const listed = async (c: Client) => (await ok(c.get(FOLDERS))) as HubFoldersAnswer;

describe("a hostile folder in the hub", () => {
  it("one whose model, sidecar, drafts, roles or list is a link out of it is not listed and cannot be started from: it would show, or be, another project", async () => {
    const dir = hubDir();
    const away = tmpDir();
    initProject(away, { name: "Zqxoutside" });
    const deal = path.join(dir, "deal", "architecture");
    const at = (name: string, rel: string) => path.join(dir, name, rel);
    const links: Record<string, () => void> = {
      model: () => link("../../deal/architecture/workspace.json", at("model", "architecture/workspace.json")),
      catalog: () => link(path.join(dir, "shared", "architecture", "workspace.json"), at("catalog", "architecture/workspace.json")),
      outside: () => link(path.join(away, "architecture", "workspace.json"), at("outside", "architecture/workspace.json")),
      hubfile: () => link("../../hub.json", at("hubfile", "architecture/workspace.json")),
      sidecar: () => {
        initProject(at("sidecar", ""), { name: "Mine" });
        fs.rmSync(at("sidecar", "architecture/designperspectives.json"), { force: true });
        link(path.join(deal, "designperspectives.json"), at("sidecar", "architecture/designperspectives.json"));
      },
      drafts: () => link(deal, at("drafts", "architecture/drafts")),
      onedraft: () => link(deal, at("onedraft", "architecture/drafts/one")),
      roles: () => link("../../deal/architecture/workspace.json", at("roles", ".dp/roles-accepted.json")),
      list: () => link("../../deal/architecture/workspace.json", at("list", ".dp/bmo-not-secret.json")),
      dangling: () => link("../../nothing.json", at("dangling", "architecture/workspace.json")),
    };
    for (const [name, make] of Object.entries(links)) {
      write(path.join(dir, name, "main.ts"));
      make();
    }
    write(path.join(dir, "plain", "main.ts"));
    // A link that stays in the folder is the folder's own business.
    initProject(path.join(dir, "inside"), { name: "Inside" });
    fs.renameSync(path.join(dir, "inside", "architecture", "workspace.json"), path.join(dir, "inside", "model.json"));
    link("../model.json", path.join(dir, "inside", "architecture", "workspace.json"));

    const c = hubClient(dir);
    const before = tree(path.dirname(dir));
    const answer = await listed(c);
    expect(answer.folders).toEqual([
      { path: "inside", model: "Inside", code: true },
      { path: "plain", model: null, code: true },
    ]);
    for (const name of Object.keys(links))
      for (const body of [{}, { template: "demo" }, { template: "copy", from: "deal" }, { adopt: true }, { adopt: true, expectModel: true }]) {
        const r = await c.post(PROJECTS, { id: `new-${name}`, path: name, ...body });
        expect(r.status, `${name} ${JSON.stringify(body)}: ${r.text}`).toBe(422);
        expect(r.json().detail).toContain("as a link that leads out of the folder");
        expect(r.text).not.toContain("Zqx");
      }
    expect(tree(path.dirname(dir))).toEqual(before);
    await ok(c.post(PROJECTS, { id: "inside", adopt: true, expectModel: true }));
  });

  it("a model's name is shown cut and on one line, in the list and in the question", async () => {
    const dir = hubDir();
    write(path.join(dir, "odd", "architecture", "workspace.json"), JSON.stringify({ name: `Pay\u202elog\u001b[31m\nin ${"x".repeat(50_000)}` }));
    write(path.join(dir, "blank", "architecture", "workspace.json"), JSON.stringify({ name: " \u0007 " }));
    for (const [name, text] of [
      ["list", "[1]"],
      ["cut", '{"name":"Zq'],
      ["empty", ""],
      ["number", '{"name":5}'],
      ["proto", '{"__proto__":{"name":"Zqx"}}'],
    ])
      write(path.join(dir, name!, "architecture", "workspace.json"), text!);
    const c = hubClient(dir);
    const { folders } = await listed(c);
    const names = Object.fromEntries(folders.map((f) => [f.path, f.model]));
    expect(names).toMatchObject({ blank: "blank", list: "list", cut: "cut", empty: "empty", number: "number", proto: "proto" });
    expect(names.odd!.startsWith("Pay log [31m in xxx")).toBe(true);
    const r = await c.post(PROJECTS, { id: "odd" });
    expect(r.status).toBe(409);
    const { detail, workspaceName } = r.json() as { detail: string; workspaceName: string };
    for (const text of [names.odd!, workspaceName, detail]) expect([ONE_LINE_BAD.test(text), text.length < 400], text.slice(0, 40)).toEqual([false, true]);
  });

  it("a file where a folder belongs is refused in words, whatever the start, and nothing is written", async () => {
    const dir = hubDir();
    write(path.join(dir, "arch", "architecture"));
    write(path.join(dir, "dp", ".dp"));
    write(path.join(dir, "both", "main.ts"));
    write(path.join(dir, "notes.txt"));
    fs.mkdirSync(path.join(dir, "model", "architecture", "workspace.json"), { recursive: true });
    const c = hubClient(dir);
    const before = tree(dir);
    for (const p of ["arch", "dp", "notes.txt", "notes.txt/new", "both/main.ts/deeper"])
      for (const body of [{}, { template: "demo" }, { template: "copy", from: "deal" }, { adopt: true, expectModel: true }]) {
        const r = await c.post(PROJECTS, { id: "new", path: p, ...body });
        expect(r.status, `${p} ${JSON.stringify(body)}: ${r.text}`).toBe(422);
        expect(tree(dir), p).toEqual(before);
      }
    const r = await c.post(PROJECTS, { id: "model", adopt: true });
    expect([r.status, tree(dir).length]).toEqual([422, before.length]);
    expect((await listed(c)).folders.map((f) => f.path)).toEqual(["both"]);
  });
});

describe("the start options in every combination", () => {
  it("a folder's own model wins over a copy and asks before it is used, its settings ask before they count, Adopt needs a model, and only a 200 changes anything", async () => {
    const dir = hubDir();
    const c = hubClient(dir);
    const bring = (root: string) => write(acceptedPath(root), serializeRoles(presetRoles().map((r) => (r.id === "viewer" ? { ...r, permissions: [...r.permissions, "edit" as const] } : r))));
    const kinds = {
      new: { model: false, brings: false, make: () => {} },
      code: { model: false, brings: false, make: (root: string) => write(path.join(root, "main.ts")) },
      model: { model: true, brings: false, make: (root: string) => initProject(root, { name: "There" }) },
      brings: { model: false, brings: true, make: (root: string) => (write(path.join(root, "main.ts")), bring(root)) },
      both: { model: true, brings: true, make: (root: string) => (initProject(root, { name: "There" }), bring(root)) },
    };
    kinds.brings.make(path.join(dir, "first"));
    const first = await c.post(PROJECTS, { id: "first" });
    expect(first.status).toBe(409);
    const right = first.json().hash as string;
    let n = 0;
    const seen = new Set<string>();
    for (const [kind, k] of Object.entries(kinds))
      for (const template of ["empty", "demo", "copy"])
        for (const adopt of [false, true])
          for (const expectModel of [false, true])
            for (const brought of k.brings ? [undefined, "0000000000000000", right] : [undefined, "0000000000000000"]) {
              const id = `p${++n}`;
              const root = path.join(dir, id);
              k.make(root);
              const what = `${kind} ${template} adopt=${adopt} expectModel=${expectModel} brought=${brought}`;
              const before = [fs.existsSync(root) ? tree(root) : null, fs.readFileSync(path.join(dir, HUB_FILE), "utf-8")];
              const r = await c.post(PROJECTS, { id, template, adopt, expectModel, brought, ...(template === "copy" ? { from: "deal" } : {}) });
              const j = r.json();
              const expected = expectModel && !k.model ? "no model" : k.model && template === "copy" ? "copy" : k.model && !adopt ? "existing" : k.brings && brought !== right ? "brought" : "made";
              seen.add(expected);
              const got =
                r.status === 200
                  ? "made"
                  : r.status === 409
                    ? j.existing
                      ? "existing"
                      : j.brought
                        ? "brought"
                        : "?"
                    : r.status === 422
                      ? /holds no model/.test(j.detail)
                        ? "no model"
                        : /a copy needs a new folder/.test(j.detail)
                          ? "copy"
                          : j.detail
                      : r.text;
              expect(got, what).toBe(expected);
              if (expected !== "made") expect([fs.existsSync(root) ? tree(root) : null, fs.readFileSync(path.join(dir, HUB_FILE), "utf-8")], what).toEqual(before);
              // What was there is kept as it was; a model that is made is the one asked for.
              else {
                for (const old of before[0] ?? []) expect(tree(root), what).toContain(old);
                const name = JSON.parse(fs.readFileSync(path.join(root, "architecture", "workspace.json"), "utf-8")).name;
                expect(name, what).toBe(k.model ? "There" : template === "demo" ? "Big Bank plc" : id);
              }
            }
    expect([...seen].sort()).toEqual(["brought", "copy", "existing", "made", "no model"]);
  });

  it("only a folder dP made is dP's to delete: one that was there, whatever was in it, is not marked", async () => {
    const dir = hubDir();
    fs.mkdirSync(path.join(dir, "bare"));
    const c = hubClient(dir);
    await ok(c.post(PROJECTS, { id: "bare" }));
    await ok(c.post(PROJECTS, { id: "fresh", path: "group/fresh" }));
    const file = JSON.parse(fs.readFileSync(path.join(dir, HUB_FILE), "utf-8")) as { projects: { id: string; madeByDp?: boolean }[] };
    expect(file.projects.map((p) => [p.id, p.madeByDp])).toEqual([
      ["deal", undefined],
      ["bare", undefined],
      ["fresh", true],
    ]);
  });
});

describe("the folder list", () => {
  it("answers no request that another site makes, and takes no parameter", async () => {
    const dir = hubDir();
    write(path.join(dir, "code", "main.ts"));
    write(path.join(path.dirname(dir), "beside", "main.ts"));
    const c = hubClient(dir);
    const answer = await listed(c);
    for (const q of ["path=..", "dir=/", "path=deal", "deeper=9"]) expect(await ok(c.get(`${FOLDERS}?${q}`)), q).toEqual(answer);
    expect(answer).toEqual({ dir, folders: [{ path: "code", model: null, code: true }], repository: null, more: 0 });
    for (const site of ["cross-site", "same-site"]) expect((await c.header("Sec-Fetch-Site", site).get(FOLDERS)).status, site).toBe(403);
    expect((await c.header("Host", "evil.example").get(FOLDERS)).status).toBe(403);
    expect((await c.header("Origin", "https://evil.example").post(PROJECTS, { id: "x" })).status).toBe(403);
    expect(fs.existsSync(path.join(dir, "x"))).toBe(false);
  });
});

describe("what leaves a project with interview answers", () => {
  it("the static export and the CSV hold no answer, note, context, person, file name or closed folder of the interview", async () => {
    const dir = tmpDir();
    initProject(dir, { name: "Shop" });
    write(path.join(dir, "package.json"), JSON.stringify({ name: "shop", dependencies: { stripe: "1", zqxpackage: "1" }, scripts: { start: "x" } }));
    write(path.join(dir, "zqxfolder", "package.json"), JSON.stringify({ name: "zqxpart", scripts: { start: "x" } }));
    const c = client(dir);
    await ok(c.post("/api/elements", { kind: "softwareSystem", name: "Shop" }));
    await ok(c.put("/api/import/intake", { system: { name: "Shop", purpose: "Zqxpurpose" } }));
    await ok(c.post("/api/import/scan"));
    const page: InterviewResponse = await ok(c.get("/api/import/interview"));
    const cards = page.sections!.flatMap((s) => s.cards);
    const card = (id: string): InterviewCard => cards.find((x) => x.id === id)!;
    await ok(
      c.put("/api/import/interview/answers", {
        answers: {
          "c1:system:Stripe": { choice: "yes", of: card("c1:system:Stripe").of, note: "Zqxnote", files: [{ code: "package.json" }, { local: "/tmp/zqxlocal.txt", name: "zqxname" }] },
          "c2:zqxpart": { choice: "dont-know", of: card("c2:zqxpart").of, note: "Zqxpartnote" },
          "about:owner": { choice: "set", values: { owner: "Zqxteam" }, of: card("about:owner").of },
        },
        context: { c1: { text: "Zqxcontext" } },
      }),
    );
    await ok(c.put("/api/import/intake", { system: { name: "Shop", purpose: "Zqxpurpose" }, ownership: "Zqxteam", mustNotOpen: ["zqxfolder/**"] }));
    await ok(c.post("/api/import/interview/build", { section: "c1" }));
    expect(tree(path.join(dir, "architecture")).join("\n")).toMatch(/Zqxcontext/);

    const { files } = await runExport(dir);
    expect(files.size).toBeGreaterThan(3);
    const own = [...files].filter(([name]) => name.startsWith("data/") || name.endsWith(".html"));
    expect(own.length).toBeGreaterThan(1);
    // Without the bytes of dp's typeface, in which any three letters can stand by chance.
    const text = (bytes: Buffer) => bytes.toString("utf8").replace(/data:font\/woff2;base64,[A-Za-z0-9+/=]+/g, "");
    for (const [name, bytes] of files) expect(/zqx/i.exec(text(bytes))?.[0], name).toBeUndefined();
    expect(own.some(([, bytes]) => /"interview"|"taken"|"mustNotOpen"/.test(bytes.toString("utf8")))).toBe(false);
    expect(/zqx/i.test(JSON.stringify(exportCsv({ root: dir })))).toBe(false);
  });
});
