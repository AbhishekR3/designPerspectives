/** `dp push` in a repository that several projects of a hub share (Wave 17c): the terminal asks for no permission, counts the other projects' files as other work, and prints a branch's name without what turns text around. */

import { spawn } from "node:child_process";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { PUSH_EXIT } from "../../src/cli.js";
import { createHubApp, initHub } from "../../src/server/hub.js";
import { git, head, initRepo, ownGitWorld, put } from "./commitFixture.js";
import { bareRepo, standInSsh } from "./gitServerFixture.js";
import { Client, ok, tmpDir, writeTestUsers } from "./helpers.js";

ownGitWorld();

const ADDRESS = "git@example.org:both.git";
function dp(...args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", "push", ...args], { stdio: ["ignore", "pipe", "pipe"], env: process.env });
  const said = { stdout: "", stderr: "" };
  for (const s of ["stdout", "stderr"] as const) child[s].on("data", (b: Buffer) => (said[s] += b.toString("utf-8")));
  return new Promise((resolve) => child.on("close", (status) => resolve({ status, ...said })));
}

it("a terminal on the server pushes all of it, also where no person of the hub could alone", async () => {
  const ssh = standInSsh();
  const bare = bareRepo(ssh.root, "both.git");
  const hub = path.join(tmpDir(), "hub");
  initHub(hub, { name: "Hub" });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const c = new Client("", {}, createHubApp(hub, { localAdmin: true }).app).from("127.0.0.1");
  for (const id of ["till", "bank"]) await ok(c.post("/api/hub/projects", { id, name: id, path: id }));
  // Nobody holds anything in either project.
  writeTestUsers(hub, [{ name: "vera", role: "viewer" }]);
  initRepo(hub);
  put(hub, ".gitignore", ".dp/\n");
  git(hub, "add", "-A");
  git(hub, "commit", "-q", "-m", "first");
  const till = path.join(hub, "till");
  expect((await dp(till, "--set-remote", ADDRESS)).status).toBe(PUSH_EXIT.done);
  expect((await dp(till, "--yes")).status).toBe(PUSH_EXIT.done);
  expect(head(bare)).toBe(head(hub));

  // A name that would read as "main" from right to left.
  const branch = "\u202eniam";
  git(hub, "switch", "-q", "-c", branch);
  put(hub, "bank/architecture/note.txt", "x\n");
  git(hub, "add", "-A");
  git(hub, "commit", "-q", "-m", "the bank's model");
  const asked = await dp(till);
  expect([asked.status, asked.stderr]).toEqual([PUSH_EXIT.refused, "Nothing was pushed. Some of these commits are not about the architecture; run dp push --yes to push them too.\n"]);
  expect(asked.stdout).toContain("which does not have this branch yet: 1 commit not pushed, and it is not about the architecture.");
  const done = await dp(till, "--yes");
  expect(done.status).toBe(PUSH_EXIT.done);
  expect(git(bare, "rev-parse", `refs/heads/${branch}`).trim()).toBe(head(hub));
  // Without the mark that turns text around, the name is printed as it is stored.
  for (const text of [asked.stdout, done.stdout]) {
    expect(text).toContain("niam");
    expect(text).not.toContain("\u202e");
  }
});
