/**
 * The message of a commit dp makes (DRF-07). The same input gives the same bytes. Pure: it reads no file and starts no program.
 *
 *   arch(<project>): <title>
 *
 *   Why: <text>
 *
 *   Changes: N added, N changed, N removed
 *   + <kind> <name>
 *   ~ <kind> <name>
 *   - <kind> <name>
 *   Also: layout, 2 drafts, 3 comments
 *
 *   Draft: <id>
 *   Applied-by: <person>
 *
 * - Everything a person or a file can say is put on one line first, so no name and no title can end a line of the message. The why
 *   keeps its lines: each after the first starts with two spaces, and an empty one is dropped, so none of them can look like a line
 *   that dp writes.
 * - The last paragraph is dp's alone: git reads it as the trailers of the commit. It is not there when dp knows neither a draft nor a
 *   person, and then git looks at the paragraph before it. Git takes that for trailers when every line has the form of one, so with no
 *   change to list it says so in a line that has not: `(nothing in the model itself)`, or that the model before could not be read.
 */

import type { ChangeSet, CommitText, ObjectChange } from "../shared/types.js";
import { ONE_LINE_BAD } from "./util.js";

/** The longest first line, in characters. */
export const SUBJECT_MAX = 72;
/** The most of the project's name in it, so that there is room for a title. */
const PROJECT_MAX = 40;
/** The most of a why, and of the name of one changed thing: the message goes to git as one argument, which systems limit. */
export const WHY_MAX = 5000;
const NAME_MAX = 200;
/** How many changes are listed. */
export const CHANGES_MAX = 50;

const BAD = new RegExp(ONE_LINE_BAD.source, "g");
/** A text on one line: no control, direction or line-break character, and each run of white space is one space. */
export const oneLine = (text: string): string => text.replace(BAD, " ").replace(/\s+/g, " ").trim();

/** At most `max` characters (whole ones: a pair of UTF-16 units is one), the last of them "…" when something was cut. */
function cut(text: string, max: number): string {
  const all = [...text];
  return all.length > max
    ? `${all
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`
    : text;
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

// ------------------------------------------------------------------ what changed

/** A changed thing in plain words: its kind, then its name. */
function wordsOf(c: ObjectChange): string {
  const name = cut(oneLine(c.name) || "(no name)", NAME_MAX);
  switch (c.type) {
    case "element":
      return `${c.kind === "softwareSystem" ? "system" : c.kind} ${name}`;
    case "relationship":
      return `connection ${name}`;
    case "flow":
      return `flow ${name}`;
    case "decision":
      return `decision ${name}`;
    case "sticky":
      return name.replace(/^Sticky note/, "note");
    case "setting":
    case "acknowledgement":
    case "mark":
      // Their names say the kind already: `Tag group "Teams"`.
      return name.slice(0, 1).toLowerCase() + name.slice(1);
    default: {
      const other: never = c.type;
      return other;
    }
  }
}

const SIGNS = { added: "+", changed: "~", removed: "-" } as const satisfies Record<ObjectChange["change"], string>;
const ORDER = "+~-";
const byUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const allOf = (cs: ChangeSet): ObjectChange[] => [...cs.elements, ...cs.relationships, ...cs.flows, ...cs.decisions, ...cs.settings, ...cs.stickies, ...cs.acks, ...cs.marks];

function changeLines(cs: ChangeSet): string[] {
  const rows = allOf(cs).map((c) => ({ words: wordsOf(c), sign: SIGNS[c.change] }));
  rows.sort((a, b) => byUnit(a.words, b.words) || ORDER.indexOf(a.sign) - ORDER.indexOf(b.sign));
  const lines = rows.slice(0, CHANGES_MAX).map((r) => `${r.sign} ${r.words}`);
  return rows.length > CHANGES_MAX ? [...lines, `... and ${rows.length - CHANGES_MAX} more`] : lines;
}

// ------------------------------------------------------------------ what else is in the commit

/** What a commit holds beside changes of the model, in the order it is said: how it is called alone, and the words for so many. */
const ALSO = {
  layout: ["layout", () => "layout"],
  drafts: ["drafts", (n: number) => plural(n, "draft")],
  comments: ["comments", (n: number) => plural(n, "comment")],
  checklist: ["the checklist", (n: number) => plural(n, "checklist item")],
  reference: ["reference notes", (n: number) => plural(n, "reference note")],
  attachments: ["attachments", (n: number) => plural(n, "attachment")],
  import: ["import records", () => "import records"],
  roles: ["roles", () => "roles"],
  other: ["other files", (n: number) => plural(n, "other file")],
} as const satisfies Record<string, readonly [string, (n: number) => string]>;
export type AlsoKind = keyof typeof ALSO;
/** How many of each. */
export type AlsoCounts = Partial<Record<AlsoKind, number>>;

const alsoKinds = (also: AlsoCounts): AlsoKind[] => (Object.keys(ALSO) as AlsoKind[]).filter((k) => (also[k] ?? 0) > 0); // the keys of ALSO are its type

/** Files that hold no change of the model, by where they are in the model folder. Several files of one draft are one draft. */
export function alsoIn(paths: Iterable<string>, layout: number, rolesListed: boolean): AlsoCounts {
  const found = new Map<AlsoKind, Set<string>>();
  const add = (kind: AlsoKind, what: string): void => void found.set(kind, (found.get(kind) ?? new Set()).add(what));
  const FOLDERS: Readonly<Record<string, AlsoKind>> = { drafts: "drafts", comments: "comments", checklist: "checklist", reference: "reference", attachments: "attachments", import: "import" };
  for (const p of paths) {
    const [first = "", second = ""] = p.split("/");
    if (p === "workspace.json" || p === "designperspectives.json" || (first === "decisions" && second !== "")) continue; // the model: its changes are listed
    if (p === "roles.json") {
      if (!rolesListed) add("roles", p);
      continue;
    }
    // The single file of an earlier dp counts with the folder that took its place.
    const kind = second ? (Object.hasOwn(FOLDERS, first) ? FOLDERS[first] : undefined) : p === "comments.json" ? "comments" : p === "checklist.json" ? "checklist" : undefined;
    add(kind ?? "other", kind === "drafts" ? second : p);
  }
  return { ...(layout > 0 ? { layout: 1 } : {}), ...Object.fromEntries([...found].map(([k, v]) => [k, v.size])) };
}

// ------------------------------------------------------------------ the message

/** The fixed part of the first line. */
export const messagePrefix = (project: string): string => `arch(${cut(oneLine(project) || "project", PROJECT_MAX)}): `;

/** The person, as dp names them in the last paragraph. */
export interface Trailers {
  draft?: string;
  by?: { how: "Applied-by" | "Committed-by"; name: string };
}

function changesIn(cs: ChangeSet | null): string[] {
  if (cs === null) return ["Changes: not known", "(dP could not read the model in the commit before)"];
  const { added, changed, removed } = cs.summary;
  const lines = changeLines(cs);
  return [`Changes: ${added} added, ${changed} changed, ${removed} removed`, ...(lines.length ? lines : ["(nothing in the model itself)"])];
}

/** Everything after the title and the why. `cs` null: the model in the commit before cannot be read. */
export function messageRest(cs: ChangeSet | null, also: AlsoCounts, trailers: Trailers): string {
  const words = alsoKinds(also).map((k) => ALSO[k][1](also[k] ?? 0));
  const changes = [...changesIn(cs), ...(words.length ? [`Also: ${words.join(", ")}`] : [])];
  const by = trailers.by && oneLine(trailers.by.name);
  const last = [...(trailers.draft ? [`Draft: ${oneLine(trailers.draft)}`] : []), ...(trailers.by && by ? [`${trailers.by.how}: ${by}`] : [])];
  return [changes.join("\n"), ...(last.length ? [last.join("\n")] : [])].join("\n\n");
}

function whyParagraph(why: string): string | null {
  const lines = cut(why, WHY_MAX)
    .split(/\r\n|\r|\n/)
    .map(oneLine)
    .filter(Boolean);
  return lines.length ? `Why: ${lines.join("\n  ")}` : null;
}

/** The first line. */
export const messageSubject = (prefix: string, title: string): string => cut(`${prefix}${oneLine(title)}`, SUBJECT_MAX);

/** The whole message. */
export const commitMessage = (prefix: string, text: CommitText, rest: string): string =>
  `${[messageSubject(prefix, text.title), whyParagraph(text.why), rest].filter((p) => p !== null).join("\n\n")}\n`;

/** What a person is offered as the text of a commit. `cs` null: the model in the commit before cannot be read. */
export function suggestedText(cs: ChangeSet | null, also: AlsoCounts): CommitText {
  if (cs === null) return { title: "repair the model files", why: "" };
  const all = allOf(cs);
  const [only] = all;
  if (only && all.length === 1) return { title: `${{ added: "add", changed: "change", removed: "remove" }[only.change]} ${wordsOf(only)}`, why: "" };
  if (only) {
    const { summary } = cs;
    return { title: (["added", "changed", "removed"] as const).flatMap((k) => (summary[k] ? [`${summary[k]} ${k}`] : [])).join(", "), why: "" };
  }
  const names: string[] = alsoKinds(also)
    .map((k) => ALSO[k][0])
    .sort(byUnit);
  const last = names.pop();
  return { title: `update ${last === undefined ? "the model files" : names.length ? `${names.join(", ")} and ${last}` : last}`, why: "" };
}
