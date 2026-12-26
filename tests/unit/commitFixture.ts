/** Real git repositories for the tests of committing (Wave 17a): the person's own git settings and dp's key folder stay out of them. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { commitModel, commitState, type CommitAsk, type CommitOrder } from "../../src/core/gitCommit.js";
import { gitPlace, isRefused } from "../../src/core/gitPlace.js";
import { acceptPrograms, programsOf } from "../../src/core/gitPrograms.js";
import { initProject, Project } from "../../src/core/project.js";
import type { CommitAnswer, CommitDone } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";

export const WHO = { name: "Ann Example", email: "ann@example.com" };

/** Before each test: no settings of this computer, a person git can name, and an empty folder for dp's key and records. */
export function ownGitWorld(): void {
  beforeEach(() => {
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    for (const as of ["AUTHOR", "COMMITTER"]) {
      vi.stubEnv(`GIT_${as}_NAME`, WHO.name);
      vi.stubEnv(`GIT_${as}_EMAIL`, WHO.email);
    }
    vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  });
  afterEach(() => vi.unstubAllEnvs());
}

export const git = (dir: string, ...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
export const head = (dir: string): string => git(dir, "rev-parse", "HEAD").trim();
/** The files of a commit against the one before, as git names them. */
export const filesIn = (dir: string, sha = "HEAD"): string[] => git(dir, "show", "--format=", "--name-only", sha).trim().split("\n").filter(Boolean).sort();
export const message = (dir: string, sha = "HEAD"): string => git(dir, "log", "-1", "--format=%B", sha).trimEnd();

/** A new repository on the branch main, without git's sample hooks. */
export function initRepo(dir: string): string {
  git(dir, "init", "-q", "-b", "main", "--template=");
  return dir;
}

/** Write a file, with its folders. */
export function put(dir: string, rel: string, text: string, mode?: number): string {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (mode !== undefined) fs.chmodSync(file, mode);
  return file;
}

/** A project with an empty model, in a folder called "shop", in a repository that holds all of it. */
export function shopRepo(): string {
  const dir = path.join(tmpDir(), "shop");
  fs.mkdirSync(dir);
  initProject(dir, { name: "Shop" });
  put(dir, "README.md", "The shop.\n");
  initRepo(dir);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "first");
  return dir;
}

export const hook = (dir: string, name: string, script: string): string => put(dir, `.git/hooks/${name}`, `#!/bin/sh\n${script}\n`, 0o755);

/** Accept what the repository names, for commits made here. */
export function accept(dir: string): void {
  const place = gitPlace(dir);
  if (isRefused(place)) expect.fail(place.reason);
  const named = programsOf(place, (t) => t);
  if (!named || isRefused(named)) expect.fail("no programs");
  acceptPrograms(place, named.hash, false);
}

export function askFor(dir: string, over: Partial<CommitAsk> = {}): CommitAsk {
  return { main: new Project(dir), name: path.basename(dir), person: null, here: true, canAccept: true, mask: (text) => text, ...over };
}

/** Commit what is shown now, as a person does. */
export function commit(dir: string, order: Partial<CommitOrder> = {}, over: Partial<CommitAsk> = {}): Promise<CommitAnswer> {
  const ask = askFor(dir, over);
  return commitModel(ask, { text: { title: "A change", why: "" }, of: commitState(ask).of, ...order });
}

export function done(a: CommitAnswer): CommitDone {
  if (!a.ok) expect.fail(`${a.code}: ${a.reason} ${a.output ?? ""}`);
  return a.commit;
}
export function refused(a: CommitAnswer): Extract<CommitAnswer, { ok: false }> {
  if (a.ok) expect.fail(`it was committed as ${a.commit.sha}`);
  return a;
}
