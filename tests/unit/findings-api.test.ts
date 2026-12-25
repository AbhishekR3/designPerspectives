/** The findings routes: the version shown (main, a draft, a git ref), acknowledge and clear, undo and apply, permissions, read-only, refusals, no absolute path, and the home page's item. */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CODE_KEY, KEY_CODE_KEY } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { changeRules } from "../../src/core/rules/settings.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import { isGap } from "../../src/shared/rules.js";
import type { AttentionItem, Finding, FindingsResponse } from "../../src/shared/types.js";
import { isoDay } from "../../src/shared/decisionAlerts.js";
import { toLookAt } from "../../ui/src/common/findingsText.js";
import { brokenShop, byHand, check, put } from "./findingsFixture.js";
import { client, Client, demoDir, ok, type TestUser } from "./helpers.js";

const get = (c: Client): Promise<FindingsResponse> => ok(c.get("/api/findings"));
const of = (r: FindingsResponse, rule: string): Finding => r.findings.find((f) => f.rule === rule)!;
const ack = (c: Client, f: { id: string }, reason = "Known.") => c.post("/api/findings/acknowledge", { finding: f.id, reason });
const rulesNotChecked = (r: FindingsResponse) => new Set(r.notChecked.flatMap((n) => n.rules));
const stored = (dir: string) => fs.readFileSync(path.join(dir, "architecture", "workspace.json"), "utf-8");

const hasGit = spawnSync("git", ["--version"]).status === 0;
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "ignore" });

describe("GET /api/findings", () => {
  it("gives on main the findings dp check has, with no absolute path", async () => {
    const dir = brokenShop();
    const r = await get(client(dir));
    expect(r.findings.map((f) => f.id).sort()).toEqual(
      check(dir)
        .findings.map((f) => f.id)
        .sort(),
    );
    expect(r.stale).toEqual([]);
    const text = JSON.stringify(r);
    expect(text).not.toContain(dir);
    expect(text).not.toContain(fs.realpathSync(dir));
  });

  it("checks a draft against its own model, and leaves the store's own rules to the main model", async () => {
    const dir = brokenShop();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const draft = c.at(`draft:${id}`);
    await ok(draft.patch("/api/elements/api", { codePaths: ["src/api", "src/draft-only-missing"] }));
    const r = await get(draft);
    expect(r.findings.some((f) => f.rule === "code/path-missing" && f.title.includes("src/draft-only-missing"))).toBe(true);
    expect((await get(c)).findings.some((f) => f.title.includes("src/draft-only-missing"))).toBe(false);
    expect(r.findings.some((f) => f.rule === "attachment/missing")).toBe(true);
    expect(r.findings.some((f) => f.rule === "attachment/unused" || f.rule === "attachment/store-near-cap")).toBe(false);
    expect(r.notChecked.find((n) => n.rules.includes("attachment/unused"))?.reason).toContain("main model only");
    expect(rulesNotChecked(r).has("attachment/missing")).toBe(false);
  });

  it.skipIf(!hasGit)("at a git ref checks the model and the code there, and says what it cannot", async () => {
    const dir = brokenShop();
    // One of the checklist's rules about the code import, whose files are not kept with a commit's model.
    new Project(dir).edit((_ws, sc) => changeRules(sc, { overrides: { "level-c1": { off: false } } }));
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "architecture", "src");
    git(dir, "commit", "-q", "-m", "first");
    fs.rmSync(path.join(dir, "src", "api", "a.ts"));
    const c = client(dir);
    const r = await get(c.at("ref:HEAD"));
    // The file is still in the commit, so its key code finding is the name that is not in it, not a missing file.
    expect(r.findings.some((f) => f.rule === "key-code/name-missing")).toBe(true);
    expect(r.findings.some((f) => f.rule.startsWith("attachment/") || f.rule === "code/unmapped")).toBe(false);
    for (const rule of ["attachment/unused", "attachment/missing", "attachment/store-near-cap", "code/unmapped", "decision/assumption-gone", "level-c1"])
      expect(rulesNotChecked(r).has(rule), rule).toBe(true);
    expect(JSON.stringify(r)).not.toContain(fs.realpathSync(dir));
    const refused = await ack(
      c.at("ref:HEAD"),
      r.findings.find((f) => f.severity === "warning")!,
    );
    expect(refused.status).toBe(403);
  });
});

describe("acknowledge and clear", () => {
  it("stores the reason on the finding's own target with the server's date and name, answers the new list, and can be undone", async () => {
    const dir = brokenShop();
    const c = client(dir);
    const f = of(await get(c), "code/path-missing");
    const after: FindingsResponse = await ok(ack(c, f, "  Moving soon. "));
    const got = after.findings.find((x) => x.id === f.id)!;
    expect(got.acknowledged).toMatchObject({ reason: "Moving soon.", date: isoDay() });
    expect(got.acknowledged!.by).toBeTruthy();
    expect(stored(dir)).toContain(f.id);
    await ok(c.post("/api/undo"));
    expect(of(await get(c), "code/path-missing").acknowledged).toBeUndefined();
    await ok(c.post("/api/redo"));
    const cleared: FindingsResponse = await ok(c.post("/api/findings/clear", { finding: f.id }));
    expect(cleared.findings.find((x) => x.id === f.id)!.acknowledged).toBeUndefined();
    expect(stored(dir)).not.toContain(f.id);
    expect((await c.post("/api/findings/clear", { finding: f.id })).status).toBe(422);
  });

  it("in a draft stays in the draft until the draft is applied", async () => {
    const dir = brokenShop();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const draft = c.at(`draft:${id}`);
    const f = of(await get(draft), "code/path-hidden");
    await ok(ack(draft, f));
    expect(of(await get(draft), "code/path-hidden").acknowledged).toBeTruthy();
    expect(of(await get(c), "code/path-hidden").acknowledged).toBeUndefined();
    await ok(c.post(`/api/drafts/${id}/apply`, {}));
    expect(of(await get(c), "code/path-hidden").acknowledged?.reason).toBe("Known.");
    await ok(c.post("/api/findings/clear", { finding: f.id }));
    expect(of(await get(c), "code/path-hidden").acknowledged).toBeUndefined();
  });

  it("clears a stale acknowledgement", async () => {
    const c = client(brokenShop());
    const f = of(await get(c), "data/nobody-creates");
    await ok(ack(c, f));
    await ok(c.patch("/api/elements/cards", { data: [] }));
    const r = await get(c);
    expect(r.stale.map((s) => s.finding)).toEqual([f.id]);
    expect((await ok(c.post("/api/findings/clear", { finding: f.id }))).stale).toEqual([]);
  });

  it("refuses an error, a finding that is gone, a missing reason, and a target or a name sent by the client", async () => {
    const dir = brokenShop();
    const c = client(dir);
    const f = of(await get(c), "code/path-missing");
    for (const extra of [{ target: { type: "project" } }, { by: "Someone" }, { date: "2000-01-01" }]) {
      const r = await c.post("/api/findings/acknowledge", { finding: f.id, reason: "x", ...extra });
      expect(r.status, r.text).toBe(422);
    }
    expect((await ack(c, f, "   ")).status).toBe(422);
    expect((await ack(c, f, "x".repeat(1001))).status).toBe(422);
    const gone = await ack(c, { id: "code/path-missing:0000000000-0000000000" });
    expect(gone.status).toBe(404);
    expect(gone.json().detail).toContain("That finding is gone");
    expect(stored(dir)).not.toContain("dp.acks");
    // A relationship whose end is not in the model is an error: fix it, it cannot be acknowledged.
    const file = path.join(dir, "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf-8"));
    const people = ws.model.people as { relationships: { destinationId: string }[] }[];
    people[0]!.relationships[0]!.destinationId = "nobody";
    fs.writeFileSync(file, JSON.stringify(ws));
    const error = of(await get(c), "connection/missing-end");
    const r = await ack(c, error);
    expect(r.status).toBe(422);
    expect(r.json().detail).toContain("cannot be acknowledged");
  });

  it("is refused on a read-only server, which still lists the findings", async () => {
    const dir = brokenShop();
    const c = client(dir, { readOnly: true });
    const f = of(await get(c), "code/path-missing");
    expect((await ack(c, f)).status).toBe(403);
    expect((await c.post("/api/findings/clear", { finding: f.id })).status).toBe(403);
  });

  it("takes `edit` on main and `draft.edit` in a draft", async () => {
    const role = (id: string, permissions: ProjectPermission[]): RoleDef => ({ id, name: id, permissions, defaultLens: "architect", cannotSee: [] });
    const dir = brokenShop();
    saveRoles(dir, [...presetRoles(), role("drafter", ["open", "draft.create", "draft.edit"])], null);
    const users: TestUser[] = [
      { name: "dee", role: "drafter" },
      { name: "vic", role: "viewer" },
    ];
    const base = client(dir, { users });
    const [dee, vic] = [await base.as("dee"), await base.as("vic")];
    const f = of(await get(dee), "code/path-missing");
    const onMain = await ack(dee, f);
    expect(onMain.status).toBe(403);
    expect(onMain.json().detail).toContain("`edit`");
    expect((await ack(vic, f)).status).toBe(403);
    const { id } = await ok(dee.post("/api/drafts", { title: "Dee's" }));
    const r: FindingsResponse = await ok(ack(dee.at(`draft:${id}`), f));
    expect(r.findings.find((x) => x.id === f.id)!.acknowledged!.by).toBe("dee");
    expect((await ack(vic.at(`draft:${id}`), f)).status).toBe(403);
  });
});

describe("the home page", () => {
  const item = async (c: Client) => (await ok(c.get("/api/home"))).attention.find((a: { kind: string }) => a.kind === "finding");

  it("counts the warnings nobody acknowledged, names the first, links to the page and says what it does not check", async () => {
    const dir = brokenShop();
    const c = client(dir);
    const open = check(dir, { keyCode: undefined }).findings.filter((f) => f.severity === "warning" && !f.acknowledged);
    const before = await item(c);
    expect(before).toMatchObject({ severity: "info", target: { type: "page", id: "findings" } });
    expect(before.text).toBe(`${open.length} findings to look at: ${open[0]!.title} (key code is checked on the Findings page)`);
    expect(before.text).not.toContain(dir);
    expect((await ok(c.get("/api/home"))).projects[0].problems.warnings).toBe(open.length);
    const f = of(await get(c), "code/path-hidden");
    await ok(ack(c, f));
    expect((await item(c)).text).toMatch(new RegExp(`^${open.length - 1} findings to look at: `));
  });

  it("leaves the empty fields out of the number: a new box has several, and none of them is something wrong", async () => {
    const dir = brokenShop();
    const before = await item(client(dir));
    byHand(dir, (_, idx) => {
      for (const el of idx.elements.values()) Object.assign(el, { description: null, technology: null });
      idx.rel("api--cards").technology = null;
    });
    const c = client(dir);
    const r = await get(c);
    // Five boxes without a description, three of them without a technology, and the line between two containers.
    expect(r.findings.filter((f) => isGap(f.rule) && f.severity === "warning")).toHaveLength(9);
    expect((await item(c)).text).toBe(before.text);
  });

  it("counts a rule a team made a problem with the findings, once, and as the page does", async () => {
    const dir = demoDir({ withSampleRecords: true });
    byHand(dir, (_, idx) => (idx.rel("atm--mainframe-banking-system").description = "Uses"));
    const c = client(dir);
    const items = async (): Promise<AttentionItem[]> => (await ok(c.get("/api/home"))).attention;
    expect((await items()).filter((a) => a.kind === "finding" || a.kind === "errors")).toEqual([]);
    expect(toLookAt(await get(c))).toBe(0);

    await ok(c.patch("/api/rules-settings", { overrides: { labels: { severity: "error" } } }));
    expect((await items()).filter((a) => a.kind === "errors")).toEqual([]);
    expect((await items()).find((a) => a.kind === "finding")!.text).toMatch(/^1 finding to look at: The line "ATM → Mainframe Banking System" says only "Uses"/);
    expect((await ok(c.get("/api/home"))).projects[0].problems).toEqual({ errors: 0, warnings: 1 });
    expect(toLookAt(await get(c))).toBe(1);
    // `dp check` fails for it all the same.
    expect(check(dir)).toMatchObject({ errors: ['1 line has no label or only "Uses": ATM → Mainframe Banking System.'], modelErrors: [] });
  });

  it("shows a problem of the model as that, and not among the findings", async () => {
    const dir = demoDir({ withSampleRecords: true });
    byHand(dir, (_, idx) => (idx.rel("atm--mainframe-banking-system").destinationId = "nowhere"));
    const c = client(dir);
    const home = await ok(c.get("/api/home"));
    const r = await get(c);
    expect(r.findings.filter((f) => f.severity === "error").map((f) => f.rule)).toContain("connection/missing-end");
    expect(home.attention.filter((a: AttentionItem) => a.kind === "errors")).toHaveLength(1);
    expect(home.projects[0].problems).toEqual({ errors: check(dir).modelErrors.length, warnings: toLookAt(r) });
  });

  it("has no item for the demo: its one suggestion is acknowledged, and suggestions are not listed", async () => {
    expect(await item(client(demoDir({ withSampleRecords: true })))).toBeUndefined();
  });
});

describe("when the key code takes too long to read for one look", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  /** The shop with key code of Cards in two files, read after that of the API, and a clock by which every look ends after its first file. */
  function slowShop(): { dir: string; w: Finding; v: Finding } {
    const dir = brokenShop();
    fs.writeFileSync(path.join(dir, "src", "worker", "v.ts"), "export const v = 1;\n");
    put(dir, "cards", CODE_KEY, ["src/worker"]);
    put(dir, "cards", KEY_CODE_KEY, [
      { path: "src/worker/w.ts", name: "lostW" },
      { path: "src/worker/v.ts", name: "lostV" },
    ]);
    const named = (name: string) => check(dir).findings.find((f) => f.rule === "key-code/name-missing" && f.title.includes(name))!;
    const found = { dir, w: named("lostW"), v: named("lostV") };
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (t += 60_000));
    return found;
  }

  it("acknowledges a finding the page showed, whichever element a look gets to first", async () => {
    const { dir, w } = slowShop();
    const c = client(dir);
    expect((await get(c)).findings.some((f) => f.id === w.id)).toBe(false); // the look ended before Cards
    const r = (await ok(ack(c, w))) as FindingsResponse;
    expect(r.findings.find((f) => f.id === w.id)?.acknowledged?.reason).toBe("Known.");
    expect(r.stale).toEqual([]);
    expect((await get(c)).stale).toEqual([]);
  });

  it("says that it could not look, not that the finding is gone", async () => {
    const { dir, v } = slowShop();
    const before = stored(dir);
    const r = await ack(client(dir), v);
    expect(r.status).toBe(409);
    expect(r.json().detail).toMatch(/could not look at that finding again.*takes too long to read for one look/);
    expect(stored(dir)).toBe(before);
  });
});
