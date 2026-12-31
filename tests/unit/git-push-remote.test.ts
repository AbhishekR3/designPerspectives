/** The remote of a project (Wave 17c): accepting an address and proposing one, the remotes that dp does not push to, an address with a sign-in in it that is never said, and what makes dp ask again. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { keyDir } from "../../src/core/credentials.js";
import { lookAtRemote, pushState } from "../../src/core/gitPush.js";
import { acceptedRemote, acceptRemote, proposedRemote, proposeRemote, PUSH_FILE_REL } from "../../src/core/gitRemote.js";
import { makeOwnRepository, removalHistory } from "../../src/core/ownRepository.js";
import type { PushState } from "../../src/shared/types.js";
import { accept, git, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { acceptHere, bareRepo, notPushed, pushAsk, pushed, pushSeen, standInSsh } from "./gitServerFixture.js";

ownGitWorld();

const ADDRESS = "https://git.example.org/team/shop.git";
const HERE = "git@example.org:shop.git";
const both = { push: true, accept: true };
const state = (dir: string): PushState => pushState(pushAsk(dir), both);
const config = (dir: string): string => fs.readFileSync(path.join(dir, ".git/config"), "utf-8");
const common = (dir: string): string => fs.realpathSync(path.join(dir, ".git"));
const order = (over: Partial<Parameters<typeof acceptRemote>[1]> = {}) => ({ address: ADDRESS, credential: null, hostOf: () => "git.example.org", terminal: false, who: "ann", ...over });

describe("accepting an address", () => {
  it("a saved token goes to no address with = in it: a setting for just that one would count more than dP's", async () => {
    const dir = shopRepo();
    const address = "https://git.example.org/team=a/shop.git";
    await expect(acceptRemote(dir, order({ address, credential: "gh" }))).rejects.toThrow('The address has a "=" in it');
    expect([acceptedRemote(common(dir)), git(dir, "remote")]).toEqual([null, ""]);
    expect(await acceptRemote(dir, order({ address }))).toBeNull();
    expect(state(dir)).toMatchObject({ refused: null, remote: { address, accepted: true, credential: null } });
  });

  it("an address that git has a file for, as older ones named a remote, is not asked", async () => {
    const ssh = standInSsh();
    const dir = shopRepo();
    bareRepo(ssh.root);
    await acceptHere(dir, HERE);
    for (const [folder, text] of [
      ["remotes", "URL: git@evil.example:shop.git\n"],
      ["branches", "git@evil.example:shop.git\n"],
    ] as const) {
      put(dir, `.git/${folder}/${HERE}`, text);
      expect(notPushed(await lookAtRemote(pushAsk(dir))), folder).toMatchObject({ code: "remote", reason: expect.stringContaining("another remote whose name is the address of this one") });
      fs.rmSync(path.join(dir, ".git", folder), { recursive: true });
    }
    expect(ssh.calls()).toEqual([]);
    expect((await lookAtRemote(pushAsk(dir))).ok).toBe(true);
  });

  it("gives the repository its remote, records it next to the key file, and says who did it", async () => {
    const dir = shopRepo();
    expect(state(dir)).toMatchObject({ hasRemote: false, remote: null, refused: { code: "no-remote" }, known: null });
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await acceptRemote(dir, order({ credential: "gh" }))).toBeNull();
    expect(said.mock.calls.flat().join("\n")).toContain(`is accepted (by ann): ${ADDRESS}, with the saved token "gh"`);
    expect(git(dir, "remote", "get-url", "origin").trim()).toBe(ADDRESS);
    expect(state(dir)).toMatchObject({ refused: null, hasRemote: true, remote: { address: ADDRESS, accepted: true, credential: "gh" } });
    const file = path.join(keyDir(), "git-remotes-accepted.json");
    const at = expect.any(String);
    const entry = { address: ADDRESS, credential: "gh", at, after: { since: at, knew: "", has: {} } };
    expect(JSON.parse(fs.readFileSync(file, "utf-8"))).toEqual({ version: 1, accepted: { [common(dir)]: entry } });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    // Another one takes its place.
    expect(await acceptRemote(dir, order({ address: HERE }))).toBeNull();
    expect(git(dir, "remote", "get-url", "--all", "origin").trim()).toBe(HERE);
    expect(acceptedRemote(common(dir))).toMatchObject({ address: HERE, credential: null });
  });

  it("a remote that git has already is not accepted by that, and can be, as it is", async () => {
    const dir = shopRepo();
    git(dir, "remote", "add", "origin", HERE);
    expect(state(dir)).toMatchObject({ remote: { address: HERE, accepted: false, credential: null }, refused: { code: "not-accepted" } });
    expect(notPushed(await lookAtRemote(pushAsk(dir))).code).toBe("not-accepted");
    const before = config(dir);
    await acceptHere(dir, HERE);
    expect(config(dir)).toBe(before);
    expect(state(dir)).toMatchObject({ remote: { accepted: true }, refused: null });
    git(dir, "remote", "set-url", "origin", "git@elsewhere.example:shop.git");
    expect(state(dir)).toMatchObject({ remote: { accepted: false }, refused: { code: "not-accepted" } });
  });

  it("what is wrong with the order: the address, this computer itself, a token for another host or with ssh", async () => {
    const dir = shopRepo();
    const before = config(dir);
    const why = (over: Parameters<typeof order>[0]) => acceptRemote(dir, order(over)).then(String, (e: Error) => e.message);
    expect(await why({ address: "https://ann:hunter2@git.example.org/x" })).toContain("must not hold a user name or a token");
    expect(await why({ address: "https://127.0.0.1/shop.git" })).toBe("An address of this computer can be set only with `dp push --set-remote` in a terminal on the computer that runs dP.");
    expect(await why({ credential: "gh", hostOf: () => "github.com" })).toBe('The saved token "gh" is for github.com, and dP gives it to no other host.');
    expect(await why({ credential: "gh", hostOf: () => null })).toBe('There is no saved token "gh" that is for a git host.');
    expect(await why({ credential: "gh", address: HERE })).toContain("with ssh, git signs in with the keys");
    expect(config(dir)).toBe(before);
    expect(acceptedRemote(common(dir))).toBeNull();
  });

  it("a record that cannot be used accepts nothing, and nothing is written to git then", async () => {
    const dir = shopRepo();
    await acceptHere(dir, HERE);
    fs.writeFileSync(path.join(keyDir(), "git-remotes-accepted.json"), "{");
    const before = config(dir);
    expect(state(dir).refused?.code).toBe("not-accepted");
    await expect(acceptRemote(dir, order())).rejects.toThrow("git-remotes-accepted.json (next to dP's key file) is damaged");
    expect(config(dir)).toBe(before);
  });

  it("settings that turn an address into another one: what counts is where a push really goes", async () => {
    const dir = shopRepo();
    vi.stubEnv(
      "GIT_CONFIG_GLOBAL",
      put(dir, "../global", '[url "git@example.org:"]\n\tpushInsteadOf = https://git.example.org/team/\n[url "https://ann:hunter2@secret.example/"]\n\tinsteadOf = short:\n'),
    );
    expect(await acceptRemote(dir, order())).toEqual({ code: "remote", reason: expect.stringContaining("turn this address into another one (insteadOf)") });
    expect(git(dir, "remote").trim()).toBe("");
    git(dir, "remote", "add", "origin", ADDRESS);
    expect(state(dir).remote).toEqual({ address: HERE, accepted: false, credential: null });
    await acceptHere(dir, HERE);
    expect(git(dir, "config", "remote.origin.url").trim()).toBe(ADDRESS);
    expect(state(dir).remote?.accepted).toBe(true);
  });

  it("another repository at the same place starts with nothing accepted", async () => {
    const dir = shopRepo();
    await acceptHere(dir, HERE);
    fs.rmSync(path.join(dir, ".git"), { recursive: true });
    makeOwnRepository(dir);
    expect(acceptedRemote(common(dir))).toBeNull();
  });
});

describe("what is noted when another address takes the place of one", () => {
  const record = (): string => path.join(keyDir(), "git-remotes-accepted.json");
  const branches = (dir: string, n: number): void =>
    void execFileSync("git", ["update-ref", "--stdin"], { cwd: dir, input: Array.from({ length: n }, (_, i) => `create refs/remotes/origin/b${i} HEAD\n`).join("") });
  const noted = (dir: string) => acceptedRemote(common(dir))?.after;

  it("what git knew, up to 5,000 branches of it, once; more than that count for nothing", async () => {
    const dir = shopRepo();
    git(dir, "remote", "add", "origin", HERE);
    branches(dir, 5000);
    expect(state(dir).known).toEqual({ commits: 0, other: 0 });
    await acceptHere(dir, ADDRESS);
    const first = noted(dir);
    expect(first).toEqual({ since: expect.any(String), knew: expect.any(Array), has: {} });
    expect([first?.knew?.length, new Set(first?.knew).size]).toEqual([5000, 5000]);
    expect(fs.statSync(record()).size).toBeLessThan(70_000);
    expect(state(dir).known).toBeNull();
    await acceptHere(dir, ADDRESS, "gh");
    expect(noted(dir)).toEqual(first);
    git(dir, "update-ref", "refs/remotes/origin/one-more", "HEAD");
    expect(state(dir).known).toEqual({ commits: 0, other: 0 });
    await acceptHere(dir, HERE);
    expect(noted(dir)).toMatchObject({ knew: null });
    git(dir, "update-ref", "refs/remotes/origin/two-more", "HEAD");
    expect(state(dir).known).toBeNull();
  });

  it("another address set with git says at once what it says once it is accepted; one that nobody ever accepted keeps what git knows", async () => {
    const ssh = standInSsh();
    const dir = shopRepo();
    for (const name of ["shop.git", "other.git"]) bareRepo(ssh.root, name);
    const [first, other] = ["git@example.org:shop.git", "git@example.org:other.git"] as const;
    git(dir, "remote", "add", "origin", first);
    git(dir, "push", "-q", "origin", "main");
    const all = { known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } };
    const nothing = { known: null, lastPush: null };
    expect(state(dir)).toMatchObject({ ...all, remote: { address: first, accepted: false } });
    await acceptHere(dir, first);
    expect(state(dir)).toMatchObject(all);

    git(dir, "remote", "set-url", "origin", other);
    expect(state(dir)).toMatchObject({ ...nothing, remote: { address: other, accepted: false } });
    await acceptHere(dir, other);
    expect(state(dir)).toMatchObject({ ...nothing, remote: { address: other, accepted: true } });
    pushed(await pushSeen(pushAsk(dir)));
    expect(state(dir)).toMatchObject(all);
    // What dp noted of the accepted one says nothing of the next either, and is there again with the address.
    git(dir, "remote", "set-url", "origin", first);
    expect(state(dir)).toMatchObject(nothing);
    git(dir, "remote", "set-url", "origin", other);
    expect(state(dir)).toMatchObject(all);
  });

  it("an address that dP does not take, set with git after an accepted one, does not count what was pushed to the accepted one", async () => {
    const ssh = standInSsh();
    const dir = shopRepo();
    bareRepo(ssh.root, "shop.git");
    git(dir, "remote", "add", "origin", HERE);
    git(dir, "push", "-q", "origin", "main");
    await acceptHere(dir, HERE);
    expect(state(dir).known).toEqual({ commits: 0, other: 0 });
    for (const address of ["https://ann:hunter2@other.example/x.git", "/srv/elsewhere.git"]) {
      git(dir, "remote", "set-url", "origin", address);
      expect(state(dir), address).toMatchObject({ known: null, lastPush: null });
    }
    git(dir, "remote", "set-url", "origin", HERE);
    expect(state(dir)).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } });
  });

  it("what a look finds at an address that git had already is noted too", async () => {
    const ssh = standInSsh();
    const dir = shopRepo();
    const bare = bareRepo(ssh.root, "shop.git");
    git(dir, "remote", "add", "origin", HERE);
    git(dir, "push", "-q", "origin", "main");
    await acceptHere(dir, HERE);
    put(dir, "architecture/n.md", "x");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "one");
    expect(state(dir).known).toEqual({ commits: 1, other: 0 });
    // By a push that git here knows nothing of.
    git(dir, "push", "-q", bare, "main");
    expect(notPushed(await lookAtRemote(pushAsk(dir))).code).toBe("up-to-date");
    expect(state(dir).known).toEqual({ commits: 0, other: 0 });
    // Accepting it again keeps that.
    await acceptHere(dir, HERE);
    expect(state(dir).known).toEqual({ commits: 0, other: 0 });
  });

  it("a branch may be called like a part of JavaScript, and a record in another form accepts nothing", async () => {
    const ssh = standInSsh();
    const dir = shopRepo();
    bareRepo(ssh.root);
    git(dir, "switch", "-q", "-c", "__proto__");
    await acceptHere(dir, HERE);
    pushed(await pushSeen(pushAsk(dir)));
    expect(Object.keys(noted(dir)?.has ?? {})).toEqual(["__proto__"]);
    expect(state(dir)).toMatchObject({ known: { commits: 0, other: 0 }, lastPush: { at: expect.any(String) } });
    git(dir, "switch", "-q", "-c", "constructor");
    expect(state(dir)).toMatchObject({ known: { commits: 0 }, lastPush: null });

    const doc = fs.readFileSync(record(), "utf-8");
    const { sha } = Object.values(noted(dir)?.has ?? {})[0] ?? { sha: "" };
    for (const [from, to] of [
      ['"knew": ""', '"knew": "x"'],
      ['"knew": ""', '"knew": []'],
      ['"knew": ""', '"knew": "", "more": 1'],
      [`"sha": "${sha}"`, '"sha": "HEAD"'],
      [`"ref": "${sha}"`, '"ref": "main"'],
      [`"ref": "${sha}"`, '"rev": null'],
      ['"since": "2', '"since": "x'],
    ] as const) {
      expect(doc).toContain(from);
      fs.writeFileSync(
        record(),
        doc.replace(from, () => to),
      );
      expect(acceptedRemote(common(dir)), to).toBeNull();
    }
    fs.writeFileSync(record(), doc);
    expect(acceptedRemote(common(dir))).not.toBeNull();
  });
});

describe("a remote that dP does not push to", () => {
  it.each<[string, string[][], string]>([
    ["several addresses", [["remote", "set-url", "--add", "origin", "https://b.example/x"]], "several addresses"],
    ["an address of its own for pushing", [["config", "remote.origin.pushurl", ADDRESS]], "separate address for pushing"],
    ["a mirror", [["config", "remote.origin.mirror", "true"]], "a mirror"],
    ["another program", [["config", "remote.origin.vcs", "ext"]], "not a git server"],
  ])("%s: said, never pushed to, and not replaced by dP", async (_, commands, says) => {
    const dir = shopRepo();
    git(dir, "remote", "add", "origin", ADDRESS);
    for (const c of commands) git(dir, ...c);
    const s = state(dir);
    expect(s).toMatchObject({ hasRemote: true, remote: null, remoteProblem: expect.stringContaining(says), refused: { code: "remote" } });
    expect(notPushed(await lookAtRemote(pushAsk(dir)))).toMatchObject({ code: "remote", reason: s.remoteProblem });
    const before = config(dir);
    expect(await acceptRemote(dir, order())).toMatchObject({ code: "remote" });
    expect(config(dir)).toBe(before);
  });

  it.each([
    "https://ann:hunter2@git.example.org/x.git",
    "https://hunter2@git.example.org/x.git",
    "../hunter2",
    "file:///srv/hunter2",
    "http://git.example.org/hunter2",
    "ext::sh -c hunter2",
    "https://hunter2 .example/x",
  ])("%s: nothing says it, and an accepted address can take its place", async (address) => {
    const dir = shopRepo();
    git(dir, "remote", "add", "origin", address);
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const [s, look] = [state(dir), await lookAtRemote(pushAsk(dir))];
    expect(s).toMatchObject({ hasRemote: true, remote: null, remoteProblem: expect.stringContaining("holds a sign-in, or is not a plain https or ssh address") });
    expect(await acceptRemote(dir, order())).toBeNull();
    expect(JSON.stringify([s, look, state(dir), said.mock.calls])).not.toMatch(/hunter2|ann:/);
    expect(state(dir).remote?.accepted).toBe(true);
  });
});

describe("where git's settings hold the address", () => {
  it("in another file than the repository's own: git would write a second one beside it, so dP changes nothing", async () => {
    const dir = shopRepo();
    put(dir, ".git/team.cfg", `[remote "origin"]\n\turl = ${HERE}\n`);
    git(dir, "config", "include.path", "team.cfg");
    const before = config(dir);
    expect(await acceptRemote(dir, order())).toMatchObject({ code: "remote", reason: expect.stringContaining("not in the repository's own settings file (.git/config)") });
    expect([config(dir), state(dir).remote]).toEqual([before, { address: HERE, accepted: false, credential: null }]);
    // The one it has can be accepted: nothing is written then.
    await acceptHere(dir, HERE);
    expect([config(dir), state(dir).remote?.accepted]).toEqual([before, true]);
  });

  it("an empty insteadOf is the start of every address: dP asks git where it leads, and does not go there", async () => {
    const ssh = standInSsh();
    const dir = shopRepo();
    git(dir, "remote", "add", "origin", "ithub.com:team/repo");
    git(dir, "config", "url.g.insteadOf", "");
    expect(state(dir).remote?.address).toBe("github.com:team/repo"); // where git ends up
    await acceptHere(dir, "github.com:team/repo");
    accept(dir);
    expect(notPushed(await lookAtRemote(pushAsk(dir)))).toMatchObject({ code: "remote", reason: expect.stringContaining("insteadOf") });
    expect(ssh.calls()).toEqual([]);
  });
});

describe("proposing an address", () => {
  it("is kept beside git's settings, private and out of git, until somebody accepts one", async () => {
    const dir = shopRepo();
    const before = config(dir);
    expect(proposeRemote(dir, ` ${ADDRESS} `, "tina")).toBeNull();
    expect(config(dir)).toBe(before);
    expect(state(dir)).toMatchObject({ hasRemote: false, proposed: { address: ADDRESS, by: "tina", at: expect.any(String) }, refused: { code: "no-remote" } });
    expect(fs.statSync(path.join(dir, PUSH_FILE_REL)).mode & 0o777).toBe(0o600);
    expect(git(dir, "status", "--porcelain", "--untracked-files=all")).not.toContain(".dp");
    await acceptHere(dir, ADDRESS);
    expect(state(dir).proposed).toBeUndefined();
    // Another one waits beside the accepted one; the accepted one again takes it back.
    proposeRemote(dir, HERE, null);
    expect(state(dir)).toMatchObject({ remote: { address: ADDRESS, accepted: true }, proposed: { address: HERE, by: null }, refused: null });
    proposeRemote(dir, ADDRESS, "tina");
    expect(state(dir).proposed).toBeUndefined();
    // Nothing of it is left to come back later.
    git(dir, "remote", "set-url", "origin", HERE);
    expect(state(dir).proposed).toBeUndefined();
  });

  it("in several projects of one repository: the newest counts, and what is older than the accepted one does not", async () => {
    const top = path.dirname(shopRepo());
    const [one, two] = [path.join(top, "shop"), path.join(top, "other")];
    fs.mkdirSync(two);
    const [a, b, c] = ["a", "b", "c"].map((n) => `git@example.org:${n}.git`) as [string, string, string]; // three names, three addresses
    const at = (minute: number) => () => new Date(Date.UTC(2100, 0, 1, 0, minute));
    put(two, PUSH_FILE_REL, JSON.stringify({ proposed: { address: b, by: "bob", at: at(2)().toISOString() } }));
    const now = () => pushState(pushAsk(one, { around: () => ({ roots: [one, two], projects: ["shop"], mayNot: null }) }), both).proposed;
    expect(now()).toMatchObject({ address: b, by: "bob" });
    proposeRemote(one, a, "ann", at(1));
    expect(now()).toMatchObject({ address: b });
    proposeRemote(one, c, "ann", at(3));
    expect(now()).toMatchObject({ address: c, by: "ann" });
    // A terminal knows nothing of the hub's projects, and yet that settles all that was proposed before.
    expect(await acceptRemote(one, order({ address: HERE, terminal: true }), at(4))).toBeNull();
    expect([proposedRemote(one), proposedRemote(two)?.address]).toEqual([null, b]);
    expect(now()).toBeUndefined();
    proposeRemote(one, c, "ann", at(5));
    expect(now()).toMatchObject({ address: c });
    // Taken back in one, it is taken back in all.
    put(two, PUSH_FILE_REL, JSON.stringify({ proposed: { address: b, by: "bob", at: at(5)().toISOString() } }));
    proposeRemote(one, HERE.trim(), "ann", at(5), () => [one, two]);
    expect([proposedRemote(one), proposedRemote(two), now()]).toEqual([null, null, undefined]);
    proposeRemote(one, c, "ann", at(5));
    // Accepted in a hub, it is taken out everywhere.
    expect(await acceptRemote(one, order({ address: c, projectsIn: () => [one, two, path.join(top, "gone")] }), at(6))).toBeNull();
    expect([proposedRemote(one), proposedRemote(two)]).toEqual([null, null]);
  });

  it("takes the same addresses, and none of this computer", () => {
    const dir = shopRepo();
    expect(() => proposeRemote(dir, "https://ann:hunter2@git.example.org/x", "tina")).toThrow("must not hold a user name or a token");
    expect(() => proposeRemote(dir, "https://localhost/x", "tina")).toThrow("An address of this computer can be set only");
    expect(fs.existsSync(path.join(dir, PUSH_FILE_REL))).toBe(false);
  });

  it("a file that came with the folder: one that dP would not take is no proposal, and a damaged one is not written over", () => {
    const dir = shopRepo();
    const holds = (doc: unknown): unknown => (put(dir, PUSH_FILE_REL, typeof doc === "string" ? doc : JSON.stringify(doc)), proposedRemote(dir));
    const at = "2026-12-25T10:00:00.000Z";
    expect(holds({ proposed: { address: ADDRESS, by: "x".repeat(500), at }, later: 1 })).toEqual({ address: ADDRESS, by: "x".repeat(200), at });
    for (const proposed of [null, "x", { address: "file:///x", by: null, at }, { address: "https://127.0.0.1/x", by: null, at }, { address: ADDRESS, by: null, at: "soon" }, { address: 1, at }])
      expect(holds({ proposed })).toBeNull();
    holds({ later: 1 });
    proposeRemote(dir, ADDRESS, null);
    expect(JSON.parse(fs.readFileSync(path.join(dir, PUSH_FILE_REL), "utf-8"))).toMatchObject({ later: 1, proposed: { address: ADDRESS } });
    expect(holds("{")).toBeNull();
    expect(() => proposeRemote(dir, ADDRESS, null)).toThrow("dP cannot use .dp/push.json");
    fs.rmSync(path.join(dir, ".dp"), { recursive: true });
    fs.mkdirSync(path.join(dir, "other"));
    fs.symlinkSync("other", path.join(dir, ".dp"));
    expect(() => proposeRemote(dir, ADDRESS, null)).toThrow("dP cannot use .dp/push.json");
    expect(fs.readdirSync(path.join(dir, "other"))).toEqual([]);
  });
});

describe("the repository's programs", () => {
  it("asking the remote starts them, so it needs the OK too, and looking at the state starts none", async () => {
    const ssh = standInSsh();
    const dir = shopRepo();
    bareRepo(ssh.root);
    await acceptHere(dir, HERE);
    git(dir, "config", "core.sshCommand", `touch "${dir}/started"; ssh`);
    const s = state(dir);
    expect(s).toMatchObject({
      refused: { code: "programs", reason: expect.stringContaining("when dP asks its remote or pushes") },
      programs: { accepted: false, list: [{ kind: "setting", name: "core.sshcommand" }] },
    });
    expect(notPushed(await lookAtRemote(pushAsk(dir))).code).toBe("programs");
    expect(fs.existsSync(path.join(dir, "started"))).toBe(false);
    accept(dir);
    expect(state(dir)).toMatchObject({ refused: null, programs: { accepted: true, hash: s.programs?.hash } });
    // Not for somebody on another computer, until that is said too.
    expect(notPushed(await lookAtRemote(pushAsk(dir, { here: false })))).toMatchObject({ code: "programs", reason: expect.stringContaining("dp push --accept-programs --also-elsewhere") });
    expect(fs.existsSync(path.join(dir, "started"))).toBe(false);
    pushed(await pushSeen(pushAsk(dir)));
    expect(fs.existsSync(path.join(dir, "started"))).toBe(true);
    git(dir, "config", "core.sshCommand", "ssh -v");
    expect(notPushed(await lookAtRemote(pushAsk(dir))).code).toBe("programs");
  });

  it("where nothing can be pushed from: no repository, no branch, no commit yet", async () => {
    const dir = shopRepo();
    await acceptHere(dir, HERE);
    git(dir, "switch", "-q", "--detach");
    expect(state(dir)).toMatchObject({ branch: null, known: null, refused: { code: "detached" } });
    git(dir, "switch", "-q", "--orphan", "fresh");
    put(dir, "architecture/workspace.json", "{}");
    expect(state(dir)).toMatchObject({ branch: "fresh", known: null, refused: { code: "no-commit" } });
    fs.rmSync(path.join(dir, ".git"), { recursive: true });
    expect(state(dir)).toMatchObject({ repository: null, hasRemote: false, refused: { code: "no-repository" } });
    expect(notPushed(await lookAtRemote(pushAsk(dir))).code).toBe("no-repository");
  });

  it("a repository that dP does not read, or whose remote git cannot say: whether there is a remote is not known", async () => {
    const dir = shopRepo();
    await acceptHere(dir, HERE);
    git(dir, "config", "core.repositoryFormatVersion", "1");
    git(dir, "config", "extensions.something", "x");
    expect(state(dir)).toMatchObject({ hasRemote: null, remote: null, refused: { code: "outside" } });
    const own = shopRepo();
    fs.appendFileSync(path.join(own, ".git/config"), '[remote "origin"]\n\turl\n');
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(state(own)).toMatchObject({ branch: "main", hasRemote: null, remote: null, refused: { code: "failed" } });
  });
});

describe("removing a project", () => {
  it("says how many of the commits that go are on no remote, on any branch", async () => {
    const ssh = standInSsh();
    const dir = shopRepo();
    bareRepo(ssh.root);
    const history = () => removalHistory(dir, { whole: true, inHub: true });
    expect(history()).toMatchObject({ commits: 1, notPushed: 1, goes: true });
    await acceptHere(dir, HERE);
    pushed(await pushSeen(pushAsk(dir)));
    expect(history()).toMatchObject({ commits: 1, notPushed: 0 });
    git(dir, "commit", "-q", "--allow-empty", "-m", "two");
    git(dir, "switch", "-q", "-c", "side");
    git(dir, "commit", "-q", "--allow-empty", "-m", "three");
    expect(history()).toMatchObject({ commits: 3, notPushed: 2 });
  });
});
