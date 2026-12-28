/**
 * The digests of the code (COD-13) on the Import page: what the page works out of the server's answer, and the words that only the page
 * needs. What the server and `dp digest` say too is src/shared/digestWords.ts. Pure.
 */

import * as words from "../../../src/shared/digestWords.js";
import { DIGEST_IDS_MAX, type DigestBuildRequest, type DigestBuildResult, type DigestRow, type DigestsResponse, type DigestState, type DigestSummary } from "../../../src/shared/types.js";

const INTRO =
  "A digest is a short text on what the code of a container or component holds. dp reads it from the files by fixed rules. BMO gets it when it explains that part or a part next to it, and when it answers a question about them. The digests are committed with the project.";
/** `canAsk`: this person may run BMO. */
export const introText = (canAsk: boolean): string => (canAsk ? `${INTRO} Open one to read it, or to have BMO write a summary of it.` : INTRO);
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
export const mapText = (d: Pick<DigestsResponse, "rows" | "map" | "problem">): string | null =>
  noneBuilt(d.rows) && d.map.state === "none" ? null : `Map of the code: ${words.STATE_LABEL[d.map.state]}.${d.map.why && d.map.why !== d.problem ? ` ${sentence(d.map.why)}` : ""}`;

/** Why a digest is not up to date; "" where its state says it all. `problem`: what stands above the list already, once for all. */
export const whyText = (r: Pick<DigestRow, "why">, problem?: string): string => (r.why === words.NOT_BUILT || r.why === problem ? "" : r.why);

/** Whether the list shows: also when dp cannot look at the code, as long as there is a digest to read. */
export const listShows = (d: Pick<DigestsResponse, "rows" | "problem">): boolean => (d.problem === undefined ? d.rows.length > 0 : d.rows.some((r) => r.built !== null));

/** What a build did stands above the list as long as the digests stand as they did after it: `after` is the first look since, `now` the last. */
export const sameStand = (after: Pick<DigestsResponse, "rows" | "map" | "problem">, now: Pick<DigestsResponse, "rows" | "map" | "problem">): boolean => {
  const of = (d: typeof now): string => JSON.stringify([d.problem ?? null, d.map.state, d.rows.map((r) => [r.id, r.state, r.why, r.built, r.textProblem, r.hiddenSummary?.why])]);
  return of(after) === of(now);
};

/** What there is to know about a digest that is there. */
export function aboutText(r: Pick<DigestRow, "files" | "unknown" | "built" | "here">): string {
  return [
    ...(r.files === null ? [] : [words.counted(r.files, "code file")]),
    ...(r.unknown ? [words.unknownText(r.unknown)] : []),
    ...(r.built === null ? [] : [`built ${r.built}`, ...(r.here ? [] : ["not built on this computer"])]),
  ].join(" · ");
}
/** It is there, and came from another computer. */
export const cameWithProject = (r: Pick<DigestRow, "built" | "here">): boolean => r.built !== null && !r.here;

export const buildLabel = (r: Pick<DigestRow, "state">): string => (r.state === "none" ? "Build" : "Build again");
/** The same for a screen reader, which meets the button without its row. It starts with the words on the button, for who says them to press it. */
export const buildName = (r: Pick<DigestRow, "state" | "name">): string => `${buildLabel(r)} the digest of ${r.name}`;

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
  if (r.level !== "c2" || !c || c.changed || c.added || c.gone || c.moved || c.left || c.unnamed || c.others || c.codePaths || c.facts || c.reader) return false;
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

// ------------------------------------------------------------------ summaries, which BMO writes and a person accepts

/** A summary that nobody accepted or discarded yet. */
const waits = (r: Pick<DigestRow, "summary">): boolean => r.summary?.state === "proposed";
/** BMO is told the same of an accepted one: with its digest it is out of date too. */
export const isOldSummary = (s: { outOfDate?: boolean }, state: DigestState): boolean => !!s.outOfDate || state === "changed";

export const SUMMARY_ICON: Readonly<Record<DigestSummary["state"], string>> = { proposed: "person", accepted: "book" };
/** The summary of a row in words; null without one. `mine`: this person may accept it. */
export function summaryText(r: Pick<DigestRow, "state" | "summary">, mine: boolean): string | null {
  if (!r.summary) return null;
  const is = r.summary.state === "accepted" ? "summary accepted" : mine ? "summary waits for you" : "summary not accepted yet";
  return isOldSummary(r.summary, r.state) ? `${is}, out of date` : is;
}
/** How many wait, for the head; null when none does. */
export function waitingText(rows: readonly Pick<DigestRow, "summary">[], mine: boolean): string | null {
  const n = rows.filter(waits).length;
  if (!n) return null;
  return `${words.counted(n, "summary", "summaries")} ${mine ? `${n === 1 ? "waits" : "wait"} for you` : `${n === 1 ? "is" : "are"} not accepted yet`}.`;
}

export const REPLACES = "Accepting it puts it in place of the accepted summary.";
/** How long the buttons of a summary wait once they are there, in milliseconds. The second press of a double click lands on a text that nobody has read. */
export const BUTTONS_WAIT_MS = 1_000;
export const DECIDED: Readonly<Record<"accept" | "discard" | "remove", string>> = {
  accept: "Accepted. The summary is in the project's files now, and BMO gets it with the digest.",
  discard: "Discarded. The summary that waited is gone.",
  remove: "Removed. The accepted summary is not in the project's files any more.",
};
/** Nothing of a decision shows any more, and it was refused. `why`: a sentence. */
export const notDecidedText = (name: string, what: "accept" | "discard" | "remove", why: string): string =>
  `The summary of ${name} was not ${{ accept: "accepted", discard: "discarded", remove: "removed" }[what]}. ${why}`;
export const notReadAgainText = (why: string): string => `dp could not look at what is there now: ${why}`;
/** In BMO's sheet, once the summary above its answer is another one than the answer. */
export const OTHER_THAN_ANSWER = "Below is still what BMO answered you just now. It is not the summary that dp has now.";
export const MAY_NOT_DECIDE = "You can read it. Accepting or discarding it changes the project's files.";

/** Who asked for a summary that waits, when, and which model wrote it. `when`: the time in words. */
export const askedText = (p: { by: string | null; model: string | null }, when: string): string =>
  `Asked for${p.by === null ? "" : ` by ${p.by}`} on ${when}.${p.model === null ? "" : ` Written by ${p.model}.`}`;

export const askLabel = (r: Pick<DigestRow, "summary">): string => (r.summary ? "Summarise with BMO again…" : "Summarise with BMO…");
/** What asking BMO does. `notKept`: why dp does not keep the answer, in a sentence. */
export const askHint = (notKept: string | null): string =>
  `BMO writes a few sentences from this digest and its code. You see what is sent before it goes. ${notKept ?? "Only a summary that a person accepts goes into the project's files and into other prompts."}`;
export const NOT_KEPT = "You can read BMO's answer, and dp does not keep it.";
/** BMO summarises what this computer read from the code itself. */
export const ASK_NOT_HERE = "BMO writes a summary only of a digest that was built on this computer. Build it again first.";
/** Why no summary can be asked for now, or null. The state of the digest and its reason stand above it. */
export function cannotAsk(r: Pick<DigestRow, "state" | "here">, otherVersion: boolean): string | null {
  if (otherVersion) return words.SUMMARY_OF_MAIN;
  if (r.state !== "current") return sentence(words.SUMMARY_FROM.replace(/^a/, "A"));
  return r.here ? null : ASK_NOT_HERE;
}

type RoundRow = Pick<DigestRow, "id" | "state" | "here" | "summary">;
/** Not asked about yet in this sitting, and without a summary, or with one that is out of date. */
const isOpen = (r: RoundRow, from: string, asked: ReadonlySet<string>): boolean => r.id !== from && !asked.has(r.id) && (!r.summary || !!r.summary.outOfDate);

/**
 * The part to ask about after `from`: the next one in the order of the list, and after the last from the top, that BMO can be asked about and that has
 * no summary, or one that is out of date. `asked`: those asked about in this sitting, which do not come again. `left`: how many there are with it.
 */
export function nextToAsk<T extends RoundRow>(rows: readonly T[], from: string, asked: ReadonlySet<string>): { row: T; left: number } | null {
  const at = rows.findIndex((r) => r.id === from) + 1;
  const open = [...rows.slice(at), ...rows.slice(0, at)].filter((r) => isOpen(r, from, asked) && cannotAsk(r, false) === null);
  return open.length ? { row: open[0]!, left: open.length } : null;
}
export const leftText = (n: number): string => `${words.counted(n, "more part")} to ask about. You see the prompt of each before it goes.`;
export const NONE_LEFT = "No part is left to ask about now. The others have a summary, or you asked for one just now, or their digest has to be built first.";
/** Why there is no next part. One that dp has not checked yet can be one to ask about. */
export function noneLeftText(rows: readonly RoundRow[], from: string, asked: ReadonlySet<string>): string {
  const n = rows.filter((r) => r.state === "not-checked" && isOpen(r, from, asked)).length;
  return n ? `dp has not checked ${words.counted(n, "part")} yet, so there may be more to ask about. Close this and press “Look again”.` : NONE_LEFT;
}
/** A refusal of the server as this page says it: without the command for a terminal, since the button is right here. */
export const onPage = (refusal: string): string => refusal.replace(/ \(dp digest [a-z]+\)/g, "");

// ------------------------------------------------------------------ the list

/** A list this short shows whole. */
const SHORT = 12;
/** What a longer one shows first. */
const FIRST = 40;

export interface DigestGroup {
  container: DigestRow;
  parts: DigestRow[];
}

/** Something of its summary is for a person to look at. */
const summaryDue = (r: DigestRow): boolean => waits(r) || !!r.hiddenSummary;
/** The same of anything beside where the digest stands: also the file with its text, or a code path that leads to nothing. */
const moreDue = (r: DigestRow): boolean => summaryDue(r) || !!r.textProblem || (r.state === "current" && r.why !== "");
const needsLook = (r: DigestRow): boolean => r.state !== "current" || moreDue(r);
/** Where all stand the same (nothing built, all made by another version of dp), the containers say it. */
const allTheSame = (rows: readonly DigestRow[]): boolean => rows.every((r) => r.state === rows[0]!.state);

/** The IDs to show first: those `used`, and what needs a look, each with its container, then the other containers, as far as there is room. */
function first(rows: readonly DigestRow[], used: ReadonlySet<string>): ReadonlySet<string> {
  const keep = new Set<string>();
  for (const r of [...rows.filter((x) => used.has(x.id)), ...rows.filter(allTheSame(rows) ? moreDue : needsLook)]) {
    if (keep.size >= FIRST) break;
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
  const all = (of: readonly DigestRow[]): boolean => of.length > 0 && of.every((r) => ids.has(r.id));
  const waiting = rows.filter(moreDue);
  const what = all(rows.filter(needsLook))
    ? `what needs a look, and ${containers}`
    : !allTheSame(rows)
      ? "the first of what needs a look"
      : waiting.length
        ? `${all(waiting) ? "" : "the first of "}those with ${waiting.every(waits) ? "a summary that waits" : waiting.every(summaryDue) ? "a summary to look at" : "something else to look at"}, and ${containers}`
        : containers;
  // Nothing else brings a component that needs no look into the short list.
  const stay = shown.some((r) => r.level === "c3" && !(allTheSame(rows) ? moreDue(r) : needsLook(r)));
  return `${words.count(shown.length)} of ${words.count(rows.length)} parts are shown: ${what}.${stay ? " Those you opened or built stay in the list." : ""}`;
}

/** The rows to show, in the order of the model: containers, each with its components. `used`: IDs that stay in the list. `more`: how many are left out. */
export function listOf(rows: readonly DigestRow[], all: boolean, used: ReadonlySet<string> = new Set()): { groups: DigestGroup[]; shown: DigestRow[]; more: number } {
  const keep = rows.length <= SHORT ? null : first(rows, used);
  const shown = rows.filter((r) => all || !keep || keep.has(r.id));
  const groups: DigestGroup[] = [];
  for (const r of shown) {
    if (r.level === "c2") groups.push({ container: r, parts: [] });
    else groups.at(-1)?.parts.push(r);
  }
  return { groups, shown, more: keep ? rows.length - keep.size : 0 };
}
