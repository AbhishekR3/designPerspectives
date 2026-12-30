/** The history of a decision for a person whose role has a "Cannot see" list (REC-04, SEC-04): a time in which it was about a hidden part ends the list, and nothing in the answer tells that there was one. */

import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { blankDecision, serializeDecision } from "../../src/core/decisions.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { Decision, DecisionCommit, DecisionHistory } from "../../src/shared/types.js";
import { git, initRepo, ownGitWorld, put } from "./commitFixture.js";
import { client, ok, writeTestUsers, type Client } from "./helpers.js";
import { shop } from "./visibleFixture.js";

ownGitWorld();

const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: id, permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
/** A guest does not see the vault of the shop, an outsider sees the vault and not its api. */
const ROLES = [...presetRoles(), role("guest", "Access: Secret"), role("outsider", "Access: Open")];
const USERS = [
  { name: "ada", role: "architect" },
  { name: "gina", role: "guest" },
  { name: "olga", role: "outsider" },
];

const FILE = "0009-use-a-queue.md";
const REL = `architecture/decisions/${FILE}`;
type Step = Partial<Decision>;

/** The shop, and a decision that goes through `steps`, a commit for each a minute after the one before; `now`: what main holds after the last one, not committed. */
async function lives(steps: readonly Step[], now?: Step) {
  const { root: dir } = shop();
  saveRoles(dir, ROLES, null);
  writeTestUsers(dir, USERS);
  initRepo(dir);
  let minute = 0;
  let decision: Decision = { ...blankDecision("0009", FILE, "Use a queue", "choice", "2026-12-01"), context: "Because" };
  const commit = (subject: string): void => {
    const at = new Date(Date.UTC(2026, 11, 1, 12, minute++)).toISOString();
    vi.stubEnv("GIT_AUTHOR_DATE", at);
    vi.stubEnv("GIT_COMMITTER_DATE", at);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--allow-empty", "-m", subject);
  };
  const write = (step: Step): void => void put(dir, REL, serializeDecision((decision = { ...decision, ...step })));
  const store = (step: Step): void => {
    write(step);
    commit("The vault and other secrets");
  };
  commit("The shop");
  steps.forEach(store);
  if (now) write(now);
  const c = client(dir);
  const [ada, gina, olga] = [await c.as("ada"), await c.as("gina"), await c.as("olga")];
  const history = (who: Client): Promise<DecisionHistory> => ok(who.get("/api/decisions/0009/history"));
  return { dir, ada, gina, olga, history, store, commit };
}

/** Commits without their hashes, which are others in every repository. The oldest one that is told never says what the status was before. */
const told = (commits: readonly DecisionCommit[]) => commits.map(({ sha: _sha, was, ...c }, i) => ({ ...c, ...(was && i < commits.length - 1 ? { was } : {}) }));
/** `steps` as they would be had the decision never been about a hidden part. */
const never = (steps: readonly Step[]): Step[] => steps.map((s) => (s.affects?.some((id) => ["vault", "keys"].includes(id)) ? { ...s, affects: [] } : s));

/** Nothing in an answer says that something is left out, or that it is whole. */
function tellsNothing(h: DecisionHistory): void {
  expect(h.git).toBe(true);
  expect(h.partial).toBe(true);
  expect(Object.keys(h)).not.toContain("more");
  expect(h.uncommitted ?? "changed").toBe("changed");
  for (const c of h.commits) expect(Object.keys(c).filter((k) => !["sha", "date", "author", "status", "was"].includes(k))).toEqual([]);
  // What it was before the oldest one would say that there is an older one.
  expect(h.commits.at(-1)?.was).toBeUndefined();
  // From one commit to the next the status goes on where it was: a step in between that is left out would show.
  h.commits.slice(1).forEach((older, i) => {
    const newer = h.commits[i]!;
    expect(newer.was ?? newer.status, `${newer.date} after ${older.date}`).toBe(older.status);
  });
  expect(JSON.stringify(h)).not.toMatch(/vault|secret|keys|hidden|cannot/i);
}

const LIVES: Record<string, { steps: Step[]; shown: DecisionCommit["status"][] }> = {
  "never about a hidden part": {
    steps: [{}, { status: "accepted" }, { context: "Because it is slow" }],
    shown: ["accepted", "accepted", "proposed"],
  },
  "in the middle": {
    steps: [{}, { status: "accepted" }, { status: "rejected", affects: ["vault"] }, { status: "proposed", affects: [] }, { status: "deprecated" }, { context: "Because it is slow" }],
    shown: ["deprecated", "deprecated"],
  },
  "in the middle, about a part inside the hidden one": {
    steps: [{}, { affects: ["web", "keys"], context: "Keys" }, { affects: ["web"], context: "No keys" }, { status: "accepted" }],
    shown: ["accepted"],
  },
  "twice in the middle": {
    steps: [
      {},
      { affects: ["vault"], context: "A" },
      { affects: [], context: "B" },
      { status: "accepted" },
      { affects: ["vault"], context: "C" },
      { affects: [], context: "D" },
      { status: "rejected" },
    ],
    shown: ["rejected"],
  },
  "at its start": {
    steps: [{ affects: ["vault"] }, { affects: ["web"], context: "Another one" }, { status: "accepted" }, { title: "Use two queues" }],
    shown: ["accepted", "accepted"],
  },
  // The oldest that they see changed the status: only the rest of the list says from what.
  "at its start, and the status changed right after": {
    steps: [{ affects: ["vault"] }, { affects: [], context: "A" }, { status: "accepted" }],
    shown: ["accepted"],
  },
  "until the newest commit": {
    steps: [{}, { affects: ["vault"], context: "A" }, { affects: [], context: "B" }],
    shown: [],
  },
};

describe("a decision that was about a hidden part", () => {
  for (const [name, { steps, shown }] of Object.entries(LIVES)) {
    it(`${name}: the newest commits up to that time, as in a project where it never was`, async () => {
      const [real, clean] = [await lives(steps), await lives(never(steps))];
      const [mine, other] = [await real.history(real.gina), await clean.history(clean.gina)];
      tellsNothing(mine);
      tellsNothing(other);
      expect(mine.commits.map((c) => c.status)).toEqual(shown);
      // What is there is word for word what it would be, and it ends sooner.
      expect(mine.commits.map(({ sha: _sha, ...c }) => c)).toEqual(told(other.commits.slice(0, shown.length)));
      expect(Object.keys(mine)).toEqual(Object.keys(other));
      // Whoever sees everything has the whole of it.
      const all = await real.history(real.ada);
      expect(all.commits).toHaveLength(steps.length);
      expect(all.partial).toBeUndefined();
      expect(all.commits.at(-1)!.added).toBe(true);
    });
  }

  it("until now, in main as it is on disk: not found, as one that does not exist", async () => {
    const { gina, ada, history } = await lives([{}, { status: "accepted" }], { affects: ["vault"] });
    const [hidden, none] = [await gina.get("/api/decisions/0009/history"), await gina.get("/api/decisions/0042/history")];
    expect([hidden.status, hidden.text]).toEqual([404, none.text.replace("0042", "0009")]);
    expect((await history(ada)).uncommitted).toBe("changed");
  });

  it("until the last commit, and changed on disk since: no commit, and no word more", async () => {
    // A known limit: an empty list of a decision that main holds says that something is left out, and "visible parts only" stands there always.
    const { gina, ada, history } = await lives([{}, { status: "accepted" }, { affects: ["vault"], context: "A" }], { affects: [] });
    expect(await history(gina)).toEqual({ git: true, commits: [], partial: true });
    expect(await history(ada)).toMatchObject({ uncommitted: "changed", commits: [{}, {}, {}] });
  });

  it("a commit that changed only the number of a hidden decision is left out without a word", async () => {
    // 0002 is about the vault, 0004 about nothing.
    const { gina, ada, history } = await lives([{}, { supersedes: ["0002"] }, { status: "deprecated" }, { supersedes: ["0002", "0004"] }]);
    const [mine, all] = [await history(gina), await history(ada)];
    tellsNothing(mine);
    expect(mine.commits.map((c) => [c.date, c.status, c.was])).toEqual([
      ["2026-12-01T12:04:00Z", "deprecated", undefined],
      ["2026-12-01T12:03:00Z", "deprecated", "proposed"],
      ["2026-12-01T12:01:00Z", "proposed", undefined],
    ]);
    expect(all.commits.map((c) => c.fields)).toEqual([["Replaces"], undefined, ["Replaces"], undefined]);
  });

  it("a hidden number that main holds and git does not is not told either", async () => {
    const { gina, ada, history } = await lives([{}], { supersedes: ["0002"] });
    expect((await history(ada)).uncommitted).toBe("changed");
    expect(await history(gina)).toEqual({ git: true, commits: [expect.objectContaining({ status: "proposed" })], partial: true });
  });
});

describe("what is hidden now counts for every commit", () => {
  it("a tag that came later ends the list where the decision was about that part, for an app that answered before too", async () => {
    const { ada, gina, history } = await lives([{ affects: ["bank"] }, { status: "accepted" }, { affects: ["web"], context: "Another one" }, { status: "deprecated" }]);
    const before = await history(gina);
    expect(before.commits.map((c) => c.status)).toEqual(["deprecated", "accepted", "accepted", "proposed"]);
    await ok(ada.patch("/api/elements/bank", { tags: { Access: "Secret" } }));
    const after = await history(gina);
    tellsNothing(after);
    // The third commit has the bank on one side.
    expect(told(after.commits)).toEqual(told(before.commits.slice(0, 1)));
    // And it comes back with the tag gone.
    await ok(ada.patch("/api/elements/bank", { tags: { Access: "Open" } }));
    expect((await history(gina)).commits).toEqual(before.commits);
  });

  it("a part that is gone from main stays hidden in the versions that had its tag", async () => {
    const { ada, gina, history, commit } = await lives([{ affects: ["vault"] }, { affects: [], context: "B" }, { status: "accepted" }]);
    await ok(ada.delete("/api/elements/vault"));
    commit("The vault is gone");
    const h = await history(gina);
    tellsNothing(h);
    expect(h.commits.map((c) => [c.status, c.was])).toEqual([["accepted", undefined]]);
  });

  it("a part that the last commit hides, and main on disk does not any more: no commit until that is committed", async () => {
    const { ada, gina, history, commit } = await lives([{ affects: ["bank"] }, { status: "accepted" }]);
    await ok(ada.patch("/api/elements/bank", { tags: { Access: "Secret" } }));
    commit("The bank is secret");
    await ok(ada.patch("/api/elements/bank", { tags: { Access: "Open" } }));
    // The last commit has the decision and does not show it: the list ends before it begins.
    expect(await history(gina)).toEqual({ git: true, commits: [], partial: true });
    commit("And is not any more");
    expect((await history(gina)).commits.map((c) => c.status)).toEqual(["accepted", "proposed"]);
  });
});

describe("each person gets their own", () => {
  const steps: Step[] = [{ affects: ["api"] }, { status: "accepted", affects: ["web"] }, { affects: ["vault"], context: "A" }, { status: "rejected", affects: ["web"] }, { context: "B" }];

  it("two roles that hide other parts, and one that hides none, whoever asks first and as often as they ask", async () => {
    const { ada, gina, olga, history } = await lives(steps);
    const statuses = async (who: Client) => (await history(who)).commits.map((c) => c.status);
    for (const order of [
      [ada, gina, olga],
      [olga, ada, gina],
      [gina, olga, ada],
    ]) {
      const got = new Map<Client, unknown>();
      for (const who of order) got.set(who, await statuses(who));
      // Gina's ends at the vault, Olga's at the api, where the decision began.
      expect(got.get(gina)).toEqual(["rejected"]);
      expect(got.get(olga)).toEqual(["rejected", "rejected", "accepted"]);
      expect(got.get(ada)).toEqual(["rejected", "rejected", "accepted", "accepted", "proposed"]);
    }
    tellsNothing(await history(olga));
  });

  it("at most 10, and no word that there are older ones", async () => {
    // The tenth from the end changed the status.
    const { gina, ada, history } = await lives([{}, ...Array.from({ length: 11 }, (_, i) => (i === 1 ? { status: "accepted" as const } : { context: `Reason ${i}` }))]);
    const [mine, all] = [await history(gina), await history(ada)];
    tellsNothing(mine);
    expect(mine.commits).toHaveLength(10);
    expect(mine.commits.map((c) => c.sha)).toEqual(all.commits.slice(0, 10).map((c) => c.sha));
    expect(all.commits).toHaveLength(12);
    expect(all.commits[9]).toMatchObject({ status: "accepted", was: "proposed" });
    expect(all.more).toBeUndefined();
  });
});

describe("in other versions, and when git says nothing", () => {
  it("an older version and a draft: marked as the visible parts, up to the same time", async () => {
    const { dir, ada, gina, history } = await lives([{}, { affects: ["vault"], context: "A" }, { affects: [], context: "B" }, { status: "accepted" }]);
    const [newest, , , first] = git(dir, "log", "--format=%H", "--", REL).trim().split("\n") as [string, string, string, string];
    for (const [ref, statuses] of [
      [newest, ["accepted"]],
      [first, ["proposed"]],
    ] as const) {
      const h = await history(gina.at(`ref:${ref}`));
      tellsNothing(h);
      expect(h.commits.map((c) => c.status)).toEqual(statuses);
    }
    // The version in which it was about the vault does not have it.
    expect((await gina.at(`ref:${newest}~2`).get("/api/decisions/0009/history")).status).toBe(404);
    const { id } = await ok(ada.post("/api/drafts", { title: "Plan" }));
    const h = await history(gina.at(`draft:${id}`));
    tellsNothing(h);
    expect(h.commits.map((c) => c.status)).toEqual(["accepted"]);
  });

  it("a decision that is in no commit reads as changed and not as new; no repository and no commit say nothing of a kept part", async () => {
    const { gina, ada, history } = await lives([], {});
    expect(await history(ada)).toEqual({ git: true, uncommitted: "new", commits: [] });
    expect(await history(gina)).toEqual({ git: true, uncommitted: "changed", commits: [], partial: true });

    const { root } = shop((_ws, _sc, decisions) => decisions.push(blankDecision("0009", FILE, "Use a queue", "choice", "2026-12-01")));
    saveRoles(root, ROLES, null);
    const alone = await client(root, { users: USERS }).as("gina");
    expect(await history(alone)).toEqual({ git: false, commits: [], partial: true });
    initRepo(root);
    expect(await history(await client(path.resolve(root)).as("gina"))).toEqual({ git: true, uncommitted: "changed", commits: [], partial: true });
  });
});
