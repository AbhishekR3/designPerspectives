/** What `dp digest` prints (COD-13). Pure. Names and texts come from the model and from files, so every line is made safe for a terminal. */

import { terminalLine } from "../core/util.js";
import * as words from "../shared/digestWords.js";
import type { DigestBuildResult, DigestResponse, DigestRow, DigestsResponse, DigestSummaryText, GoneDigest } from "../shared/types.js";

const text = (lines: readonly string[]): string => lines.map(terminalLine).join("\n") + "\n";

const goneLines = (gone: readonly GoneDigest[]): string[] => gone.map((g) => `  ${words.goneText(g)}`);

/** `nameOf`: a part in words, by its ID. */
export function digestBuildText(r: DigestBuildResult, nameOf: (id: string) => string): string {
  const list = (title: string, lines: readonly string[]): string[] => (lines.length ? [`${title}:`, ...lines] : []);
  const parts = (title: string, ids: readonly string[]): string[] =>
    list(
      title,
      ids.map((id) => `  ${nameOf(id)}`),
    );
  const written = r.built.length + r.unchanged.length;
  return text([
    ...parts("Built", r.built),
    ...parts("Unchanged", r.unchanged),
    ...parts("Removed, the part is gone from the model", r.removed),
    ...list(
      "Refused",
      r.refused.map((x) => `  ${nameOf(x.id)}: ${x.why}`),
    ),
    ...list(`${words.FILES_OF_GONE}, which dp leaves`, goneLines(r.gone)),
    ...(r.notRead ? [words.filesNotRead(r.notRead)] : []),
    ...r.notes,
    written + r.removed.length ? words.WHERE : words.NOTHING_BUILT,
  ]);
}

const whyText = (why: string, said: string | undefined): string => (why && why !== said ? `. ${why}` : "");

/** `said`: the reason that stands above the list, which no line repeats. */
function rowLine(r: DigestRow, said: string | undefined): string {
  // One that came with a clone fits its files and can still say what its author liked.
  const about =
    r.files === null ? "" : `${r.here ? "" : `, ${words.PROMPT_STATE.notBuiltHere}`} (${words.counted(r.files, "file")}${r.unknown ? ` and ${words.unknownText(r.unknown)}` : ""}, built ${r.built})`;
  const more = [
    ...(r.why && r.why !== said ? [r.why] : []),
    ...(r.textProblem ? [r.textProblem] : []),
    ...(r.summary ? [words.summaryStands(r.summary)] : []),
    // While a proposal waits, the command would ask about that one.
    ...(r.hiddenSummary ? [r.hiddenSummary.why, ...(r.hiddenSummary.hash === undefined || r.summary?.state === "proposed" ? [] : [words.removeWith(r.id)])] : []),
  ];
  return `${r.level === "c3" ? "  " : ""}${r.name} (${r.id}): ${words.STATE_LABEL[r.state]}${about}${more.length ? `. ${more.join(" ")}` : ""}`;
}

export function digestStatusText(s: DigestsResponse): string {
  return text([
    ...(s.problem === undefined ? [] : [s.problem]),
    ...s.rows.map((r) => rowLine(r, s.problem)),
    ...(s.rows.length ? [`Map: ${words.STATE_LABEL[s.map.state]}${whyText(s.map.why, s.problem)}`] : s.problem === undefined ? [words.NO_PARTS] : []),
    ...(s.gone.length ? [`${words.FILES_OF_GONE}:`, ...goneLines(s.gone)] : []),
    `${words.partsText(s.rows)}.${s.noCode ? ` ${words.count(s.noCode)} more without code paths.` : ""}`,
  ]);
}

/** The summary that a person decides about with `dp digest accept` or `discard`: `one`, which is the proposal or, without one, the accepted one; null for one that dp does not show. */
export function summaryText(
  { name, id, state, one, proposal, accepted, hiddenSummary }: Pick<DigestResponse, "name" | "id" | "state" | "proposal" | "accepted" | "hiddenSummary"> & { one: DigestSummaryText | null },
  what: "accept" | "discard",
): string {
  if (!one) return text([`Summary of ${name} (${id}):`, `  ${hiddenSummary?.why ?? ""}`]);
  return text([
    `Summary of ${name} (${id}):`,
    `  ${one.text}`,
    words.writtenBy(proposal?.model ?? null),
    proposal ? words.askedFor(proposal.by, proposal.at) : `${words.acceptedWords(one.by, one.at)}.`,
    ...(one.outOfDate ? [words.SUMMARY_OLD] : state === "changed" ? [words.SUMMARY_OLD_CODE] : []),
    ...(what === "accept" && (accepted || hiddenSummary?.hash !== undefined) ? [words.TAKES_PLACE] : []),
  ]);
}
