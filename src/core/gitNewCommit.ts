/**
 * The new commit on the branch after dp asked git for one (DRF-07): whether it is dp's, and what is in it.
 *
 * That a new commit is there proves nothing: somebody else can commit at the same moment, and git then refuses dp's. What git prints is
 * no proof either (a hook can print the same), and a hook may write another message. So dp gives git words for this one commit, with a
 * number that nobody else has, and git writes them to its own log of where HEAD was (`git reflog`). The commit that has them there is
 * dp's. Git hands the words on to its hooks, so a commit that a hook makes in the place of dp's counts as dp's too.
 *
 * A repository can be set to keep no such log. Then a commit is dp's when git said that it made one and only one is new, or when its
 * message is the one dp sent. In every other case nobody can know, and that is the answer ("unclear").
 */

import crypto from "node:crypto";
import { treeOf, type ChangedFile } from "./commitFiles.js";
import type { GitPlace } from "./gitPlace.js";
import { gitText } from "./gitRun.js";

/** The words for one commit, as in "commit (dp 1a2b3c4d): arch(shop): Payments" (`GitWriteCall.reflog`). */
export const newWords = (): string => `commit (dp ${crypto.randomBytes(4).toString("hex")})`;

export interface NewCommit {
  sha: string;
  /** The commit it was made on; null for the first one. */
  parent: string | null;
}
/** "unclear": dp cannot tell whether it is the one it asked for. */
export interface FoundCommit extends NewCommit {
  whose: "dp" | "unclear";
}
/** What dp asked git for. */
interface Asked {
  words: string;
  message: string;
  /** Git ended without an error. */
  ok: boolean;
}

/** How far back dp looks for its commit: more than anybody makes during one. */
const LOOKED_AT = 100;
/** A message for comparing: git takes white space out, and may compose letters. */
const plain = (message: string): string =>
  message
    .normalize("NFC")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .join("\n");

/** HEAD's commit; null before the first one. Throws when git does not say: that is no sign that there is none. */
function headNow(top: string): string | null {
  try {
    return gitText(top, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).trim() || null;
  } catch (e) {
    if (e instanceof Error && "status" in e && e.status === 1) return null;
    throw e;
  }
}

/** The commits that `git reflog` names, and those of them with these words. Both empty where no log is kept. */
function logged(top: string, words: string): { all: Set<string>; ours: Set<string> } {
  const rows = gitText(top, ["log", "-g", "--format=%H %gs", `--max-count=${LOOKED_AT}`, "HEAD"])
    .split("\n")
    .filter(Boolean)
    .map((row) => ({ sha: row.slice(0, row.indexOf(" ")), says: row.slice(row.indexOf(" ") + 1) }));
  return { all: new Set(rows.map((r) => r.sha)), ours: new Set(rows.filter((r) => r.says.startsWith(`${words}: `)).map((r) => r.sha)) };
}

/** The commit that dp's request made on the branch that was at `head`, and whose it is. Null: there is none, or only somebody else's. Throws what the git reader throws. */
export function newCommit(top: string, head: string | null, { words, message, ok }: Asked): FoundCommit | null {
  const now = headNow(top);
  if (now === null || now === head) return null;
  const range = [now, ...(head === null ? [] : [`^${head}`])];
  const fresh = gitText(top, ["log", "-z", "--first-parent", "--encoding=UTF-8", "--format=%H %P%n%B", `--max-count=${LOOKED_AT}`, ...range])
    .split("\0")
    .filter(Boolean)
    .map((entry) => {
      const end = entry.indexOf("\n");
      const [sha = "", parent] = entry.slice(0, end).split(" ");
      return { sha, parent: parent || null, message: entry.slice(end + 1) };
    })
    .reverse(); // the oldest first: hooks may have made more on top of it
  const as = (whose: FoundCommit["whose"], { sha, parent }: NewCommit): FoundCommit => ({ sha, parent, whose });

  const log = logged(top, words);
  const ours = fresh.find((c) => log.ours.has(c.sha));
  if (ours) return as("dp", ours);
  const first = fresh[0];
  if (!first || first.parent !== head) return null; // the branch is somewhere else now
  if (log.ours.size) return as("unclear", first); // dp's was there, and something took its place
  if (ok && fresh.length === 1) return as("dp", first);
  // A log is kept, and dp's words are not in it.
  if (!ok && log.all.has(now)) return null;
  const same = fresh.find((c) => plain(c.message) === plain(message));
  return same ? as("dp", same) : as("unclear", first);
}

/** What is in a commit against the one it was made on. */
export interface CommitContents {
  /** How many files it holds. */
  total: number;
  /** The asked files that are in it, relative to the model folder. */
  held: string[];
  /** From the top folder, what nobody asked for, and an asked file with another content. */
  beside: string[];
  /** From the top folder, the asked files that are not in it. */
  missing: string[];
}

export function contentsOfCommit(place: GitPlace, { sha, parent }: NewCommit, files: readonly ChangedFile[]): CommitContents {
  const inIt = gitText(place.top, ["diff-tree", "-r", "-z", "--name-only", "--no-renames", "--no-ext-diff", "--no-commit-id", ...(parent === null ? ["--root", sha] : [parent, sha])])
    .split("\0")
    .filter(Boolean);
  const tree = treeOf(place, sha);
  const asked = new Map(files.map((f) => [place.prefix + f.path, f]));
  const held: string[] = [];
  const beside: string[] = [];
  for (const file of inIt) {
    const f = asked.get(file);
    if (f) held.push(f.path);
    const id = tree.get(file)?.id;
    if (!f || (f.change === "removed" ? id !== undefined : id === undefined || (!f.otherForm && !f.ids.includes(id)))) beside.push(file);
  }
  const inside = new Set(inIt);
  return { total: inIt.length, held, beside: beside.sort(), missing: [...asked.keys()].filter((file) => !inside.has(file)).sort() };
}
