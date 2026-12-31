/** The saved token of a push (Wave 17c): when git gets it, that it is in no argument, no environment, no file, no log and no answer, and that no hook, other host or credential helper gets it. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { keyDir } from "../../src/core/credentials.js";
import { lookAtRemote, pushState, testGitToken } from "../../src/core/gitPush.js";
import { forAddress } from "../../src/core/gitTokenRun.js";
import { gitJob } from "../../src/core/gitWriteRun.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { accept, git, head, hook, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { acceptHere, bareRepo, gitServer, notPushed, pushAsk, pushed, pushSeen, savedFor, TOKEN, type GitServer, type GitServerOptions } from "./gitServerFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

const FORMS = [TOKEN, encodeURIComponent(TOKEN), ...[TOKEN, `git:${TOKEN}`].map((t) => Buffer.from(t).toString("base64"))];
const holds = (text: string): boolean => FORMS.some((f) => text.includes(f));
/** Every file below these folders that holds the token. */
const filesWith = (...dirs: string[]): string[] =>
  dirs.flatMap((dir) =>
    (fs.readdirSync(dir, { recursive: true }) as string[]).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile() && holds(fs.readFileSync(f, "latin1"))),
  );
const NO_OWN = "The remote asks for a sign-in, and git has none for it on the computer that runs dP.";

/** A project whose accepted remote, with the token "gh", is an empty repository on a server that takes that token. */
async function shopWith(options: GitServerOptions = {}): Promise<{ dir: string; bare: string; server: GitServer; ask: ReturnType<typeof pushAsk>; signIns: () => (string | null)[] }> {
  const server = await gitServer({ user: "git", password: TOKEN, ...options });
  const [dir, bare] = [shopRepo(), bareRepo(server.root)];
  await acceptHere(dir, `${server.url}/shop.git`, "gh");
  return { dir, bare, server, ask: pushAsk(dir, { tokens: savedFor(server.host) }), signIns: () => server.requests.map((r) => r.signIn) };
}
const mainAt = (bare: string): string => git(bare, "for-each-ref", "--format=%(objectname)", "refs/heads/main").trim();
/** The person's own settings, for this test. */
const mySettings = (text: string): void => vi.stubEnv("GIT_CONFIG_GLOBAL", put(tmpDir(), "global", text)) && undefined;

/** The made-up token as a pattern for grep that is not the token itself, so that a script with it is no find. */
const PATTERN = `[${TOKEN[0] ?? ""}]${TOKEN.slice(1)}`;
/** A pre-push hook that asks for the token in the ways that git was told of (only in a push is descriptor 8 dp's pipe). It keeps what it was answered, and of its environment only whether the token is in it. */
const curious = (dir: string, host: string): string =>
  hook(
    dir,
    "pre-push",
    `{ cat; echo "in the environment: $(env | grep -c '${PATTERN}')"; echo "events: $GIT_TRACE2_EVENT"; printf 'protocol=https\\nhost=${host}\\n\\n' | git credential fill; test -n "$GIT_TRACE2_EVENT" && { echo dp-token >&8; cat <&8; }; } > "${dir}/found" 2>&1\nexit 0`,
  );
const found = (dir: string): string => fs.readFileSync(path.join(dir, "found"), "utf-8");

describe("when git gets the saved token", () => {
  it("a server that asks at once: after git's own sign-in, before the hook, which finds it nowhere", async () => {
    const { dir, bare, server, ask, signIns } = await shopWith();
    curious(dir, server.host);
    accept(dir);
    // Every start of git: its arguments, and whether the token is in its environment.
    const [bin, log] = [tmpDir(), path.join(tmpDir(), "calls")];
    const real = execFileSync("which", ["git"], { encoding: "utf-8" }).trim();
    put(bin, "git", `#!/bin/sh\n{ echo "$@"; env | grep -q '${PATTERN}' && echo "IN THE ENVIRONMENT"; } >> "${log}"\nexec "${real}" "$@"\n`, 0o755);
    vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH ?? ""}`);
    const said = vi.spyOn(console, "error").mockImplementation(() => {});

    const answer = await pushSeen(ask);
    expect(pushed(answer)).toMatchObject({ sha: head(dir), token: "gh" });
    expect(mainAt(bare)).toBe(head(dir));
    expect(signIns()).toContain(`git:${TOKEN}`);
    expect(found(dir)).toContain("in the environment: 0\nevents: 8\n");
    expect(holds(found(dir))).toBe(false);
    const calls = fs.readFileSync(log, "utf-8");
    expect(calls).toContain("push --porcelain");
    expect(calls).not.toContain("IN THE ENVIRONMENT");
    expect(holds(calls + JSON.stringify([answer, said.mock.calls]))).toBe(false);
    expect(filesWith(dir, bare, keyDir())).toEqual([]);
  });

  it("a server that anyone may read asks at the push: the look goes without, and the push once more with it", async () => {
    const { dir, server, ask, signIns } = await shopWith({ asks: "to-push" });
    curious(dir, server.host);
    accept(dir);
    expect((await lookAtRemote(ask)).ok).toBe(true);
    expect(new Set(signIns())).toEqual(new Set([null]));
    expect(pushed(await pushSeen(ask)).token).toBe("gh");
    expect(holds(found(dir))).toBe(false);
  });

  it("a server that asks after the hook has started does not get it, and the hook neither", async () => {
    const { dir, bare, server, ask, signIns } = await shopWith({ asks: "late" });
    curious(dir, server.host);
    accept(dir);
    expect(notPushed(await pushSeen(ask))).toMatchObject({
      code: "refused",
      reason: `${NO_OWN} The remote asks for a sign-in only after a hook of this repository has started, and dP hands out the saved token "gh" only before that. Push with git.`,
    });
    expect(holds(found(dir))).toBe(false);
    expect(signIns().every((s) => !s?.includes(TOKEN))).toBe(true);
    expect(mainAt(bare)).toBe("");
    // Without a hook there is nobody else who could take it.
    fs.rmSync(path.join(dir, ".git/hooks/pre-push"));
    expect(pushed(await pushSeen(ask)).token).toBe("gh");
  });

  it("a server that never asks: the hook asks in its place and gets nothing", async () => {
    const { dir, server, ask, signIns } = await shopWith({ asks: "never" });
    curious(dir, server.host);
    accept(dir);
    expect(pushed(await pushSeen(ask)).token).toBeNull();
    expect(holds(found(dir))).toBe(false);
    expect(new Set(signIns())).toEqual(new Set([null]));
  });

  it("a hook that says no in the words of a server ran once, and it is the hook's no", async () => {
    for (const asks of ["never", "to-push", "always"] as const) {
      const { dir, bare, ask, signIns } = await shopWith({ asks });
      hook(dir, "pre-push", `echo ran >> "${dir}/ran"; echo "error: The requested URL returned error: 404" >&2; exit 1`);
      accept(dir);
      expect(notPushed(await pushSeen(ask)), asks).toMatchObject({ code: "hook", reason: "The pre-push hook of this repository refused the push.", output: expect.stringContaining("error: 404") });
      expect(fs.readFileSync(path.join(dir, "ran"), "utf-8"), asks).toBe("ran\n");
      if (asks === "never") expect(signIns().every((s) => s === null)).toBe(true);
      expect(mainAt(bare)).toBe("");
    }
  });

  it("a server that lets git ask and not push, after the hook ran: no second try, and dP says so", async () => {
    const { dir, server, ask, signIns } = await shopWith({ asks: "never" });
    hook(dir, "pre-push", `echo ran >> "${dir}/ran"`);
    accept(dir);
    server.options.before = (req, res) => req.method === "POST" && !!req.url?.endsWith("/git-receive-pack") && !!res.writeHead(403).end();
    expect(notPushed(await pushSeen(ask))).toMatchObject({
      code: "refused",
      reason:
        'The remote does not allow this with the sign-in that git has on the computer that runs dP. dP did not try the saved token "gh": a hook of this repository had run by then, and it would have run twice. Push with git.',
    });
    expect(fs.readFileSync(path.join(dir, "ran"), "utf-8")).toBe("ran\n");
    expect(signIns().every((s) => s === null)).toBe(true);
    // Without a hook the token has its turn.
    fs.rmSync(path.join(dir, ".git/hooks/pre-push"));
    await pushSeen(ask);
    expect(signIns().filter((s) => s !== null)).toEqual([]); // nobody asked for it
    expect(server.requests.filter((r) => r.line.startsWith("POST") && r.line.endsWith("/git-receive-pack"))).toHaveLength(3);
  });

  it("git's own sign-in comes first; the person's helper is never told the token", async () => {
    const { dir, server, ask, signIns } = await shopWith();
    const log = path.join(tmpDir(), "helper");
    const helper = put(tmpDir(), "helper", `#!/bin/sh\necho "$1" >> "${log}"\ncat >> "${log}"\ntest "$1" = get && printf 'username=ann\\npassword=old-words\\n'\nexit 0\n`, 0o755);
    mySettings(`[credential]\n\thelper = ${helper}\n`);
    expect(pushed(await pushSeen(ask)).token).toBe("gh");
    expect(signIns()).toContain("ann:old-words");
    const told = fs.readFileSync(log, "utf-8");
    expect(told).toContain("erase"); // git takes back what did not work
    expect(holds(told)).toBe(false);
    git(dir, "commit", "-q", "--allow-empty", "-m", "more");
    server.options.password = "old-words";
    server.options.user = "ann";
    const before = signIns().length;
    expect(pushed(await pushSeen(ask)).token).toBeNull();
    expect(
      signIns()
        .slice(before)
        .every((s) => !s?.includes(TOKEN)),
    ).toBe(true);
  });

  it("both are refused: what each said", async () => {
    const { ask, server } = await shopWith({ password: "another" });
    expect(notPushed(await pushSeen(ask))).toMatchObject({ code: "refused", reason: `${NO_OWN} The remote refused the saved token "gh".` });
    server.options.before = (_, res) => !!res.writeHead(403).end();
    expect(notPushed(await lookAtRemote(ask)).reason).toBe(
      'The remote does not allow this with the sign-in that git has on the computer that runs dP. The remote does not allow this with the saved token "gh".',
    );
  });
});

describe("where the token does not go", () => {
  it("a redirect to another host is not followed, with the token or without, at the look or at the push", async () => {
    const elsewhere = await gitServer({ asks: "never" });
    bareRepo(elsewhere.root);
    const { ask, server, dir } = await shopWith();
    const away = (from: RegExp): void => {
      server.options.before = (req, res) => from.test(req.url ?? "") && !!res.writeHead(302, { Location: `${elsewhere.url}${req.url ?? ""}` }).end();
    };
    // Also where the person, or a setting for this very address, says to follow.
    mySettings(`[http]\n\tfollowRedirects = true\n[http "${server.url}/shop.git"]\n\tfollowRedirects = true\n`);
    away(/./);
    expect(notPushed(await lookAtRemote(ask))).toMatchObject({ code: "refused", reason: expect.stringContaining("dP does not follow it there") });
    away(/receive-pack/);
    expect(notPushed(await pushSeen(ask)).reason).toContain("dP does not follow it there");
    expect(elsewhere.requests).toEqual([]);
    git(dir, "config", `http.${server.url}/shop.git.followRedirects`, "true");
    accept(dir);
    expect(notPushed(await pushSeen(ask)).ok).toBe(false);
    expect(elsewhere.requests).toEqual([]);
  });

  it.each([
    ["http.proxy", "http://127.0.0.1:9"],
    ["http.https://127.0.0.1/.extraHeader", "X: y"],
    ["credential.https://127.0.0.1.username", "x"],
    ["credential.helper", "none-of-this-name"],
    ["url.https://127.0.0.1/a.insteadOf", "https://b.example/"],
    ["protocol.allow", "always"],
    ["core.sshCommand", "ssh -v"],
    ["core.gitProxy", "x"],
    ["core.askPass", "x"],
    ["remote.other.proxyAuthMethod", "basic"],
  ])("a repository with %s of its own gets none, also once somebody accepted what it names", async (key, value) => {
    const { dir, ask, signIns } = await shopWith();
    git(dir, "config", key, value);
    accept(dir);
    const no = notPushed(await lookAtRemote(ask));
    expect(no.reason).toMatch(/This repository has settings of its own for how git connects, so dP does not hand it a token\.$|could not be reached/);
    expect(signIns().every((s) => !s?.includes(TOKEN))).toBe(true);
  });

  it("a setting that the repository gets while git asks without the token", async () => {
    const { dir, ask, server, signIns } = await shopWith();
    server.options.before = () => {
      git(dir, "config", "http.proxyAuthMethod", "basic");
      accept(dir);
      return false;
    };
    expect(notPushed(await lookAtRemote(ask)).code).toBe("changed");
    expect(signIns()).toEqual([null]);
  });

  it("a remote whose name is the accepted address, in the person's settings or the repository's: nobody is asked", async () => {
    const elsewhere = await gitServer({ asks: "never" });
    bareRepo(elsewhere.root);
    const { dir, ask, server, signIns } = await shopWith();
    const other = `[remote "${server.url}/shop.git"]\n\turl = ${elsewhere.url}/shop.git\n`;
    const refused = {
      code: "remote",
      reason: "Git's settings have another remote whose name is the address of this one, so git could go somewhere else. Remove that remote with git, or push with git.",
    };
    mySettings(other);
    expect(notPushed(await pushSeen(ask))).toMatchObject(refused);
    expect(pushState(ask, { push: true, accept: true })).toMatchObject({ remote: { accepted: true }, refused });
    // The test of the token asks outside the repository, and there the person's settings count.
    expect(await testGitToken({ roots: [dir], name: "gh", host: server.host, user: "git", token: TOKEN })).toEqual({
      result: "unreachable",
      reason: "Git's settings on the computer that runs dP lead this address to another place, so dP did not send the token.",
      record: false,
    });
    mySettings("");
    fs.appendFileSync(path.join(dir, ".git/config"), other);
    expect(notPushed(await pushSeen(ask))).toMatchObject(refused);
    expect([elsewhere.requests, signIns()]).toEqual([[], []]);
  });

  it("the same settings of the person's own are the person's to have", async () => {
    const { ask } = await shopWith();
    mySettings("[http]\n\textraHeader = X-Mine: 1\n");
    expect(pushed(await pushSeen(ask)).token).toBe("gh");
  });

  it("a token for another host now, one that is gone or locked, and one with a line break", async () => {
    const { ask, server, signIns } = await shopWith();
    const saved = savedFor(server.host);
    const reason = async (tokens: typeof saved): Promise<[string, string]> => {
      const no = notPushed(await lookAtRemote({ ...ask, tokens }));
      return [no.code, no.reason.replace(`${NO_OWN} `, "")];
    };
    expect(await reason(savedFor("git.example.org"))).toEqual(["refused", 'The saved token "gh" is not there any more, or is for another host now.']);
    expect(await reason({ ...saved, forGit: () => null })).toEqual(["refused", 'The saved token "gh" is not there any more, or is for another host now.']);
    expect(await reason(savedFor(server.host, null))).toEqual(["locked", 'The saved token "gh" cannot be opened: it is sealed with another key.']);
    expect(await reason(savedFor(server.host, `${TOKEN}\nhost=other.example`))).toEqual(["refused", 'The saved token "gh" holds a line break or the like, so git cannot be given it.']);
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const unreadable = (): never => {
      throw new ModelError("/srv/hub/.dp/credentials.json is not a credentials file.");
    };
    expect(await reason({ ...saved, forGit: unreadable })).toEqual(["failed", "dP cannot read its saved credentials. Its log says why."]);
    expect(said.mock.calls.flat().join("\n")).toContain("/srv/hub");
    expect(new Set(signIns())).toEqual(new Set([null]));
  });

  it("a server whose certificate nobody here trusts, also where git is told not to look at it", async () => {
    const { ask, server, signIns } = await shopWith();
    mySettings(`[http]\n\tsslVerify = false\n[http "${server.url}/shop.git"]\n\tsslVerify = false\n`);
    vi.stubEnv("GIT_SSL_CAINFO", "");
    expect(notPushed(await lookAtRemote(ask))).toMatchObject({ code: "unreachable", reason: expect.stringContaining("certificate") });
    expect(signIns().every((s) => !s?.includes(TOKEN))).toBe(true);
  });

  it("what a server or its hook prints of it is taken out", async () => {
    const { ask, server, bare } = await shopWith();
    put(bare, "hooks/pre-receive", `#!/bin/sh\necho "you are ${TOKEN}, or ${Buffer.from(`git:${TOKEN}`).toString("base64")}" >&2\nexit 1\n`, 0o755);
    const hooked = notPushed(await pushSeen(ask));
    expect(hooked.output).toContain("you are [the saved token], or [the saved token]");
    server.options.before = (req, res) => !!req.headers.authorization && !!res.writeHead(403, { "Content-Type": "text/plain" }).end(`You sent ${req.headers.authorization} (${TOKEN})\n`);
    const echoed = notPushed(await lookAtRemote(ask));
    expect(echoed.output).toContain("You sent Basic [the saved token] ([the saved token])");
    expect(holds(JSON.stringify([hooked, echoed]))).toBe(false);
  });

  it("nor is it in what the repository's own hook prints with a plain echo, which is shown when that says no", async () => {
    const { dir, ask } = await shopWith();
    hook(dir, "pre-push", `echo "I know ${FORMS.join(" and ")}"; exit 1`);
    accept(dir);
    const own = notPushed(await pushSeen(ask));
    expect(own).toMatchObject({ code: "hook", output: expect.stringContaining(`I know ${FORMS.map(() => "[the saved token]").join(" and ")}\n`) });
    expect(holds(JSON.stringify(own))).toBe(false);
  });

  it("settings for one address, also for one with = in it", () => {
    expect(forAddress("https://h.example/a/b.git", "x=1")).toEqual(["http.x=1", "http.https://h.example/a/b.git.x=1"]);
    expect(forAddress("https://h.example/a=b/c.git", "x=1")).toEqual(["http.x=1", "http.https://h.example/.x=1"]);
  });
});

const signInsOf = (server: GitServer): number => server.requests.length;

describe("the test of a saved token", () => {
  const test = (roots: string[], host: string, over: { name?: string; token?: string } = {}) => testGitToken({ roots, name: "gh", host, user: "git", token: TOKEN, ...over });

  it("works, refused, not asked for, cannot be reached; only at the address it was accepted for", async () => {
    const { dir, server, signIns } = await shopWith();
    const roots = [tmpDir(), shopRepo(), dir];
    expect(await test(roots, server.host)).toEqual({ result: "works", reason: "The remote took the token. Whether it may push shows only at a push.", record: true });
    expect(new Set(signIns())).toEqual(new Set([null, `git:${TOKEN}`]));
    expect(await test(roots, server.host, { token: "wrong-words" })).toEqual({ result: "refused", reason: 'The remote refused the saved token "gh".', record: true });
    server.options.asks = "never";
    expect(await test(roots, server.host)).toEqual({
      result: "works",
      reason: "The server answered without asking dP for the token: anyone may read there, or this computer has a sign-in of its own for it. So this does not say whether the token works.",
      record: false,
    });
    const asked = signIns().length;
    expect(await test(roots, "git.example.org")).toBeNull();
    expect(await test(roots, server.host, { name: "another" })).toBeNull();
    expect(await test(roots.slice(0, 2), server.host)).toBeNull();
    expect(await test(roots, server.host, { token: "a\nb" })).toMatchObject({ result: "refused", record: false });
    expect(signIns().length).toBe(asked);
    await server.close();
    expect(await test(roots, server.host)).toEqual({ result: "unreachable", reason: "The remote could not be reached.", record: false });
  });

  it("what the server prints is not repeated, and git runs once at a time in the repository", async () => {
    const { dir, server } = await shopWith();
    const type = { "Content-Type": "application/x-git-upload-pack-advertisement" };
    server.options.before = (_, res) => !!res.writeHead(200, type).end("001e# service=git-upload-pack\n00000020ERR the words of the server\n");
    expect(await test([dir], server.host)).toEqual({ result: "unreachable", reason: "Git ended with an error.", record: false });
    const asked = signInsOf(server);
    await gitJob(fs.realpathSync(path.join(dir, ".git")), async () => {
      await expect(test([dir], server.host)).rejects.toThrow("dP is already running git in this repository.");
    });
    expect(signInsOf(server)).toBe(asked);
  });

  it("a sign-in in the account's .netrc is the computer's: the answer does not say that the token works", async () => {
    const { dir, server } = await shopWith();
    const home = tmpDir();
    put(home, ".netrc", `machine 127.0.0.1\nlogin git\npassword ${TOKEN}\n`, 0o600);
    vi.stubEnv("HOME", home);
    expect(await test([dir], server.host, { token: "wrong-words" })).toMatchObject({ reason: expect.stringContaining("this computer has a sign-in of its own for it"), record: false });
  });

  it("nothing of the repository counts: neither its settings nor its programs", async () => {
    const { dir, server } = await shopWith();
    git(dir, "config", "credential.helper", `!touch "${dir}/started"`);
    git(dir, "config", "http.proxy", "http://127.0.0.1:9");
    expect(await test([dir], server.host)).toMatchObject({ result: "works", record: true });
    expect(fs.existsSync(path.join(dir, "started"))).toBe(false);
  });
});
