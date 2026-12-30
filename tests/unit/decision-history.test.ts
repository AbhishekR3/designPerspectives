/** The history of one decision (REC-04, GET /api/decisions/:id/history), from real git repositories: which commits are in it, what each says, what is not committed, what git cannot say, and that nothing is written. */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blankDecision, serializeDecision } from "../../src/core/decisions.js";
import { GIT_PAUSE_MS, GitTimeout } from "../../src/core/gitRun.js";
import { initProject } from "../../src/core/project.js";
import type { Decision, DecisionHistory } from "../../src/shared/types.js";
import { git, head, initRepo, ownGitWorld, put } from "./commitFixture.js";
import { client, ok, tmpDir, type Client } from "./helpers.js";

/** dp's own git commands: how many were started, and whether each reaches its time limit (`late`), without waiting for it. */
const runs = vi.hoisted(() => ({ started: 0, late: false, lateFor: null as string | null }));
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  return {
    ...real,
    execFileSync: (file: string, args: any, opts: any) => {
      if (opts?.timeout === undefined || !args.includes("--literal-pathspecs")) return real.execFileSync(file, args, opts); // not gitRun.ts
      runs.started++;
      if (runs.late || (runs.lateFor !== null && args.join(" ").includes(runs.lateFor))) throw Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" });
      return real.execFileSync(file, args, opts);
    },
  };
});

ownGitWorld();
afterEach(() => {
  Object.assign(runs, { late: false, lateFor: null });
  vi.useRealTimers();
});

const FILE = "0001-use-a-queue.md";
const REL = `architecture/decisions/${FILE}`;
const text = (over: Partial<Decision> = {}, file = FILE): string => serializeDecision({ ...blankDecision(file.slice(0, 4), file, "Use a queue", "choice", "2026-12-01"), ...over });

/** A project with an empty model in `folder` of a repository (its top by default), and what the tests do with it. */
function place(folder = ".") {
  const top = initRepo(tmpDir());
  const dir = path.join(top, folder);
  fs.mkdirSync(dir, { recursive: true });
  initProject(dir, { name: "Shop" });
  let minute = 0;
  /** Commit everything a minute after the commit before, and give its hash. */
  const commit = (subject: string, more: string[] = []): string => {
    const at = new Date(Date.UTC(2026, 11, 1, 12, minute++)).toISOString();
    vi.stubEnv("GIT_AUTHOR_DATE", at);
    vi.stubEnv("GIT_COMMITTER_DATE", at);
    git(top, "add", "-A");
    git(top, "commit", "-q", "--allow-empty", "-m", subject, ...more);
    return head(top);
  };
  /** Write the decision, and commit it. */
  const store = (over: Partial<Decision> | string, subject = "A commit"): string => {
    put(dir, REL, typeof over === "string" ? over : text(over));
    return commit(subject);
  };
  const c = client(dir);
  const history = (who: Client = c, id = "0001"): Promise<DecisionHistory> => ok(who.get(`/api/decisions/${encodeURIComponent(id)}/history`));
  return { top, dir, c, commit, store, history };
}
const shas = (h: DecisionHistory): string[] => h.commits.map((x) => x.sha);

describe("the commits of a decision", () => {
  it("newest first: who and when, what the status became and was, the names of what else changed, and the one that added it", async () => {
    const { store, commit, history, dir } = place();
    commit("A model with no decision");
    const added = store({ context: "Why we need it" }, "Think about a queue");
    put(dir, "architecture/decisions/0002-keep-it-small.md", text({ title: "Keep it small" }, "0002-keep-it-small.md"));
    put(dir, "README.md", "The shop\n");
    commit("Another decision and another file");
    const texts = store({ context: "Why we need it now", deciders: ["Ana"] });
    vi.stubEnv("GIT_AUTHOR_NAME", "Bo Li");
    const accepted = store({ context: "Why we need it now", deciders: ["Ana"], status: "accepted" });
    const both = store({ context: "It was slow", deciders: ["Ana"], status: "deprecated" });
    expect(await history()).toEqual({
      git: true,
      commits: [
        { sha: both, date: "2026-12-01T12:05:00Z", author: "Bo Li", status: "deprecated", was: "accepted", fields: ["Context"] },
        { sha: accepted, date: "2026-12-01T12:04:00Z", author: "Bo Li", status: "accepted", was: "proposed" },
        { sha: texts, date: "2026-12-01T12:03:00Z", author: "Ann Example", status: "proposed", fields: ["Decided by", "Context"] },
        { sha: added, date: "2026-12-01T12:01:00Z", author: "Ann Example", status: "proposed", added: true },
      ],
    });
  });

  it("names every field that can change, and never says what is in one, nor what a commit was called", async () => {
    const { store, history, c } = place();
    store({ status: "accepted" });
    const all: Partial<Decision> = {
      title: "zz title",
      status: "rejected",
      kind: "deferred",
      date: "2031-02-03",
      deciders: ["zz decider"],
      affects: ["zz-element"],
      supersedes: ["0009"],
      tags: ["zz tag"],
      reviewBy: "2032-02-03",
      decideBy: "2033-02-03",
      expires: "2034-02-03",
      appliesTo: "zz every service",
      context: "zz context",
      decision: "zz decision",
      alternatives: [{ name: "zz option", whyNot: "zz why", wouldChooseIf: ["zz if"], notes: "" }],
      consequences: "zz consequences",
      compliance: "zz compliance",
      links: [{ title: "zz link", kind: "web", target: "https://zz.example.com", note: "" }],
      assumptions: ["k-0123456789"],
      impacts: ["Scalability:+1"],
      proposedBy: "zz proposer",
      triggers: [{ text: "zz trigger", met: true, alternative: "" }],
    };
    store(all, "zz subject");
    const [newest] = (await history()).commits;
    expect(newest).toMatchObject({ status: "rejected", was: "accepted" });
    // The status is said by itself.
    expect(newest!.fields).toEqual([
      ...["Title", "Kind", "Date", "Decided by", "About", "Replaces", "Tags", "Review by", "Decide by", "Expires", "Applies to", "Context", "Decision"],
      ...["Alternatives", "Consequences", "Compliance", "Links", "Assumptions", "Expected impact", "Proposed by", "Revisit triggers"],
    ]);
    const answer = (await c.get("/api/decisions/0001/history")).text;
    expect(answer).not.toMatch(/zz|203\d-|k-0123456789|Scalability|0009|deferred/);
  });

  it("a change that dp has no name for is a commit with no field: a section and a line of the front matter of the person's own", async () => {
    const { store, history } = place();
    store({});
    store({ extra: [{ heading: "Costs", body: "Little" }] });
    store({ extra: [{ heading: "Costs", body: "Little" }], extraMeta: [["ticket", "SHOP-1"]] });
    const { commits } = await history();
    expect(commits.map(({ status, was, fields, added }) => ({ status, was, fields, added }))).toEqual([
      { status: "proposed", was: undefined, fields: undefined, added: undefined },
      { status: "proposed", was: undefined, fields: undefined, added: undefined },
      { status: "proposed", was: undefined, fields: undefined, added: true },
    ]);
  });

  it("at most 30, and then says that there are older ones; 30 with the one that added it are all", async () => {
    const { store, history } = place();
    const all = [store({})];
    for (let i = 1; i < 30; i++) all.push(store({ context: `Reason ${i}` }));
    const whole = await history();
    expect(shas(whole)).toEqual([...all].reverse());
    expect(whole.more).toBeUndefined();
    expect(whole.commits.at(-1)!.added).toBe(true);

    all.push(store({ context: "Reason 30" }));
    const cut = await history();
    expect(shas(cut)).toEqual(all.slice(1).reverse());
    expect(cut.more).toBe(true);
    expect(cut.commits.filter((x) => x.added)).toEqual([]);
  });

  it("in a clone without the older commits the oldest one is not said to have brought the file, and there are older ones", async () => {
    const { store, commit, top, history } = place();
    commit("A model with no decision");
    store({}, "Think");
    store({ status: "accepted" }, "Accept");
    store({ status: "accepted", context: "Why" }, "Say why");
    const all = await history();
    expect(all.commits.map((x) => [x.status, x.was ?? null, x.added ?? null, x.fields ?? []])).toEqual([
      ["accepted", null, null, ["Context"]],
      ["accepted", "proposed", null, []],
      ["proposed", null, true, []],
    ]);
    expect(all.more).toBeUndefined();
    const clone = (...how: string[]): Client => {
      const dir = path.join(tmpDir(), "clone");
      git(top, "clone", "-q", ...how, `file://${top}`, dir);
      return client(dir);
    };
    // The same in a clone that holds all of them.
    expect(await history(clone())).toEqual(all);
    const [newest, middle] = all.commits;
    // What the file was before the oldest commit here is not known: neither its status then, nor what else differs.
    const plain = ({ sha, date, author }: DecisionHistory["commits"][number]) => ({ sha, date, author, status: "accepted" });
    expect(await history(clone("--depth", "1"))).toEqual({ git: true, commits: [plain(newest!)], more: true });
    expect(await history(clone("--depth", "2"))).toEqual({ git: true, commits: [newest, plain(middle!)], more: true });
    // With the one that brought the decision and the one before it, nothing is missing.
    expect((await history(clone("--depth", "4"))).commits).toEqual(all.commits);
  });

  it("of a merge, the commits of both sides, and the merge itself only when it decided something", async () => {
    const { top, dir, store, commit, history, c } = place();
    const first = store({ context: "One", consequences: "Two" });
    git(top, "checkout", "-q", "-b", "side");
    const side = store({ context: "One", consequences: "Two", status: "accepted" });
    git(top, "checkout", "-q", "main");
    put(dir, "README.md", "The shop\n");
    commit("Something else");
    git(top, "merge", "-q", "--no-ff", "-m", "Join", "side");
    // The merge took the file of the other side as it was.
    expect(shas(await history())).toEqual([side, first]);

    git(top, "checkout", "-q", "-b", "other");
    const theirs = store({ context: "One", consequences: "Two", status: "deprecated" });
    git(top, "checkout", "-q", "main");
    const ours = store({ context: "One", consequences: "Two", status: "rejected" });
    expect(() => git(top, "merge", "-q", "--no-ff", "other")).toThrow();
    put(dir, REL, text({ context: "Both", consequences: "Two", status: "accepted" }));
    const join = commit("Join again");
    const { commits } = await history();
    expect(commits.map((x) => x.sha)).toEqual([join, ours, theirs, side, first]);
    // Against the side that was merged into.
    expect(commits[0]).toMatchObject({ status: "accepted", was: "rejected", fields: ["Context"] });
    expect((await ok(c.get("/api/decisions/0001"))).status).toBe("accepted");
  });

  it("ends at the commit that gave the file its name, and at the newest one that brought it", async () => {
    const { top, dir, store, commit, history } = place();
    store({ status: "accepted" });
    const NEW = "0001-use-a-topic.md";
    git(top, "mv", REL, `architecture/decisions/${NEW}`);
    const renamed = commit("Another name");
    expect(await history()).toEqual({ git: true, commits: [{ sha: renamed, date: "2026-12-01T12:01:00Z", author: "Ann Example", status: "accepted", added: true }] });

    fs.rmSync(path.join(dir, "architecture/decisions", NEW));
    commit("Not needed");
    put(dir, `architecture/decisions/${NEW}`, text({ status: "accepted" }, NEW));
    const again = commit("Needed after all");
    expect((await history()).commits).toMatchObject([{ sha: again, added: true }]);
  });

  it("goes by the file and not by the number: another decision that has the same one is in no list", async () => {
    const { dir, store, commit, history } = place();
    const first = store({});
    put(dir, "architecture/decisions/0001-use-no-queue.md", text({ title: "Use no queue", status: "rejected" }, "0001-use-no-queue.md"));
    commit("Two people wrote a decision at once");
    // The number opens the first of the two, and so does its history.
    expect(shas(await history())).toEqual([first]);
  });

  it("takes a name as it is written, never as a pattern", async () => {
    const { dir, commit, history } = place();
    const odd = "0001-a*.md";
    put(dir, `architecture/decisions/${odd}`, text({}, odd));
    const made = commit("An odd name");
    put(dir, "architecture/decisions/0001-abc.md", text({}, "0001-abc.md"));
    commit("One that the pattern would match");
    // dp reads no decision in a file with such a name; its number is the name.
    expect(await history(undefined, odd)).toEqual({ git: true, commits: [{ sha: made, date: "2026-12-01T12:00:00Z", author: "Ann Example", added: true }] });
  });

  it("a project below the top of its repository, beside another one with a file of the same name", async () => {
    const { top, dir, store, commit, history } = place("services/shop");
    const first = store({});
    put(top, REL, text({ status: "rejected" }));
    commit("Another project at the top");
    const second = store({ status: "accepted" });
    expect(path.relative(top, dir)).toBe("services/shop");
    expect((await history()).commits).toMatchObject([
      { sha: second, status: "accepted", was: "proposed" },
      { sha: first, added: true },
    ]);
  });

  it("a file that cannot be read in the middle has no status, and the commit after it says none before", async () => {
    const { store, history } = place();
    const added = store({ context: "One" });
    const broken = store("---\nstatus: maybe\n---\n\n# Use a queue\n");
    const mended = store({ context: "Two", status: "accepted" });
    const last = store({ context: "Two", status: "deprecated" });
    const at = { author: "Ann Example" };
    expect((await history()).commits).toEqual([
      { sha: last, date: "2026-12-01T12:03:00Z", ...at, status: "deprecated", was: "accepted" },
      { sha: mended, date: "2026-12-01T12:02:00Z", ...at, status: "accepted" },
      { sha: broken, date: "2026-12-01T12:01:00Z", ...at },
      { sha: added, date: "2026-12-01T12:00:00Z", ...at, status: "proposed", added: true },
    ]);
  });

  it("a content that git does not have here has no status, and is not said to be missing or new", async () => {
    const { top, store, history } = place();
    store({ context: "One" });
    const gone = store({ context: "Two", status: "accepted" });
    const last = store({ context: "Three", status: "rejected" });
    // As in a clone without the older contents.
    const blob = git(top, "rev-parse", `${gone}:${REL}`).trim();
    fs.rmSync(path.join(top, ".git/objects", blob.slice(0, 2), blob.slice(2)), { force: true });
    const { commits } = await history();
    expect(commits).toHaveLength(3);
    expect(commits[0]).toEqual({ sha: last, date: "2026-12-01T12:02:00Z", author: "Ann Example", status: "rejected" });
    expect(commits[1]).toEqual({ sha: gone, date: "2026-12-01T12:01:00Z", author: "Ann Example" });
    expect(commits[2]!.added).toBe(true);
  });

  it("a link in place of the file is never followed: its commit has no status, and the file after it none before", async () => {
    const { dir, commit, store, history } = place();
    // What the link leads to reads as a decision.
    put(dir, "elsewhere.md", text({ status: "accepted" }));
    commit("Before");
    const file = path.join(dir, REL);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.symlinkSync("../../elsewhere.md", file);
    const link = commit("A link");
    fs.rmSync(file);
    const real = store({ status: "rejected" });
    const { commits } = await history();
    expect(commits.map(({ sha, status, was, fields }) => ({ sha, status, was, fields }))).toEqual([
      { sha: real, status: "rejected", was: undefined, fields: undefined },
      { sha: link, status: undefined, was: undefined, fields: undefined },
    ]);
    // And in a version that has the link there is no such decision.
    expect((await client(dir).at(`ref:${link}`).get("/api/decisions/0001/history")).status).toBe(404);
  });

  it("a file beside it whose name holds line breaks, which git would take for more questions, changes nothing", async () => {
    const { dir, store, commit, history } = place();
    store({});
    store({ status: "accepted" });
    const before = await history();
    const odd = "0001-x\nHEAD:README.md\ny.md";
    put(dir, `architecture/decisions/${odd}`, text({ status: "rejected" }));
    put(dir, "README.md", text({ status: "deprecated" }));
    const made = commit("An odd name");
    expect(await history()).toEqual(before);
    expect(await history(undefined, odd)).toEqual({ git: true, commits: [{ sha: made, date: "2026-12-01T12:02:00Z", author: "Ann Example", added: true }] });
  });
});

describe("what is not committed", () => {
  it("new, changed, or nothing when the text on disk says the same", async () => {
    const { dir, store, commit, history, c } = place();
    commit("No decision yet");
    put(dir, REL, text({ context: "One" }));
    expect(await history()).toEqual({ git: true, uncommitted: "new", commits: [] });
    const first = store({ context: "One" });
    expect(await history()).toEqual({ git: true, commits: [expect.objectContaining({ sha: first, added: true })] });
    // Changed in the app, on disk, and back.
    await ok(c.patch("/api/decisions/0001/status", { status: "accepted" }));
    expect(await history()).toMatchObject({ uncommitted: "changed", commits: [{ sha: first }] });
    await ok(c.patch("/api/decisions/0001/status", { status: "proposed" }));
    expect((await history()).uncommitted).toBeUndefined();
    // Staged and not committed is not committed.
    put(dir, REL, text({ context: "Two" }));
    git(dir, "add", "-A");
    expect((await history()).uncommitted).toBe("changed");
    // Other blank lines and another order of the front matter say the same.
    const [front, body] = text({ context: "One", tags: ["shop"], deciders: ["Ana"] })
      .split(/^---\n/m)
      .slice(1) as [string, string];
    store({ context: "One", tags: ["shop"], deciders: ["Ana"] });
    put(dir, REL, `---\n${front.split("\n").filter(Boolean).join("\n")}\n---\n\n${body.trim()}\n\n\n`);
    expect((await history()).uncommitted).toBeUndefined();
  });

  it("a file that was brought to another name is new under it", async () => {
    const { dir, store, history } = place();
    store({});
    fs.renameSync(path.join(dir, REL), path.join(dir, "architecture/decisions/0001-use-a-topic.md"));
    expect(await history()).toEqual({ git: true, uncommitted: "new", commits: [] });
  });

  it("no commit yet: new, with nothing else to say", async () => {
    const { dir, history } = place();
    put(dir, REL, text());
    expect(await history()).toEqual({ git: true, uncommitted: "new", commits: [] });
  });
});

describe("a version that is not main", () => {
  it("an older version has the commits up to its own; a draft has main's; neither says what is not committed", async () => {
    const { top, dir, store, commit, history, c } = place();
    const first = store({});
    const second = store({ status: "accepted" });
    put(dir, "README.md", "The shop\n");
    const later = commit("Something else");
    git(top, "tag", "v1");
    const third = store({ status: "deprecated" });
    put(dir, REL, text({ status: "rejected" }));
    expect(await history()).toMatchObject({ uncommitted: "changed", commits: [{ sha: third }, { sha: second }, { sha: first }] });
    for (const ref of [later, "v1", "HEAD~1"]) {
      const h = await history(c.at(`ref:${ref}`));
      expect([ref, shas(h), "uncommitted" in h]).toEqual([ref, [second, first], false]);
    }
    expect(shas(await history(c.at(`ref:${first}`)))).toEqual([first]);
    expect((await c.at(`ref:${git(top, "rev-list", "--max-parents=0", "HEAD").trim()}`).get("/api/decisions/0001/history")).status).toBe(200);

    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const draft = c.at(`draft:${id}`);
    await ok(draft.put("/api/decisions/0001", { context: "Only in the draft" }));
    const { id: made } = await ok(draft.post("/api/decisions", { title: "Only here" }));
    const h = await history(draft);
    expect([shas(h), "uncommitted" in h]).toEqual([[third, second, first], false]);
    expect(await history(draft, made)).toEqual({ git: true, commits: [] });
  });

  it("asked about main while another version is open, it is still about the version that the request names", async () => {
    const { store, history, c } = place();
    const first = store({});
    const second = store({ status: "accepted" });
    const older = await history(c.at(`ref:${first}`, "main"));
    expect([shas(older), "uncommitted" in older]).toEqual([[first], false]);
    expect(shas(await history(c.at("main", `ref:${first}`)))).toEqual([second, first]);
  });
});

describe("when there is no answer", () => {
  it("no repository: git false and no reason; one that is made later is found", async () => {
    const dir = tmpDir();
    initProject(dir, { name: "Shop" });
    put(dir, REL, text());
    const c = client(dir);
    expect(await ok(c.get("/api/decisions/0001/history"))).toEqual({ git: false, commits: [] });
    initRepo(dir);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "First");
    expect(await ok(c.get("/api/decisions/0001/history"))).toMatchObject({ git: true, commits: [{ added: true }] });
  });

  it("a git that takes too long is said, once it was asked and before, and nothing else is asked of it for a while", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const { dir, store, history } = place();
    const first = store({});
    await history();
    const slow = { git: false, problem: new GitTimeout().message, commits: [] };
    // The question for the commits, the one for the texts, and any at all by an app that did not ask before.
    for (const what of ["log -n", "cat-file --batch"]) {
      runs.lateFor = what;
      expect(await history(), what).toEqual(slow);
      runs.lateFor = null;
      expect(await history(), what).toEqual(slow);
      vi.advanceTimersByTime(GIT_PAUSE_MS);
      expect(shas(await history()), what).toEqual([first]);
    }
    runs.late = true;
    const started = runs.started;
    expect(await history(client(dir))).toEqual(slow);
    expect(await history()).toEqual(slow);
    expect(runs.started - started).toBeLessThanOrEqual(2); // the app asks for the person's name when it starts
  });

  it("a repository that git cannot read says so in one sentence, with no word of git's own", async () => {
    const { top, store, history, c } = place();
    const sha = store({});
    store({ status: "accepted" });
    fs.rmSync(path.join(top, ".git/objects", sha.slice(0, 2), sha.slice(2)), { force: true });
    expect(await history()).toEqual({ git: false, problem: "Git cannot read the history of this decision.", commits: [] });
    expect((await ok(c.get("/api/decisions/0001"))).status).toBe("accepted");
  });

  it("an ID that is no decision is not found, also one that looks like a path or an option, and git is not asked", async () => {
    const { dir, store, c } = place();
    store({});
    await ok(c.get("/api/decisions/0001/history"));
    const before = runs.started;
    for (const id of ["0002", "1", FILE, "0001-use-a-queue", "../0001", "../../workspace.json", "--output=pwned", "-n1", "HEAD:README.md", "0001\n--all", "", " 0001", "0001\0"]) {
      const r = await c.get(`/api/decisions/${encodeURIComponent(id)}/history`);
      expect([id, r.status]).toEqual([id, 404]);
    }
    expect(runs.started).toBe(before);
    expect(fs.existsSync(path.join(dir, "pwned"))).toBe(false);
  });
});

it("looking changes nothing on the disk: not the project, not dp's own files, not the repository", async () => {
  const { top, dir, store, history, c } = place();
  const first = store({});
  store({ status: "accepted" });
  const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
  put(dir, REL, text({ context: "Not committed" }));
  await ok(c.get("/api/state"));
  const all = (): string => {
    const hash = createHash("sha256");
    const walk = (at: string): void => {
      for (const e of fs.readdirSync(at, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const file = path.join(at, e.name);
        const s = fs.lstatSync(file);
        hash.update(`${path.relative(top, file)} ${s.mode} ${s.mtimeMs}\n`);
        if (e.isDirectory()) walk(file);
        else hash.update(fs.readFileSync(file));
      }
    };
    walk(top);
    return hash.digest("hex");
  };
  const before = all();
  for (const who of [c, c.at(`draft:${id}`), c.at(`ref:${first}`)]) await history(who);
  await c.get("/api/decisions/0009/history");
  expect(all()).toBe(before);
});
