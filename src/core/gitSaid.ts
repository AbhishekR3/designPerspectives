/** What git, a hook or a remote printed, as it may be shown to people (DRF-07): no secret, no colour, and not where the project and the home folder are. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChildOutcome } from "./childRun.js";
import type { GitPlace } from "./gitPlace.js";
import { present, terminalLine, terminalSafe, withoutTerminalCodes } from "./util.js";

/** Takes secrets out of a text. Null: it could not, so the text is not shown. */
export type Mask = (text: string) => string | null;

/** How much is shown: the last lines. */
const SAID_LINES = 20;
const SAID_CHARS = 2048;
const LINE_CHARS = 200;
/**
 * How much of it is looked at: far more than is shown, and little enough for every search in it. Where dp cuts, it leaves out the line or the
 * word that it cut through: half of a secret would not be known as one.
 */
const SAID_BYTES = 64 * 1024; // as much as gitWriteRun.ts keeps of standard error
const LINE_READ = 4096;

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The last lines of it. `root`: the project's folder as it was opened. `both`: standard output too, before the rest, for a command where git
 * itself wrote nothing there (else what stands there is git's answer to dp, and is taken only when there is nothing else).
 */
export function gitSaid(o: ChildOutcome, place: GitPlace, root: string, mask: Mask, both = false): string | undefined {
  if (!("stderr" in o)) return undefined;
  const said = (both || !o.stderr.length ? Buffer.concat([o.stdout.subarray(-SAID_BYTES), Buffer.from("\n"), o.stderr]) : o.stderr).subarray(-SAID_BYTES);
  const from = said.length < SAID_BYTES ? 0 : said.indexOf("\n") + 1 || said.length;
  let text = withoutTerminalCodes(said.subarray(from).toString("utf-8"));
  const home = os.homedir();
  const realHome = present(home) ? fs.realpathSync(home) : home;
  const names: [string, string][] = [
    [place.gitDir, ".git"],
    [place.common, ".git"],
    [place.top, "."],
    [path.resolve(root, path.relative(place.project, place.top)), "."],
    [realHome, "~"],
    [home, "~"],
  ];
  for (const [dir, name] of names) if (dir.length > 1) text = text.replace(new RegExp(`${escaped(dir)}(?![\\p{L}\\p{N}_-])`, "gu"), name);
  const masked = mask(text);
  if (masked === null) return undefined;
  const lines = terminalSafe(masked)
    .split("\n")
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .slice(-SAID_LINES);
  const all = lines.join("\n");
  return all.length > SAID_CHARS ? `…${all.slice(1 - SAID_CHARS)}` : all || undefined;
}

/** A text of somebody else's as one short line: what a commit is called, or why a server took nothing. */
export function saidInLine(text: string, mask: Mask): string {
  const cut = text.length > LINE_READ;
  const start = withoutTerminalCodes(text.slice(0, LINE_READ));
  const masked = mask(cut ? start.split(/\s+/).slice(0, -1).join(" ") : start);
  if (masked === null) return "…";
  const line = [...terminalLine(masked).replace(/\s+/g, " ").trim()];
  return cut || line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS - 1).join("")}…` : line.join("");
}
