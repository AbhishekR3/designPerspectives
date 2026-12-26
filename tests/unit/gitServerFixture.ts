/** Git servers on this computer for the tests of pushing (Wave 17c): the one over https of gitHttpServer.ts, and a stand-in for the program `ssh`. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, vi } from "vitest";
import { lookAtRemote, pushCommits, type PushAsk } from "../../src/core/gitPush.js";
import { acceptRemote } from "../../src/core/gitRemote.js";
import type { PushAnswer, PushDone, PushLook } from "../../src/shared/types.js";
import { makeCertificate, startGitServer, type GitServer, type GitServerOptions, type OwnCertificate } from "./gitHttpServer.js";
import { tmpDir } from "./helpers.js";

export { bareRepo, type GitServer, type GitServerOptions } from "./gitHttpServer.js";

const running: GitServer[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
});

let certificate: OwnCertificate | null = null;
/** Start a git server. Git trusts its certificate for the rest of the test (GIT_SSL_CAINFO); the server ends with the test. */
export async function gitServer(options: GitServerOptions = {}): Promise<GitServer> {
  if (!certificate || !fs.existsSync(certificate.file)) certificate = makeCertificate(tmpDir());
  vi.stubEnv("GIT_SSL_CAINFO", certificate.file);
  const server = await startGitServer(certificate, tmpDir(), options);
  running.push(server);
  return server;
}

export interface StandInSsh {
  /** Every call: its arguments, one string. */
  calls(): string[];
  /** Any address with a host name leads to `<root>/<path>`. The shell in `<root>/on-push`, when it is there, runs before a push is taken. */
  root: string;
}

/** Put a program `ssh` first on the PATH that runs what it is asked for on this computer, or `script` in its place. */
export function standInSsh(script?: string): StandInSsh {
  const [bin, root] = [tmpDir(), tmpDir()];
  const log = path.join(bin, "calls.log");
  const run = `for last; do :; done\ncase "$last" in *receive-pack*) [ -f "${root}/on-push" ] && . "${root}/on-push";; esac\ncd "${root}" && eval "$last"`;
  fs.writeFileSync(path.join(bin, "ssh"), `#!/bin/sh\necho "$*" >> "${log}"\n${script ?? run}\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH ?? ""}`);
  return { root, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf-8").trimEnd().split("\n") : []) };
}

// ------------------------------------------------------------------ pushing there

/** A token that looks like nothing in particular: only dp's own search for it can take it out of a text. */
export const TOKEN = "violet-anchor-81";

/** A store with one saved token, "gh", for this host. */
export const savedFor = (host: string, token: string | null = TOKEN): PushAsk["tokens"] => ({
  forGit: (name) => (name === "gh" ? { provider: "other", host } : null),
  get: () => token,
});

export const pushAsk = (dir: string, over: Partial<PushAsk> = {}): PushAsk => ({ root: dir, here: true, canAccept: true, mask: (t) => t, tokens: { forGit: () => null, get: () => null }, ...over });

/** Give the project this address and accept it, as in a terminal. */
export async function acceptHere(dir: string, address: string, credential: string | null = null): Promise<void> {
  const host = /^https:\/\/([^/]+)/.exec(address)?.[1] ?? "";
  const no = await acceptRemote(dir, { address, credential, hostOf: () => host, terminal: true, who: "a test" });
  if (no) expect.fail(`${no.code}: ${no.reason}`);
}

/** Push what a look shows now, as a person does. */
export async function pushSeen(ask: PushAsk): Promise<PushAnswer> {
  const look = await lookAtRemote(ask);
  return look.ok ? pushCommits(ask, look.of) : look;
}
export function pushed(a: PushAnswer): PushDone {
  if (!a.ok) expect.fail(`${a.code}: ${a.reason} ${a.output ?? ""}`);
  return a.push;
}
export function seen(l: PushLook): Extract<PushLook, { ok: true }> {
  if (!l.ok) expect.fail(`${l.code}: ${l.reason} ${l.output ?? ""}`);
  return l;
}
export function notPushed(a: PushAnswer | PushLook): Extract<PushAnswer, { ok: false }> {
  if (a.ok) expect.fail("it worked");
  return a;
}
