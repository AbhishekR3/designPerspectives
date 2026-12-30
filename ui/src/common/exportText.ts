/**
 * "Export the project as a page…" (PRO-18): what a person can choose, the words of the report, and the command that makes the same as a
 * folder. Pure. The names are those of the command (`EXPORT_WITH`, `EXPORT_WITHOUT`); a new one does not compile until it has its words here.
 */

import {
  EXPORT_NOT_YET,
  EXPORT_WITH,
  EXPORT_WITHOUT,
  type AppState,
  type ExportAsk,
  type ExportConcern,
  type ExportCounts,
  type ExportFacts,
  type ExportLeftOut,
  type ExportMade,
  type ExportSecret,
  type ExportWithName,
  type ExportWithoutName,
  type RoleDef,
} from "../../../src/shared/types.js";
import type { ExportKnown } from "./exportFields.js";
import { plural } from "./plural.js";

/** What a person chose. Kept while the page is open, also when they come back from the report or from a text of it. */
export interface ExportChoices {
  /** "main" or "ref:<git ref>". */
  version: string;
  /** The name of a git version that is being typed in place of `version`; null: one of the list is chosen. */
  typed: string | null;
  /** The ID of the role it is for; "" for none. */
  role: string;
  with: readonly ExportWithName[];
  without: readonly ExportWithoutName[];
  /** YYYY-MM-DD, or "" for none. */
  date: string;
}

/** The texts that were ticked as no secret: their marks by the names of their fields. A tick counts for as long as the text is the same. */
export type ExportTicks = Readonly<Record<string, string>>;
export const isTicked = (ticks: ExportTicks, { field, mark }: Pick<ExportSecret, "field" | "mark">): boolean => Object.hasOwn(ticks, field) && ticks[field] === mark;
/** The ticks with this one set or taken away. */
export function withTick(ticks: ExportTicks, { field, mark }: Pick<ExportSecret, "field" | "mark">, on: boolean): ExportTicks {
  const rest = Object.fromEntries(Object.entries(ticks).filter(([f]) => f !== field));
  return on ? { ...rest, [field]: mark } : rest;
}

/** What stays of the dialog when it is closed, until the page is reloaded or the person signs out: whoever opens it again goes on from there. */
export interface KeptExport {
  choices: ExportChoices;
  /** The person set the day themselves. */
  ownDay: boolean;
  ticks: ExportTicks;
  /**
   * The report that a person left to look at the text in its `row`. `changes`: how many changes the page had made when it asked for the report
   * (`changesSoFar`); with none since, the report is shown again as it was. `file`: what they downloaded already, because dp gives it only once.
   * Null: the dialog was closed.
   */
  report: { made: ExportMade; known: ExportKnown; changes: number; row: number; file: Blob | null } | null;
}

/** The day that a version starts with: today for the main model as it is now. A git version shows the day of its commit, for which the field stays empty. */
export const firstDay = (version: string, today: string): string => (version === "main" ? today : "");

/** Nothing added and nothing left out, as the command has it. A git version that is on screen is the one to start with. */
export function firstChoices(shown: string, today = ""): ExportChoices {
  const version = shown.startsWith("ref:") ? shown : "main";
  return { version, typed: null, role: "", with: [], without: [], date: firstDay(version, today) };
}

export const versionOf = (c: ExportChoices): string => (c.typed === null ? c.version : `ref:${c.typed.trim()}`);

/** `list` with `name` in it or not, in the order of `all`. */
export const chosen = <T extends string>(all: readonly T[], list: readonly T[], name: T, on: boolean): T[] => all.filter((n) => (n === name ? on : list.includes(n)));

/** What the server is asked for. Only what is not as it is anyway. */
export const askOf = (c: ExportChoices, roleAsked: boolean): ExportAsk => ({
  version: versionOf(c),
  ...(roleAsked && c.role ? { role: c.role } : {}),
  ...(c.with.length ? { with: [...c.with] } : {}),
  ...(c.without.length ? { without: [...c.without] } : {}),
  ...(c.date ? { date: c.date } : {}),
});

/** What is still missing, and in which field. */
export function missingIn(c: ExportChoices, roleAsked: boolean): { field: "typed" | "role"; text: string } | null {
  if (c.typed !== null && !c.typed.trim()) return { field: "typed", text: "Write a branch, a tag or a commit." };
  if (roleAsked && !c.role) return { field: "role", text: "Choose the role that this export is for." };
  return null;
}

/** A role has to be named as soon as one of them cannot see everything. */
export const needsRole = (roles: readonly Pick<RoleDef, "cannotSee">[]): boolean => roles.some((r) => !!r.cannotSee?.length);
/** The server wants a role, or another one: it says so in words only. A git version can need one where the roles of now do not. */
export const asksForRole = (sentence: string): boolean => /\bChoose the role\b|\bno such role\b/.test(sentence);

/** Said while a draft is on screen, whatever is chosen. */
export function draftNote(state: Pick<AppState, "model" | "drafts">): string | null {
  if (!state.model.ref.startsWith("draft:")) return null;
  const title = state.drafts.find((d) => `draft:${d.id}` === state.model.ref)?.title;
  return `${title ? `The draft “${title}” is on screen.` : "A draft is on screen."} A draft is a proposal and is never exported, so its changes are not in the page.`;
}

// ---- the choices in words

/** What can be put in, by the name of `with`. */
export const WITH_WORDS: Readonly<Record<ExportWithName, { label: string; about: string }>> = {
  attachments: { label: "The attached files themselves", about: "Without this the page lists them by name only." },
  code: { label: "Code files", about: "From the code folder." },
  checklist: { label: "The checklist", about: "With its design reviews." },
  "import-review": { label: "The review of the code import", about: "What was accepted, and by whom." },
  "bmo-runs": { label: "What BMO was asked", about: "And what it answered." },
  metrics: { label: "The Metrics page", about: "The figures of the model, worked out from its relationships." },
};
/** What an export can hold now. */
export const CAN_ADD: readonly ExportWithName[] = EXPORT_WITH.filter((n) => !EXPORT_NOT_YET.includes(n));

/** What can be left out, by the name of `without`. `offer`: the button beside a concern of the report. */
export const WITHOUT_WORDS: Readonly<Record<ExportWithoutName, { label: string; offer: string }>> = {
  notes: { label: "Notes and sticky notes", offer: "Leave all notes out" },
  decisions: { label: "Decisions", offer: "Leave all decisions out" },
  comments: { label: "Comments", offer: "Leave all comments out" },
  costs: { label: "Costs", offer: "Leave the costs out" },
  links: { label: "Links", offer: "Leave the links out" },
  owners: { label: "Owners", offer: "Leave the owners out" },
  addresses: { label: "Addresses that systems run at", offer: "Leave the addresses out" },
  "local-paths": { label: "Folders of files on somebody’s computer (the file names stay)", offer: "Keep only the file names" },
  library: { label: "Reference notes", offer: "Leave the reference notes out" },
  keycode: { label: "Key code", offer: "Leave the key code out" },
  findings: { label: "Findings and acknowledgements", offer: "Leave all findings out" },
  contracts: { label: "Contracts", offer: "Leave the contracts out" },
};

/** A choice that the report offers: back to the first step with it set. */
export type ExportChange = { leaveOut: ExportWithoutName } | { putIn: ExportWithName } | { takeOut: ExportWithName };

export function changed(c: ExportChoices, to: ExportChange): ExportChoices {
  if ("leaveOut" in to) return { ...c, without: chosen(EXPORT_WITHOUT, c.without, to.leaveOut, true) };
  if ("putIn" in to) return { ...c, with: chosen(EXPORT_WITH, c.with, to.putIn, true) };
  return { ...c, with: chosen(EXPORT_WITH, c.with, to.takeOut, false) };
}
/** Said in the first step, where the choice is set now. */
export function changeText(to: ExportChange): string {
  const what =
    "leaveOut" in to
      ? `“${WITHOUT_WORDS[to.leaveOut].label}” is ticked under Leave out`
      : "putIn" in to
        ? `“${WITH_WORDS[to.putIn].label}” is ticked under Put in as well`
        : `“${WITH_WORDS[to.takeOut].label}” is not ticked any more`;
  return `${what}. Make the page again to see what is in it then.`;
}

// ---- the report in words

/** The heading of the attached files in the report (`src/export/exportReport.ts`). */
const ATTACHED_FILES = "Attached files";

/** What there is to say about one kind of thing that may not be meant to leave, and the choice that leaves it out, where there is one. */
export function wayOut(c: ExportConcern, choices: Pick<ExportChoices, "with" | "without">): { offer: { label: string; change: ExportChange } | null; text: string } {
  const said = (offer: { label: string; change: ExportChange } | null, ...text: (string | null)[]) => ({ offer, text: [c.about, ...text].filter(Boolean).join(" ") });
  if (c.heading === ATTACHED_FILES) return said(choices.with.includes("attachments") ? { label: "Leave the files themselves out", change: { takeOut: "attachments" } } : null);
  if (c.leaveOut === null) return said(null, "No choice leaves them out. Change the model if they should not leave.");
  if (choices.without.includes(c.leaveOut)) return said(null, "You left them out, and these stay. Change the model if they should not leave.");
  const label = WITHOUT_WORDS[c.leaveOut].offer;
  // "It does not change …": it is the choice.
  return said({ label, change: { leaveOut: c.leaveOut } }, c.stays && c.stays.replace(/^It /, `“${label}” `));
}

const lowerFirst = (s: string): string => s.slice(0, 1).toLowerCase() + s.slice(1);

/** The kinds of things that may not be meant to leave and that this export has none of, in one sentence. */
export function noneOf(concerns: readonly ExportConcern[]): string | null {
  const none = concerns.filter((c) => c.count === 0).map((c) => lowerFirst(c.heading));
  return none.length ? `None in it: ${none.join(", ")}.` : null;
}
export const moreText = (c: ExportConcern): string | null => (c.count > c.examples.length ? `and ${c.count - c.examples.length} more` : null);

/** Which version it is, as one sentence. */
export function versionText({ version, commit, date }: Pick<ExportFacts, "version" | "commit" | "date">): string {
  const what = version === "main" ? "The main model" : `The git version “${version.replace(/^ref:/, "")}”${commit ? ` (commit ${commit.slice(0, 7)})` : ""}`;
  return `${what}.${date ? ` The page shows the day ${date}.` : ""}`;
}

function attachedText({ attachments, attachedFiles: f }: ExportCounts): string | null {
  if (!attachments) return null;
  if (!f) return `${plural(attachments, "attached file")}, by name only`;
  const others = [f.missing && `${f.missing} missing`, f.changed && `${f.changed} changed since`, f.local && `${f.local} on somebody’s computer`].filter(Boolean);
  return `${plural(attachments, "attached file")}, ${f.held === attachments ? "all" : f.held || "none"} of them in the page${others.length ? ` (not in it: ${others.join(", ")})` : ""}`;
}

/** What is in the page, by numbers. What there is none of is left out. */
export function countLines(c: ExportCounts): string[] {
  const decisions = c.decisions.reduce((n, d) => n + d.count, 0);
  return [
    c.elements.map((e) => `${e.count} ${e.label}`).join(", "),
    [plural(c.relationships, "relationship"), plural(c.diagrams, "diagram"), c.flows && plural(c.flows, "flow")].filter(Boolean).join(", "),
    decisions && `${plural(decisions, "decision")}: ${c.decisions.map((d) => `${d.count} ${d.status}`).join(", ")}`,
    c.notes && plural(c.notes, "note"),
    c.commentThreads && `${plural(c.commentThreads, "comment")}${c.commentReplies ? ` with ${plural(c.commentReplies, "reply", "replies")}` : ""}`,
    c.referenceNotes && plural(c.referenceNotes, "reference note"),
    attachedText(c),
    c.checklistItems !== null && plural(c.checklistItems, "item of the checklist", "items of the checklist"),
    c.designReviews?.reviews && `${plural(c.designReviews.reviews, "design review")} with ${plural(c.designReviews.rows, "row")}`,
    c.measuredElements !== null && `the Metrics page, with figures for ${plural(c.measuredElements, "part")}`,
  ].filter((line): line is string => !!line);
}

/** What the page does not hold without a choice: each with the choice that puts it in, where there is one. */
export const notInIt = (left: ExportLeftOut): { what: string; add: ExportWithName | null }[] => [
  ...left.byDefault.map(({ what, add, notYet }) => ({ what, add: notYet ? null : add })),
  ...left.never.map((what) => ({ what, add: null })),
];

/** What every text that may be a secret was flagged for, when it is the same for all: said once then. Else null, and each has its own. */
export function sameReason(refused: readonly Pick<ExportSecret, "reason">[]): string | null {
  const [first] = refused;
  return first && refused.every((r) => r.reason === first.reason) ? first.reason : null;
}
/** What has to be done before the download, or null. `ticked`: how many of `all` are. */
export function openTicks(all: number, ticked: number): string | null {
  const open = all - ticked;
  if (open <= 0) return null;
  if (all === 1) return "Tick the text above that may be a secret, or change it in the model and make the page again.";
  const which = `${open === all ? `None of the ${all}` : `${open} of the ${all}`} texts above that may be secrets`;
  if (open === all) return `${which} is ticked. Tick each of them, or change them in the model and make the page again.`;
  return `${which} ${open === 1 ? "is not ticked. Tick it, or change it" : "are not ticked. Tick them, or change them"} in the model and make the page again.`;
}

// ---- the same as a folder: the command

/** What a shell takes as it stands. */
const PLAIN = /^[A-Za-z0-9_@+:,./-]+$/;
/** Control and format characters: some end a line, and some act on the terminal that a text is pasted into. */
const ACTS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/**
 * One word of a command, for the shells of a terminal on macOS and Linux (bash, zsh and fish): as it is, or between single quotes, where nothing has a
 * meaning. The quote itself and the backslash stand outside of them, because fish reads a backslash before a quote as one character also inside.
 * Text from a repository can hold characters that act on a terminal when they are pasted, so these are written by their numbers. Only bash and zsh
 * read that form; fish refuses the whole command. In it `!` is a number too: at a prompt bash looks for the end of the quotes as if they were
 * plain ones, and `!` stands for an earlier command outside of them.
 */
export function shellQuote(word: string): string {
  if (PLAIN.test(word)) return word;
  if (!ACTS.test(word)) return `'${word.replace(/['\\]/g, "'\\$&'")}'`;
  const byNumber = (c: string): string => [...new TextEncoder().encode(c)].map((b) => `\\${b.toString(8).padStart(3, "0")}`).join("");
  return `$'${[...word].map((c) => (c === "!" || ACTS.test(c) ? byNumber(c) : c === "'" || c === "\\" ? `\\${c}` : c)).join("")}'`;
}

/** What stands in the command for what a person has to fill in. */
export const FOLDER = "FOLDER";
export const ROLE = "ROLE";

/** `dp export html` for the same choices, as a folder. `allowed`: the fields that were ticked as no secret. It writes nothing before it is told to, and says itself how. */
export function folderCommand(root: string, c: ExportChoices, roleAsked: boolean, allowed: readonly string[] = []): string {
  const version = versionOf(c);
  return [
    "dp export html",
    shellQuote(root),
    `--out ${FOLDER}`,
    ...(version === "main" ? [] : [`--model ${shellQuote(version)}`]),
    ...(roleAsked ? [`--as ${c.role ? shellQuote(c.role) : ROLE}`] : []),
    ...(c.with.length ? [`--with ${c.with.join(",")}`] : []),
    ...(c.without.length ? [`--without ${c.without.join(",")}`] : []),
    ...(c.date ? [`--date ${shellQuote(c.date)}`] : []),
    ...allowed.map((field) => `--allow-secret-looking ${shellQuote(field)}`),
  ].join(" ");
}
