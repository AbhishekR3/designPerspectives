/**
 * The history of one decision (REC-04): the git commits that changed its file, newest first, each with who, when and what its status was
 * then, and whether main holds something that is not committed yet. Read-only, as all that dp reads from git (DRF-05).
 *
 * Main and a draft give the commits up to the one the project is on; an older version those up to its own. The file goes by its name: a
 * decision keeps it when its title changes, and another file that has the same number is another decision. The list ends at the newest
 * commit that brought the file.
 *
 * For a person whose role has a "Cannot see" list (SEC-04) each commit is judged by the two versions as they see them, and the list ends
 * at the first one of which a version has the decision and does not show it: a commit left out in the middle would show as a jump from one
 * status to another. The answer always says that it is of the visible parts, and never what was left out, how much, or that the list is whole.
 */

import { DECISIONS_DIR, parseDecision, serializeDecision } from "./decisions.js";
import { decisionFieldLabels, type Snapshot } from "./diff.js";
import { fileCommits, fileTexts, isShallow, resolveRef, slowGit, type FileCommit, type GitModels } from "./git.js";
import { GitTimeout } from "./gitRun.js";
import { hiddenNow, seenSnapshot } from "./history.js";
import { NotFound, type ModelSource } from "./project.js";
import type { Sight } from "./visibleModel.js";
import type { Decision, DecisionCommit, DecisionHistory } from "../shared/types.js";

/** The most commits in an answer. */
const COMMITS_MAX = 30;
/** For a person with a rule: each commit needs two whole models, and the readers of a project keep 20. */
const COMMITS_SEEN_MAX = 10;

/** `from`: the commit of the version shown, null for main and a draft; `now`: main as it is on disk, only when main is shown. */
export function decisionHistory(models: GitModels, file: string, at: { from: string | null; now: ModelSource | null }, sight: Sight | null): DecisionHistory {
  const partial = sight ? { partial: true as const } : {};
  const no = (problem: string | null): DecisionHistory => ({ git: false, ...(problem ? { problem } : {}), commits: [], ...partial });
  const repo = models.get();
  if (!repo) return no(slowGit(models.modelDir));
  try {
    let from: string;
    try {
      from = resolveRef(repo, at.from ?? "HEAD");
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
      return { git: true, ...(at.now ? { uncommitted: sight ? "changed" : "new" } : {}), commits: [], ...partial }; // no commit yet
    }
    return { git: true, ...(sight ? seenHistory(models, file, from, at.now, sight) : wholeHistory(models, file, from, at.now)), ...partial };
  } catch (e) {
    return no(e instanceof GitTimeout ? e.message : "Git cannot read the history of this decision.");
  }
}

type Found = Pick<DecisionHistory, "uncommitted" | "commits" | "more">;

const fileOf = (file: string): string => `${DECISIONS_DIR}/${file}`;
const same = (a: Decision, b: Decision): boolean => serializeDecision(a) === serializeDecision(b);

/** The status after a commit and, when it was another one, before it. A file that cannot be read has none. */
function statusOf(before: Decision | null | undefined, after: Decision | null | undefined): Pick<DecisionCommit, "status" | "was"> {
  if (!after || after.error !== undefined) return {};
  return { status: after.status, ...(before && before.error === undefined && before.status !== after.status ? { was: before.status } : {}) };
}

function wholeHistory(models: GitModels, file: string, from: string, now: ModelSource | null): Found {
  const repo = models.need();
  const rel = fileOf(file);
  const log = fileCommits(repo, rel, COMMITS_MAX + 1, from);
  const shown = log.slice(0, COMMITS_MAX);
  // Two versions of the file for each commit, and the last committed one, in one question to git.
  const shas = [...new Set([from, ...shown.flatMap((c) => (c.parent ? [c.sha, c.parent] : [c.sha]))])];
  const texts = fileTexts(repo, rel, shas);
  const read = new Map(shas.map((sha, i) => [sha, texts[i] === null || texts[i] === undefined ? texts[i] : parseDecision(file, texts[i])] as const));

  const commits: DecisionCommit[] = [];
  let whole = false;
  // In a clone without the older commits the oldest one here has a parent that is not here: what the file was before it is not known.
  const cut = shown.some((c) => c.parent === null) && isShallow(repo.cwd);
  for (const { sha, parent, date, author } of shown) {
    const [before, after] = [parent === null ? (cut ? undefined : null) : read.get(parent), read.get(sha)];
    const added = before === null && after !== null;
    const fields = before && after && before.error === undefined && after.error === undefined ? decisionFieldLabels(before, after).filter((f) => f !== "Status") : [];
    commits.push({ sha, date, author, ...statusOf(before, after), ...(added ? { added } : {}), ...(fields.length ? { fields } : {}) });
    whole = added;
    if (whole) break;
  }
  const main = now?.decisions.find((d) => d.file === file);
  const last = read.get(from);
  const uncommitted = !main || last === undefined ? undefined : last === null ? ("new" as const) : same(last, main) ? undefined : ("changed" as const);
  return { ...(uncommitted ? { uncommitted } : {}), commits, ...(!whole && (cut || log.length > shown.length) ? { more: true } : {}) };
}

/** What a commit is to a person with a rule. `commit`: null when it changed nothing they can see; `last`: the list ends here, after it. */
interface Judged {
  commit: DecisionCommit | null;
  last: boolean;
}
/** The same, by the commit, the file and what was hidden then. */
const seenCommits = new WeakMap<Sight, Map<string, Judged>>();
const COMMITS_KEPT = 1000;

function seenHistory(models: GitModels, file: string, from: string, now: ModelSource | null, sight: Sight): Found {
  /** The decision in a version as this person sees it beside another one; null: the version has none, undefined: it is not shown to them. */
  const seenIn = (version: Snapshot, other: ModelSource | null): Decision | null | undefined =>
    version.decisions?.some((d) => d.file === file) ? seenSnapshot(sight, version, other).decisions?.find((d) => d.file === file) : null;

  let uncommitted: Pick<Found, "uncommitted"> = {};
  if (now) {
    const head = models.at(from);
    const [last, main] = [seenIn(head, now), seenIn(now, head)];
    if (last === undefined || main === undefined) return { commits: [] };
    if (main && !(last && same(last, main))) uncommitted = { uncommitted: "changed" };
  }

  const kept = seenCommits.get(sight) ?? new Map<string, Judged>();
  seenCommits.set(sight, kept);
  const judge = ({ sha, parent, date, author }: FileCommit): Judged => {
    const key = JSON.stringify([models.modelDir, sha, file, hiddenNow(sight).key]);
    const had = kept.get(key);
    if (had) return had;
    let said: Judged;
    try {
      const after = models.at(sha);
      const before = parent === null ? null : models.at(parent);
      const [a, b] = [before && seenIn(before, after), seenIn(after, before)];
      if (a === undefined || b === undefined) said = { commit: null, last: true };
      else said = { commit: !b || (a && same(a, b)) ? null : { sha, date, author, ...statusOf(a, b) }, last: !a && !!b };
    } catch (e) {
      if (e instanceof GitTimeout) throw e;
      said = { commit: null, last: true }; // a version that cannot be read
    }
    kept.set(key, said);
    if (kept.size > COMMITS_KEPT) kept.delete(kept.keys().next().value!);
    return said;
  };
  const commits: DecisionCommit[] = [];
  for (const c of fileCommits(models.need(), fileOf(file), COMMITS_SEEN_MAX, from)) {
    const { commit, last } = judge(c);
    if (commit) commits.push(commit);
    if (last) break;
  }
  // What it was before the oldest one would say that there is an older one.
  const oldest = commits.pop();
  if (oldest) commits.push({ ...oldest, was: undefined });
  return { ...uncommitted, commits };
}
