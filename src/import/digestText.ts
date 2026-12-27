/** What `dp digest` prints (COD-13). Pure. Names and texts come from the model and from files, so every line is made safe for a terminal. */

import { terminalLine } from "../core/util.js";
import * as words from "../shared/digestWords.js";
import type { DigestBuildResult, DigestRow, DigestsResponse, DigestState, GoneDigest } from "../shared/types.js";

const text = (lines: readonly string[]): string => lines.map(terminalLine).join("\n") + "\n";

const goneLines = (gone: readonly GoneDigest[]): string[] => gone.map((g) => `  ${g.id}: ${g.files.join(", ")}${g.summary ? " (with an accepted summary)" : ""}`);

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
    ...list("Files of parts that are gone, which dp leaves", goneLines(r.gone)),
    ...(r.notRead ? [`${words.counted(r.notRead, "code file")} could not be read.`] : []),
    ...r.notes,
    written + r.removed.length ? words.WHERE : words.NOTHING_BUILT,
  ]);
}

const whyText = (why: string, said: string | undefined): string => (why && why !== said ? `. ${why}` : "");

/** `said`: the reason that stands above the list, which no line repeats. */
function rowLine(r: DigestRow, said: string | undefined): string {
  const about = r.files === null ? "" : ` (${words.counted(r.files, "file")}, built ${r.built})`;
  return `${r.level === "c3" ? "  " : ""}${r.name} (${r.id}): ${words.STATE_LABEL[r.state]}${about}${whyText(r.why, said)}`;
}

const STATES: readonly DigestState[] = ["current", "changed", "none", "closed", "unreadable", "not-checked"];

export function digestStatusText(s: DigestsResponse): string {
  const of = (level: DigestRow["level"]): number => s.rows.filter((r) => r.level === level).length;
  const states = STATES.flatMap((state) => {
    const n = s.rows.filter((r) => r.state === state).length;
    return n ? [`${words.count(n)} ${words.STATE_LABEL[state]}`] : [];
  });
  return text([
    ...(s.problem === undefined ? [] : [s.problem]),
    ...s.rows.map((r) => rowLine(r, s.problem)),
    ...(s.rows.length ? [`Map: ${words.STATE_LABEL[s.map.state]}${whyText(s.map.why, s.problem)}`] : s.problem === undefined ? [words.NO_PARTS] : []),
    ...(s.gone.length ? ["Files of parts that are gone:", ...goneLines(s.gone)] : []),
    `${words.counted(of("c2"), "container")} and ${words.counted(of("c3"), "component")}${states.length ? `: ${states.join(", ")}` : ""}.${
      s.noCode ? ` ${words.count(s.noCode)} more without code paths.` : ""
    }`,
  ]);
}
