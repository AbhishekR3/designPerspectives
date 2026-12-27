/** What dp says of digests (COD-13), for the page, for `dp digest` and inside the digests themselves, so that all say the same. Pure. */

import { nameInLine } from "./commitWords.js";
import type { DigestChange, DigestLevel, DigestRow, DigestState, DigestSummary, GoneDigest } from "./types.js";

export const count = (n: number): string => n.toLocaleString("en-US");
/** "1 file", "1,200 files". */
export const counted = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;
/** ["a"], "a and b", "a, b and c". */
const joined = (parts: readonly string[]): string => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

export const STATE_LABEL: Readonly<Record<DigestState, string>> = {
  none: "not built",
  current: "up to date",
  changed: "out of date",
  closed: "names a closed path",
  unreadable: "cannot be read",
  "not-checked": "not checked",
};

export const LEVEL_LABEL: Readonly<Record<DigestLevel, string>> = { c2: "Container", c3: "Component" };

const STATES: readonly DigestState[] = ["current", "changed", "none", "closed", "unreadable", "not-checked"];

/** "2 containers and 5 components: 5 up to date, 2 out of date". What dp did not check is always counted for itself. */
export function partsText(rows: readonly Pick<DigestRow, "level" | "state">[]): string {
  const of = (level: DigestLevel): number => rows.filter((r) => r.level === level).length;
  const states = STATES.flatMap((state) => {
    const n = rows.filter((r) => r.state === state).length;
    return n ? [`${count(n)} ${state === "closed" && n > 1 ? "name a closed path" : STATE_LABEL[state]}`] : [];
  });
  return `${counted(of("c2"), "container")} and ${counted(of("c3"), "component")}${states.length ? `: ${states.join(", ")}` : ""}`;
}

// ------------------------------------------------------------------ where a digest stands

export const NOT_BUILT = "No digest was built yet.";
export const NAMES_CLOSED = "It names a path that dp may not open any more, so nothing of it is shown or sent. Build it again.";
export const NAMES_IGNORED = "It names a file that git ignores by now, so nothing of it is shown or sent. Build it again.";
export const NOT_HERE = "None of its files is in the code folder here, so dp cannot tell whether it is up to date.";
export const NOT_HERE_KEPT = "None of its files is in the code folder here, so dp kept the digest that is there. If the code moved, change the code paths first.";
export const NO_CODE_OF_PARTS = "No code of any part of the model is in the code folder here, so dp built nothing and kept the digests that are there.";
export const NOT_REACHED = "dp did not get to all of its files in time. Look again, and it goes on from there.";
/** Of a container, about the parts inside. */
export const INSIDE_NOT_CHECKED = "dp did not check all of the parts inside.";
export const TEXT_NOT_MASKED = "dp could not mask the secrets in it, so its text is not shown.";

export const FILES_OF_GONE = "Files of parts that are gone";
/** The files of one part that is gone. */
export const goneText = (g: GoneDigest): string => `${nameInLine(g.id)}: ${g.files.map(nameInLine).join(", ")}${g.summary ? " (with an accepted summary)" : ""}`;

/** Why a file of the name of a digest is not one, or not one dp may write over. */
export type RecordProblem = "newer" | "broken" | "other" | "large" | "link" | "shut" | "room";
const PROBLEMS: Readonly<Record<RecordProblem, string>> = {
  newer: "A newer version of dp made it, so this one neither reads it nor writes over it.",
  broken: "It is not as dp writes it: it was changed by hand, or two versions of it were put together. Build it again.",
  other: "It is the digest of another part. Build it again.",
  large: "It is larger than any digest dp writes. Build it again.",
  link: "It is a link or a folder, not a plain file, so dp neither reads it nor writes over it. Remove it, then build the digest.",
  shut: "dp cannot open it: it has no permission to read the file.",
  room: "The digests here are too many to read at once.",
};
export const problemText = (p: RecordProblem): string => PROBLEMS[p];

/** Why a digest is out of date, in one or more sentences. */
export function changedText(c: DigestChange): string {
  const kinds = [
    { n: c.changed, one: "changed", many: "changed" },
    { n: c.added, one: "is new", many: "are new" },
    { n: c.gone, one: "is gone", many: "are gone" },
  ].filter((k) => k.n);
  const files = kinds.map(({ n, one, many }, i) => `${i ? count(n) : counted(n, "file")} ${n === 1 ? one : many}`);
  const all = c.changed + c.added + c.gone;
  const named = c.paths.length ? `: ${c.paths.map(nameInLine).join(", ")}${all > c.paths.length ? ` and ${count(all - c.paths.length)} more` : ""}` : "";
  return [
    ...(files.length ? [`${c.counted ? "" : "At least "}${joined(files)}${named}.`] : []),
    ...(c.unnamed ? ["Files that it does not name are new, or changed."] : []),
    ...(c.others ? ["The number of docs, data files or tests beside the code changed."] : []),
    ...(c.codePaths ? ["Its code paths changed."] : []),
    ...(c.facts ? ["The last code scan says something else about it."] : []),
    ...(c.reader ? ["Another version of dp made it."] : []),
    ...(c.inside ? [`${counted(c.inside, "part")} inside ${c.inside === 1 ? "is" : "are"} out of date.`] : []),
    ...(c.missing ? [`${counted(c.missing, "part")} inside ${c.missing === 1 ? "has" : "have"} no digest that dp can read.`] : []),
  ].join(" ");
}

export const MAP_NOT_BUILT = "No map was made yet: each build makes one.";
export const MAP_CHANGED = "The folders of the code, or what the digests say of them, changed.";
export const MAP_OLD_DIGESTS = "Some of the digests it is made from are out of date.";
export const MAP_NOT_ASKED = "Only some digests were asked for, and the map goes by all of them.";
export const MAP_NOT_HERE = "The code of some parts is not in the code folder here, so dp cannot tell whether the map is up to date.";
export const MAP_KEPT = "The code of some parts is not in the code folder here, so dp kept the map that is there.";
export const MAP_NOT_MADE = "dp made no map: it could not mask the secrets in it.";
export const MAP_NOT_CHECKED = "dp did not check all of the digests it is made from.";

// ------------------------------------------------------------------ why there is no look, or no build

export const GIT_CANNOT_SAY = "Git could not say which files it ignores, so dp cannot tell which files belong into a digest.";
export const ALL_IGNORED = "Git ignores all the code of the model here, so there is nothing to make a digest of. A git repository in a folder above the project can cause that.";
export const tooManyFiles = (max: number): string =>
  `The code paths of the model hold more than ${count(max)} files, which is more than dp lists. Close folders that are not part of the system on the Import page.`;
export const TOO_MUCH_SHARED = "Too many parts of the model have the same code paths, so there is too much to compare. Give each part the code that is its own.";
export const folderRefused = (folder: string): string =>
  `${folder} is a link or a file, not a plain folder of this project, so dp reads no digests there and writes none. Make it a plain folder first.`;
export const cannotRead = (code: string): string => `dp cannot read the folder of the digests (${code}).`;

export const NO_PARTS = "No container or component of the model has a code path, so there is nothing to build a digest of. Map the code first.";
export const NO_CODE_HERE = "There is no code folder to read here, so dp cannot tell what is up to date.";
export const BUILD_RUNS = "dp is building digests already. Wait until that is done, then try again.";
export const CLOSED_MEANWHILE = "What dp may open changed while the digests were built, so nothing was written. Build them again.";
export const MODEL_GONE = "The model of this project is not there any more, so nothing was written.";
export const NOBODY_WAITS = "The build was stopped, and nothing was written.";
export const noSuchPart = (id: string): string => `The model has no container or component with the ID "${nameInLine(id)}".`;
export const NO_CODE_PATHS = "This part has no code paths, and no part inside it has any: map its code first.";
export const TOO_LARGE = "Its digest would be too large to keep: it has too many code paths.";
export const cannotMake = (code: string): string => `dp cannot write into the folder of the digests (${code}).`;
export const NOT_DPS = "A file is there that dp did not write, so dp left it as it is. Move it away, then build again.";
/** `files`: names in the folder of the digests. */
export const writtenAnew = (files: readonly string[]): string => `Somebody had changed ${joined(files.map(nameInLine))} since the last build. dp wrote ${files.length === 1 ? "it" : "them"} anew.`;
export const notRemoved = (id: string, why: string): string => `The files of ${nameInLine(id)}, a part that is gone, are still there: ${why}`;
export const cannotWrite = (code: string): string => `dp cannot write it (${code}).`;
/** `why`: a sentence that says what is wrong with the key or the folder of this computer's record. */
export const notCounted = (why: string): string => `The digests do not count as built on this computer, so BMO cannot cite them: ${why}`;
export const RECORD_NOT_WRITTEN = "dp could not write its own record of them in .dp/digests/.";
/** `code`: what the system said; "" when something else is in the folder's place. */
export const recordFolder = (folder: string, code: string): string => `${RECORD_NOT_WRITTEN} ${folder} ${code ? `cannot be used (${code}).` : "is a link or a file, not a plain folder."}`;

// ------------------------------------------------------------------ asking for a build, and what it did (the routes and `dp digest`)

export const BAD_IDS = (max: number): string => `"ids" must be a list of 1 to ${count(max)} IDs of containers or components.`;
export const BAD_LEVEL = '"level" must be "c2" or "c3".';
export const IDS_OR_LEVEL = 'Give "ids" or "level", not both.';
export const unknownField = (key: string): string => `"${nameInLine(key)}" is not known here: give "ids", "level" or nothing.`;
export const ONE_CHOICE = "Give only one of --level, --container and --component.";
export const notThatKind = (id: string, is: string, wanted: DigestLevel): string =>
  `"${nameInLine(id)}" is a ${is === "softwareSystem" ? "software system" : is}, not a ${LEVEL_LABEL[wanted].toLowerCase()}.${is === "container" || is === "component" ? ` Name it with --${is}.` : ""}`;
export const NOTHING_BUILT = "Nothing was built.";
export const filesNotRead = (n: number): string => `${counted(n, "code file")} could not be read.`;
export const NO_DIGESTS_IN_COPY = "This is a read-only copy that reads no code folder, so it has no digests.";
const FOLDER = "architecture/import/digests/";
export const WHERE = `The digests are in ${FOLDER}.`;

// ------------------------------------------------------------------ digests in a prompt

/** Where a digest stands, for BMO and for the person who reads the prompt. Nothing of what changed: no file name and no number. */
export const PROMPT_STATE = {
  current: "up to date",
  notBuiltHere: "not built on this computer",
  changed: "out of date",
  "not-checked": "not checked",
} as const;
/** The first line of the block. */
export const DIGESTS_HEAD = "What dp noted of the code, by fixed rules and with no LLM.";
/** After it, for the draft of a model: digests are of the main model and the code folder. */
export const OF_MAIN = "It is of the main model.";
export const CITE_A_LINE = 'Cite a line that starts with an ID by that ID, kind "fact".';
export const MORE_LINES = (n: number): string => `${counted(n, "more line")} of this digest ${n === 1 ? "is" : "are"} not here`;

// ------------------------------------------------------------------ a summary written by BMO

/** What dp can say of a summary in the project's files: they come with a clone, so it never says more than that. */
export const acceptedWords = (by: string | null, at: string): string => `The project's files say ${by === null ? "somebody" : nameInLine(by)} accepted this on ${at}`;
/** In the file itself. */
export const SUMMARY_NOTE = "An LLM wrote it, and a person accepted it.";
export const SUMMARY_NOT_PLAIN = "The summary cannot be kept: it is empty, too long, or holds more than plain text.";
export const SUMMARY_NOT_DPS = "A file with the name of this summary is there that dp did not write, or that somebody changed, so dp left it as it is. Move it away, then accept again.";
export const cannotRemove = (code: string): string => `dp cannot remove it (${code}).`;
/** `code`: what the system said; "" when something else is in the folder's place. */
export const proposalFolder = (folder: string, code: string): string => `${folder} ${code ? `cannot be used (${code})` : "is a link or a file, not a plain folder"}, so the summary was not kept.`;
export const proposalNotWritten = (code: string): string => `dp could not write the summary down (${code}), so it was not kept.`;

/** Why no summary can be asked for. */
export const SUMMARY_FROM = "a summary is made from a digest that is up to date and was built on this computer";
export const WHICH_PART = 'Say which part to summarise ("element": the ID of a container or component).';
export const notToSummarise = (name: string, state: Exclude<DigestState, "current"> | "not-here"): string =>
  `${
    {
      none: `"${nameInLine(name)}" has no digest yet. Build it first (dp digest build)`,
      changed: `The digest of "${nameInLine(name)}" is out of date. Build it again first (dp digest build)`,
      closed: `The digest of "${nameInLine(name)}" names a path that dp may not open any more. Build it again first (dp digest build)`,
      unreadable: `dp cannot read the digest of "${nameInLine(name)}". Build it again first (dp digest build)`,
      "not-here": `The digest of "${nameInLine(name)}" was not built on this computer. Build it again first (dp digest build)`,
      "not-checked": `dp did not check whether the digest of "${nameInLine(name)}" is up to date. Look at the digests first (dp digest status), then ask again`,
    }[state]
  }: ${SUMMARY_FROM}.`;
export const SUMMARY_OF_MAIN = "A digest is of the main model, and so is its summary: show the main model, then ask.";
export const NO_DIGEST_TO_READ = "dp has read no digest for this request, so there is nothing to summarise. Ask again.";
export const NO_SUMMARY_AS_IS = "A summary can end in files of the project that everybody has, so no value can be sent as it is. Leave them masked.";

export const SUMMARY_KEPT = "dp keeps this summary on this computer. It is in no file of the project until a person accepts it.";

/** Why a summary that BMO wrote was not kept. The person still sees it. */
export const SUMMARY_EMPTY = "Nothing of the answer could be shown, so there is no summary to keep.";
export const summaryTooLong = (chars: number, max: number): string => `The summary has ${count(chars)} characters, and dp keeps at most ${count(max)}. Ask again.`;
export const SUMMARY_SECRET = "The summary holds what looks like a secret value, so it was not kept.";
export const SUMMARY_NAMES_CLOSED = "The summary names a path that dp may not open, so it was not kept.";
export const SUMMARY_MOVED_ON = "The digest is another one now than the summary was made from, or it names a path that dp may not open any more, so the summary was not kept. Ask again.";
export const SUMMARY_SAME = "The project has this very summary already, so there is nothing to accept.";
export const SUMMARY_READ_ONLY = "This server is read-only, so the summary was not kept.";
/** `why`: which permission is missing, a sentence. */
export const summaryNotYours = (why: string): string => `The summary was not kept: ${why}`;

/** What a person is told who accepts or discards. */
export const SUMMARY_OTHER = "This is not the summary that is there now: it was written again, accepted or discarded meanwhile. Look at it again.";
export const SUMMARY_NONE = "This part has no summary.";
export const SUMMARY_CLOSED = "The digest of this part cannot be shown now, so its summary can be neither accepted nor discarded. Build the digest again.";
export const SUMMARY_DO = 'Send "do": "accept" or "discard", with the "hash" of the summary you saw.';

// ------------------------------------------------------------------ summaries on the command line (`dp digest`)

/** Where the summary of a part stands, on its line in the list. */
export const summaryStands = (s: DigestSummary): string =>
  `${s.state === "proposed" ? "A summary waits for you" : `Summary: ${acceptedWords(s.by ?? null, s.at ?? "?")}`}${s.outOfDate ? ` (${STATE_LABEL.changed})` : ""}.`;

export const SEND_WHAT = "--yes-send goes with --summary: a build alone sends nothing.";
export const SUMMARY_OF_ONE = "--summary asks for the summary of one part: say which with --container ID or --component ID.";
export const NOT_ASKED = "The digest of this part was not built, so no summary was asked for.";
/** After `SUMMARY_KEPT`. `command`: `dp digest accept`, which shows the summary first. */
export const lookAndAccept = (command: string): string => `To look at it and accept it: ${command}`;

/** What a person is told of a summary before they decide. `model`: null when dp does not know it, as with a person's own agent. */
export const writtenBy = (model: string | null): string => (model === null ? "An LLM wrote it; dp does not know which." : `An LLM wrote it: ${nameInLine(model)}.`);
/** `at`: a time in ISO 8601, in UTC. */
export const askedFor = (by: string | null, at: string): string => `${by === null ? "Somebody" : nameInLine(by)} asked for it on ${at.replace(/T(\d\d:\d\d).*$/, " $1 UTC")}.`;
export const SUMMARY_OLD = "It is out of date: it was written for an earlier state of the digest.";
export const TAKES_PLACE = "Accepted, it takes the place of the summary that is in the project's files now.";
export const ACCEPT_IT = "Put it into the project's files?";
export const discardIt = (proposed: boolean): string => (proposed ? "Discard it?" : "Remove it from the project's files?");
/** The least of a hash that says which summary is meant, and as much as dp prints. */
export const HASH_LEAST = 12;
export const HASH_SHORT = `--yes takes at least the first ${HASH_LEAST} characters of the hash of the summary. Without --yes, this command prints the summary and them.`;
export const notDecided = (what: "accept" | "discard", command: string): string => `Nothing was changed. To ${what} the summary shown: ${command}`;
/** For the summary in the project's files, when BMO proposed no other. */
export const nothingToAccept = (s: { by: string | null; at: string }): string => `${acceptedWords(s.by, s.at)}. No other summary of this part waits.`;
/** `file`: its name in the folder of the digests. */
export const summaryAccepted = (file: string, by: string | null): string =>
  `Wrote ${FOLDER}${file}. ${by === null ? "It names nobody, because git has no name for you here." : `It says that ${nameInLine(by)} accepted the summary.`} It is meant to be committed.`;
export const summaryDiscarded = (which: "proposed" | "accepted", file: string): string =>
  which === "proposed" ? "Discarded the summary that BMO wrote and nobody had accepted. The project's files are as they were." : `Removed the accepted summary: ${FOLDER}${file}.`;

// ------------------------------------------------------------------ inside a digest

/** At the end of each text that a build writes. */
export const DO_NOT_CHANGE = "Do not change this file: each build writes it anew.";

/** Why dp did not read a file, or not all of it. */
export type NotReadWhy = "large" | "binary" | "refused" | "unmasked" | "imports";
export const NOT_READ: Readonly<Record<NotReadWhy, string>> = {
  large: "over 1 MB, not read",
  binary: "not a text file",
  refused: "it does not open",
  unmasked: "dp could not mask it, so it was not read",
  imports: "it may import more than is told here",
};

export const BY_PATTERN = "dp found these by pattern, not by running the code, so some can be missing.";
export const andMore = (n: number): string => `and ${count(n)} more`;

/** "3 docs, 1 data file and 12 tests or samples"; "" when there are none. */
export function othersText(o: { docs: number; data: number; late: number }): string {
  return joined([
    ...(o.docs ? [counted(o.docs, "doc")] : []),
    ...(o.data ? [counted(o.data, "data file")] : []),
    ...(o.late ? [`${count(o.late)} ${o.late === 1 ? "test or sample" : "tests or samples"}`] : []),
  ]);
}
