/** The `dp check` and `dp diff` commands: problems in the model, its drafts and code paths, and change summaries between git refs. */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { commentDiffCounts, commentsLine } from "../../src/core/cliReports.js";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import { writeIntake } from "../../src/import/intake.js";
import { copyDemoHub } from "../../src/server/hub.js";
import type { CommentThread } from "../../src/shared/types.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
/** Room for a long result: past `maxBuffer` (1 MB when not set) Node stops the program. */
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8", maxBuffer: 16 * 1024 * 1024 });

const hasGit = spawnSync("git", ["--version"]).status === 0;
function git(dir: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "ignore" });
}

/** What `dp check` says of the demo: the rule its team switched off, a decision that links to a file on the reader's own computer, and the containers without a decision. */
const DEMO_NOTES = [
  'i Switched off in this project: "Lines follow the layers".',
  "i Decision 0006 links to ~/specs/data-masking-review.pdf, which is not on this computer.",
  "i 3 containers have no decision behind them: Single-Page Application, Mobile App, Event Stream.",
];

describe("dp check", () => {
  it("passes on the demo, warns about missing code paths, fails with --strict", async () => {
    const dir = demoDir({ withSampleRecords: true });
    const okRun = dp("check", dir);
    expect(okRun.status, okRun.stderr).toBe(0);
    // Only notes.
    expect(okRun.stdout.trim().split("\n")).toEqual([...DEMO_NOTES, "OK (2 acknowledged)"]);

    await ok(client(dir).patch("/api/elements/atm", { codePaths: ["nowhere/atm.py"] }));
    const warn = dp("check", dir);
    expect(warn.status).toBe(0);
    expect(warn.stdout).toContain('! "ATM" points to "nowhere/atm.py"');
    expect(warn.stdout.trim().split("\n").at(-1)).toBe("OK (1 warning, 2 acknowledged)");
    const strict = dp("check", dir, "--strict");
    expect([strict.status, strict.stdout.trim().split("\n").at(-1)]).toEqual([1, "Failed (1 warning, 2 acknowledged): with --strict a warning fails the check"]);
    expect(dp("validate", dir).status).toBe(0); // old name still works
  });

  it("an acknowledged warning is no warning line, passes --strict and is counted on the last line; a stale one is a note", async () => {
    const dir = demoDir({ withSampleRecords: true });
    const c = client(dir);
    await ok(c.patch("/api/elements/atm", { codePaths: ["nowhere/atm.py"] }));
    expect(dp("check", dir, "--strict").status).toBe(1);
    const { findings } = await ok(c.get("/api/findings"));
    const missing = findings.find((f: { rule: string }) => f.rule === "code/path-missing");
    await ok(c.post("/api/findings/acknowledge", { finding: missing.id, reason: "The code is elsewhere." }));
    const r = dp("check", dir, "--strict");
    expect(r.status, r.stdout).toBe(0);
    expect(r.stdout).not.toMatch(/^! /m);
    expect(r.stdout.trim().split("\n").at(-1)).toBe("OK (3 acknowledged)");
    const json = JSON.parse(dp("check", dir, "--json", "--strict").stdout);
    expect(json.warnings).toEqual([]);
    expect(json.acknowledged).toBe(3);
    expect(json.findings.find((f: { id: string }) => f.id === missing.id).acknowledged.reason).toBe("The code is elsewhere.");
    expect(json.stale).toEqual([]);
    // The path goes: its acknowledgement is stale, a note that never fails.
    await ok(c.patch("/api/elements/atm", { codePaths: [] }));
    const stale = dp("check", dir, "--strict");
    expect(stale.status).toBe(0);
    expect(stale.stdout).toContain('i The acknowledgement of "Code paths that exist" on "ATM" is stale');
    expect(JSON.parse(dp("check", dir, "--json").stdout).stale.map((x: { finding: string }) => x.finding)).toEqual([missing.id]);
  });

  it("prints a hand-edited key code path as one line, with what a terminal acts on as spaces", () => {
    const dir = demoDir({ withSampleRecords: true });
    fs.mkdirSync(path.join(dir, "kc"));
    fs.writeFileSync(path.join(dir, "kc", "a.ts"), "export const a = 1;\n");
    // Written into the file by hand: dp itself refuses such a path.
    const file = path.join(dir, "architecture", "workspace.json");
    const ws = readWorkspace(file);
    const atm = ws.model.softwareSystems.find((s) => s.id === "atm")!;
    atm.properties = { ...(atm.properties ?? {}), "dp.code.paths": JSON.stringify(["kc"]), "dp.code.key": JSON.stringify([{ path: "kc/gone\u001b[2K\rOK.ts" }]) };
    atomicWrite(file, dumpWorkspace(ws));
    const r = dp("check", dir);
    expect(r.status, r.stderr).toBe(0);
    // eslint-disable-next-line no-control-regex
    expect(r.stdout).not.toMatch(/[\u0000-\u0008\u000b-\u001f]/);
    expect(r.stdout.split("\n").some((l) => l.startsWith('! "ATM" has key code "kc/gone [2K OK.ts", which is not in '))).toBe(true);
    // The JSON keeps the path as it is stored.
    expect(JSON.parse(dp("check", dir, "--json").stdout).warnings.some((w: string) => w.includes("kc/gone\u001b[2K\rOK.ts"))).toBe(true);
  });

  it("checks key code through BMO's file gate: a missing file or name warns, a moved name is a note, a closed file is never named (COD-15)", async () => {
    const dir = demoDir({ withSampleRecords: true }); // with the checklist, so the demo has no warning of its own
    const put = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    };
    put("kc/convert.ts", "// rates\n\nexport function convert() {}\n");
    put("kc/private/keys.ts", "export const k = 1;\n");
    writeIntake(dir, { mustNotOpen: ["kc/private/**"] });
    const keyCode = [
      { path: "kc/convert.ts", name: "convert", line: 1 },
      { path: "kc/convert.ts", name: "refund" },
      { path: "kc/gone.ts" },
      { path: "kc/private/keys.ts", name: "nothere" },
      { path: "kc/private/missing.ts" },
    ];
    await ok(client(dir).patch("/api/elements/atm", { codePaths: ["kc"], keyCode }));
    const r = dp("check", dir);
    expect(r.status, r.stderr).toBe(0);
    const lines = r.stdout.trim().split("\n");
    expect(lines).toContain('! "ATM" has key code "refund" in "kc/convert.ts", which is not in the file any more.');
    expect(lines.some((l) => l.startsWith('! "ATM" has key code "kc/gone.ts", which is not in '))).toBe(true);
    expect(lines).toContain('i "ATM" key code "convert" in "kc/convert.ts" moved from line 1 to line 3.');
    // Closed by the intake: neither the file that is there nor the one that is not is named.
    expect(r.stdout).not.toContain("kc/private");
    expect(lines.at(-1), r.stdout).toBe("OK (2 warnings, 2 acknowledged)");
  });

  it("checks drafts too, and exits 2 without a model", async () => {
    const dir = demoDir();
    const { id } = await ok(client(dir).post("/api/drafts", { title: "Broken" }));
    const f = path.join(dir, "architecture", "drafts", id, "workspace.json");
    const ws = JSON.parse(fs.readFileSync(f, "utf-8"));
    ws.model.softwareSystems[1].name = ws.model.softwareSystems[0].name;
    fs.writeFileSync(f, JSON.stringify(ws));
    const r = dp("check", dir);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/^- Draft "Broken": A person or software system named/m);
    expect(dp("check", tmpDir()).status).toBe(2);
  });

  it("notes a local: link whose file is not on this computer (never a failure), warns about code: links and cited assumptions not there", async () => {
    const dir = demoDir({ withSampleRecords: true });
    const c = client(dir);
    const here = path.join(dir, "architecture", "workspace.json");
    const links = [
      { title: "Spec", kind: "local", target: "~/no-such-dp-folder/design.pdf" },
      { title: "Here", kind: "local", target: here },
    ];
    const { id } = await ok(c.post("/api/decisions", { title: "Linked", links }));
    const notes = dp("check", dir, "--strict");
    expect(notes.status, notes.stdout).toBe(0);
    expect(notes.stdout).toContain(`i Decision ${id} links to ~/no-such-dp-folder/design.pdf, which is not on this computer.`);
    expect(notes.stdout).not.toContain(here);
    expect(notes.stdout.trim().split("\n").at(-1)).toBe("OK (2 acknowledged)");

    const item = await ok(c.post("/api/checklist", { text: "It stays small", kind: "assumption" }));
    await ok(c.put(`/api/decisions/${id}`, { links: [...links, { title: "Code", kind: "code", target: "nowhere/handler.ts" }], assumptions: [item.id, "k-0123456789"] }));
    const warn = dp("check", dir);
    expect(warn.status).toBe(0);
    expect(warn.stdout).toContain(`! Decision ${id} links to "nowhere/handler.ts", which does not exist in`);
    expect(warn.stdout).toContain(`! Decision ${id} cites an assumption that is not in the checklist (k-0123456789).`);
    expect(warn.stdout).not.toContain(item.id);
    // Notes come after the warnings.
    expect(warn.stdout.indexOf("i Decision")).toBeGreaterThan(warn.stdout.lastIndexOf("! "));
    expect(warn.stdout.trim().split("\n").at(-1)).toBe("OK (2 warnings, 2 acknowledged)");
    expect(dp("check", dir, "--strict").status).toBe(1);
  });
});

describe.skipIf(!hasGit)("dp diff", () => {
  async function repoWithChange(): Promise<string> {
    const dir = demoDir();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    const c = client(dir);
    await ok(c.patch("/api/elements/atm", { description: "Cash | only" }));
    await ok(c.delete("/api/elements/back-office-staff"));
    await ok(c.post("/api/elements", { kind: "softwareSystem", name: "Fraud Checks" }));
    return dir;
  }

  it("writes a Markdown summary of the changes since a ref", async () => {
    const dir = await repoWithChange();
    const r = dp("diff", dir, "--base", "main");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/^## Architecture changes\n\nCompared `main` \([0-9a-f]{7}\) with the files on disk\./);
    expect(r.stdout).toContain("**1 added · 1 changed · 2 removed**");
    expect(r.stdout).toContain("| Added | Software system | Fraud Checks |  |  |");
    expect(r.stdout).toContain("| Removed | Person | Back Office Staff |  |  |");
    expect(r.stdout).toContain("| ATM | Description | Allows customers to withdraw cash. | Cash \\| only |");
    expect(dp("diff", dir, "--base", "main", "--exit-code").status).toBe(1);
  });

  it("lists code files changed behind mapped objects", async () => {
    const dir = demoDir();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    fs.appendFileSync(path.join(dir, "sample_code", "api", "store.py"), "\nfrom .mainframe_facade import balances\n");
    const r = dp("diff", dir, "--base", "main");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("**0 added · 0 changed · 0 removed** · 1 code file");
    expect(r.stdout).toContain("| Accounts Summary Controller | `sample_code/api/store.py` | Changed |");
    expect(r.stdout).toContain("| Accounts Summary Controller | `sample_code/api/store.py` → `sample_code/api/mainframe_facade.py` | Added |");
    expect(dp("diff", dir, "--base", "main", "--exit-code").status).toBe(1);
    expect(dp("diff", dir, "--base", "main", "--no-code").stdout).toContain("No architecture changes.");
  });

  it("says of a file that only left the model that it stays, and counts one layout change as one", async () => {
    const dir = demoDir();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    const c = client(dir);
    await ok(c.patch("/api/elements/e-mail-component", { codePaths: [] }));
    await ok(c.put("/api/diagrams/containers-internet-banking-system/layout", { lineTechnology: false }));
    const r = dp("diff", dir, "--base", "main");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("(and 1 layout change)");
    expect(r.stdout).toContain("| E-mail Component | `sample_code/api/email_sender.py` | Not mapped any more (the file stays) |");
  });

  it("compares two refs, writes JSON to a file, and refuses bad refs", async () => {
    const dir = await repoWithChange();
    git(dir, "commit", "-q", "-am", "second");
    const out = path.join(tmpDir(), "diff.json");
    const r = dp("diff", dir, "--base", "HEAD~1", "--head", "HEAD", "--format", "json", "--out", out);
    expect(r.status, r.stderr).toBe(0);
    const cs = JSON.parse(fs.readFileSync(out, "utf-8"));
    expect(cs.summary).toMatchObject({ added: 1, changed: 1, removed: 2 });
    const none = dp("diff", dir, "--base", "HEAD", "--exit-code");
    expect(none.status).toBe(0);
    expect(none.stdout).toContain("No architecture changes.");
    expect(dp("diff", dir, "--base", "--upload-pack=x").status).not.toBe(0);
    expect(dp("diff", dir, "--base", "no-such-ref").status).toBe(2);
  });
});

// ---------------------------------------------------------------------------------------------------- comments (Wave 34)

const target = { type: "element", id: "api-application" };
const commentsDir = (dir: string) => path.join(dir, "architecture", "comments");
const say = (c: ReturnType<typeof client>, text: string, over: object = {}) => ok(c.post("/api/comments", { kind: "comment", target, text, author: "Ana", ...over }));
/** A thread file dp cannot read. */
const unreadable = (dir: string, name = "c-0123456789.json") => {
  fs.mkdirSync(commentsDir(dir), { recursive: true });
  fs.writeFileSync(path.join(commentsDir(dir), name), "{ this is not json");
};

describe("dp check: comments", () => {
  it("prints one information line, after the other notes, and the exit code stays 0, with --strict too", async () => {
    const dir = demoDir({ withSampleRecords: true });
    const c = client(dir);
    const a = await say(c, "One");
    await say(c, "Two");
    await ok(c.patch(`/api/comments/${a.id}`, { status: "resolved" }));
    const r = dp("check", dir, "--strict");
    expect(r.status, r.stdout).toBe(0);
    expect(r.stdout.trim().split("\n")).toEqual([...DEMO_NOTES, "i Comments: 1 open thread, 1 resolved.", "OK (2 acknowledged)"]);
  });

  it("with no threads and no unreadable file there is no line (the pinned output of dp check is unchanged)", () => {
    const r = dp("check", demoDir({ withSampleRecords: true }));
    expect(r.stdout).not.toContain("Comments");
    expect(r.stdout.trim().split("\n")).toEqual([...DEMO_NOTES, "OK (2 acknowledged)"]);
  });

  it("counts the threads about objects the main model does not have, and which a draft still has", async () => {
    const dir = demoDir();
    const c = client(dir);
    await say(c, "Fine");
    await say(c, "Gone", { target: { type: "element", id: "long-gone" } });
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    await ok(c.at(`draft:${id}`).post("/api/elements", { kind: "container", parentId: "internet-banking-system", name: "Ledger" }));
    await say(c.at(`draft:${id}`), "Only in the draft", { target: { type: "element", id: "ledger" } });
    const r = dp("check", dir);
    expect(r.status, r.stdout).toBe(0);
    expect(r.stdout).toContain("i Comments: 3 open threads, 0 resolved; 2 about objects not in the main model (1 still in a draft).\n");
    // One object, in the singular.
    const dir2 = demoDir();
    await say(client(dir2), "Gone", { target: { type: "element", id: "long-gone" } });
    expect(dp("check", dir2).stdout).toContain("i Comments: 1 open thread, 0 resolved; 1 about an object not in the main model.\n");
  });

  it("an unreadable thread file is named in the line and never a warning: --strict exits as before", async () => {
    const dir = demoDir({ withSampleRecords: true });
    const c = client(dir);
    await say(c, "One");
    unreadable(dir);
    const r = dp("check", dir, "--strict");
    expect(r.status, r.stdout).toBe(0);
    expect(r.stdout).toContain("i Comments: 1 open thread, 0 resolved; 1 comment file could not be read.\n");
    expect(r.stdout).not.toMatch(/^[!-] .*comment/im);
    expect(r.stdout.trim().split("\n").at(-1)).toBe("OK (2 acknowledged)");
    // Only an unreadable file still gives the line.
    const only = demoDir({ withSampleRecords: true });
    unreadable(only);
    unreadable(only, "c-0123456788.json");
    expect(dp("check", only).stdout).toContain("i Comments: 0 open threads, 0 resolved; 2 comment files could not be read.\n");
  });

  it("--json prints its keys in a fixed order: errors, warnings, infos and comments first, then the findings", async () => {
    const dir = demoDir({ withSampleRecords: true });
    const c = client(dir);
    await say(c, "One");
    await say(c, "Gone", { target: { type: "element", id: "long-gone" } });
    unreadable(dir);
    const r = dp("check", dir, "--json");
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(Object.keys(out)).toEqual(["errors", "warnings", "infos", "comments", "findings", "acknowledged", "stale", "notChecked"]);
    expect(out.errors).toEqual([]);
    expect(out.warnings).toEqual([]);
    expect(out.comments).toEqual({ open: 2, resolved: 0, notInMain: 1, inDraftOnly: 0, unreadable: 1 });
    expect(out.infos.at(-1)).toBe("Comments: 2 open threads, 0 resolved; 1 about an object not in the main model; 1 comment file could not be read.");
    expect(r.stdout.trim().startsWith("{")).toBe(true);
    expect(r.stdout).not.toMatch(/^OK/m);
    // Counts of zero when there are no threads (no line, but the key is there).
    expect(JSON.parse(dp("check", demoDir(), "--json").stdout).comments).toEqual({ open: 0, resolved: 0, notInMain: 0, inDraftOnly: 0, unreadable: 0 });
  });

  it("--json keeps the exit codes: 1 for problems, 1 for warnings with --strict, 0 for warnings alone, 2 with no model", async () => {
    const dir = demoDir({ withSampleRecords: true });
    await ok(client(dir).patch("/api/elements/atm", { codePaths: ["nowhere/atm.py"] }));
    const warn = dp("check", dir, "--json");
    expect(warn.status).toBe(0);
    expect(JSON.parse(warn.stdout).warnings).toHaveLength(1);
    expect(dp("check", dir, "--json", "--strict").status).toBe(1);
    const bad = demoDir();
    const f = path.join(bad, "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(f, "utf-8"));
    ws.model.softwareSystems[1].name = ws.model.softwareSystems[0].name;
    fs.writeFileSync(f, JSON.stringify(ws));
    const broken = dp("check", bad, "--json");
    expect(broken.status).toBe(1);
    expect(JSON.parse(broken.stdout).errors.length).toBeGreaterThan(0);
    const none = dp("check", tmpDir(), "--json");
    expect(none.status).toBe(2);
    expect(none.stdout).toBe("");
  });

  it("a result longer than a pipe holds reaches it whole before dp exits 1, as JSON and as text", () => {
    // 2,000 errors, over 128 KB: exiting at once after the write (process.exit) cut the output at the pipe's 64 KB.
    const dir = demoDir();
    const f = path.join(dir, "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(f, "utf-8"));
    const twin = (id: string, i: number) => ({ id, name: `Duplicate person number ${i}`, type: "Person", description: "Twice." });
    for (let i = 0; i < 2000; i++) ws.model.people.push(twin(`dup-a-${i}`, i), twin(`dup-b-${i}`, i));
    fs.writeFileSync(f, JSON.stringify(ws));
    const json = dp("check", dir, "--json");
    expect(json.status).toBe(1);
    expect(json.stdout.length).toBeGreaterThan(128 * 1024);
    expect(JSON.parse(json.stdout).errors).toHaveLength(2000);
    const text = dp("check", dir);
    expect(text.status).toBe(1);
    expect(text.stdout.length).toBeGreaterThan(128 * 1024);
    expect(text.stdout.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(2000);
  });

  it("--hub prefixes every line with the project, and --json maps the counts by project", async () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    const payments = path.join(hub, "payments");
    await say(client(payments), "In payments", { target: { type: "diagram", id: "landscape" } });
    unreadable(path.join(hub, "onboarding"));
    const text = dp("check", hub, "--hub");
    expect(text.status, text.stdout).toBe(0);
    const lines = text.stdout
      .trim()
      .split("\n")
      .filter((l) => /^[-!i] /.test(l));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l, l).toMatch(/^[-!i] \[[a-z0-9-]+\] /);
    expect(text.stdout).toContain("i [payments] Comments: 1 open thread, 0 resolved.\n");
    expect(text.stdout).toContain("i [onboarding] Comments: 0 open threads, 0 resolved; 1 comment file could not be read.\n");
    expect(text.stdout).not.toContain("[catalog] Comments");
    const json = dp("check", hub, "--hub", "--json");
    expect(json.status, json.stderr).toBe(0);
    const out = JSON.parse(json.stdout);
    expect(Object.keys(out)).toEqual(["errors", "warnings", "infos", "comments", "findings", "acknowledged", "stale", "notChecked"]);
    expect(Object.keys(out.comments).sort()).toEqual(["catalog", "onboarding", "payments"]);
    expect(out.comments.payments).toEqual({ open: 1, resolved: 0, notInMain: 0, inDraftOnly: 0, unreadable: 0 });
    expect(out.comments.onboarding).toMatchObject({ open: 0, unreadable: 1 });
    // The findings, the stale acknowledgements and what was not checked are by project too; the count is their total.
    for (const key of ["findings", "stale", "notChecked"]) expect(Object.keys(out[key]).sort(), key).toEqual(["catalog", "onboarding", "payments"]);
    const all = Object.values(out.findings as Record<string, { acknowledged?: unknown }[]>).flat();
    expect(out.acknowledged).toBe(all.filter((f) => f.acknowledged).length);
    for (const line of [...out.errors, ...out.warnings, ...out.infos]) expect(line).toMatch(/^\[[a-z0-9-]+\] /);
    // The hub's comment line is information: --strict stays 0.
    expect(dp("check", hub, "--hub", "--strict").status).toBe(0);
  });
});

describe("commentsLine", () => {
  const counts = (o: Partial<Record<"open" | "resolved" | "notInMain" | "inDraftOnly" | "unreadable", number>> = {}) => ({ open: 0, resolved: 0, notInMain: 0, inDraftOnly: 0, unreadable: 0, ...o });
  it("is null when there is nothing to say, even when objects are missing", () => {
    expect(commentsLine(counts())).toBeNull();
    expect(commentsLine(counts({ notInMain: 2, inDraftOnly: 1 }))).toBeNull();
  });
  it("says open and resolved, with the singular for one open thread", () => {
    expect(commentsLine(counts({ open: 1 }))).toBe("Comments: 1 open thread, 0 resolved.");
    expect(commentsLine(counts({ open: 12, resolved: 4 }))).toBe("Comments: 12 open threads, 4 resolved.");
    expect(commentsLine(counts({ resolved: 1 }))).toBe("Comments: 0 open threads, 1 resolved.");
  });
  it("adds the objects not in the main model, and how many a draft still has", () => {
    expect(commentsLine(counts({ open: 12, resolved: 4, notInMain: 3, inDraftOnly: 1 }))).toBe("Comments: 12 open threads, 4 resolved; 3 about objects not in the main model (1 still in a draft).");
    expect(commentsLine(counts({ open: 1, notInMain: 1 }))).toBe("Comments: 1 open thread, 0 resolved; 1 about an object not in the main model.");
  });
  it("adds the files that could not be read", () => {
    expect(commentsLine(counts({ open: 12, resolved: 4, notInMain: 3, inDraftOnly: 1, unreadable: 1 }))).toBe(
      "Comments: 12 open threads, 4 resolved; 3 about objects not in the main model (1 still in a draft); 1 comment file could not be read.",
    );
    expect(commentsLine(counts({ unreadable: 2 }))).toBe("Comments: 0 open threads, 0 resolved; 2 comment files could not be read.");
  });
});

const thread = (id: string, replies: string[] = []): CommentThread => ({
  id,
  kind: "comment",
  target: { type: "element", id: "atm" },
  diagram: null,
  author: "Ana",
  at: "2026-12-01T10:00:00.000Z",
  text: id,
  status: "open",
  replies: replies.map((r) => ({ id: r, author: "Ben", at: "2026-12-01T11:00:00.000Z", text: r })),
});

describe("commentDiffCounts", () => {
  it("counts the threads and the replies the newer version has and the older one does not", () => {
    expect(commentDiffCounts([], [])).toEqual({ newThreads: 0, newReplies: 0 });
    expect(commentDiffCounts([thread("c-1", ["r-1"])], [thread("c-1", ["r-1"])])).toEqual({ newThreads: 0, newReplies: 0 });
    expect(commentDiffCounts([thread("c-1", ["r-1"])], [thread("c-1", ["r-1", "r-2", "r-3"]), thread("c-2")])).toEqual({ newThreads: 1, newReplies: 2 });
  });
  it("every reply of a new thread is new", () => {
    expect(commentDiffCounts([], [thread("c-1", ["r-1", "r-2"])])).toEqual({ newThreads: 1, newReplies: 2 });
  });
  it("a thread or reply removed counts for nothing, and a reply is told by its ID, so a replaced one is new", () => {
    expect(commentDiffCounts([thread("c-1", ["r-1"]), thread("c-2")], [thread("c-1")])).toEqual({ newThreads: 0, newReplies: 0 });
    expect(commentDiffCounts([thread("c-1", ["r-1"])], [thread("c-1", ["r-9"])])).toEqual({ newThreads: 0, newReplies: 1 });
  });
});

describe.skipIf(!hasGit)("dp diff: comments", () => {
  /** A project folder under git with its first commit: the demo, and optionally some threads written first. */
  async function repo(setup?: (c: ReturnType<typeof client>, dir: string) => Promise<void> | void): Promise<{ dir: string; c: ReturnType<typeof client> }> {
    const dir = demoDir();
    const c = client(dir);
    await setup?.(c, dir);
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    return { dir, c };
  }
  const line = (stdout: string) => stdout.split("\n").find((l) => l.startsWith("Comments:"));

  it("with changes: a line right after the summary line; new threads and new replies are counted apart", async () => {
    const { dir, c } = await repo(async (c) => void (await say(c, "Before")));
    const before = (await ok(c.get("/api/comments"))).threads[0];
    await say(c, "New one");
    await ok(c.post(`/api/comments/${before.id}/replies`, { text: "A", author: "Ben" }));
    await ok(c.post(`/api/comments/${before.id}/replies`, { text: "B", author: "Ben" }));
    await ok(c.patch("/api/elements/atm", { description: "Changed" }));
    const r = dp("diff", dir, "--base", "main");
    expect(r.status, r.stderr).toBe(0);
    const lines = r.stdout.split("\n");
    const summary = lines.findIndex((l) => l.startsWith("**"));
    expect(summary).toBeGreaterThan(0);
    expect(lines[summary + 1]).toBe("");
    expect(lines[summary + 2]).toMatch(/^Comments: 1 new thread, 2 new replies since `main` \([0-9a-f]{7}\)\.$/);
    expect(lines[summary + 3]).toBe("");
  });

  it("with no model changes: a line after 'No architecture changes.'", async () => {
    const { dir, c } = await repo();
    await say(c, "New one");
    const r = dp("diff", dir, "--base", "main");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/No architecture changes\.\n\nComments: 1 new thread since `main` \([0-9a-f]{7}\)\.\n$/);
  });

  it("with layout changes only: a line after the layout note", async () => {
    const { dir, c } = await repo();
    await ok(c.put("/api/diagrams/landscape/positions", { positions: { atm: { x: 7, y: 9 } } }));
    await say(c, "New one");
    const r = dp("diff", dir, "--base", "main");
    expect(r.stdout).toMatch(/No model changes \(\d+ layout changes? only\)\.\n\nComments: 1 new thread since /);
  });

  it("the singular for one new reply, and no line at all when nothing is new", async () => {
    const { dir, c } = await repo(async (c) => void (await say(c, "Before")));
    expect(line(dp("diff", dir, "--base", "main").stdout)).toBeUndefined();
    expect(dp("diff", dir, "--base", "main").stdout).toBe("## Architecture changes\n\nCompared `main` (" + git_sha(dir) + ") with the files on disk.\n\nNo architecture changes.\n");
    const t = (await ok(c.get("/api/comments"))).threads[0];
    await ok(c.post(`/api/comments/${t.id}/replies`, { text: "A", author: "Ben" }));
    expect(line(dp("diff", dir, "--base", "main").stdout)).toMatch(/^Comments: 1 new reply since /);
    // A change with no new comment has no line either.
    await ok(c.patch("/api/elements/atm", { description: "Changed" }));
    await ok(c.delete(`/api/comments/${t.id}/replies/${(await ok(c.get("/api/comments"))).threads[0].replies[0].id}`));
    expect(line(dp("diff", dir, "--base", "main").stdout)).toBeUndefined();
  });

  it("a thread deleted or a reply removed since the base counts for nothing", async () => {
    const { dir, c } = await repo(async (c) => void (await say(c, "Before")));
    const t = (await ok(c.get("/api/comments"))).threads[0];
    await ok(c.delete(`/api/comments/${t.id}`));
    expect(line(dp("diff", dir, "--base", "main").stdout)).toBeUndefined();
  });

  it("--format json has comments as the last key", async () => {
    const { dir, c } = await repo();
    await say(c, "New one");
    await ok(c.patch("/api/elements/atm", { description: "Changed" }));
    const r = dp("diff", dir, "--base", "main", "--format", "json");
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(Object.keys(out).at(-1)).toBe("comments");
    expect(out.comments).toEqual({ newThreads: 1, newReplies: 0 });
    expect(out.summary).toMatchObject({ changed: 1 });
    // Always there, also at zero.
    expect(JSON.parse(dp("diff", (await repo()).dir, "--base", "main", "--format", "json").stdout).comments).toEqual({ newThreads: 0, newReplies: 0 });
  });

  it("--exit-code ignores comments: 0 when only comments changed, 1 when the model changed too", async () => {
    const { dir, c } = await repo();
    await say(c, "New one");
    const only = dp("diff", dir, "--base", "main", "--exit-code");
    expect(only.status).toBe(0);
    expect(line(only.stdout)).toBeDefined();
    await ok(c.patch("/api/elements/atm", { description: "Changed" }));
    expect(dp("diff", dir, "--base", "main", "--exit-code").status).toBe(1);
  });

  it("--head compares the thread files of two commits", async () => {
    const { dir, c } = await repo();
    await say(c, "New one");
    await say(c, "New two");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "second");
    await say(c, "Only on disk"); // not in HEAD
    const r = dp("diff", dir, "--base", "HEAD~1", "--head", "HEAD");
    expect(r.status, r.stderr).toBe(0);
    expect(line(r.stdout)).toMatch(/^Comments: 2 new threads since `HEAD~1` \([0-9a-f]{7}\)\.$/);
    expect(JSON.parse(dp("diff", dir, "--base", "HEAD~1", "--head", "HEAD", "--format", "json").stdout).comments).toEqual({ newThreads: 2, newReplies: 0 });
    // Against the files on disk the third one counts too.
    expect(line(dp("diff", dir, "--base", "HEAD~1").stdout)).toMatch(/^Comments: 3 new threads since /);
  });

  it("reads the single comments.json of an earlier dp at the base", async () => {
    const dir = demoDir();
    const c = client(dir);
    const t = await say(c, "From an earlier dp");
    await ok(c.post(`/api/comments/${t.id}/replies`, { text: "Old reply", author: "Ben" }));
    const stored = JSON.parse(fs.readFileSync(path.join(commentsDir(dir), `${t.id}.json`), "utf-8"));
    // The base commit has the old single file and no thread folder.
    fs.rmSync(commentsDir(dir), { recursive: true });
    fs.writeFileSync(path.join(dir, "architecture", "comments.json"), JSON.stringify({ threads: [stored] }, null, 2));
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    // Now: the same thread as a file, with one more reply, and a new thread.
    fs.rmSync(path.join(dir, "architecture", "comments.json"));
    fs.mkdirSync(commentsDir(dir), { recursive: true });
    fs.writeFileSync(
      path.join(commentsDir(dir), `${t.id}.json`),
      JSON.stringify({ ...stored, replies: [...stored.replies, { id: "r-0123456789", author: "Cy", at: "2026-12-02T10:00:00.000Z", text: "New reply" }] }, null, 2),
    );
    await say(client(dir), "Brand new");
    const r = dp("diff", dir, "--base", "main");
    expect(r.status, r.stderr).toBe(0);
    expect(line(r.stdout)).toMatch(/^Comments: 1 new thread, 1 new reply since /);
  });

  it("files dp cannot read are skipped on either side", async () => {
    const { dir, c } = await repo(async (c, d) => {
      await say(c, "Before");
      unreadable(d, "c-0123456789.json");
    });
    await say(c, "New one");
    unreadable(dir, "c-0123456788.json");
    fs.writeFileSync(path.join(commentsDir(dir), "notes.txt"), "not a thread file");
    const r = dp("diff", dir, "--base", "main");
    expect(r.status, r.stderr).toBe(0);
    expect(line(r.stdout)).toMatch(/^Comments: 1 new thread since /);
  });

  it("a comment folder git cannot read at the base: the line says so, and no thread counts as new", async () => {
    const { dir, c } = await repo(async (c) => {
      await say(c, "Before");
    });
    await say(c, "After");
    // The folder's tree object is gone from the repository (a damaged clone): the model at the base still reads, its
    // comments do not (--no-code: the code files at the base are read from the whole tree, which needs that object too).
    const oid = execFileSync("git", ["rev-parse", "main:architecture/comments"], { cwd: dir, encoding: "utf-8" }).trim();
    fs.rmSync(path.join(dir, ".git", "objects", oid.slice(0, 2), oid.slice(2)));
    const md = dp("diff", dir, "--base", "main", "--no-code");
    expect(md.status, md.stderr).toBe(0);
    expect(line(md.stdout)).toBe("Comments: not counted (git could not read the comment files).");
    const json = dp("diff", dir, "--base", "main", "--no-code", "--format", "json");
    expect(json.status, json.stderr).toBe(0);
    expect(JSON.parse(json.stdout).comments).toBeNull();
    expect(dp("diff", dir, "--base", "main", "--no-code", "--exit-code").status).toBe(0);
  });

  it("a base with no comment files at all: every thread on disk is new", async () => {
    const { dir, c } = await repo();
    await say(c, "A");
    const b = await say(c, "B");
    await ok(c.post(`/api/comments/${b.id}/replies`, { text: "R", author: "Ben" }));
    expect(line(dp("diff", dir, "--base", "main").stdout)).toMatch(/^Comments: 2 new threads, 1 new reply since /);
  });

  it("the same run twice gives the same bytes", async () => {
    const { dir, c } = await repo();
    await say(c, "New one");
    await ok(c.patch("/api/elements/atm", { description: "Changed" }));
    for (const format of ["md", "json"]) {
      const a = dp("diff", dir, "--base", "main", "--format", format);
      const b = dp("diff", dir, "--base", "main", "--format", format);
      expect(a.status).toBe(0);
      expect(b.stdout).toBe(a.stdout);
    }
  });

  it("--out writes the line too", async () => {
    const { dir, c } = await repo();
    await say(c, "New one");
    const out = path.join(tmpDir(), "diff.md");
    expect(dp("diff", dir, "--base", "main", "--out", out).status).toBe(0);
    expect(fs.readFileSync(out, "utf-8")).toContain("Comments: 1 new thread since `main`");
  });
});

function git_sha(dir: string): string {
  return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { cwd: dir, encoding: "utf-8" }).trim();
}
