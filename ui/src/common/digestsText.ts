/**
 * The digests of the code (COD-13) on the Import page: what the page works out of the server's answer, and the words that only the page
 * needs. What the server and `dp digest` say too is src/shared/digestWords.ts. Pure.
 */

import * as words from "../../../src/shared/digestWords.js";
import { DIGEST_IDS_MAX, type DigestBuildRequest, type DigestBuildResult, type DigestRow, type DigestsResponse, type DigestState } from "../../../src/shared/types.js";

export const INTRO =
  "A digest is a short text on what the code of a container or component holds. dp reads it from the files by fixed rules. BMO gets it when you ask about that part, or about a part next to it. The digests are committed with the project.";
export const OF_MAIN = "The digests are about the main model, not about the version you are looking at.";
export const LOOKING = "Looking at the code…";
export const BUILDING = "Reading the code and building the digests. You can go on working here.";
/** Of one digest, and of those in the list. */
export const NOT_HERE_ONE = "It was not built on this computer, so BMO gets it as text, not as facts that it can cite. Build it again to change that.";
export const NOT_HERE_SOME = "Some digests were not built on this computer: they came with the project. BMO gets them as text, not as facts that it can cite. Build them again to change that.";
export const GONE_HINT = "“Build all again” removes the files that dp wrote. It leaves accepted summaries, and files that somebody changed.";

/** Each state shows with its word too (`STATE_LABEL`): the icon and its colour are never alone. */
export const STATE_ICON: Readonly<Record<DigestState, string>> = {
  none: "document",
  current: "check",
  changed: "restart",
  closed: "lock",
  unreadable: "warning",
  "not-checked": "eyeOff",
};

/** Not one digest is there yet. */
export const noneBuilt = (rows: readonly Pick<DigestRow, "state">[]): boolean => rows.every((r) => r.state === "none");

const sentence = (text: string): string => (text.endsWith(".") ? text : `${text}.`);

/** How many are up to date, out of date, not there and not checked. */
export function headText(d: Pick<DigestsResponse, "rows">): string {
  return `${words.partsText(d.rows)}.`;
}
/** Where the map stands; null before the first build, which makes it. */
export const mapText = (d: Pick<DigestsResponse, "rows" | "map">): string | null =>
  noneBuilt(d.rows) && d.map.state === "none" ? null : `Map of the code: ${words.STATE_LABEL[d.map.state]}.${d.map.why ? ` ${sentence(d.map.why)}` : ""}`;

/** Why a digest is not up to date; "" where its state says it all. */
export const whyText = (r: Pick<DigestRow, "why">): string => (r.why === words.NOT_BUILT ? "" : r.why);

/** What there is to know about a digest that is there. */
export function aboutText(r: Pick<DigestRow, "files" | "built" | "here">): string {
  return [...(r.files === null ? [] : [words.counted(r.files, "code file")]), ...(r.built === null ? [] : [`built ${r.built}`, ...(r.here ? [] : ["not built on this computer"])])].join(" · ");
}
/** It is there, and came from another computer. */
export const cameWithProject = (r: Pick<DigestRow, "built" | "here">): boolean => r.built !== null && !r.here;

export const buildLabel = (r: Pick<DigestRow, "state">): string => (r.state === "none" ? "Build" : "Build again");
/** The same for a screen reader, which meets the button without its row. */
export const buildName = (r: Pick<DigestRow, "state" | "name">): string => `Build the digest of ${r.name}${r.state === "none" ? "" : " again"}`;

export const withoutPathsText = (n: number): string =>
  `${words.count(n)} more ${n === 1 ? "container or component has" : "containers and components have"} no code path, so there is no digest of ${n === 1 ? "it" : "them"}. You can add one in the Code section of the element.`;

/** For the readiness report; null when nothing is out of date. */
export const outOfDateText = (d: Pick<DigestsResponse, "changed"> | null): string | null =>
  d?.changed ? `${words.counted(d.changed, "digest")} of the code ${d.changed === 1 ? "is" : "are"} out of date, and BMO is told so.` : null;

// ------------------------------------------------------------------ what to build

/** What a build puts right: not a digest dp cannot check, and not a file dp cannot read, which it may not be allowed to write over. */
const DUE: ReadonlySet<DigestState> = new Set(["changed", "none", "closed"]);

export interface Due {
  label: string;
  body: DigestBuildRequest;
}
type DueRow = Pick<DigestRow, "id" | "level" | "parent" | "state" | "changed">;

/**
 * A container with nothing wrong but parts inside that are out of date or missing. A build of those puts it right too, and a build of the container
 * would read the code of all its other parts again. What is missing can also be its own, or a part whose file dp cannot read: then it is asked for.
 */
function isOnlyInside(r: DueRow, rows: readonly DueRow[]): boolean {
  const c = r.changed;
  if (r.level !== "c2" || !c || c.changed || c.added || c.gone || c.unnamed || c.others || c.codePaths || c.facts || c.reader) return false;
  return c.missing === rows.filter((x) => x.parent === r.id && x.state === "none").length;
}

/** The digests that a build would bring up to date; null when there are none. */
export function dueOf(rows: readonly DueRow[]): Due | null {
  const due = rows.filter((r) => DUE.has(r.state));
  if (!due.length) return null;
  const ids = due.filter((r) => !isOnlyInside(r, rows)).map((r) => r.id);
  const missing = due.filter((r) => r.state === "none").length;
  const what = missing === 0 ? "out of date again" : missing === due.length ? "not built yet" : "out of date or not built";
  return {
    label: `Build the ${due.length === 1 ? "one" : words.count(due.length)} ${what}`,
    // More than one request can name: then all of them.
    body: ids.length > DIGEST_IDS_MAX ? {} : { ids },
  };
}

/** What a build did, in one sentence. */
export function builtText(r: Pick<DigestBuildResult, "built" | "unchanged" | "removed">): string {
  const [built, same, gone] = [r.built.length, r.unchanged.length, r.removed.length];
  const said = [
    ...(built ? [`${words.counted(built, "digest")} ${built === 1 ? "is" : "are"} new or changed`] : []),
    ...(same ? [`${built ? words.count(same) : words.counted(same, "digest")} ${same === 1 ? "is" : "are"} unchanged`] : []),
    ...(gone ? [`${built || same ? words.count(gone) : words.counted(gone, "digest")} ${gone === 1 ? "was" : "were"} removed, because the part is gone from the model`] : []),
  ];
  if (!said.length) return words.NOTHING_BUILT;
  return `${said.length === 1 ? said[0] : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`}.`;
}

// ------------------------------------------------------------------ the list

/** A list this short shows whole. */
const SHORT = 12;
/** What a longer one shows first. */
const FIRST = 40;

export interface DigestGroup {
  container: DigestRow;
  parts: DigestRow[];
}

/** The IDs to show first: what needs a look, each with its container, then the other containers, as far as there is room. */
function first(rows: readonly DigestRow[]): ReadonlySet<string> {
  const keep = new Set<string>();
  // Where all stand the same (nothing built, all made by another version of dp), the containers say it.
  const same = rows.every((r) => r.state === rows[0]!.state);
  if (!same)
    for (const r of rows) {
      if (keep.size >= FIRST) break;
      if (r.state === "current") continue;
      if (r.level === "c3" && r.parent !== null) keep.add(r.parent);
      keep.add(r.id);
    }
  for (const r of rows) if (r.level === "c2" && keep.size < FIRST) keep.add(r.id);
  return keep;
}

/** Which of the rows are shown, in words: never "what needs a look" while some of that is left out. */
export function shownText(shown: readonly DigestRow[], rows: readonly DigestRow[]): string {
  if (shown.length === rows.length) return `All ${words.count(rows.length)} parts are shown.`;
  const ids = new Set(shown.map((r) => r.id));
  const containers = rows.every((r) => r.level !== "c2" || ids.has(r.id)) ? "the containers" : "the first containers";
  const look = rows.filter((r) => r.state !== "current");
  const what = look.length && look.every((r) => ids.has(r.id)) ? `what needs a look, and ${containers}` : rows.every((r) => r.state === rows[0]!.state) ? containers : "the first of what needs a look";
  return `${words.count(shown.length)} of ${words.count(rows.length)} parts are shown: ${what}.`;
}

/** The rows to show, in the order of the model: containers, each with its components. `more`: how many are left out. */
export function listOf(rows: readonly DigestRow[], all: boolean): { groups: DigestGroup[]; shown: DigestRow[]; more: number } {
  const keep = rows.length <= SHORT ? null : first(rows);
  const shown = rows.filter((r) => all || !keep || keep.has(r.id));
  const groups: DigestGroup[] = [];
  for (const r of shown) {
    if (r.level === "c2") groups.push({ container: r, parts: [] });
    else groups.at(-1)?.parts.push(r);
  }
  return { groups, shown, more: keep ? rows.length - keep.size : 0 };
}
