/** Git model history: commits that changed the model, a hub's list across projects, and no git (DRF-06). */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { fixedKey } from "../../src/core/credentials.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { HISTORY_ITEMS_MAX } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, tmpDir } from "./helpers.js";

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=Ana", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: dir, stdio: "ignore" });

describe.runIf(hasGit)("history", () => {
  it("lists the commits that changed the model, what each changed, and what is not committed", async () => {
    const dir = demoDir();
    const c = client(dir);
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "Start");
    await ok(c.patch("/api/elements/database", { description: "Now on Postgres" }));
    await ok(c.post("/api/decisions", { title: "Move to Postgres" }));
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "Move the database");
    await ok(c.post("/api/elements", { kind: "person", name: "Auditor" }));

    const h = await ok(c.get("/api/history"));
    expect(h.projects).toMatchObject([{ project: "main", git: true, uncommitted: { added: 1 } }]);
    expect(h.commits.map((x: any) => x.subject)).toEqual(["Move the database", "Start"]);
    const [latest, first] = h.commits;
    expect(latest.author).toBe("Ana");
    expect(latest.changes[0].summary).toMatchObject({ added: 1, changed: 1 });
    expect(latest.changes[0].items).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "element", name: "Database", change: "changed" }), expect.objectContaining({ type: "decision", change: "added" })]),
    );
    expect(latest.changes[0].parent).toBe(first.sha);
    expect(first.changes[0].parent).toBeNull();
    expect(first.changes[0].summary.added).toBeGreaterThan(20); // the whole demo, from nothing
    expect((await ok(c.get("/api/history", { limit: "1" }))).commits).toHaveLength(1);
    // The list is cut at 100 and the summary is not, so the page can say how many more there are: both count the same things.
    const total = (ch: any) => ch.summary.added + ch.summary.changed + ch.summary.removed;
    expect(first.changes[0].items).toHaveLength(HISTORY_ITEMS_MAX);
    expect(total(first.changes[0])).toBeGreaterThan(HISTORY_ITEMS_MAX);
    expect(latest.changes[0].items).toHaveLength(total(latest.changes[0]));
  });

  it("compares a merge with the side it was merged into", async () => {
    const dir = demoDir();
    const said = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf-8" }).trim();
    const c = client(dir);
    const commit = (subject: string) => {
      git(dir, "add", "-A");
      git(dir, "commit", "-q", "-m", subject);
    };
    git(dir, "init", "-q", "-b", "main");
    commit("Start");
    git(dir, "switch", "-q", "-c", "side");
    await ok(c.post("/api/decisions", { title: "Move to Postgres" }));
    commit("On the side");
    git(dir, "switch", "-q", "main");
    await ok(c.patch("/api/elements/database", { description: "Now on Postgres" }));
    commit("On main");
    git(dir, "merge", "-q", "--no-ff", "-m", "Join", "side");
    const { commits } = await ok(c.get("/api/history"));
    expect(commits.map((x: any) => x.subject).sort()).toEqual(["Join", "On main", "On the side", "Start"]);
    for (const x of commits) expect(x.changes[0].parent, x.subject).toBe(x.subject === "Start" ? null : said("rev-parse", `${x.sha}^1`));
    const join = commits.find((x: any) => x.subject === "Join").changes[0];
    expect(join.items.map((x: any) => [x.type, x.change])).toEqual([["decision", "added"]]);
  });

  it("a hub: one list across projects, each commit with the projects it changed", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "Hub");
    const app = createHubApp(dir, { keys: fixedKey("test-key") }).app;
    const pay = new Client("", {}, app, { "X-DP-Project": "payments" });
    await ok(pay.patch("/api/elements/ledger-worker", { owner: "Ledger team" }));
    git(dir, "add", "payments");
    git(dir, "commit", "-q", "-m", "Ledger owner");
    const h = await ok(new Client("", {}, app).get("/api/history"));
    // The commit holds the owner change and the identity provider the hub brought in step with the catalog.
    expect(h.commits[0]).toMatchObject({ subject: "Ledger owner", changes: [{ project: "payments", summary: { changed: 2 } }] });
    expect(h.commits[0].changes[0].items.map((x: any) => x.name).sort()).toEqual(["Identity Provider", "Ledger Worker"]);
    expect(h.commits[1].changes.map((x: any) => x.project).sort()).toEqual(["catalog", "onboarding", "payments"]);
    const one = await ok(new Client("", {}, app).get("/api/history", { project: "onboarding" }));
    expect(one.commits.map((x: any) => x.subject)).toEqual(["Hub"]);
  });

  it("without git: no commits, and says so", async () => {
    const h = await ok(client().get("/api/history"));
    expect(h).toEqual({ projects: [{ project: "main", git: false, uncommitted: null, noCommitYet: false, mayCommit: true }], commits: [] });
  });
});
