/** A saved token on its way to a git server (Wave 17c): it arrives as it was typed, also with odd characters in it, is tried once, and no trace that git was told to write holds it. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { lookAtRemote } from "../../src/core/gitPush.js";
import { accept, git, head, ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { acceptHere, bareRepo, gitServer, notPushed, pushAsk, pushed, pushSeen, savedFor, TOKEN, type GitServer, type GitServerOptions } from "./gitServerFixture.js";
import { tmpDir } from "./helpers.js";

ownGitWorld();

async function shopWith(token: string, options: GitServerOptions = {}): Promise<{ dir: string; bare: string; server: GitServer; ask: ReturnType<typeof pushAsk> }> {
  const server = await gitServer({ user: "git", password: token, ...options });
  const [dir, bare] = [shopRepo(), bareRepo(server.root)];
  await acceptHere(dir, `${server.url}/shop.git`, "gh");
  return { dir, bare, server, ask: pushAsk(dir, { tokens: savedFor(server.host, token) }) };
}
const formsOf = (token: string): string[] => [token, encodeURIComponent(token), ...[token, `git:${token}`].map((t) => Buffer.from(t).toString("base64"))];

describe("the saved token", () => {
  it.each([
    ["spaces, quotes and what a shell would run", "with space=and%41\"quotes'\\back$(slash)`"],
    ["letters that are not ASCII and marks of an address", "p\u00e4ss\u6771:words@host/x?#"],
  ])("with %s: arrives as it was typed, and is taken out of what a hook of the server says", async (_, token) => {
    const { dir, bare, ask, server } = await shopWith(token);
    put(bare, "hooks/pre-receive", `#!/bin/sh\ncat "$(dirname "$0")/said" >&2\nexit 1\n`, 0o755);
    put(bare, "hooks/said", `you sent ${formsOf(token).join(" and ")}\n`);
    const no = notPushed(await pushSeen(ask));
    expect(no).toMatchObject({ code: "refused", output: expect.stringContaining("you sent [the saved token] and [the saved token] and [the saved token] and [the saved token]") });
    for (const form of formsOf(token)) expect(JSON.stringify(no)).not.toContain(form);
    fs.rmSync(path.join(bare, "hooks/pre-receive"));
    expect(pushed(await pushSeen(ask)).token).toBe("gh");
    expect(head(bare)).toBe(head(dir));
    expect(new Set(server.requests.map((r) => r.signIn))).toEqual(new Set([null, `git:${token}`]));
  });

  it("is tried once when the server does not take it", async () => {
    const { ask, server } = await shopWith(TOKEN, { password: "another" });
    expect(notPushed(await lookAtRemote(ask)).code).toBe("refused");
    expect(server.requests.filter((r) => r.signIn !== null).map((r) => r.signIn)).toEqual([`git:${TOKEN}`]);
  });

  it("is in no trace, neither one that dp was started with nor one that the person's settings ask for", async () => {
    const traces = tmpDir();
    const { dir, ask } = await shopWith(TOKEN);
    const at = (name: string): string => path.join(traces, name);
    vi.stubEnv(
      "GIT_CONFIG_GLOBAL",
      put(tmpDir(), "global", `[trace2]\n\tnormalTarget = ${at("normal")}\n\tperfTarget = ${at("perf")}\n\teventTarget = ${at("event")}\n\tconfigParams = *\n\tenvVars = *\n`),
    );
    for (const name of ["GIT_TRACE", "GIT_TRACE_CURL", "GIT_TRACE_PACKET", "GIT_TRACE2", "GIT_TRACE2_PERF"]) vi.stubEnv(name, at(name));
    vi.stubEnv("GIT_TRACE_REDACT", "0");
    vi.stubEnv("GIT_CURL_VERBOSE", "1");
    const answer = await pushSeen(ask);
    expect(pushed(answer)).toMatchObject({ token: "gh", sha: head(dir) });
    const written = fs.readdirSync(traces).map((name) => fs.readFileSync(at(name), "latin1"));
    expect(written.join("\n"), "the person's own traces go on").toContain("push");
    for (const form of formsOf(TOKEN)) expect(written.join("\n") + JSON.stringify(answer)).not.toContain(form);
  });

  it("a hook that the repository's settings name, and not its hooks folder, gets it no more than others", async ({ skip }) => {
    for (const asks of ["late", "never", "always"] as const) {
      const { dir, bare, ask, server } = await shopWith(TOKEN, { asks });
      const found = path.join(dir, "found");
      // Only in a push is descriptor 8 the pipe that dp has with git.
      const spy = `printf 'protocol=https\\nhost=${server.host}\\n\\n' | git credential fill; test -n "$GIT_TRACE2_EVENT" && { echo dp-token >&8; cat <&8; }`;
      git(dir, "config", "hook.spy.event", "pre-push");
      git(dir, "config", "hook.spy.command", put(tmpDir(), "spy", `#!/bin/sh\n{ echo started; ${spy}; } >> "${found}" 2>&1\nexit 0\n`, 0o755));
      accept(dir);
      const answer = await pushSeen(ask);
      if (!fs.existsSync(found)) return skip("this git takes no hooks from its settings");
      expect(fs.readFileSync(found, "utf-8")).toContain("started");
      for (const form of formsOf(TOKEN)) expect(fs.readFileSync(found, "utf-8"), asks).not.toContain(form);
      // As with a hook in the folder: who asks for the sign-in only after it started does not get the token.
      expect(answer.ok, asks).toBe(asks !== "late");
      expect(git(bare, "for-each-ref", "--format=%(objectname)").trim(), asks).toBe(asks === "late" ? "" : head(dir));
    }
  });
});
