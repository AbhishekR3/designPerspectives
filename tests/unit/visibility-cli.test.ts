/** `--as ROLE` on the commands that write what others read (Wave 19, SEC-04): the static export, the CSV, `dp context` and `dp bmo run` for a role with a "Cannot see" list, when a role must be named, and what `dp roles list` says of the list. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultSettings } from "../../src/assistant/settings.js";
import { Drafts } from "../../src/core/drafts.js";
import { exportCsv } from "../../src/core/exportCsv.js";
import * as ops from "../../src/core/modelEdits.js";
import { BANK_DIR, initProject, Project } from "../../src/core/project.js";
import { changeRules } from "../../src/core/rules/settings.js";
import { acceptRoles, presetRoles, rolesPath, saveRoles, serializeRoles } from "../../src/core/roles.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { ExportRefused, type ExportOptions, type ExportResult } from "../../src/export/exportHtml.js";
import { formatReport, readAnswers } from "../../src/export/exportReport.js";
import { materialise } from "../../src/export/materialise.js";
import type { ChecklistResponse, CommentList, Decision, Diagram, FindingsResponse, MetricsResponse } from "../../src/shared/types.js";
import { client, ok, tmpDir, writeAcceptedSettings } from "./helpers.js";
import { dp, filesWith, gitCommit, runExport, snapshotOfFolder, stateOf } from "./exportFixture.js";
import { byHand, SECRET, shop } from "./visibleFixture.js";

afterEach(() => vi.unstubAllEnvs());

/** The presets and a guest who cannot see `cannotSee`. */
const withGuest = (cannotSee: string[]) =>
  [...presetRoles(), { id: "guest", name: "Outside guest", permissions: ["open", "commit"] as const, defaultLens: "architect", cannotSee }].map((r) => ({ ...r, permissions: [...r.permissions] }));

/** Roles saved the way the page saves them: written and accepted. */
const useRoles = (root: string, cannotSee: string[]) => saveRoles(root, withGuest(cannotSee), null);

const LIST = [...SECRET.cannotSee];

/** A shop whose vault the guest cannot see, with a comment and a checklist item on it and on the web part. */
async function guarded(cannotSee: string[] = LIST): Promise<string> {
  const { root } = shop();
  const c = client(root);
  for (const id of ["vault", "web"]) {
    await ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id }, text: `A word on ${id === "vault" ? "the safe" : id}`, author: "Ada" }));
    await ok(c.post("/api/checklist", { kind: "task", text: `Look at ${id === "vault" ? "the safe" : id}`, target: { type: "element", id } }));
  }
  useRoles(root, cannotSee);
  return root;
}

/** What names the vault or the keys in it, by name, by ID, in the ID of a line, by path, or by the flow that is only about them. */
const HIDDEN = /The vault|"vault"|--vault|vault--|vault's|src\/vault|The keys|"keys"|--keys|keys--|lib\/keys|src\/sign|Unlock|Lock the|Lose the/;

/** What the data files of an export say of something hidden: the file, and the text around the first word in it. */
const saying = (r: ExportResult) =>
  [...r.files].flatMap(([f, b]) => {
    const text = b.toString("utf8");
    const at = f.startsWith("data/") ? text.search(HIDDEN) : -1;
    return at < 0 ? [] : [`${f}: ${text.slice(Math.max(0, at - 60), at + 60)}`];
  });

const answer = <T>(r: ExportResult, apiPath: string): T => readAnswers(r.files).answers.get(apiPath) as T;

const refusal = async (o: () => unknown): Promise<string> => {
  try {
    await o();
  } catch (e) {
    expect(e).toBeInstanceOf(ExportRefused);
    return (e as Error).message;
  }
  throw new Error("It was not refused.");
};

describe("the demo, exported for a role that cannot see two of its systems", () => {
  const CANNOT_SEE = ["Access: Closed", "nothing has this tag"];

  /** The demo with everything it ships, two of its parts tagged, and the names and IDs of all that is hidden then. */
  function demo(): { root: string; words: string[] } {
    const root = tmpDir();
    initProject(root, { demo: true, from: BANK_DIR });
    const p = new Project(root);
    p.edit((ws, sc) => {
      sc.tagGroups.push({ name: "Access", values: ["Closed", "Open"].map((name) => ({ name, color: "#aabbcc" })) });
      for (const id of ["analytics-platform", "payments-service"]) ops.updateElement(ws, sc, id, { tags: { Access: "Closed" } });
    });
    useRoles(root, CANNOT_SEE);
    const { hidden } = sightOf(p, { role: "guest", name: "Guest", cannotSee: CANNOT_SEE }).see(p);
    const idx = ops.buildIndex(p.workspace);
    const elements = [...hidden.elements];
    const decisions = p.decisions.filter((d) => hidden.decisions.has(d.file)).map((d) => d.title);
    expect(decisions.length).toBeGreaterThan(0);
    return { root, words: [...elements, ...elements.map((id) => idx.elements.get(id)!.name), ...hidden.relationships, ...decisions] };
  }

  it("holds none of their names and IDs in any byte of any file, while the export for a role without a list holds each of them", async () => {
    const { root, words } = demo();
    expect(words.length).toBeGreaterThan(30);
    const all = { with: ["metrics", "checklist"] };
    const guest = await runExport(root, { ...all, as: "guest" });
    expect(words.filter((w) => filesWith(guest.files, w).length > 0)).toEqual([]);
    const architect = await runExport(root, { ...all, as: "architect" });
    expect(words.filter((w) => filesWith(architect.files, w).length === 0)).toEqual([]);
    expect(stateOf(guest.files).elements.length).toBeLessThan(stateOf(architect.files).elements.length);
  });
});

describe("dp export html --as", () => {
  it("leaves the hidden parts out of every answer, and marks what is shown as a part of the whole", async () => {
    const root = await guarded();
    const r = await runExport(root, { as: "guest", with: ["metrics", "checklist"] });
    expect(saying(r)).toEqual([]);
    const state = stateOf(r.files);
    expect(state.partial).toMatchObject({ role: "Outside guest", elements: expect.arrayContaining(["orders", "payments", "bank"]), flows: [state.flows[0]!.key] });
    expect(state.elements.map((e) => e.id).sort()).toEqual(["api", "bank", "customer", "orders", "page", "payments", "shop", "web"]);
    expect(state.flows.map((f) => f.title)).toEqual(["Buy"]);
    expect(answer<Decision[]>(r, "/decisions").map((d) => d.id)).toEqual(["0001", "0003", "0004"]);
    const inside = answer<Diagram>(r, "/diagrams/containers-shop");
    expect(inside.nodes.map((n) => n.id).sort()).toEqual(["api", "customer", "web", "bank"].sort());
    expect(JSON.stringify(answer<MetricsResponse>(r, "/metrics").levels)).toContain('"api"');
    // The same export for somebody who sees everything has all of it, so the words above are the right ones.
    const whole = await runExport(root, { as: "architect", with: ["metrics", "checklist"] });
    expect(saying(whole).length).toBeGreaterThan(5);
    expect(stateOf(whole.files).partial).toBeUndefined();
  });

  it("a comment on a hidden part stays without saying what it is on, and a checklist item about one is left out", async () => {
    const root = await guarded();
    const r = await runExport(root, { as: "guest", with: ["checklist"] });
    const { threads } = answer<CommentList>(r, "/comments");
    expect(threads.map((t) => [t.text, t.target]).sort()).toEqual([
      ["A word on the safe", { type: "hidden" }],
      ["A word on web", { type: "element", id: "web" }],
    ]);
    expect(answer<ChecklistResponse>(r, "/checklist").items.map((i) => i.text)).toEqual(["Look at web"]);
  });

  it("a comment that is placed on a file of a hidden part does not say which", async () => {
    const root = await guarded();
    const c = client(root);
    for (const [text, id] of [
      ["Look in here", "file:src/vault/keys.ts"],
      ["And in here", "file:src/orders/o.ts"],
    ])
      await ok(c.post("/api/comments", { kind: "comment", target: { type: "diagram", id: "components-api" }, text, author: "Ada", anchor: { id, dx: 1, dy: 2 }, position: { x: 1, y: 2 } }));
    const [guest, whole] = [await runExport(root, { as: "guest" }), await runExport(root, { as: "architect" })];
    expect(saying(guest)).toEqual([]);
    const anchors = (r: ExportResult) => Object.fromEntries(answer<CommentList>(r, "/comments").threads.map((t) => [t.text, t.anchor?.id]));
    expect(anchors(guest)).toMatchObject({ "Look in here": undefined, "And in here": "file:src/orders/o.ts" });
    expect(anchors(whole)).toMatchObject({ "Look in here": "file:src/vault/keys.ts" });
  });

  it("the checks look at the whole model, so nothing untrue is said of what a role sees in part", async () => {
    const root = await guarded();
    // A list of receipts that the orders read and the vault makes: of the parts that the guest sees, nothing makes it.
    new Project(root).edit((ws, sc) => {
      const store = ops.createElement(ws, { kind: "container", name: "Store", parentId: "shop" });
      ops.updateElement(ws, sc, store, { data: [{ name: "receipts", kind: "table" }] });
      for (const [from, letter] of [
        ["orders", "R"],
        ["vault", "C"],
      ] as const) {
        const id = ops.createRelationship(ws, { sourceId: from, destinationId: store, description: `Receipts of ${from}` });
        ops.updateRelationship(ws, id, { dataAccess: [{ asset: "receipts", ops: letter }] });
      }
      changeRules(sc, { presets: { data: true } });
    });
    const say = (r: ExportResult) =>
      answer<FindingsResponse>(r, "/findings")
        .findings.map((f) => f.id)
        .sort();
    const [guest, whole] = [say(await runExport(root, { as: "guest" })), say(await runExport(root, { as: "architect" }))];
    expect(guest.length).toBeGreaterThan(0);
    expect(guest.filter((id) => !whole.includes(id))).toEqual([]);
    expect(whole.length).toBeGreaterThan(guest.length);
    // Without the line that makes them, everybody is told.
    new Project(root).edit((ws) => void ops.deleteRelationship(ws, "vault--store"));
    for (const as of ["guest", "architect"]) expect(say(await runExport(root, { as })).filter((id) => id.startsWith("data/nobody-creates"))).toHaveLength(1);
  });

  it("an earlier commit hides what main hides now, also where the tag was not there yet", async () => {
    const root = await guarded();
    const tagged = fs.readFileSync(path.join(root, "architecture", "workspace.json"), "utf-8");
    new Project(root).edit((ws, sc) => void ops.updateElement(ws, sc, "vault", { tags: { Access: null } }));
    fs.rmSync(rolesPath(root)); // the commit has no roles of its own, and no reason to ask for one
    const sha = gitCommit(root, "Before the tag", "2026-11-01T10:00:00Z");
    fs.writeFileSync(path.join(root, "architecture", "workspace.json"), tagged);
    useRoles(root, LIST);
    const r = await runExport(root, { as: "guest", version: `ref:${sha}`, with: ["metrics", "checklist"] });
    expect(saying(r)).toEqual([]);
    expect(stateOf(r.files).elements.map((e) => e.id)).toContain("web");
    expect(saying(await runExport(root, { as: "architect", version: `ref:${sha}` })).length).toBeGreaterThan(0);
    // With no model on disk nothing says what is hidden now, so there is no export for this role.
    fs.rmSync(path.join(root, "architecture", "workspace.json"));
    expect(await refusal(() => runExport(root, { as: "guest", version: `ref:${sha}` }))).toMatch(/worked out from the model as it is now, and there is no model on disk/);
  });

  it("a role without a list gets the same bytes as in a project where no role has one", async () => {
    const root = await guarded([]);
    const before = await runExport(root, { as: "architect", with: ["metrics", "checklist"] });
    useRoles(root, LIST);
    const after = await runExport(root, { as: "architect", with: ["metrics", "checklist"] });
    const bytes = (r: ExportResult) => Object.fromEntries([...r.files].map(([f, b]) => [f, b.toString("base64")]));
    expect(bytes(after)).toEqual(bytes(before));
  });

  it("removes its temporary folders, also when it is refused halfway", async () => {
    const root = await guarded();
    // A temporary folder of this test's own: other tests export at the same time.
    const own = tmpDir();
    vi.stubEnv("TMPDIR", own);
    const leftOver = () => fs.readdirSync(own).filter((n) => n.startsWith("dp-export-")).length;
    await runExport(root, { as: "guest" });
    expect(leftOver()).toBe(0);
    const mat = materialise(root, { version: "main", choices: { with: new Set(), without: new Set() }, rule: SECRET });
    expect(leftOver()).toBe(2); // the whole version and the one that the role sees
    mat.cleanup();
    expect(leftOver()).toBe(0);
    // Two parts with one ID: nothing says which of them is hidden, so there is no export for this role, and nothing stays behind.
    byHand(new Project(root), (ws) => (ws.model.softwareSystems[0].containers.find((c: { id: string }) => c.id === "web").id = "vault"));
    for (const run of [() => runExport(root, { as: "guest" }), () => exportCsv({ root, as: "guest" })]) expect(await refusal(run)).toMatch(/Two objects of the model share an ID/);
    expect(dp("context", "api", root, "--as", "guest")).toMatchObject({ status: 1, stdout: "", stderr: expect.stringContaining("Two objects of the model share an ID") });
    expect(leftOver()).toBe(0);
  });

  it("changes nothing in the project, and gives the same bytes twice", async () => {
    const root = await guarded();
    const before = snapshotOfFolder(root);
    const twice = [await runExport(root, { as: "guest" }), await runExport(root, { as: "guest" })].map((r) => [...r.files].map(([f, b]) => [f, b.toString("base64")]));
    expect(twice[0]).toEqual(twice[1]);
    expect(snapshotOfFolder(root)).toEqual(before);
  });

  it("the report names the role, what it cannot see, the entries that match nothing, and says who reads the files anyway", async () => {
    const root = await guarded([...LIST, "Access: Gone"]);
    const { report } = await runExport(root, { as: "outside GUEST" }); // by its name, whatever the letters
    const text = formatReport(report);
    expect(text).toContain("Exported as Outside guest (guest).");
    expect(text).toContain("It cannot see: Access: Gone, Access: Secret.");
    expect(text).toMatch(/Matches nothing in this version.*: Access: Gone\./);
    expect(text).toContain("People who have the repository can still read every file in it.");
    expect(text).not.toMatch(/not enforced/i);
    const whole = formatReport((await runExport(root, { as: "architect" })).report);
    expect(whole).toContain("so it sees everything in the model");
    expect(whole).not.toContain("It cannot see");
  });
});

describe("which role it is for", () => {
  /** Each command in process, as the CLI calls it. */
  const each = (root: string, o: Partial<ExportOptions> = {}) => [() => runExport(root, o), () => exportCsv({ root, as: o.as ?? null, version: o.version ?? "main" })];

  it("must be said as soon as a role has a list, and the refusal names the roles", async () => {
    const root = await guarded();
    for (const run of each(root)) expect(await refusal(run)).toMatch(/--as ROLE, one of .*architect \(.*guest \(Outside guest, cannot see Access: Secret\)/);
    useRoles(root, []);
    for (const run of each(root)) await run();
  });

  it("is a role of the project", async () => {
    const root = await guarded();
    for (const run of each(root, { as: "stranger" })) expect(await refusal(run)).toMatch(/There is no role "stranger" in this project\. Roles: .*guest \(Outside guest\)/);
  });

  it("is not taken while the roles on disk are not the accepted ones, whichever of the two has the list", async () => {
    const root = await guarded();
    // On disk without the list, accepted with it: a pull that takes the list away opens nothing.
    fs.writeFileSync(rolesPath(root), serializeRoles(withGuest([])));
    for (const as of [undefined, "guest", "architect"]) for (const run of each(root, { as })) expect(await refusal(run)).toMatch(/dp roles accept/);
    // The other way round: a list that nobody accepted here yet.
    useRoles(root, []);
    fs.writeFileSync(rolesPath(root), serializeRoles(withGuest(LIST)));
    for (const as of [undefined, "guest", "architect"]) for (const run of each(root, { as })) expect(await refusal(run)).toMatch(/dp roles accept/);
    acceptRoles(root, null);
    for (const run of each(root, { as: "guest" })) await run();
  });

  it("must be said for a commit whose own roles have a list, and what is accepted here says what it cannot see", async () => {
    const root = await guarded();
    const sha = gitCommit(root, "With a list", "2026-11-01T10:00:00Z");
    useRoles(root, []);
    for (const run of each(root, { version: `ref:${sha}` })) expect(await refusal(run)).toMatch(/The project in commit [0-9a-f]{7} has hiding rules/);
    const r = await runExport(root, { version: `ref:${sha}`, as: "guest" });
    expect(saying(r).length).toBeGreaterThan(0); // the list was taken away, here, by somebody who may
  });

  it("the command line refuses with exit code 1 and writes nothing", async () => {
    const root = await guarded();
    const out = path.join(tmpDir(), "site");
    for (const args of [
      ["export", "html", root, "--out", out, "--yes"],
      ["export", "csv", root, "--out", `${out}.csv`],
    ]) {
      const r = dp(...args);
      expect([r.status, r.stdout]).toEqual([1, ""]);
      expect(r.stderr).toContain("--as ROLE");
    }
    expect(fs.readdirSync(path.dirname(out))).toEqual([]);
  });
});

describe("dp export csv --as", () => {
  const rows = (text: string) => text.trimEnd().split("\r\n").slice(1);

  it("has a row for what the role sees and none for the rest", async () => {
    const root = await guarded();
    const guest = exportCsv({ root, as: "guest" });
    const whole = exportCsv({ root, as: "architect" });
    expect(guest.text).not.toMatch(/vault|keys/i);
    expect(rows(whole.text).filter((l) => /vault|keys/i.test(l))).toHaveLength(2);
    // Every row of the role's is a row of the whole, in the same order.
    expect(rows(guest.text)).toEqual(rows(whole.text).filter((l) => !/vault|keys/i.test(l)));
    expect(guest.rows).toBe(rows(guest.text).length);
  });

  it("the file, and the CSV of an earlier commit from before the tag", async () => {
    const root = await guarded();
    const file = path.join(tmpDir(), "elements.csv");
    exportCsv({ root, as: "guest", out: file });
    expect(fs.readFileSync(file, "utf-8")).toBe(`\ufeff${exportCsv({ root, as: "guest" }).text}`);
    const p = new Project(root);
    p.edit((ws, sc) => void ops.updateElement(ws, sc, "vault", { tags: { Access: null } }));
    const sha = gitCommit(root, "Before the tag", "2026-11-01T10:00:00Z");
    p.undo();
    expect(new Project(root).workspace.model.softwareSystems[0]!.containers!.some((c) => c.id === "vault")).toBe(true);
    expect(exportCsv({ root, as: "guest", version: `ref:${sha}` }).text).not.toMatch(/vault|keys/i);
    expect(exportCsv({ root, as: "architect", version: `ref:${sha}` }).text).toMatch(/vault/i);
  });
});

describe("dp roles list", () => {
  it("shows the list of a role, the permissions that it takes away and the entries that match nothing", async () => {
    const root = await guarded([...LIST, "Access: Gone"]);
    const r = dp("roles", "list", root);
    expect(r.status, r.stderr).toBe(0);
    const lines = r.stdout.split("\n");
    const at = lines.findIndex((l) => l.includes("(guest)"));
    expect(lines[at]).toMatch(/Outside guest \(guest\): open; .*cannot see Access: Gone, Access: Secret$/);
    expect(lines[at + 1]).toMatch(/Not given .* although the role names it: commit\.$/);
    expect(lines[at + 2]).toMatch(/Matches nothing in the model now: Access: Gone\.$/);
    expect(r.stdout.match(/Matches nothing/g)).toHaveLength(1);
  });

  it("says that the entries were not checked when the model cannot be read", async () => {
    const root = await guarded();
    fs.writeFileSync(path.join(root, "architecture", "workspace.json"), "{");
    expect(dp("roles", "list", root).stdout).toMatch(/was not checked: the model cannot be read/);
  });
});

// Each of them starts dp several times.
describe("dp context --as and dp bmo run --as", { timeout: 60_000 }, () => {
  /** The shop with code in it: the vault's folder lies inside the code path of `api`. */
  async function withCode(): Promise<string> {
    const root = await guarded();
    for (const [file, text] of [
      ["src/orders/place.ts", "export const placeOrder = () => 1;\n"],
      ["src/vault/keys.ts", "export const openTheVault = () => 2;\n"],
    ] as const) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
    return root;
  }
  const handoff = (root: string) => path.join(root, "architecture", "import", "handoff", "bmo");
  const WORDS = new RegExp(`${HIDDEN.source}|openTheVault`);

  it("the pack holds nothing of the hidden parts, and says who it was built for", async () => {
    const root = await withCode();
    for (const [target, ...more] of [["api", "--code"], ["shop"], ["containers-shop", "--for", "review"], ["orders", "--json"]] as const) {
      const guest = dp("context", target, root, ...more, "--as", "guest");
      expect(guest.status, guest.stderr).toBe(0);
      expect(WORDS.exec(guest.stdout)?.[0] ?? null, target).toBeNull();
      if (more[0] === "--json") expect(JSON.parse(guest.stdout).builtFor).toBe("Outside guest");
      else expect(guest.stdout.split("Built for Outside guest: parts you cannot see are left out.")).toHaveLength(2); // said once
      const whole = dp("context", target, root, ...more, "--as", "architect");
      expect(whole.stdout, target).toMatch(WORDS);
      expect(whole.stdout).not.toContain("Built for");
    }
    expect(dp("context", "api", root, "--code", "--as", "guest").stdout).toContain("placeOrder");
  });

  it("a hidden object is not known, by ID, by name or by its diagram, just like one that is not there", async () => {
    const root = await withCode();
    const said = (target: string) => {
      const r = dp("context", target, root, "--as", "guest");
      return [r.status, r.stdout, r.stderr.replaceAll(target, "X")];
    };
    const invented = said("no-such-thing");
    expect(invented[0]).toBe(1);
    for (const target of ["vault", "The vault", "components-vault", "orders--vault"]) {
      expect(said(target)).toEqual(invented);
      expect(dp("context", target, root, "--as", "architect").status).toBe(0);
    }
  });

  it("a role must be named, and be one of the project", async () => {
    const root = await withCode();
    for (const args of [
      ["context", "api", root],
      ["bmo", "run", "explain", root, "--element", "api"],
    ]) {
      const r = dp(...args);
      expect([r.status, r.stdout]).toEqual([1, ""]);
      expect(r.stderr).toMatch(/--as ROLE, one of .*guest \(Outside guest/);
      expect(dp(...args, "--as", "stranger").stderr).toMatch(/There is no role "stranger"/);
    }
    useRoles(root, []);
    expect(dp("context", "api", root).status).toBe(0);
  });

  it("a prompt for one's own agent is built from what the role sees, and dP reads no answer from the project's folder for it", async () => {
    const root = await withCode();
    const run = (...args: string[]) => dp("bmo", "run", "explain", root, "--element", "api", "--as", "guest", ...args);
    const preview = run("--show-prompt");
    expect(preview.status).toBe(1); // nothing is written without --yes-send
    expect(preview.stderr).toContain("Built for Outside guest: parts you cannot see are left out.");
    expect(preview.stderr).toContain("placeOrder");
    expect(WORDS.exec(preview.stderr)?.[0] ?? null).toBeNull();
    const sent = run("--yes-send");
    expect(sent.status, sent.stderr).toBe(0);
    const prompt = fs.readFileSync(path.join(handoff(root), "prompt.md"), "utf-8");
    expect(prompt).toContain("Built for Outside guest: parts you cannot see are left out.");
    expect(WORDS.exec(prompt)?.[0] ?? null).toBeNull();
    fs.writeFileSync(path.join(handoff(root), "result.json"), "{}");
    const read = run("--read-result");
    expect([read.status, read.stdout]).toEqual([1, ""]);
    expect(read.stderr).toContain("This needs someone who can see the whole project.");
    // The other way round: for a role that sees everything both are as they were.
    const again = () => dp("bmo", "run", "explain", root, "--element", "api", "--as", "architect", "--yes-send");
    expect(again().stderr).toContain("result.json holds an agent's answer to another prompt");
    fs.rmSync(path.join(handoff(root), "result.json"));
    const whole = again();
    expect(whole.stdout).toContain("result.json");
    expect(fs.readFileSync(path.join(handoff(root), "prompt.md"), "utf-8")).toMatch(WORDS);
  });

  it("the command backend is refused for a role with a list, and its program does not start", async () => {
    const root = await withCode();
    const ran = path.join(root, "ran.txt");
    writeAcceptedSettings(root, {
      ...defaultSettings(),
      enabled: true,
      backend: "command",
      command: { argv: [process.execPath, "-e", `require("fs").writeFileSync(${JSON.stringify(ran)}, "x")`], timeoutSeconds: 30 },
    });
    const r = dp("bmo", "run", "explain", root, "--element", "api", "--as", "guest", "--yes-send");
    expect([r.status, r.stdout]).toEqual([1, ""]);
    expect(r.stderr).toContain("This needs someone who can see the whole project.");
    expect(fs.existsSync(ran)).toBe(false);
    dp("bmo", "run", "explain", root, "--element", "api", "--as", "architect", "--yes-send");
    expect(fs.existsSync(ran)).toBe(true);
  });

  it("a draft is shown without what main hides", async () => {
    const root = await withCode();
    const drafts = new Drafts(new Project(root), "Ada");
    const id = drafts.create("Open it");
    drafts.get(id).edit((ws, sc) => void ops.updateElement(ws, sc, "vault", { tags: { Access: "Open" } }));
    const args = ["bmo", "run", "explain", root, "--element", "shop", "--draft", id, "--show-prompt"];
    const guest = dp(...args, "--as", "guest");
    expect(guest.stderr).toContain("The api");
    expect(WORDS.exec(guest.stderr)?.[0] ?? null).toBeNull();
    expect(dp(...args, "--as", "architect").stderr).toMatch(WORDS);
  });
});
