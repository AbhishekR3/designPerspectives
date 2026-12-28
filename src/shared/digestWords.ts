/** What dp says of digests (COD-13), for the page, for `dp digest` and inside the digests themselves, so that all say the same. Pure. */

import { nameInLine } from "./commitWords.js";
import { PERMISSION_INFO } from "./permissions.js";
import type { DigestChange, DigestLevel, DigestRow, DigestState, DigestSummary, GoneDigest, UnknownFiles } from "./types.js";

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
/** Of a part whose code paths, or some of them, lead to nothing. */
export const noFileAt = (paths: readonly string[]): string =>
  `dp finds no file at ${paths.length === 1 ? "its code path" : "these of its code paths:"} ${paths.slice(0, 3).map(nameInLine).join(", ")}${paths.length > 3 ? ` and ${count(paths.length - 3)} more` : ""}.`;
export const NOT_REACHED = "dp did not get to all of its files in time. Look again, and it goes on from there.";
/** Of a container, about the parts inside. */
export const INSIDE_NOT_CHECKED = "dp did not check all of the parts inside.";
export const TEXT_NOT_MASKED = "dp could not mask the secrets in it, so its text is not shown.";

/** The digest is there, and the file that a person reads is not as dp writes it. `file`: its name in the folder of the digests. */
export function textProblem(place: "missing" | "link" | "changed" | "other", file: string): string {
  if (place === "missing") return `${file}, the file to read it in, is missing. Build it again.`;
  if (place === "other") return `dp did not write ${file}, the file to read it in, so it leaves that as it is. Move it away, then build again.`;
  return `Somebody changed ${file}, the file to read it in, since dp wrote it. Build it again, and dp writes the file anew.`;
}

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
    { n: c.added, one: "is new in this part", many: "are new in this part" },
    { n: c.moved, one: "belongs to another part now", many: "belong to another part now" },
    { n: c.left, one: "is not part of its code any more", many: "are not part of its code any more" },
    { n: c.gone, one: "is gone", many: "are gone" },
  ].filter((k) => k.n);
  const files = kinds.map(({ n, one, many }, i) => `${i ? count(n) : counted(n, "file")} ${n === 1 ? one : many}`);
  const all = kinds.reduce((sum, { n }) => sum + n, 0);
  const named = c.paths.length ? `: ${c.paths.map(nameInLine).join(", ")}${all > c.paths.length ? ` and ${count(all - c.paths.length)} more` : ""}` : "";
  return [
    ...(files.length ? [`${c.counted ? "" : "At least "}${joined(files)}${named}.`] : []),
    ...(c.unnamed ? ["Files that it does not name are new, or changed."] : []),
    ...(c.others ? ["The number of other files beside its code changed: docs, data, tests, or types dp does not read."] : []),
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
/** After it, in a block with a summary. */
export const HEAD_WITH_SUMMARY = "A summary here is no such note: an LLM wrote it.";
/** After it, for the draft of a model: digests are of the main model and the code folder. */
export const OF_MAIN = "It is of the main model.";
export const CITE_A_LINE = 'Cite a line that starts with an ID by that ID, kind "fact".';
export const MORE_LINES = (n: number): string => `${counted(n, "more line")} of this digest ${n === 1 ? "is" : "are"} not here`;

// ------------------------------------------------------------------ a summary written by BMO

/** What dp can say of a summary in the project's files: they come with a clone, so it never says more than that. */
export const acceptedWords = (by: string | null, at: string): string => `The project's files say ${by === null ? "somebody" : nameInLine(by)} accepted this on ${at}`;
/** Above an accepted summary in a prompt, before `acceptedWords`. */
export const BY_AN_LLM = "An LLM wrote this summary.";
/** In the file itself. */
export const SUMMARY_NOTE = "An LLM wrote it, and a person accepted it.";
export const SUMMARY_NOT_PLAIN = "The summary cannot be kept: it is empty, too long, or holds more than plain text.";
/** `file`: its name in the folder of the digests. */
export const summaryInTheWay = (file: string): string => `${FOLDER}${file} is there, and dp did not write it, or somebody changed it. So dp left it as it is. Move it away, then accept again.`;
/** Names of files, the first of them. */
const FILES_NAMED = 10;
const filesText = (files: readonly string[]): string => (files.length > FILES_NAMED ? `${files.slice(0, FILES_NAMED).join(", ")} and ${count(files.length - FILES_NAMED)} more` : joined(files));
/** Accepted summaries that dp does not show: their files are named, and never what they say. `closed`: dp wrote them; else dp leaves them. */
export function hiddenSummaries(closed: boolean, files: readonly string[]): string {
  const [one, named] = [files.length === 1, filesText(files.map((f) => `${FOLDER}${nameInLine(f)}`))];
  return closed
    ? `${one ? "The accepted summary names" : "The accepted summaries name"} a path that dp may not open any more, so dp neither shows nor sends ${one ? "it" : "them"}: ${named}. Remove ${one ? "it" : "them"}, or accept ${one ? "a new one" : "new ones"}.`
    : `dp cannot read ${one ? "this file as a summary" : "these files as summaries"} that it wrote, because dp did not write ${one ? "it" : "them"} or somebody changed ${one ? "it" : "them"}: ${named}. dp leaves ${one ? "it" : "them"} there and does not show ${one ? "it" : "them"}.`;
}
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
      none: `"${nameInLine(name)}" has no digest yet. Build it first`,
      changed: `The digest of "${nameInLine(name)}" is out of date. Build it again first`,
      closed: `The digest of "${nameInLine(name)}" names a path that dp may not open any more. Build it again first`,
      unreadable: `dp cannot read the digest of "${nameInLine(name)}". Build it again first`,
      "not-here": `The digest of "${nameInLine(name)}" was not built on this computer. Build it again first`,
      "not-checked": `dp did not check whether the digest of "${nameInLine(name)}" is up to date. Look at the digests first, then ask again`,
    }[state]
  }: ${SUMMARY_FROM}.`;
/** After such a refusal on the command line, where no button is beside it. */
export const DIGEST_COMMANDS = "dp digest build builds digests, and dp digest status says where they stand.";
/** Of the reply to a prompt that dp has nothing of any more. */
export const REPLY_NOT_CHECKED =
  "dp cannot check this answer: the digest is not as it was when the prompt was written, and dp has not kept what the prompt was made of. The answer is still where it was written: read it there, or ask for a new one.";
export const PROMPT_HOLDS_CLOSED = "The prompt that this answers holds a file that dp may not open any more, so dp does not read the answer. Ask for a new one.";
export const SUMMARY_OF_MAIN = "A digest is of the main model, and so is its summary: show the main model, then ask.";
export const NO_DIGEST_TO_READ = "dp has read no digest for this request, so there is nothing to summarise. Ask again.";
export const NO_SUMMARY_AS_IS = "A summary can end in files of the project that everybody has, so no value can be sent as it is. Leave them masked.";

/** It stands in BMO's sheet also when the person has decided by then. */
export const SUMMARY_KEPT = "dp kept this summary on this computer. It goes into a file of the project only when a person accepts it.";

/** Why a summary that BMO wrote was not kept. The person still sees it. */
export const SUMMARY_EMPTY = "Nothing of the answer could be shown, so there is no summary to keep.";
export const summaryTooLong = (chars: number, max: number): string => `The summary has ${count(chars)} characters, and dp keeps at most ${count(max)}. Ask again.`;
export const SUMMARY_SECRET = "The summary holds what looks like a secret value, so it was not kept.";
export const SUMMARY_NAMES_CLOSED = "The summary names a path that dp may not open, so it was not kept.";
export const SUMMARY_MOVED_ON =
  "This summary is about the digest as it was when BMO was asked. That digest is another one now, or it names a path that dp may not open any more, so the summary was not kept. Ask again.";
export const SUMMARY_SAME = "The project has this very summary already, so there is nothing to accept.";
export const SUMMARY_READ_ONLY = "This server is read-only, so the summary was not kept.";
/** `why`: the refusal of a permission, whose key says nothing to a person: it is named by what it lets them do, as on the page. Any other sentence stays as it is. */
export function summaryNotYours(why: string): string {
  const missing = PERMISSION_INFO.find((p) => why.startsWith(`You need \`${p.name}\` here`));
  return `The summary was not kept. ${missing ? `That needs the permission “${missing.text.replace(/\.$/, "")}”.` : why}`;
}

/** What a person is told who accepts or discards. */
export const SUMMARY_OTHER = "This is not the summary that is there now: it was written again, accepted or discarded meanwhile. Look at it again.";
export const SUMMARY_NONE = "This part has no summary.";
export const SUMMARY_CLOSED = "The digest of this part cannot be shown now, so its summary can be neither accepted nor discarded. Build the digest again.";
export const SUMMARY_DO = 'Send "do": "accept" or "discard", with the "hash" of the summary you saw.';

// ------------------------------------------------------------------ summaries on the command line (`dp digest`)

/** Where the summary of a part stands, on its line in the list. */
export const summaryStands = (s: DigestSummary): string =>
  `${s.state === "proposed" ? "A summary waits for you" : `Summary: ${acceptedWords(s.by ?? null, s.at ?? "?")}`}${s.outOfDate ? ` (${STATE_LABEL.changed})` : ""}.`;

export const removeWith = (id: string): string => `To remove it: dp digest discard ${nameInLine(id)}`;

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
/** The same where the digest was not built again yet. */
export const SUMMARY_OLD_CODE = "It is out of date, as its digest is: the code changed since.";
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

/** How many endings of files are named at once. */
const ENDINGS_NAMED = 5;
/** "3 files of types dp does not read (.vue)". */
export function unknownText(u: UnknownFiles): string {
  const named = u.endings.slice(0, ENDINGS_NAMED);
  const more = named.reduce((n, [, files]) => n + files, 0) < u.files;
  return `${counted(u.files, "file")} of ${u.files === 1 ? "a type" : "types"} dp does not read${named.length ? ` (${named.map(([ending]) => ending).join(", ")}${more ? " and others" : ""})` : ""}`;
}

/** "3 docs, 1 data file, 12 tests or samples and 3 files of types dp does not read (.vue)"; "" when there are none. */
export function othersText(o: { docs: number; data: number; late: number; unknown?: UnknownFiles }): string {
  return joined([
    ...(o.docs ? [counted(o.docs, "doc")] : []),
    ...(o.data ? [counted(o.data, "data file")] : []),
    ...(o.late ? [`${count(o.late)} ${o.late === 1 ? "test or sample" : "tests or samples"}`] : []),
    ...(o.unknown ? [unknownText(o.unknown)] : []),
  ]);
}
