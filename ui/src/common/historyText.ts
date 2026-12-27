/** The pure rules of the History page: what its first line says the page does, and which project of a commit shows visible parts only. */

import type { HistoryEntry, HistoryList } from "../../../src/shared/types.js";

type Rows = readonly Pick<HistoryList["projects"][number], "project" | "git" | "mayCommit" | "partial">[];

/** What this page does, for this person: it commits and pushes only where they may, in a project that is shown. `push`: the projects where they may push. */
export function pageDoes(projects: Rows, push: ReadonlySet<string>): string {
  const acts = [...(projects.some((p) => p.git && p.mayCommit) ? ["commits"] : []), ...(projects.some((p) => push.has(p.project)) ? ["pushes"] : [])];
  return acts.length ? `This page reads git, and ${acts.join(" and ")} when you ask it to.` : "This page reads git.";
}

/** Whether what a commit shows of a project is of its visible parts only. A commit is marked once for all its projects; one in which the person sees everything is shown whole all the same. */
export const seenInPart = (commit: Pick<HistoryEntry, "partial">, project: string, projects: Rows): boolean => !!commit.partial && projects.some((p) => p.project === project && !!p.partial);
