/** Commits of the demo's model for the tests of History: each step is one edit and one commit, read back as the History page gets it. */

import { vi } from "vitest";
import type { Decision } from "../../src/shared/types.js";
import type { HistoryChange, HistoryEntry } from "../../src/shared/types.js";
import type { Sidecar } from "../../src/core/designPerspectivesFile.js";
import { buildIndex, type Index } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import type { Workspace } from "../../src/core/workspace.js";
import { sentenceOf } from "../../ui/src/common/historyText.js";
import { git, head, initRepo, put } from "./commitFixture.js";
import { client, demoDir, ok } from "./helpers.js";

export interface Parts {
  ws: Workspace;
  sc: Sidecar;
  decisions: Decision[];
  idx: Index;
  dir: string;
}

/** The demo in a repository of its own (use `ownGitWorld()` too), with one commit that holds all of it. */
export function demoStory(dir = demoDir()) {
  initRepo(dir);
  put(dir, ".gitignore", ".dp/\n");
  const project = new Project(dir);
  const c = client(dir);
  let minute = 0;
  const commit = (subject: string): void => {
    const at = new Date(Date.UTC(2026, 11, 1, 12, minute++)).toISOString();
    vi.stubEnv("GIT_AUTHOR_DATE", at);
    vi.stubEnv("GIT_COMMITTER_DATE", at);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", subject);
  };
  const latest = async (): Promise<HistoryEntry> => (await ok(c.get("/api/history", { limit: "1" }))).commits[0];
  commit("The demo");
  return {
    dir,
    project,
    c,
    commit,
    latest,
    /** Change the model (or, with the folder, its files), commit, and give what History says of it. */
    async step(change: (p: Parts) => void, subject = "A change"): Promise<HistoryChange> {
      project.reloadIfChanged();
      project.edit((ws, sc, decisions) => change({ ws, sc, decisions, idx: buildIndex(ws), dir }));
      commit(subject);
      const entry = await latest();
      if (entry.sha !== head(dir)) throw new Error(`"${subject}" changed nothing in the model.`);
      return entry.changes[0]!;
    },
  };
}

/** What a change of a commit says, whole, as it reads on the page. */
export const sentences = (ch: Pick<HistoryChange, "items">): string[] =>
  ch.items.map((it) => {
    const s = sentenceOf(it);
    return `${s.before}${s.name}${s.after}`;
  });
