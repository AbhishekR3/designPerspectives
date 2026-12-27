/** What a remote and the hooks say about a push, as a browser gets it (Wave 17c): no secret, no code of a terminal, not without end, and a server that does not say what became of the branch. */

import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { PushAnswer } from "../../src/shared/types.js";
import { accept, git, head, hook, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { acceptHere, bareRepo, gitServer, standInSsh, type GitServer } from "./gitServerFixture.js";
import { client, ok, writeTestUsers, type Client } from "./helpers.js";

ownGitWorld();

/** Made up, in the form that dp knows a secret by. */
const SECRET = `ghp_${"aB3dE5gH7j".repeat(4).slice(0, 36)}`;
/** What a terminal would do something with, or a page would show in another order: no answer holds any of it. */
// eslint-disable-next-line no-control-regex
const CODES = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

const local = (dir: string): Client => client(dir, { localAdmin: true }).from("127.0.0.1");
async function push(c: Client): Promise<PushAnswer> {
  const look = await ok(c.post("/api/push/look"));
  return look.ok ? await ok(c.post("/api/push", { of: look.of })) : look;
}
function no(a: PushAnswer): Extract<PushAnswer, { ok: false }> {
  if (a.ok) expect.fail("it was pushed");
  return a;
}

describe("what is shown of the words", () => {
  it("a hook of the server prints a secret, colours, a title for the window and text in reverse: none of that is in the answer", async () => {
    const ssh = standInSsh();
    const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
    await acceptHere(dir, "git@example.org:shop.git");
    put(
      bare,
      "hooks/pre-receive",
      `#!/bin/sh\nprintf '\\033]0;owned\\007\\033[31mthe key is ${SECRET}\\033[0m\\n' >&2\nprintf 'good news\\rbad news \\342\\200\\256txet\\n' >&2\nprintf '\\033]8;;https://evil.example\\007a link\\033]8;;\\007 password=hunter2hunter2\\n' >&2\nexit 1\n`,
      0o755,
    );
    const answer = no(await push(local(dir)));
    expect(answer).toMatchObject({ code: "refused", reason: "The remote took nothing: pre-receive hook declined." });
    expect(answer.output).toContain("the key is ");
    expect(answer.output).toContain("a link");
    expect(answer.output).toContain("bad news");
    const all = JSON.stringify(answer);
    for (const secret of [SECRET, "hunter2", "owned", "evil.example"]) expect(all).not.toContain(secret);
    expect(answer.output).not.toMatch(CODES);
  });

  it("a hook that does not stop talking: the end of it, on at most 20 lines and 2048 characters", async () => {
    const ssh = standInSsh();
    const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
    await acceptHere(dir, "git@example.org:shop.git");
    put(bare, "hooks/pre-receive", `#!/bin/sh\ni=0; while [ $i -lt 400 ]; do echo "line $i ${"x".repeat(300)}" >&2; i=$((i+1)); done\necho "the last word" >&2\nexit 1\n`, 0o755);
    const { output = "" } = no(await push(local(dir)));
    expect(output.length).toBeLessThanOrEqual(2048);
    expect(output.split("\n").length).toBeLessThanOrEqual(20);
    expect(output).toContain("the last word");
  });

  it("the repository's own hook prints where things are on this computer: the project's folder is not in the answer", async () => {
    const ssh = standInSsh();
    const [dir] = [shopRepo(), bareRepo(ssh.root)];
    await acceptHere(dir, "git@example.org:shop.git");
    hook(dir, "pre-push", `echo "looked at $PWD/src and $(cd "$(git rev-parse --git-dir)" && pwd)/hooks for ${SECRET}" >&2; exit 1`);
    accept(dir);
    const answer = no(await push(local(dir)));
    expect(answer).toMatchObject({ code: "hook", output: expect.stringContaining("looked at ./src and .git/hooks for ") });
    for (const text of [path.dirname(dir), SECRET]) expect(JSON.stringify(answer)).not.toContain(text);
  });

  it("what the repository's own hook prints with a plain echo is shown when it says no, as clean and as short as the rest", async () => {
    const ssh = standInSsh();
    const [dir, bare] = [shopRepo(), bareRepo(ssh.root)];
    await acceptHere(dir, "git@example.org:shop.git");
    hook(dir, "pre-push", `printf '\\033[31mthe checks fail\\033[0m in %s for ${SECRET}\\n' "$PWD/src"; echo "see the log" >&2; exit 1`);
    accept(dir);
    const answer = no(await push(local(dir)));
    expect(answer).toMatchObject({ code: "hook", output: expect.stringMatching(/^the checks fail in \.\/src for .*\nsee the log\nerror: failed to push some refs/) });
    for (const text of [path.dirname(dir), SECRET]) expect(JSON.stringify(answer)).not.toContain(text);
    expect(answer.output).not.toMatch(CODES);

    hook(dir, "pre-push", `i=0; while [ $i -lt 400 ]; do echo "line $i ${"x".repeat(300)}"; i=$((i+1)); done; echo "the last word"; exit 1`);
    accept(dir);
    const { output = "" } = no(await push(local(dir)));
    expect(output.length).toBeLessThanOrEqual(2048);
    expect(output.split("\n").length).toBeLessThanOrEqual(20);
    expect(output).toContain("the last word");

    // The no of the remote comes after git's own answer, which is for dp and not for people.
    hook(dir, "pre-push", "echo all is well");
    accept(dir);
    put(bare, "hooks/pre-receive", "#!/bin/sh\necho not today >&2\nexit 1\n", 0o755);
    const theirs = no(await push(local(dir)));
    expect(theirs).toMatchObject({ code: "refused", output: expect.stringContaining("not today") });
    expect(theirs.output).not.toContain("refs/heads/main:refs/heads/main");
    expect(theirs.output).not.toContain("[remote rejected]\t");
  });
});

describe("a sign-in that somebody wrote into the repository's settings", () => {
  it("in a name or a value: no answer, to nobody, and no line of the log holds it", async () => {
    const ssh = standInSsh();
    const [dir] = [shopRepo(), bareRepo(ssh.root)];
    const PLAIN = "robins-own-words"; // in no form that dp knows a secret by
    await acceptHere(dir, "git@example.org:shop.git");
    for (const [key, value] of [
      [`url.https://robin:${PLAIN}@a.example/.insteadOf`, "a:"],
      [`http.https://robin:${PLAIN}@b.example/.extraHeader`, `Authorization: Basic ${PLAIN}`],
      [`credential.https://robin:${PLAIN}@c.example.helper`, `!echo password=${PLAIN}`],
      [`remote.https://robin:${PLAIN}@d.example/x.pushurl`, `https://robin:${PLAIN}@d.example/x`],
      ["http.proxy", `http://robin:${PLAIN}@proxy.example:8080`],
      ["remote.upstream.url", `https://robin:${PLAIN}@e.example/x`],
    ] as const)
      git(dir, "config", key, value);
    const said = (["error", "log", "warn"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    writeTestUsers(dir);
    const c = local(dir);
    const all: string[] = [];
    for (const name of ["architect", "engineer", "viewer"]) {
      const who = await c.as(name);
      for (const r of [await who.get("/api/push"), await who.post("/api/push/look"), await who.post("/api/push", { of: "x" }), await who.put("/api/push/remote", { address: "git@example.org:b.git" })])
        all.push(r.text);
    }
    expect(all[0]).toContain('"programs"');
    accept(dir);
    all.push(JSON.stringify(await push(await c.as("architect"))));
    expect(all.at(-1)).toContain('"ok":true');
    expect(JSON.stringify([all, said.flatMap((s) => s.mock.calls)])).not.toMatch(/robin/);
  });
});

describe("a server that answers in its own way", () => {
  const pkt = (text: string): string => (Buffer.byteLength(text) + 4).toString(16).padStart(4, "0") + text;

  /** A project, and a server that lets git ask for its branches and gives every push this answer, with nothing taken. */
  async function answering(lines: readonly string[]): Promise<{ dir: string; bare: string; server: GitServer }> {
    const server = await gitServer({
      asks: "never",
      before: (req, res) => {
        if (req.url?.endsWith("/info/refs?service=git-receive-pack")) {
          const type = { "Content-Type": "application/x-git-receive-pack-advertisement" };
          res.writeHead(200, type).end(`${pkt("# service=git-receive-pack\n")}0000${pkt(`${"0".repeat(40)} capabilities^{}\0report-status\n`)}0000`);
          return true;
        }
        if (req.method !== "POST" || !req.url?.endsWith("/git-receive-pack")) return false;
        req.resume().on("end", () => res.writeHead(200, { "Content-Type": "application/x-git-receive-pack-result" }).end(`${lines.map(pkt).join("")}0000`));
        return true;
      },
    });
    const [dir, bare] = [shopRepo(), bareRepo(server.root)];
    await acceptHere(dir, `${server.url}/shop.git`);
    return { dir, bare, server };
  }

  it("a reason with a secret and codes of a terminal in it is one short line without them", async () => {
    const { dir } = await answering(["unpack ok\n", `ng refs/heads/main \u001b[31mno ${SECRET}   \u202eever\u0007${"y".repeat(600)}\n`]);
    const answer = no(await push(local(dir)));
    expect(answer.code).toBe("refused");
    expect(answer.reason).toMatch(/^The remote took nothing: no \S+ ever ?y+…\.$/);
    expect(answer.reason.length).toBeLessThan(250);
    expect(JSON.stringify(answer)).not.toContain(SECRET);
    expect(answer.reason + (answer.output ?? "")).not.toMatch(CODES);
  });

  it("nothing said of the branch, or of another one only: dp asks what is there, and does not call it pushed", async () => {
    for (const lines of [["unpack ok\n"], ["unpack ok\n", "ok refs/heads/other\n"]]) {
      const { dir, server } = await answering(lines);
      const answer = no(await push(local(dir)));
      expect(answer.code, JSON.stringify(lines)).toBe("failed");
      expect(server.requests.at(-1)?.line).toContain("git-upload-pack");
    }
  });

  it("a remote that could not unpack what it got took nothing", async () => {
    const { dir, bare } = await answering(["unpack index-pack abnormal exit\n", "ng refs/heads/main unpacker error\n"]);
    expect(no(await push(local(dir)))).toMatchObject({ code: "refused", reason: "The remote took nothing: unpacker error." });
    expect(git(bare, "for-each-ref")).toBe("");
    expect(head(dir)).toMatch(/^[0-9a-f]{40}$/);
  });
});
