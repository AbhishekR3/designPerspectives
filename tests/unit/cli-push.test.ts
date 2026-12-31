/** `dp push` (Wave 17c): sets and accepts the remote's address, asks before anything that was not agreed to, pushes, stops with Ctrl+C, and its exit codes. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PUSH_EXIT } from "../../src/cli.js";
import { CredentialStore, keyDir } from "../../src/core/credentials.js";
import { acceptedRemote } from "../../src/core/gitRemote.js";
import { initHub } from "../../src/server/hub.js";
import { git, head, hook, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { bareRepo, gitServer, standInSsh, TOKEN } from "./gitServerFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

interface Ended {
  status: number | null;
  stdout: string;
  stderr: string;
}
/** Run `dp push` beside this process (the git server of a test runs in it). `seen`: called with all it said so far. */
function dp(args: string[], seen?: (stop: (sig: NodeJS.Signals) => void) => void): Promise<Ended> {
  const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", "push", ...args], { stdio: ["ignore", "pipe", "pipe"], env: process.env });
  const said = { stdout: "", stderr: "" };
  for (const s of ["stdout", "stderr"] as const) child[s].on("data", (b: Buffer) => (said[s] += b.toString("utf-8")));
  seen?.((sig) => child.kill(sig));
  return new Promise((resolve) => child.on("close", (status) => resolve({ status, ...said })));
}
const ADDRESS = "git@example.org:shop.git";
const there = (dir: string): string => git(dir, "for-each-ref", "--format=%(objectname)", "refs/heads/main").trim();
const accepted = (dir: string) => acceptedRemote(fs.realpathSync(path.join(dir, ".git")));
const NOT_YET = `This repository pushes to ${ADDRESS}, and nobody has accepted that address on this computer yet.\n`;

describe("dp push", () => {
  it("--set-remote sets and accepts an address and stops; then dp push says what goes and pushes it; then there is nothing left", async () => {
    const ssh = standInSsh();
    const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
    expect(await dp([dir])).toEqual({ status: PUSH_EXIT.refused, stdout: "", stderr: "This repository has no remote to push to yet. Set one with dp push --set-remote ADDRESS.\n" });
    expect(await dp([dir, "--set-remote", ADDRESS])).toEqual({ status: PUSH_EXIT.done, stdout: `dP pushes this project to ${ADDRESS} from now on.\n`, stderr: "" });
    expect(accepted(dir)).toMatchObject({ address: ADDRESS, credential: null });
    expect(ssh.calls()).toEqual([]);

    // The first commit holds the README too: nobody can be asked here.
    const line = `main to ${ADDRESS}, which does not have this branch yet: 1 commit not pushed, and it is not about the architecture.\n  ${head(dir).slice(0, 7)} first  (outside architecture/)\n`;
    expect(await dp([dir])).toEqual({
      status: PUSH_EXIT.refused,
      stdout: line,
      stderr: "Nothing was pushed. Some of these commits are not about the architecture; run dp push --yes to push them too.\n",
    });
    expect(there(bare)).toBe("");
    expect(await dp([dir, "--yes"])).toEqual({
      status: PUSH_EXIT.done,
      stdout: `${line}Pushed 1 commit to main at ${ADDRESS}, which did not have this branch before.\n`,
      stderr: "",
    });
    expect(there(bare)).toBe(head(dir));

    put(dir, "architecture/note.txt", "x\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "a \u001b[31mnote");
    const again = await dp([dir]);
    expect([again.status, again.stderr]).toEqual([PUSH_EXIT.done, ""]);
    expect(again.stdout).toMatch(/: 1 commit not pushed\.\n {2}[0-9a-f]{7} a note\nPushed 1 commit to main at/);
    expect(await dp([dir])).toEqual({ status: PUSH_EXIT.done, stdout: "The remote has every commit of this branch already.\n", stderr: "" });
    git(dir, "switch", "-q", "-c", "side");
    const side = await dp([dir]);
    expect([side.status, side.stdout.split("\n")[0]]).toEqual([PUSH_EXIT.done, `side to ${ADDRESS}, which does not have this branch yet: it has all of these commits already, on another branch.`]);
    expect(git(bare, "rev-parse", "side").trim()).toBe(head(dir));
  });

  it("reads the saved credentials only for a push that needs one", async () => {
    const ssh = standInSsh();
    const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
    put(dir, ".dp/credentials.json", "{");
    expect(await dp([dir, "--set-remote", ADDRESS])).toMatchObject({ status: PUSH_EXIT.done, stderr: "" });
    expect(await dp([dir, "--yes"])).toMatchObject({ status: PUSH_EXIT.done, stderr: "" });
    expect(there(bare)).toBe(head(dir));
    const token = await dp([dir, "--set-remote", "https://git.example.org/shop.git", "--token", "gh"]);
    expect([token.status, token.stderr]).toEqual([PUSH_EXIT.refused, expect.stringContaining("not a credentials file")]);
    expect(fs.readFileSync(path.join(dir, ".dp/credentials.json"), "utf-8")).toBe("{");
  });

  it("an address that the repository has already is asked about, and --yes accepts it; what cannot be, is said", async () => {
    const ssh = standInSsh();
    const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
    git(dir, "remote", "add", "origin", ADDRESS);
    expect(await dp([dir])).toEqual({
      status: PUSH_EXIT.refused,
      stdout: NOT_YET,
      stderr: "Nothing was pushed. Run dp push --yes to accept the address and push, or dp push --set-remote for another one.\n",
    });
    expect([ssh.calls(), accepted(dir)]).toEqual([[], null]);
    const yes = await dp([dir, "--yes"]);
    expect([yes.status, yes.stdout.startsWith(`${NOT_YET}dP pushes this project to ${ADDRESS} from now on.\nmain to ${ADDRESS}`)]).toEqual([PUSH_EXIT.done, true]);
    expect(there(bare)).toBe(head(dir));

    for (const [args, says] of [
      [["--token", "gh"], "--token goes with --set-remote.\n"],
      [["--also-elsewhere"], "--also-elsewhere goes with --accept-programs.\n"],
      [["--set-remote", "https://ann:hunter2@example.org/x"], expect.stringContaining("must not hold a user name or a token")],
      [["--set-remote", "https://example.org/x", "--token", "gh"], 'There is no saved token "gh" that is for a git host.\n'],
      [["--set-remote", "/srv/x"], expect.any(String)],
    ] as const) {
      const r = await dp([dir, ...args]);
      expect([r.status, r.stdout, r.stderr], args.join(" ")).toEqual([PUSH_EXIT.refused, "", says]);
      expect(r.stderr).not.toContain("hunter2");
    }
    expect(git(dir, "remote", "get-url", "origin").trim()).toBe(ADDRESS);
    // By hand to an address with a sign-in: refused, and not said.
    git(dir, "remote", "set-url", "origin", "https://ann:hunter2@example.org/x");
    const hand = await dp([dir, "--yes"]);
    expect([hand.status, hand.stdout]).toEqual([PUSH_EXIT.refused, ""]);
    expect(hand.stderr).toContain("holds a sign-in, or is not a plain https or ssh address");
    expect(hand.stderr).not.toContain("hunter2");
  });

  it("the repository's programs are listed and refused until they are accepted; what a hook printed is shown", async () => {
    const ssh = standInSsh();
    const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
    await dp([dir, "--set-remote", ADDRESS]);
    hook(dir, "pre-push", 'echo "password=hunter2hunter2 is wrong" >&2; test -f allowed');
    const asked = await dp([dir, "--yes"]);
    expect([asked.status, asked.stdout]).toEqual([PUSH_EXIT.refused, ""]);
    expect(asked.stderr).toContain("\n  hook pre-push, from .git/hooks/pre-push\nLook at them, then run dp push --accept-programs. dP asks again when they change.\n");
    expect(ssh.calls()).toEqual([]);
    const no = await dp([dir, "--yes", "--accept-programs"]);
    expect(no.status).toBe(PUSH_EXIT.refused);
    expect(no.stdout).toContain("Accepted for commits and pushes made on this computer:\n  hook pre-push");
    expect(no.stderr).toMatch(/^The pre-push hook of this repository refused the push\.\npassword=/);
    expect(no.stderr).not.toContain("hunter2");
    expect(there(bare)).toBe("");
    put(dir, "allowed", "");
    // Accepted once; the same ones may be widened later.
    const wider = await dp([dir, "--yes", "--accept-programs", "--also-elsewhere"]);
    expect([wider.status, wider.stdout.includes("Accepted for every commit and push from dP, whoever asks for it and on whichever computer:")]).toEqual([PUSH_EXIT.done, true]);
    expect(fs.readFileSync(path.join(keyDir(), "git-programs-accepted.json"), "utf-8")).toContain('"elsewhere": true');
    expect(there(bare)).toBe(head(dir));
  });

  it("no model is 2; a remote that has more says to pull", async () => {
    const none = await dp([tmpDir()]);
    expect([none.status, none.stdout]).toEqual([PUSH_EXIT.noModel, ""]);
    const ssh = standInSsh();
    const [dir] = [shopRepo(), bareRepo(ssh.root)];
    await dp([dir, "--set-remote", ADDRESS]);
    await dp([dir, "--yes"]);
    git(dir, "commit", "-q", "--amend", "-m", "another first");
    expect(await dp([dir, "--yes"])).toEqual({
      status: PUSH_EXIT.refused,
      stdout: "",
      stderr: "The remote has commits this project does not have. Pull first (git pull origin main in the project folder), then push again.\n",
    });
  });

  it("a commit that comes between what it lists and the push: nothing goes, and it says to run it again", async () => {
    const dir = shopRepo();
    const beside = path.dirname(dir);
    const bare = bareRepo(beside);
    // The server's end of the first look: somebody commits right after it.
    const ssh = standInSsh(`for last; do :; done\n(cd "${beside}" && eval "$last")\n[ -f "${beside}/once" ] || { : > "${beside}/once"; git -C "${dir}" commit -q --allow-empty -m between; }`);
    await dp([dir, "--set-remote", ADDRESS]);
    const r = await dp([dir, "--yes"]);
    expect([r.status, r.stderr]).toEqual([PUSH_EXIT.refused, "Something changed since you were shown this. Run dp push again.\n"]);
    expect(ssh.calls()).toHaveLength(2);
    expect(there(bare)).toBe("");
    expect((await dp([dir, "--yes"])).status).toBe(PUSH_EXIT.done);
    expect(there(bare)).toBe(head(dir));
  });

  it("a saved token of the hub that lists the project signs in, on an address of this computer; the token is printed nowhere", async () => {
    const server = await gitServer({ user: "x-access-token", password: TOKEN });
    const bare = bareRepo(server.root);
    const dir = shopRepo();
    const hub = path.dirname(dir);
    initHub(hub, { name: "Hub" });
    const file = path.join(hub, "hub.json");
    const doc: { projects: object[] } = JSON.parse(fs.readFileSync(file, "utf-8"));
    fs.writeFileSync(file, JSON.stringify({ ...doc, projects: [{ id: "shop", path: "shop" }] }));
    // The project's own store is not looked at.
    new CredentialStore(dir).add({ name: "own", provider: "github", host: server.host, value: "another" });
    new CredentialStore(hub).add({ name: "gh", provider: "github", host: server.host, value: TOKEN });
    const address = `${server.url}/shop.git`;
    expect((await dp([dir, "--set-remote", address, "--token", "own"])).stderr).toBe('There is no saved token "own" that is for a git host.\n');
    const set = await dp([dir, "--set-remote", address, "--token", "gh"]);
    expect([set.status, set.stdout]).toEqual([PUSH_EXIT.done, `dP pushes this project to ${address} from now on, with the saved token "gh" when git's own sign-in is refused.\n`]);
    const r = await dp([dir, "--yes"]);
    expect([r.status, r.stderr]).toEqual([PUSH_EXIT.done, ""]);
    expect(r.stdout).toContain('which did not have this branch before. The remote took the saved token "gh".\n');
    expect(there(bare)).toBe(head(dir));
    expect(JSON.stringify([set, r])).not.toContain(TOKEN);
  });

  it.each(["SIGINT", "SIGTERM"] as const)("%s while a hook runs: git is stopped, dP looks whether the remote has the commits, and says so", async (sig) => {
    const ssh = standInSsh();
    const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
    await dp([dir, "--set-remote", ADDRESS]);
    hook(dir, "pre-push", "touch started; sleep 60; touch ended");
    let stop: (sig: NodeJS.Signals) => void = () => expect.fail("not started");
    const running = dp([dir, "--yes", "--accept-programs"], (s) => (stop = s));
    await vi.waitUntil(() => fs.existsSync(path.join(dir, "started")), { timeout: 20_000, interval: 50 });
    const before = ssh.calls().length;
    stop(sig);
    const r = await running;
    expect(r.status).toBe(PUSH_EXIT.refused);
    expect(r.stderr).toMatch(/stopped/);
    expect(ssh.calls().length, "it asked again").toBeGreaterThan(before);
    expect(there(bare)).toBe("");
    expect(fs.existsSync(path.join(dir, "ended"))).toBe(false);
  });
});
