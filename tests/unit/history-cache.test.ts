/** What History remembers of the commits it has looked at (DRF-06): at most 500, and the ones asked for last stay. */

import { expect, it, vi } from "vitest";
import { commitChange } from "../../src/core/history.js";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import type { GitModels } from "../../src/core/git.js";
import { emptyWorkspace } from "../../src/core/workspace.js";

// No git is started: each commit here is one with no parent and an empty model.
vi.mock("../../src/core/git.js", async (original) => ({ ...(await original<typeof import("../../src/core/git.js")>()), parentOf: () => null }));

it("drops the commit that was asked for longest ago, not the one that came first", () => {
  const read: string[] = [];
  const at = (sha: string) => (read.push(sha), { sha, present: true, workspace: emptyWorkspace("Shop"), sidecar: emptySidecar(), decisions: [], roles: null });
  const models = { modelDir: "/shop/architecture", need: () => ({ cwd: "/shop", prefix: "" }), at } as unknown as GitModels;
  /** Whether the change of a commit was worked out again. */
  const asked = (sha: string): boolean => {
    read.length = 0;
    expect(commitChange("shop", models, sha)).toMatchObject({ project: "shop", parent: null });
    return read.length > 0;
  };
  const commits = Array.from({ length: 500 }, (_x, i) => `c${i}`);
  expect(commits.every(asked)).toBe(true);
  expect(commits.some(asked)).toBe(false);
  // The first is looked at again, and then a new commit comes: the second is the one that goes.
  expect(asked("c0")).toBe(false);
  expect(asked("new")).toBe(true);
  expect(asked("c0")).toBe(false);
  expect(asked("c2")).toBe(false);
  expect(asked("c1")).toBe(true);
});
