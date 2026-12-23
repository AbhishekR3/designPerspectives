/**
 * The standing questions of the interview (COD-17): what no scan can find, asked in the same words for every project. The floor
 * adds them where the scan found little (`FLOOR`), and the ones marked `always` are asked in any case. Each has a condition, so a
 * script is not asked about gateways and a container without folders is not asked about layers. The order matters: the floor takes
 * the first ones that hold, so each question is placed where some project reaches it (a test tries every state). The page shows
 * them in another order (`shownRank`): what makes things first, then the lines between them.
 *
 * Every question leads to something in the draft: `becomes` says what, and fromInterview.ts builds from it. The keys are part of
 * the format of `architecture/import/interview.json`. Data and small pure helpers only.
 *
 * Checked for a one-file script that only developers use, with no port, manifest, build file or folder:
 * - C1: who the developers are, outside, company, support, inbound, files = 6;
 * - C2: "What is it?" (c2:root), stores, schedule, uploads, tools, readers = 6;
 * - C3: missing, start, reads, rules, background, framework = 6.
 */

import type { ImportObjectType, InterviewLevel, InterviewOption, InterviewValue } from "../shared/types.js";
import type { ChoiceSpec, ColumnSpec, FieldSpec } from "./interviewFamilies.js";

/** Standing questions are added until a level has this many cards of steps 2 and 3. */
export const FLOOR = 6;

/**
 * What must hold for a question to make sense. The plan (interview.ts) works each out twice: from the scan, main and step 1, as if
 * nothing were answered in the section itself, which is all the floor goes by, so an answer never takes a question away; and with
 * the answers, for the questions asked in any case, so a part a person typed counts at once.
 */
export type Need =
  /** A sign of a web part: a published port, a webhook route, a k8s workload, a serverless function, or Customers ticked. */
  | "web"
  /** Two or more containers that do something, so no databases and queues: candidates not ignored, and containers of the own system on main. */
  | "containers"
  /** The section's container has two or more component folders. */
  | "folders"
  /** It has none, and two or more source files a person can tick (`OptionSource` `files`). */
  | "loose-files"
  /** It has two or more source files, tests aside, in folders or not. */
  | "several-files"
  /** It has one part: a component folder not ignored, or a component on main. */
  | "part"
  /** It has two or more. */
  | "parts"
  /**
   * The section has two or more parts, and no line between two of them is on main, answered or offered by a card. The lines that the
   * question itself gave do not count: its words must not change under the answer.
   */
  | "unlinked"
  /** Step 1 names other repositories of the system. */
  | "other-repos"
  /** Main has a database, a cache, a queue or a storage in the own system. */
  | "store"
  /** Main has an outside system. */
  | "outside"
  /**
   * Somebody or something on main calls the section's container itself, and not one of its components yet: a person, a system or
   * another container. A caller that the answer to the question names still counts, so its own line does not take it away.
   */
  | "caller";

/** What makes a question needless: something else asked it, or the scan answered it. */
export type Met =
  /** Staff or admins ticked in step 1. */
  | "staff"
  /** A webhook card, or Other systems ticked in step 1. */
  | "callers"
  /** The scan found a sign-in service, one for email or text messages, a file storage. */
  | "identity-found"
  | "messages-found"
  | "storage-found"
  /** The level has a `c2:shared` card. */
  | "shared-card"
  /** A CronJob in a k8s file. */
  | "schedule-found"
  /** Step 1 says that this is the whole system. */
  | "whole-system"
  /** The section has a `c3:layers` card. */
  | "layers-card"
  /** The need `loose-files` holds, so `files` asks it. */
  | "loose-files"
  /** The container on main has key code, and two or more source files (in a single file, "where does it start" is still open). */
  | "key-code"
  /** The container is a linked copy from the shared catalog, which says what it is built with. */
  | "linked-copy";

/**
 * What the rows (or the one named thing) of an answer become.
 * - `objects`: an object per row, named by `name`; `line` says which way the line goes, from the object's side: `out` = own end to
 *   the new object, `in` = new object to the own end, `way` = the row's `way`. The own end is the own system (C1), the part picked
 *   in `by` (C2: no part, no line) or the section's container (C3). `about`: the description when the person gives none, as a store
 *   the scan finds gets one from its kind (`{kind}`: the label of the row's kind), so that nobody is asked what a database does.
 * - `lines`: a line per row, from `from` to `to`.
 * - `key-code`: added to the key code of the section's container; `technology`: added to its technology.
 * - `layer`: one component with every ticked folder; `files`: a component per ticked file.
 */
export type Becomes =
  | { kind: "objects"; type: ImportObjectType; external?: true; archType?: string; line?: "out" | "in" | "way"; label?: string; about?: string }
  | { kind: "lines"; label?: string }
  | { kind: "key-code" }
  | { kind: "technology" }
  | { kind: "layer" }
  | { kind: "files" };

export interface StandingQuestion {
  key: string;
  /** `{container}` is filled at C3. */
  question: string;
  why: string;
  /** Other words while `when` holds with the answers. `{repos}`: the repositories named in step 1. */
  instead?: { when: Need; question?: string; why?: string };
  /** Asked also above the floor: when its conditions hold, or, for a list, when all of these do, whatever its conditions. */
  always?: true | readonly Need[];
  /** All must hold. */
  needs?: readonly Need[];
  /** None may hold. */
  notWhen?: readonly Met[];
  choices: readonly ChoiceSpec[];
  becomes: Becomes;
}

// ---------------------------------------------------------------- shared parts

const ROWS = 50;
const name = (label: string): ColumnSpec => ({ key: "name", label, max: 200, required: true });
const what = (label: string, required = true): ColumnSpec => ({ key: "what", label, max: 200, ...(required ? { required: true as const } : {}) });
const ABOUT: ColumnSpec = { key: "about", label: "What it is or does", max: 500 };
const TECHNOLOGY: ColumnSpec = { key: "technology", label: "Technology", max: 200 };
const by = (label: string): ColumnSpec => ({ key: "by", label, max: 200, fill: "containers" });

const rows = (label: string, ...columns: ColumnSpec[]): FieldSpec => ({ key: "rows", label, kind: "rows", required: true, max: ROWS, columns });
const one = (label: string): FieldSpec => ({ key: "name", label, kind: "text", max: 200, required: true });
const folders = (label: string): FieldSpec => ({ key: "folders", label, kind: "ticks", fill: "open-folders", required: true });
const CODE: FieldSpec = { key: "code", label: "File, and the name in it", kind: "keyCode", max: 3, required: true };

const some = (label: string, field: FieldSpec, writes: ChoiceSpec["writes"] = ["object", "line"]): ChoiceSpec => ({ key: "some", label, writes, fields: [field] });
const none = (label: string): ChoiceSpec => ({ key: "none", label, writes: [] });

/** Stores a person names; the ID is the `archType`. */
export const STORE_KINDS: readonly InterviewOption[] = [
  { id: "database", label: "Database" },
  { id: "queue", label: "Queue" },
  { id: "cache", label: "Cache" },
  { id: "storage", label: "File storage" },
];
/** What people open; the ID is the `archType`. */
export const CLIENT_KINDS: readonly InterviewOption[] = [
  { id: "web", label: "Website" },
  { id: "mobile", label: "Mobile app" },
  { id: "box", label: "Something else" },
];
/** What a part reads or writes; the ID is the `archType` of a new container, and `system` makes an outside system. */
export const READ_KINDS: readonly InterviewOption[] = [
  { id: "storage", label: "File or folder" },
  { id: "database", label: "Database" },
  { id: "queue", label: "Queue" },
  { id: "system", label: "Another system" },
];
/** The label of the line to a store when a person gives none. */
export const STORE_LABELS: Readonly<Record<string, string>> = {
  database: "Reads from and writes to",
  cache: "Reads from and writes to",
  queue: "Sends messages through",
  storage: "Stores files in",
};
export const READ_WAYS: readonly InterviewOption[] = [
  { id: "in", label: "Reads it" },
  { id: "out", label: "Writes it" },
  { id: "both", label: "Reads and writes it" },
];
/** `reads`: the line always goes from the container to the thing; the way gives its label. */
export const READ_LABELS: Readonly<Record<string, string>> = { in: "Reads from", out: "Writes to", both: "Reads from and writes to" };
const SYSTEM_WAYS: readonly InterviewOption[] = [
  { id: "out", label: "To it" },
  { id: "in", label: "From it" },
  { id: "both", label: "Both ways" },
];
const WAY: ColumnSpec = { key: "way", label: "Direction", max: 10, required: true, options: SYSTEM_WAYS };
const FILE_WAYS: readonly InterviewOption[] = [
  { id: "in", label: "They send to it" },
  { id: "out", label: "They get from it" },
  { id: "both", label: "Both" },
];

// ---------------------------------------------------------------- C1

const C1: readonly StandingQuestion[] = [
  {
    key: "outside",
    always: true,
    question: "Which outside systems or services does it talk to that the code does not show?",
    why: "dp reads packages, and the addresses in settings and compose files, not the ones inside the code. Think of sign-in, maps, monitoring, analytics, a language model or a bank. Your own company's systems come next.",
    choices: [some("These", rows("Systems", name("System"), what("What passes between them"), WAY, ABOUT)), none("No others")],
    becomes: { kind: "objects", type: "system", external: true, line: "way" },
  },
  {
    key: "company",
    always: true,
    question: "Which systems of other teams in your company does it use or feed?",
    why: "They are easy to forget, because they are reached like any other address.",
    choices: [some("These", rows("Systems", name("System"), what("What passes between them"), WAY, ABOUT)), none("None")],
    becomes: { kind: "objects", type: "system", line: "way" },
  },
  {
    key: "support",
    always: true,
    notWhen: ["staff"],
    question: "Who keeps it running: an admin, a support team, someone on call?",
    why: "They use the system too, often through another door than its users.",
    choices: [some("These people", rows("People", name("Role"), what("What they do with it"), ABOUT)), none("Nobody in particular")],
    becomes: { kind: "objects", type: "person", line: "in" },
  },
  {
    key: "inbound",
    always: true,
    notWhen: ["callers"],
    question: "Does another system call it, start it or send it something?",
    why: "The code shows what it calls, not who calls it.",
    choices: [some("Yes, these", rows("Systems", name("System"), what("What it asks for or sends"), ABOUT)), none("No")],
    becomes: { kind: "objects", type: "system", external: true, line: "in" },
  },
  {
    key: "login",
    needs: ["web"],
    notWhen: ["identity-found"],
    question: "Who signs people in?",
    why: "dp found no sign-in service.",
    choices: [{ key: "self", label: "This system itself", writes: [] }, { key: "some", label: "Another service", writes: ["object", "line"], fields: [one("Service")] }, none("Nobody signs in")],
    becomes: { kind: "objects", type: "system", external: true, line: "out", label: "Signs users in with" },
  },
  {
    key: "messages",
    needs: ["web"],
    notWhen: ["messages-found"],
    question: "Does it send email, text messages or push messages to people?",
    why: "dp found no service for it.",
    choices: [{ key: "some", label: "Yes, through this service", writes: ["object", "line"], fields: [one("Service")] }, none("No")],
    becomes: { kind: "objects", type: "system", external: true, line: "out", label: "Sends messages through" },
  },
  {
    key: "files",
    question: "Does anyone send it files, or get files from it (a partner, an export, a spreadsheet)?",
    why: "Files that move by hand or at night do not show in the code as a connection.",
    choices: [some("Yes, these", rows("Who", name("System or company"), what("Which files"), { key: "way", label: "Direction", max: 10, required: true, options: FILE_WAYS }, ABOUT)), none("No")],
    becomes: { kind: "objects", type: "system", external: true, line: "way" },
  },
  {
    key: "manual",
    question: "Is there a step that a person does by hand, outside the code?",
    why: "An approval, a correction or an upload is part of how the system works.",
    choices: [some("Yes, these", rows("Steps", name("Who does it"), what("What they do"), ABOUT)), none("No")],
    becomes: { kind: "objects", type: "person", line: "in" },
  },
];

// ---------------------------------------------------------------- C2

const C2: readonly StandingQuestion[] = [
  {
    key: "stores",
    always: true,
    question: "Is there a database, a queue or a cache that the code does not show?",
    why: "dp sees only what a file of the project names.",
    choices: [
      some(
        "Yes, these",
        rows("Stores", name("Name"), { key: "kind", label: "Kind", max: 20, required: true, options: STORE_KINDS }, TECHNOLOGY, by("Used by"), what("What passes between them", false)),
      ),
      none("No"),
    ],
    becomes: { kind: "objects", type: "container", line: "out", about: "{kind}" },
  },
  {
    key: "calls",
    always: true,
    needs: ["containers"],
    question: "Which parts talk to each other, or to an outside system, that dp did not ask about?",
    instead: { when: "unlinked", question: "dp found no line between the parts. Which of them talk to each other, or to an outside system that dp did not ask about?" },
    why: "dp reads packages, and the addresses in settings and compose files, not the ones in Kubernetes files or inside the code. A queue does not show who takes the messages.",
    choices: [
      some("These", rows("Lines", { key: "from", label: "From", max: 200, required: true, fill: "ends" }, { key: "to", label: "To", max: 200, required: true, fill: "ends" }, what("What passes")), [
        "line",
      ]),
      none("None"),
    ],
    becomes: { kind: "lines" },
  },
  {
    key: "elsewhere",
    always: ["other-repos"],
    notWhen: ["whole-system"],
    question: "Which parts of this system live in another repository?",
    why: "They belong to the picture although dp cannot read them here.",
    instead: { when: "other-repos", why: "You named other repositories of this system: {repos}. What runs from them belongs to the picture although dp cannot read it here." },
    choices: [some("These", rows("Parts", name("Name"), TECHNOLOGY, ABOUT), ["object"]), none("None")],
    becomes: { kind: "objects", type: "container" },
  },
  {
    key: "clients",
    needs: ["web"],
    question: "What do people open to use it: a website, a mobile app, something else?",
    why: "The part people see, or a tool for admins, may be in another repository.",
    choices: [
      some("These", rows("What people open", name("Name"), { key: "kind", label: "Kind", max: 20, required: true, options: CLIENT_KINDS }, TECHNOLOGY, by("Calls"), ABOUT)),
      none("dp found it already"),
    ],
    becomes: { kind: "objects", type: "container", line: "in", label: "Calls" },
  },
  {
    key: "workers",
    needs: ["web"],
    notWhen: ["shared-card"],
    question: "Are there background workers that run apart from the web part?",
    why: "They often come from the same code, so nothing in the files tells them apart.",
    choices: [some("Yes, these", rows("Workers", name("Name"), TECHNOLOGY, ABOUT), ["object"]), { key: "same", label: "They run inside the web part", writes: [] }, none("There are no workers")],
    becomes: { kind: "objects", type: "container", archType: "service" },
  },
  {
    key: "entry",
    needs: ["web"],
    question: "What does a request pass first: a gateway, a load balancer, a content network?",
    why: "It is usually set up outside the code.",
    choices: [some("This", rows("In front", name("Name"), TECHNOLOGY, by("Passes requests to"))), none("Nothing: requests come in directly")],
    becomes: { kind: "objects", type: "container", archType: "service", line: "in", label: "Passes requests to" },
  },
  {
    key: "schedule",
    notWhen: ["schedule-found"],
    question: "Does something outside the code start it on a schedule?",
    why: "A timer that is set up on a server or in a console does not show.",
    choices: [some("Yes, this", rows("Timers", name("Name"), TECHNOLOGY, by("Starts"), ABOUT)), none("No")],
    becomes: { kind: "objects", type: "container", archType: "service", line: "in", label: "Starts" },
  },
  {
    key: "uploads",
    notWhen: ["storage-found"],
    question: "Where does it keep the files it receives or makes?",
    why: "dp found no file storage.",
    choices: [some("Here", rows("Places", name("Name"), TECHNOLOGY, by("Used by"))), none("It keeps no files")],
    becomes: { kind: "objects", type: "container", archType: "storage", line: "out", label: "Stores files in", about: "File storage" },
  },
  {
    key: "tools",
    question: "Is there another program that people run by hand with it: a script, a notebook, a command line tool?",
    why: "Such tools often read or change the same data.",
    choices: [some("Yes, these", rows("Programs", name("Name"), TECHNOLOGY, by("Works with"), what("What it does there", false))), none("No")],
    becomes: { kind: "objects", type: "container", archType: "box", line: "in" },
  },
  {
    key: "readers",
    question: "Is there a part that only reads its results: a report, a dashboard, another program of yours?",
    why: "The code that writes a result does not say who reads it.",
    choices: [some("Yes, these", rows("Readers", name("Name"), TECHNOLOGY, by("Reads from"), ABOUT)), none("No")],
    becomes: { kind: "objects", type: "container", archType: "box", line: "in", label: "Reads the results of" },
  },
  {
    key: "secrets",
    question: "Does it get settings or passwords from a store outside the code?",
    why: "Without it the system does not start, so it belongs on the diagram.",
    choices: [some("Yes, this", rows("Stores", name("Name"), TECHNOLOGY, by("Used by"))), none("No")],
    becomes: { kind: "objects", type: "container", archType: "service", line: "out", label: "Reads settings from", about: "Keeps settings and passwords" },
  },
  // Without a condition, for the project with one container on main, all of it here and its file storage found.
  {
    key: "copies",
    question: "Is its data copied to another place: a backup, a second database, a data warehouse?",
    why: "A copy is usually set up outside the code, and other people may read it.",
    choices: [some("Yes, here", rows("Places", name("Name"), TECHNOLOGY, by("Copied from"))), none("No, or it has no data")],
    becomes: { kind: "objects", type: "container", archType: "storage", line: "out", label: "Copies its data to", about: "Holds a copy of the data" },
  },
];

// ---------------------------------------------------------------- C3

const line = (fromLabel: string, from: ColumnSpec["fill"], toLabel: string, to: ColumnSpec["fill"], required: boolean): FieldSpec =>
  rows("Lines", { key: "from", label: fromLabel, max: 200, required: true, fill: from! }, { key: "to", label: toLabel, max: 200, required: true, fill: to! }, what("What passes", required));

const C3: readonly StandingQuestion[] = [
  {
    key: "missing",
    always: true,
    notWhen: ["loose-files"],
    question: "Which parts does {container} have that dp did not find?",
    why: "dp finds a component by its folder. A part can also be one file, or a step inside one.",
    choices: [some("These", rows("Parts", name("Part"), { key: "path", label: "Its file or folder", max: 1000 }, ABOUT), ["object"]), none("None")],
    becomes: { kind: "objects", type: "component" },
  },
  {
    key: "files",
    always: true,
    needs: ["loose-files"],
    question: "Which of these files of {container} are parts of their own?",
    why: "It has no folders dp could take for components. Tests are not listed.",
    choices: [
      {
        key: "some",
        label: "The ticked ones",
        writes: ["object"],
        fields: [{ key: "files", label: "Files", kind: "ticks", fill: "files", required: true, hint: "Each becomes a component with the name of the file. You can change the name in the draft." }],
      },
      none("None: together they are one thing"),
    ],
    becomes: { kind: "files" },
  },
  {
    key: "entry",
    always: true,
    needs: ["part", "caller"],
    question: "Which part of {container} takes the calls that come in?",
    why: "The diagram of its parts shows where a call from outside arrives.",
    choices: [
      some("These", { ...line("Who calls", "callers", "Part", "components", false), hint: "Leave “What passes” empty to take the words the model has for the call." }, ["line"]),
      none("No single part"),
    ],
    // An empty cell takes the words of the caller's own line to the container (fromInterview.ts); this is for one that says nothing.
    becomes: { kind: "lines", label: "Calls" },
  },
  {
    key: "data",
    always: true,
    needs: ["part", "store"],
    question: "Which part of {container} reads and writes the stored data?",
    why: "Imports show which part uses which, not who touches the database.",
    choices: [some("These", line("Part", "components", "Store", "stores", false), ["line"]), none("All of them, or none")],
    becomes: { kind: "lines", label: "Reads from and writes to" },
  },
  {
    key: "outside",
    always: true,
    needs: ["part", "outside"],
    question: "Which part of {container} talks to an outside system?",
    why: "It is the part to change when the other side changes.",
    choices: [some("These", line("Part", "components", "System", "systems", true), ["line"]), none("None")],
    becomes: { kind: "lines" },
  },
  {
    key: "layers",
    needs: ["folders"],
    notWhen: ["layers-card"],
    question: "Which of these folders are layers of one part, not parts of their own?",
    why: "A folder can hold one slice of every feature.",
    choices: [{ key: "some", label: "The ticked ones are one component", writes: ["object"], fields: [one("Name of the component"), folders("Folders")] }, none("None: each is a part")],
    becomes: { kind: "layer" },
  },
  {
    key: "wiring",
    always: ["unlinked"],
    needs: ["parts"],
    notWhen: ["layers-card"],
    question: "Which parts of {container} call each other in a way that imports do not show?",
    why: "Events, plugins and parts that are put together at the start leave no import.",
    instead: { when: "unlinked", question: "dp found no line between the parts of {container}. Which of them call each other?" },
    choices: [some("These", line("From", "components", "To", "components", true), ["line"]), none("None")],
    becomes: { kind: "lines" },
  },
  {
    key: "start",
    notWhen: ["key-code"],
    question: "Where does a run or a request start in {container}?",
    why: "It is the first place a new reader looks for.",
    choices: [some("Here", CODE, ["value"]), none("There is no single place")],
    becomes: { kind: "key-code" },
  },
  {
    key: "reads",
    question: "What does {container} read, and what does it write?",
    why: "A path or a name that is given when it starts does not show in the code. Leave out what the model has already.",
    choices: [
      some(
        "This",
        rows(
          "Data",
          name("What, for example orders.csv"),
          { key: "kind", label: "Kind", max: 20, required: true, options: READ_KINDS },
          { key: "way", label: "Reads or writes", max: 10, required: true, options: READ_WAYS },
        ),
      ),
      none("Nothing that needs a box"),
    ],
    becomes: { kind: "objects", type: "container", line: "out", about: "{kind}" },
  },
  {
    key: "rules",
    question: "Where is the most important rule or calculation of {container}?",
    why: "It is what a change must not break.",
    choices: [some("Here", CODE, ["value"]), none("There is no such place")],
    becomes: { kind: "key-code" },
  },
  {
    key: "settings",
    needs: ["several-files"],
    question: "Which file says what can be set in {container}?",
    why: "Whoever runs it has to know what to set first.",
    choices: [some("This one", CODE, ["value"]), none("It has no settings")],
    becomes: { kind: "key-code" },
  },
  {
    key: "background",
    question: "Does something run in the background inside {container}, such as a timer or a clean-up?",
    why: "It has no folder of its own in most code, and it explains what nobody seems to call.",
    choices: [some("Yes, this", rows("What runs", name("Name"), ABOUT), ["object"]), none("No")],
    becomes: { kind: "objects", type: "component" },
  },
  {
    key: "example",
    needs: ["several-files"],
    question: "Which file shows best how {container} is used: an example, or a test?",
    why: "It is the fastest way in for a new reader.",
    choices: [some("This one", CODE, ["value"]), none("There is none")],
    becomes: { kind: "key-code" },
  },
  {
    key: "framework",
    notWhen: ["linked-copy"],
    question: "Which framework or library is {container} built around?",
    why: "It decides how the parts are cut, and it belongs in the technology of the container.",
    choices: [
      { key: "some", label: "This", writes: ["value"], fields: [{ key: "technology", label: "Framework or library", kind: "text", max: 200, required: true, hint: "Separate several with commas." }] },
      none("None: only the language"),
    ],
    becomes: { kind: "technology" },
  },
];

/** The standing questions of each level, in the order the floor takes them. */
export const STANDING: Readonly<Record<InterviewLevel, readonly StandingQuestion[]>> = { c1: C1, c2: C2, c3: C3 };

export const standing = (level: InterviewLevel, key: string): StandingQuestion | null => STANDING[level].find((q) => q.key === key) ?? null;

/**
 * The questions a level gets: the `always` ones that hold, the ones in `answered` (keys with a stored answer, "I don't know"
 * too) whatever their conditions, so no answer ever leaves the page in silence, then others in table order until `cards` (the
 * cards of steps 2 and 3 built with no answers) and they make `FLOOR`. `needs` and `met`: as if nothing were answered. `now`:
 * what holds with the answers. An `always` question that only holds by `now`, and one with a list, come on top: the floor does not
 * count them, so neither an answer nor a missing line takes another question away. `added` counts the ones that are not `always`:
 * the page says that the floor added them.
 */
export function standingFor(
  level: InterviewLevel,
  cards: number,
  needs: ReadonlySet<Need>,
  met: ReadonlySet<Met>,
  answered: ReadonlySet<string> = new Set(),
  now: ReadonlySet<Need> = new Set(),
): { questions: StandingQuestion[]; added: number } {
  const holds = (q: StandingQuestion, has: ReadonlySet<Need>): boolean => (q.needs ?? []).every((n) => has.has(n)) && !(q.notWhen ?? []).some((m) => met.has(m));
  const all = new Set([...needs, ...now]);
  const always = new Set(STANDING[level].filter((q) => (q.always === true ? holds(q, all) : q.always?.every((n) => all.has(n)))));
  const onTop = (q: StandingQuestion): boolean => Array.isArray(q.always) || (always.has(q) && !holds(q, needs));
  const take = new Set(STANDING[level].filter((q) => !onTop(q) && (always.has(q) || answered.has(q.key))));
  for (const q of STANDING[level]) {
    if (cards + take.size >= FLOOR) break;
    if (holds(q, needs)) take.add(q);
  }
  const questions = STANDING[level].filter((q) => take.has(q) || always.has(q) || answered.has(q.key));
  return { questions, added: questions.filter((q) => !always.has(q)).length };
}

/**
 * Where a question stands on the page, beside the others of its group: what puts folders together, what makes things, first the
 * questions that name nothing of before, then the lines, then the rest. So each finds what was typed earlier in its lists.
 */
export function shownRank(q: StandingQuestion): number {
  const names = q.choices.some((c) => c.fields?.some((f) => f.kind === "rows" && f.columns.some((k) => k.fill)));
  switch (q.becomes.kind) {
    case "layer":
      return 0;
    case "files":
      return 1;
    case "objects":
      return names ? 2 : 1;
    case "lines":
      return 3;
    default:
      return 4;
  }
}

/** `PlannedCard.place` of a question: `shownRank`, then the order of the table. */
export const shownAt = (level: InterviewLevel, q: StandingQuestion): number => shownRank(q) * 100 + STANDING[level].indexOf(q);

/** The rows of an answer to a question that names things: its `rows`, or the one thing in `name`. */
export function rowsOf(values: Readonly<Record<string, InterviewValue>> | undefined): Record<string, string>[] {
  const rows = values?.rows;
  if (Array.isArray(rows)) return rows as Record<string, string>[];
  return typeof values?.name === "string" ? [{ name: values.name }] : [];
}
