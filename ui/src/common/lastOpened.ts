/**
 * "Last opened" of the home page (CAN-14): which of the diagrams that this browser remembers the server is asked about, and which of them
 * it is to forget. Pure: the records are read and written by who calls.
 */

import type { HomeDiagrams } from "../../../src/shared/types.js";
import type { RecentDiagram } from "../preferences.js";

/** At most this many small pictures: a large model takes the server some time for each. */
export const LAST_OPENED_MAX = 8;

export interface Opened {
  project: string;
  key: string;
}

/** The newest of all projects together, newest first. */
export const newestOf = (projects: readonly { id: string; recent: readonly RecentDiagram[] }[]): Opened[] =>
  projects
    .flatMap(({ id, recent }) => recent.map((r) => ({ project: id, key: r.key, at: r.at })))
    .sort((a, b) => b.at - a.at)
    .slice(0, LAST_OPENED_MAX)
    .map(({ project, key }) => ({ project, key }));

/** The keys that were asked about and are not in the answer, by project: the diagram is gone, or not for this person. The page forgets them and says nothing. */
export function goneFrom(asked: readonly Opened[], answer: HomeDiagrams["diagrams"]): Map<string, Set<string>> {
  const gone = new Map<string, Set<string>>();
  for (const { project, key } of asked)
    if (!answer.some((d) => d.project === project && d.key === key)) {
      const of = gone.get(project);
      if (of) of.add(key);
      else gone.set(project, new Set([key]));
    }
  return gone;
}
